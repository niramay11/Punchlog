-- Mouse-jiggler / activity-simulator detection.
--
-- The desktop agent (see agent/core/activity_monitor.py) distinguishes
-- genuine hardware input from injected (synthetic) input produced by
-- activity-simulator scripts — pyautogui loops, PowerShell SendKeys('{F15}'),
-- AutoHotkey, Caffeine, Move Mouse, etc. When a session is being held
-- "active" purely by injected input, the agent flags the active attendance
-- record via agent-api action='flag_injected_input'. The Activity Logs page
-- shows this as a badge on the employee's day row.
--
-- Row-level RLS on attendance_records already scopes reads by company; new
-- columns need no separate policy.
ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS injected_input_suspected boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS injected_input_seconds integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN attendance_records.injected_input_suspected IS
  'True if the agent detected the session was kept active by injected/synthetic input (mouse jiggler / activity script) rather than genuine hardware input.';
COMMENT ON COLUMN attendance_records.injected_input_seconds IS
  'Largest genuine-input idle span (seconds) observed while injected input kept the session active. Indicative of how long the simulated activity ran.';
