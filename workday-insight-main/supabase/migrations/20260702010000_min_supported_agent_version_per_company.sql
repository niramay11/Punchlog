-- min_supported_agent_version was stored as a single row in app_settings
-- (key UNIQUE, no company scoping in RLS or in app code), so any company
-- admin bumping it forced the update modal on every tenant's employees.
-- Move it onto `companies`, which already has correctly-scoped RLS
-- (id = get_user_company(auth.uid())), matching shift_early_grace_minutes
-- and friends.

ALTER TABLE public.companies ADD COLUMN min_supported_agent_version TEXT;

-- Backfill from the old global value so no tenant's employees suddenly stop
-- being prompted to update.
UPDATE public.companies
SET min_supported_agent_version = (
  SELECT value FROM public.app_settings WHERE key = 'min_supported_agent_version'
)
WHERE min_supported_agent_version IS NULL;

DELETE FROM public.app_settings WHERE key = 'min_supported_agent_version';
