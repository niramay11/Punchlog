-- Migration: leave_balances
-- Per-employee, per-leave-type, per-year allocation and usage tracking.
-- total_used is updated by the approve_leave action in admin-api (not by triggers)
-- so the number is always consistent with approved leave_requests rows.

CREATE TABLE public.leave_balances (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id       UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  leave_type_id    UUID        NOT NULL REFERENCES public.leave_types(id) ON DELETE CASCADE,
  year             INTEGER     NOT NULL DEFAULT EXTRACT(YEAR FROM now()),
  total_allocated  NUMERIC     NOT NULL DEFAULT 0,
  total_used       NUMERIC     NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, leave_type_id, year)
);

ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;

-- Employees can read their own balance
CREATE POLICY "Employees can view own leave balances"
  ON public.leave_balances FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- Admins and managers can read all balances in their company
CREATE POLICY "Admins and managers can view company leave balances"
  ON public.leave_balances FOR SELECT
  TO authenticated
  USING (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'manager', 'superadmin')
    )
  );

-- Only admins can write balance rows (allocation adjustments)
CREATE POLICY "Admins can manage leave balances"
  ON public.leave_balances FOR ALL
  TO authenticated
  USING (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')
    )
  )
  WITH CHECK (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'superadmin')
    )
  );

CREATE INDEX idx_leave_balances_user_id   ON public.leave_balances (user_id);
CREATE INDEX idx_leave_balances_company   ON public.leave_balances (company_id);
CREATE INDEX idx_leave_balances_type_year ON public.leave_balances (leave_type_id, year);

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION public.touch_leave_balances_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_leave_balances_updated_at
  BEFORE UPDATE ON public.leave_balances
  FOR EACH ROW EXECUTE FUNCTION public.touch_leave_balances_updated_at();
