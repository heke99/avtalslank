alter table al_private.signing_outbox add column accepted_at timestamptz;
update al_private.signing_outbox set accepted_at = available_at where status = 'accepted';

create function al_private.record_delivery_acceptance() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'accepted' and old.status is distinct from new.status then
    new.accepted_at := now();
  end if;
  return new;
end
$$;
revoke all on function al_private.record_delivery_acceptance() from public, anon, authenticated;
create trigger al_record_delivery_acceptance before update of status on al_private.signing_outbox
for each row execute function al_private.record_delivery_acceptance();

create function public.al_signing_mail_preflight(p_job uuid, p_lease uuid, p_token_hash text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare job al_private.signing_outbox;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_REQUIRED'; end if;
  select * into job from al_private.signing_outbox
  where id = p_job and lease_token = p_lease and lease_until > now() and status = 'running'
    and kind in ('invitation','completion');
  if not found then return false; end if;
  return exists (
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
  );
end
$$;
revoke all on function public.al_signing_mail_preflight(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.al_signing_mail_preflight(uuid,uuid,text) to service_role;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_configure_webhook(uuid,uuid,text,text,uuid,boolean)'::regprocedure);
  revised := replace(original,
    $old$if not found then raise exception 'WEBHOOK_NOT_FOUND';end if;$old$,
    $new$if not found then raise exception 'WEBHOOK_NOT_FOUND';end if;
    if w.url is distinct from p_url then raise exception 'WEBHOOK_URL_IMMUTABLE';end if;$new$);
  if revised = original then raise exception 'WEBHOOK_URL_GUARD_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('public.al_remind_signer(uuid,text,uuid,uuid,uuid)'::regprocedure);
  revised := replace(original, 'previous.created_at>now()',
    'coalesce(previous.accepted_at,previous.available_at,previous.created_at)>now()');
  if revised = original then raise exception 'REMINDER_ACCEPTANCE_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('public.al_recover_signing_email(uuid,uuid,uuid,uuid,text,text)'::regprocedure);
  revised := replace(original, $old$if p_outcome='retry' then$old$, $new$if p_outcome='retry' then
    if not exists (
      select 1 from public.al_recipients r where r.organization_id = o and r.envelope_id = e.id
        and r.id::text = j.payload->>'recipientId'
        and r.status = case when j.kind = 'invitation' then 'pending' else 'signed' end
    ) then raise exception 'RECIPIENT_NOT_PENDING'; end if;$new$);
  if revised = original then raise exception 'MAIL_RECIPIENT_RECOVERY_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('public.al_flow_before_document_price(uuid,text,uuid,uuid,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$'last_error',last_error$old$,
    $new$'last_error',delivery.last_error,
      'recipient_name',(select r.name from public.al_recipients r where r.organization_id=o and r.envelope_id=e.id
        and r.id::text=delivery.payload->>'recipientId'),
      'provider_reference',delivery.provider_reference,
      'retry_at',case when delivery.status='pending' and delivery.attempts>0 then delivery.available_at end$new$);
  if revised = original then raise exception 'DELIVERY_PROJECTION_PATCH_FAILED'; end if;
  original := revised;
  revised := replace(original,
    'order by created_at) from al_private.signing_outbox where envelope_id=e.id',
    'order by delivery.created_at) from al_private.signing_outbox delivery where delivery.organization_id=o and delivery.envelope_id=e.id');
  if revised = original then raise exception 'DELIVERY_SCOPE_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
