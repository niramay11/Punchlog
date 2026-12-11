-- ============================================================
-- Migration: Shift-window grace + accurate punch-out
-- ============================================================
-- Two features land together because they share the same edges:
--
-- 1. Per-company shift grace windows (early/late/overtime extension).
--    Agent tracks from `shift_start - early_grace` to `shift_end + late_grace`,
--    with an admin-controlled overtime extension chunk for the popup flow.
--    Stored on `companies` (not `app_settings`) so per-tenant isolation is
--    guaranteed by the primary key — no UNIQUE-constraint games.
--
-- 2. Accurate punch-out timestamps for system-inferred closes (sleep, hard
--    kill, shift-end auto-close, next-launch stale cleanup). Until now, those
--    paths stamp `punch_out = now()` or `shift_end`, both of which over-count
--    hours when the employee actually stopped working hours earlier. The new
--    `get_last_activity()` function returns the latest evidence we have that
--    the user was active for a given attendance row.
--
-- Both pieces are purely additive — older agents and older code keep working,
-- they just don't benefit from the new behavior until they're updated.
-- ============================================================


-- ── 1. Grace settings on companies ───────────────────────────────────────────
-- Defaults match the working assumption discussed with the admin team:
--   30 min early grace, 60 min late grace, 60 min overtime chunk per extension.
-- Existing tenants get these defaults on column add; admins can change via UI.
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS shift_early_grace_minutes INT NOT NULL DEFAULT 30
    CHECK (shift_early_grace_minutes BETWEEN 0 AND 180),
  ADD COLUMN IF NOT EXISTS shift_late_grace_minutes INT NOT NULL DEFAULT 60
    CHECK (shift_late_grace_minutes BETWEEN 0 AND 180),
  ADD COLUMN IF NOT EXISTS shift_overtime_extension_minutes INT NOT NULL DEFAULT 60
    CHECK (shift_overtime_extension_minutes BETWEEN 15 AND 240);


-- ── 2. Punch-out reason on attendance_records ────────────────────────────────
-- Distinguishes user-initiated closes (clean) from system-inferred closes
-- (must be clamped to last activity). Also surfaces to admin UI as a badge so
-- HR can see "this row was auto-closed because the laptop slept" vs "user
-- clicked Punch out at 6pm".
--
-- Allowed values (free-text TEXT for forward-compat; checked in the edge fn):
--   NULL                    — legacy rows pre-migration; treat as user_logout
--   'user_logout'           — user clicked logout / shutdown
--   'system_shutdown'       — clean WM_QUERYENDSESSION received
--   'system_sleep'          — laptop suspend (PBT_APMSUSPEND)
--   'shift_end_auto'        — late grace expired, no overtime requested
--   'overtime_expired'      — overtime popup timed out
--   'stale_session_cleanup' — next-launch detected orphan
--   'force_close'           — admin/superadmin force-closed via panel
ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS punch_out_reason TEXT;


-- ── 3. Agent state on heartbeats ─────────────────────────────────────────────
-- The agent now sends a heartbeat every 60s regardless of whether tracking is
-- active. The `agent_state` field tells the frontend whether the agent is
-- actively tracking or intentionally dormant (pre-shift, post-shift, off-day).
-- This solves the "team shown offline pre-shift" problem — admins can see
-- "agent installed, waiting for shift" instead of "agent crashed".
--
-- Allowed values:
--   'tracking'         — punch_in active, capturing data
--   'dormant_preshift' — working day, before shift_start - early_grace
--   'dormant_postshift'— working day, after shift_end + late_grace (no OT)
--   'dormant_offday'   — non-working day or holiday
--   NULL               — older agent that doesn't send the field
ALTER TABLE public.agent_heartbeats
  ADD COLUMN IF NOT EXISTS agent_state TEXT;


-- ── 4. Indexes for the new last-activity lookup ──────────────────────────────
-- The `get_last_activity()` function below filters screenshots and idle_events
-- by attendance_id. Neither column has a supporting index today (FK doesn't
-- auto-index in Postgres), so we add them defensively. Small partial-cost
-- since each attendance row has at most a few dozen screenshots/idle events.
CREATE INDEX IF NOT EXISTS idx_screenshots_attendance
  ON public.screenshots (attendance_id);

CREATE INDEX IF NOT EXISTS idx_idle_events_attendance
  ON public.idle_events (attendance_id);


-- ── 5. get_last_activity(attendance_id) ──────────────────────────────────────
-- Returns the latest evidence we have that the user was active for the given
-- attendance row. Used by punch_out and the auto-close cron to stamp accurate
-- timestamps instead of `now()` or `shift_end`.
--
-- Sources, taking the MAX:
--   • screenshots.captured_at for this attendance_id
--   • idle_events.idle_end (or idle_start if not ended) for this attendance_id
--   • agent_heartbeats.last_seen_at — but ONLY if this is the user's most
--     recent attendance row (otherwise the heartbeat reflects a newer session
--     and would over-attribute time to an old orphan)
--
-- Clamped to:
--   • >= punch_in + 1 minute (never zero-duration sessions)
--   • <= now() (never future timestamps)
--
-- Returns NULL if the attendance_id doesn't exist.
CREATE OR REPLACE FUNCTION public.get_last_activity(_attendance_id UUID)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _attendance public.attendance_records;
  _last_screenshot TIMESTAMPTZ;
  _last_idle TIMESTAMPTZ;
  _last_heartbeat TIMESTAMPTZ;
  _is_latest BOOLEAN;
  _result TIMESTAMPTZ;
BEGIN
  SELECT * INTO _attendance
  FROM public.attendance_records
  WHERE id = _attendance_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT MAX(captured_at) INTO _last_screenshot
  FROM public.screenshots
  WHERE attendance_id = _attendance_id;

  SELECT MAX(COALESCE(idle_end, idle_start)) INTO _last_idle
  FROM public.idle_events
  WHERE attendance_id = _attendance_id;

  -- Heartbeat is per-user, not per-attendance. Only safe to use if this row
  -- is the user's most recent attendance — otherwise a newer session's
  -- heartbeat would pull the old session's punch_out forward.
  SELECT (id = _attendance_id) INTO _is_latest
  FROM public.attendance_records
  WHERE user_id = _attendance.user_id
  ORDER BY punch_in DESC
  LIMIT 1;

  IF _is_latest IS TRUE THEN
    SELECT last_seen_at INTO _last_heartbeat
    FROM public.agent_heartbeats
    WHERE user_id = _attendance.user_id;
  END IF;

  _result := GREATEST(
    _attendance.punch_in + interval '1 minute',
    COALESCE(_last_screenshot, _attendance.punch_in),
    COALESCE(_last_idle, _attendance.punch_in),
    COALESCE(_last_heartbeat, _attendance.punch_in)
  );

  _result := LEAST(_result, now());

  RETURN _result;
END;
$$;

-- Allow authenticated users (and the service role) to call this function.
-- RLS still protects the underlying tables; this function only returns one
-- timestamp, no row data.
GRANT EXECUTE ON FUNCTION public.get_last_activity(UUID) TO authenticated, service_role;
