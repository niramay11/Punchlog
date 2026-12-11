-- Fix: "infinite recursion detected in policy for relation user_roles".
--
-- The HR user_roles policy added in 20260626000005 scoped by company using an
-- INLINE subquery on public.profiles:
--
--   USING ( has_role(auth.uid(),'hr')
--           AND user_id IN (SELECT p.user_id FROM public.profiles p
--                           WHERE p.company_id = get_user_company(auth.uid())) )
--
-- Evaluating a user_roles policy that expands another RLS-protected table
-- (profiles) can close an RLS evaluation cycle. Because Postgres expands RLS
-- at plan time, this aborts EVERY user_roles lookup with an infinite-recursion
-- error — including the role lookup performed on admin login.
--
-- Replace it with a version that scopes by company using only the existing
-- SECURITY DEFINER helper get_user_company(), which reads profiles WITHOUT
-- triggering RLS. No inline cross-table subquery → no cycle can form.

DROP POLICY IF EXISTS "HR can view company roles" ON public.user_roles;
CREATE POLICY "HR can view company roles"
  ON public.user_roles FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND public.get_user_company(user_id) = public.get_user_company(auth.uid())
  );

-- Defensive: ensure HR has NO read access to screenshots. The first revision of
-- 20260626000005 created this policy; if that revision was the one applied, the
-- policy still exists on the DB. Dropping it here makes the live state match the
-- intended "HR cannot view employee screen captures" rule regardless.
DROP POLICY IF EXISTS "HR see company screenshots" ON public.screenshots;
