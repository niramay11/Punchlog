# Possible Bugs — PunchLog

Running catalogue of bugs identified during log review on 2026-04-22. Scope: agent + backend + admin panel. Each bug includes evidence from real logs / DB rows where available.

## Summary

| # | Bug | Severity | Status | Where |
|---|---|---|---|---|
| 1 | Stale-session `punch_out` stamped with `now()` | High | Theoretical — not triggered in Unnati's case but latent | `agent/core/session_manager.py` |
| 2 | `idle_end` overtakes `idle_start` in retry queue → fake multi-hour breaks | High | **Confirmed in logs** | `agent/services/retry_queue.py` |
| 3 | Retry queue retries permanent 4xx failures forever | Medium | **Confirmed in logs** | `agent/services/retry_queue.py` |
| 5 | Ghost session from shutdown race (punch_in succeeds, punch_out killed) | High | **Confirmed (Unnati 957f2291)** | `agent/core/session_manager.py`, `workday-insight-main/supabase/functions/agent-api/index.ts` |
| 6 | `check-alerts` auto-close uses `setHours()` in UTC instead of company TZ | High | **Confirmed (Unnati 8:30 AM)** | `workday-insight-main/supabase/functions/check-alerts/index.ts:68` |
| 7 | Frontend merges multiple attendance rows per date + filters breaks by IST date | High | **Confirmed** | `workday-insight-main/src/components/TimesheetWeekView.tsx`, related hooks |
| 8 | Break "reason" accepts arbitrary free-text | Low | Confirmed | Break dialog / server accepting |
| 9 | Idle timeout config inconsistent across sessions (60s vs 600s) | Low | Observed | Server-side config path |
| 10 | Agent log timestamps use machine local timezone | Low | Confirmed | `agent/main.py` logging setup |
| 11 | `app_settings` is shared globally across tenants despite having a `company_id` column | High | **Confirmed** | `app_settings` schema, `useSettings.ts`, `agent-api/index.ts` |
| 12 | `screenshots` RLS policies don't scope by `company_id` — cross-tenant read possible via direct PostgREST | High | **Confirmed** | `screenshots` RLS policies |

---

## Bug 1 — Stale-session punch-out uses `now()`, not last-activity time

**Severity:** High
**Status:** Theoretical — discovered while reading code; not what caused Unnati's 8:30 AM, but still latent.

### Behavior

When a new agent session starts after an unclean prior shutdown (PC sleep, crash, hibernate), it calls `punch_out(reason="stale_session_cleanup")` to close the dangling session. The server stamps that punch-out with the **current time** — not the time the employee actually stopped working.

### Evidence

