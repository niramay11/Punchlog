-- Email reports pipeline — makes the Settings → "Notifications & Email"
-- toggles actually send mail (they previously only stored a preference).
--
--   email_daily_report        → per-company daily attendance summary, sent to
--                               every admin's account email after shift end.
--   email_monthly_payroll_csv → payroll-ready CSV attachment on the 1st of
--                               each month for the previous month.
--
-- Delivery is done by the `email-reports` edge function (Resend API). This
-- migration provides:
--   1. email_report_log — dedupe ledger so cron re-runs never double-send.
--   2. A shared cron secret in app_settings (global row) that the function
--      requires via the x-cron-key header.
--   3. pg_cron schedules that invoke the function via pg_net.
--
-- Deploy checklist (see also the function file header):
--   supabase secrets set RESEND_API_KEY=... [EMAIL_FROM="PunchLog <reports@yourdomain>"]
--   supabase functions deploy email-reports --no-verify-jwt

-- 1. Dedupe ledger ------------------------------------------------------------
CREATE TABLE public.email_report_log (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('daily', 'monthly')),
  -- The day the daily report covers, or the first day of the month a payroll
  -- CSV covers. One send per (company, kind, period).
  period      date NOT NULL,
  recipients  text[] NOT NULL DEFAULT '{}',
  sent_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, kind, period)
);

ALTER TABLE public.email_report_log ENABLE ROW LEVEL SECURITY;

-- Writes happen only via the service-role edge function (bypasses RLS).
-- Admins can read their own company's send history for debugging.
CREATE POLICY "Admins view own company email log"
  ON public.email_report_log FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  );

-- 2. Cron shared secret (global app_settings row) -----------------------------
INSERT INTO public.app_settings (key, value)
SELECT 'email_cron_key', encode(extensions.gen_random_bytes(32), 'hex')
WHERE NOT EXISTS (
  SELECT 1 FROM public.app_settings WHERE key = 'email_cron_key' AND company_id IS NULL
);

-- 3. Schedules ----------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Daily job: every 30 minutes. The function itself decides per company whether
-- its shift has ended (+30 min settle) and whether today was already sent —
-- so the frequent tick is cheap and per-company shift times just work.
SELECT cron.schedule(
  'email-reports-daily',
  '*/30 * * * *',
  $$
  SELECT net.http_post(
    url := 'https://wqyivpbsqlamyulboila.supabase.co/functions/v1/email-reports',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-key', (SELECT value FROM public.app_settings WHERE key = 'email_cron_key' AND company_id IS NULL)
    ),
    body := '{"job":"daily"}'::jsonb
  );
  $$
);

-- Monthly job: fires daily at 03:00 UTC (=08:30 IST); the function no-ops
-- unless it's the 1st of the month (IST), then sends for the previous month.
SELECT cron.schedule(
  'email-reports-monthly',
  '0 3 * * *',
  $$
  SELECT net.http_post(
    url := 'https://wqyivpbsqlamyulboila.supabase.co/functions/v1/email-reports',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-key', (SELECT value FROM public.app_settings WHERE key = 'email_cron_key' AND company_id IS NULL)
    ),
    body := '{"job":"monthly"}'::jsonb
  );
  $$
);
