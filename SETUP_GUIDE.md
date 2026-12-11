# TimeTrack - Complete Setup Guide

## Overview

TimeTrack has two components:

| Component | Where | Purpose |
|-----------|-------|---------|
| **Admin Panel** | Your laptop (or Vercel) | Web dashboard to monitor employees |
| **Desktop Agent** | Each employee's PC | Silent tracker that auto-punches in/out |

---

## PART 1: ADMIN PANEL SETUP (Your Laptop)

### Prerequisites
- Node.js 18+ installed ([https://nodejs.org](https://nodejs.org))
- A Supabase account ([https://supabase.com](https://supabase.com))

### Step 1: Create Supabase Project

1. Go to [https://supabase.com/dashboard](https://supabase.com/dashboard)
2. Click **New Project**
3. Give it a name (e.g., `timetrack`)
4. Choose a strong database password (save it!)
5. Select your region → **Create project**
6. Wait for it to finish provisioning

### Step 2: Run Database Schema

1. In your Supabase dashboard, go to **SQL Editor** (left sidebar)
2. Click **New Query**
3. Open the file `workday-insight-main/supabase/full_schema.sql`
4. Copy the ENTIRE content and paste it into the SQL editor
5. Click **Run** — all tables, policies, and triggers will be created
6. You should see "Success. No rows returned" for each statement

### Step 3: Note Your Supabase Credentials

Go to **Settings → API** in your Supabase dashboard and copy:

```
Project URL:  https://xxxxxxxx.supabase.co
Anon Key:     eyJhbGciOiJIUzI1NiIs...
```

You will need these for both the admin panel and agent setup.

### Step 4: Create Your Admin Account

1. Go to **SQL Editor** and run:

```sql
-- First, create the user via the Auth API (or sign up through the app)
-- After signup, promote yourself to admin:
UPDATE public.user_roles
SET role = 'admin'
WHERE user_id = (
  SELECT id FROM auth.users WHERE email = 'your-email@company.com'
);
```

Alternatively, sign up through the admin panel first (Step 6), then run just the UPDATE query above.

### Step 5: Configure the Admin Panel

1. Open a terminal and navigate to the admin panel folder:
```bash
cd workday-insight-main
```

2. Create/update the `.env` file:
```
VITE_SUPABASE_URL=https://xxxxxxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGciOiJIUzI1NiIs...
```

3. Install dependencies and run:
```bash
npm install
npm run dev
```

4. Open `http://localhost:8080` in your browser
5. Log in with your admin email and password

### Step 6: Deploy Admin Panel (Optional — For Remote Access)

To access the admin panel from anywhere (not just your laptop):

**Option A: Vercel (Recommended, Free)**
```bash
npm install -g vercel
cd workday-insight-main
vercel
```
Follow the prompts. Set environment variables in Vercel dashboard:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

**Option B: Run locally**
Just keep `npm run dev` running on your laptop. Access at `http://localhost:8080`.

### Step 7: Configure Agent Settings

In the admin panel, go to **Settings** and configure:

| Setting | Recommended Value | Description |
|---------|-------------------|-------------|
| Idle Threshold | 10 minutes | Time before agent marks employee as idle |
| Expected Hours/Day | 8 hours | Standard work hours |
| Screenshot Interval | 5 minutes | How often to capture screenshots |

### Step 8: Add Departments

Go to **Departments** → **Add Department** and create your departments:
- Engineering
- Design
- Marketing
- etc.

---

## PART 2: ADDING EMPLOYEES (Admin Panel)

For each employee you want to track:

### Step 1: Create Employee Account

In the admin panel, go to **Employees** → **Add Employee**:
- Full Name
- Email
- Department
- Role (employee/manager)

This creates a Supabase auth user. Note the **User ID** (UUID) shown after creation.

If creating manually via SQL:
```sql
-- The handle_new_user trigger auto-creates profile + employee role on signup
-- Just create the auth user and everything else happens automatically
```

### Step 2: Get the Agent API Key

Go to **Settings** in the admin panel. Copy the **Agent API Key** value.
This is the same key for all agents — it authenticates the agent service.

### Step 3: Note Down for Each Employee

Before going to their PC, you need:
```
Employee User ID:  xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx  (unique per employee)
Agent API Key:     xxxxxxxxxxxxxxxx  (same for all agents)
```

---

## PART 3: EMPLOYEE PC SETUP (Desktop Agent)

### Prerequisites
- Windows 10 or 11
- Employee's Windows account must be **Standard User** (NOT Administrator)
- Admin credentials for the PC (IT person logs in as admin to install)

### IMPORTANT: Employee Must Be Standard User

The agent's tamper protection only works if the employee is NOT an admin on their PC.

To check/change:
1. On the employee PC, go to **Control Panel → User Accounts**
2. Click **Change account type**
3. Ensure the employee's account says **Standard** (not Administrator)
4. If it says Administrator, change it to Standard

### Step 1: Copy Setup Files

Copy the `TimeTrackSetup` folder to the employee's PC. It contains:
```
TimeTrackSetup/
├── TimeTrackAgent.exe    (19 MB — the agent, no Python needed)
├── setup.bat             (one-click installer)
└── uninstall.bat         (for removal if needed)
```

You can copy via:
- USB drive
- Network share
- Email (zip it first)
- Any file transfer method

### Step 2: Run the Installer

1. Log into the employee's PC with an **Administrator** Windows account
2. Right-click `setup.bat` → **Run as administrator**
3. When prompted, enter:
   - **Employee User ID**: paste the UUID from Part 2
   - **Agent API Key**: paste the API key from Part 2
4. Wait for "Installation Complete!" message

### What the Installer Does:

```
✓ Copies TimeTrackAgent.exe to C:\Program Files\TimeTrack\
✓ Writes encrypted credentials
✓ Sets folder permissions (employee cannot delete/modify)
✓ Adds to Windows startup registry (HKLM — employee cannot remove)
✓ Creates scheduled task (backup auto-start)
✓ Starts the agent immediately
```

### Step 3: Verify Installation

1. Check the system tray — you should see a green icon
2. In the admin panel, go to **Agent Management** — the employee should show as **Online**
3. Log out of the admin Windows account
4. Log into the employee's Windows account
5. The agent should still be running (check system tray)

### Step 4: Test the Agent

1. Leave the employee PC idle for 10 minutes (or the configured threshold)
2. The screen should lock with a "Welcome Back" dialog
3. The employee must select a break reason to unlock
4. Check the admin panel — you should see:
   - Punch-in time in **My Timesheet**
   - Idle event in **Activity Logs**
   - Agent status in **Live Monitor**

---

## PART 4: HOW IT WORKS (Day-to-Day)

### Employee's Experience

```
8:30 AM  → Employee turns on PC
           Agent auto-starts → Punches IN automatically
           Green tray icon appears

10:00 AM → Employee goes for tea (no keyboard/mouse for 10 min)
           Agent detects idle → Punches OUT
           Tray icon turns amber

10:15 AM → Employee returns, moves mouse
           FULLSCREEN "Welcome Back" dialog appears
           Employee selects "Tea/Coffee Break" → clicks Continue
           Agent Punches back IN → screen unlocks

1:00 PM  → Lunch break (idle 10 min)
           Same flow — selects "Lunch Break"

6:00 PM  → Employee shuts down PC
           Agent detects shutdown → Punches OUT automatically
           Total hours calculated and logged
```

### Admin's Experience

```
Open admin panel → See real-time dashboard:
- Who's online/offline/idle
- Live activity monitoring
- Timesheet entries with punch in/out times
- Break logs with reasons and durations
- Agent health status and heartbeats
```

---

## PART 5: AGENT PROTECTION LAYERS

The agent has 6 layers of tamper protection:

| Layer | What | Why Employee Can't Bypass |
|-------|------|---------------------------|
| **1. File Protection** | Installed in `C:\Program Files\` | Standard users can't write to this folder |
| **2. Registry Startup** | Added to `HKLM\...\Run` | Standard users can't edit HKLM registry |
| **3. Scheduled Task** | Runs on boot + logon | Standard users can't delete admin-created tasks |
| **4. Process Protection** | DACL denies PROCESS_TERMINATE | Task Manager shows "Access Denied" on End Task |
| **5. Watchdog** | Monitors + auto-restarts agent | If process somehow dies, watchdog brings it back |
| **6. Keyboard Hook** | Blocks Win, Alt+Tab, Ctrl+Esc during lock | Employee can't switch away from break dialog |

**Note:** If the employee IS a Windows Administrator, they CAN bypass these protections.
This is true for ALL monitoring software (Hubstaff, ActivTrak, Teramind, etc.).
Always ensure employees are Standard Users.

---

## PART 6: TROUBLESHOOTING

### Agent Not Showing Online

1. Check if agent is running: open Task Manager → look for `TimeTrackAgent.exe`
2. Check logs: `C:\Program Files\TimeTrack\logs\agent.log`
3. Verify credentials: `C:\Program Files\TimeTrack\agent_credentials.json`
4. Verify internet connection on employee PC
5. Verify Supabase project is running

### Break Dialog Not Appearing

1. Check if idle threshold is configured correctly in admin Settings
2. Check agent logs for idle detection events
3. Ensure the agent has been running for at least the idle threshold duration

### Employee Shows "Never Connected"

1. The agent was never installed on their PC, or
2. The setup.bat was run but the User ID was incorrect
3. Re-run setup.bat with the correct User ID

### Agent Was Killed by Employee

If the employee found a way to kill the agent:
1. Verify they are a Standard User (not Administrator)
2. Re-run setup.bat as admin to reinstall
3. Check Windows Event Viewer for how the process was terminated

### Uninstalling the Agent

On the employee's PC (requires Administrator):
1. Right-click `uninstall.bat` → **Run as administrator**
2. Or manually:
```cmd
taskkill /F /IM TimeTrackAgent.exe
reg delete "HKLM\Software\Microsoft\Windows\CurrentVersion\Run" /v TimeTrackAgent /f
schtasks /Delete /TN "TimeTrackAgent" /F
schtasks /Delete /TN "TimeTrackAgentBoot" /F
rmdir /s /q "C:\Program Files\TimeTrack"
```

---

## Quick Reference

### File Locations

| File | Path |
|------|------|
| Admin Panel | `workday-insight-main/` |
| Agent Source | `agent/` |
| Built Agent | `agent/dist/TimeTrackSetup/` |
| Agent Install Dir | `C:\Program Files\TimeTrack\` (on employee PC) |
| Agent Logs | `C:\Program Files\TimeTrack\logs\agent.log` |
| Agent Credentials | `C:\Program Files\TimeTrack\agent_credentials.json` |
| DB Schema | `workday-insight-main/supabase/full_schema.sql` |

### Key Commands

```bash
# Build agent exe (from agent/ directory)
python build.py

# Run admin panel locally
cd workday-insight-main && npm run dev

# Install agent on employee PC (as admin)
setup.bat

# Uninstall agent from employee PC (as admin)
uninstall.bat

# Check agent status (on employee PC)
tasklist | findstr TimeTrack

# View agent logs (on employee PC)
type "C:\Program Files\TimeTrack\logs\agent.log"
```

### Support

For issues or questions, check the agent logs first:
`C:\Program Files\TimeTrack\logs\agent.log`

The log file contains timestamped entries for every action:
punch-in, punch-out, idle events, break reasons, heartbeats, and errors.
