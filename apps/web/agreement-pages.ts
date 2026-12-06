import { useEffect, useRef, useState } from "react";
import { displayError, rpc } from "./client";

type AgreementCursor = { id: string; updated_at: string; title: string };
type AgreementFilters = {
  organizationId: string;
  query: string;
  status: string;
  from: string;
  to: string;
  sort: "latest" | "oldest" | "title";
};
export type AgreementSummary = { total: number; draft: number; pending: number; finalizing: number; completed: number };

const pageSize = 100;
export function useAgreementPages<T extends AgreementCursor>(filters: AgreementFilters, enabled: boolean) {
  const { organizationId, status, from, to, sort } = filters;
  const query = filters.query.trim();
  const invalidDateRange = Boolean(from && to && from > to);
  const scope = JSON.stringify([organizationId, query, status, from, to, sort]);
  const [bookmarks, setBookmarks] = useState<{ scope: string; cursors: T[] }>();
  const cursors = bookmarks?.scope === scope ? bookmarks.cursors : [];
  const cursor = cursors.at(-1);
  useEffect(() => {
    setBookmarks(current => current?.scope === scope ? current : undefined);
  }, [scope]);
  const requestKey = JSON.stringify([scope, cursor?.id, cursor?.updated_at, cursor?.title]);
  const activeKey = useRef("");
  activeKey.current = enabled ? requestKey : "";
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<{ key: string; revision: number; rows: T[]; next?: T; error: string }>();
  const current = page?.key === requestKey && (!page.error || page.revision === revision) ? page : undefined;

  useEffect(() => {
    if (!enabled || !organizationId || invalidDateRange) return;
    let active = true;
    const timer = setTimeout(async () => {
      const currentRequest = () => active && activeKey.current === requestKey;
      try {
        const rows = await rpc<T[]>("al_list_workspace_agreements", {
          p_org: organizationId, p_query: query, p_status: status || null,
          p_from: from || null, p_to: to || null, p_sort: sort, p_limit: pageSize + 1,
          p_after_time: sort === "title" ? null : cursor?.updated_at ?? null,
          p_after_id: cursor?.id ?? null,
          p_after_title: sort === "title" ? cursor?.title ?? null : null,
        });
        if (currentRequest()) setPage({
          key: requestKey, revision, rows: rows.slice(0, pageSize), next: rows.length > pageSize ? rows[pageSize - 1] : undefined, error: "",
        });
      } catch (reason) {
        if (currentRequest()) setPage({ key: requestKey, revision, rows: [], error: displayError(reason) });
      }
    }, query ? 180 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [enabled, invalidDateRange, requestKey, revision]);

  return {
    rows: invalidDateRange ? [] : current?.rows ?? [],
    loading: enabled && !invalidDateRange && !current,
    error: current?.error ?? "",
    pageNumber: cursors.length + 1,
    hasNext: Boolean(current?.next),
    goNext() {
      if (current?.next) setBookmarks({ scope, cursors: [...cursors, current.next] });
    },
    goBack() { setBookmarks({ scope, cursors: cursors.slice(0, -1) }); },
    reset() { setBookmarks(undefined); },
    refresh() { setRevision(value => value + 1); },
  };
}
