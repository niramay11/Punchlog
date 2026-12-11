# PunchLog — Product Requirements Document

**Product name:** PunchLog (formerly WorkPulse / TimeTrack)
**Document version:** 1.0
**Last updated:** 2026-04-21
**Owner:** Niramay Parmar (Bacancy / MintexTech)
**Status:** Reflects product as built; screenshot capture is out of scope for this document (not yet built — tracked separately in `agent/AGENT_SCREENSHOT_CAPTURE.md`).

---

## 1. Executive summary

PunchLog is a multi-tenant SaaS for automated employee attendance and monitoring. It pairs a cloud-hosted admin panel with a tamper-resistant Windows desktop agent to give employers reliable, hands-off visibility into when their staff are actually working. The agent automates punch-in/out based on PC boot/shutdown, detects idle time, prompts for break reasons, and streams activity to a central dashboard. Admins manage employees, shifts, departments, and analytics from a single web panel.

Target market is small-to-mid sized Indian companies needing an installable, enforceable attendance solution that employees cannot trivially bypass. Pricing is per-employee-per-month with monthly, quarterly, and yearly plans.

---

## 2. Problem statement

Manual attendance (punch machines, sign-in sheets, self-reported timesheets) is unreliable, disputable, and doesn't reflect real working time. Cloud tools like Hubstaff are built for remote/gig workforces, priced in USD, and require trust-based self-installation. Indian employers running office or hybrid teams need something that:

- Installs centrally on company-managed PCs and resists tampering
- Captures actual work time, not claimed time
- Works when employees are not administrators on their own machines
- Handles real-world conditions: network outages, PC crashes, shift overlaps, night shifts
- Is priced in INR-friendly per-employee rates
- Scales to multiple customer companies (SaaS)

PunchLog solves exactly this.

---

## 3. Target users and personas

### 3.1 Buyer — HR / Operations lead
Wants a defensible, audit-able record of hours. Buys the product, sets up the company account, configures shifts and break rules, reviews reports.

### 3.2 Primary admin user — Company admin
Day-to-day user of the admin panel. Adds and offboards employees, investigates anomalies in real-time monitoring, pulls reports for payroll and reviews.

### 3.3 Secondary admin user — Department manager
Scoped to a single department; sees only their team's data. Uses the Live Monitoring view and Activity Logs.

### 3.4 End user — Monitored employee
Has the agent installed on their work PC. Does not log in to the admin panel. Interacts only with the tray icon and break-reason dialog.

### 3.5 Internal user — Superadmin (PunchLog staff)
Cross-tenant access for support, billing, and operations. Bypasses per-company RLS for investigations.

---

## 4. Goals and non-goals

### 4.1 Goals
- Automate attendance capture end-to-end with minimal employee friction
- Make bypass non-trivial for standard Windows users
- Provide real-time visibility into active/idle/offline employees
- Deliver payroll-grade reports (hours, effective hours, break minutes, punctuality)
- Support multi-company SaaS with strict tenant isolation
- Survive intermittent network and PC crashes without data loss
- Operate cleanly at a target of 10,000 concurrent agents

### 4.2 Non-goals (v1)
- Per-keystroke or URL-level monitoring
- macOS / Linux agents
- Mobile apps for employees
- Self-service employee portal (employees do not log in)
- Payroll calculation and payout (we provide data; payroll systems consume it)
- International payment rails (INR-only billing for now)

---

## 5. Scope — built today

All features in this section are implemented and working. Screenshot capture is deliberately excluded here (not built; separate design doc).

---

## 6. Admin panel — features

Hosted React SPA (Lovable-deployed, Supabase-backed). All access is tenant-scoped via RLS.

### 6.1 Authentication and onboarding
- Email + password authentication via Supabase Auth
- **Admin signup flow:** creates a new company record + user + profile + `admin` role in one step
- **Employee invite flow:** admin invites an employee by email; backend creates the auth user, temp password, profile, and assigns company/department/role
- Password reset via email link
- Login gate enforces `role ∈ {admin, manager, superadmin}` — employees cannot log in

### 6.2 Dashboard
- Real-time counts: online / idle / offline employees
- Recent activity feed (punch-ins, breaks, idle events)
- Quick links to employees and live monitoring

