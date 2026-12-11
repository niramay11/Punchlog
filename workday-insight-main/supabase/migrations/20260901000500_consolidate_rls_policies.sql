-- Bug fixes (BUGS.md #8 addendum + #9).
--
-- PART A — Bug #8 addendum: the original detection query for #8 missed
-- auth.uid() calls sitting inside EXISTS(...) subqueries (a flawed regex —
-- it excluded matches immediately followed by a closing paren, which
-- includes almost every EXISTS-subquery usage by coincidence of
-- parenthesization, not because they were actually already wrapped).
-- Re-scanned and found 11 more affected policies, all on payroll/admin
-- tables using the "EXISTS (SELECT 1 FROM user_roles WHERE user_id =
-- auth.uid() ...)" pattern. Same fix as before: wrap as (select auth.uid()).
--
-- PART B — Bug #9: 18 (table, action) pairs had multiple permissive
-- policies evaluated and OR'd together by Postgres at query time anyway —
-- consolidating them into one policy per pair is mathematically identical
-- (Postgres already combines permissive policies with OR; for UPDATE this
-- holds independently for USING and WITH CHECK, not paired per-policy, so
-- combining USING-with-USING and WITH CHECK-with-WITH CHECK preserves exact
-- behavior). Every combined USING/WITH CHECK below was built by literally
-- OR-ing the original policies' expressions, pulled verbatim from
-- pg_policies — no condition was reworded or dropped.

-- ============================================================
-- PART A — auth.uid() wrap, EXISTS-subquery pattern (11 policies)
-- ============================================================

ALTER POLICY "Superadmins manage all subscriptions" ON public.company_subscriptions
  USING (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = 'superadmin'::app_role))
  WITH CHECK (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = 'superadmin'::app_role));

ALTER POLICY "Payroll staff manage bank details" ON public.employee_bank_details
  USING ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))))
  WITH CHECK ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))));

ALTER POLICY "Payroll staff manage compensation" ON public.employee_compensation
  USING ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))))
  WITH CHECK ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))));

ALTER POLICY "Admins can manage leave balances" ON public.leave_balances
  USING ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'superadmin'::app_role]))))
  WITH CHECK ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'superadmin'::app_role]))));

ALTER POLICY "Admins can manage leave types" ON public.leave_types
  USING ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'superadmin'::app_role]))))
  WITH CHECK ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'superadmin'::app_role]))));

ALTER POLICY "Admins manage live view sessions in their company" ON public.live_view_sessions
  USING ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'superadmin'::app_role]))))
  WITH CHECK ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'superadmin'::app_role]))));

ALTER POLICY "Payroll staff manage adjustments" ON public.payroll_adjustments
  USING ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))))
  WITH CHECK ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))));

ALTER POLICY "Payroll staff manage items" ON public.payroll_items
  USING ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))))
  WITH CHECK ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))));

ALTER POLICY "Payroll staff manage periods" ON public.payroll_periods
  USING ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))))
  WITH CHECK ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))));

ALTER POLICY "Payroll staff manage salary structures" ON public.salary_structures
  USING ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))))
  WITH CHECK ((company_id = get_user_company((select auth.uid()))) AND (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'hr'::app_role, 'superadmin'::app_role]))));

ALTER POLICY "Employees can cancel own pending regularization requests" ON public.regularization_requests
  USING ((user_id = (select auth.uid())) AND (status = 'pending'::text))
  WITH CHECK ((user_id = (select auth.uid())) AND (status = 'cancelled'::text));

-- ============================================================
-- PART B — consolidate duplicate permissive policies (18 groups)
-- ============================================================

