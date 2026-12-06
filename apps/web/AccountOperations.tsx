import {bounded, currentSession} from "./session";
import {requestJson} from "../../packages/http/src/index";
import React, { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import {supabase, apiUrl, displayError} from './client';
import {clearExpiredInvitation, forgetInvitation, invitationFromLocation, invitationToken, readPendingInvitation, rememberInvitation} from './pending-invitation';
export async function accountApi(path: string, orgId: string | null, body?: Record<string, unknown>) {
    const session = await currentSession();
    const result=await requestJson(apiUrl+path+(body?'':orgId?'?organizationId='+encodeURIComponent(orgId):''),{method:body?'POST':'GET',headers:{Authorization:`Bearer ${session.access_token}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify({...body,organizationId:orgId})}:{})});
    return result.data;
}
function useOperation() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const running = useRef(false);

  async function run(operation: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try { await operation(); }
    catch (reason) { setError(displayError(reason)); }
    finally { running.current = false; setBusy(false); }
  }
  return {busy, error, message, setMessage, run, running};
}

type Invitation = {
  id: string;
  email: string;
  role: string;
  expires_at: string;
  revoked_at?: string | null;
  accepted_at?: string | null;
};

const roles: Record<string, string> = {sender: "Avsändare", reader: "Läsare", admin: "Administratör"};

type TeamInvitationProps = {orgId: string; admin: boolean; owner: boolean};

export function TeamInvitations(props: TeamInvitationProps) {
  return <ScopedTeamInvitations key={JSON.stringify([props.orgId, props.admin, props.owner])} {...props}/>;
}

function ScopedTeamInvitations({orgId, admin, owner}: TeamInvitationProps) {
  const [items, setItems] = useState<Invitation[]>();
  const [link, setLink] = useState<{id: string; url: string; until: number}>();
  const [listError, setListError] = useState("");
  const [now, setNow] = useState(Date.now);
  const op = useOperation();

  async function load() {
    try {
      const current = await accountApi("/v1/team/invitations", orgId);
      if (!Array.isArray(current) || current.some(item => typeof item?.id !== "string"
        || typeof item.email !== "string" || typeof item.role !== "string")) throw Error("INVALID_RESPONSE");
      setItems(current);
      setListError("");
      setNow(Date.now());
      setLink(previous => previous && current.some(item => item.id === previous.id && (item.accepted_at || item.revoked_at))
        ? undefined : previous);
    } catch (reason) {
      setListError("Inbjudningslistan kunde inte hämtas. " + displayError(reason));
    }
  }

  useEffect(() => { if (admin) void op.run(load); }, [admin]);
  useEffect(() => {
    const update = () => setNow(Date.now());
    const next = (items ?? []).reduce((deadline, invitation) => {
      const expiry = Date.parse(invitation.expires_at);
      return !invitation.revoked_at && !invitation.accepted_at && expiry > now ? Math.min(deadline, expiry) : deadline;
    }, link && link.until > now ? link.until : Infinity);
    const timer = Number.isFinite(next) ? setTimeout(update, Math.min(2147483647, Math.max(0, next - Date.now()))) : undefined;
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [items, link, now]);

  return <section className="operation-form">
    <h3>Bjud in till företaget</h3>
    {op.error && <p role="alert">{op.error}</p>}
    {op.message && <p role="status">{op.message}</p>}
    {admin && <>
      <p>Inbjudan gäller i sju dagar och kan tas emot med den angivna, verifierade e-postadressen. Dela länken med personen.</p>
      <form onSubmit={event => {
        event.preventDefault();
        if (op.running.current) return;
        const form = event.currentTarget;
        const values = new FormData(form);
        void op.run(async () => {
          const result = await accountApi("/v1/team/invitations", orgId, {
            email: String(values.get("email")).trim(), role: values.get("role"),
          });
          const until = Date.parse(result?.expiresAt);
          if (typeof result?.id !== "string" || typeof result.token !== "string" || !invitationToken.test(result.token)
            || !(until > Date.now())) throw Error("INVALID_RESPONSE");
          setLink({id: result.id, url: new URL("/join/#token=" + result.token, location.origin).href, until});
          form.reset();
          op.setMessage("Inbjudningslänken är skapad.");
          await load();
        });
      }}>
        <label>E-post för inbjudan<input name="email" type="email" maxLength={254} required disabled={op.busy}/></label>
        <label>Inbjudans roll<select name="role" disabled={op.busy}>
          <option value="sender">Avsändare</option><option value="reader">Läsare</option>
          {owner && <option value="admin">Administratör</option>}
        </select></label>
        <button className="primary" disabled={op.busy}>Skapa inbjudningslänk</button>
      </form>
      {link && link.until > now && <label>Inbjudningslänk – visas bara nu<input readOnly value={link.url} onFocus={event => event.target.select()}/></label>}
      {listError && <p role="alert">{listError}</p>}
      <button className="secondary" disabled={op.busy} onClick={() => void op.run(load)}>Uppdatera inbjudningar</button>
      {op.busy && !items && <p aria-live="polite">Hämtar inbjudningar…</p>}
      {!listError && items?.length === 0 && <p>Inga inbjudningar är registrerade.</p>}
      {items?.map(item => {
        const expiry = Date.parse(item.expires_at);
        const valid = Number.isFinite(expiry);
        const open = valid && expiry > now && !item.accepted_at && !item.revoked_at;
        const status = item.accepted_at ? "Accepterad" : item.revoked_at ? "Återkallad"
          : !valid ? "Giltighetstid saknas" : open ? "Väntar på svar" : "Utgången";
        return <div className="list-row" key={item.id}>
          <span className="grow">{item.email}<small>{status}</small>
            <small>{roles[item.role] ?? item.role}{valid && " · Giltig till " +
              new Date(expiry).toLocaleString("sv-SE", {timeZone: "Europe/Stockholm"}) + " (svensk tid)"}</small>
          </span>
          {open && <button className="secondary" disabled={op.busy || Boolean(listError)} onClick={() => {
            if (expiry <= Date.now()) { setNow(Date.now()); return; }
            void op.run(async () => {
              const result = await accountApi("/v1/team/revoke", orgId, {id: item.id});
              if (result?.revoked !== true) throw Error("INVALID_RESPONSE");
              setLink(previous => previous?.id === item.id ? undefined : previous);
              setItems(current => current?.map(row => row.id === item.id ? {...row, revoked_at: new Date().toISOString()} : row));
              op.setMessage("Inbjudan har återkallats.");
              await load();
            });
          }}>Återkalla inbjudan</button>}
        </div>;
      })}
    </>}
    <button className="secondary" disabled={op.busy} onClick={() => {
      if (!op.running.current && confirm("Vill du lämna företaget? Din åtkomst och dina API-nycklar för företaget avslutas.")) {
        void op.run(async () => {
          const result = await accountApi("/v1/team/leave", orgId, {});
          if (result?.left !== true) throw Error("INVALID_RESPONSE");
          location.assign("/");
        });
      }
    }}>Lämna företaget</button>
    <p className="muted">Den sista ägaren måste först utse en annan ägare.</p>
  </section>;
}

export function JoinInvitation({session, children}: {session: Session | null; children: React.ReactNode}) {
  const [invitation, setInvitation] = useState(invitationFromLocation);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      clearTimeout(timer);
      clearExpiredInvitation();
      const current = invitationFromLocation();
      if (current && location.hash) rememberInvitation(current);
      setInvitation(current);
      const stored = readPendingInvitation();
      if (!location.hash && stored) timer = setTimeout(update, Math.max(0, stored.until - Date.now()));
    }
    update();
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    window.addEventListener("storage", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("hashchange", update);
      window.removeEventListener("popstate", update);
      window.removeEventListener("storage", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  return <InvitationDecision key={JSON.stringify([invitation, session?.user.id])} invitation={invitation} session={session}>{children}</InvitationDecision>;
}

function InvitationDecision({session, invitation, children}: {
  session: Session | null;
  invitation: string;
  children: React.ReactNode;
}) {
  const op = useOperation();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {active.current = false;};
  }, []);

  return <>
    <section className="panel detail-panel">
      <h1>Inbjudan till Avtalslänk</h1>
      <p>Logga in med e-postadressen som inbjudan skickades till. Ett nytt konto behöver verifieras via e-post.</p>
      {op.error && <p role="alert">{op.error}</p>}
      {session && <>
        <p>Inloggad som {session.user.email}</p>
        <button className="primary" disabled={op.busy || !invitation} onClick={() => void op.run(async () => {
          if (!invitation || invitationFromLocation() !== invitation) throw Error("INVALID_INVITATION");
          const accepted = await accountApi("/v1/team/accept", null, {token: invitation});
          if (accepted?.accepted !== true || typeof accepted.organizationId !== "string"
            || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(accepted.organizationId)) throw Error("INVALID_INVITATION");
          if (!active.current || invitationFromLocation() !== invitation) return;
          forgetInvitation(invitation);
          location.replace("/app?arbetsyta=" + encodeURIComponent(accepted.organizationId));
        })}>Acceptera inbjudan</button>
        <button className="secondary" disabled={op.busy} onClick={() => void op.run(async () => {
          const result = await bounded(supabase.auth.signOut({scope: "local"}));
          if (result.error) throw result.error;
        })}>Byt konto</button>
      </>}
      {!invitation && <p role="alert">Inbjudningslänken saknas eller är ogiltig. Öppna länken du fick.</p>}
    </section>
    {!session && children}
  </>;
}

export function AccountSecurity() {
  const op = useOperation();
  const [nonceSent, setNonceSent] = useState(false);
  const nonceField = useRef<HTMLInputElement>(null);

  return <section className="panel detail-panel full-grid">
    <h2>Kontosäkerhet</h2>
    {op.message && <p role="status">{op.message}</p>}
    {op.error && <p role="alert">{op.error}</p>}
    <h3>Byt lösenord</h3>
    <p>Begär en verifieringskod via e-post innan du byter lösenord.</p>
    <button className="secondary" disabled={op.busy} onClick={() => void op.run(async () => {
      const result = await bounded(supabase.auth.reauthenticate());
      if (result.error) throw result.error;
      if (nonceField.current) {nonceField.current.value = ""; nonceField.current.focus();}
      setNonceSent(true);
      op.setMessage("Kontrollera din e-post efter verifieringskoden.");
    })}>{nonceSent ? "Skicka en ny verifieringskod" : "Skicka verifieringskod"}</button>
    {nonceSent && <form onSubmit={event => {
      event.preventDefault();
      if (op.running.current) return;
      const fields = new FormData(event.currentTarget);
      void op.run(async () => {
        if (fields.get("password") !== fields.get("confirm")) throw Error("PASSWORD_MISMATCH");
        const nonce = String(fields.get("nonce")).trim();
        if (!nonce) {
          nonceField.current?.focus();
          throw Error("VERIFICATION_CODE_REQUIRED");
        }
        try {
          const result = await bounded(supabase.auth.updateUser({password: String(fields.get("password")), nonce}));
          if (result.error) throw result.error;
          setNonceSent(false);
          op.setMessage("Lösenordet är ändrat.");
        } catch (reason) {
          if (reason instanceof Error && reason.message === "REQUEST_TIMEOUT") setNonceSent(false);
          throw reason;
        }
      });
    }}>
      <label>Verifieringskod från e-post<input name="nonce" ref={nonceField} autoComplete="one-time-code" required disabled={op.busy}/></label>
      <label>Nytt lösenord<input name="password" type="password" minLength={12} maxLength={128} autoComplete="new-password" required disabled={op.busy}/></label>
      <label>Bekräfta nytt lösenord<input name="confirm" type="password" minLength={12} maxLength={128} autoComplete="new-password" required disabled={op.busy}/></label>
      <button className="primary" disabled={op.busy}>Spara nytt lösenord</button>
    </form>}
    <h3>Aktiva sessioner</h3>
    <button className="secondary" disabled={op.busy} onClick={() => {
      if (!op.running.current && confirm("Logga ut från alla enheter?")) void op.run(async () => {
        const result = await bounded(supabase.auth.signOut({scope: "global"}));
        if (result.error) throw result.error;
        location.assign("/login");
      });
    }}>Logga ut från alla enheter</button>
    <p className="muted">Utloggning stoppar förnyelse av sessioner. Redan utfärdade åtkomsttoken gäller tills de löper ut.</p>
  </section>;
}

type OperationalSnapshot = {workerFresh: boolean; signingConfigured: boolean; deliveries: Record<string,number>};
const jobLabels: Record<string,string> = {
  pending:"I kö", running:"Bearbetas", completed:"Klart", accepted:"Mottaget", failed:"Misslyckat",
  reconcile:"Behöver avstämmas", cancelled:"Avbrutet",
};

export function OperationalStatus({orgId}: {orgId: string}) {
  const op = useOperation();
  const [status,setStatus] = useState<OperationalSnapshot | null>(null);
  async function load() {
    const next = await accountApi("/v1/status",orgId);
    if (typeof next?.workerFresh !== "boolean" || typeof next.signingConfigured !== "boolean"
      || !next.deliveries || typeof next.deliveries !== "object" || Array.isArray(next.deliveries)
      || Object.values(next.deliveries).some(value => typeof value !== "number" || !Number.isSafeInteger(value) || value < 0))
      throw Error("INVALID_RESPONSE");
    setStatus(next);
  }
  useEffect(() => {void op.run(load);}, [orgId]);
  return <section className="panel detail-panel full-grid">
    <h2>Driftstatus</h2>
    {op.busy && <p aria-live="polite">Hämtar driftstatus…</p>}
    {op.error && <p role="alert">Driftstatus kunde inte hämtas. {op.error}</p>}
    {status && <>
      {(op.error || op.busy) && <p>Senast bekräftade driftstatus</p>}
      <p>Dokumenthantering: {status.workerFresh ? "Tjänsten svarar" : "Kontakta support"}</p>
      <p>Signeringsutskick: {status.signingConfigured ? "Se leveranshistoriken" : "Kontakta support"}</p>
      <h3>Företagets leveransjobb</h3>
      {Object.keys(status.deliveries).length === 0 && <p>Inga leveransjobb finns registrerade.</p>}
      {Object.entries(status.deliveries).map(([key,count]) => <p key={key}>{jobLabels[key] ?? key}: {count}</p>)}
      <p className="muted">Följ varje avtals status och leveranshistorik för att se resultatet.</p>
    </>}
    <button className="secondary" disabled={op.busy} onClick={() => void op.run(load)}>Uppdatera driftstatus</button>
  </section>;
}

export function RemindRecipient({orgId,envelopeId,recipientId}: {orgId: string; envelopeId: string; recipientId: string}) {
  const op = useOperation();
  return <span>
    <button className="secondary" disabled={op.busy} onClick={() => void op.run(async () => {
      const result = await accountApi("/v1/envelopes/" + envelopeId + "/remind",orgId,{recipientId});
      if (result?.queued !== true) throw Error("INVALID_RESPONSE");
      op.setMessage("Påminnelsen ligger i utskickskön.");
    })}>Skicka påminnelse</button>
    {op.message && <small role="status">{op.message}</small>}
    {op.error && <small role="alert">{op.error}</small>}
  </span>;
}
