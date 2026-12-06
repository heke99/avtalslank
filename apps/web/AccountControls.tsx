import {bounded} from "./session";
import React, {useEffect, useRef, useState} from "react";
import {accountApi} from "./AccountOperations";
import {supabase, displayError} from "./client";
import {RequestError} from "../../packages/http/src/index";
import {filterKeys, keyStatus, type KeyRecord} from "../../packages/account-security/src/index";

function useTask() {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const running = useRef(false);
  return {busy,error,setError,run:async (operation: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (reason) {setError(displayError(reason));}
    finally {running.current = false; setBusy(false);}
  }};
}

const date = (value: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString("sv-SE",{timeZone:"Europe/Stockholm"}) : "Ej registrerad";
const validDate = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));

type KeyChange = "create" | "stage_rotation" | "confirm_rotation" | "revoke_all";
const keyScopes = [
  ["envelopes:read","Läsa avtal"], ["envelopes:write","Hantera avtal"],
  ["templates:read","Läsa mallar"], ["templates:write","Hantera mallar"], ["billing:read","Läsa förbrukning"],
];

export function SecurityKeys({orgId}: {orgId: string}) {
  return <ScopedSecurityKeys key={orgId} orgId={orgId}/>;
}
function ScopedSecurityKeys({orgId}: {orgId: string}) {
  const [keys,setKeys] = useState<KeyRecord[]>();
  const [secret,setSecret] = useState<{id: string; value: string}>();
  const [query,setQuery] = useState("");
  const [status,setStatus] = useState("");
  const [message,setMessage] = useState("");
  const [listError,setListError] = useState("");
  const [uncertain,setUncertain] = useState(false);
  const [now,setNow] = useState(Date.now);
  const op = useTask();
  async function load() {
    try {
      const current = await accountApi("/v1/security/keys",orgId);
      if (!Array.isArray(current) || current.some(key => typeof key?.id !== "string"
        || typeof key.name !== "string" || typeof key.prefix !== "string"
        || !Array.isArray(key.scopes) || key.scopes.some((scope: unknown) => typeof scope !== "string")
        || (key.expires_at != null && !validDate(key.expires_at)))) throw Error("INVALID_RESPONSE");
      setKeys([...new Map(current.map((item:KeyRecord) => [item.id,item])).values()]);
      setListError("");
      setUncertain(false);
      setNow(Date.now());
    } catch (reason) {setListError(displayError(reason));}
  }
  useEffect(() => {void op.run(load);}, [orgId]);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const next = (keys ?? []).reduce((deadline,key) => {
      const expiry = key.expires_at ? Date.parse(key.expires_at) : NaN;
      return !key.revoked_at && expiry > now ? Math.min(deadline,expiry) : deadline;
    },Infinity);
    const timer = Number.isFinite(next) ? setTimeout(update,Math.min(2147483647,Math.max(0,next-Date.now()))) : undefined;
    window.addEventListener("focus",update);
    document.addEventListener("visibilitychange",update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus",update);
      document.removeEventListener("visibilitychange",update);
    };
  },[keys,now]);

  async function change(action: KeyChange, body: Record<string,unknown> = {}, confirmed?: () => void) {
    const issuing = action === "create" || action === "stage_rotation";
    if ((uncertain && action !== "revoke_all") || (issuing && secret)) return;
    setMessage("");
    try {
      const reply = await accountApi("/v1/security/keys",orgId,{...body,action});
      if (issuing) {
        if (typeof reply?.id !== "string" || typeof reply.key !== "string" || !reply.key.trim()) throw Error("INVALID_RESPONSE");
        setSecret({id:reply.id,value:reply.key});
        setMessage(action === "create" ? "API-nyckeln är skapad." : "Nyckelbytet är förberett.");
      } else if (action === "confirm_rotation") {
        if (reply?.confirmed !== true) throw Error("INVALID_RESPONSE");
        setMessage("Nyckelbytet är bekräftat.");
      } else {
        if (!Number.isSafeInteger(reply?.count) || reply.count < 0) throw Error("INVALID_RESPONSE");
        setSecret(undefined);
        setMessage("Företagets API-nycklar har återkallats.");
      }
      confirmed?.();
      await load();
    } catch (reason) {
      if (!(reason instanceof RequestError && typeof reason.status === "number" && reason.status >= 400 && reason.status < 500
        && ![408,425,429].includes(reason.status) && !["INVALID_RESPONSE","REQUEST_FAILED"].includes(reason.code))) setUncertain(true);
      throw reason;
    }
  }

  const filtered = filterKeys(keys ?? [],query,status,now);
  const staged = new Set((keys ?? []).filter(key => key.rotates_key_id && keyStatus(key,now) === "active").map(key => key.rotates_key_id));
  const rowDisabled = op.busy || Boolean(listError) || uncertain;
  const issueDisabled = op.busy || Boolean(secret) || uncertain;
  return <section className="panel detail-panel account-controls">
    <h1>API-nycklar</h1>
    <p>Ge varje integration en egen nyckel med de behörigheter den behöver. Endast ägare och administratörer kan hantera nycklar. Vid ett förberett byte kan båda nycklarna användas tills du bekräftar bytet eller ersättningsnyckeln löper ut. En skapad nyckel fungerar först när arbetsytan har ett giltigt betalt API-upplägg.</p>
    {message && <p role="status">{message}</p>}
    {op.error && <p role="alert">{op.error}</p>}
    {listError && <p role={message ? "status" : "alert"}>Nyckellistan kunde inte uppdateras. {listError}</p>}
    {uncertain && <p>Ändringens resultat är osäkert. Hämta nyckellistan före ett nytt försök.</p>}
    {(op.error || listError || uncertain) && <button className="secondary" disabled={op.busy} onClick={() => void op.run(load)}>Hämta nyckellistan igen</button>}
    {op.busy && !keys && <p aria-live="polite">Hämtar API-nycklar…</p>}
    <form onSubmit={event => {
      event.preventDefault();
      if (issueDisabled) return;
      const form = event.currentTarget;
      const data = new FormData(form);
      const name = String(data.get("name") ?? "").trim();
      const scopes = data.getAll("scope");
      void op.run(async () => {
        if (name.length < 2 || !scopes.length) throw Error("INVALID_KEY");
        await change("create",{name,scopes,expiryDays:Number(data.get("expiryDays"))},() => form.reset());
      });
    }}>
      <label>Nyckelnamn<input name="name" disabled={issueDisabled} required minLength={2} maxLength={80}/></label>
      <label>Giltighetstid<select name="expiryDays" defaultValue="90" disabled={issueDisabled}>
        <option value="30">30 dagar</option><option value="90">90 dagar</option><option value="365">365 dagar</option><option value="0">Utan slutdatum</option>
      </select></label>
      <fieldset disabled={issueDisabled}><legend>Behörigheter</legend>
        {keyScopes.map(([value,label]) => <label key={value}><input type="checkbox" name="scope" value={value}
          defaultChecked={value === "envelopes:read"}/>{label}</label>)}
      </fieldset>
      <button className="primary" disabled={issueDisabled}>Skapa API-nyckel</button>
    </form>
    {secret && <div>
      <strong role="status">Spara API-nyckeln. Den visas bara nu.</strong>
      <code style={{display:"block",overflowWrap:"anywhere",margin:"12px 0"}}>{secret.value}</code>
      <button className="secondary" onClick={() => setSecret(undefined)}>Jag har sparat nyckeln</button>
    </div>}
    <div className="list-row">
      <label>Sök nyckel<input type="search" maxLength={160} value={query} onChange={event => setQuery(event.target.value)}/></label>
      <label>Nyckelstatus<select value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">Alla</option><option value="active">Aktiva</option><option value="expired">Utgångna</option><option value="revoked">Återkallade</option>
      </select></label>
    </div>
    <p className="muted">Visar högst 200 senast skapade nycklar. Senast använd uppdateras högst en gång per minut.</p>
    {keys && !listError && filtered.length === 0 && <p>{keys.length ? "Inga API-nycklar matchar urvalet." : "Inga API-nycklar har skapats."}</p>}
    {filtered.map(key => <div className="list-row" key={key.id}>
      <span className="grow">
        <strong>{key.name}</strong>
        <small>{key.prefix}… · {{active:"Aktiv",expired:"Utgången",revoked:"Återkallad"}[keyStatus(key,now)]}</small>
        <small>{key.scopes.join(", ")}</small>
        <small>Giltig till: {key.expires_at ? date(key.expires_at) : "Utan slutdatum"} · Senast använd: {date(key.last_used_at)}</small>
        {staged.has(key.id) && <small>Ersättningsnyckel finns.</small>}
      </span>
      {keyStatus(key,now) === "active" && (key.rotates_key_id
        ? <button className="secondary" disabled={rowDisabled} onClick={() => {
          if (keyStatus(key) === "active" && confirm("Är integrationen uppdaterad till den nya nyckeln? När du bekräftar spärras den tidigare nyckeln."))
            void op.run(() => change("confirm_rotation",{id:key.id}));
        }}>Bekräfta nyckelbyte</button>
        : !staged.has(key.id) && <button className="secondary" disabled={rowDisabled || issueDisabled} onClick={() => {
          if (keyStatus(key) === "active") void op.run(() => change("stage_rotation",{id:key.id}));
        }}>Förbered nyckelbyte</button>)}
      {!key.revoked_at && <button className="secondary" disabled={rowDisabled} onClick={() => {
        if (confirm("Återkalla denna nyckel?")) void op.run(async () => {
          setMessage("");
          const reply = await bounded(supabase.rpc("al_revoke_api_key",{p_org:orgId,p_id:key.id}));
          if (reply.error) throw reply.error;
          if (secret?.id === key.id) setSecret(undefined);
          setMessage("API-nyckeln har återkallats.");
          await load();
        });
      }}>Återkalla</button>}
    </div>)}
    <button className="secondary" disabled={op.busy} onClick={() => {
      if (confirm("Återkalla alla företagets API-nycklar? Samtliga anslutna integrationer förlorar åtkomst."))
        void op.run(() => change("revoke_all"));
    }}>Återkalla alla nycklar</button>
  </section>;
}

