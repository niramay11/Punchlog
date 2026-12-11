-- Attendance regularization — lets admins correct punch in/out times with an audit trail.

-- 1. Flag on attendance_records so UI can badge regularized rows
ALTER TABLE public.attendance_records
  ADD COLUMN IF NOT EXISTS is_regularized boolean NOT NULL DEFAULT false;

-- 2. Audit table — one row per regularization action
CREATE TABLE IF NOT EXISTS public.attendance_regularizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id uuid NOT NULL REFERENCES public.attendance_records(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,                         -- employee whose record was edited
  regularized_by uuid NOT NULL,                  -- admin who performed the edit
  regularized_at timestamptz NOT NULL DEFAULT now(),
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  old_punch_in timestamptz NOT NULL,
  new_punch_in timestamptz NOT NULL,
  old_punch_out timestamptz,
  new_punch_out timestamptz,
  reason_category text NOT NULL,
  reason_note text
);

CREATE INDEX IF NOT EXISTS attendance_regularizations_attendance_idx
  ON public.attendance_regularizations(attendance_id);
CREATE INDEX IF NOT EXISTS attendance_regularizations_company_idx
  ON public.attendance_regularizations(company_id);

ALTER TABLE public.attendance_regularizations ENABLE ROW LEVEL SECURITY;

-- Admins can view regularizations for their own company
CREATE POLICY "Admins view own-company regularizations"
  ON public.attendance_regularizations FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.user_roles ur
      JOIN public.profiles p ON p.user_id = ur.user_id
      WHERE ur.user_id = auth.uid()
        AND ur.role = 'admin'
        AND p.company_id = attendance_regularizations.company_id
    )
  );

-- Superadmins can view all
CREATE POLICY "Superadmins view all regularizations"
  ON public.attendance_regularizations FOR SELECT
  TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'superadmin')
  );

-- 3. RPC — atomic regularize. Runs as SECURITY DEFINER so it can update attendance
--    and insert the audit row in one transaction. Caller auth is checked inside.
CREATE OR REPLACE FUNCTION public.regularize_attendance(
  _attendance_id uuid,
  _new_punch_in timestamptz,
  _new_punch_out timestamptz,
  _reason_category text,
  _reason_note text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _record public.attendance_records%ROWTYPE;
  _caller_company uuid;
  _new_total_hours numeric;
  _new_effective_hours numeric;
BEGIN
  -- Caller must be admin
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid() AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Only admins can regularize attendance';
  END IF;

  -- Load record
  SELECT * INTO _record FROM public.attendance_records WHERE id = _attendance_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attendance record not found';
  END IF;

  -- Caller must be in the same company as the record
  SELECT company_id INTO _caller_company FROM public.profiles WHERE user_id = auth.uid();
  IF _caller_company IS NULL OR _caller_company IS DISTINCT FROM _record.company_id THEN
    RAISE EXCEPTION 'Cannot regularize a record outside your company';
  END IF;

  -- Validate: new punch in must be before new punch out (if both given)
  IF _new_punch_out IS NOT NULL AND _new_punch_out <= _new_punch_in THEN
    RAISE EXCEPTION 'Punch out must be after punch in';
  END IF;

  -- Validate reason
  IF _reason_category IS NULL OR btrim(_reason_category) = '' THEN
    RAISE EXCEPTION 'Reason category is required';
  END IF;

  -- Audit row (stores old + new)
  INSERT INTO public.attendance_regularizations (
    attendance_id, user_id, regularized_by, company_id,
    old_punch_in, new_punch_in, old_punch_out, new_punch_out,
    reason_category, reason_note
  ) VALUES (
    _attendance_id, _record.user_id, auth.uid(), _record.company_id,
    _record.punch_in, _new_punch_in, _record.punch_out, _new_punch_out,
    _reason_category, btrim(_reason_note)
  );

  -- Recompute hours if punch_out provided
  IF _new_punch_out IS NOT NULL THEN
    _new_total_hours := EXTRACT(EPOCH FROM (_new_punch_out - _new_punch_in)) / 3600.0;
    _new_effective_hours := _new_total_hours - (COALESCE(_record.total_break_minutes, 0) / 60.0);
    IF _new_effective_hours < 0 THEN _new_effective_hours := 0; END IF;
  END IF;

  UPDATE public.attendance_records
  SET
    punch_in = _new_punch_in,
    punch_out = _new_punch_out,
    total_hours = CASE WHEN _new_punch_out IS NOT NULL THEN _new_total_hours ELSE total_hours END,
    effective_hours = CASE WHEN _new_punch_out IS NOT NULL THEN _new_effective_hours ELSE effective_hours END,
    status = CASE WHEN _new_punch_out IS NOT NULL THEN 'completed' ELSE status END,
    is_regularized = true
  WHERE id = _attendance_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.regularize_attendance(uuid, timestamptz, timestamptz, text, text) TO authenticated;
