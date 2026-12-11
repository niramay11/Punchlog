-- Sets a monthly salary for the 8 synthetic demo employees, using the demo
-- company's existing default salary structure ("Default": Basic 40% of
-- gross, HRA 50% of basic, Tax and deductions 1% of basic, Special
-- Allowance = remainder).
--
-- This does NOT create payroll_periods/payroll_items directly — those are
-- computed server-side by admin-api's generate_payroll_preview action from
-- real attendance/leave data. Once these salaries exist, visiting /payroll
-- as the demo admin auto-generates the draft register for the current
-- month (Payroll.tsx already does this on load for any period-less month).
--
-- effective_from is set a year back from whenever this runs, so it's valid
-- no matter which month the register ends up being generated for.

BEGIN;

WITH structure AS (
  SELECT id AS structure_id, name AS structure_name
  FROM salary_structures
  WHERE company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03' AND is_default = true
  LIMIT 1
),
salaries (email, gross) AS (
  VALUES
    ('aarav.mehta@punchlogdemo.test',   60000),
    ('priya.nair@punchlogdemo.test',    35000),
    ('rohan.kapoor@punchlogdemo.test',  40000),
    ('sneha.iyer@punchlogdemo.test',    70000),
    ('vikram.rao@punchlogdemo.test',    28000),
    ('akhilesh.rane@punchlogdemo.test', 55000),
    ('meer.patil@punchlogdemo.test',    38000),
    ('shivang.goswami@punchlogdemo.test', 65000)
),
computed AS (
  SELECT
    p.user_id,
    s.gross::numeric AS gross,
    round(s.gross * 0.40, 2) AS basic,
    round(round(s.gross * 0.40, 2) * 0.50, 2) AS hra,
    round(round(s.gross * 0.40, 2) * 0.01, 2) AS tax_ded
  FROM salaries s
  JOIN profiles p ON p.email = s.email
)
INSERT INTO employee_compensation (
  id, user_id, company_id, monthly_gross, basic_amount, hra_amount, special_allowance_amount,
  effective_from, effective_to, salary_structure_id, salary_structure_name, components_snapshot, created_at
)
SELECT
  gen_random_uuid(),
  c.user_id,
  '2e7b3f6c-662a-4ef7-b83d-b382c466bb03',
  c.gross,
  c.basic,
  c.hra,
  c.gross - c.basic - c.hra - c.tax_ded,
  (CURRENT_DATE - INTERVAL '1 year')::date,
  NULL,
  st.structure_id,
  st.structure_name,
  jsonb_build_array(
    jsonb_build_object('id', 'basic', 'name', 'Basic', 'calc', 'percent_of_gross', 'value', 40, 'amount', c.basic),
    jsonb_build_object('id', 'hra', 'name', 'HRA', 'calc', 'percent_of_basic', 'value', 50, 'amount', c.hra),
    jsonb_build_object('id', 'component_4', 'name', 'Tax and deductions', 'calc', 'percent_of_basic', 'value', 1, 'amount', c.tax_ded),
    jsonb_build_object('id', 'special', 'name', 'Special Allowance', 'calc', 'remainder', 'amount', c.gross - c.basic - c.hra - c.tax_ded)
  ),
  now()
FROM computed c CROSS JOIN structure st;

COMMIT;

-- Verify afterwards:
-- select p.full_name, ec.monthly_gross from employee_compensation ec
-- join profiles p on p.user_id = ec.user_id
-- where ec.company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03' and ec.effective_to is null
-- order by p.full_name;
