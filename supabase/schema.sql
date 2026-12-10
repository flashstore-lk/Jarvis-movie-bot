-- J.A.R.V.I.S. Movie Delivery - Supabase schema
-- Run in the Supabase SQL Editor using the project's owner account.

create extension if not exists pgcrypto;

create table if not exists public.jarvis_auth_state (
  session_id text not null,
  record_type text not null check (record_type in ('creds', 'key')),
  key_type text not null default '',
  key_id text not null default '',
  ciphertext text not null,
  iv text not null,
  auth_tag text not null,
  updated_at timestamptz not null default now(),
  primary key (session_id, record_type, key_type, key_id)
);
alter table public.jarvis_auth_state enable row level security;

create table if not exists public.jarvis_destinations (
  id uuid primary key default gen_random_uuid(),
  label text not null check (length(label) between 1 and 80),
  wa_jid text not null unique,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.jarvis_destinations enable row level security;

create unique index if not exists jarvis_one_default_destination
  on public.jarvis_destinations (is_default) where is_default = true;

create table if not exists public.download_jobs (
  job_id uuid primary key,
  title text not null,
  movie_url text not null,
  resolver_url text not null,
  quality text not null check (quality in ('360p','480p','720p','1080p')),
  wa_jid text not null,
  requested_by text not null default 'website-owner',
  status text not null default 'queued'
    check (status in ('queued','dispatching','running','completed','failed')),
  progress integer not null default 0 check (progress between 0 and 100),
  progress_message text not null default 'Waiting in queue',
  error_message text,
  runner_id text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);
-- Upgrade the earlier audit-only download_jobs table in place.
alter table public.download_jobs add column if not exists movie_url text;
alter table public.download_jobs add column if not exists resolver_url text;
alter table public.download_jobs add column if not exists quality text;
alter table public.download_jobs add column if not exists progress integer not null default 0;
alter table public.download_jobs add column if not exists progress_message text not null default 'Waiting in queue';
alter table public.download_jobs add column if not exists runner_id text;
alter table public.download_jobs add column if not exists started_at timestamptz;
alter table public.download_jobs add column if not exists completed_at timestamptz;
-- Keep legacy counters for existing history rows, but give new website jobs safe defaults.
alter table public.download_jobs add column if not exists total_files integer not null default 1;
alter table public.download_jobs add column if not exists completed_files integer not null default 0;
alter table public.download_jobs alter column total_files set default 1;
alter table public.download_jobs alter column completed_files set default 0;
alter table public.download_jobs drop constraint if exists download_jobs_status_check;
alter table public.download_jobs add constraint download_jobs_status_check
  check (status in ('queued','dispatching','running','completed','failed'));
alter table public.download_jobs drop constraint if exists download_jobs_quality_check;
alter table public.download_jobs add constraint download_jobs_quality_check
  check (quality is null or quality in ('360p','480p','720p','1080p'));
alter table public.download_jobs drop constraint if exists download_jobs_progress_check;
alter table public.download_jobs add constraint download_jobs_progress_check
  check (progress between 0 and 100);
update public.download_jobs
  set status = 'failed', error_message = 'Legacy queued job has no CineSubz resolver URL and cannot be processed by the new worker.', progress_message = 'Legacy job archived', completed_at = now(), updated_at = now()
  where status in ('queued','running','dispatching') and (resolver_url is null or movie_url is null);

create index if not exists download_jobs_created_idx on public.download_jobs (created_at desc);
create index if not exists download_jobs_status_created_idx on public.download_jobs (status, created_at asc);
alter table public.download_jobs enable row level security;

create table if not exists public.jarvis_worker_control (
  id smallint primary key default 1 check (id = 1),
  active_job_id uuid,
  active_mode text check (active_mode in ('delivery','pairing')),
  active_pairing_id uuid,
  updated_at timestamptz not null default now()
);
alter table public.jarvis_worker_control add column if not exists active_mode text check (active_mode in ('delivery','pairing'));
alter table public.jarvis_worker_control add column if not exists active_pairing_id uuid;
insert into public.jarvis_worker_control (id) values (1) on conflict (id) do nothing;
alter table public.jarvis_worker_control enable row level security;

create table if not exists public.jarvis_pairing_state (
  id smallint primary key default 1 check (id = 1),
  pairing_id uuid,
  status text not null default 'idle' check (status in ('idle','starting','qr','code','connected','failed')),
  phone_number text, -- legacy column; new pairing-code requests are encrypted below
  phone_ciphertext text,
  phone_iv text,
  phone_auth_tag text,
  qr_data text,
  pairing_code text,
  account_jid text,
  error_message text,
  updated_at timestamptz not null default now()
);
alter table public.jarvis_pairing_state add column if not exists phone_ciphertext text;
alter table public.jarvis_pairing_state add column if not exists phone_iv text;
alter table public.jarvis_pairing_state add column if not exists phone_auth_tag text;
insert into public.jarvis_pairing_state (id) values (1) on conflict (id) do nothing;
alter table public.jarvis_pairing_state enable row level security;

-- Claim exactly one queued job. This is the durable serialization gate for the
-- single Baileys session. Called by Vercel when a job is created.
create or replace function public.jarvis_claim_next_job()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_active uuid;
  v_mode text;
  v_pairing uuid;
  v_updated timestamptz;
  v_next uuid;
begin
  select active_job_id, active_mode, active_pairing_id, updated_at
    into v_active, v_mode, v_pairing, v_updated
    from public.jarvis_worker_control where id = 1 for update;
  if (v_mode is not null or v_active is not null) and v_updated < now() - interval '70 minutes' then
    if v_active is not null then
      update public.download_jobs set status = 'failed', error_message = 'Worker lease expired; the workflow did not release the session.', progress_message = 'Worker lease expired', completed_at = now(), updated_at = now() where job_id = v_active and status in ('dispatching','running');
    end if;
    if v_pairing is not null then
      update public.jarvis_pairing_state set status = 'failed', error_message = 'Pairing worker lease expired.', qr_data = null, pairing_code = null, phone_number = null, phone_ciphertext = null, phone_iv = null, phone_auth_tag = null, updated_at = now() where pairing_id = v_pairing;
    end if;
    update public.jarvis_worker_control set active_job_id = null, active_mode = null, active_pairing_id = null, updated_at = now() where id = 1;
    v_active := null;
    v_mode := null;
  end if;
  if v_active is not null or v_mode is not null then return null; end if;

  select job_id into v_next
    from public.download_jobs
    where status = 'queued'
    order by created_at asc
    limit 1
    for update skip locked;
  if v_next is null then return null; end if;

  update public.download_jobs
    set status = 'dispatching', progress_message = 'Starting GitHub Actions worker', updated_at = now()
    where job_id = v_next;
  update public.jarvis_worker_control
    set active_job_id = v_next, active_mode = 'delivery', updated_at = now()
    where id = 1;
  return v_next;
end;
$$;

-- Finish the current job, release the session, and atomically reserve the next.
-- The caller dispatches the returned job_id to the Worker repository.
create or replace function public.jarvis_release_and_claim_next(
  p_job_id uuid,
  p_status text,
  p_error text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_active uuid;
  v_mode text;
  v_next uuid;
begin
  if p_status not in ('completed','failed') then
    raise exception 'Invalid terminal status';
  end if;

  select active_job_id, active_mode into v_active, v_mode
    from public.jarvis_worker_control where id = 1 for update;
  if v_active is distinct from p_job_id or v_mode is distinct from 'delivery' then
    raise exception 'Job does not own the WhatsApp worker lease';
  end if;

  update public.download_jobs
    set status = p_status,
        progress = case when p_status = 'completed' then 100 else progress end,
        progress_message = case when p_status = 'completed' then 'Delivered successfully' else 'Delivery failed' end,
        error_message = left(p_error, 900),
        completed_at = now(), updated_at = now()
    where job_id = p_job_id;

  update public.jarvis_worker_control set active_job_id = null, active_mode = null, updated_at = now() where id = 1;

  select job_id into v_next
    from public.download_jobs
    where status = 'queued'
    order by created_at asc
    limit 1
    for update skip locked;
  if v_next is not null then
    update public.download_jobs set status = 'dispatching', progress_message = 'Starting GitHub Actions worker', updated_at = now() where job_id = v_next;
    update public.jarvis_worker_control set active_job_id = v_next, active_mode = 'delivery', updated_at = now() where id = 1;
  end if;
  return v_next;
end;
$$;

create or replace function public.jarvis_claim_pairing(p_pairing_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_active uuid;
  v_mode text;
  v_pairing uuid;
  v_updated timestamptz;
begin
  select active_job_id, active_mode, active_pairing_id, updated_at
    into v_active, v_mode, v_pairing, v_updated
    from public.jarvis_worker_control where id = 1 for update;
  if (v_mode is not null or v_active is not null) and v_updated < now() - interval '70 minutes' then
    if v_active is not null then
      update public.download_jobs set status = 'failed', error_message = 'Worker lease expired; the workflow did not release the session.', progress_message = 'Worker lease expired', completed_at = now(), updated_at = now() where job_id = v_active and status in ('dispatching','running');
    end if;
    if v_pairing is not null then
      update public.jarvis_pairing_state set status = 'failed', error_message = 'Pairing worker lease expired.', qr_data = null, pairing_code = null, phone_number = null, phone_ciphertext = null, phone_iv = null, phone_auth_tag = null, updated_at = now() where pairing_id = v_pairing;
    end if;
    update public.jarvis_worker_control set active_job_id = null, active_mode = null, active_pairing_id = null, updated_at = now() where id = 1;
    v_active := null;
    v_mode := null;
  end if;
  if v_active is not null or v_mode is not null then return false; end if;
  update public.jarvis_worker_control
    set active_mode = 'pairing', active_pairing_id = p_pairing_id, updated_at = now()
    where id = 1;
  return true;
end;
$$;

create or replace function public.jarvis_release_pairing_and_claim_next(p_pairing_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mode text;
  v_pairing uuid;
  v_next uuid;
begin
  select active_mode, active_pairing_id into v_mode, v_pairing
    from public.jarvis_worker_control where id = 1 for update;
  if v_mode is distinct from 'pairing' or v_pairing is distinct from p_pairing_id then
    raise exception 'Pairing request does not own the WhatsApp worker lease';
  end if;
  update public.jarvis_worker_control
    set active_mode = null, active_pairing_id = null, updated_at = now()
    where id = 1;
  select job_id into v_next from public.download_jobs
    where status = 'queued' order by created_at asc limit 1 for update skip locked;
  if v_next is not null then
    update public.download_jobs set status = 'dispatching', progress_message = 'Starting GitHub Actions worker', updated_at = now() where job_id = v_next;
    update public.jarvis_worker_control set active_job_id = v_next, active_mode = 'delivery', updated_at = now() where id = 1;
  end if;
  return v_next;
end;
$$;

revoke all on function public.jarvis_claim_next_job() from public, anon, authenticated;
revoke all on function public.jarvis_release_and_claim_next(uuid,text,text) from public, anon, authenticated;
revoke all on function public.jarvis_claim_pairing(uuid) from public, anon, authenticated;
revoke all on function public.jarvis_release_pairing_and_claim_next(uuid) from public, anon, authenticated;
grant execute on function public.jarvis_claim_next_job() to service_role;
grant execute on function public.jarvis_release_and_claim_next(uuid,text,text) to service_role;
grant execute on function public.jarvis_claim_pairing(uuid) to service_role;
grant execute on function public.jarvis_release_pairing_and_claim_next(uuid) to service_role;

-- No anon/authenticated policies are created. The Vercel server and GitHub
-- Actions worker use the Supabase service-role key only; never expose it client-side.
