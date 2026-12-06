alter table al_private.signing_worker add column scan_ready boolean;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_signing_worker(text,uuid,uuid,jsonb)'::regprocedure);
  revised := replace(original,
    $old$insert into al_private.signing_worker values('main',now(),coalesce((p_payload->>'ready')::boolean,false),p_payload->>'keyFingerprint') on conflict(id) do update set heartbeat_at=now(),ready=excluded.ready,key_fingerprint=excluded.key_fingerprint;$old$,
    $new$insert into al_private.signing_worker(id,heartbeat_at,ready,key_fingerprint,scan_ready)
    values('main',now(),coalesce((p_payload->>'ready')::boolean,false),p_payload->>'keyFingerprint',(p_payload->>'scanReady')::boolean)
    on conflict(id) do update set heartbeat_at=now(),ready=excluded.ready,key_fingerprint=excluded.key_fingerprint,scan_ready=excluded.scan_ready;$new$);
  if revised = original then raise exception 'SCANNER_HEARTBEAT_PATCH_FAILED'; end if;
  original := revised;
  revised := replace(original,
    $old$set result=p_payload->'result',finalized_at=now()$old$,
    $new$set result=(p_payload->'result') || jsonb_build_object('publishedAt',now()),finalized_at=now()$new$);
  if revised = original then raise exception 'EVIDENCE_PUBLICATION_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('public.al_operational_status(uuid,text,uuid)'::regprocedure);
  revised := replace(original,
    $old$where id='main' and ready and heartbeat_at>now()$old$,
    $new$where id='main' and coalesce(scan_ready,ready) and heartbeat_at>now()$new$);
  if revised = original then raise exception 'SCANNER_STATUS_PATCH_FAILED'; end if;
  execute revised;

end
$migration$;