-- activity_logs / SELECT (3 -> 1)
DROP POLICY "Admins see all activity" ON public.activity_logs;
DROP POLICY "HR see company activity" ON public.activity_logs;
DROP POLICY "Users see own activity" ON public.activity_logs;
CREATE POLICY "Combined read access" ON public.activity_logs
  FOR SELECT USING (
    has_role((select auth.uid()), 'admin'::app_role)
    OR (has_role((select auth.uid()), 'hr'::app_role) AND company_id = get_user_company((select auth.uid())))
    OR ((user_id = (select auth.uid())) AND action <> 'screenshot'::text)
  );

-- agent_heartbeats / SELECT (4 -> 1)
DROP POLICY "Admins can view all heartbeats" ON public.agent_heartbeats;
DROP POLICY "HR see company heartbeats" ON public.agent_heartbeats;
DROP POLICY "Managers can view managed heartbeats" ON public.agent_heartbeats;
DROP POLICY "Users can view own heartbeat" ON public.agent_heartbeats;
CREATE POLICY "Combined read access" ON public.agent_heartbeats
  FOR SELECT TO authenticated USING (
    has_role((select auth.uid()), 'admin'::app_role)
    OR (has_role((select auth.uid()), 'hr'::app_role) AND company_id = get_user_company((select auth.uid())))
    OR (has_role((select auth.uid()), 'manager'::app_role) AND user_id IN (SELECT get_managed_user_ids((select auth.uid()))))
    OR (user_id = (select auth.uid()))
  );

-- app_usage_logs / SELECT (2 -> 1)
DROP POLICY "Admins see company app usage" ON public.app_usage_logs;
DROP POLICY "HR see company app usage" ON public.app_usage_logs;
CREATE POLICY "Combined read access" ON public.app_usage_logs
  FOR SELECT TO authenticated USING (
    ((has_role((select auth.uid()), 'admin'::app_role) OR has_role((select auth.uid()), 'superadmin'::app_role)) AND company_id = get_user_company((select auth.uid())))
    OR (has_role((select auth.uid()), 'hr'::app_role) AND company_id = get_user_company((select auth.uid())))
  );

-- attendance_records / SELECT (5 -> 1)
DROP POLICY "Admins see all attendance" ON public.attendance_records;
DROP POLICY "HR see company attendance" ON public.attendance_records;
DROP POLICY "Managers see managed attendance" ON public.attendance_records;
DROP POLICY "Superadmins view all attendance" ON public.attendance_records;
DROP POLICY "Users see own attendance" ON public.attendance_records;
CREATE POLICY "Combined read access" ON public.attendance_records
  FOR SELECT USING (
    has_role((select auth.uid()), 'admin'::app_role)
    OR (has_role((select auth.uid()), 'hr'::app_role) AND company_id = get_user_company((select auth.uid())))
    OR (has_role((select auth.uid()), 'manager'::app_role) AND user_id IN (SELECT get_managed_user_ids((select auth.uid()))))
    OR (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = 'superadmin'::app_role))
    OR (user_id = (select auth.uid()))
  );

-- attendance_records / UPDATE (2 -> 1)
DROP POLICY "Admins update all attendance" ON public.attendance_records;
DROP POLICY "Users update own attendance" ON public.attendance_records;
CREATE POLICY "Combined update access" ON public.attendance_records
  FOR UPDATE USING (
    has_role((select auth.uid()), 'admin'::app_role)
    OR (user_id = (select auth.uid()))
  );

-- attendance_regularizations / SELECT (2 -> 1)
DROP POLICY "Admins view own-company regularizations" ON public.attendance_regularizations;
DROP POLICY "Superadmins view all regularizations" ON public.attendance_regularizations;
CREATE POLICY "Combined read access" ON public.attendance_regularizations
  FOR SELECT TO authenticated USING (
    (EXISTS (SELECT 1 FROM user_roles ur JOIN profiles p ON p.user_id = ur.user_id
      WHERE ur.user_id = (select auth.uid()) AND ur.role = 'admin'::app_role AND p.company_id = attendance_regularizations.company_id))
    OR (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = 'superadmin'::app_role))
  );

