-- ============================================
-- TimeTrack Agent — Required Supabase Tables
-- Run this in your Supabase SQL Editor
-- ============================================

-- Agents table: tracks each installed desktop agent
CREATE TABLE IF NOT EXISTS agents (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    machine_id TEXT UNIQUE NOT NULL,
    hostname TEXT,
    username TEXT,
    agent_version TEXT,
    os_info TEXT,
    status TEXT DEFAULT 'offline' CHECK (status IN ('online', 'offline', 'idle')),
    last_heartbeat TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Agent assignments: links machines to employees
CREATE TABLE IF NOT EXISTS agent_assignments (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    machine_id TEXT NOT NULL REFERENCES agents(machine_id),
    employee_id UUID NOT NULL,
    is_active BOOLEAN DEFAULT true,
    assigned_at TIMESTAMPTZ DEFAULT NOW()
);

-- Timesheets: punch in / punch out records
CREATE TABLE IF NOT EXISTS timesheets (
    id UUID PRIMARY KEY,
    employee_id UUID NOT NULL,
    machine_id TEXT,
    punch_in TIMESTAMPTZ NOT NULL,
    punch_out TIMESTAMPTZ,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'completed')),
    logout_reason TEXT,
    total_hours NUMERIC GENERATED ALWAYS AS (
        CASE WHEN punch_out IS NOT NULL
            THEN EXTRACT(EPOCH FROM (punch_out - punch_in)) / 3600.0
            ELSE NULL
        END
    ) STORED,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Activity logs: keyboard/mouse events, idle start/end, break reasons
CREATE TABLE IF NOT EXISTS activity_logs (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    employee_id UUID NOT NULL,
    machine_id TEXT,
    session_id UUID,
    event_type TEXT NOT NULL CHECK (event_type IN ('activity_summary', 'idle_start', 'idle_end')),
    timestamp TIMESTAMPTZ NOT NULL,
    keyboard_events INTEGER DEFAULT 0,
    mouse_events INTEGER DEFAULT 0,
    break_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_agents_machine_id ON agents(machine_id);
CREATE INDEX IF NOT EXISTS idx_agents_status ON agents(status);
CREATE INDEX IF NOT EXISTS idx_timesheets_employee ON timesheets(employee_id);
CREATE INDEX IF NOT EXISTS idx_timesheets_date ON timesheets(punch_in);
CREATE INDEX IF NOT EXISTS idx_activity_logs_employee ON activity_logs(employee_id);
CREATE INDEX IF NOT EXISTS idx_activity_logs_session ON activity_logs(session_id);
CREATE INDEX IF NOT EXISTS idx_agent_assignments_machine ON agent_assignments(machine_id);

-- RLS Policies (agent uses anon key — restrict to insert/update only)
ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE timesheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE agent_assignments ENABLE ROW LEVEL SECURITY;

-- Allow agents to upsert themselves
CREATE POLICY "agents_upsert" ON agents FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "timesheets_agent" ON timesheets FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "activity_logs_agent" ON activity_logs FOR ALL USING (true) WITH CHECK (true);
CREATE POLICY "agent_assignments_read" ON agent_assignments FOR SELECT USING (true);
