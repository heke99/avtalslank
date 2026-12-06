-- Keep the existing quote/send contract while binding it to the reviewed draft.
create function al_private.bind_review_hash(p_quote jsonb, p_snapshot jsonb, p_expires_days integer)
returns jsonb language sql immutable strict set search_path='' as $$
 select p_quote || jsonb_build_object('hash', encode(sha256(convert_to(
   jsonb_build_array(p_quote->>'hash', p_snapshot, p_expires_days)::text,
   'UTF8'
 )), 'hex'));
$$;
revoke all on function al_private.bind_review_hash(jsonb,jsonb,integer) from public,anon,authenticated;

create function al_private.review_summary(p_snapshot jsonb,p_expires_days integer)
returns jsonb language sql immutable strict set search_path='' as $$
 select jsonb_build_object(
   'title', p_snapshot->'envelope'->'title',
   'message', p_snapshot->'envelope'->'message',
   'sequential', p_snapshot->'envelope'->'sequential',
   'expiresDays', p_expires_days,
   'fields', p_snapshot->'envelope'->'fields',
   'documents', (select jsonb_agg(jsonb_build_object('id',d->'id','name',d->'name') order by n)
                 from jsonb_array_elements(p_snapshot->'documents') with ordinality as x(d,n)),
   'recipients', (select jsonb_agg(jsonb_build_object('id',r->'id','name',r->'name','email',r->'email','method',r->'method') order by n)
                  from jsonb_array_elements(p_snapshot->'recipients') with ordinality as x(r,n))
 );
$$;
revoke all on function al_private.review_summary(jsonb,integer) from public,anon,authenticated;

do $migration$
declare original text; revised text;
begin
 original := pg_get_functiondef('public.al_document_quote(uuid,text,uuid,uuid)'::regprocedure);
 revised := replace(original, 'return al_private.document_quote(o,p_envelope);', $body$
  q := al_private.document_quote(o,p_envelope);
  select al_private.bind_review_hash(q, review.snapshot, e.expires_days)
         || jsonb_build_object('review', al_private.review_summary(review.snapshot,e.expires_days))
    into strict q
    from public.al_envelopes e
    cross join lateral (select al_private.flow_snapshot(o,p_envelope) as snapshot) review
    where e.id=p_envelope and e.organization_id=o;
  return q;
 $body$);
 if revised = original then raise exception 'REVIEW_QUOTE_PATCH_FAILED'; end if;
 execute revised;

 original := pg_get_functiondef('public.al_flow_command(uuid,text,uuid,uuid,text,jsonb)'::regprocedure);
 revised := replace(original,
   'if not coalesce((q->>''complimentary'')::boolean,false) and q->>''hash'' is distinct from p_payload->>''priceHash'' then',
   $body$
   select al_private.bind_review_hash(q,c.snapshot,e.expires_days) into strict q
   from al_private.signing_cases c
   join public.al_envelopes e on e.id=c.envelope_id and e.organization_id=c.organization_id
   where c.envelope_id=p_envelope and c.organization_id=o;
   if q->>'hash' is distinct from p_payload->>'priceHash' then
   $body$);
 if revised = original then raise exception 'REVIEW_SEND_PATCH_FAILED'; end if;
 original := revised;
 revised := replace(original,
   'update al_private.signing_cases set price_quote=q where envelope_id=p_envelope;',
   $body$
   update al_private.signing_cases set price_quote=q||jsonb_build_object('reviewBound',true)
   where envelope_id=p_envelope and organization_id=o;
   $body$);
 if revised = original then raise exception 'REVIEW_VERSION_PATCH_FAILED'; end if;
 original := revised;
 revised := replace(original,
   'if p_action=''send'' and not existing then',
   $body$
 if p_action='send' and existing then
   select price_quote into strict q from al_private.signing_cases
   where envelope_id=p_envelope and organization_id=o;
   if q->'reviewBound'='true'::jsonb then
     if q->'generation' is distinct from p_payload->'generation' then raise exception 'VERSION_CONFLICT'; end if;
     if q->>'hash' is distinct from p_payload->>'priceHash' then raise exception 'PRICE_CHANGED'; end if;
   end if;
 end if;
 if p_action='send' and not existing then
   $body$);
 if revised = original then raise exception 'REVIEW_REPLAY_PATCH_FAILED'; end if;
 execute revised;
end
$migration$;
