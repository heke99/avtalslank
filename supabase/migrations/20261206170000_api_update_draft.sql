do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.al_flow_before_document_price(uuid,text,uuid,uuid,text,jsonb)'::regprocedure);
  revised := replace(original,
    $old$if p_action='authorize_upload' then$old$,
    $new$if p_action='update_draft' then
      return public.al_save_draft(
        o, coalesce(p_payload->>'title',e.title), coalesce(p_payload->>'message',e.message),
        coalesce((p_payload->>'sequential')::boolean,e.sequential),
        coalesce((p_payload->>'expiresDays')::int,e.expires_days), e.id, (p_payload->>'generation')::int
      );
    end if;
    if p_action='authorize_upload' then$new$);
  if revised = original then raise exception 'UPDATE_DRAFT_ROUTE_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
