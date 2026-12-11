-- Bug fix (BUGS.md #2 / POSSIBLE_BUGS.md Bug #11): app_settings.key was
-- globally UNIQUE, so every tenant shared a single agent_api_key row (and
-- every other per-company setting collided the same way — a second
-- tenant's admin editing "Idle Threshold" would silently overwrite the
-- first tenant's row, since there was nowhere else for it to go). This
-- migration fixes the constraint, backfills a unique agent_api_key for
-- every company that doesn't have one yet, and tightens RLS to actually
-- enforce the per-company boundary instead of relying on app code alone.
--
-- Mintex's existing agent_api_key value is left untouched — rotating it
-- would immediately invalidate its ~25 already-provisioned production
-- agents. Punchlog Demo Company was confirmed to be authenticating with
-- Mintex's shared key (no row of its own existed); its already-installed
-- agent(s) will need agent_credentials.json updated with its new key below
-- once this ships, or they'll start getting 403 Invalid API Key (fails
-- safe, not silently misattributed to Mintex — see the company_id
-- cross-check added in agent-api/index.ts alongside this migration).

ALTER TABLE public.app_settings DROP CONSTRAINT app_settings_key_key;
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_company_key_unique UNIQUE (company_id, key);

INSERT INTO public.app_settings (key, company_id, value)
SELECT 'agent_api_key', c.id, encode(extensions.gen_random_bytes(32), 'hex')
FROM public.companies c
WHERE NOT EXISTS (
  SELECT 1 FROM public.app_settings s WHERE s.key = 'agent_api_key' AND s.company_id = c.id
);

-- RLS previously had no company_id check at all (any authenticated user
-- could read every tenant's settings incl. agent_api_key/webhook_secret;
-- any admin could update any tenant's row). Defense in depth, matching the
-- pattern used elsewhere in this schema (get_user_company()).
DROP POLICY "Authenticated can read settings" ON public.app_settings;
CREATE POLICY "Users read own company settings" ON public.app_settings
  FOR SELECT USING (company_id IS NULL OR company_id = public.get_user_company(auth.uid()));

DROP POLICY "Admins can update settings" ON public.app_settings;
CREATE POLICY "Admins update own company settings" ON public.app_settings
  FOR UPDATE USING (public.has_role(auth.uid(), 'admin') AND company_id = public.get_user_company(auth.uid()));

DROP POLICY "Admins can insert settings" ON public.app_settings;
CREATE POLICY "Admins insert own company settings" ON public.app_settings
  FOR INSERT WITH CHECK (public.has_role(auth.uid(), 'admin') AND company_id = public.get_user_company(auth.uid()));
