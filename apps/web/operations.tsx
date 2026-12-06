import { envelopeApi } from "./SigningPreparation";
import {bounded} from './deadline';
import {ContactTransfer} from "./ContactTransfer";
import {TeamInvitations} from "./AccountOperations";
import {AgreementSupportGrants} from "./AgreementSupport";
import {activityLabel} from "../../packages/domain/src/activity";
import React, { useEffect, useRef, useState } from "react";
import { supabase, rpc, displayError } from "./client";
import {
  documentProcessingFailed,
  methodLabels,
  type SigningMethod,
} from "../../packages/domain/src/index.ts";
import { sha256Hex } from "../../packages/crypto/src/hash.ts";
type Action = (fn: () => Promise<void>) => Promise<void>;
type Recipient = {
  id: string;
  name: string;
  email: string;
  method: SigningMethod;
  position: number;
};
type Contact = {
  id: string;
  name: string;
  email: string;
  company: string;
  version: number;
  archived: boolean;
};
type Member = { user_id: string; role: string; active: boolean };
type Activity = {
  id: string;
  kind: string;
  created_at: string;
  actor_id: string | null;
  envelope_id?: string | null;
  envelope_title?: string | null;
  metadata: unknown;
};
export function downloadJson(name: string, data: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function confirmFieldRemoval(orgId: string, envelopeId: string, key: "recipientId" | "documentId", id: string, name: string) {
  const snapshot = await envelopeApi(orgId, envelopeId, "prepare");
  const fields: Array<{label: string; page: number; recipientId: string; documentId: string}> = snapshot?.envelope?.fields;
  if (!Array.isArray(fields) || fields.some(field => typeof field?.[key] !== "string"
    || typeof field.label !== "string" || !Number.isInteger(field.page) || field.page < 0)) throw Error("INVALID_RESPONSE");
  const affected = fields.filter(field => field[key] === id);
  if (!affected.length) return true;
  const labels = affected.map(field => `• ${field.label} (sida ${field.page + 1})`).join("\n");
  return confirm(`Om du tar bort ”${name}” tas även ${affected.length} dokumentfält bort:\n\n${labels}\n\nVill du fortsätta?`);
}

export function RecipientTools({
  orgId,
  envelopeId,
  recipient: r,
  recipients,
  enabledMethods,
  reload,
  action,
  busy,
  onDirty,
}: {
  orgId: string;
  envelopeId: string;
  recipient: Recipient;
  recipients: Recipient[];
  enabledMethods: string[];
  reload: () => Promise<void>;
  action: Action;
  busy: boolean;
  onDirty: (id: string, dirty: boolean) => void;
}) {
  const [editing, setEditing] = useState<Recipient | null>(null);
  const [values,setValues] = useState({name:"",email:"",method:""});
  const editButton = useRef<HTMLButtonElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const restoreEditFocus = useRef(false);
  const changed = Boolean(editing && (values.name !== editing.name || values.email !== editing.email || values.method !== editing.method));
  useEffect(() => {
    onDirty(r.id,changed);
    return () => onDirty(r.id,false);
  }, [r.id,changed,onDirty]);
  useEffect(() => { if (editing) nameInput.current?.focus(); }, [editing]);
  useEffect(() => {
    if (!editing && !busy && restoreEditFocus.current) {
      restoreEditFocus.current = false;
      editButton.current?.focus();
    }
  }, [editing,busy]);
  function closeEditor() {
    restoreEditFocus.current = true;
    setEditing(null);
  }
  const base = { p_org: orgId, p_envelope: envelopeId };
  return (
    <div className="operation-tools">
      <button
        className="secondary"
        disabled={busy || Boolean(editing) || recipients.findIndex(item => item.id === r.id) <= 0}
        aria-label={`Flytta upp ${r.name}`}
        onClick={() =>
          action(async () => {
            const ids = recipients.map((x) => x.id);
            const i = ids.indexOf(r.id);
            if (i <= 0) return;
            [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
            await rpc("al_reorder_recipients", { ...base, p_ids: ids });
            await reload();
          })
        }
      >
        ↑
      </button>
      <button
        className="secondary"
        disabled={busy}
        ref={editButton}
        onClick={() => {
          if (editing) {
            if (!changed || confirm("Vill du stänga redigeringen och kasta ändringarna?")) closeEditor();
            return;
          }
          setValues({name:r.name,email:r.email,method:r.method});
          setEditing(r);
        }}
      >
        {editing ? "Stäng redigering" : "Redigera"}
      </button>
      <button
        className="secondary"
        disabled={busy || Boolean(editing)}
        onClick={() =>
          action(async () => {
            if (!await confirmFieldRemoval(orgId, envelopeId, "recipientId", r.id, r.name)) return;
            await rpc("al_remove_recipient", { ...base, p_id: r.id });
            await reload();
          })
        }
      >
        Ta bort
      </button>
      {editing && (
        <form
          className="operation-form"
          id={`recipient-edit-${r.id}`}
          onSubmit={(ev) => {
            ev.preventDefault();
            action(async () => {
              const {method} = values;
              const name = values.name.trim();
              const email = values.email.trim();
              if (name.length < 2) throw Error("RECIPIENT_NAME_REQUIRED");
              if (!enabledMethods.includes(method)) throw Error("SIGNING_METHOD_NOT_READY");
              const saved = await rpc<Recipient>("al_edit_recipient_checked", {
                ...base,
                p_id: r.id,
                p_original_name: editing.name,
                p_original_email: editing.email,
                p_original_method: editing.method,
                p_name: name,
                p_email: email,
                p_method: method,
              });
              if (saved?.id !== r.id) throw Error("INVALID_RESPONSE");
              closeEditor();
              await reload();
            });
          }}
        >
          <label>
            Namn
            <input
              name="name"
              ref={nameInput}
              disabled={busy}
              value={values.name} onChange={event => setValues(current => ({...current,name:event.target.value}))}
              required
              minLength={2}
              maxLength={120}
            />
          </label>
          <label>
            E-post
            <input
              name="email"
              type="email"
              disabled={busy}
              value={values.email} onChange={event => setValues(current => ({...current,email:event.target.value}))}
              required
              maxLength={254}
            />
          </label>
          <label>
            Signeringsmetod
            <select name="method" aria-label="Signeringsmetod" disabled={busy} value={values.method} onChange={event => setValues(current => ({...current,method:event.target.value}))}>
              {Object.entries(methodLabels).map(([k, v]) => (
                <option value={k} key={k} disabled={!enabledMethods.includes(k)}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" disabled={busy || !changed || !enabledMethods.includes(values.method)}>
            Spara mottagare
          </button>
        </form>
      )}
    </div>
  );
}
export function DocumentTools({
  orgId,
  envelopeId,
  document: d,
  locked,
  action,
  reload,
  onRescan,
  busy,
}: {
  orgId: string;
  envelopeId: string;
  document: {
    id: string;
    name: string;
    status: string;
    scan_report?: unknown;
    storage_path: string;
    sha256: string;
  };
  locked: boolean;
  action: Action;
  reload: () => Promise<void>;
  onRescan: (document: {id: string; status: string}) => void;
  busy: boolean;
}) {
  const [preview, setPreview] = useState<string | null>(null);
  const previewVersion = useRef(0);
  const previewButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setPreview(null);
    return () => {previewVersion.current++;};
  }, [orgId,envelopeId,d.id,d.storage_path,d.sha256,d.status]);
  useEffect(() => {if (preview) closeButton.current?.focus();}, [preview]);
  function closePreview() {
    setPreview(null);
    previewButton.current?.focus();
  }
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  return (
    <div className="operation-tools">
      <button
        className="secondary"
        ref={previewButton}
        disabled={busy || d.status !== "ready" || Boolean(preview)}
        onClick={() =>
          action(async () => {
            const version = ++previewVersion.current;
            const { data, error } = await bounded(supabase.storage
              .from("al-documents")
              .download(d.storage_path));
            if (version !== previewVersion.current) return;
            if (error) throw error;
            if (
              (await sha256Hex(new Uint8Array(await bounded(data.arrayBuffer())))) !==
              d.sha256
            )
              throw Error("DOCUMENT_PREVIEW_HASH_MISMATCH");
            if (version !== previewVersion.current) return;
            setPreview(
              URL.createObjectURL(
                new Blob([data], { type: "application/pdf" }),
              ),
            );
          })
        }
      >
        Förhandsvisa PDF
      </button>
      {!locked && documentProcessingFailed(d) && (
        <button type="button" className="secondary" disabled={busy} onClick={() =>
          action(async () => {
            const document = await rpc<{id: string; status: string}>("al_retry_document_scan", {
              p_org: orgId,
              p_envelope: envelopeId,
              p_id: d.id,
            });
            if (document?.id !== d.id || document.status !== "pending_scan") throw Error("INVALID_RESPONSE");
            onRescan(document);
          })
        }>Försök kontrollera PDF igen</button>
      )}
      {!locked && (
        <button
          className="secondary"
          disabled={busy}
          onClick={() =>
            action(async () => {
              if (!await confirmFieldRemoval(orgId, envelopeId, "documentId", d.id, d.name)) return;
              await rpc("al_remove_document", {
                p_org: orgId,
                p_envelope: envelopeId,
                p_id: d.id,
              });
              await reload();
            })
          }
        >
          Ta bort från utkast
        </button>
      )}
      {preview && (
        <div className="pdf-preview" onKeyDown={event => {if (event.key === "Escape") closePreview();}}>
          <button ref={closeButton} className="secondary" onClick={closePreview}>
            Stäng förhandsvisning
          </button>
          <iframe title={`PDF: ${d.name}`} src={preview} />
          <a href={preview} download={d.name}>
            Hämta PDF
          </a>
        </div>
      )}
    </div>
  );
}
export function DuplicateDraft({
  orgId,
  envelopeId,
  title,
  action,
  onSaved,
  busy,
}: {
  orgId: string;
  envelopeId: string;
  title: string;
  action: Action;
  onSaved: (v: any) => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [awaitingOutcome,setAwaitingOutcome] = useState(false);
  const mounted = useRef(true);
  const formInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {mounted.current = false;};
  }, []);
  useEffect(() => {if (open) formInput.current?.focus();}, [open]);
  return (
    <>
      <button
        className="secondary"
        disabled={busy}
        onClick={() => setOpen(!open)}
      >
        Kopiera till nytt utkast
      </button>
      {open && (
        <form
          className="operation-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (awaitingOutcome) return;
            const copyTitle = String(new FormData(e.currentTarget).get("title") ?? "").trim();
            action(async () => {
              if (copyTitle.length < 2) throw Error("DRAFT_COPY_NAME_REQUIRED");
              try {
                const v = await rpc<{id:string;organization_id:string;status:string}>("al_duplicate_draft", {
                p_org: orgId,
                p_envelope: envelopeId,
                p_title: copyTitle,
              });
                if (!mounted.current) return;
                if (!v?.id || v.id === envelopeId || v.organization_id !== orgId || v.status !== "draft") throw Error("INVALID_RESPONSE");
                setOpen(false);
                onSaved(v);
              } catch (reason) {
                if (mounted.current) {
                  const failure = reason as {message?: string;code?: string};
                  if (!failure.code || ["REQUEST_TIMEOUT","NETWORK_ERROR","INVALID_RESPONSE"].includes(failure.message ?? "")) setAwaitingOutcome(true);
                }
                throw reason;
              }
            });
          }}
        >
          <p>
            Mottagare och inställningar kopieras. Lägg till PDF-filer på nytt i
            det nya utkastet.
          </p>
          <label>
            Nytt avtalsnamn
            <input
              ref={formInput}
              name="title"
              disabled={busy || awaitingOutcome}
              defaultValue={(title + " – kopia").slice(0, 160)}
              required
              minLength={2}
              maxLength={160}
            />
          </label>
          {awaitingOutcome && <p role="status">Kopieringen kunde inte bekräftas. Kontrollera avtalslistan innan du skapar en ny kopia.</p>}
          <button className="primary" disabled={busy || awaitingOutcome}>
            Skapa kopia
          </button>
        </form>
      )}
    </>
  );
}
function useWorkspaceContacts(orgId: string, search: string, archived = false) {
  const pageSize = 200;
  const [results, setResults] = useState<{key: string; rows: Contact[]; after?: Contact; more: boolean}>();
  const [failure, setFailure] = useState<{key:string; message:string; append:boolean}>();
  const [loading, setLoading] = useState(false);
  const scope = JSON.stringify([orgId, archived, search.trim()]);
  const request = useRef({ scope, version: 0 });
  const appendRequest = useRef<{scope: string; version: number} | null>(null);
  request.current.scope = scope;
  const current = results?.key === scope ? results : undefined;
  async function load(append = false) {
    if (request.current.scope !== scope || (append && (!current?.more || appendRequest.current?.scope === scope))) return;
    const version = ++request.current.version;
    appendRequest.current = append ? {scope,version} : null;
    const isCurrent = () => request.current.scope === scope && request.current.version === version;
    const previous = append ? current?.rows ?? [] : [];
    const after = append ? current?.after : undefined;
    setLoading(true);
    setFailure(undefined);
    try {
      const rows = await rpc<Contact[]>("al_list_workspace_contacts", {
        p_org: orgId, p_archived: archived, p_query: search.trim(), p_limit: pageSize + 1,
        p_after_name: after?.name ?? null, p_after_id: after?.id ?? null,
      });
      if (isCurrent()) {
        if (!Array.isArray(rows) || rows.some(contact => typeof contact?.id !== "string"
          || typeof contact.name !== "string" || typeof contact.email !== "string")) throw Error("INVALID_RESPONSE");
        const rawPage = rows.slice(0, pageSize);
        const last = rawPage.at(-1);
        const known = new Map(previous.map(contact => [contact.id, contact]));
        if (append && rows.length > pageSize && last && known.has(last.id)) throw Error("INVALID_RESPONSE");
        for (const contact of rawPage) known.set(contact.id, contact);
        setResults({key:scope, rows:[...known.values()], after:last, more:rows.length > pageSize});
      }
    } catch (reason) {
      if (isCurrent()) {
        setFailure({key:scope,message:displayError(reason),append});
        throw reason;
      }
    } finally {
      if (appendRequest.current?.version === version) appendRequest.current = null;
      if (isCurrent()) setLoading(false);
    }
  }
  useEffect(() => {
    const timer = setTimeout(() => void load().catch(() => undefined), search.trim() ? 200 : 0);
    return () => { clearTimeout(timer); request.current.version++; };
  }, [scope]);
  const currentFailure = failure?.key === scope ? failure : undefined;
  return { contacts: current?.rows ?? [], more: current?.more ?? false, error:currentFailure?.message ?? "",
    loading:loading || (!current && !currentFailure), load, retry:() => load(currentFailure?.append) };
}

