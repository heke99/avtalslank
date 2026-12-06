create index al_contacts_workspace_page
  on public.al_contacts(organization_id,archived,name,id);

create function public.al_list_workspace_contacts(
  p_org uuid, p_archived boolean default false, p_query text default '',
  p_limit integer default 200, p_after_name text default null, p_after_id uuid default null
) returns setof public.al_contacts
language plpgsql stable security invoker set search_path = '' as $$
begin
  if auth.role() is distinct from 'authenticated' or not public.al_can_access(p_org) then
    raise exception 'ACCESS_DENIED';
  end if;
  if p_limit is null or p_limit not between 1 and 201 or p_archived is null
    or length(coalesce(p_query,'')) > 160 or (p_after_name is null) <> (p_after_id is null) then
    raise exception 'INVALID_QUERY';
  end if;
  return query
    select c.* from public.al_contacts c
    where c.organization_id = p_org and c.archived = p_archived
      and (p_after_id is null or (c.name,c.id) > (p_after_name,p_after_id))
      and strpos(lower(concat_ws(' ',c.name,c.email,c.company)),lower(trim(coalesce(p_query,'')))) > 0
    order by c.name,c.id
    limit p_limit;
end
$$;
revoke all on function public.al_list_workspace_contacts(uuid,boolean,text,integer,text,uuid) from public, anon;
grant execute on function public.al_list_workspace_contacts(uuid,boolean,text,integer,text,uuid) to authenticated;
