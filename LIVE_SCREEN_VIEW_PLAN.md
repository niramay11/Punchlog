# PunchLog Live Screen View — v1 Plan

## Context

Screenshots (interval-based, default every 600s, gated on active/not-idle/not-locked) are already shipped. This feature extends that into a near-real-time "view this employee's screen right now" admin action. Like the payroll module, this is a **deliberate reversal**: `PUNCHLOG_FUTURE.md` §10 ("What NOT to build") explicitly lists **"video/screen recording"** — reasoning "wrong-buyer, wrong-segment, or carry high DPDP/churn risk." The user has confirmed overriding that. Step 0 of implementation should update that doc so it stops contradicting what's shipped.

**Trade-offs called out explicitly, not hidden** (all confirmed directly with the user):
- **No employee-facing notice/consent indicator in v1.** This runs counter to the DPDP-consent principle `PUNCHLOG_FUTURE.md` §4 itself names as a Tier-1 blocker ("a silent tamper-agent on Indian SMBs needs visible consent + employee notice"). Worth knowing this isn't a *new* gap — the "privacy pause" mechanism was already planned but never actually built for the existing periodic screenshots either (verified: no `agent_privacy_pause` table, no pause-checking logic anywhere in the agent). This feature inherits that pre-existing gap and raises the stakes on it.
- **No audit log** of who viewed which employee's screen and when — confirmed skipped for v1.
- **Frames are fully transient** — not persisted, not added to the `screenshots` table, no retention policy needed.

## Architecture reality that shapes this design

Investigated the current agent architecture directly:
- The agent has **zero persistent connections today** — everything is stateless HTTP POST (`agent-api` action calls). Commands/config piggyback on a 60s polling ceiling (`agent/main.py::_shift_state_loop`, `CONFIG_REFRESH_SECONDS = 60`). Heartbeat (also 60s) is fire-and-forget, carries no command data.
- Realistic latency for "admin does X, agent notices" today: **best-case ~1-2s, worst-case ~60s, mean ~30s** (tested against the existing `agent_commands` queue mechanism).
- The user needs near-instant activation (a few seconds), which this polling model cannot deliver without either (a) polling every 5-10s fleet-wide — roughly a 10-12x increase in edge-function invocation volume across ALL agents, a real cost concern already flagged in the codebase's own risk list — or (b) a push mechanism.
- **Decision, revised: fast-poll, not Supabase Realtime.** Realtime was the initial idea for near-instant activation, but it hits a real auth gap: the agent has no per-employee identity (only a shared per-tenant `agent_api_key`, per PRD.md §11.3), so Realtime's RLS-based row filtering can't scope "sessions targeting me" without either (a) loosening RLS in a way that leaks which employees have active sessions across tenants, or (b) minting custom short-lived JWTs — meaningfully new security-sensitive surface for a small latency win. Once live-view is a separate opt-in-gated process (see below), the original objection to fast-polling (fleet-wide 10-12x invocation cost) no longer applies — this poll only runs on machines belonging to companies that opted into `live_view`, not the whole fleet. **Final design: the standalone process polls a lightweight `agent-api` action every 3-5s using the exact same `agent_api_key` auth model every other agent call already uses.** No new auth primitive, no RLS relaxation, no JWT-minting code.
- Per explicit instruction ("do not touch any current agent execution"), this does **not** run as a thread inside the main `TimeTrackAgent.exe` process — a thread still shares the same process, memory space, and mutex as punch-in/heartbeat/tamper-protection; a bug here shouldn't be able to take any of that down. Instead: **a fully separate OS process**, using the multi-mode dispatch pattern already built for exactly this kind of extension (`--mode=break-dialog`, `--mode=updater`, etc.):
  - New `--mode=live-view` branch in `main.py`'s mode dispatch — one new `elif`, zero changes to any existing mode's code path.
  - Its own mutex (`Local\TimeTrackLiveViewMutex`), separate from `Local\TimeTrackAgentMutex`.
  - Started by its **own** Scheduled Task (`TimeTrackLiveView`), registered unconditionally in the installer alongside the existing `TimeTrackAgent`/`TimeTrackAgentWatchdog` tasks — **not spawned by the main agent process**. Same minute-interval trigger shape as `TimeTrackAgentWatchdog` (`/SC MINUTE /MO 1`), so a crashed live-view process gets relaunched within a minute; the mutex prevents duplicates the same way the watchdog's respawn does for the main agent.
  - Net effect: if this process crashes, hangs, or misbehaves, punch-in/out, heartbeat, idle detection, and tamper protection are completely unaffected — separate PID, separate memory space, separate startup path. The only touch to existing files is one new dispatch branch and one new installer task registration, both purely additive.
