
-- J.A.R.V.I.S. Pairing Queue Release Fix
-- Only start queued delivery jobs after successful WhatsApp pairing.

begin;

-- Remove the old one-argument function.
drop function if exists public.jarvis_release_pairing_and_claim_next(uuid);

create or replace function public.jarvis_release_pairing_and_claim_next(
  p_pairing_id uuid,
  p_claim_next boolean default true
)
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
  select active_mode, active_pairing_id
    into v_mode, v_pairing
    from public.jarvis_worker_control
    where id = 1
    for update;

  if v_mode is distinct from 'pairing'
     or v_pairing is distinct from p_pairing_id then
    raise exception 'Pairing request does not own the WhatsApp worker lease';
  end if;

  -- Release the pairing lease.
  update public.jarvis_worker_control
    set active_mode = null,
        active_pairing_id = null,
        updated_at = now()
    where id = 1;

  -- Do not start delivery unless pairing was confirmed successful.
  if p_claim_next is not true then
    return null;
  end if;

  -- Claim exactly one queued delivery job.
  select job_id
    into v_next
    from public.download_jobs
    where status = 'queued'
    order by created_at asc
    limit 1
    for update skip locked;

  if v_next is not null then
    update public.download_jobs
      set status = 'dispatching',
          progress_message = 'Starting GitHub Actions worker',
          updated_at = now()
      where job_id = v_next;

    update public.jarvis_worker_control
      set active_job_id = v_next,
          active_mode = 'delivery',
          updated_at = now()
      where id = 1;
  end if;

  return v_next;
end;
$$;

revoke all on function
  public.jarvis_release_pairing_and_claim_next(uuid, boolean)
  from public, anon, authenticated;

grant execute on function
  public.jarvis_release_pairing_and_claim_next(uuid, boolean)
  to service_role;

commit;
