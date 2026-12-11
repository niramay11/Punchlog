-- Migration: flexible per-company CTC component list (payroll module)
--
-- Supersedes the fixed basic/HRA percentages added in 20260714010000 (those
-- columns are left in place, unused, rather than dropped — append-only).
-- A company's package structure is rarely just basic + HRA: conveyance,
-- medical, LTA, DA, education allowance, food/telecom reimbursements etc. all
-- vary company to company, so the structure is data, not columns.
--
-- Shape: ordered array of earning components, each
--   { id, name, calc, value? }
-- where calc is one of:
--   percent_of_gross  — value % of the monthly gross package
--   percent_of_basic  — value % of the component with id 'basic'
--   flat              — a fixed rupee amount per month
--   remainder         — absorbs whatever is left (no value)
--
-- Invariant enforced in the UI: exactly ONE `remainder` component, so the
-- payslip always sums exactly to the monthly gross regardless of rounding.
--
-- Default matches the previous hardcoded behaviour (basic 40% of gross,
-- HRA 50% of basic, special allowance = remainder), so existing companies
-- keep the same breakdown until an admin edits the structure.
--
-- Not in scope here: statutory DEDUCTIONS (PF/ESI/PT/TDS). Those are computed
-- at run time from statutory tables, not from the CTC template — see
-- PAYROLL_DEEP_RESEARCH.md, Phase 2.

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS payroll_ctc_components JSONB NOT NULL
    DEFAULT '[
      {"id": "basic",   "name": "Basic",             "calc": "percent_of_gross", "value": 40},
      {"id": "hra",     "name": "HRA",               "calc": "percent_of_basic", "value": 50},
      {"id": "special", "name": "Special Allowance", "calc": "remainder"}
    ]'::jsonb;

-- Must be a JSON array (the UI always writes the whole list).
ALTER TABLE public.companies
  ADD CONSTRAINT companies_ctc_components_is_array
  CHECK (jsonb_typeof(payroll_ctc_components) = 'array');