- To keep blast radius/cost bounded during rollout, the task is registered on every install, but the process itself checks `live_view_enabled` once at boot and exits immediately if the company hasn't opted into `live_view` in `companies.features` (same array/pattern already used for `'screenshots'`, default NOT included) — so it never polls at all on machines where the feature is off.

## What already exists and is reused as-is

- `agent/core/screenshot_capture.py`: `_resize_jpeg_area()` / `_resize_jpeg()` / `_encode_jpeg()` for image processing; `_workstation_is_locked()` for lock detection; the presign→PUT→R2 upload flow.
- `presign-screenshot` edge function: presigned PUT URL issuance pattern (AWS SigV4 via `aws4fetch`), auth via `agent_api_key` or JWT.
- `companies.features` (TEXT[]) gating pattern, already checked both backend (`agent-api/index.ts`) and agent-side (`screenshot_capture.py` reacts to `screenshots_enabled` flipping).
- Admin panel: `EmployeeStatusCard` (Live Monitoring page) as the natural place for a "View Live" action; the company-features query pattern from `Screenshots.tsx` for gating; `admin-api`'s `{action, data}` routing convention for new backend actions; `src/lib/adminApi.ts`'s shared `callAdminApi()` client helper.
- Existing role boundary: `/monitoring` (Live Monitoring) is **admin-only** today (`ProtectedRoute` → `role === "admin"`); HR's `/hr/monitor` explicitly excludes screenshots already. Live view inherits this — **admin-only in v1**, no new role surface.

## Design

### Backend: session table + signaling
- New table `live_view_sessions`: `id`, `company_id`, `target_user_id`, `requested_by`, `status` (`requested | active | ended | expired`), `started_at`, `expires_at` (`now() + 5 min`), `ended_at`. RLS: **admin-only, company-scoped** via the existing `get_user_company()` helper (same shape as `regularization_requests`/`leave_requests`) — no employee/agent-facing RLS policy at all, since the agent never talks to Postgres directly; it only goes through `agent-api` with the shared key, same as everything else.
- New `admin-api` actions (existing `{action, data}` router): `start_live_view` (validate target employee is in caller's company and currently online, insert row), `stop_live_view` (mark `ended`), `get_live_view_frame_url` (sign a short-TTL GET URL for the employee's fixed live-frame object, polled by the admin panel).
- New lightweight `agent-api` action `check_live_view` (auth: `agent_api_key` + `user_id` in body, identical model to every other agent-api call) — a single indexed lookup (`WHERE target_user_id = ? AND status IN ('requested','active') AND expires_at > now()`), returns just `{ active: boolean, session_id, expires_at }`. Kept intentionally separate from `get_config` so it stays cheap even polled every few seconds.
- `get_config` gains a `live_view_enabled` flag alongside the existing `screenshots_enabled`, sourced from `companies.features` the same way — this is what the standalone process checks once at boot to decide whether to poll `check_live_view` at all.

