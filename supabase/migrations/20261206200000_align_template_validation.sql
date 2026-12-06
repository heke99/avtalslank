do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('al_private.assert_separated_field_layers(jsonb,text,text)'::regprocedure);
  revised := replace(original,
    $old$and a.value->>p_discriminator is distinct from b.value->>p_discriminator$old$,
    $new$and (p_discriminator is null
       or (p_discriminator = 'recipientRole' and btrim(a.value->>p_discriminator) is distinct from btrim(b.value->>p_discriminator))
       or (p_discriminator <> 'recipientRole' and a.value->>p_discriminator is distinct from b.value->>p_discriminator))$new$);
  if revised=original then raise exception 'TEMPLATE_ROLE_NORMALIZATION_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('al_private.al_save_template(uuid,text,jsonb,uuid,integer)'::regprocedure);
  revised := replace(original,
    $old$if jsonb_typeof(f->'required') is distinct from 'boolean'$old$,
    $new$if jsonb_typeof(f->'id') is distinct from 'string' or trim(f->>'id')=''
    or jsonb_typeof(f->'type') is distinct from 'string'
    or jsonb_typeof(f->'required') is distinct from 'boolean'$new$);
  if revised=original then raise exception 'TEMPLATE_FIELD_TYPES_PATCH_FAILED'; end if;
  original := revised;
  revised := replace(original,
    $old$al_private.assert_separated_field_layers(p_fields,'recipientRole','documentId')$old$,
    $new$al_private.assert_separated_field_layers(p_fields,'recipientRole',null)$new$);
  if revised=original then raise exception 'TEMPLATE_FIELD_LAYERS_PATCH_FAILED'; end if;
  execute revised;

  original := pg_get_functiondef('public.al_save_pdf_template(uuid,text,jsonb,text,uuid,integer)'::regprocedure);
  revised := replace(original,
    $old$saved:=al_private.al_save_template(p_org,p_name,p_fields,p_id,p_version);$old$,
    $new$saved:=al_private.al_save_template(p_org,p_name,p_fields,p_id,p_version);
  perform al_private.assert_separated_field_layers(p_fields,null,null);$new$);
  if revised=original then raise exception 'PDF_TEMPLATE_FIELD_LAYERS_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
