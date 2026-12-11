-- Migration: regularization_requests
--
-- Employees can REQUEST a correction to one of their attendance days (propose
-- new punch in/out + break + reason). The request goes to admins / managers
-- (HR) for approval. Approving applies the same correction the admin-only
-- `regularize_attendance` RPC does (merge sessions, recompute hours, audit row);
-- rejecting just records the decision. Employees never edit attendance directly.

CREATE TABLE public.regularization_requests (
  id                      UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id           UUID        NOT NULL REFERENCES public.attendance_records(id) ON DELETE CASCADE,
  -- All underlying record ids for the shift-day, so approval can consolidate a
  -- multi-session day onto the primary the same way the admin flow does.
  merge_ids               UUID[]      NOT NULL DEFAULT '{}',
  user_id                 UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id              UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  shift_date              DATE        NOT NULL,
  requested_punch_in      TIMESTAMPTZ NOT NULL,
  requested_punch_out     TIMESTAMPTZ,
  requested_break_minutes INTEGER,
  reason_category         TEXT        NOT NULL,
  reason_note             TEXT        NOT NULL,
  status                  TEXT        NOT NULL DEFAULT 'pending'
                          CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  reviewed_by             UUID        REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at             TIMESTAMPTZ,
  reviewer_note           TEXT,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- At most one open (pending) request per employee per shift-day.
CREATE UNIQUE INDEX uniq_reg_request_open_per_day
  ON public.regularization_requests (user_id, shift_date)
  WHERE status = 'pending';

CREATE INDEX idx_reg_requests_company_status ON public.regularization_requests (company_id, status);
CREATE INDEX idx_reg_requests_user_status    ON public.regularization_requests (user_id, status);

ALTER TABLE public.regularization_requests ENABLE ROW LEVEL SECURITY;

-- Employees can see their own requests
CREATE POLICY "Employees can view own regularization requests"
  ON public.regularization_requests FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

-- Employees can create their own requests
CREATE POLICY "Employees can create own regularization requests"
  ON public.regularization_requests FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = auth.uid()
    AND company_id = public.get_user_company(auth.uid())
  );

-- Employees can cancel their own pending requests
CREATE POLICY "Employees can cancel own pending regularization requests"
  ON public.regularization_requests FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid() AND status = 'pending')
  WITH CHECK (user_id = auth.uid() AND status = 'cancelled');

-- Admins and managers can read all requests in their company
CREATE POLICY "Admins and managers can view company regularization requests"
  ON public.regularization_requests FOR SELECT
  TO authenticated
  USING (
    company_id = public.get_user_company(auth.uid())
    AND EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = auth.uid() AND role IN ('admin', 'manager', 'superadmin')
    )
  );

-- Auto-update updated_at
CREATE OR REPLACE FUNCTION public.touch_regularization_requests_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_reg_requests_updated_at
  BEFORE UPDATE ON public.regularization_requests
  FOR EACH ROW EXECUTE FUNCTION public.touch_regularization_requests_updated_at();


-- ─── Review RPC ───────────────────────────────────────────────────────────────
-- Approve or reject a request. The caller (admin-api edge function) has already
-- verified the reviewer is an admin/manager in the request's company, so this
-- function takes the reviewer as a parameter rather than reading auth.uid().
-- For that reason it is restricted to service_role only (REVOKE from PUBLIC),
-- which prevents an employee from self-approving via a direct RPC call.
--
-- On approve it mirrors regularize_attendance (20260619010000): consolidate
-- merge sessions onto the primary, compute the authoritative break, recompute
-- total/effective hours, flag the record regularized, and write the audit row.
CREATE OR REPLACE FUNCTION public.review_regularization_request(
  _request_id    uuid,
  _approve       boolean,
  _reviewer      uuid,
  _reviewer_note text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
$$;

-- Only the service role (admin-api edge function) may run the review — never a
-- logged-in user directly, so employees can't self-approve.
REVOKE ALL ON FUNCTION public.review_regularization_request(uuid, boolean, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.review_regularization_request(uuid, boolean, uuid, text) TO service_role;
