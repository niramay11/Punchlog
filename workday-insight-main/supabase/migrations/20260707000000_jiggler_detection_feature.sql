-- Jiggler (injected-input) detection becomes a per-company feature flag.
--
-- Until now every agent ran detection unconditionally (local default mode
-- "shadow"; the backend never sent injected_input_detection_mode). From this
-- migration on, agent-api get_config derives the mode from
-- companies.features: 'jiggler_detection' present -> "shadow" (an explicit
-- app_settings override can still raise to "enforce"), absent -> "off".
--
-- Backfill: existing companies get the flag so their behavior is unchanged —
-- superadmin can now switch it off per company. New companies are opt-in
-- (the column default stays ARRAY['screenshots']).

UPDATE public.companies
SET features = array_append(features, 'jiggler_detection')
WHERE NOT ('jiggler_detection' = ANY(features));
