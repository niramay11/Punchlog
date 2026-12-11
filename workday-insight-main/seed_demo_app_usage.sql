-- Populates app_usage_logs for the demo company's synthetic employees,
-- based on Mintex's real app/category shape (browser-dominant, plus a
-- department-flavored "work app": VS Code for Engineering, Excel for
-- Finance, a PDF reader for Talent Acquisition, etc.) but with entirely
-- SYNTHETIC window titles — Mintex's real titles contain real patient
-- names (medical billing) and real candidate names (recruiting), which
-- must not appear in the demo company. Confirmed with the user.
--
-- Reads whatever attendance_records already exist for @punchlogdemo.test
-- employees (run this after seeding their attendance) and fills in one
-- app_usage_logs row set per worked hour, split across a browser + a
-- department work app + occasional idle (LockApp).
--
-- Safe to re-run: it deletes its own prior output for these employees first.

BEGIN;

DELETE FROM app_usage_logs
WHERE user_id IN (SELECT user_id FROM profiles WHERE email LIKE '%@punchlogdemo.test');

DO $$
DECLARE
  v_company_id  uuid := '2e7b3f6c-662a-4ef7-b83d-b382c466bb03';
  emp           record;
  att           record;
  hour_start    timestamptz;
  hour_end      timestamptz;
  active_secs   int;
  browser_app   text;
  browser_secs  int;
  work_app      text;
  work_secs     int;
  idle_secs     int;
  browser_titles jsonb;
  work_titles    jsonb;
BEGIN
  FOR emp IN
    SELECT p.user_id, d.name AS dept_name
    FROM profiles p
    JOIN departments d ON d.id = p.department_id
    WHERE p.company_id = v_company_id
      AND p.email LIKE '%@punchlogdemo.test'
  LOOP
    FOR att IN
      SELECT punch_in, punch_out FROM attendance_records
      WHERE user_id = emp.user_id AND status = 'completed' AND punch_out IS NOT NULL
    LOOP
      hour_start := date_trunc('hour', att.punch_in);
      WHILE hour_start < att.punch_out LOOP
        hour_end := LEAST(hour_start + interval '1 hour', att.punch_out);
        active_secs := GREATEST(0, EXTRACT(EPOCH FROM (hour_end - GREATEST(hour_start, att.punch_in)))::int);

        IF active_secs > 60 THEN
          browser_app  := CASE WHEN random() < 0.5 THEN 'chrome' ELSE 'msedge' END;
          browser_secs := (active_secs * (0.45 + random() * 0.15))::int;

          work_app := CASE emp.dept_name
            WHEN 'Engineering'         THEN 'Code'
            WHEN 'IT'                  THEN 'mstsc'
            WHEN 'Talent Acquisition'  THEN 'NitroPDF'
            WHEN 'Marketing'           THEN 'Notion'
            WHEN 'Customer Support'    THEN 'Zendesk'
            WHEN 'Finance'             THEN 'EXCEL'
            ELSE 'explorer'
          END;
          work_secs := (active_secs * (0.25 + random() * 0.15))::int;
          idle_secs := GREATEST(0, active_secs - browser_secs - work_secs);

          browser_titles := CASE browser_app
            WHEN 'chrome' THEN jsonb_build_array(
              jsonb_build_object('title', 'New Tab - Google Chrome', 'seconds', (browser_secs * 0.3)::int),
              jsonb_build_object('title', 'Team Dashboard - Google Chrome', 'seconds', (browser_secs * 0.7)::int)
            )
            ELSE jsonb_build_array(
              jsonb_build_object('title', 'Inbox - Outlook Web - Microsoft​ Edge', 'seconds', (browser_secs * 0.4)::int),
              jsonb_build_object('title', 'Team Calendar - Microsoft​ Edge', 'seconds', (browser_secs * 0.6)::int)
            )
          END;

          work_titles := CASE work_app
            WHEN 'Code'     THEN jsonb_build_array(jsonb_build_object('title', 'App.tsx — project', 'seconds', work_secs))
            WHEN 'mstsc'    THEN jsonb_build_array(jsonb_build_object('title', 'Server Dashboard - Remote Desktop', 'seconds', work_secs))
            WHEN 'NitroPDF' THEN jsonb_build_array(jsonb_build_object('title', 'Candidate_Profile_Draft.pdf - Nitro PDF Pro', 'seconds', work_secs))
            WHEN 'Notion'   THEN jsonb_build_array(jsonb_build_object('title', 'Content Calendar - Notion', 'seconds', work_secs))
            WHEN 'Zendesk'  THEN jsonb_build_array(jsonb_build_object('title', 'Ticket #1029 - Support Queue', 'seconds', work_secs))
            WHEN 'EXCEL'    THEN jsonb_build_array(jsonb_build_object('title', 'Q3_Budget_Forecast.xlsx - Excel', 'seconds', work_secs))
            ELSE jsonb_build_array(jsonb_build_object('title', 'File Explorer', 'seconds', work_secs))
          END;

          IF browser_secs > 0 THEN
            INSERT INTO app_usage_logs (company_id, user_id, day, hour, app_name, seconds, titles, updated_at)
            VALUES (v_company_id, emp.user_id, hour_start::date, EXTRACT(HOUR FROM hour_start)::int, browser_app, browser_secs, browser_titles, now())
            ON CONFLICT (company_id, user_id, day, hour, app_name) DO NOTHING;
          END IF;

          IF work_secs > 0 THEN
            INSERT INTO app_usage_logs (company_id, user_id, day, hour, app_name, seconds, titles, updated_at)
            VALUES (v_company_id, emp.user_id, hour_start::date, EXTRACT(HOUR FROM hour_start)::int, work_app, work_secs, work_titles, now())
            ON CONFLICT (company_id, user_id, day, hour, app_name) DO NOTHING;
          END IF;

          IF idle_secs > 30 AND random() < 0.3 THEN
            INSERT INTO app_usage_logs (company_id, user_id, day, hour, app_name, seconds, titles, updated_at)
            VALUES (
              v_company_id, emp.user_id, hour_start::date, EXTRACT(HOUR FROM hour_start)::int, 'LockApp',
              LEAST(idle_secs, 300),
              jsonb_build_array(jsonb_build_object('title', 'Windows Default Lock Screen', 'seconds', LEAST(idle_secs, 300))),
              now()
            )
            ON CONFLICT (company_id, user_id, day, hour, app_name) DO NOTHING;
          END IF;
        END IF;

        hour_start := hour_start + interval '1 hour';
      END LOOP;
    END LOOP;
  END LOOP;
END $$;

COMMIT;

-- Verify afterwards:
-- select p.full_name, count(*) as rows, sum(al.seconds) as total_seconds
-- from app_usage_logs al join profiles p on p.user_id = al.user_id
-- where p.email like '%@punchlogdemo.test'
-- group by p.full_name order by p.full_name;
