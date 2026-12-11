-- Migration: app usage tracking (Phase B — "App & website activity detail")
--
-- Backs the per-app / per-site time report (e.g. "VS Code 4h 12m, Chrome
-- 2h 5m"). See APP_USAGE_TRACKING_PLAN.md at the repo root for full context.
--
-- Data is produced by the *separate* TimeTrackAppUsage agent process (not the
-- main agent) via the `agent-api` `log_app_usage` action. The agent aggregates
-- client-side into per-(app, hour) buckets and uploads one batch every ~5 min,
-- so this table stores ADDITIVE AGGREGATES, never raw focus events — worst
-- case a few hundred rows per user per day. Deliberately NOT added to the
-- realtime publication (see the activity_logs lesson, 20260513120100).
--
-- Privacy: the agent only captures during shift windows while unlocked and
-- non-idle, and only when the company's `app_usage` feature flag (on
-- companies.features, same mechanism as live_view/screenshots) is on.
-- Window titles are the Phase-1 "website" surface; URL capture is a future,
-- separately-consented phase and has no schema here.

CREATE TABLE public.app_usage_logs (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id  UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id     UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day         DATE        NOT NULL,
  hour        SMALLINT    NOT NULL CHECK (hour BETWEEN 0 AND 23),
  app_name    TEXT        NOT NULL CHECK (char_length(app_name) BETWEEN 1 AND 120),
  -- Seconds of foreground focus accumulated in this (day, hour) bucket.
  -- Additive upserts can momentarily overshoot 3600 on clock adjustments /
  -- duplicate-ish replays, so the cap is enforced in the upsert function
  -- (LEAST(... , 3600)) rather than as a CHECK that would abort a batch.
  seconds     INTEGER     NOT NULL CHECK (seconds > 0),
  -- Top window titles for this app in this bucket: [{"title": str, "seconds": int}],
  -- merged + re-topped on every upsert (see merge_app_titles). Bounded to 5.
  titles      JSONB       NOT NULL DEFAULT '[]'::jsonb,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, user_id, day, hour, app_name)
);

-- Report hot path: company-wide roll-ups over a date range. Per-user report
-- queries are covered by the UNIQUE index prefix (company_id, user_id, day).
CREATE INDEX idx_app_usage_logs_company_day
  ON public.app_usage_logs (company_id, day);

-- Replay dedupe for the agent's offline queue: the tracker stamps every
-- upload with a client-generated batch_id; a batch that was accepted but
-- whose HTTP response was lost gets retried by the queue, and this table
-- makes the retry a no-op instead of double-counting seconds.
CREATE TABLE public.app_usage_batches (
  batch_id    UUID        PRIMARY KEY,
  company_id  UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_app_usage_batches_received_at
  ON public.app_usage_batches (received_at);

ALTER TABLE public.app_usage_logs   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_usage_batches ENABLE ROW LEVEL SECURITY;

-- Reads: admin + HR, scoped to their own company (same boundary as the
-- other monitoring tables — see 20260626000005_hr_monitoring_rls.sql).
-- Employees have no panel login, and the agent only writes through
-- agent-api (service role), so no employee/insert policies are needed.
-- app_usage_batches gets no policies at all: service-role only.
CREATE POLICY "Admins see company app usage"
  ON public.app_usage_logs FOR SELECT TO authenticated
  USING (
    (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'superadmin'))
    AND company_id = public.get_user_company(auth.uid())
  );

CREATE POLICY "HR see company app usage"
  ON public.app_usage_logs FOR SELECT TO authenticated
  USING (
    public.has_role(auth.uid(), 'hr')
    AND company_id = public.get_user_company(auth.uid())
  );

