-- Neither employees nor HR may learn that screenshots are being captured —
-- only admins can see screenshot-capture activity.
--
-- The employee self-service portal now shows each person their own activity
-- timeline. Activity is read straight from `activity_logs` under the
-- "Users see own activity" policy, which previously exposed EVERY action for the
-- caller — including `action = 'screenshot'` rows. The UI hides those rows, but
-- a hand-crafted query (or the network tab) could still reveal them.
--
-- Tighten both the employee self-read policy and the HR company-read policy so
-- they can read activity EXCEPT screenshot-capture events. Admins keep the
-- separate "Admins see all activity" policy (full visibility); the agent's
-- INSERT policy is unchanged so capture events are still recorded.
--
-- NOTE: append-only migration — do not edit in place. See workday-insight-main/CLAUDE.md.

-- Employees: own activity, minus screenshot captures.
DROP POLICY IF EXISTS "Users see own activity" ON public.activity_logs;

CREATE POLICY "Users see own activity" ON public.activity_logs
  FOR SELECT
  USING (user_id = auth.uid() AND action <> 'screenshot');

-- HR: company-wide activity, minus screenshot captures.
-- (Mirrors the policy created in 20260626000005_hr_monitoring_rls.sql, plus the
-- screenshot exclusion.)
DROP POLICY IF EXISTS "HR see company activity" ON public.activity_logs;

CREATE POLICY "HR see company activity" ON public.activity_logs
  FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND company_id = public.get_user_company(auth.uid())
    AND action <> 'screenshot'
  );
