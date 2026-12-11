-- ============================================================================
-- Cleanup: remove boot-race "twin" attendance rows (the 0.0h duplicates)
--
-- SAFETY: attendance_records has ON DELETE CASCADE children
--   (screenshots, idle_events, break_logs, attendance_regularizations).
--   Every query below only targets rows that are CHILDLESS, so the cascade
--   cannot delete anything real. RUN STEP 1 + 2 AND REVIEW before STEP 3.
--
-- Scope: company 'MintexTech'. Change/remove the company filter to widen.
-- A "twin" = near-zero duration AND has a longer sibling with a near-identical
--   punch_in (the real session) AND has no child records.
-- ============================================================================

-- ── STEP 1. PREVIEW — every candidate twin that WOULD be deleted ────────────
with sessions as (
  select a.id, a.user_id, a.punch_in, a.punch_out, a.punch_out_reason,
         extract(epoch from (a.punch_out - a.punch_in)) / 60.0 as dur_min,
         p.full_name, d.name as department
  from attendance_records a
  join profiles p   on p.user_id = a.user_id
  left join departments d on d.id = p.department_id
  left join companies  c on c.id = p.company_id
  where a.punch_out is not null
    and c.name = 'MintexTech'          -- <- scope; remove this line to go global
)
select
  s.full_name, s.department,
  (s.punch_in  at time zone 'Asia/Kolkata') as punch_in_ist,
  (s.punch_out at time zone 'Asia/Kolkata') as punch_out_ist,
  round(s.dur_min::numeric, 2) as dur_min,
  s.punch_out_reason,
  (select count(*) from screenshots  ss where ss.attendance_id = s.id) as n_shots,
  (select count(*) from idle_events  ie where ie.attendance_id = s.id) as n_idle,
  (select count(*) from break_logs   bl where bl.attendance_id = s.id) as n_breaks,
  (select count(*) from attendance_regularizations ar where ar.attendance_id = s.id) as n_reg,
  s.id
from sessions s
where s.dur_min < 3                                  -- near-zero duration
  and exists (                                       -- has a longer real sibling
    select 1 from sessions s2
    where s2.user_id = s.user_id
      and s2.id <> s.id
      and abs(extract(epoch from (s2.punch_in - s.punch_in))) <= 180
      and s2.dur_min > s.dur_min
  )
  and not exists (select 1 from screenshots  ss where ss.attendance_id = s.id)
  and not exists (select 1 from idle_events  ie where ie.attendance_id = s.id)
  and not exists (select 1 from break_logs   bl where bl.attendance_id = s.id)
  and not exists (select 1 from attendance_regularizations ar where ar.attendance_id = s.id)
order by s.full_name, s.punch_in;


-- ── STEP 2. COUNT — how many rows STEP 3 will delete ────────────────────────
with sessions as (
  select a.id, a.user_id, a.punch_in, a.punch_out,
         extract(epoch from (a.punch_out - a.punch_in)) / 60.0 as dur_min
  from attendance_records a
  join profiles p  on p.user_id = a.user_id
  left join companies c on c.id = p.company_id
  where a.punch_out is not null
    and c.name = 'MintexTech'
)
select count(*) as rows_to_delete
from sessions s
where s.dur_min < 3
  and exists (select 1 from sessions s2
              where s2.user_id = s.user_id and s2.id <> s.id
                and abs(extract(epoch from (s2.punch_in - s.punch_in))) <= 180
                and s2.dur_min > s.dur_min)
  and not exists (select 1 from screenshots  ss where ss.attendance_id = s.id)
  and not exists (select 1 from idle_events  ie where ie.attendance_id = s.id)
  and not exists (select 1 from break_logs   bl where bl.attendance_id = s.id)
  and not exists (select 1 from attendance_regularizations ar where ar.attendance_id = s.id);


-- ── STEP 3. DELETE — ONLY run after reviewing STEP 1 + 2 ════════════════════
-- Optional: wrap in a transaction so you can ROLLBACK if the count looks off:
--   begin;  <run delete>  -- check "DELETE N"  -- then: commit;  (or rollback;)
with sessions as (
  select a.id, a.user_id, a.punch_in, a.punch_out,
         extract(epoch from (a.punch_out - a.punch_in)) / 60.0 as dur_min
  from attendance_records a
  join profiles p  on p.user_id = a.user_id
  left join companies c on c.id = p.company_id
  where a.punch_out is not null
    and c.name = 'MintexTech'
),
deletable as (
  select s.id
  from sessions s
  where s.dur_min < 3
    and exists (select 1 from sessions s2
                where s2.user_id = s.user_id and s2.id <> s.id
                  and abs(extract(epoch from (s2.punch_in - s.punch_in))) <= 180
                  and s2.dur_min > s.dur_min)
    and not exists (select 1 from screenshots  ss where ss.attendance_id = s.id)
    and not exists (select 1 from idle_events  ie where ie.attendance_id = s.id)
    and not exists (select 1 from break_logs   bl where bl.attendance_id = s.id)
    and not exists (select 1 from attendance_regularizations ar where ar.attendance_id = s.id)
)
delete from attendance_records
where id in (select id from deletable);
