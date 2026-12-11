-- Bug fix (BUGS.md #11): the "auto-punch-out" pg_cron job (jobid 1) called
-- check-alerts with no Authorization/apikey header at all. check-alerts had
-- no auth check of its own and wasn't deployed with --no-verify-jwt, so
-- every single invocation was rejected by the platform gateway
-- (UNAUTHORIZED_NO_AUTH_HEADER) before the function's own code ever ran —
-- confirmed via net._http_response, 100% failure rate since this job was
-- set up. The stale-session auto-close check-alerts implements had never
-- actually executed via this schedule.
--
-- Companion code change: check-alerts/index.ts now checks the same
-- x-cron-key shared secret email-reports already uses (email_cron_key in
-- app_settings). This migration updates the cron job to send it, matching
-- email-reports-daily's (jobid 2) existing pattern exactly.
--
-- NOTE: this migration alone is not sufficient — check-alerts must also be
-- redeployed with --no-verify-jwt (supabase functions deploy check-alerts
-- --no-verify-jwt), same as email-reports, or the platform-level JWT check
-- will keep rejecting every call before it reaches the new x-cron-key check.

-- Fresh-project fix: the original "auto-punch-out" job (jobid 1) was created
-- by hand in the old project's dashboard and never existed in a migration.
-- On a new database, job_id 1 is email-reports-daily, so cron.alter_job(1)
-- would silently overwrite it. Schedule the job by name instead (idempotent).
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'auto-punch-out';

SELECT cron.schedule(
  'auto-punch-out',
  '*/15 * * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://wqyivpbsqlamyulboila.supabase.co/functions/v1/check-alerts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-key', (SELECT value FROM public.app_settings WHERE key = 'email_cron_key' AND company_id IS NULL)
    ),
    body := '{}'::jsonb
  );
  $cron$
);
