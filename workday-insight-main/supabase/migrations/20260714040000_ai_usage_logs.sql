-- AI usage collection (agent side): per-(day, hour, tool) second counters.
--
-- Produced by the *separate* TimeTrackAiUsage agent process (not the main
-- agent, not the app-usage tracker) via the agent-api `log_ai_usage` action.
-- The agent aggregates client-side into per-(tool, hour) buckets and uploads
-- one batch every ~5 min, so this table stores ADDITIVE AGGREGATES, never
-- raw events. Mirrors app_usage_logs' shape and batch-replay dedupe.
--
-- THREE SECOND-COUNTERS, DELIBERATELY NEVER BLENDED — this is the accuracy
-- contract for the whole feature. Reports must label them separately:
--   active_seconds     — the AI tool had foreground focus and the user was
--                        not idle. Unambiguous "person is using the tool".
--   background_seconds — the tool's process was burning CPU while NOT in the
--                        foreground (agentic CLI work: Claude Code running a
--                        task while the user reads a browser), or its local
--                        trace file was just written. Real usage, but not
--                        "at the screen" usage.
--   present_seconds    — the process was alive but idle (a Copilot language
--                        server sits resident all day whether or not a single
--                        suggestion is accepted; an editor is open). This is
--                        "AI-enabled time", NOT usage. It exists precisely so
--                        that presence is never silently counted as usage.
--
-- Privacy: tool names and seconds only. No prompts, no chat content, no
-- URLs, no keystrokes, no command lines are ever stored — the agent matches
-- process command lines against a whitelist and discards them, and reads
-- trace-file modification times only, never trace-file contents. This keeps
-- the collection inside DPDP Act data-minimization and inside the PRD's
-- "no URL-level monitoring" line.
--
-- Who is tracked: an employee is tracked iff they hold at least one row in
-- ai_seat_allocations (allocating a seat IS the opt-in — see
-- 20260714030000_drop_ai_usage_enabled.sql), AND their company has the
-- 'ai_usage' feature flag on. Both are enforced in agent-api check_ai_usage
-- and re-checked on write.

CREATE TABLE public.ai_usage_logs (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id          UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id             UUID        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day                 DATE        NOT NULL,
  hour                SMALLINT    NOT NULL CHECK (hour BETWEEN 0 AND 23),
  -- Canonical tool display name, matching src/lib/aiTools.ts and the seat
  -- allocations' `tool` column so usage joins cleanly against paid seats.
  tool                TEXT        NOT NULL CHECK (char_length(tool) BETWEEN 1 AND 60),
  -- Caps are enforced in the upsert function (LEAST(..., 3600)) rather than
  -- as CHECKs: additive upserts can momentarily overshoot on clock
  -- adjustments, and a CHECK would abort the whole batch.
  active_seconds      INTEGER     NOT NULL DEFAULT 0 CHECK (active_seconds >= 0),
  background_seconds  INTEGER     NOT NULL DEFAULT 0 CHECK (background_seconds >= 0),
  present_seconds     INTEGER     NOT NULL DEFAULT 0 CHECK (present_seconds >= 0),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, user_id, day, hour, tool)
);

-- Report hot path: company-wide roll-ups over a date range. Per-user queries
-- are covered by the UNIQUE index prefix (company_id, user_id, day).
CREATE INDEX idx_ai_usage_logs_company_day
  ON public.ai_usage_logs (company_id, day);

-- Replay dedupe for the tracker's offline queue — same mechanism as
-- app_usage_batches: a batch that was accepted but whose HTTP response was
-- lost gets retried, and this makes the retry a no-op instead of
-- double-counting seconds.
CREATE TABLE public.ai_usage_batches (
  batch_id    UUID        PRIMARY KEY,
  company_id  UUID        NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ai_usage_batches_received_at
  ON public.ai_usage_batches (received_at);

ALTER TABLE public.ai_usage_logs    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_batches ENABLE ROW LEVEL SECURITY;

-- Reads: admin only, scoped to their own company (same boundary as the other
-- monitoring tables). Employees have no panel login and the agent writes only
-- through agent-api (service role), so no employee/insert policies are
-- needed. ai_usage_batches gets no policies at all: service-role only.
-- No HR policy yet — add one alongside the reports if HR gets the AI view.
CREATE POLICY "Admins see company AI usage"
  ON public.ai_usage_logs FOR SELECT TO authenticated
  USING (
    (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'superadmin'))
    AND company_id = public.get_user_company(auth.uid())
  );