type TermsVersion = {version: string; sha256: string};
type TermsState = {document: TermsVersion & {url: string}; accepted: boolean; acceptedAt: string | null;
  history: (TermsVersion & {acceptedAt: string})[]};
const termsPath = (version: string) => "/legal/" + version + "/villkor.html";
const validVersion = (value: TermsVersion) => typeof value?.version === "string"
  && /^[\d]{4}-[\d]{2}-[\d]{2}(?:\.\d+)?$/.test(value.version)
  && typeof value.sha256 === "string" && /^[a-f0-9]{64}$/i.test(value.sha256);

function readTerms(value: TermsState) {
  if (!validVersion(value?.document) || value.document.url !== termsPath(value.document.version)
    || typeof value.accepted !== "boolean" || (value.accepted && !validDate(value.acceptedAt))
    || !Array.isArray(value.history) || value.history.some(item => !validVersion(item) || !validDate(item.acceptedAt)))
    throw Error("INVALID_RESPONSE");
  return value;
}

export function LegalAccount() {
  const [state,setState] = useState<TermsState>();
  const [accepted,setAccepted] = useState(false);
  const [needsRead,setNeedsRead] = useState(false);
  const op = useTask();
  async function load() {
    setAccepted(false);
    const next = readTerms(await accountApi("/v1/account/legal",null));
    setState(next);
    setNeedsRead(false);
  }
  useEffect(() => {void op.run(load);}, []);
  return <section className="panel detail-panel account-controls">
    <h2>Kontovillkor</h2>
    {op.busy && <p aria-live="polite">Hämtar kontovillkor…</p>}
    {op.error && <p role="alert">{op.error}</p>}
    {(op.error || needsRead) && <button className="secondary" disabled={op.busy} onClick={() => void op.run(load)}>Hämta kontovillkoren igen</button>}
    {state && <>
      <p><a href={state.document.url} target="_blank" rel="noreferrer">Läs kontovillkor, version {state.document.version}</a></p>
      {state.accepted ? <p>Accepterade {date(state.acceptedAt)}.</p> : <form onSubmit={event => {
        event.preventDefault();
        if (!accepted || needsRead) return;
        void op.run(async () => {
          try {
            const next = readTerms(await accountApi("/v1/account/legal",null,{
              accepted:true,version:state.document.version,sha256:state.document.sha256,
            }));
            if (!next.accepted || next.document.version !== state.document.version || next.document.sha256 !== state.document.sha256)
              throw Error("INVALID_RESPONSE");
            setState(next);
            setAccepted(false);
          } catch (reason) {
            setAccepted(false);
            setNeedsRead(true);
            throw reason;
          }
        });
      }}>
        <label><input type="checkbox" checked={accepted} disabled={op.busy || needsRead} required
          onChange={event => setAccepted(event.target.checked)}/>Jag accepterar kontovillkoren för mitt konto.</label>
        <p>Accepten startar ingen betalning.</p>
        <button className="secondary" disabled={op.busy || needsRead || !accepted}>Acceptera kontovillkor</button>
      </form>}
      <details><summary>Historik över accepterade villkor</summary>
        {state.history.length === 0 ? <p>Ingen registrerad accept.</p> : state.history.map(item => <p key={item.version}>
          <a href={termsPath(item.version)}>{item.version}</a> · {date(item.acceptedAt)}
          <small style={{display:"block",overflowWrap:"anywhere"}}>SHA-256: {item.sha256}</small>
        </p>)}
      </details>
    </>}
  </section>;
}

