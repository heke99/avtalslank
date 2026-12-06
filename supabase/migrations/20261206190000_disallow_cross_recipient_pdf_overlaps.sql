create function al_private.assert_separated_field_layers(p_fields jsonb,p_discriminator text,p_document_key text)
returns void language plpgsql immutable set search_path='' as $$
begin
  if exists(
    select 1
    from jsonb_array_elements(p_fields) with ordinality as a(value,position)
    join jsonb_array_elements(p_fields) with ordinality as b(value,position)
      on a.position<b.position
     and a.value->'page'=b.value->'page'
     and a.value->p_document_key is not distinct from b.value->p_document_key
     and a.value->>p_discriminator is distinct from b.value->>p_discriminator
    where least((a.value->>'x')::numeric+(a.value->>'width')::numeric,(b.value->>'x')::numeric+(b.value->>'width')::numeric)
        - greatest((a.value->>'x')::numeric,(b.value->>'x')::numeric)>0.00000001
      and least((a.value->>'y')::numeric+(a.value->>'height')::numeric,(b.value->>'y')::numeric+(b.value->>'height')::numeric)
        - greatest((a.value->>'y')::numeric,(b.value->>'y')::numeric)>0.00000001
  ) then raise exception 'FIELD_OVERLAP'; end if;
end
$$;
revoke all on function al_private.assert_separated_field_layers(jsonb,text,text) from public,anon,authenticated;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('al_private.validate_envelope_fields(uuid,uuid,jsonb)'::regprocedure);
  revised := replace(original,$old$ end loop;
end$old$, $body$ end loop;
 perform al_private.assert_separated_field_layers(p_fields,'recipientId','documentId');
end$body$);
  if revised=original then raise exception 'FIELD_OVERLAP_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;

do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('al_private.al_save_template(uuid,text,jsonb,uuid,integer)'::regprocedure);
  revised := replace(original,
    $old$if p_id is null then insert into public.al_templates$old$,
    $new$perform al_private.assert_separated_field_layers(p_fields,'recipientRole','documentId');
 if p_id is null then insert into public.al_templates$new$);
  if revised=original then raise exception 'TEMPLATE_FIELD_OVERLAP_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
