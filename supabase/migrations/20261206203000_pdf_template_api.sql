create function public.al_pdf_template_api(p_key_hash text,p_action text,p_id uuid,p_payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  api_key public.al_api_keys;
  object_path text;
  asset al_private.pdf_template_assets;
  template public.al_templates;
  request_key_value text;
  intent jsonb;
  recorded al_private.idempotency;
  source jsonb;
  target public.al_envelopes;
  output jsonb;
begin
  if auth.role() is distinct from 'service_role' or p_key_hash is null then raise exception 'SERVICE_REQUIRED'; end if;
  perform al_private.assert_key_live(p_key_hash);
  select * into strict api_key from public.al_api_keys where token_hash=p_key_hash;
  if p_id is null or p_action is null or p_action not in ('upload','scan','status','save','prepare_draft','finish_draft')
    or jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'INVALID_BODY'; end if;
  if p_action in ('prepare_draft','finish_draft') then
    if not array['templates:read','envelopes:write']<@api_key.scopes then raise exception 'SCOPE_DENIED'; end if;
  elsif not 'templates:write'=any(api_key.scopes) then
    raise exception 'SCOPE_DENIED';
  end if;
  perform set_config('al.actor',api_key.created_by::text,true);
  perform set_config('al.organization',api_key.organization_id::text,true);
  perform al_private.require_access(api_key.organization_id);
  object_path := api_key.organization_id::text||'/templates/'||p_id::text||'.pdf';
  if p_action='upload' then return jsonb_build_object('path',object_path); end if;
  if p_action='scan' then
    return jsonb_build_object('status',public.al_request_template_scan(
      api_key.organization_id,object_path,p_payload->>'sha256',(p_payload->>'byteSize')::bigint
    ));
  end if;
  if p_action='status' then
    select * into asset from al_private.pdf_template_assets where organization_id=api_key.organization_id and path=object_path;
    if not found then raise exception 'UPLOAD_NOT_FOUND'; end if;
    return jsonb_build_object('status',asset.status,'pages',asset.page_count);
  end if;
  if p_action='save' then
    return public.al_save_pdf_template(api_key.organization_id,p_payload->>'name',p_payload->'fields',object_path,
      (p_payload->>'templateId')::uuid,(p_payload->>'version')::integer);
  end if;

  request_key_value := p_payload->>'requestKey';
  if request_key_value is null or length(request_key_value) not between 8 and 120 then
    raise exception 'IDEMPOTENCY_KEY_REQUIRED';
  end if;
  intent := p_payload->'intent';
  if jsonb_typeof(intent) is distinct from 'object' or length(trim(coalesce(intent->>'title',''))) not between 2 and 160
    or coalesce(intent->>'version','') !~ '^[1-9][0-9]{0,8}$'
    or coalesce(intent->>'valuesHash','') !~ '^[0-9a-f]{64}$' then raise exception 'INVALID_BODY'; end if;
  intent := intent || jsonb_build_object('templateId',p_id);
  perform pg_advisory_xact_lock(hashtextextended('al-pdf-draft:'||p_key_hash||':'||request_key_value,0));
  select * into recorded from al_private.idempotency
  where key_hash=p_key_hash and operation='pdf_template_draft' and request_key=request_key_value for update;
  if found then
    if recorded.payload->'intent' is distinct from intent then raise exception 'IDEMPOTENCY_CONFLICT' using errcode='40001'; end if;
    if recorded.response is not null then return jsonb_build_object('result',recorded.response); end if;
    if recorded.created_at<now()-interval '1 day' then raise exception 'TEMPLATE_DRAFT_EXPIRED'; end if;
    source := recorded.payload->'source';
  elsif p_action='prepare_draft' then
    select * into template from public.al_templates
    where id=p_id and organization_id=api_key.organization_id and pdf_path is not null for share;
    if not found then raise exception 'TEMPLATE_NOT_FOUND'; end if;
    if template.version<>(intent->>'version')::integer then raise exception 'VERSION_CONFLICT' using errcode='40001'; end if;
    select * into asset from al_private.pdf_template_assets
    where organization_id=api_key.organization_id and path=template.pdf_path and status='ready';
    if not found then raise exception 'DOCUMENT_SCAN_REQUIRED'; end if;
    source := jsonb_build_object('path',asset.path,'sha256',asset.sha256,'fields',template.fields,
      'organizationId',api_key.organization_id,'envelopeId',gen_random_uuid(),'documentId',gen_random_uuid());
    insert into al_private.idempotency(key_hash,operation,request_key,payload)
    values(p_key_hash,'pdf_template_draft',request_key_value,jsonb_build_object('intent',intent,'source',source));
  else
    raise exception 'INVALID_BODY';
  end if;
  if p_action='prepare_draft' then return jsonb_build_object('source',source); end if;

  insert into public.al_envelopes(id,organization_id,title,created_by)
  values((source->>'envelopeId')::uuid,api_key.organization_id,trim(intent->>'title'),api_key.created_by)
  returning * into target;
  perform al_private.audit(api_key.organization_id,target.id,'envelope.draft_saved',
    jsonb_build_object('generation',target.generation,'template_id',p_id,'template_version',(intent->>'version')::integer));
  output := jsonb_build_object('envelope',to_jsonb(target),'document',public.al_register_document(api_key.organization_id,
    target.id,(source->>'documentId')::uuid,'ifylld-mall.pdf',p_payload->>'sha256',(p_payload->>'byteSize')::bigint));
  update al_private.idempotency set response=output
  where key_hash=p_key_hash and operation='pdf_template_draft' and request_key=request_key_value;
  return jsonb_build_object('result',output);
end
$$;
revoke all on function public.al_pdf_template_api(text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.al_pdf_template_api(text,text,uuid,jsonb) to service_role;

create index al_idempotency_pending_pdf_source on al_private.idempotency ((payload->'source'->>'path'),created_at)
  where operation='pdf_template_draft' and response is null;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_storage_cleanup_batch()'::regprocedure);
  revised := replace(original,
    $old$or exists(select 1 from public.al_templates where pdf_path=obj.name) then continue;end if;$old$,
    $new$or exists(select 1 from public.al_templates where pdf_path=obj.name)
      or exists(select 1 from al_private.idempotency reservation where reservation.operation='pdf_template_draft'
        and reservation.response is null and reservation.created_at>now()-interval '1 day'
        and reservation.payload->'source'->>'path'=obj.name) then continue;end if;$new$);
  if revised=original then raise exception 'PDF_TEMPLATE_DRAFT_CLEANUP_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
