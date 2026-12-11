-- Migration: leave_requests + default leave types seed trigger
--
-- leave_requests: the actual leave applications employees submit.
-- Status flow: pending → approved | rejected | cancelled
--
-- Also installs:
--   1. A trigger that auto-seeds 4 default leave types when a company is created.
--   2. A trigger that auto-provisions leave_balances rows for every active
--      leave type when a new employee is invited.

-- ─── leave_requests table ────────────────────────────────────────────────────

CREATE TABLE public.leave_requests (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id    UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  leave_type_id UUID        NOT NULL REFERENCES public.leave_types(id),
  start_date    DATE        NOT NULL,
  end_date      DATE        NOT NULL,
  total_days    NUMERIC     NOT NULL CHECK (total_days > 0),
  reason        TEXT,
  status        TEXT        NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by   UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at   TIMESTAMPTZ,
  reviewer_note TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT end_after_start CHECK (end_date >= start_date)
);

ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;

-- Employees see only their own requests
CREATE POLICY "Employees can view own leave requests"
  ON public.leave_requests FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- Employees can insert their own requests
CREATE POLICY "Employees can apply for leave"
  ON public.leave_requests FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND company_id = public.get_user_company(auth.uid())
  );

-- Employees can cancel their own pending requests
CREATE POLICY "Employees can cancel own pending requests"
  ON public.leave_requests FOR UPDATE
  TO authenticated
  USING (
    user_id = auth.uid()
    AND status = 'pending'
  )
  WITH CHECK (
    user_id = auth.uid()
    AND status = 'cancelled'
  );

-- Admins and managers can read all company requests
CREATE POLICY "Admins and managers can view company leave requests"
  ON public.leave_requests FOR SELECT
  TO authenticated
  USING (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'manager', 'superadmin')
    )
  );

-- Admins and managers can approve / reject (update status, reviewed_by, reviewed_at, reviewer_note)
CREATE POLICY "Admins and managers can review leave requests"
  ON public.leave_requests FOR UPDATE
  TO authenticated
  USING (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'manager', 'superadmin')
    )
  )
  WITH CHECK (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'manager', 'superadmin')
    )
  );

CREATE INDEX idx_leave_requests_user_id    ON public.leave_requests (user_id);
CREATE INDEX idx_leave_requests_company    ON public.leave_requests (company_id, status);
CREATE INDEX idx_leave_requests_dates      ON public.leave_requests (company_id, start_date, end_date);

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION public.touch_leave_requests_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_leave_requests_updated_at
  BEFORE UPDATE ON public.leave_requests
  FOR EACH ROW EXECUTE FUNCTION public.touch_leave_requests_updated_at();


-- ─── Seed default leave types when a company is created ──────────────────────
-- Fires on INSERT into companies. Creates 4 standard Indian-SMB leave types.
-- Admins can edit/add more from Settings → Leave Types after setup.

CREATE OR REPLACE FUNCTION public.seed_default_leave_types()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO public.leave_types (company_id, name, total_days_per_year, carry_forward, max_carry_forward_days, color)
  VALUES
    (NEW.id, 'Casual Leave',   12, false, 0,  '#3B82F6'),
    (NEW.id, 'Sick Leave',     12, false, 0,  '#EF4444'),
    (NEW.id, 'Earned Leave',   15, true,  10, '#10B981'),
    (NEW.id, 'Optional Holiday', 2, false, 0, '#F59E0B');
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_seed_leave_types_on_company_create
  AFTER INSERT ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.seed_default_leave_types();


-- ─── Auto-provision leave balances when an employee profile is created ────────
-- Fires when a row is inserted into profiles (i.e. a new employee is onboarded).
-- Creates one leave_balances row per active leave_type for the current year.
-- total_allocated is set to total_days_per_year as the default; admins can
-- adjust individual allocations afterwards.

CREATE OR REPLACE FUNCTION public.provision_leave_balances_for_new_employee()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  lt RECORD;
  current_year INTEGER := EXTRACT(YEAR FROM now());
BEGIN
  -- Only provision if the profile has a company_id (employees do; superadmins may not)
  IF NEW.company_id IS NULL THEN
    RETURN NEW;
  END IF;

  FOR lt IN
    SELECT id, total_days_per_year
    FROM public.leave_types
    WHERE company_id = NEW.company_id AND is_active = true
  LOOP
    INSERT INTO public.leave_balances
      (user_id, company_id, leave_type_id, year, total_allocated, total_used)
    VALUES
      (NEW.user_id, NEW.company_id, lt.id, current_year, lt.total_days_per_year, 0)
    ON CONFLICT (user_id, leave_type_id, year) DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_provision_leave_balances_on_profile_create
  AFTER INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.provision_leave_balances_for_new_employee();


-- ─── Backfill balances when a new leave type is added to an existing company ──
-- If an admin adds a new leave type, all currently active employees in that
-- company should get a balance row for the current year automatically.

CREATE OR REPLACE FUNCTION public.backfill_leave_balances_on_new_type()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  emp RECORD;
  current_year INTEGER := EXTRACT(YEAR FROM now());
BEGIN
  -- Only backfill if the new type is active
  IF NOT NEW.is_active THEN
    RETURN NEW;
  END IF;

  FOR emp IN
    SELECT user_id
    FROM public.profiles
    WHERE company_id = NEW.company_id AND status = 'active'
  LOOP
    INSERT INTO public.leave_balances
      (user_id, company_id, leave_type_id, year, total_allocated, total_used)
    VALUES
      (emp.user_id, NEW.company_id, NEW.id, current_year, NEW.total_days_per_year, 0)
    ON CONFLICT (user_id, leave_type_id, year) DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_backfill_balances_on_new_leave_type
  AFTER INSERT ON public.leave_types
  FOR EACH ROW EXECUTE FUNCTION public.backfill_leave_balances_on_new_type();
