create table al_private.api_key_rotations (
  replacement_id uuid primary key references public.al_api_keys(id),
  original_id uuid not null references public.al_api_keys(id),
  confirm_by timestamptz not null,
  confirmed_at timestamptz
);
alter table al_private.api_key_rotations enable row level security;
revoke all on al_private.api_key_rotations from public,anon,authenticated;

create function public.al_plan_api_key_rotation(p_actor uuid,p_org uuid,p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  organization uuid;
  original public.al_api_keys;
  replacement public.al_api_keys;
  rotation al_private.api_key_rotations;
  target uuid;
  deadline timestamptz;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_REQUIRED'; end if;
  organization := al_private.flow_context(p_actor,null,p_org,true);
  perform 1 from public.al_organizations where id=organization for update;
  perform al_private.require_access(organization,true);
  target := (p_payload->>'id')::uuid;
  if p_action='stage' then
    select * into original from public.al_api_keys where id=target and organization_id=organization for update;
    if not found or original.revoked_at is not null or original.expires_at<=now() then raise exception 'KEY_NOT_ACTIVE'; end if;
    if exists (select 1 from al_private.api_key_rotations where replacement_id=target and confirmed_at is null)
      then raise exception 'KEY_ROTATION_PENDING'; end if;
    if exists (
      select 1 from al_private.api_key_rotations candidate
      join public.al_api_keys k on k.id=candidate.replacement_id
      where candidate.original_id=original.id and candidate.confirmed_at is null
        and candidate.confirm_by>now() and k.revoked_at is null
    ) then raise exception 'KEY_ROTATION_PENDING'; end if;
    deadline := least(original.expires_at,now()+interval '24 hours');
    target := public.al_issue_api_key(organization,original.name,p_payload->>'prefix',p_payload->>'tokenHash',original.scopes);
    update public.al_api_keys set expires_at=deadline where id=target returning * into replacement;
    insert into al_private.api_key_rotations(replacement_id,original_id,confirm_by) values(target,original.id,deadline);
    perform al_private.audit(organization,null,'api_key.rotation_staged',jsonb_build_object('previous_id',original.id,'id',target));
    return jsonb_build_object('id',target,'prefix',replacement.prefix,'expiresAt',deadline);
  elsif p_action='confirm' then
    select * into replacement from public.al_api_keys where id=target and organization_id=organization for update;
    if not found then raise exception 'KEY_NOT_FOUND'; end if;
    select * into rotation from al_private.api_key_rotations where replacement_id=target for update;
    if not found then raise exception 'KEY_ROTATION_NOT_FOUND'; end if;
    if rotation.confirmed_at is not null then return jsonb_build_object('id',target,'confirmed',true); end if;
    if replacement.revoked_at is not null or rotation.confirm_by<=now() then raise exception 'KEY_NOT_ACTIVE'; end if;
    select * into strict original from public.al_api_keys where id=rotation.original_id and organization_id=organization for update;
    if original.revoked_at is not null or original.expires_at<=now() then raise exception 'KEY_NOT_ACTIVE'; end if;
    update public.al_api_keys set expires_at=original.expires_at where id=target;
    update al_private.api_key_rotations set confirmed_at=now() where replacement_id=target;
    update public.al_api_keys set revoked_at=now() where id=original.id;
    perform al_private.audit(organization,null,'api_key.rotated',jsonb_build_object('previous_id',original.id,'id',target));
    return jsonb_build_object('id',target,'confirmed',true);
  end if;
  raise exception 'UNKNOWN_ACTION';
end
$$;
revoke all on function public.al_plan_api_key_rotation(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.al_plan_api_key_rotation(uuid,uuid,text,jsonb) to service_role;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_manage_keys(uuid,uuid,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$'revoked_at',revoked_at,'created_at',created_at)$old$,
    $new$'revoked_at',revoked_at,'created_at',created_at,'rotates_key_id',(
       select rotation.original_id from al_private.api_key_rotations rotation
       where rotation.replacement_id=x.id and rotation.confirmed_at is null and rotation.confirm_by>now()
    ))$new$);
  if revised=original then raise exception 'API_KEY_ROTATION_LIST_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;

create function al_private.revoke_pending_key_replacements() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.al_api_keys key set revoked_at=new.revoked_at
  from al_private.api_key_rotations rotation
  where rotation.original_id=new.id and rotation.confirmed_at is null
    and key.id=rotation.replacement_id and key.revoked_at is null;
  return null;
end
$$;
revoke all on function al_private.revoke_pending_key_replacements() from public,anon,authenticated;
create trigger al_revoke_pending_key_replacements after update of revoked_at on public.al_api_keys
for each row when (old.revoked_at is null and new.revoked_at is not null)
execute function al_private.revoke_pending_key_replacements();
