-- HR portal: Live Monitoring access.
--
-- The HR portal now surfaces the same Live Monitoring view the admin panel has.
-- Live Monitoring reads these tables DIRECTLY from the client via RLS (see
-- src/hooks/useMonitoring.ts), so without explicit HR read policies the HR
-- live monitor returns empty rows.
--
-- HR gets company-wide visibility (like admin), but scoped to their own company
-- at the RLS layer from the start — stricter than the legacy admin policies,
-- which are role-only and rely on a client-side company filter.
--
-- NOTE: screenshots are deliberately NOT granted to HR. HR sees attendance /
-- activity / hours, but not employee screen captures (privacy boundary). The
-- Live Monitor card does not render screenshots anyway, so HR's screenshots
-- query simply returns zero rows under RLS.

-- profiles
DROP POLICY IF EXISTS "HR can view company profiles" ON public.profiles;
CREATE POLICY "HR can view company profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND company_id = public.get_user_company(auth.uid())
  );

-- attendance_records
DROP POLICY IF EXISTS "HR see company attendance" ON public.attendance_records;
CREATE POLICY "HR see company attendance"
  ON public.attendance_records FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND company_id = public.get_user_company(auth.uid())
  );

-- idle_events
DROP POLICY IF EXISTS "HR see company idle events" ON public.idle_events;
CREATE POLICY "HR see company idle events"
  ON public.idle_events FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND company_id = public.get_user_company(auth.uid())
  );

-- screenshots: intentionally omitted — HR must not view employee screen captures.

-- activity_logs
DROP POLICY IF EXISTS "HR see company activity" ON public.activity_logs;
CREATE POLICY "HR see company activity"
  ON public.activity_logs FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND company_id = public.get_user_company(auth.uid())
  );

-- agent_heartbeats
DROP POLICY IF EXISTS "HR see company heartbeats" ON public.agent_heartbeats;
CREATE POLICY "HR see company heartbeats"
  ON public.agent_heartbeats FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND company_id = public.get_user_company(auth.uid())
  );

-- break_logs
DROP POLICY IF EXISTS "HR see company break logs" ON public.break_logs;
CREATE POLICY "HR see company break logs"
  ON public.break_logs FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND company_id = public.get_user_company(auth.uid())
  );

-- user_roles: let HR read roles of users in their own company so the live
-- monitor can filter out admin accounts (mirrors "Admins can view company roles").
DROP POLICY IF EXISTS "HR can view company roles" ON public.user_roles;
CREATE POLICY "HR can view company roles"
  ON public.user_roles FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND user_id IN (
      SELECT p.user_id FROM public.profiles p
      WHERE p.company_id = public.get_user_company(auth.uid())
    )
  );
