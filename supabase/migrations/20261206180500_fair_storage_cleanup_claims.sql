alter table al_private.storage_cleanup add column last_attempt_at timestamptz;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_storage_cleanup_batch()'::regprocedure);
  revised := replace(original,
    $old$return (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from
    (select bucket,path from al_private.storage_cleanup where removed_at is null order by scheduled_at,bucket,path limit 20)x);$old$,
    $new$with candidates as (
      select bucket,path from al_private.storage_cleanup
      where removed_at is null and (last_attempt_at is null or last_attempt_at<=now()-interval '1 minute')
      order by last_attempt_at nulls first,scheduled_at,bucket,path
      limit 20 for update skip locked
    ), claimed as (
      update al_private.storage_cleanup q set last_attempt_at=now()
      from candidates where q.bucket=candidates.bucket and q.path=candidates.path
      returning q.bucket,q.path
    )
    select coalesce(jsonb_agg(to_jsonb(claimed) order by bucket,path),'[]') into claimed_paths from claimed;
  return claimed_paths;$new$);
  if revised = original then raise exception 'CLEANUP_FAIR_CLAIM_PATCH_FAILED'; end if;
  original := revised;
  revised := replace(original, 'declare obj record;', 'declare obj record; claimed_paths jsonb;');
  if revised = original then raise exception 'CLEANUP_CLAIM_VARIABLE_PATCH_FAILED'; end if;
  original := revised;
  revised := replace(original,
    $old$where c.envelope_id::text=split_part(obj.name,'/',2) and f->>'path'=obj.name) then continue;end if;$old$,
    $new$where c.envelope_id::text=split_part(obj.name,'/',2) and f->>'path'=obj.name)
        or exists(select 1 from al_private.signing_outbox j
          where j.kind='finalize' and j.status='running' and j.lease_until>now()
            and obj.name like j.organization_id::text||'/'||j.envelope_id::text||'/'||j.lease_token::text||'/%')
      then continue;end if;$new$);
  if revised = original then raise exception 'CLEANUP_ACTIVE_LEASE_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
