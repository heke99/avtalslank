import {bounded} from "./session";
import {accountApi} from "./AccountOperations";
import {RequestError} from "../../packages/http/src/index";
import React, {useEffect, useRef, useState} from "react";
import {supabase, displayError} from "./client";

type Endpoint = {id: string; url: string; active: boolean};
type Receipt = {id?: string; secret?: string; rotated?: boolean};

export default function Webhooks({orgId}: {orgId: string}) {
  return <ScopedWebhooks key={orgId} orgId={orgId}/>;
}

function ScopedWebhooks({orgId}: {orgId: string}) {
  const [items,setItems] = useState<Endpoint[]>();
  const [busy,setBusy] = useState(false);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState("");
  const [secret,setSecret] = useState<{value: string; url: string}>();
  const [listError,setListError] = useState("");
  const [message,setMessage] = useState("");
  const [uncertain,setUncertain] = useState(false);
  const listRequest = useRef(0);
  const mutating = useRef(false);
  const active = useRef(true);

  async function load() {
    const request = ++listRequest.current;
    const current = () => active.current && request === listRequest.current;
    setLoading(true);
    setListError("");
    try {
      const result = await bounded(supabase.from("al_webhook_endpoints")
        .select("id,url,active").eq("organization_id",orgId).order("created_at"));
      if (!current()) return;
      if (result.error) throw result.error;
      const rows = result.data;
      if (!Array.isArray(rows) || rows.some(row => typeof row?.id !== "string"
        || typeof row.url !== "string" || typeof row.active !== "boolean")) throw Error("INVALID_RESPONSE");
      setItems([...new Map(rows.map(row => [row.id,row])).values()]);
      setUncertain(false);
    } catch (reason) {
      if (current()) setListError(displayError(reason));
    } finally {
      if (current()) setLoading(false);
    }
  }

  useEffect(() => {
    active.current = true;
    void load();
    return () => {active.current = false; listRequest.current++;};
  }, [orgId]);

  async function change(url: string, operation: () => Promise<Receipt>, text: string,
    expected: {kind: "create"} | {kind: "update" | "rotate"; id: string}, onConfirmed?: () => void) {
    if (mutating.current || uncertain || (expected.kind !== "update" && secret)) return;
    mutating.current = true;
    listRequest.current++;
    setLoading(false);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const receipt = await operation();
      if (!active.current) return;
      if (expected.kind === "rotate" ? receipt?.rotated !== true || !receipt.secret
        : expected.kind === "create" ? !receipt?.id || !receipt.secret
        : receipt?.id !== expected.id) throw Error("INVALID_RESPONSE");
      if (expected.kind !== "update" && typeof receipt.secret === "string" && receipt.secret.trim()) {
        setSecret({value:receipt.secret,url});
      } else if (expected.kind !== "update") throw Error("INVALID_RESPONSE");
      onConfirmed?.();
      setMessage(text);
      await load();
    } catch (reason) {
      if (active.current) {
        const definitive = reason instanceof RequestError && typeof reason.status === "number"
          && reason.status >= 400 && reason.status < 500 && ![408,425,429].includes(reason.status)
          && !["INVALID_RESPONSE","REQUEST_FAILED"].includes(reason.code);
        if (!definitive) setUncertain(true);
        setError(displayError(reason));
      }
    } finally {
      mutating.current = false;
      if (active.current) setBusy(false);
    }
  }

  return <section className="operation-form">
    <h2>Webhooks</h2>
    <p>Händelser skickas till din HTTPS-adress. Verifiera signaturen och ignorera redan behandlade händelse-ID:n i ditt system. Endast ägare och administratörer kan ändra anslutningen.</p>
    <p className="muted">Stäng av anslutningen före byte av hemlighet. Pågående eller osäkra leveranser måste först vara utredda.</p>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {uncertain && <p>Ändringens resultat är osäkert. Hämta listan och kontrollera anslutningen innan du försöker igen.</p>}
    {loading && <p aria-live="polite">Hämtar webhooklistan…</p>}
    {listError && <p role={message ? "status" : "alert"}>{message ? "Ändringen sparades. Listan kunde inte uppdateras. " : "Webhooklistan kunde inte hämtas. "}{listError}</p>}
    {(error || listError || uncertain) && <button className="secondary" disabled={busy || loading}
      onClick={() => {setError(""); void load();}}>Hämta webhooklista igen</button>}
    {items?.length === 0 && !loading && !listError && <p>Inga webhooks har skapats.</p>}
    {items?.map(item => <div className="list-row" key={item.id}>
      <span className="grow">
        <strong style={{overflowWrap:"anywhere"}}>{item.url}</strong>
        <small>{item.active ? "Aktiv" : "Avstängd"}</small>
      </span>
      {!item.active && <button className="secondary" disabled={busy || loading || Boolean(listError || secret) || uncertain} onClick={() => {
        if (mutating.current || secret || uncertain) return;
        if (!confirm("Byta webhook-hemlighet? Uppdatera mottagaren med den nya hemligheten innan du aktiverar anslutningen igen.")) return;
        void change(item.url, () => accountApi("/v1/security/webhook-rotate",orgId,{id:item.id}),
          "Signeringshemligheten har bytts.", {kind:"rotate",id:item.id});
      }}>Byt hemlighet</button>}
      <button className="secondary" disabled={busy || loading || Boolean(listError) || uncertain} onClick={() => void change(
        item.url, () => accountApi("/v1/webhooks",orgId,{id:item.id,url:item.url,active:!item.active}),
        item.active ? "Webhookanslutningen är avstängd." : "Webhookanslutningen är aktiverad.", {kind:"update",id:item.id},
        () => setItems(current => current?.map(row => row.id === item.id ? {...row,active:!row.active} : row)),
      )}>{item.active ? "Stäng av" : "Aktivera"}</button>
    </div>)}
    <form onSubmit={event => {
      event.preventDefault();
      if (mutating.current || secret || uncertain) return;
      const form = event.currentTarget;
      const raw = String(new FormData(form).get("url") ?? "").trim();
      try {
        const url = new URL(raw);
        if (url.protocol !== "https:" || url.username || url.password || url.hash) throw Error("INVALID_URL");
        void change(url.href, () => accountApi("/v1/webhooks",orgId,{url:url.href}),
          "Webhookanslutningen har skapats.", {kind:"create"}, () => form.reset());
      } catch {
        setError("Ange en HTTPS-adress utan inloggningsuppgifter eller fragment.");
        form.querySelector("input")?.focus();
      }
    }}>
      <label>Mottagaradress (HTTPS)<input type="url" name="url" required disabled={busy || Boolean(secret) || uncertain}
        maxLength={2048} placeholder="https://ditt-system.se/webhooks/avtalslank"/></label>
      <button className="secondary" disabled={busy || Boolean(secret) || uncertain}>Lägg till webhook</button>
    </form>
    {secret && <div>
      <strong role="status">Spara signeringshemligheten. Den visas bara nu.</strong>
      <p>Mottagare {secret.url}</p>
      <code style={{display:"block",overflowWrap:"anywhere",margin:"12px 0"}}>{secret.value}</code>
      <button className="secondary" onClick={() => setSecret(undefined)}>Jag har sparat hemligheten</button>
    </div>}
  </section>;
}