type Plan = "" | "start" | "team" | "api";
type PlanState = {plan: Exclude<Plan,""> | null; revision: number; canManage: boolean; updatedAt:string|null};
function readPlan(value: PlanState) {
  if (!value || ![null,"start","team","api"].includes(value.plan)
    || !Number.isSafeInteger(value.revision) || value.revision < 0 || typeof value.canManage !== "boolean"
    || (value.updatedAt !== null && !validDate(value.updatedAt))) throw Error("INVALID_RESPONSE");
  return value;
}

export function PlanPreference({orgId}: {orgId: string}) {
  const [state,setState] = useState<PlanState>();
  const [plan,setPlan] = useState<Plan>("");
  const [needsRead,setNeedsRead] = useState(false);
  const [message,setMessage] = useState("");
  const op = useTask();
  const changed = Boolean(state && plan !== (state.plan ?? ""));
  async function load() {
    const next = readPlan(await accountApi("/v1/plan-preference",orgId));
    setState(next);
    if (!changed || !next.canManage) setPlan(next.plan ?? "");
    setNeedsRead(false);
    setMessage("");
  }
  useEffect(() => {void op.run(load);}, [orgId]);
  return <section className="panel detail-panel account-controls">
    <h2>Företagets planintresse</h2>
    <p>Spara vilket upplägg ni är intresserade av. Det startar inget abonnemang och ändrar inga behörigheter. Pris och betalningsmodell bestäms i en separat beställning.</p>
    {message && <p role="status">{message}</p>}
    {op.error && <p role="alert">{op.error}</p>}
    {needsRead && <p>Hämta det sparade valet före ett nytt sparförsök.</p>}
    {state && <form onSubmit={event => {
      event.preventDefault();
      if (!state.canManage || !changed || needsRead) return;
      void op.run(async () => {
        setMessage("");
        try {
          const next = readPlan(await accountApi("/v1/plan-preference",orgId,{plan:plan || null,revision:state.revision}));
          if (next.plan !== (plan || null) || next.revision <= state.revision) throw Error("INVALID_RESPONSE");
          setState(next);
          setPlan(next.plan ?? "");
          setMessage("Planintresset har sparats.");
        } catch (reason) {
          setNeedsRead(true);
          throw reason;
        }
      });
    }}>
      <label>Upplägg<select aria-label="Upplägg" value={plan} disabled={!state.canManage || op.busy}
        onChange={event => {setPlan(event.target.value as Plan);setMessage("");}}>
        <option value="">Ej valt</option><option value="start">Start</option><option value="team">Team</option><option value="api">API</option>
      </select></label>
      {state.canManage ? <>
        {changed && <p>Osparat val.</p>}
        <button className="secondary" disabled={op.busy || !changed || needsRead}>Spara planintresse</button>
        {changed && <button type="button" className="secondary" disabled={op.busy} onClick={() => setPlan(state.plan ?? "")}>Återgå till sparat val</button>}
      </> : <p>Företagets administratör kan ändra valet.</p>}
      {state.updatedAt && <small>Senast sparat {date(state.updatedAt)}</small>}
    </form>}
    <button className="secondary" disabled={op.busy} onClick={() => void op.run(load)}>Hämta sparat val</button>
  </section>;
}
