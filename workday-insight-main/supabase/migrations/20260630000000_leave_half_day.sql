-- Half-day leave support.
--
-- A half-day request covers a single working day and counts as 0.5 toward the
-- balance (total_days / total_used are already NUMERIC, so 0.5 flows through the
-- approve_leave → increment_leave_used path unchanged). `half_day_period` records
-- which half so attendance/payroll can reason about it.
--
-- NOTE: append-only migration — do not edit in place. See workday-insight-main/CLAUDE.md.

ALTER TABLE public.leave_requests
  ADD COLUMN IF NOT EXISTS is_half_day     BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS half_day_period TEXT
    CHECK (half_day_period IN ('first_half', 'second_half'));

-- A half-day request must be a single day with a period set; a full-day request
-- must not carry a period. Existing rows (is_half_day=false, period=null) pass.
ALTER TABLE public.leave_requests
  ADD CONSTRAINT leave_requests_half_day_chk CHECK (
    (is_half_day AND start_date = end_date AND half_day_period IS NOT NULL)
    OR (NOT is_half_day AND half_day_period IS NULL)
  );
