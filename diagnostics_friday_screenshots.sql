-- ============================================================================
-- Friday screenshot gap — isolate WHY some employees have screenshots and
-- some don't. Night-shift Friday work spans Fri 18:00 -> Sat 03:00 IST, so
-- "Friday" screenshots are split across the Fri AND Sat calendar dates.
-- ============================================================================

-- ── FD1. Per-employee daily screenshot counts (last 28 days) ────────────────
-- Scan each person's row for Fri/Sat gaps. dow = day of week of captured_at.
select
  p.full_name,
  coalesce(d.name, '—')              as dept,
  coalesce(s.name, '(global)')       as shift,
  s.start_time, s.end_time,
  h.agent_version,
  (ss.captured_at at time zone 'Asia/Kolkata')::date              as ist_date,
  trim(to_char((ss.captured_at at time zone 'Asia/Kolkata'), 'Dy')) as dow,
  count(*) as shots
from screenshots ss
join profiles p           on p.user_id = ss.user_id
left join departments d   on d.id = p.department_id
left join shifts s        on s.id = p.shift_id
left join agent_heartbeats h on h.user_id = ss.user_id
where ss.captured_at >= now() - interval '28 days'
group by 1,2,3,4,5,6,7,8
order by p.full_name, ist_date;


-- ── FD2. One Friday, EVERY agent employee + the distinguishing variables ────
-- Zero-screenshot employees float to the top; compare their shift / version /
-- last_seen / session count against the ones that DID get screenshots.
-- Window: Fri 00:00 IST -> Sat 06:00 IST. Change the dates to inspect a
-- different Friday.
select
  p.full_name,
  coalesce(d.name, '—')                as dept,
  coalesce(s.name, '(global default)') as shift,
  s.start_time, s.end_time, s.working_days,
  case when s.start_time > s.end_time then 'night (crosses midnight)'
       when s.id is null then 'unknown'
       else 'day' end                  as shift_type,
  h.agent_version,
  (h.last_seen_at at time zone 'Asia/Kolkata') as last_seen_ist,
  (select count(*) from screenshots ss
     where ss.user_id = p.user_id
       and ss.captured_at >= timestamptz '2026-06-12 00:00:00+05:30'
       and ss.captured_at <  timestamptz '2026-06-13 06:00:00+05:30') as fri_shots,
  (select count(*) from attendance_records a
     where a.user_id = p.user_id
       and a.punch_in >= timestamptz '2026-06-12 12:00:00+05:30'
       and a.punch_in <  timestamptz '2026-06-13 06:00:00+05:30') as fri_sessions
from profiles p
join agent_heartbeats h   on h.user_id = p.user_id   -- only employees running an agent
left join departments d   on d.id = p.department_id
left join shifts s        on s.id = p.shift_id
order by fri_shots asc, p.full_name;


-- ── FD3. Is the screenshots feature even enabled per company? ───────────────
-- (If FD2 shows whole companies with 0, the flag is the cause, not the agent.)
select id, name, features,
       (features @> array['screenshots']) as screenshots_enabled
from companies
order by name;
