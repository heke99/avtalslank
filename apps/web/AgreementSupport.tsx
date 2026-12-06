import React, { useRef, useState } from "react";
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
  const [now,setNow] = useState(Date.now);
  const pending = useRef(false);
  React.useEffect(() => {
    const update = () => setNow(Date.now());
    const next = grants?.reduce((deadline, grant) => {
      const expiration = Date.parse(grant.expires_at);
      return !grant.revoked_at && expiration > now ? Math.min(deadline, expiration) : deadline;
    }, Infinity) ?? Infinity;
    const timer = Number.isFinite(next) ? setTimeout(update, Math.min(2147483647, Math.max(0, next - Date.now()))) : undefined;
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [grants, now]);
  async function load() {
    const list = await rpc<SupportGrant[]>("al_manage_agreement_support",{p_org:organizationId,p_action:"list"});
    if (!Array.isArray(list)) throw Error("INVALID_RESPONSE");
    setNow(Date.now());
    setGrants(list);
  }
  async function run(action:()=>Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);setError("");setMessage("");
    try { await action(); }
    catch (reason) { setError(displayError(reason)); }
    finally { pending.current = false; setBusy(false); }
  }
  return <details className="panel detail-panel">
    <summary>Supportåtkomst till avtal</summary>
    <p>Ge en namngiven supportmedarbetare insyn i statusen för ett avtal i en timme. Ange ärendereferensen ni har kommit överens om.</p>
    <form onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      if (pending.current) return;
      const fields = new FormData(form);
      const reference = String(fields.get("case")).trim();
      if (reference.length < 4) {
        setError("Ange en ärendereferens med minst fyra tecken.");
        setMessage("");
        form.querySelector("input")?.focus();
        return;
      }
      void run(async () => {
        const grant = await rpc<{id: string; expiresAt: string}>("al_manage_agreement_support",{p_org:organizationId,p_action:"grant",
          p_case:reference,p_envelope:fields.get("envelope"),p_support_user:fields.get("staff")});
        if (!grant?.id) throw Error("INVALID_RESPONSE");
        form.reset();
        setMessage("Supportåtkomsten har skapats.");
        setGrants(current => [{id:grant.id,envelope_id:String(fields.get("envelope")),case_reference:reference,expires_at:grant.expiresAt,revoked_at:null},...(current ?? []).filter(item => item.id !== grant.id)].slice(0, 25));
        try { await load(); }
        catch (reason) { setError("Listan kunde inte uppdateras. " + displayError(reason)); }
      });
    }}>
      <label>Ärendereferens<input name="case" disabled={busy} required minLength={4} maxLength={80}/></label>
      <label>Avtals-ID<input name="envelope" disabled={busy} required pattern={uuidPattern}/></label>
      <label>Supportmedarbetarens användar-ID<input name="staff" disabled={busy} required pattern={uuidPattern}/></label>
      <button className="primary" disabled={busy}>Ge tidsbegränsad åtkomst</button>
    </form>
    <button className="secondary" disabled={busy} onClick={() => void run(load)}>Hämta senaste supportåtkomster</button>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {grants?.length === 25 && <p>Visar de 25 senaste supportåtkomsterna.</p>}
    {grants?.length === 0 && <p>Inga supportåtkomster finns i arbetsytan.</p>}
    {grants?.map(grant => <div className="list-row" key={grant.id}>
      <div className="grow">
        <strong>{grant.case_reference}</strong>
        <small>Åtkomst-ID {grant.id}</small>
        <small>{grant.revoked_at ? "Återkallad" : !Number.isFinite(Date.parse(grant.expires_at)) ? "Sluttid saknas" :
          Date.parse(grant.expires_at) <= now ? `Utgången ${time(grant.expires_at)}` : `Gäller till ${time(grant.expires_at)}`}</small>
      </div>
      {!grant.revoked_at && Date.parse(grant.expires_at)>now && <button className="secondary" disabled={busy}
        onClick={() => {
          if (Date.parse(grant.expires_at) <= Date.now()) { setNow(Date.now()); return; }
          void run(async () => {
            const revoked = await rpc<{id: string}>("al_manage_agreement_support",{p_org:organizationId,p_action:"revoke",p_grant:grant.id});
            if (revoked?.id !== grant.id) throw Error("INVALID_RESPONSE");
            setGrants(current => current?.map(item => item.id === grant.id ? {...item,revoked_at:new Date().toISOString()} : item));
            setMessage("Supportåtkomsten har återkallats.");
            try { await load(); }
            catch (reason) { setError("Listan kunde inte uppdateras. " + displayError(reason)); }
          });
        }}>Återkalla supportåtkomst</button>}
    </div>)}
  </details>;
}

export function AgreementSupportReview({organizationId}:{organizationId:string}) {
  const [result,setResult] = useState<SupportReview>();
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const details = useRef<HTMLDetailsElement>(null);
  const pending = useRef(false);
  const revision = useRef(0);
  React.useEffect(() => {
    if (!result) return;
    const deadline = Date.parse(result.expiresAt);
    const expire = () => {
      if (Date.now() < deadline) return;
      setResult(undefined);
      setError("Supportåtkomsten har gått ut.");
    };
    const timeout = setTimeout(expire, Math.max(0, deadline - Date.now()));
    window.addEventListener("focus", expire);
    document.addEventListener("visibilitychange", expire);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("focus", expire);
      document.removeEventListener("visibilitychange", expire);
    };
  }, [result]);
  return <details ref={details} className="panel detail-panel" onToggle={event => {
    if (event.currentTarget.open) return;
    revision.current++;
    setResult(undefined);
    setError("");
  }}>
    <summary>Avtalsstatus i supportärende</summary>
    <form onSubmit={async event => {
      event.preventDefault();
      if (pending.current || !details.current?.open) return;
      const grant = new FormData(event.currentTarget).get("grant");
      const attempt = ++revision.current;
      pending.current = true;
      setBusy(true);setError("");setResult(undefined);
      try {
        const next = await rpc<SupportReview>("al_read_agreement_support",{p_org:organizationId,p_grant:grant});
        if (attempt !== revision.current || !details.current?.open) return;
        const expires = Date.parse(next?.expiresAt);
        if (!Number.isFinite(expires)) throw Error("INVALID_RESPONSE");
        if (expires <= Date.now()) { setError("Supportåtkomsten har gått ut."); return; }
        setResult(next);
      } catch (reason) {
        if (attempt === revision.current && details.current?.open) setError(displayError(reason));
      } finally {
        pending.current = false;
        setBusy(false);
      }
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
