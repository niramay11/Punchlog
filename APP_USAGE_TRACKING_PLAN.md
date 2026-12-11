# App & Website Usage Tracking — Implementation Plan

> Status: **v1 implemented** (2026-07-06) — agent tracker process, backend actions +
> migration, and admin report all landed; pending deploy (edge functions + migration) and
> on-device testing. Phase B item from PUNCHLOG_FUTURE.md ("App & website
> activity detail"). Product = PunchLog, binary = TimeTrack (known naming drift).
>
> **Hard constraints from the owner:**
> 1. The existing agent's working must not be hindered or touched — which, per prior
>    direction, means **process-level isolation** (a separate OS process, not a module
>    or thread inside the agent).
> 2. The solution must be **optimal and scalable** (fleet target: ~10k agents).

## 0. Design in one paragraph

A new standalone process, `app_usage_process.py`, dispatched as
`TimeTrackAgent.exe --mode=app-usage` and started by its **own scheduled task**
(`TimeTrackAppUsage`, on-logon) — an exact structural clone of the live-view process
(`live_view_process.py`). It polls the foreground window every ~2s, coalesces focus
changes into app sessions locally, aggregates them into per-(app, hour) buckets, and
flushes **one batched API call every 5 minutes** to a new `log_app_usage` action in
`agent-api`, which **upserts additive aggregates** into a new `app_usage_logs` table.
If this process crashes, hangs, or is killed, punch-in/out, heartbeat, idle detection,
screenshots, and tamper protection are completely unaffected.

## 1. Why this shape (constraint → decision)

| Constraint | Decision |
|---|---|
| Don't touch the existing agent | Separate process + own mutex + own scheduled task + own log + own disk queue. Zero changes to the heartbeat loop, `_shift_state_loop`, session manager, idle detection, retry queue. |
| Optimal (client cost) | 2s foreground-window poll is a handful of cheap Win32 calls (`GetForegroundWindow` → PID → exe name + title). Coalescing means memory holds one open session, not an event stream. |
| Scalable (server cost) | Client-side aggregation into (app, hour) buckets → 1 POST / 5 min / agent (~33 req/s fleet-wide at 10k agents). DB stores **additive aggregates**, not raw events: worst case a few hundred rows/user/day, reports are cheap `SUM`s. **No realtime publication** (lesson learned from `activity_logs`). |
| Privacy / DPDP | Tracks **only during shift windows** and only while unlocked + non-idle. Off-shift usage is never captured, not merely hidden. Per-company feature flag, **default OFF**. Browser URL capture is Phase 2, consent-gated, default off (per PUNCHLOG_FUTURE.md). |

## 2. Agent side

### 2.1 New file: `agent/app_usage_process.py`

Clone the structure (and the module docstring discipline) of `live_view_process.py`:

- Own mutex: `Local\TimeTrackAppUsageMutex` (deliberately duplicated helper, not
  imported from `main.py`).
- Own logging (`app_usage.log`, `force=True` — same basicConfig gotcha live-view hit).
- Own credentials load + own `urllib` HTTP calls to `agent-api`.
- **No imports of main-agent runtime.** Allowed imports: `config` and *pure/stateless*
  helpers only — specifically `core/calendar_gate.py`'s shift-state evaluation, which
  is a pure function of (schedule, now). Same rule live-view used for the two
  screenshot helpers.

### 2.2 Capture loop

```
every 2s:
    if workstation locked → close open session, continue
    if GetLastInputInfo idle > IDLE_TIMEOUT → close open session, continue   # AFK ≠ app time
    if shift_state not in (IN_SHIFT, IN_LATE_GRACE, IN_OVERTIME) → close, continue
    hwnd = GetForegroundWindow(); pid → process exe name; window title
    same app as open session → extend it
    different app         → close old session into the aggregation buffer, open new
```

- Shift gating: fetch schedule/config via its own lightweight call (see 3.1) every few
  minutes, evaluate locally with `calendar_gate`. The main agent is **not** consulted.
- Sessions shorter than ~3s are discarded (alt-tab noise).
- Window title: captured, truncated to ~120 chars. For browsers the title *is* the page
  title — that's Phase 1's "website visibility" without touching URLs.
- Phase 2 (separate, consent-gated, default off): real URL capture via UI Automation
  on the browser address bar. Not in scope now; the schema below already carries it.

### 2.3 Aggregation + upload

- In-memory buffer keyed `(app_name, hour_bucket)` accumulating seconds; top-N window
  titles per app kept with per-title seconds (bounded, e.g. 5 titles/app/hour).
- Every 5 min (or 60 buckets, whichever first): flush **one** `log_app_usage` POST with
  the array of buckets, each carrying its real `day`/`hour` so offline replay stores
  true timestamps.
- Own persistent queue file `app_usage_queue.json` next to the exe — deliberately NOT
  `pending_queue.json` (no file contention with the main agent). Same semantics as
  `services/retry_queue.py`: retry with backoff, drop after ~100 attempts. Additive
  server upserts make accidental replays merely additive-once (client marks batches
  with a `batch_id`; server dedupes on it — see 3.2).

### 2.4 The two unavoidable (and precedented) touches in `main.py`

Exactly what live-view needed, nothing more — both are additive lines outside every
existing loop:

1. A dispatch branch **before `_ensure_single_instance()`** (per the multi-mode rule):
   `if mode == "app-usage": import app_usage_process; app_usage_process.main()`.
2. A `_ensure_app_usage_task()` bootstrap thread at startup (clone of
   `_ensure_live_view_task`, `main.py:121`) — this is the **fleet migration path**:
   the auto-updater only swaps the binary, so updated machines self-install the new
   scheduled task on next agent start.

`install.py` additionally registers the `TimeTrackAppUsage` task for fresh installs,
same as it does for live-view. `uninstall.py` removes it.

### 2.5 `config.py` additions (constants only)

`APP_USAGE_POLL_SECONDS = 2`, `APP_USAGE_FLUSH_SECONDS = 300`,
`APP_USAGE_FLAG_RECHECK_SECONDS` (mirror live-view's flag re-check),
`APP_USAGE_QUEUE_FILE`, min-session / title-cap constants.

## 3. Backend side

### 3.1 `agent-api` — two new actions

- `check_app_usage` — returns `{ enabled, schedule/config }` for the gating loop.
  Add to `HEARTBEAT_SKIP` (like `check_live_view`): a background poller must not
  bump `last_seen_at`, or a dead main agent would look alive.
- `log_app_usage` — body `{ user_id, data: { batch_id, buckets: [{day, hour, app_name, seconds, titles: [{title, seconds}]}] } }`.
  Also in `HEARTBEAT_SKIP` — liveness is the main agent's heartbeat's job.
  Validates bucket count (≤ ~300/batch) and seconds (≤ 3600/bucket) — the shared
  per-tenant key means a leaked key could otherwise stuff garbage.

### 3.2 New migration: `app_usage_logs` (+ batch dedupe)

```sql
create table app_usage_logs (
  id bigint generated always as identity primary key,
  company_id uuid not null,
  user_id uuid not null,
  day date not null,
  hour smallint not null check (hour between 0 and 23),
  app_name text not null,
  seconds integer not null check (seconds > 0),
  titles jsonb,                       -- top-N {title, seconds}, merged on upsert
  updated_at timestamptz not null default now(),
  unique (company_id, user_id, day, hour, app_name)
);
-- upsert: on conflict do update set seconds = seconds + excluded.seconds, titles = merge
create table app_usage_batches (      -- replay dedupe for the offline queue
  batch_id uuid primary key,
  company_id uuid not null,
  received_at timestamptz not null default now()
);
```

- RLS via `get_user_company()` like every domain table; employees have no panel login
  so read policies are admin/hr scoped.
- Indexes: `(company_id, day)`, `(company_id, user_id, day)`.
- **Not** added to the realtime publication.
- Retention: scheduled cleanup of rows older than N days (mirror
  `cleanup_orphan_heartbeats` style) and `app_usage_batches` older than 7 days.
- Feature flag: per-company, same mechanism as the live-view flag; surfaced as a
  toggle in company settings. Default off.

Size check at 10k agents: ≤ ~300 aggregate rows/user/day → low tens of MB/day
fleet-wide, and per-user daily report = an indexed `SUM` over ≤ ~300 rows.

## 4. Admin panel

Phase 1 (minimal, ship with the agent piece):
- New report: **App Usage** — per-employee per-day horizontal bar of top apps
  (VS Code 4h 12m, Chrome 2h 5m, …), date-range + department filters, team roll-up.
  Follow `useReportData.ts` patterns; RLS-scoped table reads like other reports.
- Row expand → top window titles per app (the Phase-1 "websites" view).

Later (Phase C, don't build now, schema doesn't block it):
- Per-company app category mapping (productive/neutral/unproductive) → productivity
  analytics derived from this table.

## 5. Rollout / safety

1. Ship the migration + `agent-api` actions first (backward compatible — old agents
   never call them).
2. Ship the agent release (new mode + task bootstrap). Tracker starts **dormant**:
   polls `check_app_usage`, sees `enabled=false`, sleeps. Zero capture until a company
   is flagged on.
3. Enable for 1–2 pilot companies, watch edge-function volume + table growth.
4. Panel report ships behind the same flag.

Failure containment: tracker crash → watchdog-free by design (it's not
attendance-critical; the scheduled task restarts it on next logon, and the agent's
`_ensure_app_usage_task` re-starts it on agent restart). Edge function missing /
erroring → tracker backs off exponentially and requeues. **In every failure mode the
main agent is untouched.**

## 6. Explicitly out of scope

- URL/address-bar capture (Phase 2, consent-gated, default off).
- Keystroke content, per-tab histories, screen video — on PUNCHLOG_FUTURE.md's
  "what NOT to build" list; do not drift into them.
- Productivity scoring/categories (Phase C).
- Any change to the main agent's loops, retry queue, or heartbeat semantics.
