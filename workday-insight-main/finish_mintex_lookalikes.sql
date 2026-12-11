-- Self-contained: seeds attendance/breaks/activity_logs AND copies the real
-- Mintex screenshots for just the 3 look-alike employees
-- (Akhilesh Rane / Meer Patil / Shivang Goswami), in the right order, in one
-- run. Their profiles already exist and are already configured correctly
-- (company/department/shift/designation) — this just fills in their
-- activity history and screenshots, which never actually landed yet.
--
-- Safe to re-run: it wipes its own prior output for these 3 users first.

BEGIN;

-- 0. Clean slate for just these 3 (in case a partial run left anything).
DELETE FROM screenshots
WHERE user_id IN (
  SELECT user_id FROM profiles WHERE email IN (
    'akhilesh.rane@punchlogdemo.test', 'meer.patil@punchlogdemo.test', 'shivang.goswami@punchlogdemo.test'
  )
);
DELETE FROM activity_logs
WHERE user_id IN (
  SELECT user_id FROM profiles WHERE email IN (
    'akhilesh.rane@punchlogdemo.test', 'meer.patil@punchlogdemo.test', 'shivang.goswami@punchlogdemo.test'
  )
);
DELETE FROM break_logs
WHERE user_id IN (
  SELECT user_id FROM profiles WHERE email IN (
    'akhilesh.rane@punchlogdemo.test', 'meer.patil@punchlogdemo.test', 'shivang.goswami@punchlogdemo.test'
  )
);
DELETE FROM attendance_records
WHERE user_id IN (
  SELECT user_id FROM profiles WHERE email IN (
    'akhilesh.rane@punchlogdemo.test', 'meer.patil@punchlogdemo.test', 'shivang.goswami@punchlogdemo.test'
  )
);

-- 1. Attendance + breaks + activity_logs for these 3 only (same generation
--    logic as seed_demo_activity_full.sql, filtered to just this batch).
DO $$
DECLARE
  v_company_id     uuid := '2e7b3f6c-662a-4ef7-b83d-b382c466bb03';
  v_lunch_id       uuid := 'cd520342-2bf3-4302-8ca4-b6c68c789e03'; -- Lunch break
  v_tea_id         uuid := '163d4d19-759e-44e1-b71a-5a6bd60df246'; -- Tea break
  v_screenshot_sec int  := 600;
  emp              record;
  d                date;
  punch_in_ts      timestamptz;
  punch_out_ts     timestamptz;
  att_id           uuid;
  arrival_min      int;
  overtime_min     int;
  gross_min        numeric;
  break1_start     timestamptz;
  break1_end       timestamptz;
  break2_start     timestamptz;
  break2_end       timestamptz;
  total_break_min  numeric;
  eff_hours        numeric;
  day_counter      int;
  shot_ts          timestamptz;
  in_break         boolean;
