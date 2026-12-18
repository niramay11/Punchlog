-- A read-only key the Mintex HRMS uses to copy punches and the people list
-- (edge function hrms-api). Only the SHA-256 hash of the key is stored, and
-- the table has RLS on with no policies, so no PunchLog user can read it:
-- only the edge function (service role) can.
--
-- UNDO: drop table public.integration_keys;

create table public.integration_keys (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  purpose text not null check (purpose in ('hrms_read')),
  key_hash text not null unique,
  created_at timestamptz not null default now(),
  unique (company_id, purpose)
);

alter table public.integration_keys enable row level security;
revoke all on public.integration_keys from anon, authenticated;
