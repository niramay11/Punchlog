-- Migration: per-company CTC structure (payroll module)
--
-- How a monthly gross package splits into salary components, configured by
-- each company (Settings -> Salaries -> CTC structure):
--   basic             = payroll_basic_percent % of monthly gross
--   hra               = payroll_hra_percent % of basic
--   special allowance = remainder (payslip always sums to gross)
--
-- Consumed by the admin panel when setting/revising a salary — the computed
-- amounts are stored on employee_compensation as usual, so historical rows
-- remain snapshots and are unaffected by later structure changes.
--
-- Defaults follow the common Indian convention: basic 40% of gross,
-- HRA 50% of basic.

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS payroll_basic_percent NUMERIC(5,2) NOT NULL DEFAULT 40
    CHECK (payroll_basic_percent >= 0 AND payroll_basic_percent <= 100),
  ADD COLUMN IF NOT EXISTS payroll_hra_percent NUMERIC(5,2) NOT NULL DEFAULT 50
    CHECK (payroll_hra_percent >= 0 AND payroll_hra_percent <= 100);

-- basic + hra can never exceed gross: basic% * (1 + hra%/100) <= 100.
ALTER TABLE public.companies
  ADD CONSTRAINT companies_payroll_split_valid
  CHECK (payroll_basic_percent * (1 + payroll_hra_percent / 100) <= 100);
