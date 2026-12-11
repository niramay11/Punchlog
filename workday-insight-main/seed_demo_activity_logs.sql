-- The "Activity Timeline" drill-down (VisitTimeline.tsx, opened from the
-- Activity Logs page) reads from the `activity_logs` table directly, not
-- from attendance_records — that's why every day showed "No activity found
-- for this date" even after seed_demo_activity.sql populated attendance.
--
-- This backfills one 'punch_in' + (if completed) one 'punch_out' row in
-- activity_logs for every attendance_records row belonging to the 5 demo
-- employees, so the timeline shows CHECKED IN / CHECKED OUT markers (breaks
-- already show up on their own, straight from break_logs).
--
-- Run AFTER seed_demo_activity.sql. Not idempotent — running it twice
-- doubles these rows, so run it once per batch of attendance you seed.

BEGIN;

INSERT INTO activity_logs (user_id, action, details, created_at, company_id)
SELECT a.user_id, 'punch_in', '{}'::jsonb, a.punch_in, a.company_id
FROM attendance_records a
JOIN profiles p ON p.user_id = a.user_id
WHERE p.email LIKE '%@punchlogdemo.test';

INSERT INTO activity_logs (user_id, action, details, created_at, company_id)
SELECT a.user_id, 'punch_out', '{}'::jsonb, a.punch_out, a.company_id
FROM attendance_records a
JOIN profiles p ON p.user_id = a.user_id
WHERE p.email LIKE '%@punchlogdemo.test'
  AND a.punch_out IS NOT NULL;

COMMIT;

-- Verify afterwards:
-- select p.full_name, al.action, count(*)
-- from activity_logs al join profiles p on p.user_id = al.user_id
-- where p.email like '%@punchlogdemo.test'
-- group by p.full_name, al.action order by p.full_name, al.action;
