-- Add max_employees to company_subscriptions
-- 0 = unlimited (free plan / not enforced), >0 = hard cap
ALTER TABLE public.company_subscriptions
  ADD COLUMN IF NOT EXISTS max_employees integer NOT NULL DEFAULT 0;
