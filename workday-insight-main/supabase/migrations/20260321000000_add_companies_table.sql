-- ============================================================
-- Migration: Add companies table for multi-tenant admin model
-- Each admin creates their own company on signup.
-- Only admins can log in. Employees are invited by admins.
-- All data is scoped by company_id.
-- ============================================================

-- 1. Create companies table
CREATE TABLE public.companies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;

-- 2. Add company_id to profiles
ALTER TABLE public.profiles ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- 3. Add company_id to departments
ALTER TABLE public.departments ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- 4. Add company_id to attendance_records
ALTER TABLE public.attendance_records ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- 5. Add company_id to activity_logs
ALTER TABLE public.activity_logs ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- 6. Add company_id to idle_events
ALTER TABLE public.idle_events ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- 7. Add company_id to screenshots
ALTER TABLE public.screenshots ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- 8. Add company_id to agent_heartbeats
ALTER TABLE public.agent_heartbeats ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- 9. Add company_id to notifications
ALTER TABLE public.notifications ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- 10. Add company_id to break_logs
ALTER TABLE public.break_logs ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- 11. Add company_id to break_types
ALTER TABLE public.break_types ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- 12. Add company_id to app_settings
ALTER TABLE public.app_settings ADD COLUMN company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE;

-- ============================================================
-- Helper: get user's company_id from profile
-- ============================================================
CREATE OR REPLACE FUNCTION public.get_user_company(_user_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT company_id FROM public.profiles WHERE user_id = _user_id LIMIT 1
$$;

-- ============================================================
-- RLS policies for companies
-- ============================================================
CREATE POLICY "Users can view their own company"
  ON public.companies FOR SELECT TO authenticated
  USING (id = public.get_user_company(auth.uid()));

CREATE POLICY "Admins can update their own company"
  ON public.companies FOR UPDATE TO authenticated
  USING (
    id = public.get_user_company(auth.uid())
    AND public.has_role(auth.uid(), 'admin')
  )
  WITH CHECK (
    id = public.get_user_company(auth.uid())
    AND public.has_role(auth.uid(), 'admin')
  );

-- Allow insert during signup (profile may not exist yet, so no company check)
CREATE POLICY "Authenticated users can create a company"
  ON public.companies FOR INSERT TO authenticated
  WITH CHECK (true);

-- ============================================================
-- Updated_at trigger for companies
-- ============================================================
CREATE TRIGGER update_companies_updated_at
  BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- ============================================================
-- Update handle_new_user trigger:
-- Now assigns 'admin' role by default (since only admins sign up)
-- company_id will be set after company creation via the frontend
-- ============================================================
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _company_id UUID;
  _company_name TEXT;
BEGIN
  _company_name := NEW.raw_user_meta_data->>'company_name';

  -- If company_name is provided in metadata, this is an admin signup
  IF _company_name IS NOT NULL AND _company_name <> '' THEN
    INSERT INTO public.companies (name, created_by)
    VALUES (_company_name, NEW.id)
    RETURNING id INTO _company_id;

    INSERT INTO public.profiles (user_id, full_name, email, company_id)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
      NEW.email,
      _company_id
    );

    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'admin');
  ELSE
    -- Invited employee (no company_name), company_id set by invite function
    INSERT INTO public.profiles (user_id, full_name, email)
    VALUES (
      NEW.id,
      COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
      NEW.email
    );

    INSERT INTO public.user_roles (user_id, role)
    VALUES (NEW.id, 'employee');
  END IF;

  RETURN NEW;
END;
$$;

-- Remove UNIQUE constraint on departments.name so different companies can have same department names
ALTER TABLE public.departments DROP CONSTRAINT IF EXISTS departments_name_key;
ALTER TABLE public.departments ADD CONSTRAINT departments_company_name_unique UNIQUE (company_id, name);

-- ============================================================
-- Update existing RLS policies to scope by company_id
-- This ensures each admin only sees their own company's data.
-- ============================================================

-- Drop old broad admin policies and recreate with company scoping

-- Profiles: admins see only their company's profiles
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
CREATE POLICY "Admins can view company profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  );

DROP POLICY IF EXISTS "Admins can manage all profiles" ON public.profiles;
CREATE POLICY "Admins can manage company profiles"
  ON public.profiles FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  );

-- Departments: scope by company
DROP POLICY IF EXISTS "Admins can manage departments" ON public.departments;
CREATE POLICY "Admins can manage company departments"
  ON public.departments FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  );

DROP POLICY IF EXISTS "Authenticated users can view departments" ON public.departments;
CREATE POLICY "Users can view company departments"
  ON public.departments FOR SELECT TO authenticated
  USING (company_id = public.get_user_company(auth.uid()));

-- User roles: admins see only their company's roles
DROP POLICY IF EXISTS "Admins can view all roles" ON public.user_roles;
CREATE POLICY "Admins can view company roles"
  ON public.user_roles FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    AND user_id IN (
      SELECT p.user_id FROM public.profiles p
      WHERE p.company_id = public.get_user_company(auth.uid())
    )
  );

DROP POLICY IF EXISTS "Admins can manage roles" ON public.user_roles;
CREATE POLICY "Admins can manage company roles"
  ON public.user_roles FOR ALL TO authenticated
  USING (
    public.has_role(auth.uid(), 'admin')
    AND user_id IN (
      SELECT p.user_id FROM public.profiles p
      WHERE p.company_id = public.get_user_company(auth.uid())
    )
  )
  WITH CHECK (
    public.has_role(auth.uid(), 'admin')
    AND user_id IN (
      SELECT p.user_id FROM public.profiles p
      WHERE p.company_id = public.get_user_company(auth.uid())
    )
  );
