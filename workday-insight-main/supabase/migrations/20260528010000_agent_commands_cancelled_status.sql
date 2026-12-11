-- ============================================================
-- Migration: agent_commands.status — add 'cancelled'
-- ============================================================
-- Lets the admin UI flip a stuck or no-longer-wanted command into a
-- terminal state without waiting for the 24h expiry cron.
--
-- Semantics:
--   * Set when admin clicks "Cancel" in the FetchLogsPanel.
--   * agent-api/complete_command remains scoped to `running → done|failed`,
--     so if the agent later reports completion the update is a no-op
--     and the row stays 'cancelled'. This is intentional — admin gave up.
--   * The R2 object may or may not exist depending on when cancel fired;
--     the lifecycle rule will sweep it in 7 days regardless.
-- ============================================================

ALTER TABLE public.agent_commands
  DROP CONSTRAINT IF EXISTS agent_commands_status_check;

ALTER TABLE public.agent_commands
  ADD CONSTRAINT agent_commands_status_check
  CHECK (status IN ('pending', 'running', 'done', 'failed', 'expired', 'cancelled'));
