-- Landing-page contact/enquiry leads ("Send enquiry" on the marketing site).
--
-- These are anonymous, pre-signup submissions — not tenant data, so there is
-- no company_id. Rows are written exclusively by the `contact-enquiry` edge
-- function using the service-role key (the submitter has no auth.uid()), so
-- there is no public INSERT policy. Only superadmins can read them back.

CREATE TABLE public.contact_enquiries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  company     text,
  email       text NOT NULL,
  team_size   text,
  message     text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.contact_enquiries ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Superadmins can view contact enquiries"
  ON public.contact_enquiries FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'superadmin'));

CREATE INDEX idx_contact_enquiries_created_at
  ON public.contact_enquiries (created_at DESC);
