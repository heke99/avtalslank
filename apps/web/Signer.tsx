import { PdfFieldPage, type PageGeometry } from "./PdfFieldPage";
import { signedDocumentName } from "../../packages/signing/src/download-name";
import {signingDecisionFits} from "../../packages/signing/src/decision";
import { normalizePersonalNumber } from "../../packages/signing/src/identity";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { apiUrl, friendlyError, startEvidenceDownload } from "./client";
import { sha256Hex } from "../../packages/crypto/src/hash.ts";
type Field = {
  id: string;
  label: string;
  type: "text" | "date";
  required: boolean;
  page: number;
  documentId: string;
};
type SignerData = {
  title: string;
  message: string;
  status: string;
  snapshotHash: string;
  expiresAt: string;
  senderName?: string | null;
  downloadUntil?: string | null;
  waiting: boolean;
  finalizationFailed?: boolean;
  recipient: { id: string; name: string; method: string; status: string };
  fields: Field[];
  documents: Array<{ id: string; name: string; sha256: string; page_count?: number }>;
};
export default function Signer() {
  const token = useRef(
    new URLSearchParams(location.hash.slice(1)).get("token") ??
      location.pathname.split("/s/")[1]?.split("/")[0] ??
      "",
  ).current;
  const [data, setData] = useState<SignerData | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [values, setValues] = useState<Record<string, string>>({}),
    [consent, setConsent] = useState(false),
    [reason, setReason] = useState(""),
    [declining, setDeclining] = useState(false),
    [preview, setPreview] = useState<{ id: string; url: string; name: string; blob: Blob } | null>(null),
    [downloadError, setDownloadError] = useState<{ id: string; message: string } | null>(null),
    [openingDocument, setOpeningDocument] = useState<string | null>(null),
    [documentError, setDocumentError] = useState<{ id: string; message: string } | null>(null),
    [reviewed, setReviewed] = useState<Record<string, "rendered" | "downloaded">>({}),
    [previewPage, setPreviewPage] = useState(0);
  const seen = Object.keys(reviewed);
  const previewId = preview?.id;
  const onPreviewRendered = useCallback((geometry: PageGeometry | undefined) => {
    if (!geometry || !previewId) return;
    setReviewed(current => current[previewId] === "rendered" ? current : { ...current, [previewId]: "rendered" });
  }, [previewId]);
  const [signedName,setSignedName]=useState(""),[personalNumber,setPersonalNumber]=useState("");
  const [identityError, setIdentityError] = useState<"name" | "number" | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const numberInput = useRef<HTMLInputElement>(null);
  const decision = useRef<{ intent: "approve" | "decline" } & Record<string, unknown> | null>(null);
  async function request(action: string, body: Record<string, unknown> = {}) {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),20000);
    try {
    const incoming = await fetch(apiUrl + "/v1/signer/" + action, {
      method: "POST",
      signal: controller.signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, ...body }),
    });
    // Keep the deadline active through the response body, including PDF downloads.
    const response=new Response(await incoming.arrayBuffer(),{status:incoming.status,statusText:incoming.statusText,headers:incoming.headers});
    if (!response.ok) {
      const e = await response.json();
      throw Object.assign(Error(e.error?.code ?? "REQUEST_FAILED"), {
        httpStatus: response.status,
      });
    }
    return response;
    }catch(e){if(controller.signal.aborted)throw Error("REQUEST_TIMEOUT");throw e;}finally{clearTimeout(timer);}
  }
  const showError = (e: unknown) => {
    const code = (e as Error).message;
    setError(
      (
        {
          INVALID_SIGNING_LINK:
            "Länken är ogiltig, återkallad eller har gått ut.",
          LINK_ALREADY_USED: "Länken har redan använts.",
          DOCUMENT_SET_CHANGED: "Avtalet har ändrats. Öppna länken på nytt.",
          WAITING_FOR_PREVIOUS_RECIPIENT:
            "En tidigare mottagare behöver signera först.",
          INVALID_DECISION:
            "Kontrollera uppgifterna och bekräfta ditt godkännande.",
        } as Record<string, string>
      )[code] ?? friendlyError(code),
    );
  };
  useEffect(() => {
    let active = true;
    if (!/^[a-f0-9]{64}$/.test(token)) {
      setError("Signeringslänken kan inte öppnas");
      setLoading(false);
      return;
    }
    request("view")
      .then((r) => r.json())
      .then((r) => {
        if (active) {setData(r.data);setSignedName(r.data.recipient.name??"");}
      })
      .catch((e) => {
        if (active) showError(e);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  useEffect(()=>{
    const awaitingTurn = data?.recipient.status === "pending" && data.waiting;
    const awaitingCompletion = data?.recipient.status === "signed" && ["sent", "in_progress", "finalizing"].includes(data.status);
    if (!awaitingTurn && !awaitingCompletion) return;
    let active=true,inFlight=false;const timer=setInterval(()=>{if(inFlight)return;inFlight=true;request("view").then(r=>r.json()).then(r=>{if(active){setData(r.data);setError('');}}).catch(e=>{if(active)showError(e);}).finally(()=>{inFlight=false;});},5000);
    return ()=>{active=false;clearInterval(timer);};
  },[data?.status,data?.recipient.status,data?.waiting]);
  const previewClose = useRef<HTMLButtonElement>(null);
  const previewOpener = useRef<HTMLButtonElement | null>(null);
  const verifiedDocuments = useRef(new Map<string, Blob>());
  useEffect(() => { previewClose.current?.focus(); }, [preview]);

  async function openDocument(doc: SignerData["documents"][number], opener: HTMLButtonElement) {
    setOpeningDocument(doc.id);
    setDocumentError(null);
    const key = JSON.stringify([data?.snapshotHash, doc.id, doc.sha256]);
    try {
      let blob = verifiedDocuments.current.get(key);
      if (!blob) {
        const response = await request("document", { documentId: doc.id });
        const bytes = new Uint8Array(await response.arrayBuffer());
        if ((await sha256Hex(bytes)) !== doc.sha256) throw Error("ORIGINAL_CHANGED");
        blob = new Blob([bytes], { type: "application/pdf" });
        if (blob.size <= 10 * 1024 * 1024) {
          const cache = verifiedDocuments.current;
          if (cache.size >= 2) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
          }
          cache.set(key, blob);
        }
      }
      previewOpener.current = opener;
      setPreviewPage(0);
      setPreview({ id: doc.id, url: URL.createObjectURL(blob), name: doc.name, blob });
    } catch (e) {
      setDocumentError({ id: doc.id, message: friendlyError((e as Error).message) });
    } finally {
      setOpeningDocument(null);
    }
  }
  async function decide(intent: "approve" | "decline") {
    if (!data || (decision.current && decision.current.intent !== intent)) return;
    setError("");
    setIdentityError(null);
    let normalizedNumber = "";
    // Freeze the first submitted decision for exact retry after an unknown response.
    if (!decision.current && intent === "approve") {
      if (signedName.trim().length < 2) {
        setIdentityError("name");
        nameInput.current?.focus();
        return;
      }
      try {
        normalizedNumber = normalizePersonalNumber(personalNumber);
      } catch {
        setIdentityError("number");
        numberInput.current?.focus();
        return;
      }
    }
    setBusy(true);
    if (!decision.current)
      decision.current = {
        intent,
        documentSetHash: data.snapshotHash,
        consentVersion: "email-approval-v1",
        consent: !!consent,
        values: intent === "approve" ? values : {},
        ...(intent === "approve" ? {identity:{name:signedName.trim(),personalNumber:normalizedNumber}} : {}),
        ...(intent === "decline" ? { reason } : {}),
      };
    if(!signingDecisionFits(decision.current)){
      decision.current=null;setBusy(false);
      setError(friendlyError("DECISION_TOO_LARGE"));return;
    }
    try {
      const response = await request("decide", { decision: decision.current });
      const r = await response.json();
      setData({...data,recipient:{...data.recipient,status:r.data.status},status:r.data.envelopeStatus??data.status});
    } catch (e) {
      if (e instanceof Error && e.message === "LINK_ALREADY_USED") {
        try {
          const response = await request("view");
          const latest = (await response.json()).data as SignerData;
          if (latest.recipient.status !== "pending") {
            decision.current = null;
            setData(latest);
            return;
          }
        } catch {
          // Keep the original error if the refreshed status is unavailable.
        }
      }
      if (
        (e as { httpStatus?: number }).httpStatus &&
        (e as { httpStatus: number }).httpStatus < 500
      )
        decision.current = null;
      showError(e);
    } finally {
      setBusy(false);
    }
  }
  async function downloadFinal(documentId: string) {
    setBusy(true);
    setDownloadError(null);
    try {
      if (documentId === "evidence") {
        const response = await request("evidence", { transfer: "direct" });
        startEvidenceDownload((await response.json()).data.url);
        return;
      }
      const r = await request("final", { documentId });
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = signedDocumentName(documentId, data?.documents ?? []);
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setDownloadError({ id: documentId, message: friendlyError((e as Error).message) });
    } finally {
      setBusy(false);
    }
  }
  const downloadUntil = data?.downloadUntil ?? data?.expiresAt;
  const finalDeadline = data?.status === "completed" && data.recipient.status === "signed"
    ? Date.parse(downloadUntil ?? "") : NaN;
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(finalDeadline)) return;
    let timer: ReturnType<typeof setTimeout>;
    function checkDeadline() {
      clearTimeout(timer);
      const now = Date.now();
      setClock(now);
      if (now < finalDeadline) timer = setTimeout(checkDeadline, Math.min(finalDeadline - now, 2_147_483_647));
    }
    checkDeadline();
    document.addEventListener("visibilitychange", checkDeadline);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkDeadline);
    };
  }, [finalDeadline]);
  const finalAvailable = Number.isFinite(finalDeadline) && clock < finalDeadline;
  const formatDeadline = (value: string) => new Date(value).toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" });

  const fieldsByDocument = new Map<string, Field[]>();
  for (const field of data?.fields ?? []) {
    const group = fieldsByDocument.get(field.documentId);
    if (group) group.push(field);
    else fieldsByDocument.set(field.documentId, [field]);
  }
  return (
    <main className="signer-page">
      <header>
        <a className="signer-brand" href="/">
          Avtalslänk
        </a>
        <span>Dokumentsignering</span>
      </header>
      {loading ? (
        <p role="status">Öppnar avtal…</p>
      ) : (
        <>
          {error && (
            <div className="alert" role="alert">
              {error}
            </div>
          )}
          {!data ? (
            <section className="panel signer-panel">
              <h1>Signeringslänken kan inte öppnas</h1>
              <p>
                Försök öppna sidan igen. Kontakta avsändaren om länken fortfarande inte fungerar.
              </p>
              <button className="secondary" onClick={()=>location.reload()}>Öppna länken igen</button>
            </section>
          ) : (
            <section className="panel signer-panel">
              <h1>{data.title}</h1>
              {data.senderName && <p>Skickat av {data.senderName}</p>}
              <p className="muted">
                Till {data.recipient.name} · Signeringsfrist {formatDeadline(data.expiresAt)} (svensk tid)
              </p>
              {data.status === "completed" &&
                data.recipient.status === "signed" && (
                  <div className="operation-tools">
                    <h2>Avtalet är färdigt</h2>
                    {finalAvailable
                      ? <p>Slutdokument och bevisarkiv kan hämtas till {formatDeadline(downloadUntil!)} (svensk tid).</p>
                      : <p>Nedladdningslänken har löpt ut. Kontakta avsändaren för en kopia.</p>}
                    {finalAvailable && <>
                    <button className="secondary" disabled={busy} onClick={()=>downloadFinal("evidence")}>Hämta bevisarkiv</button>
                    {downloadError?.id === "evidence" && <p role="alert">{downloadError.message}</p>}
                    {data.documents.map((doc) => (
                      <React.Fragment key={doc.id}>
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() => downloadFinal(doc.id)}
                      >
                        Hämta signerat {doc.name}
                      </button>
                      {downloadError?.id === doc.id && <p role="alert">{downloadError.message}</p>}
                      </React.Fragment>
                    ))}
                    </>}
                  </div>
                )}
              {data.message && (
                <p style={{ whiteSpace: "pre-wrap" }}>{data.message}</p>
              )}
              {data.recipient.status !== "pending" ? (
                <div role="status">
                  <h2>{data.recipient.status === "signed" ? "Ditt godkännande är registrerat." : "Du har nekat avtalet."}</h2>
                  {data.recipient.status === "signed" && data.status === "completed" &&
                    <p>Slutdokumentet är klart att hämta ovan.</p>}
                  {data.recipient.status === "signed" && data.status === "finalizing" &&
                    <p>{data.finalizationFailed
                      ? "Slutdokumentet kunde inte framställas. Ditt godkännande finns kvar. Avsändaren kan starta om framställningen."
                      : "Slutdokumentet framställs."}</p>}
                  {data.recipient.status === "signed" && data.status === "declined" &&
                    <p>En annan mottagare har nekat avtalet och signeringen har avslutats.</p>}
                  {data.recipient.status === "signed" && ["sent", "in_progress"].includes(data.status) &&
                    <p>Vi inväntar övriga mottagare.</p>}
                </div>
              ) : data.waiting ? (
                <p role="status">
                  Väntar på att en tidigare mottagare ska signera.
                </p>
              ) : (
                <>
                  <h2>1. Läs dokumenten</h2>
                  {data.documents.map((doc) => (
                    <React.Fragment key={doc.id}>
                    <div className="list-row">
                      <span className="grow">
                        <strong>{doc.name}</strong>
                        <small>
                          {reviewed[doc.id] === "rendered" ? "Öppnat" : reviewed[doc.id] === "downloaded" ? "Hämtat för läsning" : "Ej öppnat"}
                        </small>
                        {documentError?.id === doc.id && <small role="alert">{doc.name}: {documentError.message}</small>}
                      </span>
                      <button
                        className="secondary"
                        disabled={busy || openingDocument !== null}
                        aria-label={`Öppna dokument ${doc.name}`}
                        onClick={event => openDocument(doc, event.currentTarget)}
                      >
                        {openingDocument === doc.id ? "Öppnar…" : "Öppna dokument"}
                      </button>
                    </div>
                    {preview?.id === doc.id && (
                      <div className="pdf-preview">
                        <button type="button" className="secondary" ref={previewClose}
                          onClick={() => { setPreview(null); previewOpener.current?.focus(); }}>
                          Stäng förhandsvisning av {preview.name}
                        </button>
                        {(doc.page_count ?? 1) > 1 && <label>
                          Sida
                          <select value={previewPage} onChange={event => setPreviewPage(Number(event.target.value))}>
                            {Array.from({ length: doc.page_count ?? 1 }, (_, idx) => <option key={idx} value={idx}>{idx + 1}</option>)}
                          </select>
                        </label>}
                        <PdfFieldPage source={preview.blob} page={previewPage} onRendered={onPreviewRendered} />
                        <a href={preview.url} download={preview.name} onClick={() =>
                          setReviewed(current => current[doc.id] ? current : { ...current, [doc.id]: "downloaded" })
                        }>Hämta {preview.name}</a>
                      </div>
                    )}
                    </React.Fragment>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void decide("approve");
                    }}
                  >
                    <h2>2. Kontrollera och godkänn</h2>
                    <fieldset
                      disabled={busy || Boolean(decision.current)}
                      className="signer-fields"
                    >
                      <label>Fullständigt namn *<input ref={nameInput} autoComplete="name" required maxLength={120} value={signedName}
                        aria-invalid={identityError === "name" || undefined} aria-describedby={identityError === "name" ? "signer-name-error" : undefined}
                        onChange={e => { setSignedName(e.target.value); if (identityError === "name") setIdentityError(null); }}/></label>
                      {identityError === "name" && <p id="signer-name-error" role="alert">Ange fullständigt namn.</p>}
                      <label>Personnummer (ÅÅÅÅMMDDNNNN) *<input ref={numberInput} inputMode="numeric" required value={personalNumber}
                        aria-invalid={identityError === "number" || undefined} aria-describedby={identityError === "number" ? "signer-number-error" : undefined}
                        onChange={e => { setPersonalNumber(e.target.value); if (identityError === "number") setIdentityError(null); }}/></label>
                      {identityError === "number" && <p id="signer-number-error" role="alert">Ange ett giltigt personnummer med tolv siffror.</p>}
                      <p>Uppgifterna anges av dig och verifieras inte med e-legitimation. Namn och personnummer tas med i det signerade dokumentet och bevisarkivet. Tidpunkt och eventuell vidarebefordrad IP-adress registreras också.</p>
                      {Array.from(fieldsByDocument, ([id, fields]) => {
                        const documentName = data.documents.find(doc => doc.id === id)?.name ?? "Dokument";
                        return <fieldset key={id} className="signer-fields">
                          <legend>{documentName}</legend>
                          {fields.map((f) => (
                        <label key={f.id}>
                          {f.label} · {documentName} · sida {f.page + 1}
                          {f.required ? " *" : ""}
                          <input
                            type={f.type === "date" ? "date" : "text"}
                            required={f.required}
                            maxLength={2000}
                            value={values[f.id] ?? ""}
                            onChange={(e) =>
                              setValues({ ...values, [f.id]: e.target.value })
                            }
                          />
                        </label>
                          ))}
                        </fieldset>;
                      })}
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={consent}
                          onChange={(e) => setConsent(e.target.checked)}
                          required
                        />
                        Jag godkänner innehållet i dokumenten och vill
                        registrera mitt godkännande via e-postlänken.
                      </label>
                    </fieldset>
                    <p className="muted">
                      Metod: godkännande via e-post. Denna åtgärd använder inte
                      BankID eller Freja eID.
                    </p>
                    {seen.length !== data.documents.length && (
                      <p role="status">
                        {seen.length} av {data.documents.length} dokument visade eller hämtade.
                        Öppna: {data.documents.filter(doc => !seen.includes(doc.id)).map(doc => doc.name).join(", ")}.
                      </p>
                    )}
                    {decision.current?.intent !== "decline" && <button
                      className="primary"
                      disabled={
                        busy || openingDocument !== null ||
                        (!decision.current &&
                          (!consent || seen.length !== data.documents.length))
                      }
                    >
                      {busy
                        ? "Registrerar…"
                        : decision.current
                          ? "Försök registrera samma svar igen"
                          : "Godkänn avtal"}
                    </button>}
                  </form>
                  {decision.current?.intent !== "approve" && (
                    <>
                      {!decision.current && <button
                        className="text-button"
                        disabled={busy}
                        onClick={() => setDeclining(!declining)}
                      >
                        Neka avtalet
                      </button>}
                      {declining && (
                        <div className="operation-form">
                          <label>
                            Orsak (valfritt)
                            <textarea
                              maxLength={500}
                              disabled={busy || Boolean(decision.current)}
                              value={reason}
                              onChange={(e) => setReason(e.target.value)}
                            />
                          </label>
                          <button
                            className="secondary"
                            disabled={busy}
                            onClick={() => decide("decline")}
                          >
                            {busy ? "Registrerar…" : decision.current ? "Försök registrera nekandet igen" : "Bekräfta att jag nekar avtalet"}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
      <footer>
        Trafexa Nordic AB · 556855-4884 ·{" "}
        <a href="mailto:info@trafexa.com">Support</a>
      </footer>
    </main>
  );
}
