-- Migration: named salary structures, assigned per employee (payroll module)
--
-- One CTC template per company is not enough: grades/bands genuinely differ
-- (an executive package carries LTA + car allowance an intern's doesn't; a
-- metro employee's HRA slab differs from a non-metro one). The industry model
-- — and the one used here — is a small set of NAMED structures that employees
-- are assigned to, NOT free-form components per individual. Within a band,
-- every package follows identical rules; that's what keeps payroll auditable.
--
-- Supersedes companies.payroll_ctc_components (20260715010000), which is left
-- in place (append-only) and used here only to seed each company's default.
--
-- Component shape is unchanged — see 20260715010000 for the calc bases
-- (percent_of_gross / percent_of_basic / flat / remainder).

CREATE TABLE public.salary_structures (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name        TEXT        NOT NULL,
  components  JSONB       NOT NULL DEFAULT '[
    {"id": "basic",   "name": "Basic",             "calc": "percent_of_gross", "value": 40},
    {"id": "hra",     "name": "HRA",               "calc": "percent_of_basic", "value": 50},
    {"id": "special", "name": "Special Allowance", "calc": "remainder"}
  ]'::jsonb,
  -- The structure applied to employees with no explicit assignment.
  is_default  BOOLEAN     NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (jsonb_typeof(components) = 'array')
);

-- At most one default per company.
CREATE UNIQUE INDEX uniq_default_salary_structure_per_company
  ON public.salary_structures (company_id)
  WHERE is_default;

CREATE UNIQUE INDEX uniq_salary_structure_name_per_company
  ON public.salary_structures (company_id, lower(name));

CREATE INDEX idx_salary_structures_company ON public.salary_structures (company_id);

-- Employee → structure. NULL means "use the company default", so existing
-- employees keep working without a backfill.
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS salary_structure_id UUID
    REFERENCES public.salary_structures(id) ON DELETE SET NULL;

CREATE INDEX idx_profiles_salary_structure ON public.profiles (salary_structure_id);

-- Seed: every existing company gets its current CTC template as "Default",
-- so nothing changes for anyone until an admin adds a second structure.
INSERT INTO public.salary_structures (company_id, name, components, is_default)
SELECT
  c.id,
  'Default',
  COALESCE(c.payroll_ctc_components, '[
    {"id": "basic",   "name": "Basic",             "calc": "percent_of_gross", "value": 40},
    {"id": "hra",     "name": "HRA",               "calc": "percent_of_basic", "value": 50},
    {"id": "special", "name": "Special Allowance", "calc": "remainder"}
  ]'::jsonb),
  true
FROM public.companies c;

-- ─── RLS: admin + hr of the owning company only (same posture as payroll) ────

ALTER TABLE public.salary_structures ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Payroll staff manage salary structures"
  ON public.salary_structures FOR ALL TO authenticated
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
