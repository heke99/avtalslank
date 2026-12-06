create table al_private.draft_create_requests (
  organization_id uuid not null references public.al_organizations(id),
  actor_id uuid not null references auth.users(id),
  request_id uuid not null,
  title text not null,
  envelope_id uuid not null unique references public.al_envelopes(id),
  primary key (organization_id,actor_id,request_id)
);
alter table al_private.draft_create_requests enable row level security;
revoke all on al_private.draft_create_requests from public,anon,authenticated;

create function public.al_create_draft_once(p_org uuid,p_request_id uuid,p_title text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := al_private.actor();
  recorded al_private.draft_create_requests;
  result jsonb;
begin
  perform al_private.require_access(p_org);
  if p_request_id is null or length(trim(coalesce(p_title,''))) not between 2 and 160 then raise exception 'INVALID_DRAFT'; end if;
  perform pg_advisory_xact_lock(hashtextextended('draft-create:'||p_org||':'||actor||':'||p_request_id,0));
  select * into recorded from al_private.draft_create_requests
  where organization_id=p_org and actor_id=actor and request_id=p_request_id;
  if found then
    if recorded.title is distinct from trim(p_title) then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
    return (select to_jsonb(e) from public.al_envelopes e where e.organization_id=p_org and e.id=recorded.envelope_id);
  end if;
  result := public.al_save_draft(p_org,p_title);
  insert into al_private.draft_create_requests values(p_org,actor,p_request_id,trim(p_title),(result->>'id')::uuid);
  return result;
end
$$;
revoke all on function public.al_create_draft_once(uuid,uuid,text) from public,anon;
grant execute on function public.al_create_draft_once(uuid,uuid,text) to authenticated;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_flow_before_document_price(uuid,text,uuid,uuid,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$if p_action='fields' then
   if (p_payload->>'generation')::int is distinct from e.generation$old$,
    $new$if p_action='fields' then
   if (p_payload->>'generation')::int = e.generation-1 and p_payload->'fields' = e.fields then return to_jsonb(e);end if;
   if (p_payload->>'generation')::int is distinct from e.generation$new$);
  if revised=original then raise exception 'FIELDS_REPLAY_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
