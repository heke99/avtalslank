do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_platform_commercial(text,uuid,jsonb)'::regprocedure);
  revised := replace(original,
    $old$'failedJobs',(select count(*) from al_private.jobs where status='failed')$old$,
    $new$'failedJobs',(select count(*) from al_private.jobs where status='failed'),
      'failedScanJobs',(select count(*) from al_private.jobs where kind='scan_document' and status='failed'),
      'failedFinalizeJobs',(select count(*) from al_private.signing_outbox where kind='finalize' and status='failed')$new$);
  if revised = original then raise exception 'FAILED_JOB_METRICS_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('public.al_usage_by_month(uuid,text)'::regprocedure);
  revised := replace(original,
    $old$'billing_model',billing->'model'$old$,
    $new$'billing_model',billing->'model','billing_as_of',statement_timestamp()$new$);
  if revised = original then raise exception 'BILLING_AS_OF_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
