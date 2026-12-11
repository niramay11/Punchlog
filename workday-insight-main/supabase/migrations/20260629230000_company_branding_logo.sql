-- Company branding: logo storage + logo_url column.
--
-- The company `name` already exists (captured at superadmin registration). This
-- adds a self-service branding surface for company admins: an editable name
-- lives on the existing `companies` row, and a logo is stored in a dedicated
-- PUBLIC storage bucket so it can be rendered in the employee / HR / admin
-- portals without a signed-URL round-trip.
--
-- Tenancy: objects are keyed under `{company_id}/...`. Admins may only write
-- to their own company's prefix (RLS below). Reads are public (logos are not
-- sensitive and need to render before/around auth on portal shells).

-- 1. logo_url column on companies (nullable — most tenants won't have one yet).
ALTER TABLE public.companies
  ADD COLUMN IF NOT EXISTS logo_url TEXT;

-- 2. Public bucket for logos. 2 MB cap, image mime types only.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'company-logos',
  'company-logos',
  true,
  2097152,
  ARRAY['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/svg+xml']
)
ON CONFLICT (id) DO NOTHING;

-- 3. Storage RLS on storage.objects scoped to this bucket.
--    First path segment ((storage.foldername(name))[1]) must equal the caller's
--    company_id, and the caller must be an admin. Reads are open (public bucket).

-- Public read (logos render in unauthenticated/early portal shells).
CREATE POLICY "Public read company logos"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'company-logos');

-- Admins upload only into their own company's prefix.
CREATE POLICY "Admins upload own company logo"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'company-logos'
    AND public.has_role(auth.uid(), 'admin')
    AND (storage.foldername(name))[1] = public.get_user_company(auth.uid())::text
  );

-- Admins overwrite/replace only their own company's logo objects.
CREATE POLICY "Admins update own company logo"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'company-logos'
    AND public.has_role(auth.uid(), 'admin')
    AND (storage.foldername(name))[1] = public.get_user_company(auth.uid())::text
  )
  WITH CHECK (
    bucket_id = 'company-logos'
    AND public.has_role(auth.uid(), 'admin')
    AND (storage.foldername(name))[1] = public.get_user_company(auth.uid())::text
  );

-- Admins delete only their own company's logo objects.
CREATE POLICY "Admins delete own company logo"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'company-logos'
    AND public.has_role(auth.uid(), 'admin')
    AND (storage.foldername(name))[1] = public.get_user_company(auth.uid())::text
  );
