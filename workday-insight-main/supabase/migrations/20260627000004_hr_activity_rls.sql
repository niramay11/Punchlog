-- HR portal Activity Logs view.
--
-- HR now sees the same daily attendance / work-hours table the admin Activity
-- page shows (read-only, no Actions column). That view reads departments and
-- shifts DIRECTLY from the client via RLS — the HR monitoring migration
-- (20260626000005) granted profiles/attendance/idle/activity/heartbeats/breaks
-- but not these two, so without them department names/filter come back empty and
-- per-employee shift times fall back to the global default.
--
-- Company-scoped, mirrors the monitoring-RLS pattern. (companies + user_roles
-- are already readable by HR via existing policies.)

DROP POLICY IF EXISTS "HR see company departments" ON public.departments;
CREATE POLICY "HR see company departments"
  ON public.departments FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND company_id = public.get_user_company(auth.uid())
  );

DROP POLICY IF EXISTS "HR see company shifts" ON public.shifts;
CREATE POLICY "HR see company shifts"
  ON public.shifts FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND company_id = public.get_user_company(auth.uid())
  );
