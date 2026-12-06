import {useEffect, useRef, useState} from "react";
import {displayError, rpc} from "./client";

type AgreementCursor = {id: string; updated_at: string; title: string; organization_id: string};
type AgreementFilters = {
  organizationId: string;
  query: string;
  status: string;
  from: string;
  to: string;
  sort: "latest" | "oldest" | "title";
};
export type AgreementSummary = {total: number; draft: number; pending: number; finalizing: number; completed: number};

export function agreementRows<T extends AgreementCursor>(response: T[], organizationId: string) {
  if (!Array.isArray(response) || response.some(row => typeof row?.id !== "string"
    || typeof row.title !== "string" || !Number.isFinite(Date.parse(row.updated_at))
    || row.organization_id !== organizationId)) throw Error("INVALID_RESPONSE");
  return response;
}

const pageSize = 100;
export function useAgreementPages<T extends AgreementCursor>(filters: AgreementFilters, enabled: boolean) {
  const {organizationId,status,from,to,sort} = filters;
  const query = filters.query.trim();
  const invalidDateRange = Boolean(from && to && from > to);
  const scope = JSON.stringify([organizationId,query,status,from,to,sort]);
  const [bookmarks, setBookmarks] = useState<{scope: string; cursors: T[]}>();
  const cursors = bookmarks?.scope === scope ? bookmarks.cursors : [];
  const cursor = cursors.at(-1);
  useEffect(() => {
    setBookmarks(current => current?.scope === scope ? current : undefined);
  }, [scope]);
  const requestKey = JSON.stringify([scope,cursor?.id,cursor?.updated_at,cursor?.title]);
  const activeKey = useRef("");
  const navigationFrom = useRef("");
  activeKey.current = enabled ? requestKey : "";
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<{key: string; revision: number; rows: T[]; next?: T}>();
  const [failure, setFailure] = useState<{key: string; revision: number; message: string}>();
  const current = page?.key === requestKey ? page : undefined;
  const error = failure?.key === requestKey && failure.revision === revision ? failure.message : "";
  const pending = enabled && Boolean(organizationId) && !invalidDateRange && !error && current?.revision !== revision;

  useEffect(() => {
    if (!enabled || !organizationId || invalidDateRange) return;
    if (navigationFrom.current !== requestKey) navigationFrom.current = "";
    let active = true;
    const timer = setTimeout(async () => {
      const currentRequest = () => active && activeKey.current === requestKey;
      try {
        const response = await rpc<T[]>("al_list_workspace_agreements", {
          p_org: organizationId, p_query:query, p_status:status || null,
          p_from:from || null, p_to:to || null, p_sort:sort, p_limit:pageSize + 1,
          p_after_time:sort === "title" ? null : cursor?.updated_at ?? null,
          p_after_id:cursor?.id ?? null,
          p_after_title:sort === "title" ? cursor?.title ?? null : null,
        });
        if (!currentRequest()) return;
        const raw = agreementRows(response, organizationId);
        const next = raw.length > pageSize ? raw[pageSize - 1] : undefined;
        if (next && cursors.some(previous => previous.id === next.id)) throw Error("INVALID_RESPONSE");
        const rows = [...new Map(raw.slice(0,pageSize).map(row => [row.id,row])).values()];
        setPage({key:requestKey,revision,rows,next});
        setFailure(undefined);
      } catch (reason) {
        if (currentRequest()) setFailure({key:requestKey,revision,message:displayError(reason)});
      }
    }, query ? 180 : 0);
    return () => {active = false; clearTimeout(timer);};
  }, [enabled, invalidDateRange, requestKey, revision]);

  function navigate(next: T[]) {
    if (navigationFrom.current === requestKey) return;
    navigationFrom.current = requestKey;
    setBookmarks({scope,cursors:next});
  }

  return {
    rows: invalidDateRange ? [] : current?.rows ?? [],
    loading: pending && !current,
    refreshing: pending && Boolean(current),
    error,
    pageNumber: cursors.length + 1,
    hasNext: !pending && !error && Boolean(current?.next),
    goNext() { if (current?.next && !pending && !error) navigate([...cursors,current.next]); },
    goBack() { if (cursors.length) navigate(cursors.slice(0,-1)); },
    reset() {navigationFrom.current = ""; setBookmarks(undefined);},
    refresh() {setRevision(value => value + 1);},
  };
}