-- break_logs / SELECT (3 -> 1)
DROP POLICY "Admins see all break logs" ON public.break_logs;
DROP POLICY "HR see company break logs" ON public.break_logs;
DROP POLICY "Users see own break logs" ON public.break_logs;
CREATE POLICY "Combined read access" ON public.break_logs
  FOR SELECT TO authenticated USING (
    has_role((select auth.uid()), 'admin'::app_role)
    OR (has_role((select auth.uid()), 'hr'::app_role) AND company_id = get_user_company((select auth.uid())))
    OR (user_id = (select auth.uid()))
  );

-- companies / SELECT (2 -> 1)
DROP POLICY "Superadmins view all companies" ON public.companies;
DROP POLICY "Users can view their own company" ON public.companies;
CREATE POLICY "Combined read access" ON public.companies
  FOR SELECT TO authenticated USING (
    (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = 'superadmin'::app_role))
    OR (id = get_user_company((select auth.uid())))
  );

-- idle_events / SELECT (4 -> 1)
DROP POLICY "Admins see all idle events" ON public.idle_events;
DROP POLICY "HR see company idle events" ON public.idle_events;
DROP POLICY "Managers see managed idle events" ON public.idle_events;
DROP POLICY "Users see own idle events" ON public.idle_events;
CREATE POLICY "Combined read access" ON public.idle_events
  FOR SELECT USING (
    has_role((select auth.uid()), 'admin'::app_role)
    OR (has_role((select auth.uid()), 'hr'::app_role) AND company_id = get_user_company((select auth.uid())))
    OR (has_role((select auth.uid()), 'manager'::app_role) AND user_id IN (SELECT get_managed_user_ids((select auth.uid()))))
    OR (user_id = (select auth.uid()))
  );

-- issue_reports / SELECT (2 -> 1)
DROP POLICY "Admins can view company issue reports" ON public.issue_reports;
DROP POLICY "Users can view own issue reports" ON public.issue_reports;
CREATE POLICY "Combined read access" ON public.issue_reports
  FOR SELECT TO authenticated USING (
    (has_role((select auth.uid()), 'admin'::app_role) AND company_id = get_user_company((select auth.uid())))
    OR (user_id = (select auth.uid()))
  );

-- leave_balances / SELECT (2 -> 1)
DROP POLICY "Admins and managers can view company leave balances" ON public.leave_balances;
DROP POLICY "Employees can view own leave balances" ON public.leave_balances;
CREATE POLICY "Combined read access" ON public.leave_balances
  FOR SELECT TO authenticated USING (
    (company_id = get_user_company((select auth.uid())) AND EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'manager'::app_role, 'superadmin'::app_role])))
    OR (user_id = (select auth.uid()))
  );

-- leave_requests / SELECT (2 -> 1)
DROP POLICY "Admins and managers can view company leave requests" ON public.leave_requests;
DROP POLICY "Employees can view own leave requests" ON public.leave_requests;
CREATE POLICY "Combined read access" ON public.leave_requests
  FOR SELECT TO authenticated USING (
    (company_id = get_user_company((select auth.uid())) AND EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'manager'::app_role, 'superadmin'::app_role])))
    OR (user_id = (select auth.uid()))
  );

-- leave_requests / UPDATE (2 -> 1) — USING's OR-with-USING, WITH CHECK's OR-with-WITH CHECK
-- independently (Postgres's actual multi-permissive-policy semantics for
-- UPDATE), so this is NOT cross-pairing conditions that weren't paired before.
DROP POLICY "Admins and managers can review leave requests" ON public.leave_requests;
DROP POLICY "Employees can cancel own pending requests" ON public.leave_requests;
CREATE POLICY "Combined update access" ON public.leave_requests
  FOR UPDATE TO authenticated
  USING (
    (company_id = get_user_company((select auth.uid())) AND EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'manager'::app_role, 'superadmin'::app_role])))
    OR ((user_id = (select auth.uid())) AND status = 'pending'::text)
  )
  WITH CHECK (
    (company_id = get_user_company((select auth.uid())) AND EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'manager'::app_role, 'superadmin'::app_role])))
    OR ((user_id = (select auth.uid())) AND status = 'cancelled'::text)
  );

