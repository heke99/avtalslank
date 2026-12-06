create function public.al_connected_api_replay(
  p_key_hash text, p_envelope uuid, p_action text, p_request_key text,
  p_intent jsonb, p_apply boolean default false, p_prepared jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  organization uuid;
  operation_name text;
  requested jsonb;
  replay al_private.idempotency;
  outcome jsonb;
begin
  if auth.role() is distinct from 'service_role' or p_key_hash is null then raise exception 'SERVICE_REQUIRED'; end if;
  organization := al_private.flow_context(null,p_key_hash,null,true);
  if p_request_key is null or length(p_request_key) not between 8 and 120 then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if p_action is null or p_action not in ('fields','register_document','send') or p_envelope is null
    or jsonb_typeof(p_intent) is distinct from 'object' or p_apply is null then raise exception 'INVALID_BODY'; end if;
  if not exists(select 1 from public.al_envelopes where organization_id = organization and id = p_envelope) then
    raise exception 'ENVELOPE_NOT_FOUND';
  end if;
  operation_name := 'connected:'||p_action;
  requested := jsonb_build_object('envelope',p_envelope,'intent',p_intent);
  insert into al_private.idempotency(key_hash,operation,request_key,payload)
  values(p_key_hash,operation_name,p_request_key,requested) on conflict do nothing;
  select * into replay from al_private.idempotency record
  where record.key_hash=p_key_hash and record.operation=operation_name
    and record.request_key=p_request_key for update;
  if replay.payload is distinct from requested then raise exception 'IDEMPOTENCY_CONFLICT' using errcode='40001'; end if;
  if replay.response is not null then return jsonb_build_object('data',replay.response,'found',true); end if;
  if not p_apply then return jsonb_build_object('found',false); end if;

  outcome := public.al_flow_command(null,p_key_hash,null,p_envelope,p_action,
    case when p_action='send' then p_prepared || p_intent else p_intent end);
  update al_private.idempotency record set response=outcome
  where record.key_hash=p_key_hash and record.operation=operation_name
    and record.request_key=p_request_key;
  return jsonb_build_object('data',outcome,'found',true);
end
$$;
revoke all on function public.al_connected_api_replay(text,uuid,text,text,jsonb,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.al_connected_api_replay(text,uuid,text,text,jsonb,boolean,jsonb) to service_role;
