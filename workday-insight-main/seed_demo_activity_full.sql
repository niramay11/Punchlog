-- Cleans up any previously (duplicated) seeded activity for the 5 synthetic
-- demo employees (aarav.mehta / priya.nair / rohan.kapoor / sneha.iyer /
-- vikram.rao @punchlogdemo.test) and reseeds it once, cleanly:
--   - attendance_records (10 recent weekdays + one still-open session today
--     for Aarav Mehta and Priya Nair)
--   - break_logs (a lunch break every day, a second short break ~40% of days)
--   - activity_logs: punch_in / punch_out, plus periodic "screenshot"
--     events every 600s (matches agent/config.py SCREENSHOT_INTERVAL_SECONDS)
--     while checked in and not on a break — this is what the Activity
--     Timeline drill-down actually reads, separately from attendance_records.
--
-- SUPERSEDES seed_demo_activity.sql and seed_demo_activity_logs.sql — use
-- this single file instead of those two (safe to delete them).
--
-- Safe to re-run: step 1 deletes this batch's own prior output for these 5
-- users before reseeding, so re-running replaces rather than duplicates.

BEGIN;

-- 1. Wipe any previously seeded activity for the 5 synthetic accounts only —
--    scoped strictly to @punchlogdemo.test emails, so this cannot touch
--    anything else (not the original 3 demo profiles, not any real company).
DELETE FROM activity_logs
WHERE user_id IN (SELECT user_id FROM profiles WHERE email LIKE '%@punchlogdemo.test');

DELETE FROM break_logs
WHERE user_id IN (SELECT user_id FROM profiles WHERE email LIKE '%@punchlogdemo.test');

DELETE FROM attendance_records
WHERE user_id IN (SELECT user_id FROM profiles WHERE email LIKE '%@punchlogdemo.test');

-- 2. Reseed: attendance + breaks + matching activity_logs, all together.
DO $$
DECLARE
  v_company_id     uuid := '2e7b3f6c-662a-4ef7-b83d-b382c466bb03';
  v_lunch_id       uuid := 'cd520342-2bf3-4302-8ca4-b6c68c789e03'; -- Lunch break
  v_tea_id         uuid := '163d4d19-759e-44e1-b71a-5a6bd60df246'; -- Tea break
  v_screenshot_sec int  := 600; -- agent/config.py SCREENSHOT_INTERVAL_SECONDS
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
      AND p.email LIKE '%@punchlogdemo.test'
  LOOP
    day_counter := 0;
    d := CURRENT_DATE - 1;
    WHILE day_counter < 10 LOOP
      IF EXTRACT(ISODOW FROM d) < 6 THEN -- Mon-Fri only
        day_counter := day_counter + 1;

        arrival_min := (random() * 20)::int - 5; -- -5 (early) .. +15 (late) minutes
        punch_in_ts := (d + emp.start_time) + make_interval(mins => arrival_min);

        IF emp.end_time < emp.start_time THEN
          punch_out_ts := (d + 1) + emp.end_time; -- overnight shift (e.g. Extra Shift)
        ELSE
          punch_out_ts := d + emp.end_time;
        END IF;

        IF random() < 0.2 THEN -- ~1 in 5 days runs into overtime
          overtime_min := 15 + (random() * 30)::int;
          punch_out_ts := punch_out_ts + make_interval(mins => overtime_min);
        END IF;

        att_id := gen_random_uuid();
        gross_min := EXTRACT(EPOCH FROM (punch_out_ts - punch_in_ts)) / 60.0;

        break1_start := punch_in_ts + make_interval(mins => round(gross_min * 0.45)::int);
        break1_end   := break1_start + make_interval(mins => 30 + (random() * 15)::int);
        total_break_min := EXTRACT(EPOCH FROM (break1_end - break1_start)) / 60.0;

        IF random() < 0.4 THEN -- ~40% of days also take a short second break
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

        -- Matching activity_logs audit trail — this is what the Activity
        -- Timeline drill-down actually reads.
        INSERT INTO activity_logs (user_id, action, details, created_at, company_id)
        VALUES (emp.user_id, 'punch_in', '{}'::jsonb, punch_in_ts, v_company_id);

        INSERT INTO activity_logs (user_id, action, details, created_at, company_id)
        VALUES (emp.user_id, 'punch_out', '{}'::jsonb, punch_out_ts, v_company_id);

        -- Periodic "screenshot captured" events at the real agent cadence,
        -- skipping anything that falls inside a break window.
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

    -- Two of the five are still "on the clock" right now.
    IF emp.full_name IN ('Aarav Mehta', 'Priya Nair') THEN
      punch_in_ts := now() - make_interval(mins => 60 + (random() * 180)::int);

      INSERT INTO attendance_records (user_id, company_id, punch_in, status, created_at)
      VALUES (emp.user_id, v_company_id, punch_in_ts, 'active', now());

      INSERT INTO activity_logs (user_id, action, details, created_at, company_id)
      VALUES (emp.user_id, 'punch_in', '{}'::jsonb, punch_in_ts, v_company_id);

      shot_ts := punch_in_ts + make_interval(secs => v_screenshot_sec);
      WHILE shot_ts < now() LOOP
        INSERT INTO activity_logs (user_id, action, details, created_at, company_id)
        VALUES (emp.user_id, 'screenshot', '{}'::jsonb, shot_ts, v_company_id);
        shot_ts := shot_ts + make_interval(secs => v_screenshot_sec);
      END LOOP;
    END IF;
  END LOOP;
END $$;

COMMIT;

-- Verify afterwards:
-- select p.full_name,
--   (select count(*) from attendance_records a where a.user_id = p.user_id) as attendance_rows,
--   (select count(*) from break_logs b where b.user_id = p.user_id) as break_rows,
--   (select count(*) from activity_logs al where al.user_id = p.user_id and al.action = 'punch_in') as punch_ins,
--   (select count(*) from activity_logs al where al.user_id = p.user_id and al.action = 'screenshot') as screenshots
-- from profiles p
-- where p.email like '%@punchlogdemo.test'
-- order by p.full_name;
-- (attendance_rows should be 10, or 11 for Aarav/Priya)
