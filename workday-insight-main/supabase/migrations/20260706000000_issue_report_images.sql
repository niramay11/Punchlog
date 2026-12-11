-- Issue report screenshots: optional image attachment on "Report an issue".
--
-- Reporters can attach a screenshot of the error to give the superadmin
-- context. Stored in a dedicated PUBLIC bucket (same pattern as
-- company-logos: object paths are unguessable and keyed under the company
-- prefix; public read avoids a signed-URL round-trip on the cross-tenant
-- superadmin triage page). 5 MB cap, image mime types only.

-- 1. Optional image_url on the report row.
ALTER TABLE public.issue_reports
  ADD COLUMN IF NOT EXISTS image_url TEXT;

-- 2. Public bucket for issue screenshots.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'issue-screenshots',
  'issue-screenshots',
  true,
  5242880,
  ARRAY['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

-- 3. Storage RLS scoped to this bucket.

-- Public read (thumbnails render on the superadmin triage page, which is
-- cross-tenant and can't use the reporter's company-scoped session).
CREATE POLICY "Public read issue screenshots"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'issue-screenshots');

-- Any authenticated company member can upload into their own company's
-- prefix — issue reports are filed from every portal (employee / HR / admin),
-- so unlike company-logos there is no admin-role requirement.
CREATE POLICY "Users upload own company issue screenshots"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'issue-screenshots'
    AND (storage.foldername(name))[1] = public.get_user_company(auth.uid())::text
  );

-- No UPDATE/DELETE policies: attachments are immutable evidence once filed.
