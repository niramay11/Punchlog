-- AI seat allocations: which paid AI tool seats the company has assigned to
-- which employees, and what they cost per month.
--
-- Admin-entered from the Settings page (AI Usage Tracking section) — NOT
-- detected by the agent. This is the ground truth the future AI-usage
-- reports join detected usage against to compute seat waste ("Copilot seat,
-- ₹1,650/mo, last used 47 days ago"). Kept as its own table (not columns on
-- profiles) because one employee can hold several seats (Copilot + ChatGPT).
--
-- `tool` should be a canonical display name (picked from a fixed list in the
-- panel UI, free text allowed for niche tools) so it joins cleanly against
-- detected usage later. Costs are INR — the product bills INR and the buyer
-- thinks in INR; a currency column can come with multi-region.

CREATE TABLE public.ai_seat_allocations (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id      UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tool         TEXT        NOT NULL CHECK (char_length(tool) BETWEEN 1 AND 60),
  plan         TEXT        CHECK (plan IS NULL OR char_length(plan) <= 60),
  monthly_cost_inr NUMERIC(10, 2) NOT NULL CHECK (monthly_cost_inr >= 0),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- One seat per tool per employee; re-assigning a plan is an UPDATE.
  UNIQUE (company_id, user_id, tool)
);

-- Settings page lists a company's allocations; reports roll them up the
-- same way. The UNIQUE index above already covers (company_id, user_id, tool).
CREATE INDEX idx_ai_seat_allocations_company
  ON public.ai_seat_allocations (company_id);

ALTER TABLE public.ai_seat_allocations ENABLE ROW LEVEL SECURITY;

-- Admins manage their own company's allocations directly from the panel
-- (same trust boundary as profiles edits from the Organization page).
-- No employee policies: employees have no panel login. No HR policy yet —
-- add one alongside the reports if HR gets the AI usage view.
CREATE POLICY "Admins manage company AI seats"
  ON public.ai_seat_allocations FOR ALL TO authenticated
  USING (
    (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'superadmin'))
    AND company_id = public.get_user_company(auth.uid())
  )
  WITH CHECK (
    (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'superadmin'))
    AND company_id = public.get_user_company(auth.uid())
  );
