create function public.al_retry_document_scan(p_org uuid,p_envelope uuid,p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare document public.al_documents; job al_private.jobs;
begin
 perform al_private.lock_draft(p_org,p_envelope);

 -- Use the worker's job-before-document lock order.
 select * into job from al_private.jobs
 where organization_id=p_org and envelope_id=p_envelope and document_id=p_id and kind='scan_document'
 for update;
 if not found then raise exception 'DOCUMENT_NOT_FOUND'; end if;

 select * into strict document from public.al_documents
 where organization_id=p_org and envelope_id=p_envelope and id=p_id
 for update;
 if document.status='pending_scan' and job.status in ('pending','running') then
  return to_jsonb(document);
 end if;
 if document.status<>'rejected' or document.scan_report is not null or job.status<>'failed' then
  raise exception 'DOCUMENT_SCAN_NOT_RETRYABLE';
 end if;

 update al_private.jobs set status='pending',attempts=0,available_at=now(),
   lease_token=null,lease_until=null,last_error=null where id=job.id;
 update public.al_documents set status='pending_scan',page_count=null
 where id=document.id returning * into document;
 perform al_private.audit(p_org,p_envelope,'document.scan_retried',jsonb_build_object('document_id',p_id));
 return to_jsonb(document);
end
$$;
revoke all on function public.al_retry_document_scan(uuid,uuid,uuid) from public,anon;
grant execute on function public.al_retry_document_scan(uuid,uuid,uuid) to authenticated;
