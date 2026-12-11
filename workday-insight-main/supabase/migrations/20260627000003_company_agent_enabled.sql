-- Superadmin remote agent kill-switch.
--
-- Lets a superadmin STOP a company's agents (e.g. trial ended, non-payment)
-- without uninstalling them. The desktop agent reads `agent_enabled` via its
-- get_config poll (~60s) and goes dormant — no attendance, screenshots, idle,
-- or activity capture — while staying installed and still polling, so it
-- resumes the moment this flips back to true. No reinstall, fully reversible.
--
-- Defaults to true so all existing companies are unaffected. Audit columns
-- record who paused it and when.

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS agent_enabled         BOOLEAN     NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS agent_disabled_reason TEXT,
  ADD COLUMN IF NOT EXISTS agent_disabled_at     TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS agent_disabled_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL;
