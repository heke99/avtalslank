create function al_private.enforce_package_seat_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare seat_limit integer;
begin
  if new.active is not true then return new; end if;
  if tg_op='UPDATE' and old.active and old.organization_id=new.organization_id and old.user_id=new.user_id then
    return new;
  end if;
  -- The organization is also locked by invitation acceptance, role changes and offer assignment.
  perform 1 from public.al_organizations where id=new.organization_id for update;
  select (offer.snapshot->>'userLimit')::integer into seat_limit
  from al_private.organization_commercial assignment
  join al_private.commercial_offers offer on offer.id=assignment.offer_id and offer.organization_id=assignment.organization_id
  where assignment.organization_id=new.organization_id;
  if seat_limit>0 and (
    select count(*) from public.al_memberships
    where organization_id=new.organization_id and active and user_id<>new.user_id
  )>=seat_limit then raise exception 'PACKAGE_USER_LIMIT'; end if;
  return new;
end
$$;
revoke all on function al_private.enforce_package_seat_limit() from public, anon, authenticated;
create trigger al_package_seat_limit before insert or update of active,organization_id,user_id
  on public.al_memberships for each row execute function al_private.enforce_package_seat_limit();