export function ContactPicker({ orgId, onPick }: { orgId: string; onPick: (c: Contact) => void }) {
  const [query, setQuery] = useState("");
  const { contacts, more, error, loading, load, retry } = useWorkspaceContacts(orgId, query);
  return (
    <div className="two-columns">
      <label>Sök sparad kontakt
        <input type="search" maxLength={160} value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <label>
        Fyll i från sparad kontakt
        <select
          defaultValue=""
          disabled={loading || Boolean(error && !contacts.length) || !contacts.length}
          onChange={event => {
            const contact = contacts.find(item => item.id === event.target.value);
            event.target.value = "";
            if (contact) onPick(contact);
          }}
        >
          <option value="">Välj kontakt</option>
          {contacts.map(contact => (
            <option key={contact.id} value={contact.id}>{contact.name} · {contact.email}</option>
          ))}
        </select>
      </label>
      {error && <p role="alert">Kontakterna kunde inte läsas in. {error}
        <button type="button" className="secondary" onClick={() => void retry().catch(() => undefined)}>Försök igen</button>
      </p>}
      {query.trim() && !loading && !error && !contacts.length && <p role="status">Inga sparade kontakter matchar sökningen.</p>}
      {more && <button type="button" className="secondary" disabled={loading}
        onClick={() => void load(true).catch(() => undefined)}>Visa fler sparade kontakter</button>}
    </div>
  );
}