Path in code: [`agent/core/session_manager.py:62`](agent/core/session_manager.py#L62)

```python
self._supabase.punch_out(reason="stale_session_cleanup")
```

No timestamp is passed — server defaults to `now()`.

### Impact

Employee sleeps laptop at 11 PM. Opens it next morning at 9 AM. System records them as "working" until 9 AM the next day.

### Fix direction

When `reason == "stale_session_cleanup"`, server should clamp `punch_out` to `max(last_heartbeat, last_activity_log_timestamp)` for that user's attendance row — never use `now()`.

---

## Bug 2 — `idle_end` can overtake queued `idle_start` → fake multi-hour breaks

**Severity:** High
**Status:** Confirmed — produced a fake 5h 14m "Tea/Coffee Break" in production.

### Behavior

When the agent tries to send `idle_start` while offline, the call is queued for retry. But if the user returns quickly and the agent then sends `idle_end` directly (network happens to be available in that instant), `idle_end` arrives at the server **before** the queued `idle_start` is flushed. The server gets them out of order. The retry-queued `idle_start` eventually lands and sits as an orphan. The next real `idle_end` pairs with it and produces a bogus multi-hour duration.

### Evidence

From `agent.log (1).txt`:

```
02:13:49 ERROR idle_start — urlopen error (network offline) → queued
02:14:25 Break reason selected: Tea/Coffee Break 2
02:14:25 Idle end logged, duration: 313.87 min   ← should be ~1 minute
```

313.87 min ≈ 5h 14m of fictitious break time.

### Impact

Payroll-facing data corruption. Over-reports break time → under-reports worked hours.

### Fix direction

Option A: Enforce strict FIFO in the retry queue and block inline sends of `idle_end` while a prior `idle_start` is still queued for the same session.

Option B (server-side): Reject `idle_end` if no open `idle` exists for the session (some server logic already does this for breaks) — agent then re-queues `idle_end` behind the `idle_start`.

---

## Bug 3 — Retry queue retries permanent 4xx failures forever

**Severity:** Medium
**Status:** Confirmed.

### Behavior

The retry queue treats every failed API call as transient. A 400 "No active attendance session" is terminal — no amount of retrying will succeed — but the queue keeps retrying every minute until the agent restarts or the queue file is manually cleared.

### Evidence

From `agent.log (1).txt`, same `idle_start` item:

```
18:06:48 400 - {"error":"No active attendance session"}
18:07:49 400 - {"error":"No active attendance session"}
18:08:50 400 - {"error":"No active attendance session"}
… continues for hours
```

### Impact

Wasted bandwidth, log noise, queue file growth. Not data-corrupting.

### Fix direction

In [`agent/services/retry_queue.py`](agent/services/retry_queue.py), distinguish retriable errors (5xx, network, 429) from terminal (other 4xx) and drop terminal failures to a dead-letter file after logging.

---

## Bug 5 — Ghost session from shutdown race

**Severity:** High
**Status:** Confirmed — this is the proximate cause of Unnati's duplicate attendance row.

### Behavior

If the agent starts while Windows is shutting down, this sequence happens in seconds:
1. Agent calls `punch_in` → server creates attendance row with `status='active'`
2. 1–3 seconds later, agent receives `WM_QUERYENDSESSION`
3. Agent calls `punch_out`, but the process is killed mid-request before the call completes
4. Attendance row is left orphan in `status='active'` with no `punch_out`

### Evidence

Unnati's DB rows on 2026-04-21/22:

| id | punch_in IST | punch_out IST | total_hours | notes |
|---|---|---|---|---|
| `6676de88` | 18:12:16 Tue | **03:04:53 Wed** (clean shutdown) | 8.88 | The real shift |
| `957f2291` | **03:05:03 Wed** | 08:30:00 Wed (auto-close) | 5.42 | Ghost session — 1s after the clean close |
| `52de9ce4` | 17:30 Wed | 17:34 Wed | 0.06 | 3-minute session (probably another race) |

Agent log excerpt:

```
17:34:53 WM_QUERYENDSESSION received — punching out preemptively
17:34:54 Punched out, reason: system_shutdown
17:35:01 TimeTrack Agent starting...        ← agent auto-restarted mid-shutdown
17:35:03 Punched in: attendance 957f2291    ← the ghost
17:35:04 WM_QUERYENDSESSION received        ← shutdown continues
17:35:04 Ending session (reason: system_shutdown)...
           (no "Punched out" line follows — process killed)
```

### Impact

- Every shutdown race creates an orphan attendance row
- The auto-close cron (Bug 6) then stamps it with a wrong timestamp
- The frontend (Bug 7) merges the ghost with the real shift, inflating gross hours

### Fix direction

Make `punch_in` idempotent on the server. In [`agent-api/index.ts`](workday-insight-main/supabase/functions/agent-api/index.ts), when handling `punch_in`, check if the same user has any attendance row whose `punch_in` or `punch_out` is within the last 60 seconds — if so, return that row's id instead of creating a new one.

---

## Bug 6 — `check-alerts` computes shift end in UTC instead of company timezone

**Severity:** High
**Status:** Confirmed — this is the proximate cause of Unnati's 8:30 AM punch-out stamp.

### Behavior

The auto-close edge function uses JavaScript `Date.setHours()` to compute each employee's shift end time. `setHours()` operates in the runtime's local timezone. Supabase edge functions run in **UTC**. Shift end times in the DB (e.g. `"03:00"`) are intended to be the **company's local time** (IST for all current tenants). So the computed shift end is off by the IST/UTC offset = 5h30m.

### Evidence

[`workday-insight-main/supabase/functions/check-alerts/index.ts:68`](workday-insight-main/supabase/functions/check-alerts/index.ts#L68):

```ts
shiftEnd.setHours(shiftEndHour, shiftEndMinute, 0, 0);
```

For Unnati (shift end configured as "03:00"):
- Intended: 03:00 IST
- Computed: 03:00 UTC = 08:30 IST
- Night-shift rollover adds +1 day → final shift_end = 08:30 IST **next day**

When the fallback cap fires (heartbeat predates punch_in for a ghost session), `punch_out` gets stamped at this wrong shift_end → exactly `08:30:00.000` IST.

### Impact

- All auto-closed sessions in India-based tenants get the wrong punch-out time when the fallback path fires
- Latent time bomb for any tenant in a timezone other than UTC

### Fix direction

Read the company's timezone (new `companies.timezone` column or hardcode `"Asia/Kolkata"` while single-region) and compute shift end explicitly in that TZ. Use a zone-aware date library (`date-fns-tz`, `Luxon`, or manual offset math) instead of `setHours`.

---

## Bug 7 — Frontend merges multiple attendance rows per day + filters breaks by IST date

**Severity:** High
**Status:** Confirmed.

### Behavior

#### 7a. Attendance row merging

When an employee has more than one attendance row on the same IST date (e.g. ghost session + real session), the timesheet view displays them as a single entry taking `MIN(punch_in)` and `MAX(punch_out)`. This hides the fact that they're separate rows and produces inflated gross hours.

#### 7b. Break date filtering

Breaks are fetched and displayed filtered by the IST date of the shift, not by `attendance_id`. For night-shift employees whose shift crosses midnight, breaks after 00:00 IST belong to "the next day" from the filter's point of view and vanish from the report.

### Evidence

Unnati's frontend display for Tue 21 Apr:

```
Punch In:      6:12 PM
Punch Out:     8:30 AM
Gross:         14h 17m
Effective:     12h 11m
Break Time:    2h 6m
Breaks shown:  8 (last one ends at 11:46 PM)
```

Actual DB + log reality:
- Two rows: `6676de88` (8.88h, 18:12→03:04) + `957f2291` (5.42h, 03:05→08:30, fake)
- Agent captured **11** breaks total for session `6676de88` — but 3 of them occur after midnight IST (00:18, 01:19, 02:31 IST) and don't show up.

### Impact

- Gross hours displayed = sum of real shift + ghost session = huge over-count
- Breaks after midnight missing from the report → effective hours over-reported
- Admins cannot trust the timesheet for night-shift staff

### Fix direction

- **7a:** Show each attendance row as its own line in the timesheet. If merging is desirable for UX, only merge rows within a small time window (< 5 min gap) AND flag clearly in the UI.
- **7b:** Fetch breaks by `attendance_id IN (merged_row_ids)` rather than filtering by calendar date.

Files likely involved: [`TimesheetWeekView.tsx`](workday-insight-main/src/components/TimesheetWeekView.tsx), [`TimesheetDayDetail.tsx`](workday-insight-main/src/components/TimesheetDayDetail.tsx), [`useAttendance.ts`](workday-insight-main/src/hooks/useAttendance.ts), [`useReportData.ts`](workday-insight-main/src/hooks/useReportData.ts).

---

## Minor observations

### Bug 8 — Break reason accepts arbitrary free-text

**Severity:** Low
**Evidence:** `agent.log (1).txt` — break reasons `"I was in discussion"`, `"xyz"`, `"n"`, `"Short break"` were accepted and stored, but only `"Extra Break"`, `"Lunch Break"`, `"Meeting"`, `"Personal Break"`, `"Tea/Coffee Break 1/2"`, `"Other"` are in the company's `break_types` table.

**Impact:** Breaks are tied to free-text rather than a `break_type_id`, which defeats the purpose of the break-types table (reporting, grouping, admin config).

**Fix direction:** Server-side validation — reject break submissions whose reason is not in the company's active break_types, OR treat non-matching reasons as `Other` with the user-supplied text stored separately.

### Bug 9 — Idle timeout config inconsistent across sessions

**Severity:** Low
**Evidence:** In `agent.log.txt`, one session received `Idle timeout from server: 600s` while a later session (same user, same machine) received `Idle timeout from server: 60s`. No config change would explain both values within the same shift.

**Impact:** Inconsistent idle detection behavior.

**Fix direction:** Investigate whether the server is reading from a per-user override, a cached stale config, or a debug flag.

### Bug 10 — Agent log timestamps use machine's local timezone

**Severity:** Low (debugging friction, not functional)
**Evidence:** Unnati's agent runs on a machine with system clock set to EDT (UTC-4). Her log timestamps are in EDT, but the frontend / DB are in IST. Offset is 9h 30m — enough to seriously confuse anyone reading logs without realising.

**Impact:** Significant debugging friction.

**Fix direction:** Force the agent logger to emit UTC timestamps:

```python
import time, logging
logging.Formatter.converter = time.gmtime
formatter = logging.Formatter("%(asctime)sZ [%(levelname)s] ...")
```

---

## Bug 11 — `app_settings` is shared globally across tenants

**Severity:** High
**Status:** Confirmed — settings are not per-company despite the schema implying they are.

### Behavior

Every tenant shares one row per setting key. If Company A's admin changes `idle_threshold_minutes` to 5, Company B's agents also start using 5 minutes on their next config fetch. Same for `screenshot_interval_minutes`, `shift_start_time`, `expected_hours_per_day`, and all other app-level settings.

### Evidence

Schema contradicts the per-company intent:

- [Initial migration line 95](workday-insight-main/supabase/migrations/20260224132043_037a3d75-947e-4558-8233-4b879031b83e.sql#L95) declares `key text UNIQUE NOT NULL` — a **global** UNIQUE on `key`.
- [Migration 20260321 line 50](workday-insight-main/supabase/migrations/20260321000000_add_companies_table.sql#L50) added `company_id` column but did **not** drop `UNIQUE(key)` or add `UNIQUE(company_id, key)`.
- [Migration 20260408 lines 10-25](workday-insight-main/supabase/migrations/20260408000000_shift_config_and_effective_hours.sql#L10-L25) tries to INSERT per-company `shift_start_time`/`shift_end_time` rows — this would collide with the global `UNIQUE(key)` on any tenant after the first.

Application code also ignores `company_id`:

- [`src/hooks/useSettings.ts:10`](workday-insight-main/src/hooks/useSettings.ts#L10): `supabase.from("app_settings").select("*")` — no company filter on read.
- [`src/hooks/useSettings.ts:22-23`](workday-insight-main/src/hooks/useSettings.ts#L22-L23): `update({ value }).eq("key", key)` — no company filter on write, so an admin's update writes to every row with that key.
- [`supabase/functions/agent-api/index.ts:92`](workday-insight-main/supabase/functions/agent-api/index.ts#L92) `get_config` queries by key without scoping to the caller's company.

RLS policies are also global:

- [`Authenticated can read settings`](workday-insight-main/supabase/migrations/20260224132043_037a3d75-947e-4558-8233-4b879031b83e.sql#L102) — any authenticated user sees all rows.
- [`Admins can update settings`](workday-insight-main/supabase/migrations/20260224132043_037a3d75-947e-4558-8233-4b879031b83e.sql#L103) — role check only, no company check. Company A admin can UPDATE Company B's rows.

### Impact

- Settings changed in one tenant silently affect every other tenant.
- No per-company feature toggles possible through this table (this blocks the "disable screenshots per company" feature cleanly).
- Admin of Company A can technically update Company B's settings via direct PostgREST.

### Fix direction

1. `ALTER TABLE app_settings DROP CONSTRAINT app_settings_key_key;`
2. `ALTER TABLE app_settings ADD CONSTRAINT app_settings_company_key_unique UNIQUE (company_id, key);`
3. Backfill: for each existing company, insert per-company rows cloning the `company_id IS NULL` defaults, then delete the NULL rows (or keep them as fallback defaults with app-side merging).
4. Tighten RLS: `USING (company_id = get_user_company(auth.uid()))` on SELECT/UPDATE/INSERT.
5. Update [`useSettings.ts`](workday-insight-main/src/hooks/useSettings.ts) and [`agent-api/index.ts` `get_config`](workday-insight-main/supabase/functions/agent-api/index.ts) to filter by `company_id`.

---

## Bug 12 — `screenshots` RLS policies don't scope by `company_id`

**Severity:** High
**Status:** Confirmed — cross-tenant read is possible via direct PostgREST.

### Behavior

The three RLS policies on `public.screenshots` only filter by `user_id` and role. There is no `company_id` check. An admin of Company A, hitting PostgREST directly with their JWT, can SELECT screenshot rows belonging to Company B.

### Evidence

[Initial migration lines 40-50](workday-insight-main/supabase/migrations/20260224132043_037a3d75-947e-4558-8233-4b879031b83e.sql#L40-L50):

```sql
ALTER TABLE public.screenshots ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users see own screenshots" ON public.screenshots
  FOR SELECT USING (user_id = auth.uid());

CREATE POLICY "Admins see all screenshots" ON public.screenshots
  FOR SELECT USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Managers see dept screenshots" ON public.screenshots
  FOR SELECT USING (
    public.has_role(auth.uid(), 'manager') AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = screenshots.user_id
        AND p.department_id = public.get_user_department(auth.uid())
    )
  );
```

[Migration 20260321](workday-insight-main/supabase/migrations/20260321000000_add_companies_table.sql) added `company_id` to `screenshots` but never updated these three policies to use it.

The `list-screenshots` edge function shields the admin panel today by running with the service-role client and manually scoping to `callerCompanyId` ([`list-screenshots/index.ts:83-85`](workday-insight-main/supabase/functions/list-screenshots/index.ts#L83-L85)). That scoping is the only thing preventing cross-tenant leakage in production UI. A direct PostgREST query from the browser bypasses it.

### Impact

- Any admin token can be used to SELECT another tenant's screenshots via direct PostgREST.
- Defense-in-depth is missing — a code bug in the edge function (or any new feature that reads this table from the client) would leak images across companies.

### Fix direction

Replace each policy's `USING` clause with an additional `AND company_id = public.get_user_company(auth.uid())` check. Admin policy becomes:

```sql
DROP POLICY "Admins see all screenshots" ON public.screenshots;
CREATE POLICY "Admins see own company screenshots" ON public.screenshots
  FOR SELECT USING (
    public.has_role(auth.uid(), 'admin')
    AND company_id = public.get_user_company(auth.uid())
  );
```

Apply the same pattern to the manager and user policies (the user policy is already safe since a user can't have a user_id matching another company's row, but add the belt-and-suspenders check anyway).

---

## Case study — Unnati Modi, 2026-04-21 night shift

This is the shift where almost all of the bugs combined:

1. She punched in correctly at 18:12 IST ✅
2. Worked through 11 breaks — 8 before midnight, 3 after ✅ (captured by agent)
3. Shift ended cleanly at 03:04:53 IST Wed when her machine shut down ✅
4. **Bug 5** — agent was auto-restarted during shutdown, creating ghost session `957f2291` at 03:05:03 IST
5. **Bug 6** — `check-alerts` cron auto-closed the ghost session at `08:30:00.000 IST` (mis-computed shift end)
6. **Bug 7a** — frontend merged `6676de88` + `957f2291` into one display row, showing `6:12 PM → 8:30 AM`, gross **14h 17m**
7. **Bug 7b** — frontend filtered breaks by IST date, so the 3 post-midnight breaks from session `6676de88` disappeared; only 8 breaks displayed ending at 11:46 PM

**Ground truth for her shift:** Worked 6:12 PM → 3:04 AM (8h 53m gross), took 11 breaks.

**What the system reported:** Worked 6:12 PM → 8:30 AM (14h 17m gross), took 8 breaks.

Fixing Bug 5 alone (idempotent `punch_in`) prevents the entire chain for this class of incident — no ghost session means no auto-close cron run means no timezone mis-stamp means no attendance-row merge in the frontend.

---

## Priority order (recommended)

1. **Bug 5** — Root cause for the most visible incident; small server-side patch.
2. **Bug 6** — Defense in depth; one-line conceptual fix (convert to proper TZ handling).
3. **Bug 7** — Visible to admins, high trust impact. Frontend display + query change.
4. **Bug 2** — Silent data corruption; fix queue ordering.
5. **Bug 1** — Latent; may never fire once Bug 5 is fixed, but belt-and-suspenders.
6. **Bug 3** — Hygiene; not correctness.
7. **Bug 11 / Bug 12** — Multi-tenant isolation. Not user-visible today because only one tenant is live, but must be fixed before onboarding a second paying customer.
8. **Bugs 8–10** — Minor.
