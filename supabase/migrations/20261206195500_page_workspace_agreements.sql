-- Use the same timestamp and ID cursor as the integrations API for the newest-first view.
create index al_envelopes_workspace_page on public.al_envelopes(organization_id,updated_at desc,id desc);

do $migration$
begin
  if to_regcollation('pg_catalog."sv-x-icu"') is not null then
    execute 'create collation al_private.workspace_swedish from pg_catalog."sv-x-icu"';
  else
    execute 'create collation al_private.workspace_swedish from pg_catalog."C"';
  end if;
end
$migration$;

create function public.al_list_workspace_agreements(
  p_org uuid, p_query text default '', p_status text default null,
  p_from date default null, p_to date default null, p_sort text default 'latest', p_limit integer default 100,
  p_after_time timestamptz default null, p_after_id uuid default null, p_after_title text default null
) returns setof public.al_envelopes
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.role() is distinct from 'authenticated' or not public.al_can_access(p_org) then
    raise exception 'ACCESS_DENIED';
  end if;
  if p_limit is null or p_limit not between 1 and 101
    or p_sort is null or p_sort not in ('latest','oldest','title')
    or length(coalesce(p_query,''))>160
    or (p_from is not null and p_to is not null and p_from>p_to)
    or (p_after_id is null)<>(p_after_time is null and p_after_title is null)
    or (p_after_id is not null and ((p_sort='title' and p_after_title is null) or (p_sort<>'title' and p_after_time is null))) then
    raise exception 'INVALID_QUERY';
  end if;
  return query
    select e.* from public.al_envelopes e
    where e.organization_id=p_org and (p_status is null or e.status=p_status)
      and strpos(lower(e.title),lower(trim(coalesce(p_query,''))))>0
      and (p_from is null or e.updated_at>=p_from::timestamp at time zone 'Europe/Stockholm')
      and (p_to is null or e.updated_at<(p_to+1)::timestamp at time zone 'Europe/Stockholm')
      and (p_after_id is null
        or (p_sort='latest' and (e.updated_at,e.id)<(p_after_time,p_after_id))
        or (p_sort='oldest' and (e.updated_at,e.id)>(p_after_time,p_after_id))
        or (p_sort='title' and (e.title collate al_private.workspace_swedish,e.id)>(p_after_title,p_after_id)))
    order by case when p_sort='latest' then e.updated_at end desc,
      case when p_sort='latest' then e.id end desc,
      case when p_sort='oldest' then e.updated_at end,
      case when p_sort='title' then e.title collate al_private.workspace_swedish end,e.id
    limit p_limit;
end
$$;
revoke all on function public.al_list_workspace_agreements(uuid,text,text,date,date,text,integer,timestamptz,uuid,text) from public, anon;
grant execute on function public.al_list_workspace_agreements(uuid,text,text,date,date,text,integer,timestamptz,uuid,text) to authenticated;

create function public.al_workspace_agreement_overview(p_org uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare summary jsonb;
begin
  if auth.role() is distinct from 'authenticated' or not public.al_can_access(p_org) then
    raise exception 'ACCESS_DENIED';
  end if;
  select jsonb_build_object(
    'total',count(*),
    'draft',count(*) filter (where e.status='draft'),
    'pending',count(*) filter (where e.status in ('sent','in_progress')),
    'finalizing',count(*) filter (where e.status='finalizing'),
    'completed',count(*) filter (where e.status='completed')
  ) into summary from public.al_envelopes e where e.organization_id=p_org;
  return summary;
end
$$;
revoke all on function public.al_workspace_agreement_overview(uuid) from public, anon;
grant execute on function public.al_workspace_agreement_overview(uuid) to authenticated;

-- Activity still identifies older agreements after the overview becomes bounded.
create or replace function al_private.al_activity(p_org uuid,p_limit int default 50,p_before_time timestamptz default null,p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.al_can_access(p_org) then raise exception 'ACCESS_DENIED'; end if;
  if p_limit is null or p_limit not between 1 and 200 or (p_before_time is null)<>(p_before_id is null) then
    raise exception 'INVALID_PAGE';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(page) || jsonb_build_object('envelope_title',e.title) order by page.created_at desc,page.id desc)
    from (
      select * from public.al_events where organization_id=p_org
        and (p_before_time is null or (created_at,id)<(p_before_time,p_before_id))
      order by created_at desc,id desc limit p_limit
    ) page
    left join public.al_envelopes e on e.id=page.envelope_id and e.organization_id=page.organization_id
  ),'[]');
end
$$;
