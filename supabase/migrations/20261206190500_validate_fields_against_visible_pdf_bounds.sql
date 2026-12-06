do $migration$
declare original text; revised text;
begin
  original := pg_get_functiondef('al_private.validate_envelope_fields(uuid,uuid,jsonb)'::regprocedure);
  revised := replace(original,$old$pages int;$old$,$new$pages int; bounds jsonb;$new$);
  if revised=original then raise exception 'FIELD_BOUND_VARIABLE_PATCH_FAILED'; end if;
  original := revised;
  revised := replace(original,
    $old$select page_count into pages from public.al_documents$old$,
    $new$select page_count, scan_report->'pageBounds'->((f->>'page')::int) into pages,bounds from public.al_documents$new$);
  if revised=original then raise exception 'FIELD_BOUND_LOOKUP_PATCH_FAILED'; end if;
  original := revised;
  revised := replace(original,
    $old$then raise exception 'FIELD_OUTSIDE_PAGE';end if;
 end loop;$old$,
    $new$then raise exception 'FIELD_OUTSIDE_PAGE';end if;
  if bounds is not null and
    ((f->>'x')::numeric < (bounds->>'x')::numeric - 0.00000001
      or (f->>'y')::numeric < (bounds->>'y')::numeric - 0.00000001
      or (f->>'x')::numeric+(f->>'width')::numeric > (bounds->>'x')::numeric+(bounds->>'width')::numeric + 0.00000001
      or (f->>'y')::numeric+(f->>'height')::numeric > (bounds->>'y')::numeric+(bounds->>'height')::numeric + 0.00000001)
  then raise exception 'FIELD_OUTSIDE_PAGE';end if;
 end loop;$new$);
  if revised=original then raise exception 'FIELD_BOUND_GUARD_PATCH_FAILED'; end if;
  execute revised;
end
$migration$;
