-- Clean up orphaned agent heartbeats.
--
-- Deleting an employee removes their profile + user_roles, but historically the
-- agent_heartbeats row was left behind. Those orphans inflated the admin
-- Overview "outdated agents" count and the Agent Management version filter
-- (e.g. showing "4 on an older version" for a company with only 2 employees).
--
-- Remove any heartbeat whose user_id no longer has a profile. Going forward the
-- employee-delete flow also deletes the heartbeat, so new orphans shouldn't form.

DELETE FROM public.agent_heartbeats h
WHERE NOT EXISTS (
  SELECT 1 FROM public.profiles p WHERE p.user_id = h.user_id
);
