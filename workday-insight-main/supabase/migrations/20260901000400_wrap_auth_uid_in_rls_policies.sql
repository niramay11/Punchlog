-- Bug fix (BUGS.md #8): 45 RLS policies across 21 tables called auth.uid()
-- directly, so Postgres re-evaluates it once per ROW instead of once per
-- QUERY. Wrapping it as (select auth.uid()) lets the planner treat it as a
-- stable subquery result and cache it — Supabase's own documented fix
-- (auth_rls_initplan lint). Purely a cost change: (select auth.uid()) is
-- semantically identical to auth.uid(), so no policy's behavior changes.
--
-- ALTER POLICY only updates the USING/WITH CHECK expression in place — the
-- policy is never dropped, so there's no window where a table has fewer
-- policies than it should.
--
-- Bug #9 (54 duplicate-permissive-policy findings, e.g. attendance_records
-- having 5 separate SELECT policies) is a SEPARATE, higher-risk change
-- (consolidating policies can silently change who sees what) and is
-- deliberately NOT touched here — see BUGS.md #9 for that follow-up.

-- Fresh-project fix: the user_roles policies below call
-- get_company_member_ids(), which existed in the old project (created by hand
-- in the dashboard) but was never in any migration. Recreated here as the
-- SECURITY DEFINER equivalent of the original inline subquery
-- (SELECT p.user_id FROM profiles p WHERE p.company_id = get_user_company(uid)),
-- so it also avoids profiles <-> user_roles RLS recursion.
CREATE OR REPLACE FUNCTION public.get_company_member_ids(_user_id uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.user_id
  FROM public.profiles p
  WHERE p.company_id IS NOT NULL
    AND p.company_id = public.get_user_company(_user_id)
$$;

REVOKE ALL ON FUNCTION public.get_company_member_ids(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_company_member_ids(uuid) TO authenticated, service_role;

-- activity_logs
ALTER POLICY "Admins see all activity" ON public.activity_logs
  USING (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "HR see company activity" ON public.activity_logs
  USING (has_role((select auth.uid()), 'hr'::app_role) AND (company_id = get_user_company((select auth.uid()))));

-- agent_heartbeats
ALTER POLICY "Admins can view all heartbeats" ON public.agent_heartbeats
  USING (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "HR see company heartbeats" ON public.agent_heartbeats
  USING (has_role((select auth.uid()), 'hr'::app_role) AND (company_id = get_user_company((select auth.uid()))));
ALTER POLICY "Managers can view managed heartbeats" ON public.agent_heartbeats
  USING (has_role((select auth.uid()), 'manager'::app_role) AND (user_id IN (SELECT get_managed_user_ids((select auth.uid())))));

-- agent_release
ALTER POLICY "Superadmins can manage agent_release" ON public.agent_release
  USING (has_role((select auth.uid()), 'superadmin'::app_role))
  WITH CHECK (has_role((select auth.uid()), 'superadmin'::app_role));

-- agent_release_history
ALTER POLICY "Superadmins can manage agent_release_history" ON public.agent_release_history
  USING (has_role((select auth.uid()), 'superadmin'::app_role))
  WITH CHECK (has_role((select auth.uid()), 'superadmin'::app_role));

-- ai_seat_allocations
ALTER POLICY "Admins manage company AI seats" ON public.ai_seat_allocations
  USING ((has_role((select auth.uid()), 'admin'::app_role) OR has_role((select auth.uid()), 'superadmin'::app_role)) AND (company_id = get_user_company((select auth.uid()))))
  WITH CHECK ((has_role((select auth.uid()), 'admin'::app_role) OR has_role((select auth.uid()), 'superadmin'::app_role)) AND (company_id = get_user_company((select auth.uid()))));

-- ai_usage_logs
ALTER POLICY "Admins see company AI usage" ON public.ai_usage_logs
  USING ((has_role((select auth.uid()), 'admin'::app_role) OR has_role((select auth.uid()), 'superadmin'::app_role)) AND (company_id = get_user_company((select auth.uid()))));

-- app_settings
ALTER POLICY "Admins insert own company settings" ON public.app_settings
  WITH CHECK (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))));
ALTER POLICY "Admins update own company settings" ON public.app_settings
  USING (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))));

-- app_usage_logs
ALTER POLICY "Admins see company app usage" ON public.app_usage_logs
  USING ((has_role((select auth.uid()), 'admin'::app_role) OR has_role((select auth.uid()), 'superadmin'::app_role)) AND (company_id = get_user_company((select auth.uid()))));
ALTER POLICY "HR see company app usage" ON public.app_usage_logs
  USING (has_role((select auth.uid()), 'hr'::app_role) AND (company_id = get_user_company((select auth.uid()))));

