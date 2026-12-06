create function al_private.apply_document_allowance(p_org uuid,p_quote jsonb,p_base bigint) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  terms jsonb;
  period_start date;
  period_end date;
  included integer;
  used bigint;
  allocated integer;
  allocated_ids jsonb;
begin
  select offer.snapshot into terms
  from al_private.organization_commercial assignment
  join al_private.commercial_offers offer on offer.id=assignment.offer_id and offer.organization_id=assignment.organization_id
  where assignment.organization_id=p_org;
  if terms->>'model' not in ('hybrid','per_document') or coalesce((terms->>'includedDocuments')::integer,0)<=0 then
    return p_quote;
  end if;
  included := (terms->>'includedDocuments')::integer;
  if terms->>'interval'='year' then
    period_start := date_trunc('year',now() at time zone 'Europe/Stockholm')::date;
    period_end := (period_start + interval '1 year')::date;
  else
    period_start := date_trunc('month',now() at time zone 'Europe/Stockholm')::date;
    period_end := (period_start + interval '1 month')::date;
  end if;
  select coalesce(sum(jsonb_array_length(c.price_quote->'includedDocumentIds')),0) into used
  from al_private.signing_cases c
  join public.al_envelopes e on e.id=c.envelope_id and e.organization_id=c.organization_id
  where c.organization_id=p_org and e.status in ('sent','in_progress','finalizing','completed')
    and c.price_quote->>'quotaPeriodStart'=period_start::text and c.price_quote->>'quotaPeriodEnd'=period_end::text;
  allocated := least(jsonb_array_length(p_quote->'documentIds'),greatest(0,included-used));
  select coalesce(jsonb_agg(value order by ordinal),'[]') into allocated_ids
  from jsonb_array_elements(p_quote->'documentIds') with ordinality as documents(value,ordinal)
  where ordinal<=allocated;
  return p_quote || jsonb_build_object(
    'includedDocumentIds',allocated_ids, 'includedDocuments',allocated,
    'quotaPeriodStart',period_start,'quotaPeriodEnd',period_end,
    'includedDocumentUnitOre',(p_quote->>'unitOre')::bigint-p_base,
    'totalOre',(p_quote->>'totalOre')::bigint-allocated*p_base
  );
end
$$;
revoke all on function al_private.apply_document_allowance(uuid,jsonb,bigint) from public,anon,authenticated;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('al_private.document_quote(uuid,uuid)'::regprocedure);
  revised := replace(original,
    $old$if complimentary then q:=q||jsonb_build_object('complimentary',true);end if;return q||jsonb_build_object$old$,
    $new$if complimentary then q:=q||jsonb_build_object('complimentary',true);
  else q:=al_private.apply_document_allowance(p_org,q,t.document_ore);end if;
  return q||jsonb_build_object$new$);
  if revised=original then raise exception 'DOCUMENT_ALLOWANCE_QUOTE_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('public.al_flow_command(uuid,text,uuid,uuid,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$perform al_private.lock_document_price_context(o);$old$,
    $new$perform al_private.lock_document_price_context(o);
  if p_action='send' then
    perform pg_advisory_xact_lock(hashtextextended('al-document-allowance:'||o::text,0));
  end if;$new$);
  if revised=original then raise exception 'DOCUMENT_ALLOWANCE_LOCK_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('al_private.record_document_charges()'::regprocedure);
  revised := replace(original,
    $old$(new.price_quote->>'unitOre')::bigint$old$,
    $new$case when (new.price_quote->'includedDocumentIds') ? (d#>>'{}')
      then (new.price_quote->>'includedDocumentUnitOre')::bigint
      else (new.price_quote->>'unitOre')::bigint end$new$);
  if revised=original then raise exception 'DOCUMENT_ALLOWANCE_CHARGE_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
