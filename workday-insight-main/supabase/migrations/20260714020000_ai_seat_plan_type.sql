-- Seat allocations get a plan type: 'single' (individual subscription) or
-- 'team' (part of a team/shared plan). A team plan is stored as one row per
-- covered employee — monthly_cost_inr stays per-member so seat-waste math
-- (idle member x per-member cost) needs no special casing; plan_type lets
-- the panel and reports group/badge team plans.

ALTER TABLE public.ai_seat_allocations
  ADD COLUMN IF NOT EXISTS plan_type TEXT NOT NULL DEFAULT 'single'
  CHECK (plan_type IN ('single', 'team'));
