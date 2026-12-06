import { fieldsOverlap } from "../../packages/signing/src/field-layout";
import { evidencePackageName } from "../../packages/signing/src/download-name";
import { createPdfPreviewCache, PdfFieldPage, fieldOverlay, fieldPosition, type PageGeometry } from "./PdfFieldPage";
import {currentSession} from "./session";
import {TemplateApply} from "./TemplateApply";
import {copyField,validateEditorFields} from "../../packages/editor/src/index";
import {requestJson} from "../../packages/http/src/index";
import React, { useEffect, useState, useRef } from "react";
import { apiUrl,displayError,startEvidenceDownload } from "./client";
type Doc = {
  id: string;
  name: string;
  page_count: number | null;
  storage_path: string;
  status: string;
};
type Recipient = { id: string; name: string; email: string };
type Field = {
  id: string;
  documentId: string;
  recipientId: string;
  label: string;
  type: "text" | "date";
  required: boolean;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
};
export async function envelopeApi(
  orgId: string,
  id: string,
  operation: string,
  body?: unknown,
) {
  const session=await currentSession();
  const result=await requestJson(`${apiUrl}/v1/envelopes/${id}/${operation}?organizationId=${orgId}`,{method:body===undefined?'GET':'POST',headers:{authorization:`Bearer ${session.access_token}`,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify({...body as object,organizationId:orgId})})});
  return result.data;
}
export function SigningPreparation({
  orgId,
  envelopeId,
  generation,
  locked,
  documents,
  recipients,
  onSaved,onDirty,previewCache,
}: {
  orgId: string;
  envelopeId: string;
  generation: number;
  locked: boolean;
  documents: Doc[];
  recipients: Recipient[];
  onSaved: (e: any) => void;onDirty:(dirty:boolean)=>void;
  previewCache: ReturnType<typeof createPdfPreviewCache>;
}) {
  const [fields, setFields] = useState<Field[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [loaded, setLoaded] = useState(false),
    [previewId, setPreviewId] = useState(""),
    [geometry, setGeometry] = useState<PageGeometry>(),
    [page, setPage] = useState(0),[selected,setSelected]=useState(""),[saved,setSaved]=useState("[]"),[notice,setNotice]=useState("");
  const readyDocuments = documents.filter(doc => doc.status === "ready" && doc.page_count);
  const previewDoc = readyDocuments.find(doc => doc.id === previewId) ?? readyDocuments[0];
  const pageFields = fields.filter(field => field.documentId === previewDoc?.id && field.page === page);
  const activeField = pageFields.find(field => field.id === selected);
  const overlapping = new Set(fields.filter(left => fields.some(right =>
    left.documentId === right.documentId && left.page === right.page && left.recipientId !== right.recipientId &&
    fieldsOverlap(left, right),
  )).map(field => field.id));

  const canPlace = Boolean(activeField && geometry && !locked && !busy);
  useEffect(() => { setGeometry(undefined); }, [previewDoc?.id]);
  const dirty=loaded&&JSON.stringify(fields)!==saved;
  useEffect(()=>{onDirty(dirty);},[dirty,onDirty]);
  useEffect(()=>{const leave=(ev:BeforeUnloadEvent)=>{if(dirty){ev.preventDefault();ev.returnValue="";}};window.addEventListener("beforeunload",leave);return()=>window.removeEventListener("beforeunload",leave);},[dirty]);
  const [fieldLoadAttempt, setFieldLoadAttempt] = useState(0);
  const [fieldLoadFailed, setFieldLoadFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setLoaded(false);
    setError("");
    setFieldLoadFailed(false);
    envelopeApi(orgId, envelopeId, "prepare")
      .then((s) => {
        if (active) {
          setFields(s.envelope.fields ?? []);setSaved(JSON.stringify(s.envelope.fields??[]));
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (active) { setError(displayError(e)); setFieldLoadFailed(true); }
      });
    return () => {
      active = false;
    };
  }, [orgId, envelopeId, fieldLoadAttempt]);
  const update = (id: string, values: Partial<Field>) =>
    setFields(current => current.map(f => f.id === id ? { ...f, ...values } : f));
  function addField() {
    if (!previewDoc || !recipients.length) return;
    const id = crypto.randomUUID();
    setFields(current => [...current, {
      id, documentId: previewDoc.id, recipientId: recipients[0].id,
      label: "Nytt fält", type: "text", required: true, page,
      x: 0.1, y: 0.1, width: 0.4, height: 0.05,
    }]);
    setSelected(id);
    setNotice("Klicka på PDF-sidan där fältet ska placeras.");
  }
  return (
    <section className="field-preparation">
      <h2>Fält i dokumenten</h2>
      {error && (
        <div className="alert" role="alert">
          {error}
          {fieldLoadFailed && <button type="button" className="secondary" onClick={() => setFieldLoadAttempt(current => current + 1)}>Hämta dokumentfält igen</button>}
        </div>
      )}
      {!locked&&<TemplateApply orgId={orgId} documents={documents} recipients={recipients} fields={fields} disabled={busy||!loaded} onApply={(v,name,version)=>{
        const firstNewField = v[fields.length];
        setFields(v);
        if (firstNewField) {
          if (previewDoc?.id !== firstNewField.documentId || page !== firstNewField.page) setGeometry(undefined);
          setPreviewId(firstNewField.documentId);
          setPage(firstNewField.page);
          setSelected(firstNewField.id);
        }
        setNotice('Fält från '+name+' (version '+version+') har lagts in. Spara dokumentfälten för att behålla dem.');}}/>}
      {notice&&<p role="status">{notice}</p>}
      {overlapping.size > 0 && <p className="alert" role="alert">{displayError(Error("FIELD_OVERLAP"))}</p>}
      {dirty&&<p className="muted">Dokumentfälten har osparade ändringar.</p>}
      {readyDocuments.length === 0 && <p>{documents.some(doc => ["pending_scan", "scanning"].includes(doc.status))
        ? "Dokumentkontrollen pågår. Fält kan läggas till när en PDF har godkänts."
        : documents.length ? "Ersätt eller kontrollera PDF-filen i dokumentsteget för att lägga till fält."
        : "Ladda upp en PDF i dokumentsteget. Fält kan läggas till när kontrollen är klar."}</p>}
      {!locked && recipients.length === 0 && <p>Lägg till minst en mottagare för att skapa ett fält.</p>}
      {previewDoc && <>
        <div className="field-preview-controls">
          <label>Dokument att förhandsvisa
            <select value={previewDoc.id} disabled={busy} onChange={e => { if (e.target.value !== previewDoc.id) { setGeometry(undefined); setPage(0); setPreviewId(e.target.value); } }}>
              {readyDocuments.map(doc => <option key={doc.id} value={doc.id}>{doc.name}</option>)}
            </select>
          </label>
          <label>PDF-sida
            <select aria-label="PDF-sida" value={page} onChange={e => { if (Number(e.target.value) !== page) { setGeometry(undefined); setPage(Number(e.target.value)); } }}>
              {Array.from({ length: previewDoc.page_count ?? 0 }, (_, i) => <option key={i} value={i}>Sida {i + 1}</option>)}
            </select>
          </label>
        </div>
        {!locked && <div className="field-preview-controls">
          <button className="secondary" type="button" disabled={busy || !loaded || fields.length >= 200 || !recipients.length} onClick={addField}>
            Lägg till dokumentfält
          </button>
          <label>Fält att placera
            <select value={activeField?.id ?? ""} disabled={busy || !pageFields.length} onChange={e => setSelected(e.target.value)}>
              <option value="">Välj ett fält</option>
              {pageFields.map(f => <option key={f.id} value={f.id}>{f.label} · {recipients.find(r => r.id === f.recipientId)?.name}</option>)}
            </select>
          </label>
        </div>}
        <div className={canPlace ? "field-canvas can-place" : "field-canvas"}
          tabIndex={locked ? -1 : 0} role="group" aria-label="Positionsyta för valt fält"
          onKeyDown={event => {
            if (!canPlace || !activeField || !geometry || event.target !== event.currentTarget) return;
            const delta = event.shiftKey ? 0.05 : 0.01;
            const directions: Record<string, [number, number]> = { ArrowLeft: [-delta, 0], ArrowRight: [delta, 0], ArrowUp: [0, -delta], ArrowDown: [0, delta] };
            const direction = directions[event.key];
            if (!direction) return;
            event.preventDefault();
            const overlay = fieldOverlay(activeField, geometry);
            update(activeField.id, fieldPosition(activeField, geometry, parseFloat(overlay.left) / 100 + direction[0], parseFloat(overlay.top) / 100 + direction[1]));
          }}
          onClick={event => {
            if (!canPlace || !activeField || !geometry || !(event.target instanceof HTMLCanvasElement)) return;
            const rect = event.target.getBoundingClientRect();
            update(activeField.id, fieldPosition(activeField, geometry, (event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height));
          }}
        >
          <PdfFieldPage key={previewDoc.id} path={previewDoc.storage_path} page={page} onRendered={setGeometry} cache={previewCache} />
          {geometry && pageFields.map(f => (
            <button key={f.id} type="button" disabled={locked || busy} aria-pressed={selected === f.id}
              aria-invalid={overlapping.has(f.id) || undefined}
              className={"placed-field" + (selected === f.id ? " selected" : "") + (overlapping.has(f.id) ? " invalid-field" : "")}
              style={fieldOverlay(f, geometry)} onClick={event => { event.stopPropagation(); setSelected(f.id); }}>
              {f.label}
            </button>
          ))}
        </div>
        {!locked && <p className="muted">Välj ett fält och klicka där det ska ligga på PDF-sidan. Du kan även flytta fältet med piltangenterna.</p>}
      </>}
      <fieldset disabled={locked || busy || !loaded} className="signer-fields">
        {fields.map((f) => (
          <div className="operation-form" key={f.id}>
            <div className="two-columns">
              <label>
                Etikett
                <input
                  value={f.label}
                  maxLength={120}
                  onChange={(e) => update(f.id, { label: e.target.value })}
                />
              </label>
              <label>
                Mottagare
                <select
                  value={f.recipientId}
                  onChange={(e) =>
                    update(f.id, { recipientId: e.target.value })
                  }
                >
                  {recipients.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Dokument
                <select
                  value={f.documentId}
                  onChange={(e) =>
                    update(f.id, { documentId: e.target.value, page: 0 })
                  }
                >
                  {documents
                    .filter((d) => d.status === "ready" && d.page_count)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Typ
                <select
                  value={f.type}
                  onChange={(e) =>
                    update(f.id, { type: e.target.value as "text" | "date" })
                  }
                >
                  <option value="text">Text</option>
                  <option value="date">Datum</option>
                </select>
              </label>
              <label>
                Sida
                <input
                  type="number"
                  min={1}
                  max={
                    documents.find((d) => d.id === f.documentId)?.page_count ??
                    1
                  }
                  value={f.page + 1}
                  onChange={(e) =>
                    update(f.id, { page: Number(e.target.value) - 1 })
                  }
                />
              </label>
              {(["x", "y", "width", "height"] as const).map((k) => (
                <label key={k}>
                  {
                    {
                      x: "Från vänster (%)",
                      y: "Från toppen (%)",
                      width: "Bredd (%)",
                      height: "Höjd (%)",
                    }[k]
                  }
                  <input
                    type="number"
                    min={k === "width" || k === "height" ? 1 : 0}
                    max={100}
                    step={1}
                    value={Math.round(f[k] * 100)}
                    onChange={(e) =>
                      update(f.id, { [k]: Number(e.target.value) / 100 })
                    }
                  />
                </label>
              ))}
            </div>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={f.required}
                onChange={(e) => update(f.id, { required: e.target.checked })}
              />
              Obligatoriskt
            </label>
            <button
              className="secondary"
              onClick={() => setFields(fields.filter((x) => x.id !== f.id))}
            >
              Ta bort fält
            </button>
            <button type="button" className="secondary" disabled={fields.length>=200} onClick={()=>{const copied=copyField(f);setFields([...fields,copied]);setSelected(copied.id);}}>Kopiera dokumentfält</button>
          </div>
        ))}
        <div className="operation-tools">
          <button
            className="primary"
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                validateEditorFields(fields,documents,recipients);
                const e = await envelopeApi(orgId, envelopeId, "fields", {
                  generation,
                  fields,
                });
                setFields(e.fields??fields);setSaved(JSON.stringify(e.fields??fields));setNotice("Dokumentfälten är sparade.");onSaved(e);
              } catch (e) {
                setError(displayError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Spara dokumentfält
          </button>
        </div>
      </fieldset>
    </section>
  );
}
type Delivery = {
  id: string;
  kind: string;
  status: string;
  recipient_name?: string;
  provider_reference?: string;
  provider_status?: string;
  retry_at?: string;
  canRecover?: boolean;
};

export function DeliveryHistory({
  orgId, envelopeId, title, status, onRefresh,
}: {
  orgId: string;
  envelopeId: string;
  title: string;
  status: string;
  onRefresh: () => Promise<void>;
}) {
  const [items, setItems] = useState<Delivery[]>();
  const [deliveryError, setDeliveryError] = useState("");
  const [statusError, setStatusError] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const working = useRef(false);
  const downloadRequest = useRef<AbortController | null>(null);

  async function load() {
    setDeliveryError("");
    try {
      const deliveries = await envelopeApi(orgId, envelopeId, "deliveries");
      if (!Array.isArray(deliveries) || deliveries.some(item => typeof item?.id !== "string"
        || typeof item.kind !== "string" || typeof item.status !== "string")) throw Error("INVALID_RESPONSE");
      setItems([...new Map(deliveries.map((item: Delivery) => [item.id,item])).values()]);
    } catch (reason) {
      setDeliveryError("Leveransstatus kunde inte läsas in. " + displayError(reason));
    }
  }

  async function run(operation: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try { await operation(); }
    finally { working.current = false; setBusy(false); }
  }

  useEffect(() => {
    void run(load);
    return () => downloadRequest.current?.abort();
  }, [orgId, envelopeId]);

  function refresh() {
    return run(async () => {
      setStatusError("");
      setMessage("");
      await Promise.all([load(), onRefresh().catch(reason => {
        setStatusError("Avtalsstatus kunde inte uppdateras. " + displayError(reason));
      })]);
    });
  }

  function recover(item: Delivery, outcome: "retry" | "accepted") {
    if (working.current || deliveryError || statusError) return;
    let reference: string | null = null;
    if (item.status === "reconcile") {
      const input = window.prompt(outcome === "retry"
        ? "Kontrollera först att leverantören inte tog emot mejlet. Ange referensen för den kontrollen."
        : "Ange leverantörens bekräftade leveransreferens.");
      if (input === null) return;
      reference = input.trim();
      if (reference.length < 3 || reference.length > 160) {
        setMessage("Ange en leveransreferens med 3–160 tecken.");
        return;
      }
    } else if (item.kind !== "finalize" && !window.confirm("Starta om den misslyckade mejlleveransen?")) return;
    void run(async () => {
      setMessage("");
      try {
        const result = item.kind === "finalize"
          ? await envelopeApi(orgId, envelopeId, "retry-finalize", {})
          : await envelopeApi(orgId, envelopeId, "recover-email", {jobId: item.id, outcome, reference});
        if (item.kind === "finalize" ? result?.queued !== true : result?.ok !== true) throw Error("INVALID_RESPONSE");
        setMessage(outcome === "accepted" ? "Leveransen har registrerats som bekräftad."
          : item.kind === "finalize" ? "Slutdokumenten har lagts i kö." : "Mejlleveransen har lagts i kö.");
        await load();
      } catch (reason) {
        setDeliveryError("Åtgärdens resultat kunde inte bekräftas. Uppdatera leveransstatus innan du försöker igen. " + displayError(reason));
      }
    });
  }

  async function downloadEvidence() {
    if (downloadRequest.current) return;
    const controller = new AbortController();
    downloadRequest.current = controller;
    setDownloading(true);
    setDownloadError("");
    const timeout = setTimeout(() => controller.abort("deadline"), 20000);
    try {
      const session = await currentSession();
      if (controller.signal.aborted) return;
      const parameters = new URLSearchParams({
        organizationId: orgId, transfer: "direct", filename: evidencePackageName(title, envelopeId),
      });
      const result = await requestJson<{data: {url: string}}>(`${apiUrl}/v1/envelopes/${envelopeId}/final?${parameters}`, {
        headers: {authorization: `Bearer ${session.access_token}`}, signal: controller.signal,
      });
      if (typeof result.data?.url !== "string") throw Error("INVALID_RESPONSE");
      if (!controller.signal.aborted) startEvidenceDownload(result.data.url);
    } catch (reason) {
      if (!controller.signal.aborted) setDownloadError(displayError(reason));
    } finally {
      clearTimeout(timeout);
      downloadRequest.current = null;
      if (!controller.signal.aborted || controller.signal.reason === "deadline") {
        if (controller.signal.reason === "deadline") setDownloadError(displayError(Error("REQUEST_TIMEOUT")));
        setDownloading(false);
      }
    }
  }
  const recoveryDisabled = busy || Boolean(deliveryError || statusError);
  return (
    <section className="operation-form">
      <h2>Leveranser och slutdokument</h2>
      {deliveryError && <p role="alert">{deliveryError}</p>}
      {statusError && <p role="alert">{statusError}</p>}
      {message && <p role="status">{message}</p>}
      <button className="secondary" disabled={busy} onClick={() => void refresh()}>
        Uppdatera leveransstatus
      </button>
      {busy && <p role="status">Uppdaterar leveransstatus…</p>}
      {items && items.length === 0 && !busy && !deliveryError ? (
        <p>Inga utskick registrerade.</p>
      ) : (
        items?.map((i) => {
          const retryAt = i.retry_at ? Date.parse(i.retry_at) : NaN;
          return (
          <div className="list-row" key={i.id}>
            <span className="grow">
              {{
                invitation: "Signeringsinbjudan",
                finalize: "Slutdokument",
                webhook: "Webhook",
                completion: "Slutmejl",
              }[i.kind as "invitation"] ?? i.kind}
              {i.recipient_name && <small>Mottagare: {i.recipient_name}</small>}
              {i.provider_reference && <small>Leveransreferens: {i.provider_reference}</small>}
              {i.provider_status === 'delivered' && <small>E-post mottagen av mottagarens e-postserver</small>}
              {i.provider_status === 'bounced' && <small>E-post studsade</small>}
              {i.provider_status === 'delayed' && <small>E-postleverans fördröjd</small>}
              {i.provider_status === 'failed' && <small>E-postleverans misslyckades hos leverantören</small>}
              {Number.isFinite(retryAt) && <small>Nästa försök: {new Date(retryAt).toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" })} (svensk tid)</small>}

            </span>
            <span>
              {{
                pending: "I kö",
                running: "Bearbetas",
                accepted: ["invitation","completion"].includes(i.kind) ? "Mottaget av e-postleverantören" : "Mottaget",
                completed: "Klart",
                failed: "Misslyckat",
                reconcile: "Behöver avstämmas",
                cancelled: "Avbrutet",
              }[i.status as "pending"] ?? i.status}
            </span>
            {i.canRecover && i.kind === "finalize" && i.status === "failed" && status === "finalizing"
              && <button className="secondary" disabled={recoveryDisabled} onClick={() => recover(i, "retry")}>Starta om slutdokument</button>}
            {i.canRecover && ["invitation", "completion"].includes(i.kind) && ["reconcile", "failed"].includes(i.status) && <div>
              {i.status === "reconcile" && <button className="secondary" disabled={recoveryDisabled} onClick={() => recover(i, "accepted")}>Registrera bekräftad leverans</button>}
              {(i.kind === "invitation" ? ["sent", "in_progress"].includes(status) : status === "completed") &&
                <button className="secondary" disabled={recoveryDisabled} onClick={() => recover(i, "retry")}>{i.status === "reconcile" ? "Köa igen efter leveranskontroll" : "Köa misslyckad leverans igen"}</button>}
            </div>}
          </div>
          );
        })
      )}
      {status === "completed" && <>
        {downloadError && <p role="alert">{downloadError}</p>}
        <button className="secondary" disabled={downloading} onClick={() => void downloadEvidence()}>
          {downloading ? "Hämtar dokument och bevispaket…" : "Hämta dokument och bevispaket"}
        </button>
      </>}
    </section>
  );
}
