alter table al_private.signing_outbox
  add column provider_status text check(provider_status in ('delayed','delivered','bounced','failed')),
  add column provider_poll_at timestamptz,
  add column provider_poll_lease uuid,
  add column provider_poll_until timestamptz,
  add column provider_poll_error text;

create index al_signing_outbox_provider_lookup
  on al_private.signing_outbox(coalesce(provider_poll_at,accepted_at),id)
  where status='accepted' and kind in ('invitation','completion')
    and provider_reference is not null and (provider_status is null or provider_status='delayed');

create function public.al_claim_resend_delivery_lookup() returns jsonb
language plpgsql security definer set search_path='' as $$
declare job al_private.signing_outbox;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_REQUIRED'; end if;
  select * into job from al_private.signing_outbox
  where status='accepted' and kind in ('invitation','completion')
    and provider_reference ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    and accepted_at > now()-interval '30 days'
    and (provider_status is null or provider_status='delayed')
    and coalesce(provider_poll_at,accepted_at)<=now()
    and (provider_poll_until is null or provider_poll_until<=now())
  order by coalesce(provider_poll_at,accepted_at),id limit 1 for update skip locked;
  if not found then return null; end if;
  update al_private.signing_outbox set provider_poll_lease=gen_random_uuid(),provider_poll_until=now()+interval '1 minute'
  where id=job.id returning * into job;
  return jsonb_build_object('id',job.id,'reference',job.provider_reference,'lease',job.provider_poll_lease);
end
$$;

create function public.al_finish_resend_delivery_lookup(p_job uuid,p_lease uuid,p_status text,p_error text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'SERVICE_REQUIRED'; end if;
  if (p_status is not null and p_status not in ('delayed','delivered','bounced','failed'))
    or (p_error is not null and p_error not in ('DELIVERY_STATUS_ACCESS_DENIED','DELIVERY_STATUS_RATE_LIMITED',
      'DELIVERY_STATUS_UNAVAILABLE','DELIVERY_STATUS_UNVERIFIED')) then raise exception 'INVALID_BODY'; end if;
  update al_private.signing_outbox set provider_status=coalesce(p_status,provider_status),provider_poll_error=p_error,
    provider_poll_at=now()+case when p_error='DELIVERY_STATUS_ACCESS_DENIED' then interval '30 minutes'
      when p_error is not null then interval '5 minutes' else interval '2 minutes' end,
    provider_poll_until=null,provider_poll_lease=null
  where id=p_job and provider_poll_lease=p_lease and provider_poll_until>now()
    and status='accepted' and (provider_status is null or provider_status='delayed');
end
$$;
revoke all on function public.al_claim_resend_delivery_lookup(),public.al_finish_resend_delivery_lookup(uuid,uuid,text,text)
  from public,anon,authenticated;
grant execute on function public.al_claim_resend_delivery_lookup(),public.al_finish_resend_delivery_lookup(uuid,uuid,text,text)
  to service_role;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_flow_before_document_price(uuid,text,uuid,uuid,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$'provider_reference',delivery.provider_reference,$old$,
    $new$'provider_reference',delivery.provider_reference,'provider_status',delivery.provider_status,$new$);
  if revised=original then raise exception 'RESEND_DELIVERY_PROJECTION_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
