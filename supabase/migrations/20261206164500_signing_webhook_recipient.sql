create or replace function al_private.queue_signing_webhooks() returns trigger
language plpgsql security definer set search_path = '' as $$
declare endpoint public.al_webhook_endpoints; generation_value int; event_payload jsonb;
begin
  if new.kind not in ('envelope.sent','recipient.signed','envelope.declined','envelope.completed','envelope.expired','envelope.cancelled')
     or not exists(select 1 from al_private.signing_cases where organization_id = new.organization_id and envelope_id = new.envelope_id)
  then return new; end if;
  select generation into strict generation_value from public.al_envelopes
  where organization_id = new.organization_id and id = new.envelope_id;

  event_payload := jsonb_build_object('id',new.id,'organizationId',new.organization_id,'envelopeId',new.envelope_id,
    'type',new.kind,'occurredAt',to_char(new.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'generation',generation_value);
  if new.kind = 'recipient.signed' and exists (
    select 1 from public.al_recipients where organization_id = new.organization_id
      and envelope_id = new.envelope_id and id::text = new.metadata->>'recipient_id'
  ) then
    event_payload := event_payload || jsonb_build_object('recipientId',new.metadata->>'recipient_id');
  end if;
  for endpoint in select * from public.al_webhook_endpoints where organization_id = new.organization_id and active loop
    insert into al_private.signing_outbox(organization_id,envelope_id,kind,effect_key,payload)
    values(new.organization_id,new.envelope_id,'webhook','webhook:'||endpoint.id||':'||new.id,
      jsonb_build_object('endpointId',endpoint.id,'event',event_payload))
    on conflict do nothing;
  end loop;
  return new;
end
$$;
revoke all on function al_private.queue_signing_webhooks() from public, anon, authenticated;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_signing_worker(text,uuid,uuid,jsonb)'::regprocedure);
  revised := replace(original,
    $old$'snapshot',c.snapshot,'snapshotHash',$old$,
    $new$'snapshot',c.snapshot,'senderName',c.sender_name,'snapshotHash',$new$);
  if revised = original then raise exception 'WORKER_SENDER_PROJECTION_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