-- profiles / SELECT (5 -> 1)
DROP POLICY "Admins can view company profiles" ON public.profiles;
DROP POLICY "HR can view company profiles" ON public.profiles;
DROP POLICY "Managers can view managed profiles" ON public.profiles;
DROP POLICY "Superadmins view all profiles" ON public.profiles;
DROP POLICY "Users can view own profile" ON public.profiles;
CREATE POLICY "Combined read access" ON public.profiles
  FOR SELECT TO authenticated USING (
    (has_role((select auth.uid()), 'admin'::app_role) AND company_id = get_user_company((select auth.uid())))
    OR (has_role((select auth.uid()), 'hr'::app_role) AND company_id = get_user_company((select auth.uid())))
    OR (has_role((select auth.uid()), 'manager'::app_role) AND user_id IN (SELECT get_managed_user_ids((select auth.uid()))))
    OR (EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = 'superadmin'::app_role))
    OR (user_id = (select auth.uid()))
  );

-- profiles / UPDATE (2 -> 1)
DROP POLICY "Admins can update all profiles" ON public.profiles;
DROP POLICY "Users can update own profile" ON public.profiles;
CREATE POLICY "Combined update access" ON public.profiles
  FOR UPDATE TO authenticated
  USING (has_role((select auth.uid()), 'admin'::app_role) OR (user_id = (select auth.uid())))
  WITH CHECK (has_role((select auth.uid()), 'admin'::app_role) OR (user_id = (select auth.uid())));

-- regularization_requests / SELECT (2 -> 1)
DROP POLICY "Admins and managers can view company regularization requests" ON public.regularization_requests;
DROP POLICY "Employees can view own regularization requests" ON public.regularization_requests;
CREATE POLICY "Combined read access" ON public.regularization_requests
  FOR SELECT TO authenticated USING (
    (company_id = get_user_company((select auth.uid())) AND EXISTS (SELECT 1 FROM user_roles WHERE user_roles.user_id = (select auth.uid()) AND user_roles.role = ANY (ARRAY['admin'::app_role, 'manager'::app_role, 'superadmin'::app_role])))
    OR (user_id = (select auth.uid()))
  );

-- screenshots / SELECT (3 -> 1)
DROP POLICY "Admins see own company screenshots" ON public.screenshots;
DROP POLICY "Managers see managed screenshots" ON public.screenshots;
DROP POLICY "Users see own screenshots" ON public.screenshots;
CREATE POLICY "Combined read access" ON public.screenshots
  FOR SELECT USING (
    (has_role((select auth.uid()), 'admin'::app_role) AND company_id = get_user_company((select auth.uid())))
    OR (has_role((select auth.uid()), 'manager'::app_role) AND company_id = get_user_company((select auth.uid())) AND user_id IN (SELECT get_managed_user_ids((select auth.uid()))))
    OR ((user_id = (select auth.uid())) AND company_id = get_user_company((select auth.uid())))
  );

-- user_roles / SELECT (3 -> 1)
DROP POLICY "Admins can view company roles" ON public.user_roles;
DROP POLICY "HR can view company roles" ON public.user_roles;
DROP POLICY "Users can view own role" ON public.user_roles;
CREATE POLICY "Combined read access" ON public.user_roles
  FOR SELECT TO authenticated USING (
    (has_role((select auth.uid()), 'admin'::app_role) AND user_id IN (SELECT get_company_member_ids((select auth.uid()))))
    OR (has_role((select auth.uid()), 'hr'::app_role) AND get_user_company(user_id) = get_user_company((select auth.uid())))
    OR (user_id = (select auth.uid()))
  );
