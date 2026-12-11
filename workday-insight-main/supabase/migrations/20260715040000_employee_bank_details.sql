-- Migration: employee bank details (payroll module)
--
-- Beneficiary details for salary payout. Deliberately a SEPARATE table, not
-- columns on `profiles`: profiles has broad read policies (a manager sees their
-- department, an employee sees their own row), and Postgres RLS is row-level —
-- it can't hide just the bank columns. Isolating the data lets it carry its
-- own admin/HR-only policy, the same posture as employee_compensation.
--
-- One row per employee (upserted on user_id). No versioning: unlike salary,
-- bank details have no historical-accuracy requirement — the current value is
-- all payroll needs.
--
-- Consumed by the Bank Export Engine (src/lib/bankExport.ts) to fill the
-- beneficiary account / IFSC columns of each bank's transfer file.

CREATE TABLE public.employee_bank_details (
  id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID        NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id           UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  account_holder_name  TEXT,
  account_number       TEXT,
  ifsc                 TEXT,
  bank_name            TEXT,
  account_type         TEXT        CHECK (account_type IS NULL OR account_type IN ('savings', 'current')),
  updated_by           UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_bank_details_company ON public.employee_bank_details (company_id);

-- ─── RLS: admin + hr of the owning company only ──────────────────────────────
-- Same posture as employee_compensation — no manager, no employee. (Employee
-- self-service would need an employee-facing portal, which doesn't exist yet;
-- until then admin/HR enter these from the employee profile.)

ALTER TABLE public.employee_bank_details ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Payroll staff manage bank details"
  ON public.employee_bank_details FOR ALL TO authenticated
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
