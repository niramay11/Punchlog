-- Bug fix (BUGS.md #3 / POSSIBLE_BUGS.md Bug #12): screenshots RLS policies
-- checked role only, never company_id, so any admin/manager at any tenant
-- could read another tenant's screenshots via direct PostgREST (the admin
-- panel UI was only ever protected by list-screenshots/index.ts manually
-- scoping with the service-role key — not a real RLS boundary). 30,162
-- rows across 2 companies exposed as of 2026-09-01, 0 rows with a NULL
-- company_id, so this tightens cleanly with no backfill needed.

DROP POLICY "Admins see all screenshots" ON public.screenshots;
CREATE POLICY "Admins see own company screenshots" ON public.screenshots
  FOR SELECT USING (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  );

DROP POLICY "Managers see managed screenshots" ON public.screenshots;
CREATE POLICY "Managers see managed screenshots" ON public.screenshots
  FOR SELECT USING (
    public.has_role(auth.uid(), 'manager')
    AND company_id = public.get_user_company(auth.uid())
    AND user_id IN (SELECT get_managed_user_ids(auth.uid()))
  );

DROP POLICY "Users see own screenshots" ON public.screenshots;
CREATE POLICY "Users see own screenshots" ON public.screenshots
  FOR SELECT USING (
    user_id = auth.uid()
    AND company_id = public.get_user_company(auth.uid())
  );
