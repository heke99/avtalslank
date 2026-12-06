create function al_private.signing_worker_ready(p_key_fingerprint text)
returns boolean language sql stable set search_path='' as $$
 select exists (
   select 1 from al_private.signing_worker
   where id='main' and ready and heartbeat_at>now()-interval '2 minutes'
     and key_fingerprint=p_key_fingerprint
 );
$$;
revoke all on function al_private.signing_worker_ready(text) from public,anon,authenticated;

do $migration$
declare original text; revised text;
begin
 original := pg_get_functiondef('public.al_flow_before_document_price(uuid,text,uuid,uuid,text,jsonb)'::regprocedure);
 revised := replace(original,
   $old$exists(select 1 from al_private.signing_worker where id='main' and ready and heartbeat_at>now()-interval '2 minutes' and key_fingerprint=p_payload->>'keyFingerprint')$old$,
   $new$al_private.signing_worker_ready(p_payload->>'keyFingerprint')$new$);
 if revised = original then raise exception 'SIGNING_READINESS_PATCH_FAILED'; end if;
 execute revised;
end
$migration$;

create function public.al_operational_status(p_actor uuid,p_key_hash text,p_org uuid,p_key_fingerprint text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare status jsonb;
begin
 status := public.al_operational_status(p_actor,p_key_hash,p_org);
 return status || jsonb_build_object('signingConfigured',
   al_private.signing_worker_ready(p_key_fingerprint) and exists (
     select 1 from al_private.capabilities where method='email_approval' and enabled
   )
 );
end
$$;
revoke all on function public.al_operational_status(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.al_operational_status(uuid,text,uuid,text) to service_role;
