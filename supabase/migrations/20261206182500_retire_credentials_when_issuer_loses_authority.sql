create function al_private.retire_membership_credentials() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  can_manage boolean := false;
  can_invite_admin boolean := false;
begin
  if tg_op='UPDATE' then
    can_manage := new.active and new.role in ('owner','admin');
    can_invite_admin := new.active and new.role='owner';
  end if;

  if not can_manage then
    update public.al_api_keys set revoked_at=now()
    where organization_id=old.organization_id and created_by=old.user_id and revoked_at is null;
  end if;

  update al_private.team_invitations invitation set revoked_at=now()
  where invitation.organization_id=old.organization_id and invitation.created_by=old.user_id
    and invitation.accepted_at is null and invitation.revoked_at is null
    and (not can_manage or (invitation.role='admin' and not can_invite_admin));
  return null;
end
$$;
revoke all on function al_private.retire_membership_credentials() from public,anon,authenticated;
create trigger al_retire_membership_credentials
after update of active,role or delete on public.al_memberships
for each row execute function al_private.retire_membership_credentials();

update public.al_api_keys key set revoked_at=now()
where key.revoked_at is null and not exists(
  select 1 from public.al_memberships member
  where member.organization_id=key.organization_id and member.user_id=key.created_by
    and member.active and member.role in ('owner','admin')
);

update al_private.team_invitations invitation set revoked_at=now()
where invitation.accepted_at is null and invitation.revoked_at is null and not exists(
  select 1 from public.al_memberships member
  where member.organization_id=invitation.organization_id and member.user_id=invitation.created_by
    and member.active and (member.role='owner' or (member.role='admin' and invitation.role<>'admin'))
);

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('al_private.al_issue_api_key(uuid,text,text,text,text[])'::regprocedure);
  revised := replace(original,
    $old$perform al_private.require_access(p_org,true);$old$,
    $new$perform 1 from public.al_organizations where id=p_org for update;
 perform al_private.require_access(p_org,true);$new$);
  if revised=original then raise exception 'API_KEY_ISSUER_LOCK_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('public.al_team_command(uuid,uuid,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$if exists(select 1 from public.al_memberships where organization_id=i.organization_id and user_id=p_actor and active)$old$,
    $new$if not exists(select 1 from public.al_memberships issuer
    where issuer.organization_id=i.organization_id and issuer.user_id=i.created_by
      and issuer.active and (issuer.role='owner' or (issuer.role='admin' and i.role<>'admin')))
  then raise exception 'INVALID_INVITATION';end if;
  if exists(select 1 from public.al_memberships where organization_id=i.organization_id and user_id=p_actor and active)$new$);
  if revised=original then raise exception 'INVITATION_ISSUER_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
