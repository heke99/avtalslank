-- Recipients may read an agreement they signed, not private evidence collected
-- about other signers. Older shared copies must be distributed by the sender.
do $migration$
declare before text; after text;
begin
 before:=pg_get_functiondef('public.al_signer_command(text,text,jsonb)'::regprocedure);
 after:=replace(before,$from$if p_action='view' then return view;end if;$from$,$to$
 if p_action='view' then
   return view || jsonb_build_object(
     'privateReceipt',jsonb_array_length(c.snapshot->'recipients')>1,
     'evidenceDownloadAllowed',jsonb_array_length(c.snapshot->'recipients')=1,
     'finalDownloadsAllowed',jsonb_array_length(c.snapshot->'recipients')=1
       or coalesce(c.result#>>'{manifest,metadata,receiptProfile}'='minimal_v1',false));
 end if;$to$);
 if before=after then raise exception 'RECIPIENT_PRIVATE_VIEW_PATCH_FAILED'; end if;
 before:=after;
 after:=replace(before,$from$if p_action='final' then$from$,$to$
 if p_action='final' then
   if jsonb_array_length(c.snapshot->'recipients') is distinct from 1
     and (p_payload->>'documentId'='evidence'
       or c.result#>>'{manifest,metadata,receiptProfile}' is distinct from 'minimal_v1') then
     raise exception 'DOCUMENT_NOT_FOUND';
   end if;$to$);
 if before=after then raise exception 'RECIPIENT_PRIVATE_DOWNLOAD_PATCH_FAILED'; end if;
 execute after;
end $migration$;