BEGIN
  FOR emp IN
    SELECT p.user_id, p.full_name, s.start_time, s.end_time
    FROM profiles p
    JOIN shifts s ON s.id = p.shift_id
    WHERE p.company_id = v_company_id
      AND p.email IN ('akhilesh.rane@punchlogdemo.test', 'meer.patil@punchlogdemo.test', 'shivang.goswami@punchlogdemo.test')
  LOOP
    day_counter := 0;
    d := CURRENT_DATE - 1;
    WHILE day_counter < 10 LOOP
      IF EXTRACT(ISODOW FROM d) < 6 THEN
        day_counter := day_counter + 1;

        arrival_min := (random() * 20)::int - 5;
        punch_in_ts := (d + emp.start_time) + make_interval(mins => arrival_min);

        IF emp.end_time < emp.start_time THEN
          punch_out_ts := (d + 1) + emp.end_time;
        ELSE
          punch_out_ts := d + emp.end_time;
        END IF;

        IF random() < 0.2 THEN
          overtime_min := 15 + (random() * 30)::int;
          punch_out_ts := punch_out_ts + make_interval(mins => overtime_min);
        END IF;

        att_id := gen_random_uuid();
        gross_min := EXTRACT(EPOCH FROM (punch_out_ts - punch_in_ts)) / 60.0;

        break1_start := punch_in_ts + make_interval(mins => round(gross_min * 0.45)::int);
        break1_end   := break1_start + make_interval(mins => 30 + (random() * 15)::int);
        total_break_min := EXTRACT(EPOCH FROM (break1_end - break1_start)) / 60.0;

        IF random() < 0.4 THEN
          break2_start := punch_in_ts + make_interval(mins => round(gross_min * 0.75)::int);
          break2_end   := break2_start + make_interval(mins => 10 + (random() * 10)::int);
          total_break_min := total_break_min + EXTRACT(EPOCH FROM (break2_end - break2_start)) / 60.0;
        ELSE
          break2_start := NULL;
        END IF;

        eff_hours := (gross_min / 60.0) - (total_break_min / 60.0);

        INSERT INTO attendance_records (
          id, user_id, company_id, punch_in, punch_out,
          total_hours, effective_hours, total_break_minutes, status, created_at
        ) VALUES (
          att_id, emp.user_id, v_company_id, punch_in_ts, punch_out_ts,
          round((gross_min / 60.0)::numeric, 2), round(eff_hours::numeric, 2),
          round(total_break_min::numeric, 0), 'completed', punch_in_ts
        );

        INSERT INTO break_logs (user_id, break_type_id, attendance_id, started_at, ended_at, status, company_id)
        VALUES (emp.user_id, v_lunch_id, att_id, break1_start, break1_end, 'completed', v_company_id);

        IF break2_start IS NOT NULL THEN
          INSERT INTO break_logs (user_id, break_type_id, attendance_id, started_at, ended_at, status, company_id)
          VALUES (emp.user_id, v_tea_id, att_id, break2_start, break2_end, 'completed', v_company_id);
        END IF;

        INSERT INTO activity_logs (user_id, action, details, created_at, company_id)
        VALUES (emp.user_id, 'punch_in', '{}'::jsonb, punch_in_ts, v_company_id);

        INSERT INTO activity_logs (user_id, action, details, created_at, company_id)
        VALUES (emp.user_id, 'punch_out', '{}'::jsonb, punch_out_ts, v_company_id);

        shot_ts := punch_in_ts + make_interval(secs => v_screenshot_sec);
        WHILE shot_ts < punch_out_ts LOOP
          in_break := shot_ts BETWEEN break1_start AND break1_end
            OR (break2_start IS NOT NULL AND shot_ts BETWEEN break2_start AND break2_end);
          IF NOT in_break THEN
            INSERT INTO activity_logs (user_id, action, details, created_at, company_id)
            VALUES (emp.user_id, 'screenshot', '{}'::jsonb, shot_ts, v_company_id);
          END IF;
          shot_ts := shot_ts + make_interval(secs => v_screenshot_sec);
        END LOOP;
      END IF;
      d := d - 1;
    END LOOP;
  END LOOP;
END $$;

-- 2. Copy 15 real Mintex screenshots each, onto the most recent completed day.
WITH mapping (real_user_id, demo_email) AS (
  VALUES
    ('5b94d652-7ff0-4cce-aefe-5544dd4edcca'::uuid, 'akhilesh.rane@punchlogdemo.test'),   -- Akhil Rana
    ('85150026-2359-4fbd-b9bb-909e746eed99'::uuid, 'meer.patil@punchlogdemo.test'),      -- Meet Patel
    ('6086ac4a-f75f-4437-822e-72cb0d391f49'::uuid, 'shivang.goswami@punchlogdemo.test')  -- Shivam Goswami
),
demo_profile AS (
  SELECT m.real_user_id, p.user_id AS demo_user_id, p.company_id
  FROM mapping m
  JOIN profiles p ON p.email = m.demo_email
),
target_day AS (
  SELECT DISTINCT ON (dp.demo_user_id)
    dp.real_user_id, dp.demo_user_id, dp.company_id,
    a.id AS attendance_id, a.punch_in, a.punch_out
  FROM demo_profile dp
  JOIN attendance_records a
    ON a.user_id = dp.demo_user_id AND a.status = 'completed' AND a.punch_out IS NOT NULL
  ORDER BY dp.demo_user_id, a.punch_in DESC
),
picked_shots AS (
  SELECT td.demo_user_id, td.company_id, td.attendance_id, td.punch_in, td.punch_out,
         s.image_url,
         row_number() OVER (PARTITION BY td.demo_user_id ORDER BY s.captured_at DESC) AS rn
  FROM target_day td
  JOIN screenshots s ON s.user_id = td.real_user_id
)
INSERT INTO screenshots (user_id, attendance_id, image_url, captured_at, source, company_id)
SELECT
  demo_user_id,
  attendance_id,
  image_url,
  punch_in + (punch_out - punch_in) * ((rn - 1) / 15.0),
  'agent',
  company_id
FROM picked_shots
WHERE rn <= 15;

COMMIT;

-- Verify afterwards — should return exactly 3 rows, each with 15:
-- select p.full_name, count(*) from screenshots sc
-- join profiles p on p.user_id = sc.user_id
-- where p.email in ('akhilesh.rane@punchlogdemo.test','meer.patil@punchlogdemo.test','shivang.goswami@punchlogdemo.test')
-- group by p.full_name;
