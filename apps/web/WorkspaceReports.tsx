import React, { useEffect, useRef, useState } from "react";
import { activityLabel } from "../../packages/domain/src/activity";
import { displayError, rpc } from "./client";

const timeZone = "Europe/Stockholm";
const dateTime = new Intl.DateTimeFormat("sv-SE", { timeZone, dateStyle: "medium", timeStyle: "short" });
const monthFormat = new Intl.DateTimeFormat("sv-SE", { timeZone, year: "numeric", month: "2-digit" });
const reportBoundary = new Intl.DateTimeFormat("sv-SE", {
  timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

type Activity = {
  id: string;
  kind: string;
  created_at: string;
  organization_id?: string;
  envelope_id?: string | null;
  envelope_title?: string | null;
};

const pageSize = 50;

function downloadActivity(orgId: string, events: Activity[]) {
  const blob = new Blob([JSON.stringify({
    organizationId: orgId,
    exportedAt: new Date().toISOString(),
    scope: "Visade händelser, inte hela historiken",
    events,
  }, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = "avtalslank-aktivitet.json";
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function WorkspaceActivity({ orgId, visible, agreementTitles }: {
  orgId: string;
  visible: boolean;
  agreementTitles: ReadonlyMap<string, string>;
}) {
  const [page, setPage] = useState<{ events: Activity[]; more: boolean; cursor?: Activity }>();
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState<"refresh" | "older">();
  const [failure, setFailure] = useState<{ append: boolean; message: string }>();
  const [exportError, setExportError] = useState(false);
  const started = useRef(false);
  const pending = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);

  async function load(append = false) {
    if (pending.current || (append && (!page?.more || failure?.append === false))) return;
    started.current = true;
    pending.current = true;
    setLoading(append ? "older" : "refresh");
    setFailure(undefined);
    try {
      const cursor = append ? page?.cursor : undefined;
      const rows = await rpc<Activity[]>("al_activity", {
        p_org: orgId,
        p_limit: pageSize + 1,
        p_before_time: cursor?.created_at ?? null,
        p_before_id: cursor?.id ?? null,
      });
      if (!Array.isArray(rows) || rows.length > pageSize + 1 || rows.some(row =>
        typeof row?.id !== "string" || !row.id || typeof row.kind !== "string" || !row.kind
        || typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at))
        || (row.organization_id !== undefined && row.organization_id !== orgId)
        || (row.envelope_id != null && typeof row.envelope_id !== "string")
        || (row.envelope_title != null && typeof row.envelope_title !== "string"))) throw Error("INVALID_RESPONSE");

      const received = rows.slice(0, pageSize);
      const next = received.at(-1);
      const more = rows.length > pageSize;
      const events = new Map((append ? page?.events ?? [] : []).map(event => [event.id, event]));
      if (more && next && (events.has(next.id) || Date.parse(next.created_at) > Date.parse(cursor?.created_at ?? next.created_at))) {
        throw Error("INVALID_RESPONSE");
      }
      for (const event of received) events.set(event.id, event);
      setPage({ events: [...events.values()], more, cursor: next });
    } catch (reason) {
      setFailure({ append, message: displayError(reason) });
    } finally {
      pending.current = false;
      setLoading(undefined);
    }
  }

  useEffect(() => {
    if (visible && !started.current) void load();
  }, [visible]);

  const title = (event: Activity) => event.envelope_title || agreementTitles.get(event.envelope_id ?? "") || "Avtal";
  const query = search.trim().toLocaleLowerCase("sv");
  const events = page?.events ?? [];
  const matches = events.filter(event => [
    activityLabel(event.kind), event.kind, event.envelope_id, event.envelope_id && title(event),
  ].join(" ").toLocaleLowerCase("sv").includes(query));
  const exportReady = matches.length > 0 && !loading && (!failure || failure.append);

  return <div role="tabpanel" id="workspace-panel-activity" aria-labelledby="workspace-tab-activity" hidden={!visible}>
    <label>Sök i visade händelser<input ref={searchInput} value={search} maxLength={160} type="search"
      onChange={event => { setSearch(event.target.value); setExportError(false); }}/></label>
    {search && <button type="button" className="secondary" onClick={() => {
      setSearch("");
      setExportError(false);
      searchInput.current?.focus();
    }}>Rensa händelsesökning</button>}
    {page && <p className="muted">{matches.length} av {events.length} inlästa händelser matchar.
      {page.more ? " Läs in äldre händelser för att utöka urvalet." : ""}</p>}
    <div className="operation-tools">
      <button type="button" className="secondary" disabled={Boolean(loading)} onClick={() => void load()}>Uppdatera</button>
      <button type="button" className="secondary" disabled={!exportReady} onClick={() => {
        if (!exportReady || pending.current) return;
        try {
          downloadActivity(orgId, matches);
          setExportError(false);
        } catch { setExportError(true); }
      }}>Exportera visade händelser</button>
    </div>
    {loading && <p role="status">{loading === "older" ? "Läser in äldre händelser…" : "Läser in aktivitetsloggen…"}</p>}
    {failure && <div role="alert">
      <p>{failure.append ? "Äldre händelser kunde inte hämtas." : "Aktivitetsloggen kunde inte uppdateras."} {failure.message}</p>
      {!failure.append && page && <p>Tidigare inlästa händelser visas. Uppdatera listan före export.</p>}
      <button type="button" className="secondary" onClick={() => void load(failure.append)}>
        {failure.append ? "Försök hämta äldre händelser igen" : "Hämta aktivitetsloggen igen"}
      </button>
    </div>}
    {exportError && <p role="alert">Aktivitetsloggen kunde inte exporteras. Försök igen.</p>}
    {matches.map(event => <div className="list-row" key={event.id}>
      <div className="grow">
        <strong>{activityLabel(event.kind)}</strong>
        {event.envelope_id && <small>{title(event)} · Referens {event.envelope_id}</small>}
      </div>
      <time dateTime={event.created_at}>{dateTime.format(new Date(event.created_at))}</time>
    </div>)}
    {page && !loading && !failure && (events.length === 0
      ? <p role="status">Det finns inga händelser i aktivitetsloggen.</p>
      : matches.length === 0 && <p role="status">Inga visade händelser matchar sökningen.</p>)}
    {page?.more && !failure && <button type="button" className="secondary" disabled={Boolean(loading)}
      onClick={() => void load(true)}>Visa äldre händelser</button>}
    <p className="muted">Historiken visar systemhändelser. Den är inte ett signeringsbevis.</p>
  </div>;
}

const usageLabels = {
  envelope_completed: "Färdiga avtal",
  document_completed: "Färdiga dokument",
  recipient_signed: "Genomförda underskrifter",
} as const;
const billingModels: ReadonlyMap<string, string> = new Map([
  ["unconfigured", "Inte bestämd"], ["subscription", "Abonnemang"], ["per_document", "Per dokument"],
  ["hybrid", "Abonnemang och dokument"],
]);
type Usage = {
  counts: Partial<Record<keyof typeof usageLabels, number>>;
  from?: string;
  to?: string;
  billing_as_of?: string;
  billing_enabled?: boolean;
  billing_model?: string;
};
type UsageReport = { month: string; data: Usage; checkedAt: number };

function validUsage(data: Usage, month: string) {
  if (!data?.counts || typeof data.counts !== "object" || Array.isArray(data.counts)) return false;
  if (Object.values(data.counts).some(number => !Number.isSafeInteger(number) || number < 0)) return false;
  if (data.from === undefined && data.to === undefined) return true;
  if (typeof data.from !== "string" || typeof data.to !== "string") return false;
  const from = new Date(data.from);
  const to = new Date(data.to);
  const next = new Date(month + "-01T12:00:00Z");
  next.setUTCMonth(next.getUTCMonth() + 1);
  function isBoundary(instant: Date, expected: string) {
    if (!Number.isFinite(+instant) || instant.getUTCMilliseconds() !== 0) return false;
    const parts = Object.fromEntries(reportBoundary.formatToParts(instant).map(part => [part.type, part.value]));
    return parts.year.padStart(4, "0") + "-" + parts.month === expected
      && parts.day === "01" && parts.hour === "00" && parts.minute === "00" && parts.second === "00";
  }
  return isBoundary(from, month) && isBoundary(to, monthFormat.format(next).padStart(7, "0"));
}

export function WorkspaceUsage({ orgId, visible }: { orgId: string; visible: boolean }) {
  const [month, setMonth] = useState(() => monthFormat.format(new Date()));
  const [report, setReport] = useState<UsageReport>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef(false);
  const generation = useRef(0);
  const validMonth = /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(month);

  async function load() {
    if (pending.current || !validMonth) return;
    const version = ++generation.current;
    pending.current = true;
    setLoading(true);
    setError("");
    try {
      const data = await rpc<Usage>("al_usage_by_month", { p_org: orgId, p_month: month });
      if (version !== generation.current) return;
      if (!validUsage(data, month)) throw Error("INVALID_RESPONSE");
      setReport({ month, data, checkedAt: Date.now() });
    } catch (reason) {
      if (version === generation.current) setError(displayError(reason));
    } finally {
      if (version === generation.current) {
        pending.current = false;
        setLoading(false);
      }
    }
  }

  const model = billingModels.get(report?.data.billing_model ?? "");
  const billingAt = Date.parse(report?.data.billing_as_of ?? "");
  const billingValid = Boolean(model) && typeof report?.data.billing_enabled === "boolean" && Number.isFinite(billingAt);

  return <div role="tabpanel" id="workspace-panel-usage" aria-labelledby="workspace-tab-usage" hidden={!visible}>
    <form className="operation-form" onSubmit={event => { event.preventDefault(); void load(); }}>
      <label>Månad<input type="month" value={month} min="0001-01" max="9999-12" required
        onChange={event => {
          generation.current++;
          pending.current = false;
          setMonth(event.target.value);
          setReport(undefined);
          setError("");
          setLoading(false);
        }} /></label>
      <button className="secondary" disabled={loading || !validMonth}>Visa användning</button>
    </form>
    {loading && <p role="status">Hämtar användning för {month}…</p>}
    {error && <p role="alert">Användningen för {month} kunde inte hämtas. {error}
      {report ? " Den senast hämtade rapporten för månaden visas." : ""}</p>}
    {report && <>
      <div className="operation-form">
        <h3>Registrerad användning för {report.month}</h3>
        {Object.entries(usageLabels).map(([key, label]) => <div className="list-row" key={key}>
          <span className="grow">{label}</span>
          <strong>{report.data.counts[key as keyof typeof usageLabels] ?? 0}</strong>
        </div>)}
        <p className="muted">Rapport hämtad {dateTime.format(report.checkedAt)} (svensk tid). Antalen är inte en faktura.</p>
      </div>
      <section className="operation-form" aria-label="Aktuell betalstatus">
        <h3>Aktuell betalstatus</h3>
        {billingValid ? <>
          <p>Kontrollerad {dateTime.format(billingAt)} (svensk tid)</p>
          <p>Betalning: {report.data.billing_enabled ? "Aktiverad" : "Inte aktiverad"}. Prismodell: {model}.</p>
        </> : <p>Aktuell betalstatus kunde inte bekräftas.</p>}
      </section>
    </>}
  </div>;
}
