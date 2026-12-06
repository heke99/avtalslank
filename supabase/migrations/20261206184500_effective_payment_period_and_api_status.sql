do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_reverse_recorded_payment(text,text)'::regprocedure);
  revised := replace(original,
    $old$update al_private.api_entitlements set paid_until=least(paid_until,now()),updated_at=now() where organization_id=o and payment_reference=p_reference;
 insert into al_private.payment_reversals(reference,reason,actor_id) values(p_reference,p_reason,u) on conflict do nothing;$old$,
    $new$insert into al_private.payment_reversals(reference,reason,actor_id) values(p_reference,p_reason,u) on conflict do nothing;
 update al_private.api_entitlements e set (paid_until,payment_reference,updated_at) = (
   select p.paid_until,p.reference,now()
   from (select 1) anchor left join lateral (
     select candidate.paid_until,candidate.reference
     from al_private.payment_receipts candidate
     where candidate.organization_id=o and candidate.paid_until>now()
       and not exists(select 1 from al_private.payment_reversals reversed where reversed.reference=candidate.reference)
     order by candidate.paid_until desc,candidate.created_at desc,candidate.reference limit 1
   ) p on true
 ) where e.organization_id=o and e.payment_reference=p_reference;$new$);
  if revised=original then raise exception 'PAYMENT_FALLBACK_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;

create function al_private.payment_period_status(p_org uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
   'model',coalesce(e.model,'unconfigured'),
   'enabled',p.reference is not null,
   'paidUntil',case when p.reference is not null then least(e.paid_until,p.paid_until) end,
   'apiAccess',coalesce(p.reference is not null and e.model='subscription' and not e.suspended
     and not exists(
       select 1 from al_private.organization_commercial c
       join al_private.commercial_offers offer on offer.id=c.offer_id
       where c.organization_id=p_org and (offer.snapshot->>'apiIncluded')::boolean is false
     ),false))
 from (select 1) anchor
 left join al_private.api_entitlements e on e.organization_id=p_org
 left join al_private.payment_receipts p on p.organization_id=e.organization_id and p.reference=e.payment_reference
   and e.paid_until>now() and p.paid_until>now()
   and not exists(select 1 from al_private.payment_reversals r where r.reference=p.reference)
$$;
revoke all on function al_private.payment_period_status(uuid) from public,anon,authenticated;

create or replace function public.al_my_payment_status(p_org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.role()<>'authenticated' or not public.al_can_access(p_org) then raise exception 'ACCESS_DENIED';end if;
  return al_private.payment_period_status(p_org);
end
$$;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('al_private.api_execute_foundation(text,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$from public.al_billing_accounts where organization_id=k.organization_id);$old$,
    $new$from public.al_billing_accounts where organization_id=k.organization_id) ||
      jsonb_build_object('paymentPeriod',al_private.payment_period_status(k.organization_id));$new$);
  if revised=original then raise exception 'BILLING_API_STATUS_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
