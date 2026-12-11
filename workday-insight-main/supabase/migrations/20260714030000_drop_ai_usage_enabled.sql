-- Tracking is now derived from seat allocations, not a separate toggle.
--
-- Product decision (2026-07-14): an employee is AI-usage-tracked iff they
-- hold at least one row in ai_seat_allocations — allocating a seat IS the
-- tracking opt-in, removing their last seat stops tracking. The standalone
-- per-employee toggle added in 20260714000000 duplicated that administration
-- and never shipped to the agent, so drop it before anything depends on it.
-- Agent-side checks should test EXISTS(ai_seat_allocations) for the user.

ALTER TABLE public.profiles DROP COLUMN IF EXISTS ai_usage_enabled;
