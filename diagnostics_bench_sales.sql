-- ============================================================================
-- Bench Sales attendance data-integrity verification
-- Run each block separately in the Supabase SQL editor.
-- All timestamps converted to IST (Asia/Kolkata) for readability.
-- ============================================================================

-- ── Q1. Roster + assigned shift config (the prime suspect) ──────────────────
-- If shift_start is ~03:00 (instead of an evening time), that's the root cause.
select
  p.full_name,
  p.email,
  d.name              as department,
  c.name              as company,
  s.name              as shift_name,
  s.start_time        as shift_start,
  s.end_time          as shift_end,
  s.working_days,
  s.is_active         as shift_active,
  p.shift_id
from profiles p
join departments d on d.id = p.department_id
left join companies c on c.id = p.company_id
left join shifts   s on s.id = p.shift_id
where d.name ilike 'bench sales'
order by p.full_name;


-- ── Q2. Global fallback shift + grace windows ───────────────────────────────
-- Used when an employee has no shift_id. Grace minutes affect tracking window.
select key, value, company_id
from app_settings
where key in ('shift_start_time','shift_end_time','expected_hours_per_day');

select id, name,
  shift_early_grace_minutes,
  shift_late_grace_minutes,
  shift_overtime_extension_minutes
from companies;

-- All shifts defined (sanity-check for a stray 03:00 shift)
select id, name, start_time, end_time, working_days, is_active, company_id
from shifts
order by company_id, start_time;


-- ── Q3. Raw attendance rows, last 14 days (the core evidence) ───────────────
-- punch_out_reason tells you WHAT closed each session.
select
  p.full_name,
  (a.punch_in  at time zone 'Asia/Kolkata') as punch_in_ist,
  (a.punch_out at time zone 'Asia/Kolkata') as punch_out_ist,
  round((extract(epoch from (a.punch_out - a.punch_in))/60.0)::numeric, 1) as duration_min,
  a.total_hours,
  a.effective_hours,
  a.total_break_minutes,
  a.status,
  a.punch_out_reason,
  a.id
from attendance_records a
join profiles    p on p.user_id = a.user_id
join departments d on d.id = p.department_id
where d.name ilike 'bench sales'
  and a.punch_in >= now() - interval '14 days'
order by p.full_name, a.punch_in;


-- ── Q4. Records per employee per IST calendar day (detect flapping / dupes) ─
select
  p.full_name,
  (a.punch_in at time zone 'Asia/Kolkata')::date as ist_date,
  count(*) as num_records,
  min(a.punch_in  at time zone 'Asia/Kolkata') as first_punch_in,
  max(a.punch_out at time zone 'Asia/Kolkata') as last_punch_out,
  round(sum(extract(epoch from (a.punch_out - a.punch_in))/60.0)::numeric, 1) as total_tracked_min,
  round(sum(coalesce(a.effective_hours,0))::numeric, 2) as sum_effective_hours
from attendance_records a
join profiles    p on p.user_id = a.user_id
join departments d on d.id = p.department_id
where d.name ilike 'bench sales'
  and a.punch_in >= now() - interval '14 days'
group by 1, 2
order by 1, 2;


-- ── Q5. What is closing the sessions? (reason distribution) ─────────────────
select
  a.punch_out_reason,
  count(*) as n,
  round(avg(extract(epoch from (a.punch_out - a.punch_in))/60.0)::numeric, 1) as avg_min
from attendance_records a
join profiles    p on p.user_id = a.user_id
join departments d on d.id = p.department_id
where d.name ilike 'bench sales'
  and a.punch_in >= now() - interval '14 days'
group by 1
order by 2 desc;


-- ── Q6. Was the user actually active during each session? ───────────────────
-- shots/idles = 0 confirms the +1min clamp (no evidence after punch_in).
select
  p.full_name,
  (a.punch_in at time zone 'Asia/Kolkata') as punch_in_ist,
  round((extract(epoch from (a.punch_out - a.punch_in))/60.0)::numeric, 1) as dur_min,
  a.punch_out_reason,
  (select count(*) from screenshots  ss where ss.attendance_id = a.id) as shots,
  (select count(*) from idle_events  ie where ie.attendance_id = a.id) as idles,
  (select max(ss.captured_at at time zone 'Asia/Kolkata')
     from screenshots ss where ss.attendance_id = a.id) as last_shot_ist
from attendance_records a
join profiles    p on p.user_id = a.user_id
join departments d on d.id = p.department_id
where d.name ilike 'bench sales'
  and a.punch_in >= now() - interval '14 days'
order by p.full_name, a.punch_in;


-- ── Q8. DEVICE CLOCK-SKEW DETECTOR (decisive for the timezone hypothesis) ───
-- captured_at = stamped by the AGENT (device clock, UTC).
-- created_at  = stamped by the SERVER (now(), UTC).
-- A near-zero gap => device clock is fine. A multi-hour gap => clock/tz skew,
-- which makes the naive-local-time gate mis-evaluate the night-shift window.
select
  p.full_name,
  (ss.captured_at at time zone 'Asia/Kolkata') as captured_ist_agent,
  (ss.created_at  at time zone 'Asia/Kolkata') as created_ist_server,
  round((extract(epoch from (ss.created_at - ss.captured_at))/60.0)::numeric, 1)
    as server_minus_agent_min
from screenshots ss
join profiles    p on p.user_id = ss.user_id
join departments d on d.id = p.department_id
where d.name ilike 'bench sales'
  and ss.created_at >= now() - interval '14 days'
order by ss.created_at desc
limit 50;


-- ── Q7. Agent version / state / hostname per employee ───────────────────────
select
  p.full_name,
  h.agent_version,
  h.agent_state,
  (h.last_seen_at at time zone 'Asia/Kolkata') as last_seen_ist,
  h.hostname,
  h.update_failure_count,
  h.update_failure_reason
from agent_heartbeats h
join profiles    p on p.user_id = h.user_id
join departments d on d.id = p.department_id
where d.name ilike 'bench sales'
order by p.full_name;
