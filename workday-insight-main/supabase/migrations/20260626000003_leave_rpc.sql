-- Migration: leave_rpc
-- increment_leave_used: atomically increments total_used on a leave_balances row.
-- Called by admin-api approve_leave to avoid read-modify-write races.

CREATE OR REPLACE FUNCTION public.increment_leave_used(
  p_user_id       UUID,
  p_leave_type_id UUID,
  p_year          INTEGER,
  p_days          NUMERIC
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.leave_balances
  SET total_used = total_used + p_days,
      updated_at = now()
  WHERE user_id       = p_user_id
    AND leave_type_id = p_leave_type_id
    AND year          = p_year;
END;
$$;
