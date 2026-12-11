-- User-submitted issue reports ("Report an issue" from the profile menu).
--
-- Any authenticated user (employee / HR / admin) can file a report scoped to
-- their own identity + company. Users can read their own reports; admins can
-- read all reports for their company.

CREATE TABLE public.issue_reports (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message     text NOT NULL,
  status      text NOT NULL DEFAULT 'open',
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.issue_reports ENABLE ROW LEVEL SECURITY;

-- Anyone in the company can file a report (must be their own identity + company).
CREATE POLICY "Users can file issue reports"
  ON public.issue_reports FOR INSERT TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND company_id = public.get_user_company(auth.uid())
  );

-- Users can see the reports they filed.
CREATE POLICY "Users can view own issue reports"
  ON public.issue_reports FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- Admins can see all reports for their company.
CREATE POLICY "Admins can view company issue reports"
  ON public.issue_reports FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  );

CREATE INDEX idx_issue_reports_company_created
  ON public.issue_reports (company_id, created_at DESC);