-- Merge two [{"title","seconds"}] arrays, summing seconds per title and
-- keeping the top 5 by seconds. Used by the upsert below so titles stay
-- bounded no matter how many batches land in the same bucket.
CREATE OR REPLACE FUNCTION public.merge_app_titles(a JSONB, b JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('title', title, 'seconds', secs) ORDER BY secs DESC),
    '[]'::jsonb
  )
  FROM (
    SELECT
      LEFT(e->>'title', 150)              AS title,
      SUM(COALESCE((e->>'seconds')::int, 0))::int AS secs
    FROM jsonb_array_elements(
      COALESCE(a, '[]'::jsonb) || COALESCE(b, '[]'::jsonb)
    ) e
    WHERE COALESCE(e->>'title', '') <> ''
    GROUP BY LEFT(e->>'title', 150)
    ORDER BY 2 DESC
    LIMIT 5
  ) top;
$$;

-- One call per uploaded batch (agent-api log_app_usage → this RPC, service
-- role). Returns FALSE when the batch_id was already processed (offline-queue
-- replay) — the caller still reports success to the agent so it dequeues.
--
-- Buckets are additively upserted one at a time (plpgsql loop): batches are
-- capped at 400 buckets so the loop is trivially cheap, and per-row upserts
-- tolerate intra-batch duplicates that a single INSERT..ON CONFLICT cannot
-- ("cannot affect row a second time").
CREATE OR REPLACE FUNCTION public.log_app_usage_batch(
  p_batch_id   UUID,
  p_company_id UUID,
  p_user_id    UUID,
  p_buckets    JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  b JSONB;
  v_day DATE;
  v_hour SMALLINT;
  v_app TEXT;
  v_seconds INT;
  v_titles JSONB;
BEGIN
  IF p_buckets IS NULL OR jsonb_typeof(p_buckets) <> 'array' THEN
    RAISE EXCEPTION 'buckets must be a JSON array';
  END IF;
  IF jsonb_array_length(p_buckets) > 400 THEN
    RAISE EXCEPTION 'too many buckets in one batch (max 400)';
  END IF;

  -- Claim the batch id; a replay finds the row and becomes a no-op.
  INSERT INTO app_usage_batches (batch_id, company_id)
  VALUES (p_batch_id, p_company_id)
  ON CONFLICT (batch_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  FOR b IN SELECT * FROM jsonb_array_elements(p_buckets) LOOP
    BEGIN
      v_day     := (b->>'day')::date;
      v_hour    := (b->>'hour')::smallint;
      v_app     := NULLIF(TRIM(LEFT(b->>'app_name', 120)), '');
      v_seconds := LEAST(GREATEST(COALESCE((b->>'seconds')::int, 0), 0), 3600);
      v_titles  := CASE WHEN jsonb_typeof(b->'titles') = 'array' THEN b->'titles' ELSE '[]'::jsonb END;
    EXCEPTION WHEN OTHERS THEN
      CONTINUE;  -- malformed bucket: skip it, keep the rest of the batch
    END;

    -- Sanity window: offline-queued batches may be days old, but anything
    -- outside [-7d, +1d] is garbage or clock skew — drop the bucket.
    IF v_app IS NULL OR v_seconds < 1 OR v_hour IS NULL OR v_hour < 0 OR v_hour > 23
       OR v_day IS NULL OR v_day < CURRENT_DATE - 7 OR v_day > CURRENT_DATE + 1 THEN
      CONTINUE;
    END IF;

    INSERT INTO app_usage_logs (company_id, user_id, day, hour, app_name, seconds, titles)
    VALUES (p_company_id, p_user_id, v_day, v_hour, v_app, v_seconds,
            merge_app_titles(v_titles, '[]'::jsonb))
    ON CONFLICT (company_id, user_id, day, hour, app_name) DO UPDATE SET
      seconds    = LEAST(app_usage_logs.seconds + EXCLUDED.seconds, 3600),
      titles     = merge_app_titles(app_usage_logs.titles, EXCLUDED.titles),
      updated_at = now();
  END LOOP;

  -- Opportunistic retention (no pg_cron in this project): both deletes are
  -- index range scans that return zero rows on almost every call.
  DELETE FROM app_usage_batches WHERE received_at < now() - interval '7 days';
  DELETE FROM app_usage_logs
    WHERE company_id = p_company_id AND day < CURRENT_DATE - 90;

  RETURN TRUE;
END;
$$;
