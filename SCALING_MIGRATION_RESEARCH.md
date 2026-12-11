# Scaling & Migration Research — PunchLog (2026-08-30)

## TL;DR

1. **The "edge function exceeded" pain is not a fundamental Supabase ceiling.** `SCALING_PLAN.md` (written ~3.5 months ago, commit `4fd79a0` "disk io enhancements made", 2026-05-13) already diagnosed this and designed the fix. **Phase 1 of that plan shipped** (heartbeat slowed to 60s, `activity_logs` pulled off realtime, hot-table indexes added — all confirmed still in the code today). **Phase 2 (multi-tenant safety) and Phase 3 (the Cloudflare ingest offload that actually removes load from `agent-api`) were never built** — confirmed live in the code below. That's the direct cause of today's symptom.
2. **"Migrate to scale like a big company, to millions" is really two separate questions**: (a) what unblocks you in the next 4-8 weeks, and (b) what does genuine million-agent architecture look like. Jumping straight to (b) — a bespoke AWS/GCP rebuild with Kafka and Kubernetes — **without finishing (a) first would be solving a problem you don't have yet while leaving the one you do have unsolved.** The existing plan already called this exact trap out.
3. **You may not need to leave Supabase+Cloudflare at all to reach millions.** Cloudflare's Workers/Durable Objects/R2 platform (you're already on R2 for screenshots) is itself how a lot of "big companies" scale globally-distributed ingestion — that's a legitimate answer to "scale like a big company," not a smaller/cheaper substitute for one.

---

## Part 1 — What's actually causing today's errors (grounded in the current code, not guesses)

**Call pattern per connected agent, steady state**, all hitting the single `agent-api` function:

| Source | Action | Interval | Calls/min/agent |
|---|---|---|---|
| `_heartbeat_loop` | `check_status` | 60s (`HEARTBEAT_INTERVAL_SECONDS`) | 1 |
| `_shift_state_loop` | `get_config` | ≤60s ceiling | ~1 |
| `screenshot_capture.py` | `get_config` (independent refresh) + `presign-screenshot` + `screenshot` | 600s | ~0.3 |
| app-usage / AI-usage / live-view trackers (if enabled) | `check_app_usage`, `log_app_usage`, `check_ai_usage`, `log_ai_usage`, `check_live_view` | 300s | ~1 |

Baseline ≈ **2.2 calls/min/agent**; full feature set ≈ **3.2 calls/min/agent**. At 10K agents that's ~370-530 req/sec; at 100K it's ~3,700-5,300 req/sec; at 1M it's ~37,000-53,000 req/sec — and because every loop sleeps a fixed interval with **no jitter/staggering**, real traffic clumps hard at shift-start and after any outage (retry-queue drains from thousands of agents at once), spiking well above the average.

