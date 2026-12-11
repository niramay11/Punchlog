-- Copies the 15 most recent real screenshots from 3 Mintex employees onto
-- their demo look-alikes, attached to each look-alike's most recent
-- completed attendance day (spread evenly across that day's punch window).
--
-- IMPORTANT: this reuses the real image_url (R2 object key) as-is — these
-- are the actual real screen captures of the named Mintex employees, not
-- placeholder/synthetic images. Confirmed with the user before running.
--
-- Run this AFTER:
--   1. add_mintex_lookalike_employees.sql (creates the 3 demo profiles)
--   2. a re-run of seed_demo_activity_full.sql (creates their attendance)

BEGIN;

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
-- One representative day per demo employee: their most recent completed session.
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

-- Verify afterwards:
-- select p.full_name, count(*) from screenshots sc
-- join profiles p on p.user_id = sc.user_id
-- where p.email in ('akhilesh.rane@punchlogdemo.test','meer.patil@punchlogdemo.test','shivang.goswami@punchlogdemo.test')
-- group by p.full_name;
