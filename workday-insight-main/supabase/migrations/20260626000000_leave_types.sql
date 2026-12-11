-- Migration: leave_types
-- Per-company leave category definitions (Casual, Sick, Earned, etc.)
-- Admins configure these; employees see them when applying for leave.

CREATE TABLE public.leave_types (
  id                    UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name                  TEXT        NOT NULL,
  total_days_per_year   INTEGER     NOT NULL DEFAULT 12,
  carry_forward         BOOLEAN     NOT NULL DEFAULT false,
  max_carry_forward_days INTEGER    NOT NULL DEFAULT 0,
  color                 TEXT        NOT NULL DEFAULT '#3B82F6',
  is_active             BOOLEAN     NOT NULL DEFAULT true,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, name)
);

ALTER TABLE public.leave_types ENABLE ROW LEVEL SECURITY;

-- Any authenticated user in the same company can read active leave types
CREATE POLICY "Company members can view leave types"
  ON public.leave_types FOR SELECT
  TO authenticated
  USING (company_id = public.get_user_company(auth.uid()));

-- Only admins can create / modify leave types
CREATE POLICY "Admins can manage leave types"
  ON public.leave_types FOR ALL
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

-- Index for per-company lookups
CREATE INDEX idx_leave_types_company_id ON public.leave_types (company_id);