type WorkspaceOrganization = { id: string; name: string; registration_number: string | null };
export function WorkspaceOperations({
  orgId,
  action,
  busy,
  onOrganizationSaved,
  agreementTitles,
}: {
  orgId: string;
  action: Action;
  busy: boolean;
  agreementTitles: ReadonlyMap<string, string>;
  onOrganizationSaved: (org: WorkspaceOrganization) => void;
}) {
  const [tab, setTab] = useState("contacts"),
    [activitySearch,setActivitySearch]=useState(""),
    [members, setMembers] = useState<Member[]>([]),
    [events, setEvents] = useState<Activity[]>([]),
    [summary, setSummary] = useState<any>(null),
    [activityMore,setActivityMore]=useState(true),
    [activityLoaded, setActivityLoaded] = useState(false),
    [org, setOrg] = useState<WorkspaceOrganization | null>(null),
    [userId, setUserId] = useState(""),
    [edit, setEdit] = useState<Contact | null>(null),
    [showArchived, setShowArchived] = useState(false),
    [search, setSearch] = useState(""),
    [month, setMonth] = useState(() => new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit"}).format(new Date()));
  const {
    contacts: visibleContacts, more: moreContacts, error: contactError, loading: contactsLoading, load: loadContacts, retry:retryContacts,
  } = useWorkspaceContacts(orgId, search, showArchived);
  const [contactSaving, setContactSaving] = useState(false);
  const [contactFeedback, setContactFeedback] = useState<{message: string; error?: boolean}>();
  const contactWrite = useRef(false);
  const latestContactLoad = useRef(loadContacts);
  latestContactLoad.current = loadContacts;
  async function saveContact(payload: Record<string, unknown>, message: string, confirmed?: () => void) {
    if (contactWrite.current) return;
    contactWrite.current = true;
    setContactSaving(true);
    setContactFeedback(undefined);
    try {
      const result = await rpc<Contact>("al_save_contact", {p_org:orgId, ...payload});
      if (typeof result?.id !== "string") throw Error("INVALID_RESPONSE");
      confirmed?.();
      setContactFeedback({message});
      await latestContactLoad.current().catch(() => undefined);
    } catch (reason) {
      setContactFeedback({message:displayError(reason),error:true});
    } finally {
      contactWrite.current = false;
      setContactSaving(false);
    }
  }

  async function loadAccess() {
    const [membership, organization, user] = await bounded(Promise.all([
      supabase.from("al_memberships").select("*").eq("organization_id", orgId),
      supabase.from("al_organizations").select("*").eq("id", orgId).single(),
      supabase.auth.getUser(),
    ]));
    if (membership.error || organization.error || user.error)
      throw membership.error || organization.error || user.error;
    setMembers(membership.data ?? []);
    setOrg(organization.data);
    setUserId(user.data.user?.id ?? "");
  }
  useEffect(() => {
    void action(loadAccess);
    setEvents([]);
    setSummary(null);
    setEdit(null);
  }, [orgId]);
  const role = members.find((m) => m.user_id === userId && m.active)?.role;
  const writable = ["owner", "admin", "sender"].includes(role ?? ""),
    admin = ["owner", "admin"].includes(role ?? "");
  const [memberLabels, setMemberLabels] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!admin || tab !== "team") return;
    let active = true;
    rpc<Record<string, string>>("al_team_member_labels", { p_org: orgId })
      .then(result => { if (active) setMemberLabels(result ?? {}); })
      .catch(() => { if (active) setMemberLabels({}); });
    return () => { active = false; };
  }, [admin, orgId, tab]);
  async function activity(more = false) {
    const pageSize = 50;
    const last = more ? events.at(-1) : null;
    const data = await rpc<Activity[]>("al_activity", {
      p_org: orgId,
      p_limit: pageSize + 1,
      p_before_time: last?.created_at ?? null,
      p_before_id: last?.id ?? null,
    });
    const page = data.slice(0, pageSize);
    setEvents(more ? [...events, ...page] : page);
    setActivityMore(data.length > pageSize);
    setActivityLoaded(true);
  }
  const tabs = [
    ["contacts", "Kontakter"],
    ["team", "Team"],
    ["profile", "Företagsprofil"],
    ["activity", "Aktivitetslogg"],
    ["usage", "Användning"],
  ];
  function openTab(id: string) {
    setTab(id);
    if (id === "activity" && !activityLoaded && !busy) void action(() => activity());
  }
  const visibleEvents = events.filter(event => [
    activityLabel(event.kind), event.kind, event.envelope_id,
    event.envelope_title ?? (event.envelope_id ? agreementTitles.get(event.envelope_id) : undefined),
  ].join(" ").toLocaleLowerCase("sv").includes(activitySearch.trim().toLocaleLowerCase("sv")));
  return (
    <section className="operations">
      <div className="section-heading">
        <h2>Företagets arbetsyta</h2>
        <p className="muted">
          Kontakter, åtkomst och uppföljning på ett ställe.
        </p>
      </div>
      <div
        className="operation-tabs"
        role="tablist"
        aria-label="Företagets arbetsyta"
      >
        {tabs.map(([id, label], index) => (
          <button
            type="button"
            id={`workspace-tab-${id}`}
            role="tab"
            aria-selected={tab === id}
            aria-controls={`workspace-panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            className={tab === id ? "primary" : "secondary"}
            key={id}
            onClick={() => openTab(id)}
            onKeyDown={event => {
              const last = tabs.length - 1;
              const nextIndex = event.key === "ArrowLeft" ? (index + last) % tabs.length
                : event.key === "ArrowRight" ? (index + 1) % tabs.length
                : event.key === "Home" ? 0
                : event.key === "End" ? last
                : undefined;
              if (nextIndex === undefined) return;
              event.preventDefault();
              const nextId = tabs[nextIndex][0];
              openTab(nextId);
              document.getElementById(`workspace-tab-${nextId}`)?.focus();
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="workspace-panel-contacts" aria-labelledby="workspace-tab-contacts" hidden={tab !== "contacts"}>
          {contactError && <p role="alert">Kontaktregistret kunde inte läsas in. {contactError}
            <button type="button" className="secondary" onClick={() => void retryContacts().catch(() => undefined)}>Försök igen</button>
          </p>}
          <div className="two-columns">
            <label>
              Sök kontakt
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                maxLength={160}
                placeholder="Namn, e-post eller företag"
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />{" "}
              Visa arkiverade
            </label>
          </div>
          {contactFeedback && <p role={contactFeedback.error ? "alert" : "status"}>{contactFeedback.message}</p>}
          {contactsLoading && <p role="status">Läser in kontakter…</p>}
          <ContactTransfer key={orgId} orgId={orgId} writable={writable} visible={visibleContacts}
            listLoading={contactsLoading} listError={Boolean(contactError)} moreContacts={moreContacts}
            onImported={loadContacts}/>
          {!contactsLoading && !contactError && visibleContacts.length === 0 && <p>
            {search.trim() ? "Inga kontakter matchar sökningen." : showArchived ? "Inga arkiverade kontakter visas." : "Kontaktregistret är tomt."}
          </p>}
          {visibleContacts
            .map((c) => (
              <div className="list-row" key={c.id}>
                <span className="grow">
                  <strong>{c.name}</strong>
                  <small>
                    {c.email} · {c.company}
                  </small>
                </span>
                {writable && (
                  <>
                    <button
                      className="secondary"
                      disabled={busy || contactSaving}
                      onClick={() => {setContactFeedback(undefined); setEdit(c);}}
                    >
                      Redigera
                    </button>
                    <button
                      className="secondary"
                      disabled={busy || contactSaving}
                      onClick={() => void saveContact({
                        p_id:c.id, p_version:c.version, p_name:c.name,
                        p_email:c.email, p_company:c.company, p_archived:!c.archived,
                      }, c.archived ? "Kontakten är återställd." : "Kontakten är arkiverad.", () => {
                        if (edit?.id === c.id) setEdit(null);
                      })}
                    >
                      {c.archived ? "Återställ" : "Arkivera"}
                    </button>
                  </>
                )}
              </div>
            ))}
          {moreContacts && <button type="button" className="secondary" disabled={contactsLoading}
            onClick={() => void loadContacts(true).catch(() => undefined)}>Visa fler kontakter</button>}
          {writable && (
            <form
              className="operation-form"
              key={edit?.id ?? "new"}
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  f = new FormData(form);
                void saveContact({
                  p_name:f.get("name"), p_email:f.get("email"), p_company:f.get("company"),
                  p_id:edit?.id ?? null, p_version:edit?.version ?? null, p_archived:edit?.archived ?? false,
                }, "Kontakten är sparad.", () => {
                  setEdit(null);
                  form.reset();
                });
              }}
            >
              <h3>{edit ? "Redigera kontakt" : "Ny kontakt"}</h3>
              <div className="two-columns">
                <label>
                  Namn
                  <input
                    name="name" disabled={contactSaving}
                    defaultValue={edit?.name}
                    required
                    minLength={2}
                    maxLength={120}
                  />
                </label>
                <label>
                  E-post
                  <input
                    name="email" disabled={contactSaving}
                    type="email"
                    defaultValue={edit?.email}
                    required
                    maxLength={254}
                  />
                </label>
              </div>
              <label>
                Företag
                <input
                  name="company" disabled={contactSaving}
                  defaultValue={edit?.company}
                  maxLength={160}
                />
              </label>
              <button className="primary" disabled={busy || contactSaving}>
                Spara kontakt
              </button>
              {edit && (
                <button
                  type="button"
                  className="secondary"
                  disabled={contactSaving} onClick={() => setEdit(null)}
                >
                  Avbryt redigering
                </button>
              )}
            </form>
          )}
      </div>
      {tab !== "contacts" && (
      <div role="tabpanel" id={`workspace-panel-${tab}`} aria-labelledby={`workspace-tab-${tab}`}>
      {tab === "team" && (
        <>
          <p>
            Ägare hanterar administratörer. Administratörer kan ändra avsändare
            och läsare.
          </p>
          <TeamInvitations orgId={orgId} admin={admin} owner={role==="owner"}/>
          {members.map((m) => (
            <form
              className="list-row"
              key={m.user_id}
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                action(async () => {
                  await rpc("al_set_member_role", {
                    p_org: orgId,
                    p_user: m.user_id,
                    p_role: f.get("role"),
                    p_active: f.get("active") === "on",
                  });
                  await loadAccess();
                });
              }}
            >
              <span className="grow">
                <strong>{m.user_id === userId ? "Du" : memberLabels[m.user_id] ?? "Medlem utan visningsnamn"}</strong>
                <small>{m.active ? "Aktiv" : "Inaktiverad"}</small>
              </span>
              <label>
                Roll
                <select
                  name="role"
                  defaultValue={m.role}
                  disabled={!admin || busy || (role!=="owner" && ["owner","admin"].includes(m.role))}
                >
                  {[
                    ["owner", "Ägare"],
                    ["admin", "Administratör"],
                    ["sender", "Avsändare"],
                    ["reader", "Läsare"],
                  ].map(([v, l]) => (
                    <option value={v} key={v} disabled={role!=="owner" && ["owner","admin"].includes(v)}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  name="active"
                  defaultChecked={m.active}
                  disabled={!admin || busy || (role!=="owner" && ["owner","admin"].includes(m.role))}
                />{" "}
                Aktiv
              </label>
              {admin && (
                <button className="secondary" disabled={busy || (role!=="owner" && ["owner","admin"].includes(m.role))}>
                  Spara roll
                </button>
              )}
            </form>
          ))}
        </>
      )}
      {tab === "profile" && org && (
        <form
          className="operation-form"
          key={org.id + org.name}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            action(async () => {
              const saved = await rpc<WorkspaceOrganization>("al_update_organization", {
                p_org: orgId,
                p_name: f.get("name"),
                p_registration_number: f.get("registration"),
              });
              setOrg(saved);
              onOrganizationSaved(saved);
            });
          }}
        >
          <label>
            Företagsnamn
            <input
              name="name"
              defaultValue={org.name}
              minLength={2}
              maxLength={120}
              required
              disabled={!admin}
            />
          </label>
          <label>
            Organisationsnummer
            <input
              name="registration"
              defaultValue={org.registration_number ?? ""}
              maxLength={30}
              disabled={!admin}
            />
          </label>
          <button className="primary" disabled={!admin || busy}>
            Spara företagsprofil
          </button>
        </form>
      )}
      {tab === "profile" && org && role === "owner" && <AgreementSupportGrants key={orgId} organizationId={orgId}/> }
      {tab === "activity" && (
        <>
          <label>Sök i visade händelser<input value={activitySearch} onChange={e=>setActivitySearch(e.target.value)} type="search"/></label>
          <p className="muted">{visibleEvents.length} av {events.length} inlästa händelser matchar. Läs in äldre händelser för att utöka urvalet.</p>
          <div className="operation-tools">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => action(() => activity())}
            >
              Uppdatera
            </button>
            <button
              className="secondary"
              disabled={!visibleEvents.length}
              onClick={() =>
                downloadJson("avtalslank-aktivitet.json", {
                  organizationId: orgId,
                  exportedAt: new Date().toISOString(),
                  scope: "Visade händelser, inte hela historiken",
                  events:visibleEvents,
                })
              }
            >
              Exportera visade händelser
            </button>
          </div>
          {visibleEvents.map((e) => (
            <div className="list-row" key={e.id}>
              <div className="grow">
                <strong>{activityLabel(e.kind)}</strong>
                {e.envelope_id && <small>{e.envelope_title ?? agreementTitles.get(e.envelope_id) ?? "Avtal"} · Referens {e.envelope_id}</small>}
              </div>
              <time>
                {new Date(e.created_at).toLocaleString("sv-SE", {
                  timeZone: "Europe/Stockholm",
                })}
              </time>
            </div>
          ))}
          {events.length>0&&visibleEvents.length===0&&<p role="status">Inga visade händelser matchar sökningen.</p>}
          {events.length > 0 && activityMore && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => action(() => activity(true))}
            >
              Visa äldre händelser
            </button>
          )}
          <p className="muted">
            Historiken visar systemhändelser. Den är inte ett signeringsbevis.
          </p>
        </>
      )}
      {tab === "usage" && (
        <>
          <form
            className="operation-form"
            onSubmit={(e) => {
              e.preventDefault();
              action(async () => {
                setSummary(null);
                const data=await rpc("al_usage_by_month",{p_org:orgId,p_month:month});
                setSummary({month,data});
              });
            }}
          >
            <label>
              Månad
              <input
                type="month"
                value={month}
                disabled={busy} onChange={(e) => {setMonth(e.target.value);setSummary(null);}}
                required
              />
            </label>
            <button className="secondary" disabled={busy}>
              Visa användning
            </button>
          </form>
          {summary && (
            <div className="operation-form">
              <h3>Registrerad användning för {summary.month}</h3>
              {[
                ["envelope_completed", "Färdiga avtal"],
                ["document_completed", "Färdiga dokument"],
                ["recipient_signed", "Genomförda underskrifter"],
              ].map(([k, l]) => (
                <div className="list-row" key={k}>
                  <span className="grow">{l}</span>
                  <strong>{summary.data.counts[k] ?? 0}</strong>
                </div>
              ))}
              <p className="muted">
                Antalen är inte en faktura. Abonnemang, dokumentpris och
                eventuell kombination kan läggas till senare.
              </p>
            </div>
          )}
          {summary?.data.billing_as_of && (
            <section className="operation-form" aria-label="Aktuell betalstatus">
              <h3>Aktuell betalstatus</h3>
              <p>Kontrollerad {new Date(summary.data.billing_as_of).toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" })} (svensk tid)</p>
              <p>
                Betalning:{" "}
                {summary.data.billing_enabled ? "Aktiverad" : "Inte aktiverad"}.
                Prismodell:{" "}
                {summary.data.billing_model === "unconfigured"
                  ? "Inte bestämd"
                  : summary.data.billing_model}
                .
              </p>
            </section>
          )}

        </>
      )}
      </div>
      )}
    </section>
  );
}
