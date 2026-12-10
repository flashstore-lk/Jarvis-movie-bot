-- J.A.R.V.I.S. WhatsApp chat directory and exclusive sync lease.
create extension if not exists pgcrypto;

create table if not exists public.jarvis_chat_sync_runs (
  sync_id uuid primary key default gen_random_uuid(),
  status text not null default 'queued'
    check (status in ('queued','running','completed','failed')),
  chats_found integer not null default 0,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.jarvis_chat_sync_runs enable row level security;

create table if not exists public.jarvis_chat_directory (
  jid text primary key,
  display_name text not null,
  chat_type text not null
    check (chat_type in ('private','group','community','broadcast','channel','other')),
  delivery_supported boolean not null default false,
  support_reason text,
  last_synced_at timestamptz not null default now()
);
alter table public.jarvis_chat_directory enable row level security;

alter table public.jarvis_worker_control
  drop constraint if exists jarvis_worker_control_active_mode_check;
alter table public.jarvis_worker_control
  add constraint jarvis_worker_control_active_mode_check
  check (active_mode in ('delivery','pairing','chat_sync'));
alter table public.jarvis_worker_control
  add column if not exists active_sync_id uuid;

create or replace function public.jarvis_claim_chat_sync(p_sync_id uuid)
returns boolean language plpgsql security definer set search_path=public as $$
declare v_mode text; v_job uuid; v_pair uuid; v_updated timestamptz;
begin
  select active_mode, active_job_id, active_pairing_id, updated_at
    into v_mode, v_job, v_pair, v_updated
    from public.jarvis_worker_control where id=1 for update;
  if (v_mode is not null or v_job is not null) and v_updated < now()-interval '70 minutes' then
    if v_job is not null then
      update public.download_jobs set status='failed',
        error_message='Worker lease expired.', progress_message='Worker lease expired',
        completed_at=now(), updated_at=now()
        where job_id=v_job and status in ('dispatching','running');
    end if;
    if v_pair is not null then
      update public.jarvis_pairing_state set status='failed',
        error_message='Pairing worker lease expired.', qr_data=null, pairing_code=null,
        updated_at=now() where pairing_id=v_pair;
    end if;
    update public.jarvis_chat_sync_runs set status='failed',
      error_message='Chat sync lease expired.', updated_at=now()
      where sync_id=(select active_sync_id from public.jarvis_worker_control where id=1);
    update public.jarvis_worker_control set active_job_id=null, active_mode=null,
      active_pairing_id=null, active_sync_id=null, updated_at=now() where id=1;
    v_mode:=null; v_job:=null;
  end if;
  if v_mode is not null or v_job is not null then return false; end if;
  update public.jarvis_worker_control set active_mode='chat_sync',
    active_sync_id=p_sync_id, updated_at=now() where id=1;
  update public.jarvis_chat_sync_runs set status='running', updated_at=now()
    where sync_id=p_sync_id and status='queued';
  return found;
end $$;

create or replace function public.jarvis_release_chat_sync(p_sync_id uuid, p_status text, p_count integer default 0, p_error text default null)
returns void language plpgsql security definer set search_path=public as $$
declare v_mode text; v_sync uuid;
begin
  if p_status not in ('completed','failed') then raise exception 'Invalid status'; end if;
  select active_mode, active_sync_id into v_mode, v_sync
    from public.jarvis_worker_control where id=1 for update;
  if v_mode is distinct from 'chat_sync' or v_sync is distinct from p_sync_id then
    raise exception 'Chat sync does not own the WhatsApp worker lease';
  end if;
  update public.jarvis_chat_sync_runs set status=p_status, chats_found=greatest(0,p_count),
    error_message=left(p_error,900), updated_at=now() where sync_id=p_sync_id;
  update public.jarvis_worker_control set active_mode=null, active_sync_id=null,
    updated_at=now() where id=1;
end $$;

revoke all on function public.jarvis_claim_chat_sync(uuid) from public, anon, authenticated;
revoke all on function public.jarvis_release_chat_sync(uuid,text,integer,text) from public, anon, authenticated;
grant execute on function public.jarvis_claim_chat_sync(uuid) to service_role;
grant execute on function public.jarvis_release_chat_sync(uuid,text,integer,text) to service_role;
