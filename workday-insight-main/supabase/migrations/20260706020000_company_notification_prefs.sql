-- Per-company notification preferences, surfaced on the admin Settings page.
--
-- On `companies` (not app_settings) per the repo convention: new per-tenant
-- settings get primary-key-scoped columns, keeping RLS trivial.
--
--   notify_break_alerts   — in-app bell: employees whose total breaks today
--                           exceeded the daily allowance. Default ON (matches
--                           current always-on behavior, so existing tenants
--                           see no change).
--   notify_request_alerts — in-app bell: pending leave + regularization
--                           requests. Default ON (same reasoning).
--   email_daily_report    — email the admin a daily attendance report after
--                           the shift ends. Default OFF: it's a new outbound
--                           channel, so tenants must opt in. (Preference only
--                           for now — the scheduled sender ships separately.)

ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS notify_break_alerts boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notify_request_alerts boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS email_daily_report boolean NOT NULL DEFAULT false;
