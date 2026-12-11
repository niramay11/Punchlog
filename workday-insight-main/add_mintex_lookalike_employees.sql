-- Adds 3 more demo employees whose org placement mirrors 3 real Mintex
-- employees, but with similar-not-identical names (per the "keep the name
-- similar but unique" instruction):
--   Akhil Rana (Mintex, Finance)      -> Akhilesh Rane  (demo, Finance)
--   Meet Patel (Mintex, Marketing)    -> Meer Patil     (demo, Marketing)
--   Shivam Goswami (Mintex, Engineering) -> Shivang Goswami (demo, Engineering)
--
-- Run this BEFORE re-running seed_demo_activity_full.sql (that script picks
-- up any @punchlogdemo.test profile with a shift assigned, so re-running it
-- after this will seed attendance/breaks/activity_logs for these 3 too,
-- alongside the original 5).

BEGIN;

-- 1. Finance department doesn't exist in the demo company yet.
INSERT INTO departments (company_id, name, description)
VALUES ('2e7b3f6c-662a-4ef7-b83d-b382c466bb03', 'Finance', NULL)
ON CONFLICT (company_id, name) DO NOTHING;

-- 2. Create the 3 auth users (profiles/user_roles auto-created by the
--    on_auth_user_created trigger, same as the first batch of 5).
WITH new_users (uid, full_name, email) AS (
  VALUES
    (gen_random_uuid(), 'Akhilesh Rane',   'akhilesh.rane@punchlogdemo.test'),
    (gen_random_uuid(), 'Meer Patil',      'meer.patil@punchlogdemo.test'),
    (gen_random_uuid(), 'Shivang Goswami', 'shivang.goswami@punchlogdemo.test')
)
INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token,
  is_sso_user, is_anonymous
)
SELECT
  '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', email,
  crypt(encode(gen_random_bytes(12), 'hex'), gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  jsonb_build_object('full_name', full_name, 'email_verified', true),
  now(), now(), '', '', '', '', '', '', '', '', false, false
FROM new_users;

INSERT INTO auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
SELECT id::text, id,
  jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true, 'phone_verified', false),
  'email', now(), now(), now()
FROM auth.users
WHERE email IN ('akhilesh.rane@punchlogdemo.test', 'meer.patil@punchlogdemo.test', 'shivang.goswami@punchlogdemo.test');

-- 3. Assign company/department/shift/designation — one simple UPDATE per
--    employee (no CTE chaining), the pattern that reliably worked before.
UPDATE profiles
SET company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03',
    department_id = (SELECT id FROM departments WHERE company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03' AND name = 'Finance'),
    shift_id = (SELECT id FROM shifts WHERE company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03' AND name = 'night shift'),
    designation = 'Finance Analyst'
WHERE email = 'akhilesh.rane@punchlogdemo.test';

UPDATE profiles
SET company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03',
    department_id = (SELECT id FROM departments WHERE company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03' AND name = 'Marketing'),
    shift_id = (SELECT id FROM shifts WHERE company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03' AND name = 'Extra Shift'),
    designation = 'Marketing Executive'
WHERE email = 'meer.patil@punchlogdemo.test';

UPDATE profiles
SET company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03',
    department_id = (SELECT id FROM departments WHERE company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03' AND name = 'Engineering'),
    shift_id = (SELECT id FROM shifts WHERE company_id = '2e7b3f6c-662a-4ef7-b83d-b382c466bb03' AND name = 'night shift'),
    designation = 'Backend Engineer'
WHERE email = 'shivang.goswami@punchlogdemo.test';

COMMIT;
