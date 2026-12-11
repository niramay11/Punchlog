-- Backfill: ensure every employee has a leave_balances row for every active
-- leave type for the current year.
--
-- The provision/backfill triggers (20260626000001/02) only cover NEW profiles
-- and NEW leave types going forward. Employees and leave types that already
-- existed when the leave feature shipped never got their balance rows, so the
-- employee dashboard shows only a subset of leave types (and they can't apply
-- for the missing ones, since apply_leave needs a balance row).
--
-- This fills the gaps once. ON CONFLICT keeps any existing allocation/usage.
-- Future employees/types are handled by the triggers, so this is one-time.

INSERT INTO public.leave_balances (user_id, company_id, leave_type_id, year, total_allocated, total_used)
SELECT
  p.user_id,
  p.company_id,
  lt.id,
  EXTRACT(YEAR FROM now())::int,
  lt.total_days_per_year,
  0
FROM public.profiles p
JOIN public.leave_types lt
  ON lt.company_id = p.company_id
 AND lt.is_active = true
WHERE p.company_id IS NOT NULL
ON CONFLICT (user_id, leave_type_id, year) DO NOTHING;
