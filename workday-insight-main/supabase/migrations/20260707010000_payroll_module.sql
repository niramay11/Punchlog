-- Migration: payroll module (v1 foundation)
--
-- Core payroll: versioned per-employee compensation, monthly payroll periods
-- with a draft -> finalized lifecycle, per-employee payroll items (day-count
-- snapshot + net pay), and free-form adjustments (bonus / advance recovery /
-- reimbursement). See PAYROLL_MODULE_PLAN.md (repo root) for the full design.
--
-- Also bridges leave <-> pay: leave_types.is_paid marks which leave types
-- count as paid days vs loss-of-pay. Backfilled TRUE so no existing company
-- is silently LOP'd by this migration.
--
-- Salary data is sensitive: RLS on all payroll tables is admin/hr only (no
-- manager, no employee) — tighter than leave/regularization tables.

-- ─── Leave <-> pay bridge ────────────────────────────────────────────────────

ALTER TABLE public.leave_types
  ADD COLUMN IF NOT EXISTS is_paid BOOLEAN NOT NULL DEFAULT true;

-- ─── employee_compensation ───────────────────────────────────────────────────
-- Versioned: a raise closes the current row (effective_to) and inserts a new
-- one, so already-finalized periods keep pointing at historically-correct
-- amounts. Exactly one open row (effective_to IS NULL) per employee.

CREATE TABLE public.employee_compensation (
  id                        UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                   UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id                UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  monthly_gross             NUMERIC(12,2) NOT NULL CHECK (monthly_gross >= 0),
  -- Simple display breakdown for a legible payslip; no statutory math in v1.
  basic_amount              NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (basic_amount >= 0),
  hra_amount                NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (hra_amount >= 0),
  special_allowance_amount  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (special_allowance_amount >= 0),
  effective_from            DATE        NOT NULL,
  effective_to              DATE        CHECK (effective_to IS NULL OR effective_to >= effective_from),
  created_by                UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uniq_open_compensation_per_user
  ON public.employee_compensation (user_id)
  WHERE effective_to IS NULL;

CREATE INDEX idx_compensation_company ON public.employee_compensation (company_id);
CREATE INDEX idx_compensation_user    ON public.employee_compensation (user_id, effective_from);

-- ─── payroll_periods ─────────────────────────────────────────────────────────

CREATE TABLE public.payroll_periods (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id     UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  period_year    INTEGER     NOT NULL CHECK (period_year BETWEEN 2020 AND 2100),
  period_month   INTEGER     NOT NULL CHECK (period_month BETWEEN 1 AND 12),
  status         TEXT        NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'finalized')),
  -- calendar_days: divide by the month's real day count. fixed_30: always 30.
  pay_days_basis TEXT        NOT NULL DEFAULT 'calendar_days' CHECK (pay_days_basis IN ('calendar_days', 'fixed_30')),
  generated_at   TIMESTAMPTZ,
  finalized_at   TIMESTAMPTZ,
  finalized_by   UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  -- Reopen audit: who last reopened a finalized period and why.
  reopened_at    TIMESTAMPTZ,
  reopened_by    UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  reopen_reason  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, period_year, period_month)
);

CREATE INDEX idx_payroll_periods_company ON public.payroll_periods (company_id, period_year, period_month);

-- ─── payroll_items ───────────────────────────────────────────────────────────
-- One row per employee per period. All inputs are SNAPSHOTS taken at
-- generation time so a finalized month is immutable even as attendance /
-- compensation move on. Regenerating a draft period rewrites its items.

CREATE TABLE public.payroll_items (
  id                    UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_period_id     UUID        NOT NULL REFERENCES public.payroll_periods(id) ON DELETE CASCADE,
  user_id               UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id            UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  gross_salary          NUMERIC(12,2) NOT NULL CHECK (gross_salary >= 0),
  total_days_in_period  NUMERIC(5,2)  NOT NULL CHECK (total_days_in_period > 0),
  -- Payable window inside the period (clipped by compensation effective_from/to
  -- for mid-month joiners/leavers).
  payable_days          NUMERIC(5,2)  NOT NULL CHECK (payable_days >= 0),
  present_days          NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (present_days >= 0),
  paid_leave_days       NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (paid_leave_days >= 0),
  lop_days              NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (lop_days >= 0),
  lop_amount            NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (lop_amount >= 0),
  overtime_hours        NUMERIC(6,2)  NOT NULL DEFAULT 0 CHECK (overtime_hours >= 0),
  additions_total       NUMERIC(12,2) NOT NULL DEFAULT 0,
  deductions_total      NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_pay               NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (payroll_period_id, user_id)
);

CREATE INDEX idx_payroll_items_period  ON public.payroll_items (payroll_period_id);
CREATE INDEX idx_payroll_items_company ON public.payroll_items (company_id);

-- ─── payroll_adjustments ─────────────────────────────────────────────────────
-- Free-form per-employee line items (bonus, advance recovery, reimbursement).
-- Survive regeneration: keyed to (period, user), re-linked to the fresh item
-- by the generator, so a draft regenerate never eats a hand-entered bonus.

CREATE TABLE public.payroll_adjustments (
  id                 UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  payroll_period_id  UUID        NOT NULL REFERENCES public.payroll_periods(id) ON DELETE CASCADE,
  user_id            UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id         UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  type               TEXT        NOT NULL CHECK (type IN ('addition', 'deduction')),
  label              TEXT        NOT NULL,
  amount             NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  note               TEXT,
  created_by         UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_payroll_adjustments_period_user ON public.payroll_adjustments (payroll_period_id, user_id);

-- ─── RLS: admin + hr of the owning company only ──────────────────────────────
-- Salary data: deliberately excludes 'manager' (unlike leave/regularization)
-- and gives employees no self-read in v1 (employee payslip view is v2).

ALTER TABLE public.employee_compensation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_periods       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_items         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payroll_adjustments   ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Payroll staff manage compensation"
  ON public.employee_compensation FOR ALL TO authenticated
  USING (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'hr', 'superadmin')
    )
  )
  WITH CHECK (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'hr', 'superadmin')
    )
  );

CREATE POLICY "Payroll staff manage periods"
  ON public.payroll_periods FOR ALL TO authenticated
  USING (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'hr', 'superadmin')
    )
  )
  WITH CHECK (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'hr', 'superadmin')
    )
  );

CREATE POLICY "Payroll staff manage items"
  ON public.payroll_items FOR ALL TO authenticated
  USING (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'hr', 'superadmin')
    )
  )
  WITH CHECK (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'hr', 'superadmin')
    )
  );

CREATE POLICY "Payroll staff manage adjustments"
  ON public.payroll_adjustments FOR ALL TO authenticated
  USING (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'hr', 'superadmin')
    )
  )
  WITH CHECK (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'hr', 'superadmin')
    )
  );
