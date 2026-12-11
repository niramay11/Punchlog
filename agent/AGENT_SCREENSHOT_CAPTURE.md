# Agent Screenshot Capture — Design Doc

**Status:** Design approved, implementation pending
**Owner:** Niramay
**Last updated:** 2026-04-21

---

## 1. Goal

Add periodic screenshot capture to the Windows agent and make captured frames viewable from the admin panel. System must operate cleanly at a target of **10,000 concurrent employees across multiple tenant companies**, with per-tenant configuration and defensible retention.

---

## 2. Scope and non-goals

**In scope**
- Agent-side capture while punched in AND actively working
- Direct upload to object storage from the agent (not proxied through an edge function)
- Per-tenant interval and retention configuration
- Storage lifecycle enforcement for retention
- Metadata queryable by existing admin panel (timesheet, employee profile, live monitor)
- Observability on capture + upload pipeline
- Audit logging of admin views
- Employee-triggerable privacy pause (15 min)

**Out of scope (for v1)**
- OCR / text extraction
- Automated PII redaction / face blurring
- Video / screen recording
- Screenshots of remote employees via RDP session (captures host screen only)
- EU-region buckets and GDPR-specific machinery (design must not paint us into a corner, but active work is India-only)

---

## 3. Target scale and math

| Metric | Value |
|---|---|
| Employees (target) | 10,000 |
| Active workday per employee | ~8 h |
| Shots per active hour | 6 (interval = 10 min) |
| Effective shots/day/employee | ~40 (accounting for idle/breaks) |
| **Total shots/day** | **~400,000** |
| JPEG size (full, 1280px, q=70) | ~80 KB |
| JPEG size (thumb, 240px, q=60) | ~6 KB |
| Ingress/day | ~34 GB |
| 30-day storage | ~1 TB |
| Write ops/month | ~12M (24M incl. thumbs) |
| Peak upload burst | 50–100 req/sec (shift starts) |

---

## 4. Architecture

### 4.1 High-level flow

```
┌──────────────────────────┐
│ Employee PC (Agent)      │
│                          │
│  mss → PIL               │
│    ├→ full.jpg (1280px)  │
│    └→ thumb.jpg (240px)  │
│                          │
└─────┬───────────┬────────┘
      │           │
      │(1) presign request
      ▼           │
┌──────────────────────────┐        ┌───────────────────────┐
│ Supabase Edge Function   │        │ Cloudflare R2 (APAC)  │
│  presign-screenshot      │        │ bucket: timetrack-    │
│                          │        │ screenshots           │
│  • validates JWT         │        │                       │
│  • rate-limits per agent │        │ key layout:           │
│  • builds R2 keys        │        │  {tenant_id}/         │
│  • returns 2 URLs        │        │    {user_id}/         │
│                          │        │      {yyyy-mm-dd}/    │
└──────────────────────────┘        │        {id}.jpg       │
            │                        │        {id}_thumb.jpg │
            │(2) signed PUT URLs     │                       │
            ▼                        │ lifecycle: per-prefix │
┌──────────────────────────┐        │ retention rule        │
│ Agent PUTs bytes direct  │──(3)──▶│                       │
└─────┬────────────────────┘        └───────────────────────┘
      │(4) metadata row
      ▼
┌──────────────────────────┐
│ Supabase Postgres        │
│  screenshots table       │
│  + RLS (tenant-scoped)   │
└──────────────────────────┘

Admin Panel (Lovable) viewing path:
  SELECT screenshots → for each row call /sign-screenshot-view
  → returns short-lived R2 GET URL → <img src="...">
  → Cloudflare CDN serves the image
```

### 4.2 Why presigned URLs (not proxy through edge function)

The current `screenshot` action in `workday-insight-main/supabase/functions/agent-api/index.ts:365` accepts a base64 PNG and uploads it to Supabase Storage. At 10k employees this means:

- Edge function receives ~14 requests/sec of ~80 KB (base64-inflated to ~110 KB) of body data
- Deno edge functions pay for CPU time per request — proxying bytes is wasted compute
- Supabase Storage egress is $0.09/GB — admins viewing 1k screenshots/day per tenant adds up

Presigned URLs let the agent talk directly to R2. The edge function only handles small JSON requests (presign, metadata, sign-view). Canonical shape for this kind of workload.

---

## 5. Storage choice

**Cloudflare R2 (APAC region hint), S3-compatible API.**

