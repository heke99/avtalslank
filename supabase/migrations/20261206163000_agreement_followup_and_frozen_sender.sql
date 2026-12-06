alter table al_private.signing_cases add column sender_name text;

create function al_private.freeze_signing_sender() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select name into strict new.sender_name
  from public.al_organizations
  where id = new.organization_id;
  return new;
end
$$;
revoke all on function al_private.freeze_signing_sender() from public, anon, authenticated;
create trigger al_freeze_signing_sender before insert on al_private.signing_cases
for each row execute function al_private.freeze_signing_sender();

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_signer_command(text,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$view:=jsonb_build_object('title',$old$,
    $new$view:=jsonb_build_object('senderName',c.sender_name,
      'downloadUntil',case when e.status='completed' and r.status='signed'
        then greatest(l.expires_at,c.finalized_at+interval '14 days') end,'title',$new$);
  if revised = original then raise exception 'SIGNER_SENDER_PROJECTION_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;

create function public.al_agreement_followup(p_org uuid, p_envelope uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare deadline timestamptz; declined jsonb;
begin
  if not public.al_can_access(p_org) or not exists (
    select 1 from public.al_envelopes where organization_id = p_org and id = p_envelope
  ) then raise exception 'ACCESS_DENIED' using errcode = '42501'; end if;

  select expires_at into deadline from al_private.signing_cases
  where organization_id = p_org and envelope_id = p_envelope;

  if public.al_can_access(p_org,true) then
    select jsonb_build_object('recipientName', recipient.name, 'reason', nullif(trim(link.decision->>'reason'), ''))
    into declined
    from al_private.signing_links link
    join public.al_recipients recipient on recipient.id = link.recipient_id
      and recipient.organization_id = p_org and recipient.envelope_id = p_envelope
    where link.envelope_id = p_envelope and link.decision->>'intent' = 'decline'
    order by link.consumed_at desc nulls last limit 1;
  end if;
  return jsonb_build_object('expiresAt', deadline, 'declined', declined);
end
$$;
revoke all on function public.al_agreement_followup(uuid,uuid) from public, anon;
grant execute on function public.al_agreement_followup(uuid,uuid) to authenticated;

create function public.al_team_member_labels(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform al_private.require_access(p_org, true);
  return coalesce((
    select jsonb_object_agg(member.user_id, identity.email)
    from public.al_memberships member
    join auth.users identity on identity.id = member.user_id
    where member.organization_id = p_org and identity.email is not null
  ), '{}'::jsonb);
end
$$;
revoke all on function public.al_team_member_labels(uuid) from public, anon;
grant execute on function public.al_team_member_labels(uuid) to authenticated;
