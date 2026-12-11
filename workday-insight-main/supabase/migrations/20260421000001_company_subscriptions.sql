-- Migration: Company Subscriptions + superadmin RLS policies
-- Run AFTER 20260421000000_superadmin_and_subscriptions.sql (which adds the 'superadmin' enum value)

-- 1. Create subscription enums
DO $$ BEGIN
  CREATE TYPE public.subscription_plan AS ENUM ('monthly', 'quarterly', 'yearly');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.subscription_status AS ENUM ('active', 'trial', 'pending_payment', 'suspended', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Create company_subscriptions table
CREATE TABLE IF NOT EXISTS public.company_subscriptions (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  plan public.subscription_plan NOT NULL DEFAULT 'monthly',
  status public.subscription_status NOT NULL DEFAULT 'trial',
  started_at timestamptz NOT NULL DEFAULT now(),
  current_period_start date NOT NULL DEFAULT CURRENT_DATE,
  current_period_end date NOT NULL DEFAULT (CURRENT_DATE + INTERVAL '1 month'),
  notes text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. RLS for company_subscriptions
ALTER TABLE public.company_subscriptions ENABLE ROW LEVEL SECURITY;

-- Superadmins can do anything
CREATE POLICY "Superadmins manage all subscriptions"
  ON public.company_subscriptions FOR ALL
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'superadmin'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'superadmin'));

-- Company admins can view their own subscription
CREATE POLICY "Admins view own subscription"
  ON public.company_subscriptions FOR SELECT
  TO authenticated
  USING (
    company_id IN (SELECT company_id FROM public.profiles WHERE user_id = auth.uid())
  );

-- 4. Auto-create subscription when a new company is created
CREATE OR REPLACE FUNCTION public.create_default_subscription()
RETURNS trigger AS $$
BEGIN
  INSERT INTO public.company_subscriptions (company_id, plan, status)
  VALUES (NEW.id, 'monthly', 'trial')
  ON CONFLICT (company_id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS on_company_created ON public.companies;
CREATE TRIGGER on_company_created
  AFTER INSERT ON public.companies
  FOR EACH ROW
  EXECUTE FUNCTION public.create_default_subscription();

-- 5. Backfill subscriptions for existing companies
INSERT INTO public.company_subscriptions (company_id, plan, status)
SELECT id, 'monthly', 'active'
FROM public.companies
ON CONFLICT (company_id) DO NOTHING;

-- 6. Allow superadmins to see all data everywhere (bypasses tenant isolation for support)
CREATE POLICY "Superadmins view all companies"
  ON public.companies FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'superadmin'));

CREATE POLICY "Superadmins view all profiles"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'superadmin'));

CREATE POLICY "Superadmins view all attendance"
  ON public.attendance_records FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'superadmin'));
