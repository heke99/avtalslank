import React, { useState } from "react";
import { displayError, rpc } from "./client";
import { statusLabels, type EnvelopeStatus } from "../../packages/domain/src/index";

const uuidPattern = "[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}";
type SupportGrant = {id:string;envelope_id:string;case_reference:string;expires_at:string;revoked_at:string|null};
type SupportReview = {id:string;title:string;status:EnvelopeStatus;updatedAt:string;caseReference:string;expiresAt:string};
const time = (value:string) => new Date(value).toLocaleString("sv-SE", {timeZone:"Europe/Stockholm"});

export function AgreementSupportGrants({organizationId}:{organizationId:string}) {
  const [grants,setGrants] = useState<SupportGrant[]>();
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  async function load() {
    setGrants(await rpc<SupportGrant[]>("al_manage_agreement_support",{p_org:organizationId,p_action:"list"}));
  }
  async function run(action:()=>Promise<void>) {
    setBusy(true);setError("");setMessage("");
    try { await action(); } catch (reason) { setError(displayError(reason)); } finally { setBusy(false); }
  }
  return <details className="panel detail-panel">
    <summary>Supportåtkomst till avtal</summary>
    <p>Ge en namngiven supportmedarbetare insyn i statusen för ett avtal i en timme. Ange ärendereferensen ni har kommit överens om.</p>
    <form onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      const fields = new FormData(form);
      void run(async () => {
        await rpc("al_manage_agreement_support",{p_org:organizationId,p_action:"grant",
          p_case:String(fields.get("case")).trim(),p_envelope:fields.get("envelope"),p_support_user:fields.get("staff")});
        form.reset();
        setMessage("Supportåtkomsten har skapats.");
        try { await load(); }
        catch (reason) { setError("Listan kunde inte uppdateras. " + displayError(reason)); }
      });
    }}>
      <label>Ärendereferens<input name="case" required minLength={4} maxLength={80}/></label>
      <label>Avtals-ID<input name="envelope" required pattern={uuidPattern}/></label>
      <label>Supportmedarbetarens användar-ID<input name="staff" required pattern={uuidPattern}/></label>
      <button className="primary" disabled={busy}>Ge tidsbegränsad åtkomst</button>
    </form>
    <button className="secondary" disabled={busy} onClick={() => void run(load)}>Hämta senaste supportåtkomster</button>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {grants?.length === 0 && <p>Inga supportåtkomster finns i arbetsytan.</p>}
    {grants?.map(grant => <div className="list-row" key={grant.id}>
      <div className="grow">
        <strong>{grant.case_reference}</strong>
        <small>Åtkomst-ID {grant.id}</small>
        <small>{grant.revoked_at ? "Återkallad" : Date.parse(grant.expires_at) <= Date.now() ? `Utgången ${time(grant.expires_at)}` : `Gäller till ${time(grant.expires_at)}`}</small>
      </div>
      {!grant.revoked_at && Date.parse(grant.expires_at)>Date.now() && <button className="secondary" disabled={busy}
        onClick={() => void run(async () => {
          await rpc("al_manage_agreement_support",{p_org:organizationId,p_action:"revoke",p_grant:grant.id});
          setGrants(current => current?.map(item => item.id === grant.id ? {...item,revoked_at:new Date().toISOString()} : item));
          setMessage("Supportåtkomsten har återkallats.");
          try { await load(); }
          catch (reason) { setError("Listan kunde inte uppdateras. " + displayError(reason)); }
        })}>Återkalla supportåtkomst</button>}
    </div>)}
  </details>;
}

export function AgreementSupportReview({organizationId}:{organizationId:string}) {
  const [result,setResult] = useState<SupportReview>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  React.useEffect(() => {
    if (!result) return;
    const timeout = setTimeout(() => {
      setResult(undefined);
      setError("Supportåtkomsten har gått ut.");
    }, Math.max(0, Date.parse(result.expiresAt) - Date.now()));
    return () => clearTimeout(timeout);
  }, [result]);
  return <details className="panel detail-panel">
    <summary>Avtalsstatus i supportärende</summary>
    <form onSubmit={async event => {
      event.preventDefault();
      const grant = new FormData(event.currentTarget).get("grant");
      setBusy(true);setError("");setResult(undefined);
      try {
        setResult(await rpc<SupportReview>("al_read_agreement_support",{p_org:organizationId,p_grant:grant}));
      } catch (reason) { setError(displayError(reason)); } finally { setBusy(false); }
    }}>
      <label>Åtkomst-ID<input name="grant" required disabled={busy} pattern={uuidPattern} onChange={() => {setError("");setResult(undefined);}}/></label>
      <button className="primary" disabled={busy}>{busy ? "Läser avtal…" : "Visa avtalsstatus"}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {result && <div>
      <strong>{result.title}</strong>
      <p>{statusLabels[result.status] ?? result.status} · Uppdaterat {time(result.updatedAt)}</p>
      <p>Ärende {result.caseReference} · Åtkomst till {time(result.expiresAt)}</p>
    </div>}
  </details>;
}
