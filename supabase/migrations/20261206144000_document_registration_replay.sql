-- The caller holds the envelope lock before checking an existing upload.
create function al_private.registered_document_replay(
 p_org uuid,p_envelope uuid,p_id uuid,p_name text,p_sha256 text,p_byte_size bigint
) returns jsonb language plpgsql set search_path='' as $$
declare document public.al_documents;
begin
 select * into document from public.al_documents
 where organization_id=p_org and envelope_id=p_envelope and id=p_id;
 if not found then return null;end if;
 if document.name is distinct from p_name or document.sha256 is distinct from p_sha256
    or document.byte_size is distinct from p_byte_size then
  raise exception 'UPLOAD_CONFLICT';
 end if;
 return to_jsonb(document);
end
$$;
revoke all on function al_private.registered_document_replay(uuid,uuid,uuid,text,text,bigint) from public,anon,authenticated;

do $migration$
declare original text; revised text;
begin
 original := pg_get_functiondef('al_private.al_register_document(uuid,uuid,uuid,text,text,bigint)'::regprocedure);
 revised := replace(original,'perform al_private.lock_draft(p_org,p_envelope);',$body$
 perform al_private.lock_draft(p_org,p_envelope);
 declare replay jsonb := al_private.registered_document_replay(p_org,p_envelope,p_id,p_name,p_sha256,p_byte_size);
 begin
  if replay is not null then return replay;end if;
 end;
 $body$);
 if revised = original then raise exception 'DOCUMENT_REPLAY_PATCH_FAILED';end if;
 execute revised;

 original := pg_get_functiondef('public.al_flow_before_document_price(uuid,text,uuid,uuid,text,jsonb)'::regprocedure);
 revised := replace(original,$old$
   select to_jsonb(d) into s from public.al_documents d where id=(p_payload->>'id')::uuid and organization_id=o and envelope_id=e.id;
   if found then
    if s->>'sha256' is distinct from p_payload->>'sha256' or (s->>'byte_size')::bigint is distinct from (p_payload->>'byteSize')::bigint then raise exception 'UPLOAD_CONFLICT';end if;return s;
   end if;
$old$,$new$
   s:=al_private.registered_document_replay(o,e.id,(p_payload->>'id')::uuid,p_payload->>'name',p_payload->>'sha256',(p_payload->>'byteSize')::bigint);
   if s is not null then return s;end if;
$new$);
 if revised = original then raise exception 'DOCUMENT_FLOW_REPLAY_PATCH_FAILED';end if;
 execute revised;
end
$migration$;
