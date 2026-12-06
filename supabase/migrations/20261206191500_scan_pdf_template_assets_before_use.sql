create table al_private.pdf_template_assets (
  path text primary key,
  organization_id uuid not null references public.al_organizations(id),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  byte_size bigint not null check(byte_size between 1 and 10485760),
  status text not null default 'pending' check(status in ('pending','running','ready','rejected','failed')),
  page_count integer check(page_count between 1 and 100),
  attempts integer not null default 0,
  lease uuid,
  lease_until timestamptz,
  created_at timestamptz not null default now()
);
alter table al_private.pdf_template_assets enable row level security;
revoke all on al_private.pdf_template_assets from public,anon,authenticated;

create function public.al_request_template_scan(p_org uuid,p_path text,p_sha256 text,p_byte_size bigint)
returns text language plpgsql security definer set search_path='' as $$
declare asset al_private.pdf_template_assets;
begin
  perform al_private.require_access(p_org);
  if split_part(p_path,'/',1) is distinct from p_org::text or not public.al_template_file_access(p_path,true)
    then raise exception 'ACCESS_DENIED'; end if;
  perform pg_advisory_xact_lock(hashtextextended('al:storage:'||p_path,0));
  if not exists(select 1 from storage.objects where bucket_id='al-documents' and name=p_path)
    or exists(select 1 from al_private.storage_cleanup where bucket='al-documents' and path=p_path)
    then raise exception 'UPLOAD_NOT_FOUND'; end if;
  insert into al_private.pdf_template_assets(organization_id,path,sha256,byte_size)
  values(p_org,p_path,p_sha256,p_byte_size) on conflict(path) do nothing;
  select * into strict asset from al_private.pdf_template_assets where path=p_path;
  if (asset.organization_id,asset.sha256,asset.byte_size) is distinct from (p_org,p_sha256,p_byte_size)
    then raise exception 'UPLOAD_CONFLICT'; end if;
  return asset.status;
end
$$;
revoke all on function public.al_request_template_scan(uuid,text,text,bigint) from public,anon;
grant execute on function public.al_request_template_scan(uuid,text,text,bigint) to authenticated;

create function public.al_claim_template_scan() returns jsonb
language plpgsql security definer set search_path='' as $$
declare asset al_private.pdf_template_assets;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_REQUIRED'; end if;
  update al_private.pdf_template_assets set status='failed',lease=null,lease_until=null
  where status='running' and lease_until<=now() and attempts>=5;
  select * into asset from al_private.pdf_template_assets
  where attempts<5 and (status='pending' or (status='running' and lease_until<=now()))
  order by created_at,path limit 1 for update skip locked;
  if not found then return null; end if;
  update al_private.pdf_template_assets set status='running',attempts=attempts+1,lease=gen_random_uuid(),lease_until=now()+interval '2 minutes'
  where path=asset.path returning * into asset;
  return jsonb_build_object('path',asset.path,'sha256',asset.sha256,'byteSize',asset.byte_size,'lease',asset.lease);
end
$$;

create function public.al_finish_template_scan(p_path text,p_lease uuid,p_status text,p_page_count integer default null)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_REQUIRED'; end if;
  if p_status not in ('ready','rejected','failed') or
    (p_status='ready' and (p_page_count is null or p_page_count not between 1 and 100))
    then raise exception 'SCAN_REPORT_INVALID'; end if;
  update al_private.pdf_template_assets set
    status=case when p_status='failed' and attempts<5 then 'pending' else p_status end,
    page_count=case when p_status='ready' then p_page_count end,lease=null,lease_until=null
  where path=p_path and lease=p_lease and lease_until>now() and status='running';
  if not found then raise exception 'LEASE_LOST'; end if;
end
$$;
revoke all on function public.al_claim_template_scan(),public.al_finish_template_scan(text,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.al_claim_template_scan(),public.al_finish_template_scan(text,uuid,text,integer) to service_role;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_template_file_access(text,boolean)'::regprocedure);
  revised := replace(original,$old$select 1 from public.al_templates where organization_id=org and pdf_path=p_path$old$,
    $body$select 1 from public.al_templates template
    join al_private.pdf_template_assets asset on asset.path=template.pdf_path and asset.organization_id=template.organization_id
    where template.organization_id=org and template.pdf_path=p_path and asset.status='ready'$body$);
  if revised=original then raise exception 'TEMPLATE_PDF_READ_GUARD_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('public.al_save_pdf_template(uuid,text,jsonb,text,uuid,integer)'::regprocedure);
  revised := replace(original,'declare saved jsonb;','declare saved jsonb; scanned_pages integer; existing public.al_templates;');
  revised := replace(revised,
    $old$saved:=public.al_save_template(p_org,p_name,p_fields,p_id,p_version);$old$,
    $new$select page_count into scanned_pages from al_private.pdf_template_assets where organization_id=p_org and path=p_path and status='ready';
 if scanned_pages is null then raise exception 'DOCUMENT_SCAN_REQUIRED';end if;
 if exists(select 1 from jsonb_array_elements(p_fields) field
   where jsonb_typeof(field->'page') is distinct from 'number' or (field->>'page')::numeric not between 0 and scanned_pages-1)
 then raise exception 'INVALID_TEMPLATE_LAYOUT';end if;
 select * into existing from public.al_templates where organization_id=p_org and pdf_path=p_path for update;
 if found and (p_id is null or (p_id=existing.id and p_version=existing.version-1)) then
   if existing.name=trim(p_name) and existing.fields=p_fields then return to_jsonb(existing);end if;
   raise exception 'VERSION_CONFLICT';
 end if;
 saved:=al_private.al_save_template(p_org,p_name,p_fields,p_id,p_version);$new$);
  if strpos(revised,'scanned_pages is null')=0 then raise exception 'TEMPLATE_PDF_VERIFIED_SAVE_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;

create or replace function public.al_save_template(p_org uuid,p_name text,p_fields jsonb,p_id uuid default null,p_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform al_private.require_access(p_org);
  perform 1 from public.al_templates where organization_id=p_org and id=p_id and pdf_path is not null for update;
  if found then raise exception 'TEMPLATE_PDF_EDITOR_REQUIRED'; end if;
  return al_private.al_save_template(p_org,p_name,p_fields,p_id,p_version);
end
$$;
revoke all on function public.al_save_template(uuid,text,jsonb,uuid,integer) from public,anon;
grant execute on function public.al_save_template(uuid,text,jsonb,uuid,integer) to authenticated,service_role;
