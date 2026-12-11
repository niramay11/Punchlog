-- Migration: live_view_sessions
--
-- Backs the "live screen view" admin feature (see LIVE_SCREEN_VIEW_PLAN.md at
-- the repo root for full context) — an on-demand, short-lived, near-real-time
-- view of one employee's screen. Deliberate reversal of PUNCHLOG_FUTURE.md's
-- "no video/screen recording" stance.
--
-- This table only signals start/stop between the admin panel and the
-- *separate* `TimeTrackLiveView` agent process (not the main agent) via the
-- `agent-api` `check_live_view` action (shared agent_api_key auth, same
-- model as every other agent call — no Realtime, no per-agent JWTs, no new
-- auth primitive). No screen content is ever stored here: captured frames
-- are transient (a single R2 object per employee that gets overwritten in
-- place on every frame), never a DB row.

CREATE TABLE public.live_view_sessions (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  target_user_id  UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  requested_by    UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- 'requested' and 'active' are treated identically by every reader in v1
  -- (no code path currently transitions requested -> active) — reserved for
  -- a future distinction between "admin clicked start" and "agent confirmed
  -- it's streaming" without a schema change.
  status          TEXT        NOT NULL DEFAULT 'requested'
                  CHECK (status IN ('requested', 'active', 'ended', 'expired')),
  started_at      TIMESTAMPTZ,
  ended_at        TIMESTAMPTZ,
  expires_at      TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '5 minutes'),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Hot path for the agent-api check_live_view poll (service role, every 3-5s
-- per active session) and the admin panel's own status checks.
CREATE INDEX idx_live_view_sessions_target_status
  ON public.live_view_sessions (target_user_id, status);

CREATE INDEX idx_live_view_sessions_company_status
  ON public.live_view_sessions (company_id, status);

ALTER TABLE public.live_view_sessions ENABLE ROW LEVEL SECURITY;

-- Admin-only surface (matches the existing screenshot/live-monitoring
-- boundary — HR/manager do not get this). The agent never queries this
-- table directly; it only goes through admin-api / agent-api (service
-- role), so no employee-facing policy is needed.
CREATE POLICY "Admins manage live view sessions in their company"
  ON public.live_view_sessions FOR ALL
  TO authenticated
  USING (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')
    )
  )
  WITH CHECK (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')
    )
  );
