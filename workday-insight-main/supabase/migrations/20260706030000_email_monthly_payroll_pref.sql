-- Second email preference: monthly payroll CSV.
--
-- Separate migration (not an edit of 20260706020000) because that file may
-- already be applied — migrations are append-only once run.
--
--   email_monthly_payroll_csv — email the admin a payroll-ready CSV (per
--                               employee: days worked, hours, leaves) at the
--                               end of each month. Default OFF, opt-in like
--                               email_daily_report. Preference only for now —
--                               the scheduled sender ships separately.

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS email_monthly_payroll_csv boolean NOT NULL DEFAULT false;
