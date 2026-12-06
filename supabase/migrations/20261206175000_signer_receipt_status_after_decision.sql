do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_signer_command(text,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$if l.revoked_at is not null or$old$,
    $new$if p_action='view' and l.consumed_at is not null
   and (
     (e.status='declined' and r.status in ('signed','declined')
        and now()<greatest(l.expires_at,e.updated_at+interval '14 days'))
     or (e.status='finalizing' and r.status='signed' and l.revoked_at is null
        and now()<l.expires_at+interval '14 days')
   ) then
  return jsonb_build_object(
    'title',c.snapshot->'envelope'->>'title',
    'recipient',jsonb_build_object('id',r.id,'name',r.name,'method',r.method,'status',r.status),
    'status',e.status,'snapshotHash',c.snapshot_hash,'expiresAt',l.expires_at,
    'fields','[]'::jsonb,'documents','[]'::jsonb,'waiting',false,
    'finalizationFailed',e.status='finalizing' and exists(
      select 1 from al_private.signing_outbox j
      where j.organization_id=e.organization_id and j.envelope_id=e.id
        and j.kind='finalize' and j.status='failed'));
 end if;
 if l.revoked_at is not null or$new$);
  if revised = original then raise exception 'SIGNER_RECEIPT_STATUS_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
