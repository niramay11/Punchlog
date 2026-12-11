-- ============================================================
-- Migration: Agent update failure tracking + expected size on releases
-- ============================================================
-- Adds the bits we need to detect, attribute, and surface update
-- failures to admins. Two surfaces:
--
-- 1. agent_release.download_size_bytes — the expected file size,
--    captured by the publish flow via HEAD request. The agent's
--    updater validates the downloaded file against this before
--    swapping; mismatch → rollback to .bak → admin notified.
--    Primarily defends against "wrong file uploaded" (admin grabs
--    TimeTrackSetup.exe instead of TimeTrackAgent.exe — 35 MB vs
--    25 MB makes the mistake obvious to a size check).
--
-- 2. agent_heartbeats.update_failure_* — the agent's updater calls
--    a new report_update_failure action on any failure path; we
--    persist the reason here so AgentManagement can show a red
--    icon next to the row with a tooltip explaining why.
--
-- Both pieces are purely additive — older agents that don't send
-- the new fields leave them NULL; the frontend treats NULL as
-- "no failure".
-- ============================================================


-- ── 1. Expected download size on releases ───────────────────────────────────
-- INT8 (BIGINT) because file sizes can in theory exceed 2 GB. In
-- practice TimeTrackAgent.exe is ~25 MB but the column should
-- never be the limiting factor.
ALTER TABLE public.agent_release
  ADD COLUMN IF NOT EXISTS download_size_bytes BIGINT;


-- ── 2. Update failure metadata on heartbeats ────────────────────────────────
-- One row per user (agent_heartbeats is keyed by user_id via
-- onConflict in the agent-api upsert). The agent clears these
-- fields on a successful update (next clean heartbeat with no
-- failure state). Admin UI rolls up by reading these columns.
ALTER TABLE public.agent_heartbeats
  ADD COLUMN IF NOT EXISTS update_failure_count INT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS update_failure_reason TEXT,
  ADD COLUMN IF NOT EXISTS update_failure_attempted_version TEXT,
  ADD COLUMN IF NOT EXISTS update_failed_at TIMESTAMPTZ;


-- ── 3. Index for the "show me failed agents" filter ─────────────────────────
-- Partial index — only rows with failures are stored. Tiny since
-- this should be the exceptional case, not the norm.
CREATE INDEX IF NOT EXISTS idx_agent_heartbeats_update_failures
  ON public.agent_heartbeats (company_id, update_failed_at DESC)
  WHERE update_failure_count > 0;
