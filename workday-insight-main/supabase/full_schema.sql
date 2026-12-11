-- ========================================
-- FULL SCHEMA MIGRATION - Run this in your new Supabase SQL Editor
-- ========================================

-- Migration: 20260224124300_534c71f0-49dc-4413-a446-d9736c9a00eb.sql


-- Create enum for roles
CREATE TYPE public.app_role AS ENUM ('admin', 'manager', 'employee');

-- Create departments table
CREATE TABLE public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Create profiles table
CREATE TABLE public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  avatar_url TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Create user_roles table (separate from profiles per security requirements)
CREATE TABLE public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  role app_role NOT NULL DEFAULT 'employee',
  UNIQUE (user_id, role)
);

-- Enable RLS
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- Security definer function to check roles
CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role app_role)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  )
$$;

-- Helper: get user's department_id
CREATE OR REPLACE FUNCTION public.get_user_department(_user_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT department_id FROM public.profiles WHERE user_id = _user_id LIMIT 1
$$;

-- Departments policies: everyone authenticated can read, only admins can write
CREATE POLICY "Authenticated users can view departments"
  ON public.departments FOR SELECT TO authenticated USING (true);

CREATE POLICY "Admins can manage departments"
  ON public.departments FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- Profiles policies
CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Managers can view department profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'manager')
    AND department_id = public.get_user_department(auth.uid())
  );

CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Admins can manage all profiles"
  ON public.profiles FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- User roles policies
CREATE POLICY "Users can view own role"
  ON public.user_roles FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "Admins can view all roles"
  ON public.user_roles FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can manage roles"
  ON public.user_roles FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- Trigger to auto-create profile and role on signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (user_id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    NEW.email
  );
  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'employee');
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- Updated_at trigger
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public;

CREATE TRIGGER update_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER update_departments_updated_at
  BEFORE UPDATE ON public.departments
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();


-- Migration: 20260224125108_b1e2641b-a090-4573-b05b-2492298924c1.sql


-- Drop all existing restrictive policies and recreate as permissive

-- DEPARTMENTS
DROP POLICY IF EXISTS "Admins can manage departments" ON public.departments;
DROP POLICY IF EXISTS "Authenticated users can view departments" ON public.departments;

CREATE POLICY "Authenticated users can view departments"
  ON public.departments FOR SELECT TO authenticated USING (true);

CREATE POLICY "Admins can insert departments"
  ON public.departments FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can update departments"
  ON public.departments FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete departments"
  ON public.departments FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- PROFILES
DROP POLICY IF EXISTS "Admins can manage all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
DROP POLICY IF EXISTS "Managers can view department profiles" ON public.profiles;
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;

CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Managers can view department profiles"
  ON public.profiles FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'manager')
    AND department_id = public.get_user_department(auth.uid())
  );

CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE POLICY "Admins can update all profiles"
  ON public.profiles FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete profiles"
  ON public.profiles FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- USER_ROLES
DROP POLICY IF EXISTS "Admins can manage roles" ON public.user_roles;
DROP POLICY IF EXISTS "Admins can view all roles" ON public.user_roles;
DROP POLICY IF EXISTS "Users can view own role" ON public.user_roles;

CREATE POLICY "Users can view own role"
  ON public.user_roles FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "Admins can view all roles"
  ON public.user_roles FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can insert roles"
  ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can update roles"
  ON public.user_roles FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins can delete roles"
  ON public.user_roles FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));


-- Migration: 20260224132043_037a3d75-947e-4558-8233-4b879031b83e.sql


-- 1. attendance_records
CREATE TABLE public.attendance_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  punch_in timestamptz NOT NULL DEFAULT now(),
  punch_out timestamptz,
  total_hours numeric,
  status text NOT NULL DEFAULT 'active',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users see own attendance" ON public.attendance_records FOR SELECT USING (user_id = auth.uid());
CREATE POLICY "Users insert own attendance" ON public.attendance_records FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY "Users update own attendance" ON public.attendance_records FOR UPDATE USING (user_id = auth.uid());
CREATE POLICY "Admins see all attendance" ON public.attendance_records FOR SELECT USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins update all attendance" ON public.attendance_records FOR UPDATE USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Managers see department attendance" ON public.attendance_records FOR SELECT USING (
  public.has_role(auth.uid(), 'manager') AND
  EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = attendance_records.user_id
    AND p.department_id = public.get_user_department(auth.uid())
  )
);

