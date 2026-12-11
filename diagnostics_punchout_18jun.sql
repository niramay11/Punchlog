-- ============================================================================
-- Diagnose the 18-Jun "punch-out not done / hours wrong" rows
-- Users: Junaid Mansuri (Bench Sales), Jaya Thapa (Staffing)
--
-- Pulls every raw attendance_records row for these two around the 18-Jun night
-- shift, in IST, with the computed-hours columns and child-record counts so we
-- can see exactly which session is open and which has effective_hours = 0.
-- Read-only. Adjust the name/company filter as needed.
-- ============================================================================
select
  p.full_name,
  d.name                                            as department,
  a.status,
  a.punch_out_reason,
  (a.punch_in  at time zone 'Asia/Kolkata')         as punch_in_ist,
  (a.punch_out at time zone 'Asia/Kolkata')         as punch_out_ist,
  round(extract(epoch from (coalesce(a.punch_out, now()) - a.punch_in))/3600.0, 2)
                                                     as span_hours,
  a.total_hours,
  a.effective_hours,
  a.total_break_minutes,
  a.injected_input_suspected,
  (select count(*) from screenshots ss where ss.attendance_id = a.id) as n_shots,
  (select count(*) from break_logs  bl where bl.attendance_id = a.id) as n_breaks,
  (select coalesce(round(sum(extract(epoch from (bl.ended_at - bl.started_at)))/60.0), 0)
     from break_logs bl
     where bl.attendance_id = a.id and bl.status = 'completed' and bl.ended_at is not null)
                                                     as break_min_recomputed,
  a.is_regularized,
  a.id
from attendance_records a
join profiles p on p.user_id = a.user_id
left join departments d on d.id = p.department_id
where p.full_name in ('Junaid Mansuri', 'Jaya Thapa')
  and a.punch_in >= timestamptz '2026-06-18 06:00:00+05:30'   -- 18-Jun shift start window (IST)
  and a.punch_in <  timestamptz '2026-06-19 12:00:00+05:30'   -- through next morning
order by p.full_name, a.punch_in;

-- What to look for:
--   • Junaid: a trailing row with status='active' and a tiny span (≈3:30 AM) →
--     the orphan session blanking his whole day on the frontend.
--   • Jaya: a 'completed' row with total_hours > 0 but effective_hours = 0 →
--     explains effective showing "—" and the full span landing in "break".
--   • Compare total_break_minutes vs break_min_recomputed to see if breaks were
--     never subtracted (stale-close path sets effective_hours = total_hours and
--     skips total_break_minutes).