-- One call per uploaded batch (agent-api log_ai_usage -> this RPC, service
-- role). Returns FALSE when the batch_id was already processed (offline-queue
-- replay) — the caller still reports success so the agent dequeues.
--
-- Buckets are additively upserted one at a time (plpgsql loop): batches are
-- capped at 400 buckets so the loop is cheap, and per-row upserts tolerate
-- intra-batch duplicates that a single INSERT..ON CONFLICT cannot
-- ("cannot affect row a second time").
CREATE OR REPLACE FUNCTION public.log_ai_usage_batch(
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
  v_tool TEXT;
  v_active INT;
  v_background INT;
  v_present INT;
BEGIN
  IF p_buckets IS NULL OR jsonb_typeof(p_buckets) <> 'array' THEN
    RAISE EXCEPTION 'buckets must be a JSON array';
  END IF;
  IF jsonb_array_length(p_buckets) > 400 THEN
    RAISE EXCEPTION 'too many buckets in one batch (max 400)';
  END IF;

  -- Claim the batch id; a replay finds the row and becomes a no-op.
  INSERT INTO ai_usage_batches (batch_id, company_id)
  VALUES (p_batch_id, p_company_id)
  ON CONFLICT (batch_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  FOR b IN SELECT * FROM jsonb_array_elements(p_buckets) LOOP
    BEGIN
      v_day        := (b->>'day')::date;
      v_hour       := (b->>'hour')::smallint;
      v_tool       := NULLIF(TRIM(LEFT(b->>'tool', 60)), '');
      v_active     := LEAST(GREATEST(COALESCE((b->>'active_seconds')::int, 0), 0), 3600);
      v_background := LEAST(GREATEST(COALESCE((b->>'background_seconds')::int, 0), 0), 3600);
      v_present    := LEAST(GREATEST(COALESCE((b->>'present_seconds')::int, 0), 0), 3600);
    EXCEPTION WHEN OTHERS THEN
      CONTINUE;  -- malformed bucket: skip it, keep the rest of the batch
    END;

    -- Sanity window: offline-queued batches may be days old, but anything
    -- outside [-7d, +1d] is garbage or clock skew — drop the bucket. A bucket
    -- with no seconds at all carries no information.
    IF v_tool IS NULL OR v_hour IS NULL OR v_hour < 0 OR v_hour > 23
       OR v_day IS NULL OR v_day < CURRENT_DATE - 7 OR v_day > CURRENT_DATE + 1
       OR (v_active + v_background + v_present) < 1 THEN
      CONTINUE;
    END IF;

    INSERT INTO ai_usage_logs (
      company_id, user_id, day, hour, tool,
      active_seconds, background_seconds, present_seconds
    )
    VALUES (
      p_company_id, p_user_id, v_day, v_hour, v_tool,
      v_active, v_background, v_present
    )
    ON CONFLICT (company_id, user_id, day, hour, tool) DO UPDATE SET
      active_seconds     = LEAST(ai_usage_logs.active_seconds     + EXCLUDED.active_seconds,     3600),
      background_seconds = LEAST(ai_usage_logs.background_seconds + EXCLUDED.background_seconds, 3600),
      present_seconds    = LEAST(ai_usage_logs.present_seconds    + EXCLUDED.present_seconds,    3600),
      updated_at         = now();
  END LOOP;

  -- Opportunistic retention (no pg_cron in this project): both deletes are
  -- index range scans that return zero rows on almost every call.
  DELETE FROM ai_usage_batches WHERE received_at < now() - interval '7 days';
  DELETE FROM ai_usage_logs
    WHERE company_id = p_company_id AND day < CURRENT_DATE - 90;

  RETURN TRUE;
END;
$$;