-- attendance_records
ALTER POLICY "Admins see all attendance" ON public.attendance_records
  USING (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "Admins update all attendance" ON public.attendance_records
  USING (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "HR see company attendance" ON public.attendance_records
  USING (has_role((select auth.uid()), 'hr'::app_role) AND (company_id = get_user_company((select auth.uid()))));
ALTER POLICY "Managers see managed attendance" ON public.attendance_records
  USING (has_role((select auth.uid()), 'manager'::app_role) AND (user_id IN (SELECT get_managed_user_ids((select auth.uid())))));

-- break_logs
ALTER POLICY "Admins see all break logs" ON public.break_logs
  USING (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "HR see company break logs" ON public.break_logs
  USING (has_role((select auth.uid()), 'hr'::app_role) AND (company_id = get_user_company((select auth.uid()))));

-- break_types
ALTER POLICY "Admins can delete break types" ON public.break_types
  USING (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "Admins can insert break types" ON public.break_types
  WITH CHECK (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "Admins can update break types" ON public.break_types
  USING (has_role((select auth.uid()), 'admin'::app_role));

-- companies
ALTER POLICY "Admins can update their own company" ON public.companies
  USING ((id = get_user_company((select auth.uid()))) AND has_role((select auth.uid()), 'admin'::app_role))
  WITH CHECK ((id = get_user_company((select auth.uid()))) AND has_role((select auth.uid()), 'admin'::app_role));

-- company_holidays
ALTER POLICY "Admins manage own company holidays" ON public.company_holidays
  USING (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))))
  WITH CHECK (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))));

-- contact_enquiries
ALTER POLICY "Superadmins can view contact enquiries" ON public.contact_enquiries
  USING (has_role((select auth.uid()), 'superadmin'::app_role));

-- departments
ALTER POLICY "Admins can delete departments" ON public.departments
  USING (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "Admins can insert departments" ON public.departments
  WITH CHECK (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "Admins can manage company departments" ON public.departments
  USING (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))))
  WITH CHECK (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))));
ALTER POLICY "Admins can update departments" ON public.departments
  USING (has_role((select auth.uid()), 'admin'::app_role))
  WITH CHECK (has_role((select auth.uid()), 'admin'::app_role));

-- email_report_log
ALTER POLICY "Admins view own company email log" ON public.email_report_log
  USING (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))));

-- idle_events
ALTER POLICY "Admins see all idle events" ON public.idle_events
  USING (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "HR see company idle events" ON public.idle_events
  USING (has_role((select auth.uid()), 'hr'::app_role) AND (company_id = get_user_company((select auth.uid()))));
ALTER POLICY "Managers see managed idle events" ON public.idle_events
  USING (has_role((select auth.uid()), 'manager'::app_role) AND (user_id IN (SELECT get_managed_user_ids((select auth.uid())))));

-- issue_reports
ALTER POLICY "Admins can view company issue reports" ON public.issue_reports
  USING (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))));

-- profiles
ALTER POLICY "Admins can delete profiles" ON public.profiles
  USING (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "Admins can manage company profiles" ON public.profiles
  USING (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))))
  WITH CHECK (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))));
ALTER POLICY "Admins can update all profiles" ON public.profiles
  USING (has_role((select auth.uid()), 'admin'::app_role))
  WITH CHECK (has_role((select auth.uid()), 'admin'::app_role));
ALTER POLICY "Admins can view company profiles" ON public.profiles
  USING (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))));
ALTER POLICY "HR can view company profiles" ON public.profiles
  USING (has_role((select auth.uid()), 'hr'::app_role) AND (company_id = get_user_company((select auth.uid()))));
ALTER POLICY "Managers can view managed profiles" ON public.profiles
  USING (has_role((select auth.uid()), 'manager'::app_role) AND (user_id IN (SELECT get_managed_user_ids((select auth.uid())))));

-- screenshots
ALTER POLICY "Admins see own company screenshots" ON public.screenshots
  USING (has_role((select auth.uid()), 'admin'::app_role) AND (company_id = get_user_company((select auth.uid()))));
ALTER POLICY "Managers see managed screenshots" ON public.screenshots
  USING (has_role((select auth.uid()), 'manager'::app_role) AND (company_id = get_user_company((select auth.uid()))) AND (user_id IN (SELECT get_managed_user_ids((select auth.uid())))));

-- user_roles
ALTER POLICY "Admins can manage company roles" ON public.user_roles
  USING (has_role((select auth.uid()), 'admin'::app_role) AND (user_id IN (SELECT get_company_member_ids((select auth.uid())))))
  WITH CHECK (has_role((select auth.uid()), 'admin'::app_role) AND (user_id IN (SELECT get_company_member_ids((select auth.uid())))));
ALTER POLICY "Admins can view company roles" ON public.user_roles
  USING (has_role((select auth.uid()), 'admin'::app_role) AND (user_id IN (SELECT get_company_member_ids((select auth.uid())))));
ALTER POLICY "HR can view company roles" ON public.user_roles
  USING (has_role((select auth.uid()), 'hr'::app_role) AND (get_user_company(user_id) = get_user_company((select auth.uid()))));
