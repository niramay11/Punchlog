-- Phase 1, step 1 of the scaling plan (see SCALING_PLAN.md).
-- Adds indexes to the hot tables used by the admin dashboard and edge functions.
-- Every query observed today filters by user_id / company_id / status with a
-- date-range or ORDER BY on a timestamp, and the planner is currently doing
-- seq scans because no supporting indexes exist.
--
-- These are purely additive. Rollback: DROP INDEX IF EXISTS <name>;
--
-- Tables are tiny right now (~30 MB total), so plain CREATE INDEX is fine —
-- the lock is sub-millisecond. If re-applying against a much larger database
-- later, run each statement manually outside a transaction with CONCURRENTLY.

-- activity_logs: admin Monitoring page reads
--   .gte("created_at", boundaryISO).eq("company_id", X).order("created_at" DESC).limit(50)
CREATE INDEX IF NOT EXISTS idx_activity_logs_company_created
  ON public.activity_logs (company_id, created_at DESC);

-- agent_heartbeats: useMonitoring filters by company_id
CREATE INDEX IF NOT EXISTS idx_agent_heartbeats_company
  ON public.agent_heartbeats (company_id);

-- attendance_records: per-user history lookups (timesheet, profile, dashboard)
CREATE INDEX IF NOT EXISTS idx_attendance_records_user_punchin
  ON public.attendance_records (user_id, punch_in DESC);

-- attendance_records: hot path — every agent-api request queries
--   .eq("user_id", X).eq("status", "active").maybeSingle()
-- Partial index keeps the index small (one row per active user).
CREATE INDEX IF NOT EXISTS idx_attendance_records_user_active
  ON public.attendance_records (user_id)
  WHERE status = 'active';

-- attendance_records: admin Monitoring page does
--   .gte("punch_in", boundaryISO).eq("company_id", X)
CREATE INDEX IF NOT EXISTS idx_attendance_records_company_punchin
  ON public.attendance_records (company_id, punch_in DESC);

-- idle_events: open-idle lookup (agent-api idle_end path, useIdleReturn poll)
--   .eq("user_id", X).is("idle_end", null).order("idle_start" DESC).limit(1)
-- Partial index is small (only currently-idle rows).
CREATE INDEX IF NOT EXISTS idx_idle_events_user_open
  ON public.idle_events (user_id, idle_start DESC)
  WHERE idle_end IS NULL;

-- idle_events: admin Monitoring page filters by company_id + idle_start range
CREATE INDEX IF NOT EXISTS idx_idle_events_company_start
  ON public.idle_events (company_id, idle_start DESC);

-- screenshots: list-screenshots edge function + admin Monitoring page
--   .eq("user_id", X).order("captured_at" DESC)
CREATE INDEX IF NOT EXISTS idx_screenshots_user_captured
  ON public.screenshots (user_id, captured_at DESC);

-- screenshots: tenant scoping on admin queries
CREATE INDEX IF NOT EXISTS idx_screenshots_company_captured
  ON public.screenshots (company_id, captured_at DESC);

-- break_logs: punch_out path sums breaks for an attendance row
--   .eq("attendance_id", X).eq("status", "completed").not("ended_at", "is", null)
CREATE INDEX IF NOT EXISTS idx_break_logs_attendance_started
  ON public.break_logs (attendance_id, started_at);
