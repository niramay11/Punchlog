-- Phase 1, step 6 of the scaling plan (see SCALING_PLAN.md).
-- Remove activity_logs from the supabase_realtime publication.
--
-- Why: every INSERT into activity_logs currently writes to WAL twice — once
-- for storage and once for logical decoding to the realtime server. At our
-- target scale this is the biggest single source of write amplification.
-- We've already confirmed 30s–2min staleness is fine for the activity feed,
-- so the frontend can rely on its existing 30s poll instead of live events.
--
-- Frontend impact: the .channel("monitoring-activity") and
-- .channel("activity_logs_realtime") subscriptions in useMonitoring.ts and
-- ActivityFeed.tsx will silently stop receiving postgres_changes events.
-- They do not error. The 30s refetchInterval poll continues to populate
-- the feed; latency for new events grows from ~instant to up to 30s.
--
-- Rollback (instant, fully reversible):
--   ALTER PUBLICATION supabase_realtime ADD TABLE public.activity_logs;

ALTER PUBLICATION supabase_realtime DROP TABLE public.activity_logs;
