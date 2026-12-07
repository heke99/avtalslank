create function public.al_signer_requires_trusted_network(p_hash text) returns boolean
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_REQUIRED'; end if;
 return exists(select 1 from al_private.signing_links l
   join al_private.external_signing_deliveries d on d.envelope_id=l.envelope_id
   where l.token_hash=p_hash);
end $$;
revoke all on function public.al_signer_requires_trusted_network(text) from public,anon,authenticated;
grant execute on function public.al_signer_requires_trusted_network(text) to service_role;

do $migration$
declare before text; after text;
begin
 before:=pg_get_functiondef('public.al_signer_decide(text,jsonb,jsonb)'::regprocedure);
 after:=replace(before,$from$ -- Existing command owns locks, expiry, frozen snapshot, consent and exact replay.$from$,$to$
 -- Edge authenticates the receipt before the service role enters this function.
 if p_payload->>'intent'='approve' and public.al_signer_requires_trusted_network(p_hash) then
  if p_network->>'source' is distinct from 'trusted_edge' or nullif(p_network->>'ip','') is null
   or length(p_network->>'ip')>45 or p_network->>'ip' !~ '^[0-9a-fA-F:.]+$'
   or nullif(p_network->>'observedAt','') is null
   or abs(extract(epoch from (statement_timestamp()-(p_network->>'observedAt')::timestamptz)))>120 then
   raise exception 'SIGNING_NETWORK_REQUIRED';
  end if;
  perform (p_network->>'ip')::inet;
 end if;
 -- Existing command owns locks, expiry, frozen snapshot, consent and exact replay.$to$);
 if before=after then raise exception 'NETWORK_RECEIPT_GUARD_PATCH_FAILED'; end if;
 before:=after;
 after:=replace(before,
  $from$'ip',case when p_network->>'source'='forwarded_unverified' and length(p_network->>'ip')<=45 then p_network->>'ip' else null end,'ipSource',case when p_network->>'source'='forwarded_unverified' then 'forwarded_unverified' else 'unavailable' end$from$,
  $to$'ip',case when p_network->>'source' in ('forwarded_unverified','trusted_edge') and length(p_network->>'ip')<=45 then p_network->>'ip' else null end,'ipSource',case when p_network->>'source' in ('forwarded_unverified','trusted_edge') then p_network->>'source' else 'unavailable' end$to$);
 if before=after then raise exception 'NETWORK_RECEIPT_STORAGE_PATCH_FAILED'; end if;
 -- Preserve the exact historic hash representation for the legacy mode.
 after:=replace(after,$from$  -- DB time and frozen snapshot participate;$from$,$to$
  if p_network->>'source'='trusted_edge' then
   ev:=ev||jsonb_build_object('ipObservedAt',p_network->>'observedAt');
  end if;
  -- DB time and frozen snapshot participate;$to$);
 execute after;
end $migration$;
