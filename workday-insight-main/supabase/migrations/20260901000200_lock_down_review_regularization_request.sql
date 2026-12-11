-- Bug fix (BUGS.md #4): review_regularization_request(...) is SECURITY
-- DEFINER with zero internal authorization checks and a caller-supplied
-- `_reviewer` uuid that gets trusted as-is and stamped into
-- attendance_regularizations/regularization_requests as who approved the
-- change. Confirmed callable directly by `anon`/`authenticated` via
-- /rest/v1/rpc/review_regularization_request (Supabase security advisor),
-- bypassing every check admin-api/index.ts already does before calling it
-- (role, company match, pending-status) — a direct caller could approve
-- any company's pending regularization request and forge who reviewed it.
--
-- The only legitimate caller (admin-api/index.ts:865,905) invokes this with
-- the service-role client, where auth.uid() is NULL — so unlike
-- regularize_attendance (called directly from the frontend with the
-- admin's own JWT, and already correctly checks auth.uid()), `_reviewer`
-- has to stay an explicit parameter here. Two-part fix: (1) validate that
-- parameter internally instead of trusting it blindly, matching
-- regularize_attendance's pattern, and (2) revoke direct PostgREST access
-- so the function is only reachable via the trusted service-role path at
-- all — this is what actually closes the exploit; (1) is defense in depth
-- in case that ever changes.

REVOKE EXECUTE ON FUNCTION public.review_regularization_request(uuid, boolean, uuid, text)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.review_regularization_request(
  _request_id uuid, _approve boolean, _reviewer uuid, _reviewer_note text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  _req public.regularization_requests%ROWTYPE;
  _record public.attendance_records%ROWTYPE;
  _new_total_hours numeric;
  _new_effective_hours numeric;
  _break_minutes int;
  _extras uuid[];
BEGIN
  SELECT * INTO _req FROM public.regularization_requests WHERE id = _request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Regularization request not found';
  END IF;
  IF _req.status <> 'pending' THEN
    RAISE EXCEPTION 'Request is not pending (current: %)', _req.status;
  END IF;

  -- _reviewer must actually be an admin at the request's own company. This
  -- is what was missing before: previously any uuid could be passed here
  -- and would be trusted and recorded as the reviewer with no check at all.
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.profiles p ON p.user_id = ur.user_id
    WHERE ur.user_id = _reviewer
      AND ur.role = 'admin'
      AND p.company_id = _req.company_id
  ) THEN
    RAISE EXCEPTION 'Reviewer is not an admin for this request''s company';
  END IF;

  -- Reject: record the decision and stop.
  IF NOT _approve THEN
    UPDATE public.regularization_requests
      SET status = 'rejected', reviewed_by = _reviewer, reviewed_at = now(),
          reviewer_note = btrim(_reviewer_note)
      WHERE id = _request_id;
    RETURN;
  END IF;

  -- Approve: apply the proposed correction to the attendance record.
  SELECT * INTO _record FROM public.attendance_records WHERE id = _req.attendance_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attendance record no longer exists';
  END IF;

  -- Consolidate extra sessions onto the primary (same employee + company only).
  IF _req.merge_ids IS NOT NULL AND array_length(_req.merge_ids, 1) > 0 THEN
    SELECT array_agg(id) INTO _extras
    FROM unnest(_req.merge_ids) AS id
    WHERE id <> _req.attendance_id;

    IF _extras IS NOT NULL AND array_length(_extras, 1) > 0 THEN
      IF EXISTS (
        SELECT 1 FROM public.attendance_records
        WHERE id = ANY(_extras)
          AND (user_id <> _record.user_id OR company_id IS DISTINCT FROM _record.company_id)
      ) THEN
        RAISE EXCEPTION 'Merge IDs must belong to the same employee and company';
      END IF;

      UPDATE public.break_logs  SET attendance_id = _req.attendance_id WHERE attendance_id = ANY(_extras);
      UPDATE public.idle_events SET attendance_id = _req.attendance_id WHERE attendance_id = ANY(_extras);
      UPDATE public.screenshots SET attendance_id = _req.attendance_id WHERE attendance_id = ANY(_extras);

      DELETE FROM public.attendance_records WHERE id = ANY(_extras);
    END IF;
  END IF;

  -- Authoritative break: requested override if supplied, else re-sum the
  -- (now-merged) break_logs.
  IF _req.requested_break_minutes IS NOT NULL THEN
    _break_minutes := GREATEST(0, _req.requested_break_minutes);
  ELSE
    SELECT COALESCE(
      SUM(EXTRACT(EPOCH FROM (COALESCE(ended_at, started_at) - started_at)) / 60),
      0
    )::int INTO _break_minutes
    FROM public.break_logs
    WHERE attendance_id = _req.attendance_id AND ended_at IS NOT NULL;
  END IF;

  INSERT INTO public.attendance_regularizations (
    attendance_id, user_id, regularized_by, company_id,
    old_punch_in, new_punch_in, old_punch_out, new_punch_out,
    reason_category, reason_note, old_break_minutes, new_break_minutes
  ) VALUES (
    _req.attendance_id, _record.user_id, _reviewer, _record.company_id,
    _record.punch_in, _req.requested_punch_in, _record.punch_out, _req.requested_punch_out,
    _req.reason_category, _req.reason_note,
    COALESCE(_record.total_break_minutes, 0)::int, _break_minutes
  );

  IF _req.requested_punch_out IS NOT NULL THEN
    _new_total_hours := EXTRACT(EPOCH FROM (_req.requested_punch_out - _req.requested_punch_in)) / 3600.0;
    -- Safety net: a break can never be longer than the session span.
    IF _break_minutes > _new_total_hours * 60 THEN
      _break_minutes := floor(_new_total_hours * 60)::int;
    END IF;
    _new_effective_hours := _new_total_hours - (_break_minutes / 60.0);
    IF _new_effective_hours < 0 THEN _new_effective_hours := 0; END IF;
  END IF;

  UPDATE public.attendance_records
  SET
    punch_in = _req.requested_punch_in,
    punch_out = _req.requested_punch_out,
    total_hours = CASE WHEN _req.requested_punch_out IS NOT NULL THEN _new_total_hours ELSE total_hours END,
    effective_hours = CASE WHEN _req.requested_punch_out IS NOT NULL THEN _new_effective_hours ELSE effective_hours END,
    total_break_minutes = _break_minutes,
    status = CASE WHEN _req.requested_punch_out IS NOT NULL THEN 'completed' ELSE status END,
    is_regularized = true
  WHERE id = _req.attendance_id;

  UPDATE public.regularization_requests
    SET status = 'approved', reviewed_by = _reviewer, reviewed_at = now(),
        reviewer_note = btrim(_reviewer_note)
    WHERE id = _request_id;
END;
$function$;
