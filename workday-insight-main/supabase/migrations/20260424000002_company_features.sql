-- Per-company feature flags.
-- Controlled by superadmin via the SubscriptionDialog.
-- Array shape lets us add new features later without another schema change.
-- Default includes 'screenshots' so existing companies keep current behavior.

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS features TEXT[] NOT NULL DEFAULT ARRAY['screenshots']::TEXT[];
