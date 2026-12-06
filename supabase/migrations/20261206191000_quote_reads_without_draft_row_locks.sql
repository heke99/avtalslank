do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('al_private.document_quote(uuid,uuid)'::regprocedure);
  revised := replace(original,
    $old$perform pg_advisory_xact_lock_shared(hashtextextended('al-document-default',0));$old$, '');
  revised := replace(revised, 'limit 1 for share;', 'limit 1;');
  if revised=original or strpos(revised,'pg_advisory_xact_lock_shared')>0 or strpos(revised,'for share')>0 then
    raise exception 'QUOTE_READ_LOCK_PATCH_FAILED';
  end if;
  execute revised;
end
$migration$;

-- Mutating sends take the price-context and draft locks in al_flow_command.
-- The read uses one snapshot for the displayed terms, contacts and hash.
create function al_private.read_review_quote(p_org uuid,p_envelope uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare q jsonb;
begin
  if not exists(select 1 from public.al_envelopes where organization_id=p_org and id=p_envelope)
    then raise exception 'ENVELOPE_NOT_FOUND';end if;
  select price_quote into q from al_private.signing_cases where organization_id=p_org and envelope_id=p_envelope;
  if q is not null then return q;end if;
  q := al_private.document_quote(p_org,p_envelope);
  select al_private.bind_review_hash(q, review.snapshot, e.expires_days)
      || jsonb_build_object('review',al_private.review_summary(review.snapshot,e.expires_days))
    into strict q
    from public.al_envelopes e
    cross join lateral (select al_private.flow_snapshot(p_org,p_envelope) as snapshot) review
    where e.id=p_envelope and e.organization_id=p_org;
  return q;
end
$$;
revoke all on function al_private.read_review_quote(uuid,uuid) from public,anon,authenticated;
alter function al_private.document_quote(uuid,uuid) stable;
create or replace function public.al_document_quote(p_actor uuid,p_key_hash text,p_org uuid,p_envelope uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid;
begin
  o := al_private.flow_context(p_actor,p_key_hash,p_org,true);
  perform set_config('al.complimentary_actor',coalesce(case when p_key_hash is null then p_actor::text end,''),true);
  return al_private.read_review_quote(o,p_envelope);
end
$$;
