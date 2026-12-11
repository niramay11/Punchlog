-- ============================================================
-- Migration: Agent commands (remote log fetch infrastructure)
-- ============================================================
-- Server-queued, agent-pulled command primitive. The agent picks up
-- pending commands on its existing ~5-min get_config poll, executes
-- them locally (today: read its own log file, gzip, upload to R2),
-- and reports completion. Designed to be extensible — `command` is
-- free-form text so future ops (export crash dumps, force-refresh
-- config, ping with diagnostics) can ride the same pipe without a
-- schema change.
--
-- Security envelope:
--   * Only the admin-api / agent-api Edge Functions touch this table,
--     both with SUPABASE_SERVICE_ROLE_KEY. RLS is enabled with NO
--     authenticated policies, so the frontend cannot read or write
--     it directly even if an attacker bypasses the API layer.
--   * The agent never holds R2 credentials. When a pending command
--     of type 'upload_logs' is handed to the agent, the Edge Function
--     pre-signs a single-shot PUT URL (1h TTL) for the predetermined
--     `upload_key`. The agent has no ability to upload anywhere else.
--   * `command` is currently expected to be 'upload_logs'; the agent
--     ignores commands whose `command` it doesn't recognize, so
--     adding new types in the DB without an agent update is a no-op
--     until the agent ships support.
-- ============================================================


-- ── 1. agent_commands table ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.agent_commands (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id      UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  machine_id      TEXT,
  command         TEXT NOT NULL,
  params          JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'running', 'done', 'failed', 'expired')),
  -- R2 object key the agent will upload to. Set server-side at insert
  -- so the agent has no choice in where the upload lands.
  upload_key      TEXT,
  -- Populated on success: {size_bytes, raw_bytes, tail_mb, ...}
  result          JSONB,
  error           TEXT,
  requested_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  picked_up_at    TIMESTAMPTZ,
  completed_at    TIMESTAMPTZ,
  -- Auto-expire stale pending commands so an offline agent doesn't see
  -- stale work next time it boots a week later.
  expires_at      TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '24 hours')
);


-- ── 2. Indexes ───────────────────────────────────────────────────────────────
-- Hot path: agent polls get_config; server filters pending commands by
-- (user_id, status='pending'). Partial index keeps it tiny.
CREATE INDEX IF NOT EXISTS idx_agent_commands_pending_by_user
  ON public.agent_commands (user_id)
  WHERE status = 'pending';

-- Admin UI listing: most recent commands for an employee, newest first.
CREATE INDEX IF NOT EXISTS idx_agent_commands_user_created
  ON public.agent_commands (user_id, created_at DESC);

-- Company-scoped listing + cross-tenant safety (no row leakage in joins).
CREATE INDEX IF NOT EXISTS idx_agent_commands_company_created
  ON public.agent_commands (company_id, created_at DESC);

-- Expiry cron: find pending/running commands past their expires_at.
CREATE INDEX IF NOT EXISTS idx_agent_commands_expiry
  ON public.agent_commands (expires_at)
  WHERE status IN ('pending', 'running');


-- ── 3. RLS ───────────────────────────────────────────────────────────────────
-- All access flows through admin-api / agent-api Edge Functions which
-- use SUPABASE_SERVICE_ROLE_KEY and therefore bypass RLS. We enable RLS
-- with NO authenticated policies so direct frontend queries (which use
-- the user's JWT) cannot read or write this table. This is intentional
-- defense-in-depth — even if a bug in the admin-api auth check leaks,
-- the JWT path is dead.
ALTER TABLE public.agent_commands ENABLE ROW LEVEL SECURITY;


-- ── 4. expire_stale_agent_commands() ─────────────────────────────────────────
-- Cron-runnable function that marks pending/running commands past
-- their expires_at as 'expired'. Safe to call repeatedly — only flips
-- rows that haven't reached a terminal state. Returns the count of
-- rows affected so the cron job can log meaningful output.
CREATE OR REPLACE FUNCTION public.expire_stale_agent_commands()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _count INTEGER;
BEGIN
  WITH expired AS (
    UPDATE public.agent_commands
    SET status = 'expired',
        completed_at = now(),
        error = COALESCE(error, 'expired: agent did not pick up in time')
    WHERE status IN ('pending', 'running')
      AND expires_at < now()
    RETURNING 1
  )
  SELECT COUNT(*) INTO _count FROM expired;
  RETURN _count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.expire_stale_agent_commands() TO service_role;


-- ============================================================
-- Required out-of-band setup (NOT enforced by this migration):
--
-- R2 bucket lifecycle rule:
--   Rule name:        expire-agent-logs-7d
--   Prefix:           agent_logs/                     (matches {company_id}/agent_logs/*)
--   Days until        7
--     expiration:
--
-- Apply via Cloudflare R2 dashboard → Bucket → Settings → Object lifecycle
-- (or via the S3-compatible API: PutBucketLifecycleConfiguration).
--
-- Without this rule, uploaded logs accumulate indefinitely — no
-- functional breakage, but R2 storage cost grows over time.
-- ============================================================
