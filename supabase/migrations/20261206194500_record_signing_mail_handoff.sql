alter table al_private.signing_outbox add column mail_handoff_started_at timestamptz;

-- The previous worker could have passed its read-only preflight already.
-- Keep these leases uncertain while allowing them to finish an eligibility check.
update al_private.signing_outbox
set mail_handoff_started_at = '-infinity'::timestamptz
where kind in ('invitation','completion') and status = 'running';

create or replace function public.al_signing_mail_preflight(p_job uuid, p_lease uuid, p_token_hash text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare
  job al_private.signing_outbox;
  target_envelope uuid;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_REQUIRED'; end if;
  select envelope_id into target_envelope from al_private.signing_outbox where id = p_job;
  if not found then return false; end if;
  -- Revocation takes the envelope lock before modifying pending jobs and links.
  perform 1 from public.al_envelopes where id = target_envelope for update;
  if not found then return false; end if;
  select * into job from al_private.signing_outbox
  where id = p_job and lease_token = p_lease and lease_until > clock_timestamp()
    and status = 'running'
    and (mail_handoff_started_at is null or mail_handoff_started_at = '-infinity'::timestamptz)
    and kind in ('invitation','completion')
  for update;
  if not found then return false; end if;
  if not exists (
    select 1
    from public.al_envelopes envelope
    join al_private.signing_cases signing_case on signing_case.envelope_id = envelope.id
      and signing_case.organization_id = envelope.organization_id
    join al_private.signing_links link on link.envelope_id = envelope.id
      and link.id::text = job.payload->>'linkId'
    join public.al_recipients recipient on recipient.id = link.recipient_id
      and recipient.organization_id = envelope.organization_id and recipient.envelope_id = envelope.id
      and recipient.id::text = job.payload->>'recipientId'
    where envelope.id = job.envelope_id and envelope.organization_id = job.organization_id
      and link.revoked_at is null and link.token_hash = p_token_hash
      and (
        (job.kind = 'invitation' and envelope.status in ('sent','in_progress')
          and recipient.status = 'pending' and link.consumed_at is null and link.expires_at > now())
        or (job.kind = 'completion' and envelope.status = 'completed' and recipient.status = 'signed'
          and greatest(link.expires_at, signing_case.finalized_at + interval '14 days') > now())
      )
  ) then return false; end if;

  update al_private.signing_outbox
  set mail_handoff_started_at = clock_timestamp()
  where id = job.id;
  return true;
end
$$;

create function al_private.cancel_unstarted_signing_mail() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update al_private.signing_outbox
  set status = 'cancelled', last_error = 'EMAIL_LINK_NOT_ELIGIBLE'
  where envelope_id = new.id and organization_id = new.organization_id
    and kind in ('invitation','completion') and status = 'running'
    and mail_handoff_started_at is null;
  return new;
end
$$;
revoke all on function al_private.cancel_unstarted_signing_mail() from public, anon, authenticated;
create trigger al_cancel_unstarted_signing_mail
after update of status on public.al_envelopes for each row
when (old.status is distinct from new.status and new.status in ('cancelled','declined','expired'))
execute function al_private.cancel_unstarted_signing_mail();

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_signing_worker(text,uuid,uuid,jsonb)'::regprocedure);
  revised := replace(original,
    $old$update al_private.signing_outbox set status='reconcile',last_error='LEASE_EXPIRED_UNKNOWN_OUTCOME' where status='running' and lease_until<now() and kind in ('invitation','webhook','completion');$old$,
    $new$update al_private.signing_outbox
    set status = case when kind = 'webhook' or mail_handoff_started_at is not null then 'reconcile'
                      when attempts >= 5 then 'failed' else 'pending' end,
      last_error = case when kind = 'webhook' or mail_handoff_started_at is not null then 'LEASE_EXPIRED_UNKNOWN_OUTCOME'
                        when attempts >= 5 then 'EMAIL_ATTEMPTS_EXHAUSTED' else 'EMAIL_HANDOFF_NOT_STARTED' end,
      lease_token = null, lease_until = null
    where status = 'running' and lease_until <= now() and kind in ('invitation','webhook','completion');$new$);
  if revised = original then raise exception 'MAIL_HANDOFF_CLAIM_PATCH_FAILED'; end if;

  original := revised;
  revised := replace(original,
    $old$select * into j from al_private.signing_outbox where id=p_id for update;$old$,
    $new$select * into j from al_private.signing_outbox where id=p_id for update;
  if found and p_action = 'finish' and p_lease is not null and j.lease_token = p_lease
    and j.status = 'cancelled' and j.kind in ('invitation','completion') and j.mail_handoff_started_at is null then
    update al_private.signing_outbox set lease_token = null, lease_until = null where id = j.id;
    return '{}';
  end if;$new$);
  if revised = original then raise exception 'MAIL_HANDOFF_CANCEL_PATCH_FAILED'; end if;

  original := revised;
  revised := replace(original,
    $old$provider_reference=left(p_payload->>'reference',160),lease_token=null$old$,
    $new$provider_reference=left(p_payload->>'reference',160),
    mail_handoff_started_at=case when p_payload->>'status'='pending' then null else j.mail_handoff_started_at end,
    lease_token=null$new$);
  if revised = original then raise exception 'MAIL_HANDOFF_FINISH_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
