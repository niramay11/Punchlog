-- Let admins correct the break time when regularizing a shift-day.
--
-- Why: the auto-sum of break minutes from break_logs can be corrupted by an
-- inflated idle→break (the injected-input / AFK back-dating bug can record a
-- single multi-hour "break"). When that happens effective_hours clamps to 0
-- and the Activity Logs row shows the whole shift as break. Re-running the old
-- regularize wouldn't help — it just re-sums the same bad break_logs.
--
-- This adds an optional `_total_break_minutes` override:
--   • NULL  → recompute break from break_logs (unchanged behavior)
--   • value → trust the admin's number as the authoritative break
-- Either way the break is clamped to the session span as a safety net, so one
-- bad row can never make effective_hours negative.

-- Audit columns: record the break change alongside the punch-time change.
ALTER TABLE public.attendance_regularizations
  ADD COLUMN IF NOT EXISTS old_break_minutes int,
  ADD COLUMN IF NOT EXISTS new_break_minutes int;

DROP FUNCTION IF EXISTS public.regularize_attendance(uuid, timestamptz, timestamptz, text, text, uuid[]);

CREATE OR REPLACE FUNCTION public.regularize_attendance(
  _attendance_id uuid,
  _new_punch_in timestamptz,
  _new_punch_out timestamptz,
  _reason_category text,
  _reason_note text,
  _merge_ids uuid[] DEFAULT NULL,
  _total_break_minutes int DEFAULT NULL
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
  _break_minutes int;
  _extras uuid[];
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'Only admins can regularize attendance';
  END IF;

  SELECT * INTO _record FROM public.attendance_records WHERE id = _attendance_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attendance record not found';
  END IF;

  SELECT company_id INTO _caller_company FROM public.profiles WHERE user_id = auth.uid();
  IF _caller_company IS NULL OR _caller_company IS DISTINCT FROM _record.company_id THEN
    RAISE EXCEPTION 'Cannot regularize a record outside your company';
  END IF;

  IF _new_punch_out IS NOT NULL AND _new_punch_out <= _new_punch_in THEN
    RAISE EXCEPTION 'Punch out must be after punch in';
  END IF;

  IF _reason_category IS NULL OR btrim(_reason_category) = '' THEN
    RAISE EXCEPTION 'Reason category is required';
  END IF;

  IF _total_break_minutes IS NOT NULL AND _total_break_minutes < 0 THEN
    RAISE EXCEPTION 'Total break minutes cannot be negative';
  END IF;

  -- Consolidate extras (all merge ids except the primary) onto the primary record,
  -- and verify every extra belongs to the same company + same user as the primary.
  IF _merge_ids IS NOT NULL AND array_length(_merge_ids, 1) > 0 THEN
    SELECT array_agg(id) INTO _extras
    FROM unnest(_merge_ids) AS id
    WHERE id <> _attendance_id;

    IF _extras IS NOT NULL AND array_length(_extras, 1) > 0 THEN
      IF EXISTS (
        SELECT 1 FROM public.attendance_records
        WHERE id = ANY(_extras)
          AND (user_id <> _record.user_id OR company_id IS DISTINCT FROM _record.company_id)
      ) THEN
        RAISE EXCEPTION 'Merge IDs must belong to the same employee and company';
      END IF;

      UPDATE public.break_logs
        SET attendance_id = _attendance_id
        WHERE attendance_id = ANY(_extras);
      UPDATE public.idle_events
        SET attendance_id = _attendance_id
        WHERE attendance_id = ANY(_extras);
      UPDATE public.screenshots
        SET attendance_id = _attendance_id
        WHERE attendance_id = ANY(_extras);

      DELETE FROM public.attendance_records WHERE id = ANY(_extras);
    END IF;
  END IF;

  -- Authoritative break: admin override if supplied, else re-sum the (now-merged)
  -- break_logs. The override is the manual fix for corrupted break_logs.
  IF _total_break_minutes IS NOT NULL THEN
    _break_minutes := GREATEST(0, _total_break_minutes);
  ELSE
    SELECT COALESCE(
      SUM(EXTRACT(EPOCH FROM (COALESCE(ended_at, started_at) - started_at)) / 60),
      0
    )::int INTO _break_minutes
    FROM public.break_logs
    WHERE attendance_id = _attendance_id AND ended_at IS NOT NULL;
  END IF;

  INSERT INTO public.attendance_regularizations (
    attendance_id, user_id, regularized_by, company_id,
    old_punch_in, new_punch_in, old_punch_out, new_punch_out,
    reason_category, reason_note, old_break_minutes, new_break_minutes
  ) VALUES (
    _attendance_id, _record.user_id, auth.uid(), _record.company_id,
    _record.punch_in, _new_punch_in, _record.punch_out, _new_punch_out,
    _reason_category, btrim(_reason_note),
    COALESCE(_record.total_break_minutes, 0)::int, _break_minutes
  );

  IF _new_punch_out IS NOT NULL THEN
    _new_total_hours := EXTRACT(EPOCH FROM (_new_punch_out - _new_punch_in)) / 3600.0;
    -- Safety net: a break can never be longer than the session span.
    IF _break_minutes > _new_total_hours * 60 THEN
      _break_minutes := floor(_new_total_hours * 60)::int;
    END IF;
    _new_effective_hours := _new_total_hours - (_break_minutes / 60.0);
    IF _new_effective_hours < 0 THEN _new_effective_hours := 0; END IF;
  END IF;

  UPDATE public.attendance_records
  SET
    punch_in = _new_punch_in,
    punch_out = _new_punch_out,
    total_hours = CASE WHEN _new_punch_out IS NOT NULL THEN _new_total_hours ELSE total_hours END,
    effective_hours = CASE WHEN _new_punch_out IS NOT NULL THEN _new_effective_hours ELSE effective_hours END,
    total_break_minutes = _break_minutes,
    status = CASE WHEN _new_punch_out IS NOT NULL THEN 'completed' ELSE status END,
    is_regularized = true
  WHERE id = _attendance_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.regularize_attendance(uuid, timestamptz, timestamptz, text, text, uuid[], int) TO authenticated;
