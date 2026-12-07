-- A closed-by-default single-recipient transport mode. The normal signing
-- transaction remains authoritative for the document, quote, link and audit.
create table al_private.external_signing_delivery_orgs (
  organization_id uuid primary key references public.al_organizations(id) on delete cascade
);
create table al_private.external_signing_deliveries (
  envelope_id uuid primary key references public.al_envelopes(id) on delete cascade,
  organization_id uuid not null references public.al_organizations(id) on delete cascade,
  key_hash text not null,
  request_key text not null,
  intent jsonb not null
);
alter table al_private.external_signing_delivery_orgs enable row level security;
alter table al_private.external_signing_deliveries enable row level security;
revoke all on al_private.external_signing_delivery_orgs, al_private.external_signing_deliveries from public, anon, authenticated;

create function al_private.suppress_external_signing_mail() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.kind in ('invitation','completion') and exists (
    select 1 from al_private.external_signing_deliveries d
    where d.envelope_id=new.envelope_id and d.organization_id=new.organization_id
  ) then return null; end if;
  return new;
end $$;
revoke all on function al_private.suppress_external_signing_mail() from public, anon, authenticated;
create trigger al_external_signing_mail before insert on al_private.signing_outbox
for each row execute function al_private.suppress_external_signing_mail();

create function public.al_external_signing_delivery(
  p_key_hash text,p_envelope uuid,p_request_key text,p_intent jsonb,p_prepared jsonb default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid; e public.al_envelopes; d al_private.external_signing_deliveries;
        l al_private.signing_links; c al_private.signing_cases;
begin
  if auth.role() is distinct from 'service_role' or p_key_hash is null then raise exception 'SERVICE_REQUIRED'; end if;
  o:=al_private.flow_context(null,p_key_hash,null,true);
  select * into e from public.al_envelopes where id=p_envelope and organization_id=o for update;
  if not found then raise exception 'ENVELOPE_NOT_FOUND'; end if;
  if not exists (select 1 from al_private.external_signing_delivery_orgs where organization_id=o) then
    raise exception 'ACCESS_DENIED';
  end if;
  if p_request_key is null or length(p_request_key) not between 8 and 120 then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if jsonb_typeof(p_intent) is distinct from 'object' or jsonb_typeof(p_intent->'generation') is distinct from 'number'
    or coalesce(p_intent->>'priceHash','') !~ '^[0-9a-f]{64}$' then raise exception 'INVALID_BODY'; end if;
  select * into d from al_private.external_signing_deliveries where envelope_id=e.id and organization_id=o;
  if found then
    if d.key_hash is distinct from p_key_hash or d.request_key is distinct from p_request_key
      or d.intent is distinct from p_intent then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
  else
    if e.status<>'draft' then raise exception 'DELIVERY_MODE_CONFLICT'; end if;
    if (select count(*) from public.al_recipients where envelope_id=e.id)<>1 then
      raise exception 'EXTERNAL_DELIVERY_REQUIRES_ONE_RECIPIENT';
    end if;
    if p_prepared is null then return jsonb_build_object('found',false); end if;
    insert into al_private.external_signing_deliveries values(e.id,o,p_key_hash,p_request_key,p_intent);
    perform public.al_flow_command(null,p_key_hash,null,e.id,'send',p_prepared||p_intent);
    select * into strict e from public.al_envelopes where id=p_envelope and organization_id=o;
  end if;
  select * into strict c from al_private.signing_cases where envelope_id=e.id and organization_id=o;
  select * into strict l from al_private.signing_links where envelope_id=e.id;
  return jsonb_build_object('found',true,'id',e.id,'status',e.status,'snapshotHash',c.snapshot_hash,
    'recipientId',l.recipient_id,'expiresAt',l.expires_at) ||
    case when e.status in ('sent','in_progress') and l.revoked_at is null and l.consumed_at is null and l.expires_at>now()
      then jsonb_build_object('linkId',l.id,'tokenHash',l.token_hash) else '{}'::jsonb end;
end $$;
revoke all on function public.al_external_signing_delivery(text,uuid,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.al_external_signing_delivery(text,uuid,text,jsonb,jsonb) to service_role;

-- No unqualified/older worker may publish a full-disclosure receipt for this mode.
do $migration$
declare before text; after text;
begin
  before:=pg_get_functiondef('public.al_signing_worker(text,uuid,uuid,jsonb)'::regprocedure);
  after:=replace(before,$from$'job',to_jsonb(j),$from$,$to$'job',to_jsonb(j),'integratorOwnedMail',
    exists(select 1 from al_private.external_signing_deliveries d
      where d.envelope_id=e.id and d.organization_id=e.organization_id),$to$);
  if before=after then raise exception 'EXTERNAL_DELIVERY_WORKER_PROJECTION_MISSING'; end if;
  execute after;
end $migration$;

create function al_private.require_external_minimal_receipt() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.result is not null and new.result is distinct from old.result
    and new.result #>> '{manifest,metadata,receiptProfile}' is distinct from 'minimal_v1'
    and exists (select 1 from al_private.external_signing_deliveries d
      where d.envelope_id=new.envelope_id and d.organization_id=new.organization_id)
  then raise exception 'EXTERNAL_MINIMAL_RECEIPT_REQUIRED'; end if;
  return new;
end $$;
revoke all on function al_private.require_external_minimal_receipt() from public, anon, authenticated;
create trigger al_external_minimal_receipt before update of result on al_private.signing_cases
for each row execute function al_private.require_external_minimal_receipt();
