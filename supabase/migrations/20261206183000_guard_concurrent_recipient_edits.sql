create function public.al_edit_recipient_checked(
  p_org uuid, p_envelope uuid, p_id uuid, p_name text, p_email text,
  p_method text, p_original_name text, p_original_email text, p_original_method text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare current_recipient public.al_recipients;
begin
  perform al_private.lock_draft(p_org,p_envelope);
  select * into current_recipient from public.al_recipients
  where organization_id=p_org and envelope_id=p_envelope and id=p_id;
  if not found then raise exception 'RECIPIENT_NOT_FOUND'; end if;
  if (current_recipient.name,current_recipient.email,current_recipient.method)
    is distinct from (p_original_name,p_original_email,p_original_method)
  then raise exception 'VERSION_CONFLICT'; end if;
  return al_private.al_edit_recipient(p_org,p_envelope,p_id,p_name,p_email,p_method);
end
$$;
revoke all on function public.al_edit_recipient_checked(uuid,uuid,uuid,text,text,text,text,text,text) from public,anon;
grant execute on function public.al_edit_recipient_checked(uuid,uuid,uuid,text,text,text,text,text,text) to authenticated;
