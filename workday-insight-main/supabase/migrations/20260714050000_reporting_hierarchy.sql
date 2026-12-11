-- Reporting hierarchy (Keka-style "Reports To" model).
--
-- Adds person-to-person reporting lines + designations on profiles, and moves
-- manager visibility from "same department" to "reporting subtree" — with a
-- department fallback so existing tenants that never assign reporting lines
-- keep exactly today's behavior:
--
--   * manager HAS direct reports  -> sees their subtree (direct + indirect)
--   * manager has NO direct reports -> sees their department (legacy)
--
-- Permission roles (admin/hr/manager/employee) are untouched; reporting lines
-- are structure, not permissions. Designation is a pure label (job title),
-- independent of the permission role.

-- ── 1. Columns ───────────────────────────────────────────────────────────────

ALTER TABLE public.profiles
  ADD COLUMN reports_to uuid REFERENCES public.profiles(user_id) ON DELETE SET NULL,
  ADD COLUMN designation text;

-- No self-reporting: NULL means "top of the tree" (unlike Keka, which forces
-- self-reference — self-edges would complicate the recursive walk for nothing).
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_no_self_report CHECK (reports_to IS NULL OR reports_to <> user_id);

CREATE INDEX idx_profiles_reports_to ON public.profiles (reports_to) WHERE reports_to IS NOT NULL;

-- ── 2. Cycle + tenant guard ──────────────────────────────────────────────────
-- Walks up the chain from the proposed manager; rejects if it reaches the
-- employee (cycle) and rejects cross-company reporting lines. Depth-capped so
-- a corrupt chain can never hang the trigger.

CREATE OR REPLACE FUNCTION public.check_reports_to()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  cur uuid;
  mgr_company uuid;
  depth int := 0;
BEGIN
  IF NEW.reports_to IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.reports_to IS NOT DISTINCT FROM OLD.reports_to THEN
    RETURN NEW;
  END IF;

  SELECT company_id INTO mgr_company FROM public.profiles WHERE user_id = NEW.reports_to;
  IF mgr_company IS DISTINCT FROM NEW.company_id THEN
    RAISE EXCEPTION 'Reporting manager must belong to the same company';
  END IF;

  cur := NEW.reports_to;
  WHILE cur IS NOT NULL AND depth < 100 LOOP
    IF cur = NEW.user_id THEN
      RAISE EXCEPTION 'Reporting cycle: % already reports (directly or indirectly) to this employee', NEW.reports_to;
    END IF;
    SELECT reports_to INTO cur FROM public.profiles WHERE user_id = cur;
    depth := depth + 1;
  END LOOP;

  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_check_reports_to
  BEFORE INSERT OR UPDATE OF reports_to ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.check_reports_to();

-- ── 3. Visibility helper ─────────────────────────────────────────────────────
-- The set of user_ids a manager may see. STABLE + used as `IN (SELECT …)` so
-- the planner evaluates it once per statement (hashed subplan), not per row.
-- Depth cap 50 guards against corrupt data; the trigger prevents real cycles.

CREATE OR REPLACE FUNCTION public.get_managed_user_ids(_manager uuid)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH RECURSIVE subtree AS (
    SELECT p.user_id, 1 AS depth
    FROM public.profiles p
    WHERE p.reports_to = _manager
    UNION ALL
    SELECT p.user_id, s.depth + 1
    FROM public.profiles p
    JOIN subtree s ON p.reports_to = s.user_id
    WHERE s.depth < 50
  )
  SELECT user_id FROM subtree
  UNION
  -- Legacy fallback: a manager with no direct reports keeps department-wide
  -- visibility, so tenants that never adopt reporting lines see no change.
  SELECT p.user_id
  FROM public.profiles p
  WHERE NOT EXISTS (SELECT 1 FROM public.profiles d WHERE d.reports_to = _manager)
    AND p.department_id IS NOT NULL
    AND p.department_id = public.get_user_department(_manager)
$$;

-- ── 4. Manager RLS policies: department -> managed set ──────────────────────
-- Same five policies that existed, same names where sensible; only the
-- predicate changes. Admin/HR/user policies are untouched.

DROP POLICY IF EXISTS "Managers can view department profiles" ON public.profiles;
CREATE POLICY "Managers can view managed profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'manager')
    AND user_id IN (SELECT public.get_managed_user_ids(auth.uid()))
  );

DROP POLICY IF EXISTS "Managers see department attendance" ON public.attendance_records;
CREATE POLICY "Managers see managed attendance"
  ON public.attendance_records FOR SELECT
  USING (
    public.has_role(auth.uid(), 'manager')
    AND user_id IN (SELECT public.get_managed_user_ids(auth.uid()))
  );

DROP POLICY IF EXISTS "Managers see dept screenshots" ON public.screenshots;
CREATE POLICY "Managers see managed screenshots"
  ON public.screenshots FOR SELECT
  USING (
    public.has_role(auth.uid(), 'manager')
    AND user_id IN (SELECT public.get_managed_user_ids(auth.uid()))
  );

DROP POLICY IF EXISTS "Managers see dept idle events" ON public.idle_events;
CREATE POLICY "Managers see managed idle events"
  ON public.idle_events FOR SELECT
  USING (
    public.has_role(auth.uid(), 'manager')
    AND user_id IN (SELECT public.get_managed_user_ids(auth.uid()))
  );

DROP POLICY IF EXISTS "Managers can view dept heartbeats" ON public.agent_heartbeats;
CREATE POLICY "Managers can view managed heartbeats"
  ON public.agent_heartbeats FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'manager')
    AND user_id IN (SELECT public.get_managed_user_ids(auth.uid()))
  );
