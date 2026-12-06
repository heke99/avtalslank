do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_flow_before_document_price(uuid,text,uuid,uuid,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$if p_action in ('read','download','deliveries') then$old$,
    $new$if p_action in ('read','prepare_send','download','deliveries') then$new$);
  if revised = original then raise exception 'WRITE_SNAPSHOT_LOCK_PATCH_FAILED'; end if;
  original := revised;
  revised := replace(original,
    $old$if p_action='read' then return al_private.flow_snapshot(o,e.id);end if;$old$,
    $new$if p_action in ('read','prepare_send') then return al_private.flow_snapshot(o,e.id);end if;$new$);
  if revised = original then raise exception 'WRITE_SNAPSHOT_READ_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
