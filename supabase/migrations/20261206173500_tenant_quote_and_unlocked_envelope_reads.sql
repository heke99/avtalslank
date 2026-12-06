do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_document_quote(uuid,text,uuid,uuid)'::regprocedure);
  revised := replace(original,
    $old$select price_quote into q from al_private.signing_cases where envelope_id=p_envelope;$old$,
    $new$if not found then raise exception 'ENVELOPE_NOT_FOUND'; end if;
 select price_quote into q from al_private.signing_cases where organization_id=o and envelope_id=p_envelope;$new$);
  if revised = original then raise exception 'TENANT_QUOTE_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('public.al_flow_before_document_price(uuid,text,uuid,uuid,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$select * into e from public.al_envelopes where organization_id=o and id=p_envelope for update;$old$,
    $new$if p_action in ('read','download','deliveries') then
  select * into e from public.al_envelopes where organization_id=o and id=p_envelope;
 else
  select * into e from public.al_envelopes where organization_id=o and id=p_envelope for update;
 end if;$new$);
  if revised = original then raise exception 'READ_LOCK_PATCH_FAILED'; end if;
  original := revised;
  revised := replace(original,
    $old$select r.name from public.al_recipients r where r.organization_id=o and r.envelope_id=e.id
        and r.id::text=delivery.payload->>'recipientId'$old$,
    $new$select delivery_recipient.name from public.al_recipients delivery_recipient
      where delivery_recipient.organization_id=o and delivery_recipient.envelope_id=e.id
        and delivery_recipient.id::text=delivery.payload->>'recipientId'$new$);
  if revised = original then raise exception 'DELIVERY_RECIPIENT_NAME_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
