-- Bug fix (BUGS.md #6): 7 functions had no SET search_path, flagged by the
-- Supabase security advisor (function_search_path_mutable). 4 of the 7 are
-- SECURITY DEFINER (run with the function owner's elevated privileges) —
-- without a pinned search_path, an unqualified table/function reference
-- inside the body could theoretically resolve against a caller-influenced
-- schema instead of the intended public one. The other 3 are plain trigger
-- functions (lower risk, not SECURITY DEFINER) but fixed for consistency.
--
-- ALTER FUNCTION ... SET search_path only changes the function's config
-- parameter, not its body — no behavior change, matches the pattern already
-- used elsewhere in this schema (auto_set_company_id, regularize_attendance,
-- review_regularization_request all already set this).

ALTER FUNCTION public.backfill_leave_balances_on_new_type() SET search_path = public;
ALTER FUNCTION public.provision_leave_balances_for_new_employee() SET search_path = public;
ALTER FUNCTION public.seed_default_leave_types() SET search_path = public;
ALTER FUNCTION public.increment_leave_used(uuid, uuid, integer, numeric) SET search_path = public;
ALTER FUNCTION public.touch_leave_balances_updated_at() SET search_path = public;
ALTER FUNCTION public.touch_leave_requests_updated_at() SET search_path = public;
ALTER FUNCTION public.touch_regularization_requests_updated_at() SET search_path = public;
