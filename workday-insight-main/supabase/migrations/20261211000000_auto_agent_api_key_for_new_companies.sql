-- Bug fix: per-company agent_api_key was only ever created by a one-time
-- backfill in 20260901000000_per_company_agent_api_key.sql, i.e. only for
-- companies that already existed when that migration ran. Any company
-- created afterwards (every company on a fresh project) had NO key, so
-- Settings -> Agent API Key was empty and every agent call to agent-api
-- failed with 403 "Invalid API key" -> agents showed as disconnected.
--
-- Fix: generate a key automatically whenever a company is inserted, and
-- backfill any existing company that is still missing one.

CREATE OR REPLACE FUNCTION public.create_company_agent_api_key()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.app_settings (key, company_id, value)
  VALUES ('agent_api_key', NEW.id, encode(extensions.gen_random_bytes(32), 'hex'))
  ON CONFLICT (company_id, key) DO NOTHING;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.create_company_agent_api_key() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS on_company_created_agent_api_key ON public.companies;
CREATE TRIGGER on_company_created_agent_api_key
  AFTER INSERT ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.create_company_agent_api_key();

-- Backfill companies created after the original one-time backfill.
INSERT INTO public.app_settings (key, company_id, value)
SELECT 'agent_api_key', c.id, encode(extensions.gen_random_bytes(32), 'hex')
FROM public.companies c
WHERE NOT EXISTS (
  SELECT 1 FROM public.app_settings s
  WHERE s.key = 'agent_api_key' AND s.company_id = c.id
);
