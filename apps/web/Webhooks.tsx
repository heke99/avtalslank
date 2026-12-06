import {bounded,currentSession} from "./session";
import {accountApi} from "./AccountOperations";
import {requestJson} from "../../packages/http/src/index";
import React, { useEffect, useRef, useState } from "react";
import { apiUrl, supabase, displayError } from "./client";
export default function Webhooks({ orgId }: { orgId: string }) {
  const [items, setItems] = useState<any[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [secret, setSecret] = useState(""),
    [listed, setListed] = useState(false),
    [refreshError, setRefreshError] = useState("");
  const listRequest = useRef(0);
  async function load() {
    const request = ++listRequest.current;
    const { data, error } = await bounded(supabase
      .from("al_webhook_endpoints")
      .select("id,url,active")
      .eq("organization_id", orgId)
      .order("created_at"));
    if (request !== listRequest.current) return;
    if (error) throw error;
    setItems(data ?? []);
    setListed(true);
    setRefreshError("");
  }
  useEffect(() => {
    setSecret("");
    setItems([]);
    setListed(false);
    load().catch((e) => setError(displayError(e)));
    return () => { listRequest.current++; };
  }, [orgId]);
  async function rotate(id:string){if(!confirm('Byta webhook-hemlighet? Uppdatera mottagaren med den nya hemligheten innan du aktiverar anslutningen igen.'))return;setBusy(true);setError('');setSecret('');try{const v=await accountApi('/v1/security/webhook-rotate',orgId,{id});setSecret(v.secret);await load();}catch(e){setError(displayError(e));}finally{setBusy(false);}}
  async function save(body: unknown, onSaved?: () => void) {
    setBusy(true);
    setError("");
    try {
      const session=await currentSession();
      const result = await requestJson(apiUrl + "/v1/webhooks", {
        method: "POST",
        headers: {
          authorization: `Bearer ${session.access_token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ ...(body as object), organizationId: orgId }),
      });
      if (result.data.secret) setSecret(result.data.secret);
      onSaved?.();
      try { await load(); }
      catch (reason) { setRefreshError("Ändringen sparades. Listan kunde inte uppdateras. " + displayError(reason)); }
    } catch (e) {
      setError(displayError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="operation-form">
      <h2>Webhooks</h2>
      <p>
        Händelser skickas till din HTTPS-adress. Verifiera signaturen och
        ignorera redan behandlade händelse-ID:n i ditt system. Endast ägare och
        administratörer kan ändra anslutningen.
      </p>
      <p className="muted">Stäng av anslutningen före byte av hemlighet. Pågående eller osäkra leveranser måste först vara utredda.</p>
      {refreshError && <p role="status">{refreshError}</p>}
      {error && <p role="alert">{error}</p>}
      {(error || refreshError) && <><button className="secondary" disabled={busy} onClick={()=>{setError('');load().catch(e=>setError(displayError(e)));}}>Hämta webhooklista igen</button></>}
      {listed && !items.length && !refreshError && <p>Inga webhooks har skapats.</p>}
      {items.map((w) => (
        <div className="list-row" key={w.id}>
          <span className="grow">
            <strong style={{ overflowWrap: "anywhere" }}>{w.url}</strong>
            <small>{w.active ? "Aktiv" : "Avstängd"}</small>
          </span>
          {!w.active&&<button className="secondary" disabled={busy} onClick={()=>rotate(w.id)}>Byt hemlighet</button>}
          <button
            className="secondary"
            disabled={busy}
            onClick={() => save({ id: w.id, url: w.url, active: !w.active })}
          >
            {w.active ? "Stäng av" : "Aktivera"}
          </button>
        </div>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const f = new FormData(form);
          void save({ url: f.get("url") }, () => form.reset());
        }}
      >
        <label>
          Mottagaradress (HTTPS)
          <input
            type="url"
            name="url"
            required
            disabled={busy}
            maxLength={2048}
            placeholder="https://ditt-system.se/webhooks/avtalslank"
          />
        </label>
        <button className="secondary" disabled={busy}>
          Lägg till webhook
        </button>
      </form>
      {secret && (
        <div>
          <strong role="status">Spara signeringshemligheten. Den visas bara nu.</strong>
          <code
            style={{
              display: "block",
              overflowWrap: "anywhere",
              margin: "12px 0",
            }}
          >
            {secret}
          </code>
          <button className="secondary" onClick={() => setSecret("")}>
            Jag har sparat hemligheten
          </button>
        </div>
      )}
    </section>
  );
}
