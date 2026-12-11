-- ============================================================================
-- Department-wide attendance health triage (last 14 days)
-- Run in the Supabase SQL editor to pick/verify the next department.
-- ============================================================================

-- ── T1. List departments + employee + session health ───────────────────────
-- Low avg_session_min or high pct_under_5min = broken tracking (like Bench Sales).
select
  d.name as department,
  count(distinct p.user_id)                       as employees,
  count(a.id)                                      as sessions_14d,
  round(avg(extract(epoch from (a.punch_out - a.punch_in))/60.0)::numeric, 1)
                                                   as avg_session_min,
  round((100.0 * count(*) filter (
           where a.punch_out is not null
             and extract(epoch from (a.punch_out - a.punch_in))/60.0 < 5)
        / nullif(count(a.id), 0))::numeric, 0)     as pct_under_5min,
  count(*) filter (where a.status = 'active')      as still_active
from departments d
join profiles p on p.department_id = d.id
left join attendance_records a
       on a.user_id = p.user_id
      and a.punch_in >= now() - interval '14 days'
group by d.name
order by avg_session_min nulls last;


-- ── T2. Clock-skew sweep across ALL departments (catch other TZ-broken PCs) ─
-- avg_abs_skew_min near 0 = clocks fine. Large = device timezone/clock wrong.
select
  d.name as department,
  count(*)                                                              as shots,
  round(avg(abs(extract(epoch from (ss.created_at - ss.captured_at))/60.0))::numeric, 1)
                                                                        as avg_abs_skew_min,
  round(max(abs(extract(epoch from (ss.created_at - ss.captured_at))/60.0))::numeric, 1)
                                                                        as max_skew_min
from screenshots ss
join profiles    p on p.user_id = ss.user_id
join departments d on d.id = p.department_id
where ss.created_at >= now() - interval '14 days'
group by d.name
order by avg_abs_skew_min desc nulls last;


-- ── T3. Per-department shift config (spot mis-set shift windows) ────────────
select
  d.name as department,
  s.name as shift_name,
  s.start_time, s.end_time, s.working_days, s.is_active,
  count(distinct p.user_id) as employees_on_shift
from departments d
join profiles p on p.department_id = d.id
left join shifts s on s.id = p.shift_id
group by d.name, s.name, s.start_time, s.end_time, s.working_days, s.is_active
order by d.name, s.start_time;


-- ── T4. Agent versions in the field, by department ──────────────────────────
-- Mixed versions can mean some PCs run an older, buggier build.
select
  d.name as department,
  h.agent_version,
  count(*) as agents,
  max(h.last_seen_at at time zone 'Asia/Kolkata') as newest_last_seen_ist
from agent_heartbeats h
join profiles    p on p.user_id = h.user_id
join departments d on d.id = p.department_id
group by d.name, h.agent_version
order by d.name, h.agent_version;