**Why `agent-api` itself is expensive per call, independent of volume:**
- Confirmed today at [`agent-api/index.ts:186`](workday-insight-main/supabase/functions/agent-api/index.ts#L186): `.eq("key", "agent_api_key")` — **still no `company_id` filter**, exactly the Bug #11 / SCALING_PLAN Phase-2-item-3 issue. This isn't just the security problem POSSIBLE_BUGS.md flagged (one tenant's key working against another's data path) — every single invocation does an unscoped, uncached lookup against a shared global row.
- `get_config` alone chains ~8-9 sequential Postgres round trips (settings → profile → company → agent_release/history → shift → holidays → `agent_commands` claim-update → per-command R2 presign). Every action switch also does the `agent_heartbeats` upsert (except `get_break_types`/`get_config`, per `HEARTBEAT_SKIP`). Sequential, not batched or parallelized.
- On the admin side, `useMonitoring.ts` fires **9 parallel queries every 30 seconds per open browser tab** against tables that only recently got indexes.

By Little's Law, concurrency ≈ arrival rate × duration. A multi-round-trip ~200-500ms function invocation concentrates far more concurrent Postgres connections than a single fast upsert would — this, not a hard "Edge Function limit" in the abstract, is almost certainly what's tipping you over on Pro.

---

## Part 2 — Status check against the plan you already wrote

| Phase | Status | Evidence |
|---|---|---|
| **1 — Stop the bleeding** (60s heartbeat, drop realtime, add indexes, upgrade plan) | ✅ Done | `HEARTBEAT_INTERVAL_SECONDS=60` in `agent/config.py`; migration `20260513120100_drop_activity_logs_from_realtime.sql`; migration `20260513120000_add_hot_table_indexes.sql`; both landed in the same commit as SCALING_PLAN.md itself |
| **2 — Multi-tenant safety** (per-company `app_settings`, per-tenant API key, RLS fixes, hardcoded superadmin password) | ❌ Not done | Global key lookup still live at `agent-api/index.ts:186` today, 3.5 months later |
| **3 — Offload hot path to Cloudflare Workers/KV/D1** | ❌ Not started | No `cloudflare/` directory, no `wrangler.toml` anywhere in the repo |
| **4 — Reliability basics** (cron alerts, R2 lifecycle, observability) | Partial/unknown | Not re-audited this pass |
| **5 — Billing enforcement** | Partial/unknown | Not re-audited this pass |

**This is the headline finding: the plan that fixes today's exact symptom already exists and is two-thirds unbuilt.** Before evaluating a bigger platform migration, it's worth understanding why Phase 3 didn't ship — team bandwidth, it seemed too small relative to the "migrate everything" ambition, or something else — because that same constraint will apply to whatever comes next.

**⚠️ Caveat on this finding:** this local git clone has previously been confirmed running *behind* the Lovable-deployed production code (it was once missing an entire payroll subsystem that existed live). The "Phase 2 unfixed" conclusion above is based on reading the local `agent-api/index.ts` — if the deployed version has since been patched directly through Lovable without that change landing back in this repo, the finding could be stale. **Verify against the actual deployed `agent-api` function (or Supabase logs) before treating this as confirmed**, and if it turns out already fixed in production, pull that change back into git so this stops drifting.

---

## Part 3 — Supabase Edge Function limits, precisely (so "exceeded" means something concrete)

- **CPU time: 2 seconds/request** (actual CPU, not wall clock) — the limit most teams hit first, and it's not a plan-tier setting.
- **Wall-clock duration:** 150s (Free) / 400s (paid); separate 150s idle timeout before a 504.
- **Memory:** 256MB per isolate.
- Supabase does **not publish a hard "concurrent executions" number** the way AWS Lambda does — it autoscales a Deno-isolate pool per region. The commonly-reported failure mode at your traffic shape is **Postgres "too many connections"** once enough concurrent isolates each open a connection, not a documented Edge Function ceiling. Supabase's own answer to this is **Supavisor** (their pooler; benchmarked to ~1M pooled connections across a 20-node cluster in transaction mode).
- **Practical read:** at low-thousands of req/sec, you are not near a genuine platform ceiling on either Supabase Edge Functions or Postgres-via-pooler. What you're hitting is almost certainly the unscoped-lookup + multi-round-trip cost per invocation described in Part 1, compounded by connection-pool pressure that Supavisor exists specifically to solve.

---

## Part 4 — What "scale like a big company, to millions" actually requires

The generic shape every high-frequency-telemetry product converges on (Datadog/New Relic agents, RMM tools, IoT fleets, and — closer to home — employee-monitoring competitors like Hubstaff/ActivTrak):

- **Stateless, horizontally-autoscaled ingestion tier** behind a load balancer — no per-instance state, so any instance takes any request.
- **A queue/buffer between ingestion and durable storage** (Kafka/Kinesis/SQS/NATS/Cloudflare Queues/Redis Streams) — ingestion ACKs in milliseconds even if the DB is momentarily slow; the queue absorbs bursts and enables batching.
- **Batched, async DB writers** — one worker writing 100s of rows per statement instead of one connection per event. This is what actually fixes connection-pool exhaustion, more than any platform switch does.
- **Time-series-friendly storage** for heartbeats/activity (partitioned Postgres, or Timescale/ClickHouse) once row counts get into the hundreds of millions.
- **Redis or equivalent** for "is this agent online right now" — shouldn't cost a Postgres query per admin-dashboard refresh.
- **Read replicas** isolating the admin-panel/reporting path from the ingestion write path.

### Migration target options

| Option | What changes for the agent/panel | Fits | Ops burden for a 1-2 eng team |
|---|---|---|---|
| **(a) Extend the existing Cloudflare plan** (Workers ingest already designed in SCALING_PLAN Phase 3, add Durable Objects + Queues as you outgrow KV/D1) | Agent: new ingest URL for heartbeat/activity only, same JSON shape. Panel: live-status reads from Worker instead of Postgres. Rare events (punch in/out, screenshots) stay on Supabase exactly as today. | 10K → hundreds of K comfortably; Durable Objects + Queues extend this well past 1M since that's Cloudflare's own global-scale primitive | **Low** — already on Cloudflare for R2, team already knows the Worker model from the existing plan, no new vendor |
| **(b) Dedicated always-on service (Fastify/Go) + Supavisor, Postgres stays Supabase** | Agent: new host, same protocol. Panel: unchanged. | 10K-100K | Low — one service on Fly.io/Render/Fargate, no Kubernetes |
| **(c) Full AWS rebuild** (ALB/API GW + Fargate/Lambda, Aurora, SQS, ElastiCache) | Agent + panel both need real backend rewrites | Scales past 1M comfortably | **High** — VPC/IAM plumbing, RDS Proxy, a team that's currently Deno/Python-only needs real AWS ops depth |
| **(d) GCP** (Cloud Run + Pub/Sub + Cloud SQL/AlloyDB) | Similar to (c) | Scales past 1M | Medium-high, no existing GCP footprint today |
| **(e) Neon/Timescale/Citus + small custom API** | Targets the DB specifically, not the whole stack | Useful if profiling shows the DB itself (not the edge function) is the actual bottleneck | Medium |

**Assumption flagged:** the "million users" framing conflates two very different numbers — million *concurrently-connected agents* (the hard one, discussed above) vs million *total registered employee accounts across all tenants over time* (much easier — most won't be online simultaneously). Which one is the real target changes the urgency of options (c)/(d) substantially; worth confirming with whoever set that target.

---

## Part 5 — Recommendation

1. **Finish Phase 2 first, regardless of what you decide about infrastructure.** The global `agent_api_key`/`app_settings` issue is a live cross-tenant blast-radius and correctness problem today, independent of scale — fix it before adding more traffic to the current shape, not after.
2. **Ship Phase 3 as originally designed (Cloudflare Workers/KV/D1 ingest for heartbeat + activity)** — this is the fix that directly addresses today's "edge function exceeded" symptom, was already scoped at ~2 weeks for 1-2 engineers, and doesn't require picking a whole new cloud platform.
3. **Treat options (c)/(d) — a full AWS/GCP/Kafka/Kubernetes rebuild — as a decision to revisit once you're actually provisioning for real traffic in the hundreds of thousands of concurrent agents**, not now. At current apparent scale (SCALING_PLAN.md cites ~10 deployed users when it was written; POSSIBLE_BUGS.md's case studies reference a single tenant), building AWS-scale infrastructure now would mean carrying Kubernetes/Kafka ops overhead — with a 1-2 engineer team — for load that doesn't exist yet. This mirrors what the existing plan already concluded; nothing in this pass changes that conclusion, it just extends the ceiling: Cloudflare's own primitives (Durable Objects, Queues) can plausibly carry you from "10K" to "millions" without ever needing to leave the Cloudflare+Supabase pairing you already have partial buy-in on.
4. **Open questions only you can answer**, which would change this recommendation:
   - What's the actual current tenant / concurrently-connected-agent count today, and what's the realistic 6-12 month number — is "millions" the near-term target or the eventual aspiration?
   - Is engineering capacity still 1-2 people, or has that grown alongside the ambition?
   - Does "million users" mean concurrently-connected agents, or total registered employees across all tenants over the product's lifetime?
