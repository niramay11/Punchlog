-- Per-employee opt-in for AI usage tracking.
--
-- The company-level gate is the 'ai_usage' entry in companies.features
-- (superadmin-controlled, off by default — added frontend-only, no backfill).
-- This column is the second, admin-controlled gate: within an enabled
-- company, the admin picks WHICH employees are tracked. Both gates must be
-- on before any agent-side AI-usage collection happens for a user.
--
-- Default false: enabling the company feature never silently starts
-- tracking anyone — the admin must opt each employee in explicitly.
-- Agent-side collection (a future release) will read this via get_config.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS ai_usage_enabled boolean NOT NULL DEFAULT false;
