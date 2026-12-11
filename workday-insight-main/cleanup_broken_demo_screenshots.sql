-- The demo company had ~1200 pre-existing screenshot rows (Demo HR, demo
-- admin, Moxshang) whose image_url values don't resolve to any real object
-- in R2 — every thumbnail on /screenshots renders blank for them. The only
-- rows that actually display are the 45 real ones copied from Mintex onto
-- Akhilesh Rane / Meer Patil / Shivang Goswami (copy_mintex_screenshots.sql).
--
-- This deletes everything else in the demo company's screenshots, keeping
-- only those 45 real, renderable ones. Scoped strictly to company_id, so it
-- cannot touch any other tenant.

BEGIN;

DELETE FROM screenshots
WHERE company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03'
  AND user_id NOT IN (
    SELECT user_id FROM profiles
    WHERE email IN (
      'akhilesh.rane@punchlogdemo.test',
      'meer.patil@punchlogdemo.test',
      'shivang.goswami@punchlogdemo.test'
    )
  );

COMMIT;

-- Verify afterwards — should return exactly 3 rows, each with 15:
-- select p.full_name, count(*) from screenshots sc
-- join profiles p on p.user_id = sc.user_id
-- where sc.company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03'
-- group by p.full_name;