### 6.3 Employees
- CRUD for employees within the company
- Assign department, shift, role, status
- Trigger email invite (backend generates credentials)
- Deactivate without deleting

### 6.4 Departments
- Create, rename, delete departments
- Used for scoping manager views and filtering reports

### 6.5 Shifts
- Per-company shift templates (name, start time, end time)
- Assign shifts to employees
- Night-shift aware (correctly handles shifts that cross midnight)

### 6.6 Agent management
- See every agent's last heartbeat, hostname, version
- Troubleshooting view for disconnected agents
- Downloadable agent installer bundle (per-company, pre-configured)

### 6.7 Activity logs
- Timestamped stream of every logged event: punch_in, punch_out, idle_start, idle_end, log_break, heartbeat
- Filter by employee, date range, event type

### 6.8 Timesheet
- Per-employee weekly grid
- Shows punch-in/out, total hours, effective hours, total break minutes
- Day-detail drilldown

### 6.9 Live monitoring
- Currently-active employees, grouped by department
- Live activity timeline updating via Supabase Realtime (`activity_logs` publication)
- Status badges: active / idle / offline

### 6.10 Reports
- Attendance trends (daily/weekly/monthly)
- Hours distribution (across team)
- Productivity heatmap (time-of-day × day-of-week)
- Punctuality (on-time vs late punch-ins vs shift start)
- Top performers (by effective hours)
- Activity heatmap per employee
- Export (CSV download)

### 6.11 Employee profile
- Per-employee detail view: shift, department, status, contact
- History tabs: attendance, breaks, idle events

### 6.12 Notifications
- In-panel notification bell
- Alerts: missed punch, agent offline, long idle (driven by scheduled `check-alerts` job)

### 6.13 Settings
Company-admin-configurable:
- Idle threshold (minutes before showing break dialog) — default 10
- Expected hours per day — default 8
- Daily break allowance (minutes)
- Shift start / end times (company default)
- Missed-punch alert time
- Agent API key (regeneratable — invalidates all agents; used for onboarding new ones)
- Webhook secret (regeneratable)

---

## 7. Desktop agent — features

