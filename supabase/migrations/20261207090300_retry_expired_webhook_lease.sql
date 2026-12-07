-- An interrupted webhook worker retains the event ID. The consumer contract
-- deduplicates by that ID, so a bounded retry does not create a new event.
do $migration$
declare before text; after text;
begin
 before:=pg_get_functiondef('public.al_signing_worker(text,uuid,uuid,jsonb)'::regprocedure);
 after:=replace(before,$from$where status = 'running' and lease_until <= now() and kind in ('invitation','webhook','completion');$from$,$to$
    where status = 'running' and lease_until <= now() and kind in ('invitation','completion');
  update al_private.signing_outbox
    set status=case when attempts>=5 then 'failed' else 'pending' end,
      available_at=case when attempts>=5 then available_at else now()+interval '30 seconds' end,
      last_error=case when attempts>=5 then 'WEBHOOK_ATTEMPTS_EXHAUSTED' else 'WEBHOOK_LEASE_EXPIRED_RETRY' end,
      lease_token=null,lease_until=null
    where status='running' and lease_until<=now() and kind='webhook';$to$);
 if before=after then raise exception 'WEBHOOK_LEASE_RECOVERY_PATCH_FAILED'; end if;
 execute after;
end $migration$;