| Criterion | R2 | AWS S3 Mumbai + CloudFront |
|---|---|---|
| Storage $/GB/mo | $0.015 | $0.023 |
| Egress | **$0** | $0.09/GB (free 1 GB/mo) |
| PUT ops / 1M | $4.50 | $5.00 |
| India latency | Good (APAC POPs) | Excellent (ap-south-1) |
| S3 compatibility | Yes | Native |
| Data physically in India | No (APAC region) | Yes |

**Decision:** R2 now. If an enterprise customer demands "data physically in India" (some BFSI / govt will), add S3 Mumbai as an opt-in per-tenant override. Do not pre-build that path — YAGNI.

**R2 configuration**
- Bucket: `timetrack-screenshots` (single bucket, tenant isolation via key prefix)
- Location hint: `apac`
- Public access: **disabled** — all reads via signed URLs
- CORS: allow `PUT` from `*` (agent presigned PUTs don't care about origin), `GET` from admin panel origin only
- Encryption at rest: R2 default (enabled)

**Credentials**
- One R2 API token scoped to this bucket only, stored as Supabase edge-function secrets:
  - `R2_ACCOUNT_ID`
  - `R2_ACCESS_KEY_ID`
  - `R2_SECRET_ACCESS_KEY`
  - `R2_BUCKET`
  - `R2_ENDPOINT` (e.g. `https://{account_id}.r2.cloudflarestorage.com`)

---

## 6. Tenancy model

Every screenshot row carries `company_id` (tenant) and every R2 key is prefixed with `company_id`. RLS enforces that admins only see their tenant's rows.

**Tenancy gaps to close before launch**
- `app_settings` in the current DB is **global**, not per-tenant. `screenshot_interval_minutes` and `screenshot_retention_days` must move to or duplicate into a per-tenant settings table (`company_settings` with `company_id` PK).
- `profiles.company_id` already exists (confirmed via `get_break_types` handler) — use it as the tenant pointer everywhere.

---

## 7. Database changes

### 7.1 `company_settings` (new or migration of `app_settings`)

```sql
CREATE TABLE company_settings (
  company_id              uuid PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
  idle_threshold_minutes  int NOT NULL DEFAULT 10,
  screenshot_interval_min int NOT NULL DEFAULT 10
    CHECK (screenshot_interval_min >= 0 AND screenshot_interval_min <= 60),
  screenshot_retention_days int NOT NULL DEFAULT 30
    CHECK (screenshot_retention_days IN (7, 14, 30, 60, 90)),
  shift_start_time        time,
  shift_end_time          time,
  expected_hours_per_day  numeric(4,2),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
```

RLS: admins of a company can SELECT/UPDATE their own row only.

### 7.2 `screenshots` table additions

Existing columns assumed: `id`, `user_id`, `attendance_id`, `image_url`, `source`, `created_at`.

Add:

```sql
ALTER TABLE screenshots
  ADD COLUMN company_id  uuid NOT NULL REFERENCES companies(id),
  ADD COLUMN r2_key      text NOT NULL,
  ADD COLUMN thumb_key   text NOT NULL,
  ADD COLUMN bytes       int,
  ADD COLUMN width       int,
  ADD COLUMN height      int,
  ADD COLUMN captured_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX idx_screenshots_company_user_time
  ON screenshots (company_id, user_id, captured_at DESC);

CREATE INDEX idx_screenshots_attendance
  ON screenshots (attendance_id, captured_at DESC);
```

`image_url` is deprecated — keep for backwards compat during rollout, then drop. Frontend should read via new sign-view endpoint.

### 7.3 `screenshot_audit_log` (new)

```sql
CREATE TABLE screenshot_audit_log (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  viewer_user_id uuid NOT NULL REFERENCES auth.users(id),
  screenshot_id  uuid NOT NULL REFERENCES screenshots(id),
  viewed_at      timestamptz NOT NULL DEFAULT now(),
  ip_address     inet,
  user_agent     text
);
```

Every admin view is recorded (required for compliance).

### 7.4 `agent_privacy_pauses` (new)

```sql
CREATE TABLE agent_privacy_pauses (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES auth.users(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  ends_at    timestamptz NOT NULL,
  reason     text
);
```

Agent checks for an active pause before capturing; admin can see pauses on employee timeline (no secret skips).

---

## 8. Edge functions

### 8.1 `presign-screenshot` (new)

**Request:**
```json
POST /functions/v1/presign-screenshot
Authorization: Bearer <agent_api_key>
{ "user_id": "<uuid>", "hostname": "...", "agent_version": "..." }
```

**Behavior:**
1. Validate agent API key (same as current `agent-api`)
2. Look up `profiles.company_id` for `user_id`
3. Check `company_settings.screenshot_interval_min > 0` — if 0, return `{ disabled: true }`
4. Check no active `agent_privacy_pauses` row for user — if active, return `{ paused: true, ends_at }`
5. Rate-limit: reject if this user has requested >20 presigns in the last 5 min (Redis / in-memory with a Deno KV store)
6. Generate a screenshot UUID server-side
7. Build keys:
   - full: `{company_id}/{user_id}/{yyyy-mm-dd}/{id}.jpg`
   - thumb: `{company_id}/{user_id}/{yyyy-mm-dd}/{id}_thumb.jpg`
8. Create two 5-minute presigned PUT URLs against R2 using AWS Signature V4
9. Return:

```json
{
  "success": true,
  "data": {
    "screenshot_id": "...",
    "full": { "url": "...", "key": "...", "headers": { "Content-Type": "image/jpeg" } },
    "thumb": { "url": "...", "key": "...", "headers": { "Content-Type": "image/jpeg" } },
    "expires_in": 300
  }
}
```

### 8.2 `agent-api` — new action `record_screenshot`

Replaces the existing `screenshot` action (which accepted base64 and uploaded). The new action only writes the metadata row after the agent has successfully PUT both keys to R2.

```json
{
  "action": "record_screenshot",
  "user_id": "<uuid>",
  "data": {
    "screenshot_id": "...",
    "r2_key": "...",
    "thumb_key": "...",
    "bytes": 81234,
    "width": 1280,
    "height": 720,
    "captured_at": "2026-04-21T10:30:00Z"
  }
}
```

Handler:
- Resolve `company_id` from profile
- Resolve `attendance_id` from active session
- Insert into `screenshots`
- Log in `activity_logs` (optional — noisy at 400k/day; consider sampling or skipping)

Add `"record_screenshot"` to `RETRYABLE_ACTIONS` in `agent/services/supabase_client.py:25` so metadata writes survive network blips.

### 8.3 `sign-screenshot-view` (new, admin-facing)

**Request:** `POST /functions/v1/sign-screenshot-view` (called by admin panel with user session JWT)
```json
{ "screenshot_id": "...", "variant": "full" | "thumb" }
```

**Behavior:**
1. Authenticate via Supabase user JWT (not agent key)
2. Verify the caller's profile's `company_id` matches the screenshot's `company_id` (defense in depth on top of RLS)
3. Generate 60-second presigned R2 GET URL
4. Insert `screenshot_audit_log` row
5. Return `{ url, expires_in: 60 }`

---

## 9. Agent changes

### 9.1 New: `agent/core/screenshot_capture.py`

```python
from typing import Tuple, Optional
import io
import mss
from PIL import Image

def capture_variants(
    full_width: int = 1280,
    thumb_width: int = 240,
    full_quality: int = 70,
    thumb_quality: int = 60,
) -> Optional[Tuple[bytes, bytes, int, int]]:
    """
    Grab the virtual screen (all monitors), return (full_jpeg, thumb_jpeg, width, height).
    Returns None on failure.
    """
    with mss.mss() as sct:
        raw = sct.grab(sct.monitors[0])          # all monitors, packed
        img = Image.frombytes("RGB", raw.size, raw.rgb)

    w, h = img.size
    full = img.copy()
    if w > full_width:
        full.thumbnail((full_width, full_width * h // w))
    full_buf = io.BytesIO()
    full.save(full_buf, format="JPEG", quality=full_quality, optimize=True)

    thumb = img.copy()
    if w > thumb_width:
        thumb.thumbnail((thumb_width, thumb_width * h // w))
    thumb_buf = io.BytesIO()
    thumb.save(thumb_buf, format="JPEG", quality=thumb_quality, optimize=True)

    return full_buf.getvalue(), thumb_buf.getvalue(), w, h
```

**Why pre-thumb on the client** — cuts admin-panel list-view egress ~95% and offloads CPU from the server. Even at 10k agents the CPU cost is trivially distributed.

### 9.2 `agent/services/supabase_client.py`

Add:
- `get_screenshot_presigned_urls() -> Optional[dict]` — calls `presign-screenshot`
- `upload_to_presigned(url: str, content: bytes, content_type: str) -> bool` — HTTP PUT with timeout=30s
- `record_screenshot(screenshot_id, r2_key, thumb_key, bytes, width, height, captured_at) -> bool`
- Add `"record_screenshot"` to `RETRYABLE_ACTIONS`

### 9.3 `agent/config.py`

```python
SCREENSHOT_ENABLED         = True
SCREENSHOT_INTERVAL_SECONDS = 600     # overridden by server config
SCREENSHOT_FULL_WIDTH       = 1280
SCREENSHOT_THUMB_WIDTH      = 240
SCREENSHOT_FULL_QUALITY     = 70
SCREENSHOT_THUMB_QUALITY    = 60
SCREENSHOT_JITTER_PERCENT   = 10      # ±10% of interval to spread 10k agents
SCREENSHOT_UPLOAD_TIMEOUT_S = 30
```

### 9.4 `agent/main.py`

- In `run()`, read `screenshot_interval_seconds` from `get_config()` (already wired in `workday-insight-main/supabase/functions/agent-api/index.ts:103`), assign to `config.SCREENSHOT_INTERVAL_SECONDS`, set `SCREENSHOT_ENABLED = False` if interval ≤ 0.
- Start `_screenshot_thread` after `_activity_log_thread` in `agent/main.py:173`.
- New method:

```python
def _screenshot_loop(self):
    import random
    from core.screenshot_capture import capture_variants
    from datetime import datetime, timezone

    while self._running:
        interval = config.SCREENSHOT_INTERVAL_SECONDS
        jitter = random.uniform(-config.SCREENSHOT_JITTER_PERCENT/100,
                                 config.SCREENSHOT_JITTER_PERCENT/100)
        time.sleep(max(60, interval * (1 + jitter)))

        if not config.SCREENSHOT_ENABLED:                    continue
        if not self._session_manager.is_active:              continue
        if self._idle_handling:                              continue
        if self._activity_monitor.is_idle:                   continue

        presign = self._supabase.get_screenshot_presigned_urls()
        if not presign or presign.get("disabled") or presign.get("paused"):
            continue

        try:
            full_jpg, thumb_jpg, w, h = capture_variants(
                full_width=config.SCREENSHOT_FULL_WIDTH,
                thumb_width=config.SCREENSHOT_THUMB_WIDTH,
                full_quality=config.SCREENSHOT_FULL_QUALITY,
                thumb_quality=config.SCREENSHOT_THUMB_QUALITY,
            )
        except Exception as e:
            logger.warning(f"Capture failed: {e}")
            continue

        ok_full  = self._supabase.upload_to_presigned(presign["full"]["url"],  full_jpg,  "image/jpeg")
        ok_thumb = self._supabase.upload_to_presigned(presign["thumb"]["url"], thumb_jpg, "image/jpeg")
        if not (ok_full and ok_thumb):
            logger.warning("Screenshot upload failed — skipping metadata write")
            continue

        self._supabase.record_screenshot(
            screenshot_id=presign["screenshot_id"],
            r2_key=presign["full"]["key"],
            thumb_key=presign["thumb"]["key"],
            bytes=len(full_jpg),
            width=w, height=h,
            captured_at=datetime.now(timezone.utc).isoformat(),
        )
```

### 9.5 `agent/services/retry_queue.py`

Cap `record_screenshot` entries at 20 (FIFO eviction) so a long outage can't fill disk unboundedly. Other action types are never evicted.

### 9.6 `agent/services/mock_supabase.py`

Add no-op `get_screenshot_presigned_urls()`, `upload_to_presigned()`, `record_screenshot()` for `TEST_MODE`.

### 9.7 `agent/requirements.txt`

```
mss>=9.0.1
Pillow>=10.0.0
```

### 9.8 `agent/TimeTrackAgent.spec`

Add to `hiddenimports`:
```python
'mss', 'mss.windows', 'PIL', 'PIL.Image'
```

---

## 10. Admin panel (Lovable) changes

1. **Settings page** — make the existing "Screenshot Interval (minutes)" field active; add a "Retention" dropdown with values `[7, 14, 30, 60, 90]`. Both bind to `company_settings`.
2. **Screenshot viewer** — switch image src resolution from the deprecated `image_url` column to calling `sign-screenshot-view` per row. Use `thumb` variant in list contexts (timeline, live monitor grid), `full` on click/expand.
3. **Privacy pause UI** (optional for v1, high-leverage for employee trust) — employee-visible button in tray menu → calls an agent-api action that inserts into `agent_privacy_pauses`. Admin sees privacy pauses on the timeline.

---

## 11. Retention — R2 lifecycle rules

R2 supports lifecycle rules keyed by prefix. Create one rule per tenant:

```json
{
  "rules": [
    {
      "id": "retention-{company_id}",
      "prefix": "{company_id}/",
      "expiration": { "days": 30 }
    }
  ]
}
```

Managed by a small edge function `update-retention-policy` triggered when `company_settings.screenshot_retention_days` changes. Calls the R2 API to upsert the rule.

Fallback: if R2 lifecycle update fails, a nightly `verify-retention` job checks and recreates missing rules.

---

## 12. Observability

Emit from the agent (via a lightweight metrics endpoint or Supabase `agent_metrics` table):

- `screenshot_attempts_total`
- `screenshot_upload_success_total`
- `screenshot_upload_fail_total{reason}`
- `screenshot_upload_duration_ms_p50/p95/p99`
- `retry_queue_depth_current`

At 10k agents you will not notice a silent 2% failure rate without this. Build a simple admin-side dashboard showing per-tenant: uploads/hr, success rate, p95 latency, active agents.

---

## 13. Security and compliance

- **R2 credentials** never on the agent; only on edge functions.
- **Presigned URLs** scoped to a single object key, 5-min TTL.
- **Per-agent API keys**: rotate current shared `agent_api_key` scheme to per-agent JWTs before launch (`profiles.agent_key` column + issued once at install). Out of scope for this doc but needed for 10k-scale security. Track as follow-up.
- **Bucket public access off.** All reads signed.
- **Audit log** on every admin view.
- **DPDP Act 2023 (India):**
  - Purpose limitation: screenshots only used for productivity monitoring, stated in consent UX.
  - Retention caps (7–90 days) encoded in schema, cannot be bypassed.
  - Deletion API: an admin → contact support → triggers deletion of a user's screenshots from R2 + DB. Simple script for v1; self-service later.
- **Employee consent UX:** install flow shows clear notice. Tray menu shows "Privacy pause" + "When am I being captured" info.

---

## 14. Cost projection

| Item | At 10k, 30d retention |
|---|---|
| R2 storage | ~$15/mo |
| R2 PUT ops (24M/mo) | ~$108/mo |
| R2 egress | $0 |
| Supabase Pro | $25/mo |
| Edge function invocations | included in Pro tier initially |
| **Total** | **~$150/mo** (~$0.015/employee/mo) |

Room to grow: 3× tenants, same architecture, ~$400/mo.

---

## 15. Rollout plan

1. **Infra** — create R2 bucket, API token, store secrets, set CORS.
2. **DB migrations** — `company_settings`, `screenshots` columns, `screenshot_audit_log`, `agent_privacy_pauses`, RLS policies. Ship behind a feature flag read from `company_settings`.
3. **Edge functions** — deploy `presign-screenshot`, `sign-screenshot-view`, new `record_screenshot` action. Keep old `screenshot` action running in parallel for backwards compat.
4. **Agent** — build, run in `TEST_MODE` with `SCREENSHOT_INTERVAL_SECONDS = 15`, verify round-trip locally.
5. **Internal pilot** — 10 agents on team PCs for 1 week. Watch metrics dashboard for failure modes.
6. **Single tenant pilot** — enable for one real customer (interval=10 min, retention=30 d). 2-week soak.
7. **Frontend switchover** — admin panel reads via new sign-view endpoint; drop `image_url`.
8. **GA** — enable per tenant through admin Settings. Old `screenshot` action in `agent-api` removed.
9. **Deletion API** — add before onboarding second tenant.

---

## 16. Verification checklist

- [ ] Full-res JPEG is 60–150 KB, thumb is 3–10 KB
- [ ] Multi-monitor capture includes all displays
- [ ] No capture while idle, while break dialog open, while punched out
- [ ] No capture when `screenshot_interval_min = 0` for tenant
- [ ] No capture during active `agent_privacy_pauses` entry
- [ ] Presign endpoint rate-limits to 20/5min per user
- [ ] Agent survives 10-min network outage (retry queue flushes on reconnect, capped at 20 screenshot entries)
- [ ] Admin panel: list view loads thumbs, click loads full
- [ ] Audit log row created on every admin view
- [ ] Retention: manually age a row >N days, confirm R2 lifecycle purges it and metadata row is cleaned
- [ ] Tenant isolation: Tenant A admin cannot sign-view a Tenant B screenshot even with a stolen screenshot_id
- [ ] 100-agent load test sustained for 1 hour shows <1% upload failure rate

---

## 17. Follow-up work (tracked, not in this doc)

- Per-agent JWT rotation (replace shared `agent_api_key`)
- Self-service deletion API for DPDP subject requests
- EU-region bucket path when we expand beyond India
- S3 Mumbai opt-in for BFSI/govt customers who require data physically in India
- Thumbnail smart cropping to focus on the active window
- OCR / PII redaction as a Pro-tier feature
