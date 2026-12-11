-- ============================================================
-- Migration: SHA-256 of published agent releases
-- ============================================================
-- TimeTrackAgent.exe isn't code-signed (no stable Publisher identity for
-- WDAC/AppLocker Publisher rules — see agent/APPLICATION_CONTROL_UPDATE_
-- FAILURES.md for the full incident writeup). Until that's addressed,
-- customers whose IT locks down execution via Application Control can
-- only allow-list a release by file hash, and that hash changes on every
-- publish. Recording it here lets:
--   1. The superadmin panel display it on publish/rollback, so it can be
--      handed to a customer's IT team BEFORE rollout (proactive
--      allow-listing instead of finding out via a failed update).
--   2. A future rollback UI show which historical hash is "live" again.
-- Purely additive — optional on both the write path (admin may leave it
-- blank if not computed) and the read path (NULL renders as "not
-- recorded" in the UI, same pattern as download_size_bytes).
-- ============================================================

ALTER TABLE public.agent_release
  ADD COLUMN IF NOT EXISTS download_sha256 TEXT;

ALTER TABLE public.agent_release_history
  ADD COLUMN IF NOT EXISTS download_sha256 TEXT;
