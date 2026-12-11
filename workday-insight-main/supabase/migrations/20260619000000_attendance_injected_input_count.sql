-- Mouse-jiggler / activity-simulator detection — episode count + recency.
--
-- Builds on 20260617000000_attendance_injected_input.sql. The desktop agent
-- calls agent-api action='flag_injected_input' once per evasion episode (each
-- one also shows the employee a "Warning X of 3" deterrent toast). We now also
-- track:
--   • how many times it fired on a session  → shown as a number in the
--     "Fake activity" badge on the Activity Logs row
--   • when it last fired                     → lets the badge fade once genuine
--     activity resumes (employee appears to have stopped the script)
--
-- Row-level RLS on attendance_records already scopes reads by company; new
-- columns need no separate policy.
ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS injected_input_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS injected_input_last_at timestamptz;

COMMENT ON COLUMN attendance_records.injected_input_count IS
  'Number of injected/synthetic-input episodes flagged on this session (each ≈ one mouse-jiggler warning shown to the employee).';
COMMENT ON COLUMN attendance_records.injected_input_last_at IS
  'Timestamp of the most recent injected-input detection on this session. Used to fade the Activity Logs badge once genuine activity resumes (employee appears to have stopped).';