-- 2. screenshots
CREATE TABLE public.screenshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attendance_id uuid NOT NULL REFERENCES public.attendance_records(id) ON DELETE CASCADE,
  image_url text NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT 'agent'
);

ALTER TABLE public.screenshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users see own screenshots" ON public.screenshots FOR SELECT USING (user_id = auth.uid());
CREATE POLICY "Admins see all screenshots" ON public.screenshots FOR SELECT USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Managers see dept screenshots" ON public.screenshots FOR SELECT USING (
  public.has_role(auth.uid(), 'manager') AND
  EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = screenshots.user_id
    AND p.department_id = public.get_user_department(auth.uid())
  )
);

-- 3. idle_events
CREATE TABLE public.idle_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attendance_id uuid NOT NULL REFERENCES public.attendance_records(id) ON DELETE CASCADE,
  idle_start timestamptz NOT NULL DEFAULT now(),
  idle_end timestamptz,
  duration_minutes numeric,
  source text NOT NULL DEFAULT 'agent'
);

ALTER TABLE public.idle_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users see own idle events" ON public.idle_events FOR SELECT USING (user_id = auth.uid());
CREATE POLICY "Admins see all idle events" ON public.idle_events FOR SELECT USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Managers see dept idle events" ON public.idle_events FOR SELECT USING (
  public.has_role(auth.uid(), 'manager') AND
  EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = idle_events.user_id
    AND p.department_id = public.get_user_department(auth.uid())
  )
);

-- 4. activity_logs
CREATE TABLE public.activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  action text NOT NULL,
  details jsonb DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users see own activity" ON public.activity_logs FOR SELECT USING (user_id = auth.uid());
CREATE POLICY "Users insert own activity" ON public.activity_logs FOR INSERT WITH CHECK (user_id = auth.uid());
CREATE POLICY "Admins see all activity" ON public.activity_logs FOR SELECT USING (public.has_role(auth.uid(), 'admin'));

-- 5. app_settings
CREATE TABLE public.app_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text UNIQUE NOT NULL,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated can read settings" ON public.app_settings FOR SELECT USING (auth.uid() IS NOT NULL);
CREATE POLICY "Admins can update settings" ON public.app_settings FOR UPDATE USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Admins can insert settings" ON public.app_settings FOR INSERT WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- Seed defaults
INSERT INTO public.app_settings (key, value) VALUES
  ('idle_threshold_minutes', '10'),
  ('expected_hours_per_day', '8'),
  ('agent_api_key', encode(gen_random_bytes(32), 'hex')),
  ('webhook_secret', encode(gen_random_bytes(32), 'hex'));

-- Storage bucket for screenshots
INSERT INTO storage.buckets (id, name, public) VALUES ('screenshots', 'screenshots', false);

-- Storage policies
CREATE POLICY "Admins can view all screenshots" ON storage.objects FOR SELECT USING (bucket_id = 'screenshots' AND public.has_role(auth.uid(), 'admin'));
CREATE POLICY "Service role can upload screenshots" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'screenshots');

-- Trigger for app_settings updated_at
CREATE TRIGGER update_app_settings_updated_at
  BEFORE UPDATE ON public.app_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- Enable realtime for activity_logs
ALTER PUBLICATION supabase_realtime ADD TABLE public.activity_logs;


-- Migration: 20260224140003_c2306884-fd8e-4af7-ac3a-9e98ca03f9c2.sql


