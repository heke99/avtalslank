create table al_private.agreement_support_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.al_organizations(id),
  envelope_id uuid not null,
  case_reference text not null check(length(case_reference) between 4 and 80),
  support_user uuid not null references auth.users(id),
  granted_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '1 hour',
  revoked_at timestamptz,
  foreign key(organization_id,envelope_id) references public.al_envelopes(organization_id,id)
);
alter table al_private.agreement_support_grants enable row level security;
revoke all on al_private.agreement_support_grants from public,anon,authenticated;

create function public.al_manage_agreement_support(
  p_org uuid, p_action text, p_case text default null,
  p_envelope uuid default null, p_support_user uuid default null, p_grant uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=auth.uid(); access_grant al_private.agreement_support_grants;
begin
  if auth.role() is distinct from 'authenticated' or not exists(
    select 1 from public.al_memberships where organization_id=p_org and user_id=actor_id and role='owner' and active
  ) then raise exception 'ACCESS_DENIED'; end if;
  if p_action='list' then
    return coalesce((select jsonb_agg(to_jsonb(row) order by row.created_at desc,row.id desc) from (
      select id,envelope_id,case_reference,support_user,expires_at,created_at,revoked_at
      from al_private.agreement_support_grants where organization_id=p_org order by created_at desc,id desc limit 25
    ) row),'[]');
  elsif p_action='grant' then
    if length(trim(coalesce(p_case,''))) not between 4 and 80 or not exists(
      select 1 from al_private.platform_admins where user_id=p_support_user and active
    ) or not exists(
      select 1 from public.al_envelopes where organization_id=p_org and id=p_envelope
    ) then raise exception 'INVALID_SUPPORT_GRANT'; end if;
    insert into al_private.agreement_support_grants(organization_id,envelope_id,case_reference,support_user,granted_by)
    values(p_org,p_envelope,trim(p_case),p_support_user,actor_id) returning * into access_grant;
  elsif p_action='revoke' then
    update al_private.agreement_support_grants set revoked_at=now()
    where id=p_grant and organization_id=p_org and revoked_at is null returning * into access_grant;
    if not found then raise exception 'INVALID_SUPPORT_GRANT'; end if;
  else
    raise exception 'INVALID_ACTION';
  end if;
  insert into al_private.platform_audit(actor_id,organization_id,action,reason,metadata)
  values(actor_id,p_org,'support.agreement.'||p_action,access_grant.case_reference,
    jsonb_build_object('grant_id',access_grant.id,'envelope_id',access_grant.envelope_id,'support_user',access_grant.support_user));
  return jsonb_build_object('id',access_grant.id,'expiresAt',access_grant.expires_at);
end
$$;

create function public.al_read_agreement_support(p_org uuid,p_grant uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=al_private.require_platform_admin(); access_grant al_private.agreement_support_grants; result jsonb;
begin
  select * into access_grant from al_private.agreement_support_grants
  where id=p_grant and organization_id=p_org and support_user=actor_id and revoked_at is null and expires_at>now() for share;
  if not found then raise exception 'SUPPORT_GRANT_INACTIVE'; end if;
  select jsonb_build_object('id',e.id,'title',e.title,'status',e.status,'updatedAt',e.updated_at,
    'caseReference',access_grant.case_reference,'expiresAt',access_grant.expires_at) into strict result
  from public.al_envelopes e where e.id=access_grant.envelope_id and e.organization_id=access_grant.organization_id;
  insert into al_private.platform_audit(actor_id,organization_id,action,reason,metadata)
  values(actor_id,p_org,'support.agreement.read',access_grant.case_reference,
    jsonb_build_object('scope','agreement_status','grant_id',access_grant.id,'envelope_id',access_grant.envelope_id));
  return result;
end
$$;
revoke all on function public.al_manage_agreement_support(uuid,text,text,uuid,uuid,uuid),public.al_read_agreement_support(uuid,uuid) from public,anon;
grant execute on function public.al_manage_agreement_support(uuid,text,text,uuid,uuid,uuid),public.al_read_agreement_support(uuid,uuid) to authenticated;
