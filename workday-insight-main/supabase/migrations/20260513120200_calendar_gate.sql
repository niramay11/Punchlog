-- Calendar-gated tracking (see SCALING_PLAN.md).
-- Adds the two data sources the agent uses to decide whether "today" is a
-- working day. On non-working days the agent stays fully dormant.
--
-- 1. working_days on shifts (which days of the week the shift applies)
-- 2. company_holidays (per-company holiday calendar)
--
-- Defaults preserve existing behavior — every existing shift becomes Mon-Fri.
-- Older agents that don't read these fields keep running 24/7 as today.

-- ── 1. Working days on shifts ────────────────────────────────────────────────
ALTER TABLE public.shifts
  ADD COLUMN IF NOT EXISTS working_days TEXT[] NOT NULL
  DEFAULT ARRAY['mon','tue','wed','thu','fri'];

-- ── 2. Company holidays ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.company_holidays (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  holiday_date DATE NOT NULL,
  name         TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(company_id, holiday_date)
);

CREATE INDEX IF NOT EXISTS idx_company_holidays_company_date
  ON public.company_holidays(company_id, holiday_date);

ALTER TABLE public.company_holidays ENABLE ROW LEVEL SECURITY;

-- Anyone in the company can read their holidays (employees need this so
-- the agent's get_config call can fetch the list for the current user)
CREATE POLICY "Users see own company holidays"
  ON public.company_holidays FOR SELECT
  TO authenticated
  USING (company_id = public.get_user_company(auth.uid()));

-- Only admins of the same company can manage holidays
CREATE POLICY "Admins manage own company holidays"
  ON public.company_holidays FOR ALL
  TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  );