Python Windows app, shipped as a single PyInstaller-built `.exe`. Installed per-machine to `C:\Program Files\TimeTrack\`.

### 7.1 Auto punch-in / punch-out
- **Punch-in:** triggered automatically on user logon / boot
- **Punch-out:** triggered on shutdown, logoff, or user-switch via `WM_QUERYENDSESSION` hook
- Single-active-session guarantee: if an active record exists, resume instead of creating a duplicate
- **Stale-session cleanup:** if the PC crashed without a punch-out, a scheduled backend job uses the last heartbeat as the punch-out time (does not credit the employee for time the PC was off)

### 7.2 Idle detection and break reasons
- Monitors keyboard + mouse activity via Win32 `GetLastInputInfo` and `pynput`
- After N minutes of inactivity (default 10, configurable), a fullscreen break dialog appears
- Dialog lists break reason options pulled from the tenant's `break_types` table (Tea/Coffee, Lunch, Washroom, Meeting, Phone Call, Personal, Other)
- Dialog is modal and can't be bypassed with Alt+Tab, Win, or Ctrl+Esc while locked
- No timeout on the dialog — waits indefinitely for a selection
- On selection: `idle_end` + `log_break` actions sent; session stays active (no punch-out on idle)
- Idle time is counted toward break minutes, not working time

### 7.3 Heartbeat
- Every 30 seconds, agent pings the backend
- Heartbeat upsert records `last_seen_at`, agent version, hostname
- Admin panel derives online/offline status from heartbeat age

### 7.4 Activity sampling
- Keyboard/mouse event counts sampled every second, summarized and flushed every 60 seconds
- Stored in `activity_logs` for reporting

### 7.5 Tamper protection (6 layers)
1. Installed to `C:\Program Files\TimeTrack\` — standard users cannot modify files
2. Registry startup entry under `HKLM\Software\Microsoft\Windows\CurrentVersion\Run` — standard users cannot edit
3. Scheduled Task `TimeTrackAgent` (on-logon) — admin-created, standard users cannot delete
4. Process DACL strips `PROCESS_TERMINATE` for non-admin users — Task Manager shows "Access Denied"
5. Watchdog: separate process checks main agent every 5 seconds and auto-restarts if killed. Scheduled Task `TimeTrackAgentWatchdog` runs every minute as a safety net.
6. Single-instance mutex (`Local\TimeTrackAgentMutex`) prevents duplicate processes

**Hard requirement:** employees must run as Standard Users (not Administrators) for protections to hold. All monitoring tools have this constraint.

### 7.6 Offline resilience
- Retry queue persists failed API calls to `pending_queue.json` on disk
- Retryable actions: `idle_start`, `idle_end`, `log_break`, `log_activity`
- Ephemeral actions (heartbeat, status check) are not queued — they re-send naturally
- Background thread retries every 60 seconds when network returns
- Queued items carry an original `event_time` so backend stores correct timestamps, not replay time
- Drops an item after 100 failed attempts (~100 min) to prevent unbounded growth

### 7.7 Tray icon
- Green (active) / amber (idle) / red (disconnected)
- Menu: view logs, exit (admin-only in production)

### 7.8 Installer and onboarding
- `setup.bat` runs as Administrator
- Prompts for User ID (UUID) and Agent API Key (from company settings)
- Writes `agent_credentials.json`, sets NTFS permissions, registers startup entries, launches agent
- `download-agent-config` edge function bundles pre-configured installer + credentials per employee

---

## 8. Backend — Supabase

### 8.1 Edge functions (Deno / TypeScript)
| Function | Purpose |
|---|---|
| `agent-api` | Single entry point for all agent actions. Validates API key, routes by `action`, upserts heartbeat, writes attendance/idle/break records |
| `check-alerts` | Scheduled job: auto punch-out at shift end, missed-punch alerts, long-idle alerts |
| `invite-employee` | Admin-only: creates auth user + profile + role + company mapping; returns temp password |
| `download-agent-config` | Admin-only: returns a zipped installer bundle preconfigured for the tenant |
| `webhook-receiver` | Stub for future external integrations |

### 8.2 Database tables
Core
- `companies` — tenant root
- `profiles` — user detail (name, email, department, company, shift, status)
- `user_roles` — role assignments (`admin`, `manager`, `employee`, `superadmin`)
- `departments` — per-company org units
- `shifts` — per-company shift templates

Attendance and events
- `attendance_records` — punch-in/out sessions (active | completed)
- `idle_events` — idle periods, reason, duration
- `break_logs` — break reason + duration, linked to attendance session
- `break_types` — per-company break reason templates
- `activity_logs` — event stream (realtime-published for admin panel)

Operations
- `agent_heartbeats` — latest agent state per user
- `notifications` — in-panel admin alerts
- `app_settings` — tenant-aware config (key/value with `company_id`)
- `company_subscriptions` — billing / plan state per company (see §10)

Planned but not yet populated
- `screenshots` — schema exists; capture pipeline not built

### 8.3 Multi-tenancy and RLS
- Every domain table carries `company_id`
- RLS enforces that admins see only their company's rows, managers see only their department, employees (if ever exposed) see only their own rows
- Superadmin role bypasses isolation for support / billing workflows
- Helper functions `get_user_company()` and `get_user_department()` back most RLS policies

### 8.4 Realtime
- `activity_logs` is added to the `supabase_realtime` publication so the Live Monitoring view updates instantly on new events

---

## 9. Tech stack

| Layer | Technology |
|---|---|
| Web admin panel | React + Vite + TypeScript, shadcn/ui, TanStack Query |
| Hosting (panel) | Lovable (current) |
| Backend | Supabase (Postgres + Auth + Edge Functions + Storage + Realtime) |
| Edge function runtime | Deno + TypeScript |
| Desktop agent | Python 3, PyInstaller-packaged standalone `.exe` |
| Agent UI | tkinter (break dialog), pystray (tray icon) |
| Agent OS | Windows 10/11 |
| Database | Postgres (via Supabase) |

---

## 10. Pricing and billing

### 10.1 Plans

| Plan | Price per employee | Billing frequency | Effective monthly rate | vs. monthly |
|---|---|---|---|---|
| Monthly | **$2.50 / employee / month** | Monthly | $2.50 | — |
| Quarterly | **$2.00 / employee / month** | Every 3 months | $2.00 | 20% off |
| Yearly | **$1.75 / employee / month** | Annually | $1.75 | 30% off |

- All plans are billed on a per-active-employee basis. "Active" = not in deactivated state at the end of the billing period.
- New employees added mid-period are prorated to the nearest day on the monthly plan; on quarterly/yearly plans they're added at the effective monthly rate for the remainder of the term.
- Employees deactivated mid-period do not refund (standard SaaS convention); they free up the slot for the next period.

### 10.2 Worked examples

| Company size | Monthly total | Quarterly total (per 3 mo) | Yearly total (per 12 mo) |
|---|---|---|---|
| 10 employees | $25 | $60 | $210 |
| 50 employees | $125 | $300 | $1,050 |
| 200 employees | $500 | $1,200 | $4,200 |
| 1,000 employees | $2,500 | $6,000 | $21,000 |
| 10,000 employees | $25,000 | $60,000 | $210,000 |

### 10.3 Plan management
- Plan and billing state live on the `company_subscriptions` table: plan, status (`trial` | `active` | `suspended` | `cancelled`), period start/end.
- Status transitions:
  - `trial` (on signup) → `active` (on first successful charge) or `cancelled` (trial expired without payment)
  - `active` → `suspended` (failed charge) → `active` (dunning recovered) or `cancelled` (dunning exhausted)
  - `active` → `cancelled` (admin self-cancel)
- Suspended accounts: admins can log in and read-only view data; agents keep uploading (no data loss during dunning); writes via admin panel are blocked.
- Cancelled accounts: 30-day grace for data export, then deletion per DPDP Act 2023 purpose-limitation.

### 10.4 What's not built yet (billing)
- Payment rail integration (Razorpay / Stripe)
- Invoicing and receipts
- Self-service plan upgrade / downgrade UI
- Dunning flow for failed charges

These are scoped under §14 (Roadmap).

---

## 11. Multi-tenancy and security

### 11.1 Tenant isolation
- `company_id` on every domain table; RLS enforces boundaries at the database layer
- Edge functions resolve tenant via `profiles.company_id` for the acting user
- Superadmin role is the only way to cross boundaries; must be granted manually

### 11.2 Authentication
- Admin panel: Supabase Auth with email+password; JWT session
- Desktop agent: shared `agent_api_key` per tenant (stored in `app_settings`), sent as `Authorization: Bearer ...` on every call
- Agent key rotation invalidates all agents for that tenant — used during offboarding / breach

### 11.3 Known security limitations (to be addressed)
- The agent currently uses a **shared per-tenant API key** rather than per-agent JWTs. A compromised endpoint leaks the key for the whole tenant. Per-agent JWT issuance is on the roadmap before scaling past a few tenants.
- The Supabase anon key is embedded in the agent binary (standard for client-side Supabase usage). Access is still gated by RLS and the agent API key.

### 11.4 Data residency and compliance
- Currently India-only customers; backend region: Supabase default (not yet pinned to Mumbai)
- Designed for DPDP Act 2023 (India) alignment: purpose-limited data collection, tenant-scoped deletion, audit trails on activity_logs
- GDPR-specific machinery (EU region, explicit consent records, per-subject deletion API) is out of scope for v1 but the data model supports it additively

---

## 12. Operational model

### 12.1 Agent deployment
- Admin downloads a prebuilt installer bundle from the panel (`download-agent-config` edge function)
- Bundle includes the agent `.exe`, break dialog `.exe`, `setup.bat`, and preconfigured `agent_credentials.json`
- IT admin runs `setup.bat` as Administrator on each employee PC
- At 10k scale, MSI packaging + Group Policy / Intune rollout is planned (see Roadmap)

### 12.2 Agent updates
- Today: manual redeploy via `setup.bat` rerun
- Roadmap: auto-update mechanism baked into the watchdog

### 12.3 Support access
- Superadmin accounts for PunchLog staff; every superadmin action should land in an audit log (currently partial)

### 12.4 Backups and DR
- Supabase Pro includes daily Postgres backups, point-in-time recovery
- No custom backup logic implemented; relying on Supabase's SLA at this stage

---

## 13. Success metrics

### 13.1 Business
- Paying tenants (count)
- Total monitored employees (count)
- ARR / MRR
- Plan mix (monthly vs. quarterly vs. yearly — yearly % is a health indicator)
- Gross churn % monthly
- Net revenue retention %

### 13.2 Product
- % of installed agents reporting a heartbeat in the last 5 minutes during work hours (target ≥ 98%)
- Offline retry queue success rate (dropped-item rate as % of total events, target < 0.5%)
- Median time from punch-in event to visible row in admin panel (target < 2 s)
- Admin-panel weekly active usage per tenant (sessions, feature breadth)
- Tickets tagged `agent-tamper` — should trend to zero

### 13.3 Quality
- Agent crashes per 10k agent-days
- Edge function error rate by action
- DB query p95 on high-volume tables (`activity_logs`, `agent_heartbeats`)

---

## 14. Roadmap

### 14.1 Near-term (next 1–2 releases)
- **Screenshot capture** — design doc done (`agent/AGENT_SCREENSHOT_CAPTURE.md`); Cloudflare R2, per-tenant retention 7/14/30/60/90 days, presigned-URL upload path
- **Per-tenant `company_settings` table** to replace the partially-global `app_settings`
- **Razorpay integration** for INR billing, with plan upgrade/downgrade UI
- **MSI installer** + Group Policy / Intune deployment path for enterprise customers
- **Agent auto-update** via the watchdog

### 14.2 Medium-term
- **Per-agent JWTs** replacing shared tenant API keys
- **Privacy pause** — employee-triggerable 15-min quiet window (required for screenshot feature's rollout)
- **Superadmin dashboard** with cross-tenant search, impersonation, billing operations
- **Manager role** fully realised in all report surfaces (not just data-scoping)
- **Webhooks out** — tenant-configurable outbound webhooks on key events (for HRIS integrations)

### 14.3 Long-term
- macOS agent
- Mobile companion app for managers (read-only)
- AI-powered anomaly detection on attendance and activity patterns
- Payroll system integrations (Zoho Payroll, GreytHR)
- Multi-region deployment (EU / SEA) with regional buckets
- Formal SOC 2 Type 1 audit

---

## 15. Risks and open questions

### 15.1 Risks
- **Shared agent API key** is a meaningful blast-radius risk at scale — must land per-agent JWTs before onboarding larger tenants
- **Tamper protection is best-effort** — any employee with local admin can defeat it. Sales and onboarding must make the "standard user" requirement explicit in contracts.
- **PunchLog vs TimeTrack naming drift** — recent rebrand to PunchLog, but binary is still `TimeTrackAgent.exe`, install path is `C:\Program Files\TimeTrack\`, mutex is `Local\TimeTrackAgentMutex`. Decide whether to rename on next agent release or accept the drift.
- **`app_settings` is global-ish** — some rows have `company_id`, some don't. This needs normalisation before multi-tenant traffic grows.
- **Edge function cost at 10k agents** — heartbeats every 30s × 10k × 8 h = 9.6M invocations/day. Need to confirm Supabase pricing holds, or introduce batching.

### 15.2 Open product questions
- Should managers be able to invite employees, or is it admin-only? (Currently admin-only.)
- What happens to an employee's historical data when they're offboarded? Currently retained forever — should we align with the screenshot retention cap (90 days) or keep attendance forever for payroll audit?
- Do we need a read-only employee-facing view of their own hours? (Some buyers ask for it as a transparency feature.)
- Trial length and terms — not yet defined. Suggested default: 14 days, up to 10 employees, all features.

---

## 16. References

- Codebase root: `d:\automated_logging_system`
- Admin panel: `workday-insight-main/`
- Agent: `agent/`
- Backend functions: `workday-insight-main/supabase/functions/`
- Migrations: `workday-insight-main/supabase/migrations/`
- Screenshot design (out-of-scope here): `agent/AGENT_SCREENSHOT_CAPTURE.md`
