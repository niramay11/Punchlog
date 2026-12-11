-- Fresh-project fix: the old production project had an auto_set_company_id()
-- trigger function (created by hand in the dashboard, never in a migration —
-- only referenced in a comment in 20260901000300_pin_function_search_paths).
-- It stamped company_id from the row owner's profile on tables whose
-- company_id column is nullable and which agent-api / the app insert into
-- WITHOUT a company_id (e.g. agent-api's heartbeat upsert).
--
-- Without it every agent row (heartbeats, attendance, screenshots, idle,
-- breaks, activity) landed with company_id = NULL, so company-scoped RLS hid
-- it from admins: agents showed as "Never" connected and no data appeared.
--
-- Recreated here: BEFORE INSERT OR UPDATE (UPDATE covers upserts on an
-- existing row that still has NULL), only fills company_id when it is NULL,
-- never overwrites an explicit value.

CREATE OR REPLACE FUNCTION public.auto_set_company_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.company_id IS NULL AND NEW.user_id IS NOT NULL THEN
    SELECT p.company_id INTO NEW.company_id
    FROM public.profiles p
    WHERE p.user_id = NEW.user_id
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.auto_set_company_id() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'activity_logs',
    'agent_heartbeats',
    'attendance_records',
    'attendance_regularizations',
    'break_logs',
    'idle_events',
    'notifications',
    'screenshots'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_auto_set_company_id ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER trg_auto_set_company_id BEFORE INSERT OR UPDATE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.auto_set_company_id()', t);

    -- Backfill rows that were written while the trigger was missing.
    EXECUTE format(
      'UPDATE public.%I x SET company_id = p.company_id '
      'FROM public.profiles p '
      'WHERE x.company_id IS NULL AND p.user_id = x.user_id AND p.company_id IS NOT NULL', t);
  END LOOP;
END $$;
