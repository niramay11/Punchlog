-- Seeds attendance_records + break_logs for the 5 synthetic demo employees
-- (aarav.mehta / priya.nair / rohan.kapoor / sneha.iyer / vikram.rao
-- @punchlogdemo.test) so the "Activity Logs" page shows real punch
-- in/out, effective hours, arrival status, and overtime.
--
-- For each employee: 10 most recent weekdays, shaped around their assigned
-- shift, with:
--   - small arrival variance (-5..+15 min) so Arrival status isn't always
--     identically "on time"
--   - ~20% of days run 15-45 min past shift end (shows up as Overtime)
--   - a lunch break every day, a second short break on ~40% of days
--   - Aarav Mehta and Priya Nair also get one still-open ("active", no
--     punch_out) session so something shows as currently on-the-clock
--
-- Safe to re-run for a fresh batch (each run inserts a new set of rows —
-- it does not check for/skip existing ones, so don't run it twice unless
-- you want double the history).

BEGIN;

DO $$
DECLARE
  v_company_id    uuid := '2e7b3f6c-662a-4ef7-b83d-b382c466bb03';
  v_lunch_id      uuid := 'cd520342-2bf3-4302-8ca4-b6c68c789e03'; -- Lunch break
  v_tea_id        uuid := '163d4d19-759e-44e1-b71a-5a6bd60df246'; -- Tea break
  emp             record;
  d               date;
  punch_in_ts     timestamptz;
  punch_out_ts    timestamptz;
  att_id          uuid;
  arrival_min     int;
  overtime_min    int;
  gross_min       numeric;
  break1_start    timestamptz;
  break1_end      timestamptz;
  break2_start    timestamptz;
  break2_end      timestamptz;
  total_break_min numeric;
  eff_hours       numeric;
  day_counter     int;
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
      END IF;
      d := d - 1;
    END LOOP;

    -- Two of the five are still "on the clock" right now, so something shows
    -- as a live/active session for the demo.
    IF emp.full_name IN ('Aarav Mehta', 'Priya Nair') THEN
      INSERT INTO attendance_records (user_id, company_id, punch_in, status, created_at)
      VALUES (
        emp.user_id, v_company_id,
        now() - make_interval(mins => 60 + (random() * 180)::int),
        'active', now()
      );
    END IF;
  END LOOP;
END $$;

COMMIT;

-- Verify afterwards:
-- select p.full_name, count(*) filter (where a.status='completed') as completed_days,
--        count(*) filter (where a.status='active') as active_sessions
-- from attendance_records a join profiles p on p.user_id = a.user_id
-- where p.email like '%@punchlogdemo.test'
-- group by p.full_name order by p.full_name;