-- 1. Create notifications table
CREATE TABLE public.notifications (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  type text NOT NULL DEFAULT 'system',
  read boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users see own notifications"
ON public.notifications FOR SELECT
USING (user_id = auth.uid());

CREATE POLICY "Users update own notifications"
ON public.notifications FOR UPDATE
USING (user_id = auth.uid());

CREATE POLICY "Service role can insert notifications"
ON public.notifications FOR INSERT
WITH CHECK (true);

CREATE INDEX idx_notifications_user_unread ON public.notifications (user_id, read) WHERE read = false;

-- 2. Seed new app_settings
INSERT INTO public.app_settings (key, value)
VALUES
  ('screenshot_interval_minutes', '5'),
  ('missed_punch_alert_time', '10:00')
ON CONFLICT DO NOTHING;


-- Migration: 20260225210024_2e269378-9ca5-4fe7-81a9-cc4830e3756d.sql


-- Create agent_heartbeats table
CREATE TABLE public.agent_heartbeats (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  agent_version TEXT,
  hostname TEXT
);

-- Enable RLS
ALTER TABLE public.agent_heartbeats ENABLE ROW LEVEL SECURITY;

-- Users can see their own heartbeat
CREATE POLICY "Users can view own heartbeat"
ON public.agent_heartbeats
FOR SELECT
TO authenticated
USING (user_id = auth.uid());

-- Admins can see all heartbeats
CREATE POLICY "Admins can view all heartbeats"
ON public.agent_heartbeats
FOR SELECT
TO authenticated
USING (public.has_role(auth.uid(), 'admin'));

-- Managers can see department heartbeats
CREATE POLICY "Managers can view dept heartbeats"
ON public.agent_heartbeats
FOR SELECT
TO authenticated
USING (
  public.has_role(auth.uid(), 'manager')
  AND EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = agent_heartbeats.user_id
    AND p.department_id = public.get_user_department(auth.uid())
  )
);


-- Migration: 20260226155640_54498dd2-ebde-40a4-9fbb-d2e87a946815.sql


-- Break types table
CREATE TABLE public.break_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  duration_minutes INTEGER NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.break_types ENABLE ROW LEVEL SECURITY;

-- Break logs table
CREATE TABLE public.break_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  break_type_id UUID REFERENCES public.break_types(id) ON DELETE CASCADE NOT NULL,
  attendance_id UUID REFERENCES public.attendance_records(id) ON DELETE CASCADE NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.break_logs ENABLE ROW LEVEL SECURITY;

-- Add columns to existing tables
ALTER TABLE public.attendance_records ADD COLUMN IF NOT EXISTS current_task TEXT;
ALTER TABLE public.idle_events ADD COLUMN IF NOT EXISTS return_reason TEXT;

-- RLS for break_types
CREATE POLICY "Authenticated can view break types" ON public.break_types FOR SELECT TO authenticated USING (true);
CREATE POLICY "Admins can insert break types" ON public.break_types FOR INSERT TO authenticated WITH CHECK (has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "Admins can update break types" ON public.break_types FOR UPDATE TO authenticated USING (has_role(auth.uid(), 'admin'::app_role));
CREATE POLICY "Admins can delete break types" ON public.break_types FOR DELETE TO authenticated USING (has_role(auth.uid(), 'admin'::app_role));

-- RLS for break_logs
CREATE POLICY "Users see own break logs" ON public.break_logs FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Users insert own break logs" ON public.break_logs FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY "Users update own break logs" ON public.break_logs FOR UPDATE TO authenticated USING (user_id = auth.uid());
CREATE POLICY "Admins see all break logs" ON public.break_logs FOR SELECT TO authenticated USING (has_role(auth.uid(), 'admin'::app_role));

-- Allow users to update their own idle events (for return_reason)
CREATE POLICY "Users update own idle events" ON public.idle_events FOR UPDATE TO authenticated USING (user_id = auth.uid());


-- Migration: 20260226190327_f60011df-2f79-468c-ba95-b0a651026306.sql


-- Make break_types columns nullable (they become just labels now)
ALTER TABLE public.break_types
  ALTER COLUMN start_time DROP NOT NULL,
  ALTER COLUMN end_time DROP NOT NULL,
  ALTER COLUMN duration_minutes DROP NOT NULL;

-- Add custom_reason to break_logs and make break_type_id nullable
ALTER TABLE public.break_logs
  ADD COLUMN custom_reason TEXT,
  ALTER COLUMN break_type_id DROP NOT NULL;

-- Drop the FK constraint temporarily and re-add allowing NULL
ALTER TABLE public.break_logs DROP CONSTRAINT IF EXISTS break_logs_break_type_id_fkey;
ALTER TABLE public.break_logs ADD CONSTRAINT break_logs_break_type_id_fkey
  FOREIGN KEY (break_type_id) REFERENCES public.break_types(id) ON DELETE CASCADE;

-- Insert daily break allowance setting (default 75 minutes = 1h 15m)
INSERT INTO public.app_settings (key, value)
VALUES ('daily_break_allowance_minutes', '75')
ON CONFLICT DO NOTHING;