### Agent: new standalone live-view process
- New entry point wired through the existing mode dispatch in `main.py` (before `_ensure_single_instance()`, per the established rule for adding modes): `--mode=live-view` → a new, self-contained module, e.g. `agent/live_view_process.py`. This process does **not** import or call into `TimeTrackAgent`'s runtime class, `_shift_state_loop`, `_heartbeat_loop`, `watchdog.py`, or `session_manager.py` — it only reuses pure, stateless helpers (the JPEG encode/resize functions from `screenshot_capture.py`) as inert library code, not shared execution.
- Own single-instance guard: `Local\TimeTrackLiveViewMutex` (mirrors the pattern in `_ensure_single_instance()` but with its own name/scope — does not touch the main agent's mutex).
- At startup, calls `get_config` once (same `agent_api_key` auth as the main agent) to read `live_view_enabled`; if false, the process idles/exits rather than polling at all.
- If enabled, polls `check_live_view` every 3-5s in its own loop. A failure here (network blip, backend error) is caught, logged, and retried locally — it never touches the main agent, which isn't even aware this process exists.
- On seeing `active`/`requested` for self: request **one** presigned PUT URL for a **fixed** key `{company_id}/{user_id}/live/current.jpg` (extend `presign-screenshot` with a `variant: "live"` param, or a small dedicated `presign-live-view` function), TTL ~6 minutes (covers the session length + buffer) — requested once per session, not once per frame.
- Runs its own fast-capture loop (reusing the existing encode functions) at `LIVE_VIEW_FRAME_INTERVAL_SECONDS` cadence (0.75s — tightened from an initial 1.5s to cut perceived lag), PUT-ing to that same URL each time — the object is overwritten in place, so nothing is retained beyond the current frame and no `screenshots` table row is ever written.
- Unlike periodic capture, this loop does **not** gate on "not idle" (an admin checking a live view is often specifically checking during idle/suspicious moments) — it only stops on: local 5-minute timer, an `ended` event arriving early, or the workstation being locked.
- Periodic screenshot capture (inside the main agent process) continues running completely unaffected during a live session (confirmed: run both independently, no pausing, no shared state).

### Admin panel
- New "View Live" action on `EmployeeStatusCard`, shown only when the company's `live_view` feature is on and the employee is currently online.
- On click: opens a new `LiveViewModal` component, which calls `start_live_view`, then polls `get_live_view_frame_url` every `FRAME_POLL_MS` (750ms, matching the agent's capture cadence) and swaps the `<img src>` to the freshly-returned signed URL each time (a presigned R2 URL can't be cache-busted with an appended query param without breaking its signature, so each poll gets an entirely new URL instead of reusing one). Shows a "waiting for stream…" state until the first frame loads (the standalone agent process may take a few seconds to notice the session via its own poll loop). Real-world perceived lag between an on-screen change and it showing up is roughly the sum of both out-of-phase poll cycles plus JPEG encode/upload/download time — worth knowing this is a snapshot loop, not true video, if lower latency is ever needed later.
- Auto-close after 5 minutes client-side (mirrors the backend `expires_at` and the agent's own session timer) or immediately on manual close (fires `stop_live_view`).

### Explicitly out of scope for v1
Employee-facing notice/consent UI, audit logging, persisted/retained live frames, HR/manager access, and validating Supabase Realtime's concurrent-connection limits/pricing at full 10k-agent scale (mitigated for now by the opt-in feature flag limiting the connection to companies that enable it).

## Verification
- RLS check: query `live_view_sessions` as an employee or a different company's admin — must return zero rows.
- Confirm machines at companies **without** `live_view` in `features` get the `TimeTrackLiveView` task like everyone else, but the process exits immediately after its boot-time `get_config` check (log line + near-zero runtime) rather than polling — the gate is runtime, not install-time.
- **Process isolation checks (the core requirement of this feature):**
  - Kill the `TimeTrackLiveView` process outright (Task Manager or `taskkill`) mid live-view session — confirm the main `TimeTrackAgent.exe` process is completely unaffected (heartbeat keeps firing, punch state unchanged, tray icon unaffected). Task Scheduler should restart the live-view process independently.
  - Conversely, kill/restart the main `TimeTrackAgent.exe` process (or run it through an update) mid live-view session — confirm the `TimeTrackLiveView` process keeps running undisturbed and the live session continues.
  - Confirm the two processes hold distinct mutexes (`Local\TimeTrackAgentMutex` vs `Local\TimeTrackLiveViewMutex`) and neither can block the other from starting.
- End-to-end: enable the flag for a test company, start a live view on an active test agent, confirm a frame arrives within a few seconds and refreshes at ~0.75s cadence.
- Confirm periodic screenshot capture (main agent process) keeps running unaffected during a live session, and that nothing is written to the `screenshots` table for live frames.
- Confirm 5-minute auto-stop fires on both the live-view process's own timer and the backend `expires_at`; confirm manual "stop" halts capture promptly.
