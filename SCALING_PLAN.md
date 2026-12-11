# Enterprise-Scale Architecture Plan: TimeTrack / workpulse

## Context

You're running a Windows-agent-based employee monitoring SaaS on Supabase Free-tier Nano. With ~10 deployed users, the Supabase dashboard already shows disk-IO climbing toward the daily burst cap, CPU trending up, and the Postgres compute is the bottleneck. You're planning to onboard multiple companies (India market, multi-tenant) and reach **1k–10k concurrent active agents** within 6–12 months. You have **1–2 engineers** and are fine with **30s–2min admin-UI staleness**. You asked me to recommend the platform.

Beyond the IO problem, exploration uncovered architecture issues that block multi-tenant rollout entirely:

| # | Issue | File | Severity |
|---|---|---|---|
| 1 | C# agent heartbeats every **5 s** (12 upserts/min/agent); Python agent every 30 s. Both exist; unclear which is deployed. | [windows-agent/TimeTrackAgent/Worker.cs](workday-insight-main/windows-agent/TimeTrackAgent/Worker.cs), [agent/config.py:22](agent/config.py#L22) | Critical (scale) |
| 2 | `log_activity` sends keyboard/mouse counts that the server **silently drops** — a phantom write. | [agent/services/supabase_client.py:229-237](agent/services/supabase_client.py#L229-L237), [agent-api/index.ts:314-327](workday-insight-main/supabase/functions/agent-api/index.ts#L314-L327) | High (bug + waste) |
| 3 | `activity_logs` is on `supabase_realtime` publication → every insert doubles WAL IO. | [migration 20260224132043:127](workday-insight-main/supabase/migrations/20260224132043_037a3d75-947e-4558-8233-4b879031b83e.sql#L127) | High (scale) |
| 4 | `app_settings.key UNIQUE NOT NULL` is **global**, not per-company. Second tenant signup collides. | [migration 20260224132043:95](workday-insight-main/supabase/migrations/20260224132043_037a3d75-947e-4558-8233-4b879031b83e.sql#L95) | Critical (multi-tenant) |
| 5 | `screenshots` RLS policies have **no `company_id` check** — direct PostgREST queries can cross tenants. | [migration 20260224132043:40-50](workday-insight-main/supabase/migrations/20260224132043_037a3d75-947e-4558-8233-4b879031b83e.sql#L40-L50) | Critical (security) |
| 6 | Superadmin password **hardcoded** `"10k2026"`. | [superadmin-api/index.ts:9](workday-insight-main/supabase/functions/superadmin-api/index.ts#L9) | Critical (security) |
| 7 | Single global agent API key in `app_settings` shared by all tenants — blast radius = all data. | [agent-api/index.ts:29-40](workday-insight-main/supabase/functions/agent-api/index.ts#L29-L40) | Critical (security) |
| 8 | Retry queue has no ordering or terminal-error handling → fake 5+ hour breaks logged in production. | [agent/services/retry_queue.py](agent/services/retry_queue.py), [POSSIBLE_BUGS.md](POSSIBLE_BUGS.md) bug #2 | High (data integrity) |
| 9 | Manager RLS does a per-row subquery on `profiles` (with another function call to `get_user_department`) on every read of `attendance_records`, `idle_events`, `screenshots`, `agent_heartbeats`. | [migration 20260224132043:21-28](workday-insight-main/supabase/migrations/20260224132043_037a3d75-947e-4558-8233-4b879031b83e.sql#L21-L28) | High (read cost) |
| 10 | Almost **zero indexes** on hot tables (`activity_logs`, `agent_heartbeats(company_id)`, `attendance_records`, `idle_events`, `screenshots`, `break_logs`). All admin queries seq-scan. | grep `CREATE INDEX` across migrations | High (read cost) |
| 11 | Frontend writes directly to Postgres for many admin operations (settings, departments, employees) bypassing edge-function validation. | [useSettings.ts:22-37](workday-insight-main/src/hooks/useSettings.ts#L22-L37), [SettingsForm.tsx:342-551](workday-insight-main/src/components/SettingsForm.tsx#L342-L551) | Medium (validation) |
| 12 | `check-alerts` cron is **not actually scheduled** — no `pg_cron`, no Supabase scheduler config. Stale sessions never auto-close unless a human triggers it. | [supabase/config.toml](workday-insight-main/supabase/config.toml), [check-alerts/index.ts](workday-insight-main/supabase/functions/check-alerts/index.ts) | High (reliability) |
| 13 | R2 has no lifecycle rules — deleted companies leave orphan screenshots; retention policy (7-90 days per memory) not enforced. | superadmin-api delete path | Medium (cost) |
| 14 | Admin dashboard runs **9 parallel queries every 30 s** per open tab on tables without indexes. | [useMonitoring.ts:65-75](workday-insight-main/src/hooks/useMonitoring.ts#L65-L75) | High (read load) |

The intended outcome of this plan is: **safely onboard multiple tenants, sustain 10k concurrent agents, and operate it with 1–2 engineers**, without rewriting the product.

---

## Recommended architecture

**Keep**: Supabase Postgres (OLTP for tenants, employees, attendance, settings, billing), Supabase Auth, Cloudflare R2 (screenshots), React admin panel.

**Add**: A **Cloudflare Workers ingest layer** in front of the write-heavy hot path (heartbeats + activity counts), backed by **Cloudflare KV** for live status and **Cloudflare D1** (or a Durable Object per tenant) for buffered activity counters. A small **rollup Worker** runs on cron every 1–5 minutes and writes aggregated rows back to Postgres.

```
Agent (Win)  ──HTTPS──►  Cloudflare Worker  ──►  CF KV (last_seen per user)
                              │                  CF D1 (1-min activity buckets)
                              │
                              └──cron rollup──►  Supabase Postgres (1-min agg rows)

Agent (Win) ──for rare events──►  Supabase Edge Function ──►  Postgres
  (punch_in/out, idle_start/end, screenshot meta — these stay)

Admin React ──reads───►  Postgres (via PostgREST, polled)
            ──live status reads──►  Worker (proxies CF KV)
```

**Why this shape:**

- Removes 99%+ of Postgres writes (the heartbeat/activity flood) without removing Postgres. You still get SQL, RLS, joins, and the admin panel keeps working.
- KV at the edge is **regional and free up to 100k reads/day** — fits live-status reads from admin tabs.
- D1 / Durable Objects are cheap enough that buffering 10k×60 = 600k activity rows/hour costs ~$10/month.
- The Worker also handles **rate-limiting per agent**, **per-tenant auth**, and **idempotency** (event_id dedup) — all the things the current edge function doesn't.
- All Cloudflare. No new vendor accounts. No Kubernetes. 1-2 engineers can run it.
- Postgres compute can drop to Supabase Pro Small ($25/mo + $10/GB) instead of being driven by heartbeat load.

**Estimated steady-state cost at 10k concurrent active agents (India hours):**

| Component | Monthly |
|---|---|
| Supabase Pro Small (with 1 read replica) | $25 + ~$50 compute + $10 replica ≈ $85 |
| Cloudflare Workers (heartbeat + activity ingest, ~25M req/day) | ~$50 |
| Cloudflare KV (writes amortized) | ~$10 |
| Cloudflare D1 | ~$10 |
| Cloudflare R2 (screenshots, ~150GB at 30-day retention) | ~$5 |
| Sentry team plan (errors from 10k agents + frontend) | ~$26 |
| Domain + misc | ~$10 |
| **Total** | **~$200/mo** at 10k |

This is roughly 10–20× cheaper than running the equivalent on AWS RDS + ECS.

---

## Phased delivery (10 weeks, 1–2 engineers)

### Phase 1 — Stop the bleeding (week 1–2, ~3 days work)
Goal: get out of disk-IO trouble *without* changing architecture, so you have headroom to do the bigger work.

1. **Decide which agent is canonical.** Audit deployed installs — keep ONE of [agent/](agent/) or [workday-insight-main/windows-agent/](workday-insight-main/windows-agent/). Decommission the other or rename so it's clearly archive. *Both running on the same machine = double writes.*
2. **Slow the heartbeat to 60 s.** Change `HEARTBEAT_INTERVAL_SECONDS` in [agent/config.py:22](agent/config.py#L22) and the equivalent in the C# `appsettings.json`. Loss of resolution at 60 s vs 5 s is negligible for "is the agent connected?" — current frontend already considers 90 s a soft offline ([useMonitoring.ts:113-116](workday-insight-main/src/hooks/useMonitoring.ts#L113-L116)).
3. **Delete the phantom `log_activity` call** in [agent/main.py:277-283](agent/main.py#L277-L283) and [supabase_client.py:229-237](agent/services/supabase_client.py#L229-L237). The server discards it. Real activity-count persistence comes back in Phase 3 via the new hot path.
4. **Remove `activity_logs` from the realtime publication**: `ALTER PUBLICATION supabase_realtime DROP TABLE activity_logs;`. Frontend ([useMonitoring.ts:148-153](workday-insight-main/src/hooks/useMonitoring.ts#L148-L153), [ActivityFeed.tsx:64-65](workday-insight-main/src/components/ActivityFeed.tsx#L64-L65)) keeps working — it already falls back to the 30 s poll.
5. **Add the missing indexes** (single migration):
   - `idx_activity_logs_company_created` ON `(company_id, created_at DESC)`
   - `idx_agent_heartbeats_company` ON `(company_id)`
   - `idx_attendance_records_user_punchin` ON `(user_id, punch_in DESC)`
   - `idx_attendance_records_company_status` ON `(company_id, status)` WHERE `status = 'active'` (partial index)
   - `idx_idle_events_user_attendance` ON `(user_id, attendance_id)` WHERE `idle_end IS NULL`
   - `idx_screenshots_user_captured` ON `(user_id, captured_at DESC)`
   - `idx_break_logs_attendance` ON `(attendance_id, started_at)`
6. **Upgrade to Supabase Pro Small.** $25/mo, gets you off the daily burst limit immediately.
7. **Skip the `agent_heartbeats` upsert for read-only actions** (`get_break_types`, `get_config`, `check_status`) in [agent-api/index.ts:54-62](workday-insight-main/supabase/functions/agent-api/index.ts#L54-L62) — only upsert on actions that imply the agent is genuinely posting fresh data.

**Verification:** After P1 — Disk IO chart in Supabase dashboard drops 60–80% within 24h. Admin dashboard load time on the Monitoring page drops below 1 s.

---

### Phase 2 — Multi-tenant safety (week 2–4, ~1 week work)
Goal: make it safe to onboard tenant #2. **Block onboarding until this is done.**

1. **Migrate `app_settings` to per-tenant**: drop `UNIQUE(key)`, add `UNIQUE(company_id, key)`, backfill existing rows with the current single tenant's `company_id`. Update every query that reads `app_settings` to scope by `company_id` — including [agent-api/index.ts:30-34](workday-insight-main/supabase/functions/agent-api/index.ts#L30-L34) (the API-key validation — this needs particular care, see #3 below).
2. **Add `company_id` checks to `screenshots` RLS policies** (and any other policies that gained the column but never had the check added). Audit all RLS in migrations; pattern: every policy on a table with `company_id` must filter by `get_user_company(auth.uid()) = company_id`.
3. **Per-tenant agent API keys.** Replace the global `app_settings.agent_api_key` with `companies.agent_api_key` (or a separate `agent_keys` table with rotation history). The edge function validates by looking up the key → company → enforces all subsequent queries with that `company_id`. This caps blast radius to one tenant if a key leaks.
4. **Replace the hardcoded superadmin password** in [superadmin-api/index.ts:9](workday-insight-main/supabase/functions/superadmin-api/index.ts#L9) with a proper Supabase Auth role check (`has_role(auth.uid(), 'superadmin')`) backed by a `user_roles` row. Rotate immediately.
5. **Move sensitive frontend writes behind edge functions.** [useSettings.ts:22-37](workday-insight-main/src/hooks/useSettings.ts#L22-L37) (app_settings updates), [SettingsForm.tsx:342-551](workday-insight-main/src/components/SettingsForm.tsx#L342-L551) (shifts/break_types), [Employees.tsx:120-151](workday-insight-main/src/pages/Employees.tsx#L120-L151) (profile/role deletes). Direct PostgREST is fine for reads, dangerous for writes that need audit logs or business rules.
6. **Flatten the manager RLS subquery.** Add `department_id` as a denormalized column on `attendance_records`, `idle_events`, `screenshots`, `agent_heartbeats` (populated by trigger or written by the agent). Rewrite the manager policy to do `department_id = get_user_department(auth.uid())` — a single STABLE function call vs a per-row subquery on `profiles`.

**Verification:** Spin up a 2nd test tenant. Confirm: signup completes, settings don't collide, admin in tenant A cannot read tenant B's screenshots via direct PostgREST query, leaked agent key for tenant A cannot write to tenant B.

---

### Phase 3 — Offload the hot path to Cloudflare (week 4–7, ~2 weeks work)
Goal: take the heartbeat/activity write storm off Postgres.

1. **Build the Cloudflare Worker `agent-ingest`** (single TypeScript file ~150 LOC):
   - `POST /heartbeat` → validate per-tenant API key, write `last_seen_at` + `agent_version` + `hostname` to **CF KV** under key `hb:{company_id}:{user_id}` with 5-min TTL. **No Postgres write.**
   - `POST /activity` → validate, increment a counter in **D1** keyed by `(company_id, user_id, minute_bucket)` for keyboard/mouse counts. **No Postgres write.**
   - Per-key rate limit (e.g. 4 req/min/user) using Workers' built-in rate limiter.
   - Idempotency: agent sends an `event_id` (UUID); Worker dedupes via short-lived KV.
2. **Build the rollup Worker** on Cron Trigger every 5 min:
   - Read all activity buckets from D1 older than the current bucket.
   - Batch-insert into a new Postgres table `activity_minutes(company_id, user_id, minute_ts, keyboard_count, mouse_count)`. One row per user per minute = ~600/user/day = ~6M rows/day at 10k users → manageable with partitioning by month.
   - Delete consumed D1 rows.
3. **Update the agents** to point heartbeat + activity to the new Worker URL; keep punch_in/out/idle_start/end/screenshot/log_break going to the existing Supabase edge function (these are rare and need Postgres transactions anyway).
4. **Update the admin frontend live-status read path:** [useMonitoring.ts:50](workday-insight-main/src/hooks/useMonitoring.ts#L50) currently queries `agent_heartbeats` from Postgres. Add a `GET /status?company_id=…` to the Worker that returns the KV snapshot for the tenant. React Query polls that every 30 s instead of hitting Postgres for heartbeats. Other 8 queries continue to hit Postgres.
5. **Decommission the `agent_heartbeats` table** (or keep as a 5-min rolled-up snapshot, written by the rollup Worker, for the "did this employee work yesterday?" use case).
6. **Fix the retry queue ordering bug** ([POSSIBLE_BUGS.md bug #2](POSSIBLE_BUGS.md)): timestamp each event at the agent (`event_time`), have the server use `event_time` not `now()` for ordering, and refuse out-of-order idle_end (no preceding idle_start within 24h). This is needed once events go through the new ingest because the failure mode multiplies.

**Verification:** Synthetic load test with 1,000 simulated agents heartbeating for 1 hour. Confirm: Postgres CPU < 30%, Worker P95 latency < 50 ms, KV hits visible in Cloudflare dashboard, rollup table grows at expected rate (~1 row/agent/min).

---

### Phase 4 — Reliability & operational basics (week 7–9, ~1 week work)
Goal: stop relying on humans to keep it running.

1. **Wire `check-alerts` to actually run.** Use Supabase's pg_cron (`select cron.schedule(...)`) or a second Cloudflare Worker Cron Trigger that POSTs to the edge function every 15 min. Also **fix the timezone bug** at [check-alerts/index.ts:68](workday-insight-main/supabase/functions/check-alerts/index.ts#L68) (uses `setHours()` in UTC — should use IST since you're India-only per memory).
2. **R2 lifecycle rules** for the per-tenant screenshot retention (7-90 days, default 30, per memory). Cloudflare R2 supports lifecycle rules via the dashboard or API — set up per-bucket prefix rules. This enforces retention without a custom delete job.
3. **Observability stack** (managed, 1-2 eng-friendly):
   - **Sentry** for both desktop agents (Python + C#) and the React app. Errors from 10k agents will reveal bugs you don't see today. ~$26/mo.
   - **Cloudflare Workers Analytics** (free) for ingest service.
   - **Supabase Logs + Metrics dashboards** for Postgres.
   - A single Notion or Linear page listing the 3 SLIs to alert on: Postgres disk IO %, Worker P95 latency, R2 storage growth rate.
4. **Idempotency on rare events.** Add `event_id` UUID to the schema for `attendance_records.punch_in`, `idle_events`, `break_logs`. Server checks for existing row before insert. Eliminates the ghost-session bug ([POSSIBLE_BUGS.md bug #5](POSSIBLE_BUGS.md)).
5. **Stale-session cleanup as a proper cron.** Right now [agent-api/index.ts:182-204](workday-insight-main/supabase/functions/agent-api/index.ts#L182-L204) handles `stale_session_cleanup` reactively. Make it a scheduled job that closes sessions where `last_seen` (now in KV) > 30 min and `status = 'active'`, using `last_seen` as `punch_out`.

**Verification:** Force-kill an agent VM. Confirm session auto-closes within 30 min with correct punch_out time (last seen, not now). Trigger an error in a Worker; confirm it shows up in Sentry.

---

### Phase 5 — Billing enforcement + cost trimming (week 9–10, ~3 days work)
Goal: make trial billing actually work, and trim the obvious cost levers.

1. **Enforce subscription status in the Worker.** On every heartbeat/ingest, if `companies.subscription_status IN ('suspended','cancelled')`, return 402. Cache the status in KV with 5-min TTL so it's a sub-ms check. This is also the gate for `max_employees` if you add seat limits.
2. **Trial transition cron**: every day, move companies whose trial expired from `trial` → `pending_payment`, suspend after grace period.
3. **Razorpay integration** (India-only). Webhook → updates `company_subscriptions.status`.
4. **Compress old data.** Move `activity_minutes` rows older than 90 days into a `activity_hours` rollup (one row per user per hour) and delete the minute-grain rows. Keep idle_events and attendance_records hot. This caps the database size growth.
5. **Backpressure**. Add per-tenant rate limits in the Worker (e.g. 500 req/sec/tenant) so a runaway tenant can't crater shared infrastructure.

**Verification:** Take a test tenant past its trial expiry, confirm agents start getting 402s. Make a Razorpay test payment, confirm subscription status flips and ingest resumes.

---

## Critical files to modify

**Agents** — pick ONE, archive the other:
- [agent/main.py](agent/main.py), [agent/config.py](agent/config.py), [agent/services/supabase_client.py](agent/services/supabase_client.py), [agent/services/retry_queue.py](agent/services/retry_queue.py)
- OR [workday-insight-main/windows-agent/TimeTrackAgent/Worker.cs](workday-insight-main/windows-agent/TimeTrackAgent/Worker.cs), [windows-agent/TimeTrackAgent/appsettings.json](workday-insight-main/windows-agent/TimeTrackAgent/appsettings.json), [windows-agent/TimeTrackAgent.UI/Services/AgentApiClient.cs](workday-insight-main/windows-agent/TimeTrackAgent.UI/Services/AgentApiClient.cs)

**Edge functions:**
- [workday-insight-main/supabase/functions/agent-api/index.ts](workday-insight-main/supabase/functions/agent-api/index.ts) — slim down once Worker takes the hot path
- [workday-insight-main/supabase/functions/check-alerts/index.ts](workday-insight-main/supabase/functions/check-alerts/index.ts) — TZ fix + schedule
- [workday-insight-main/supabase/functions/superadmin-api/index.ts](workday-insight-main/supabase/functions/superadmin-api/index.ts) — replace hardcoded password

**Schema (new migration):**
- Indexes (Phase 1)
- `UNIQUE(company_id, key)` on `app_settings` (Phase 2)
- `companies.agent_api_key` (Phase 2)
- `screenshots` RLS rewrite (Phase 2)
- `activity_minutes` table + monthly partitioning (Phase 3)
- `event_id` columns on `attendance_records`, `idle_events`, `break_logs` (Phase 4)

**Frontend:**
- [workday-insight-main/src/hooks/useMonitoring.ts](workday-insight-main/src/hooks/useMonitoring.ts) — read live status from Worker, drop realtime sub
- [workday-insight-main/src/hooks/useSettings.ts](workday-insight-main/src/hooks/useSettings.ts) — route writes through edge function
- [workday-insight-main/src/components/SettingsForm.tsx](workday-insight-main/src/components/SettingsForm.tsx) — same

**New code (Cloudflare):**
- `cloudflare/agent-ingest/` — Worker with KV + D1 bindings, ~200 LOC
- `cloudflare/rollup/` — Cron Worker, ~100 LOC
- `cloudflare/wrangler.toml` — bindings + cron triggers + rate limit config

---

## What this plan deliberately does NOT do

- **No Kubernetes, no self-hosted Postgres, no Kafka.** Wrong for 1-2 engineers; you don't need it until 50k+ concurrent.
- **No frontend rewrite.** React/Tanstack Query stays. Only the data sources for live-status reads change.
- **No replacement of Supabase Auth.** Adequate for this scale.
- **No migration of OLTP data.** Attendance, idle events, screenshots metadata stay in Postgres — they're the right shape for SQL.
- **No realtime channel proliferation.** You said 30 s–2 min staleness is fine, so polling wins on cost and simplicity.

---

## Bottlenecks you may still hit later (post-10k)

1. **Postgres write IO on `attendance_minutes` rollup.** At 50k+ concurrent the 5-min rollup itself becomes significant. Solution: time-series store (Timescale or ClickHouse) for the activity table.
2. **Cloudflare KV regional consistency.** KV is eventually consistent across regions (~1 min). Fine for "agent status" but if you go multi-region admin UI, switch to Durable Objects.
3. **Logical replication slot lag** if you re-add realtime to any high-volume table. Don't.
4. **R2 egress** if screenshots are viewed often. Mitigation: cache signed URLs at the edge (5–15 min TTL, already partially done in `list-screenshots`).
5. **RLS query plans on huge tables.** Once `attendance_records` exceeds ~100M rows, the planner can choose poorly under RLS. Mitigation: partition by month, add explicit `company_id` filters in app code (defense in depth).
