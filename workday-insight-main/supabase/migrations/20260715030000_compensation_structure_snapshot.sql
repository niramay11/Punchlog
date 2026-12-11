-- Migration: snapshot the salary structure onto each compensation version
--
-- Until now a compensation row stored only gross + basic/HRA/special, and the
-- remaining components (conveyance, LTA, …) were RECOMPUTED for display from
-- the employee's *current* structure. That silently rewrites history: move
-- someone from "Staff" to "Executive" and last month's breakdown changes under
-- them. Cosmetic while nothing depends on the components — a correctness bug
-- the moment PF (a % of basic) or HRA exemption is computed from them.
--
-- A compensation version is meant to be immutable, so it now carries the whole
-- breakdown it was created with:
--   salary_structure_id    — which structure was applied (FK, nulled if deleted)
--   salary_structure_name  — its name AT THE TIME, so a rename/delete can't
--                            retroactively relabel a historical payslip
--   components_snapshot    — the resolved component list WITH rupee amounts:
--                            [{id, name, calc, value, amount}, …]
--
-- Nothing recomputes from `salary_structures` after the fact; that table only
-- seeds NEW versions. Existing rows are backfilled from the columns they
-- already have, so every row ends up with an honest snapshot.

ALTER TABLE public.employee_compensation
  ADD COLUMN IF NOT EXISTS salary_structure_id UUID
    REFERENCES public.salary_structures(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS salary_structure_name TEXT,
  ADD COLUMN IF NOT EXISTS components_snapshot JSONB;

ALTER TABLE public.employee_compensation
  ADD CONSTRAINT employee_compensation_snapshot_is_array
  CHECK (components_snapshot IS NULL OR jsonb_typeof(components_snapshot) = 'array');

-- Backfill: rows created under the old basic/HRA/special model already carry
-- their full breakdown in columns — freeze it as a snapshot so they stop
-- depending on the live structure too. `calc: flat` because the amount is now
-- fixed, not a rule to re-evaluate.
UPDATE public.employee_compensation
SET components_snapshot = jsonb_build_array(
      jsonb_build_object('id', 'basic',   'name', 'Basic',
                         'calc', 'flat', 'value', basic_amount,   'amount', basic_amount),
      jsonb_build_object('id', 'hra',     'name', 'HRA',
                         'calc', 'flat', 'value', hra_amount,     'amount', hra_amount),
      jsonb_build_object('id', 'special', 'name', 'Special Allowance',
                         'calc', 'flat', 'value', special_allowance_amount,
                         'amount', special_allowance_amount)
    )
WHERE components_snapshot IS NULL;
