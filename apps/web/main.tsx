import { forgetRecoverySession, isRecoverySession } from "./recovery-session";
import { createPdfPreviewCache } from "./PdfFieldPage";
import {PdfTemplateEditor,type PdfTemplate,type CreatePdfDraft} from "./PdfTemplateEditor";
import {bounded} from "./session";
import {SignedAgreementSearch} from "./SignedAgreements";
import {PriceReview, RecipientCompany} from "./SendingReview";
import {MyCommercial} from "./CommercialAdmin";
import AuthConfirmation from "./AuthConfirmation";
import PlatformAdmin,{PlatformAdminLink} from "./PlatformAdmin";
import {RegistrationFields,RegistrationGate,AccountRegistrationSummary} from "./Registration";
import {registrationFromForm,type AccountKind} from "../../packages/accounts/src/index";
import {templateList,validateTemplateFields} from "../../packages/editor/src/index";
import {SecurityKeys,LegalAccount,PlanPreference} from "./AccountControls";
import GettingStarted from "./GettingStarted";
import {agreementCsv} from "../../packages/workspace/src/index";
import {agreementRows, useAgreementPages, type AgreementSummary} from "./agreement-pages";
import {PublicSite} from "./PublicSite";
import {publicPaths,selectedPlan,signupMetadata,plans,legalVersion} from "../../packages/public-site/src/index";
import "./public.css";
import {accountApi,AccountSecurity,OperationalStatus,JoinInvitation,RemindRecipient} from "./AccountOperations";
import {activityLabel} from "../../packages/domain/src/activity";
import React, { useEffect, useState, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { Session } from "@supabase/supabase-js";
import {
  Eye,
  EyeOff,
  ArrowUpRight,
  ArrowRight,
  Plus,
  Search,
  FileText,
  LayoutDashboard,
  Layers,
  Code2,
  Settings,
  LogOut,
  ChevronDown,
  Check,
  Clock,
  ShieldCheck,
  Link2,
  MoreHorizontal,
  X,
  Upload,
  Users,
  ChevronLeft,
  Mail,
  LockKeyhole,
  Menu,
  CheckCircle2,
  AlertCircle,
  Copy,
  Trash2,
  Grip,
  PenLine,
} from "lucide-react";
import { configured, supabase, rpc, friendlyError, displayError, apiUrl } from "./client";
import {
  methodLabels,
  statusLabels,
  signingReadiness,
  documentProcessingFailed,
  safePdfFilename,
  isPdf,
  validateFields,
  type SigningMethod,
  type ProviderCapability,
  type TemplateField,
  type EnvelopeStatus,
} from "../../packages/domain/src/index.ts";
import { sha256Hex } from "../../packages/crypto/src/hash.ts";
import "./styles.css";
import Signer from "./Signer";
import Webhooks from "./Webhooks";
import {
  SigningPreparation,
  DeliveryHistory,
  envelopeApi,
} from "./SigningPreparation";
import {
  WorkspaceOperations,
  RecipientTools,
  DocumentTools,
  DuplicateDraft,
  ContactPicker,
} from "./operations";
type Envelope = {
  id: string;
  organization_id: string;
  title: string;
  message: string;
  sequential: boolean;
  expires_days: number;
  status: EnvelopeStatus;
  generation: number;
  updated_at: string;
};
type Org = { id: string; name: string; registration_number: string | null;kind?:"company"|"personal" };
type Recipient = {
  id: string;
  name: string;
  email: string;
  method: SigningMethod;
  position: number;
  status: string;
  company_name?: string | null;
  registration_number?: string | null;
};
function recipientStatusLabel(status: string) {
  switch (status) {
    case "signed": return "Godkänd";
    case "pending": return "Väntar på svar";
    case "declined": return "Nekad";
    default: return "Status saknas";
  }
}
type Document = {
  id: string;
  name: string;
  status: string;
  scan_report?: unknown;
  storage_path: string;
  sha256: string;
  byte_size: number;
  page_count: number | null;
};
type Template = {
  id: string;
  name: string;
  fields: TemplateField[];
  version: number;
  pdf_path?: string | null;
};
type Event = { id: string; kind: string; created_at: string };
const defaults: ProviderCapability[] = Object.keys(methodLabels).map(
  (method) => ({
    method: method as SigningMethod,
    enabled: false,
    reason: "Anslutning och verifiering återstår.",
  }),
);
const date = (s: string) =>
  new Intl.DateTimeFormat("sv-SE", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Stockholm",
  }).format(new Date(s));
type AgreementPdfRegistration = { p_org: string; p_envelope: string; p_id: string; p_name: string; p_sha256: string; p_byte_size: number };
function uploadRequestKey(orgId: string, envelopeId: string, name: string, hash: string) {
  return `avtalslank.upload:${orgId}:${envelopeId}:${hash}:${name}`;
}
function clearUploadRequest(registration: AgreementPdfRegistration) {
  try {
    sessionStorage.removeItem(uploadRequestKey(registration.p_org, registration.p_envelope, registration.p_name, registration.p_sha256));
  } catch { /* Optional retry state is unavailable. */ }
}

async function uploadAgreementPdf(
  file: File,
  orgId: string,
  envelopeId: string,
  stage: (message: string) => void = () => {},
  onStored?: (registration: AgreementPdfRegistration) => void,
) {
  stage("Läser PDF-filen…");
  const name=safePdfFilename(file.name);
  if(file.size>10485760)throw Error("DOCUMENT_TOO_LARGE");
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(!isPdf(bytes))throw Error("INVALID_PDF");
  const hash=await sha256Hex(bytes);
  const retryKey = uploadRequestKey(orgId, envelopeId, name, hash);
  let existingId: string | null = null;
  try { existingId = sessionStorage.getItem(retryKey); } catch { /* Keep the upload available. */ }
  const retry = existingId !== null && /^[a-f0-9-]{36}$/.test(existingId);
  const id = retry ? existingId! : crypto.randomUUID();
  stage("Kontrollerar PDF-filen…");
  const {inspectUpload}=await import("../../packages/signing/src/index.ts");
  await inspectUpload({documentId:id,envelopeId,name,sha256:hash,byteSize:file.size},bytes);
  try { sessionStorage.setItem(retryKey, id); } catch { /* Retry can continue in the open form. */ }
  const bucket = supabase.storage.from("al-documents");
  const path = `${orgId}/${envelopeId}/${id}.pdf`;
  let alreadyStored = false;
  if (retry) {
    stage("Kontrollerar tidigare uppladdning…");
    const previous = await bounded(bucket.download(path));
    if (previous.data && !previous.error) {
      if (previous.data.size !== file.size || await sha256Hex(new Uint8Array(await previous.data.arrayBuffer())) !== hash) {
        throw Error("UPLOAD_CONFLICT");
      }
      alreadyStored = true;
    }
  }
  if (!alreadyStored) {
    stage("Laddar upp dokumentet…");
    const { error } = await bounded(bucket.upload(path, file, { contentType: "application/pdf", upsert: false }));
    if (error) throw error;
  }
  stage("Sparar dokumentuppgifterna…");
  const registration = {p_org:orgId,p_envelope:envelopeId,p_id:id,p_name:name,p_sha256:hash,p_byte_size:file.size};
  onStored?.(registration);
  const stored = await rpc<Document>("al_register_document",registration);
  clearUploadRequest(registration);
  return stored;
}
function readAgreementRoute() {
  if (location.pathname.replace(/\/$/, "") !== "/app") return null;
  const query = new URLSearchParams(location.search);
  const envelopeId = query.get("avtal");
  const workspaceId = query.get("arbetsyta");
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (!envelopeId || !workspaceId || !uuid.test(envelopeId) || !uuid.test(workspaceId)) return null;
  const view = query.get("fran") === "oversikt" ? "overview" : "agreements";
  return { envelopeId, workspaceId, view };
}

function clearAgreementRoute() {
  const url = new URL(location.href);
  if (!url.searchParams.has("avtal")) return;
  for (const key of ["avtal", "arbetsyta", "fran"]) url.searchParams.delete(key);
  history.replaceState(null, "", url);
}

function App() {
  const linkedAgreement = useRef(readAgreementRoute());
  const invitedWorkspace = useRef(location.pathname === "/app" ? new URLSearchParams(location.search).get("arbetsyta") : null);
  const [session, setSession] = useState<Session | null>(null),
    [loading, setLoading] = useState(true),
    [sessionError,setSessionError]=useState(false),
    [draftDirty,setDraftDirty]=useState(false),
    [orgs, setOrgs] = useState<Org[]>([]),
    [orgId, setOrgId] = useState(""),
    [view, setView] = useState(linkedAgreement.current?.view ?? "overview"),
    [envelopes, setEnvelopes] = useState<Envelope[]>([]),
    [templates, setTemplates] = useState<Template[]>([]),
    [capabilities, setCapabilities] = useState(defaults),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [modal, setModal] = useState<"org" | null>(null),
    [creating, setCreating] = useState(false),
    [newAgreementTitle, setNewAgreementTitle] = useState(""),
    [selected, setSelected] = useState<Envelope | null>(null),
    [statusFilter,setStatusFilter]=useState(""),
    [dateFrom,setDateFrom]=useState(""),[dateTo,setDateTo]=useState(""),[agreementSort,setAgreementSort]=useState<"latest"|"oldest"|"title">("latest"),
    [query, setQuery] = useState(""),
    [mobileMenu, setMobileMenu] = useState(false);
  const [agreementLoad, setAgreementLoad] = useState<{ orgId: string; error: string }>();
  const [templateError, setTemplateError] = useState("");
  const [overviewSummary, setOverviewSummary] = useState<AgreementSummary>();
  const [summaryError, setSummaryError] = useState("");
  const [overviewRefreshing, setOverviewRefreshing] = useState(false);
  const [templateReady, setTemplateReady] = useState(false);
  const [exportError, setExportError] = useState("");
  const [detailRead, setDetailRead] = useState<{id: string; origin: string; error?: string}>();
  const list = useAgreementPages<Envelope>({
    organizationId: orgId, query, status: statusFilter, from: dateFrom, to: dateTo, sort: agreementSort,
  }, view === "agreements" && !selected && !creating);
  const agreementsLoading = view === "agreements" ? list.loading : !!orgId && agreementLoad?.orgId !== orgId;
  const agreementError = view === "agreements" ? list.error : agreementLoad?.orgId === orgId ? agreementLoad.error : "";
  const [workspacePicker, setWorkspacePicker] = useState(false);
  const returnAgreement = useRef<{id: string; title: boolean} | null>(null);
  const openedFromTitle = useRef(false);
  const draftRequest = useRef<{ orgId: string; title: string; id: string } | undefined>(undefined);
  useEffect(() => {
    if (selected || agreementsLoading || !returnAgreement.current) return;
    const {id,title} = returnAgreement.current;
    returnAgreement.current = null;
    const attribute = title ? "data-agreement-title" : "data-return-agreement";
    const trigger = document.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(id)}"]`);
    (trigger ?? document.getElementById("agreement-list-heading"))?.focus();
  }, [selected, agreementsLoading, list.refreshing]);
  const mobileMenuButton = useRef<HTMLButtonElement>(null);
  const signedOpenRequest = useRef(0);
  const invalidDateRange = view === "agreements" && !!dateFrom && !!dateTo && dateFrom > dateTo;
  function cancelDetailRead() {
    signedOpenRequest.current++;
    setDetailRead(undefined);
  }
  function changeAgreementFilter(change: () => void) {
    cancelDetailRead();
    setExportError("");
    change();
  }
  function createAgreement() {
    cancelDetailRead();
    setNotice("");
    setCreating(true);
  }
  function resetAgreementFilters() {
    cancelDetailRead();
    setExportError("");
    setQuery("");
    setStatusFilter("");
    setDateFrom("");
    setDateTo("");
    setAgreementSort("latest");
    list.reset();
  }
  useEffect(() => {
    if (!mobileMenu) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setMobileMenu(false);
      mobileMenuButton.current?.focus();
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [mobileMenu]);
  const org = orgs.find((o) => o.id === orgId);
  const displayedAgreements = view === "overview" ? envelopes : list.rows;
  const totalAgreements = overviewSummary?.total;
  const hasAgreementFilters = Boolean(query.trim() || statusFilter || dateFrom || dateTo);
  const canExportAgreements = view === "agreements" && !agreementsLoading && !list.refreshing
    && !invalidDateRange && !agreementError && displayedAgreements.length > 0;
  function exportAgreements() {
    if (!canExportAgreements) return;
    setExportError("");
    try {
      const url = URL.createObjectURL(new Blob([agreementCsv(displayedAgreements,orgId,statusLabels)], {type:"text/csv;charset=utf-8"}));
      const link = document.createElement("a");
      link.href = url;
      link.download = "avtalslank-avtal-" + orgId + ".csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setExportError("Avtalsexporten kunde inte hämtas. " + displayError(reason)); }
  }

  const scope = useRef("");
  scope.current = `${session?.user.id ?? ""}:${orgId}`;
  function notify(error: unknown) {
    setNotice(displayError(error));
  }
  useEffect(() => {
    if (!configured) {
      setLoading(false);
      return;
    }
    let active=true;let authEvents=0;const timer=setTimeout(()=>{if(active){setSessionError(true);setLoading(false);}},12000);
    supabase.auth.getSession().then(({data,error})=>{if(!active||authEvents>0)return;clearTimeout(timer);if(error){setSessionError(true);}else{setSession(data.session);setSessionError(false);}setLoading(false);}).catch(()=>{if(active&&authEvents===0){clearTimeout(timer);setSessionError(true);setLoading(false);}});
    const { data } = supabase.auth.onAuthStateChange((_e, s) => {if(active){authEvents++;clearTimeout(timer);setSession(s);setLoading(false);setSessionError(false);}});
    return () => {active=false;clearTimeout(timer);data.subscription.unsubscribe();};
  }, []);
  const orgLoadVersion=useRef(0);
  async function loadOrgs() {
    const version=++orgLoadVersion.current;const user=scope.current.split(':')[0];
    const { data, error } = await bounded(supabase
      .from("al_organizations")
      .select("id,name,registration_number,kind")
      .order("created_at"),'WORKSPACE_TIMEOUT');
    if(version!==orgLoadVersion.current||user!==scope.current.split(':')[0])return false;
    if (error) throw error;
    setOrgs(data ?? []);
    const linked = linkedAgreement.current;
    const linkedOrg = linked && data?.find(item => item.id === linked.workspaceId);
    if (linked && !linkedOrg) {
      linkedAgreement.current = null;
      clearAgreementRoute();
      notify(Error("ACCESS_DENIED"));
    }
    const preferred = !linked && data?.find(item => item.id === invitedWorkspace.current);
    if (!linked && invitedWorkspace.current) {
      invitedWorkspace.current = null;
      const url = new URL(location.href);
      url.searchParams.delete("arbetsyta");
      history.replaceState(null, "", url);
    }
    setOrgId(old => linkedOrg?.id ?? (preferred || undefined)?.id ??
      ((data ?? []).some(item => item.id === old) ? old : data?.[0]?.id ?? ""));
    return true;
  }
  useEffect(() => {
    if (!session) {
      setOrgs([]);
      setOrgId("");
      setCreating(false);
      return;
    }
    if (["/login", "/signup"].includes(location.pathname.replace(/\/$/, ""))) {
      history.replaceState(null, "", "/app");
    }
  }, [session?.user.id]);
  const reloadVersion=useRef(0);
  async function reload() {
    const requestedVersion=++reloadVersion.current;
    if (!orgId) return;
    const requestedScope = scope.current;
    const isCurrent = () => scope.current === requestedScope && requestedVersion === reloadVersion.current;
    list.refresh();
    setOverviewRefreshing(true);
    setSummaryError("");
    await Promise.all([
      bounded(supabase.from("al_envelopes").select("*").eq("organization_id",orgId)
        .order("updated_at",{ascending:false}).order("id",{ascending:false}).limit(5))
        .then(recent => {
          if (!isCurrent()) return;
          if (recent.error) throw recent.error;
          const rows = agreementRows<Envelope>(recent.data ?? [], orgId);
          setEnvelopes([...new Map(rows.map(row => [row.id,row])).values()].slice(0,5));
          setAgreementLoad({orgId,error:""});
        }).catch(error => {
          if (isCurrent()) setAgreementLoad({orgId,error:displayError(error)});
        }),
      rpc<AgreementSummary>("al_workspace_agreement_overview", {p_org:orgId})
        .then(summary => {
          if (!isCurrent()) return;
          if (!summary || ![summary.total,summary.draft,summary.pending,summary.finalizing,summary.completed]
            .every(count => Number.isSafeInteger(count) && count >= 0)) throw Error("INVALID_RESPONSE");
          setOverviewSummary(summary);
        }).catch(error => {
          if (isCurrent()) setSummaryError(displayError(error));
        }).finally(() => {
          if (isCurrent()) setOverviewRefreshing(false);
        }),
      bounded(supabase.from("al_templates").select("*").eq("organization_id",orgId).order("updated_at",{ascending:false}))
        .then(result => {
          if (!isCurrent()) return;
          if (result.error) throw result.error;
          setTemplates(result.data ?? []);
          setTemplateReady(true);
          setTemplateError("");
        }).catch(error => {
          if (isCurrent()) {setTemplateReady(false); setTemplateError(displayError(error));}
        }),
      rpc<ProviderCapability[]>("al_capabilities", {}).then(result => {
        if (isCurrent()) setCapabilities(result);
      }).catch(error => {
        if (isCurrent()) notify(error);
      }),
    ]);
  }
  useEffect(() => {
    setSelected(null);
    setCreating(false);
    resetAgreementFilters();
    setNewAgreementTitle("");
    setAgreementLoad(undefined);
    setOverviewSummary(undefined);
    setSummaryError("");
    setOverviewRefreshing(false);
    setTemplateReady(false);
    setTemplateError("");
    setCapabilities(defaults);
    setEnvelopes([]);setTemplates([]);
    if (orgId) reload().catch(notify);
  }, [orgId]);
  function openAgreement(envelope: Envelope, origin = view, title = false) {
    if (envelope.organization_id !== orgId) return;
    cancelDetailRead();
    openedFromTitle.current = title;
    const source = origin === "overview" ? "overview" : "agreements";
    const url = new URL("/app", location.origin);
    url.searchParams.set("avtal", envelope.id);
    url.searchParams.set("arbetsyta", orgId);
    if (source === "overview") url.searchParams.set("fran", "oversikt");
    history.replaceState(null, "", url);
    setView(source);
    setSelected(envelope);
  }

  useEffect(() => {
    const linked = linkedAgreement.current;
    if (!linked || linked.workspaceId !== orgId || !session) return;
    linkedAgreement.current = null;
    void openSignedAgreement(linked.envelopeId, linked.view);
  }, [orgId, session?.user.id]);

  async function action(fn: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    try {
      await fn();
    } catch (e) {
      notify(e);
    } finally {
      setBusy(false);
    }
  }
  async function openSignedAgreement(id: string, origin = view) {
    const request = ++signedOpenRequest.current;
    const requestedScope = scope.current;
    setNotice("");
    setDetailRead({id,origin});
    try {
      const result = await bounded(supabase.from("al_envelopes")
        .select("*").eq("organization_id", orgId).eq("id", id).single());
      if (request !== signedOpenRequest.current || scope.current !== requestedScope) return;
      if (result.error) throw result.error;
      if (result.data?.id !== id) throw Error("INVALID_RESPONSE");
      openAgreement(agreementRows<Envelope>([result.data],orgId)[0], origin);
    } catch (error) {
      if (request === signedOpenRequest.current && scope.current === requestedScope)
        setDetailRead({id,origin,error:displayError(error)});
    }
  }

  function navigateWorkspace(nextView: string) {
    if (draftDirty && !confirm("Du har osparade ändringar. Vill du lämna utkastet?")) return;
    cancelDetailRead();
    linkedAgreement.current = null;
    clearAgreementRoute();
    setDraftDirty(false);
    setView(nextView);
    setCreating(false);
    setSelected(null);
    setMobileMenu(false);
  }

  const nav = [
    ["overview", "Översikt", LayoutDashboard],
    ["agreements", "Avtal", FileText],
    ["templates", "Mallar", Layers],
    ["developers", "API & integration", Code2],
    ["settings", "Inställningar", Settings],
    ["workspace", org?.kind === "personal" ? "Min arbetsyta" : "Företag & team", Users],
  ] as const;
  if(sessionError)return <div className="center-screen"><Brand/><h1>Inloggningen kunde inte läsas in</h1><p>Kontrollera anslutningen och läs in sidan igen.</p><button className="primary" onClick={()=>location.reload()}>Försök igen</button><a href="/hjalp">Kontakta support</a></div>;
  if (loading)
    return (
      <div className="center-screen">
        <Brand />
        <p>Öppnar din arbetsyta…</p>
      </div>
    );
  const publicPath=location.pathname.replace(/\/$/,"")||"/";
  if(publicPaths.includes(publicPath as typeof publicPaths[number]) && (publicPath!=="/"||!session)) return <PublicSite path={publicPath} requestedVersion={new URLSearchParams(location.search).get("version")}/>;
  if (publicPath === "/auth/confirm")return <AuthConfirmation/>;
  if (publicPath === "/reset-password")
    return <PasswordReset session={session} notice={notice} />;
  if (location.pathname.startsWith("/join")) return <JoinInvitation session={session}><Auth/></JoinInvitation>;
  if (!session) return <Auth />;
  if(publicPath==="/admin")return <PlatformAdmin/>;
  return (
    <RegistrationGate key={session.user.id} session={session} organizations={orgs}
      loadOrganizations={loadOrgs}
      onComplete={async id=>{if(await loadOrgs())setOrgId(id);}}><div className="shell">
      <aside id="workspace-sidebar" className={`sidebar ${mobileMenu ? "open" : ""}`}>
        <Brand /><PlatformAdminLink/>
        <button className="organization" aria-label="Välj arbetsyta" aria-expanded={workspacePicker}
          aria-controls="workspace-picker" onClick={() => setWorkspacePicker(open => !open)}>
          <span className="org-avatar">{org?.name?.slice(0, 1) ?? "+"}</span>
          <span>
            <strong>{org?.name ?? "Ditt företag"}</strong>
            <small>Arbetsyta</small>
          </span>
          <ChevronDown size={16} />
        </button>
        {workspacePicker && (
          <div id="workspace-picker" className="workspace-picker">
            {orgs.length > 0 && (
              <select aria-label="Aktivt företag" value={orgId} onChange={event => {
                if (draftDirty && !confirm("Du har osparade ändringar. Vill du byta företag?")) return;
                setDraftDirty(false);
                clearAgreementRoute();
                setOrgId(event.target.value);
                setWorkspacePicker(false);
              }}>
                {orgs.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            )}
            <button type="button" className="secondary" onClick={() => {
              setWorkspacePicker(false);
              setModal("org");
            }}>Skapa företag</button>
          </div>
        )}
        <nav>
          {nav.map(([id, label, Icon]) => (
            <button
              key={id}
              aria-label={label}
              className={view === id ? "active" : ""}
              onClick={() => navigateWorkspace(id)}
            >
              <Icon size={19} />
              {label}
              {id === "agreements" && !summaryError && (totalAgreements ?? 0) > 0 && (
                <span className="nav-count">{totalAgreements}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-box">
            <ShieldCheck size={20} />
            <strong>Support</strong>
            <p>Frågor om Avtalslänk?</p>
            <a href="mailto:info@trafexa.com">
              Kontakta oss <ArrowUpRight size={14} />
            </a>
          </div>
          <button className="profile" onClick={() => navigateWorkspace("settings")}>
            <span className="user-avatar">
              {session.user.email?.slice(0, 1).toUpperCase()}
            </span>
            <span>
              <strong>Mitt konto</strong>
              <small>{session.user.email}</small>
            </span>
          </button>
          <button type="button" className="secondary" onClick={() => {
            if (draftDirty && !confirm("Du har osparade ändringar. Vill du logga ut?")) return;
            void action(async () => {
              const { error } = await supabase.auth.signOut({ scope: "local" });
              if (error) throw error;
            });
          }}>
            <LogOut size={16} aria-hidden="true" /> Logga ut
          </button>
        </div>
      </aside>
      <main>
        <header className="topbar">
          <button
            className="icon mobile-only"
            ref={mobileMenuButton}
            aria-label={mobileMenu ? "Stäng meny" : "Öppna meny"}
            aria-expanded={mobileMenu}
            aria-controls="workspace-sidebar"
            onClick={() => setMobileMenu(!mobileMenu)}
          >
            <Menu />
          </button>
          <span>
            Din arbetsyta <span className="crumb">/</span>{" "}
            <strong>{nav.find((n) => n[0] === view)?.[1]}</strong>
          </span>
          <span className="top-status">
            <i />
            Avtalslänk
          </span>
        </header>
        <div className="content">
          {notice && (
            <div className="alert" role="alert">
              <AlertCircle size={18} />
              {notice}
              <button
                className="icon"
                aria-label="Stäng meddelande"
                onClick={() => setNotice("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {!org ? (
            <div className="welcome-card">
              <div className="eyebrow">VÄLKOMMEN TILL AVTALSLÄNK</div>
              <h1>Skapa företagskonto</h1>
              <p>
                Skapa ditt företag för att börja med dokument, mottagare och
                mallar.
              </p>
              <button className="primary" onClick={() => setModal("org")}>
                <Plus size={17} />
                Skapa företagskonto
              </button>
            </div>
          ) : creating ? (
            <>
              <button type="button" className="back-button" disabled={busy} onClick={() => setCreating(false)}>
                <ChevronLeft size={16} /> Tillbaka
              </button>
              <div className="page-heading">
                <div>
                  <h1>Skapa avtal</h1>
                  <p>Ge avtalet ett namn och fortsätt till PDF och mottagare.</p>
                </div>
              </div>
              <form className="panel detail-panel agreement-create" onSubmit={event => {
                event.preventDefault();
                const form = new FormData(event.currentTarget);
                const requestedScope = scope.current;
                void action(async () => {
                  const title = String(form.get("title") ?? "").trim();
                  if (draftRequest.current?.orgId !== orgId || draftRequest.current.title !== title) {
                    draftRequest.current = { orgId, title, id: crypto.randomUUID() };
                  }
                  const request = draftRequest.current;
                  const envelope = await rpc<Envelope>("al_create_draft_once", {
                    p_org: orgId,
                    p_title: title,
                    p_request_id: request.id,
                  });
                  if (draftRequest.current === request) draftRequest.current = undefined;
                  if (scope.current !== requestedScope) return;
                  setEnvelopes(current => [envelope, ...current.filter(item => item.id !== envelope.id)]);
                  setView("agreements");
                  setNewAgreementTitle("");
                  openAgreement(envelope, "agreements");
                  setCreating(false);
                });
              }}>
                <label>
                  Avtalets namn
                  <input name="title" value={newAgreementTitle} onChange={event => setNewAgreementTitle(event.target.value)} placeholder="Till exempel samarbetsavtal" required minLength={2} maxLength={160} autoFocus />
                </label>
                <button className="primary" type="submit" disabled={busy}>
                  {busy ? "Skapar…" : "Skapa avtal"} <ArrowRight size={17} />
                </button>
                {templates.some(template=>template.pdf_path)&&<button className="secondary" type="button" disabled={busy} onClick={()=>{setCreating(false);setView("templates");}}>Använd PDF-mall</button>}
              </form>
            </>
          ) : selected ? (
            <EnvelopeDetail
              key={selected.id}
              envelope={selected}
              orgId={orgId}
              capabilities={capabilities}
              busy={busy}
              action={action}
              onDirty={setDraftDirty}
              backLabel={view === "overview" ? "Tillbaka till översikt" : "Tillbaka till avtal"}
              back={() => {
                if(draftDirty&&!confirm('Du har osparade ändringar. Vill du lämna utkastet?'))return;
                returnAgreement.current = {id:selected.id,title:openedFromTitle.current};
                clearAgreementRoute();
                setDraftDirty(false);setSelected(null);
                reload().catch(notify);
              }}
              onSaved={(v) => {
                setSelected(current => {
                  if (current?.id !== selected.id || v.organization_id !== orgId) return current;
                  if (current.status === "completed" && v.status !== "completed") return current;
                  return v;
                });
                reload().catch(notify);
              }}
            />
          ) : (
            <>
              <div className="page-heading">
                <div>
                  <div className="eyebrow">
                    {view === "overview" ? "AVTALSLÄNK" : "DIN ARBETSYTA"}
                  </div>
                  <h1>
                    {view === "overview"
                      ? "Översikt"
                      : view === "agreements"
                        ? "Alla avtal"
                        : view === "templates"
                          ? "Mallar"
                          : view === "developers"
                            ? "API och integration"
                            : view === "workspace"
                              ? "Företag & team"
                              : "Inställningar"}
                  </h1>
                  <p>
                    {view === "overview"
                      ? "Status och senast uppdaterade avtal."
                      : view === "agreements"
                        ? "Håll koll på dokument, mottagare och nästa steg."
                        : view === "templates"
                          ? "Spara återanvändbara fält och mottagarroller."
                          : view === "developers"
                            ? "Anslut ditt system med ett tydligt API."
                            : "Hantera ditt företag och se tillgängliga signeringsmetoder."}
                  </p>
                </div>
                {["overview", "agreements"].includes(view) && (
                  <button
                    className="primary"
                    onClick={createAgreement}
                  >
                    <Plus size={18} />
                    Nytt avtal
                  </button>
                )}
              </div>
              {view === "overview" && overviewSummary && !summaryError && templateReady && !agreementError &&
                <GettingStarted key={orgId} orgId={orgId} envelopes={overviewSummary.total} templates={templates.length}
                  personal={org?.kind === "personal"} open={navigateWorkspace} createDraft={createAgreement}/>}
              {view === "overview" && overviewRefreshing && !overviewSummary && <p aria-live="polite">Läser in avtalssammanfattningen…</p>}
              {view === "overview" && summaryError && <div role="alert" className="alert">
                Avtalssammanfattningen kunde inte läsas in. {summaryError}{" "}
                <button className="secondary" disabled={overviewRefreshing} onClick={() => void reload()}>Uppdatera avtalssammanfattningen</button>
              </div>}
              {view === "overview" && overviewSummary && !summaryError && (
                <>
                  <div className="stats">
                    {[
                      {
                        label: "Totalt antal avtal",
                        value: totalAgreements,
                        icon: FileText,
                        desc: "I företagskontot",
                      },
                      {
                        label: "Utkast",
                        value: overviewSummary?.draft ?? 0,
                        icon: PenLine,
                        desc: "Under arbete",
                      },
                      {
                        label: "Väntar på signering",
                        value: overviewSummary?.pending ?? 0,
                        icon: Clock,
                        desc: "Hos dina mottagare",
                      },
                      {
                        label: "Slutdokument framställs",
                        value: overviewSummary?.finalizing ?? 0,
                        icon: FileText,
                        desc: "Godkända av mottagarna",
                      },
                      {
                        label: "Färdiga avtal",
                        value: overviewSummary?.completed ?? 0,
                        icon: CheckCircle2,
                        desc: "Samtliga mottagare klara",
                      },
                    ].map((s) => (
                      <div className="stat" key={s.label}>
                        <div>
                          <span>{s.label}</span>
                          <s.icon size={19} />
                        </div>
                        <strong>{s.value}</strong>
                        <small>{s.desc}</small>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {["overview", "agreements"].includes(view) && (
                <section className="panel agreements-panel">
                  <div className="panel-header">
                    <div>
                      <h2 id="agreement-list-heading" tabIndex={-1}>
                        {view === "overview"
                          ? "Senaste avtal"
                          : "Avtalsöversikt"}
                      </h2>
                      {!agreementsLoading && !agreementError && totalAgreements !== undefined && !summaryError && <p>{totalAgreements} avtal i arbetsytan</p>}
                    </div>
                    {view === "overview" ? (
                      <button
                        className="text-button"
                        onClick={() => { resetAgreementFilters(); navigateWorkspace("agreements"); }}
                      >
                        Visa alla <ArrowRight size={16} />
                      </button>
                    ) : (
                      <>
                        <label>
                          Status
                          <select aria-label="Filtrera avtal efter status" value={statusFilter} onChange={e=>changeAgreementFilter(() => setStatusFilter(e.target.value))}>
                            <option value="">Alla statusar</option>
                            {Object.entries(statusLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}
                          </select>
                        </label>
                        <label className="search">
                        <Search size={17} />
                        <input
                          aria-label="Sök på avtalstitel"
                          placeholder="Sök på avtalstitel…"
                          maxLength={160}
                          value={query}
                          onChange={e => changeAgreementFilter(() => setQuery(e.target.value))}
                        />
                      </label></>
                    )}
                  </div>
                  {view==='agreements'&&<SignedAgreementSearch key={orgId} orgId={orgId} onOpen={openSignedAgreement} onSearchStart={cancelDetailRead}/>}
                  {view === "agreements" && <div className="agreement-controls">
                    <label>Sortera avtal<select value={agreementSort} onChange={event => {
                      const sort = event.target.value as typeof agreementSort;
                      changeAgreementFilter(() => setAgreementSort(sort));
                    }}>
                      <option value="latest">Senast uppdaterade</option>
                      <option value="oldest">Äldst uppdaterade</option>
                      <option value="title">Avtalsnamn A–Ö</option>
                    </select></label>
                    <label>Uppdaterad från<input type="date" value={dateFrom} aria-invalid={invalidDateRange}
                      aria-describedby={invalidDateRange ? "agreement-date-error" : undefined}
                      onChange={event => changeAgreementFilter(() => setDateFrom(event.target.value))}/></label>
                    <label>Uppdaterad till<input type="date" value={dateTo} aria-invalid={invalidDateRange}
                      aria-describedby={invalidDateRange ? "agreement-date-error" : undefined}
                      onChange={event => changeAgreementFilter(() => setDateTo(event.target.value))}/></label>
                    <button className="secondary" onClick={resetAgreementFilters}>Rensa filter</button>
                    <button className="secondary" disabled={!canExportAgreements} onClick={exportAgreements}>Exportera visade avtal (CSV)</button>
                    {!agreementsLoading && !agreementError && !invalidDateRange && <p>{displayedAgreements.length} avtal på sidan. Upp till 100 rader kan visas och exporteras. Datum avser svensk tid.</p>}
                    {invalidDateRange && <p id="agreement-date-error" role="alert">Fråndatum behöver vara före eller samma dag som tilldatum.</p>}
                    {exportError && <p role="alert">{exportError}</p>}
                  </div>}
                  {detailRead && (detailRead.error ? <div role="alert" className="alert">
                    Avtalet kunde inte öppnas. {detailRead.error}{" "}
                    <button className="secondary" onClick={() => void openSignedAgreement(detailRead.id,detailRead.origin)}>Försök öppna avtalet igen</button>
                  </div> : <p aria-live="polite">Öppnar avtalet…</p>)}
                  {view === "agreements" && list.refreshing && <p aria-live="polite">Uppdaterar avtalslistan…</p>}
                  {agreementsLoading ? <p role="status">Läser in avtal…</p> : agreementError ? (
                    <div className="alert" role="alert">
                      Avtalslistan kunde inte läsas in. {agreementError}
                      <button className="secondary" onClick={() => {if (view === "agreements") list.refresh(); else {setAgreementLoad(undefined);void reload();}}}>Försök igen</button>
                      {view === "agreements" && list.pageNumber > 1 && <button className="secondary" onClick={() => {
                        cancelDetailRead();
                        list.goBack();
                      }}>Föregående sida</button>}
                    </div>
                  ) : invalidDateRange ? null : displayedAgreements.length === 0 && (view === "overview" || (!hasAgreementFilters && totalAgreements === 0)) ? (
                    <Empty
                      icon={<FileText size={27} />}
                      title="Inga avtal ännu"
                      description="Lägg till en PDF och välj vem som ska signera."
                      action={
                        <button
                          className="secondary"
                          onClick={createAgreement}
                        >
                          <Plus size={16} />
                          Skapa ditt första avtal
                        </button>
                      }
                    />
                  ) : (
                    <div className="table-wrap">
                      {displayedAgreements.length===0&&<p className="filtered-empty" role="status">Inga avtal matchar filtren. Ändra urvalet eller rensa filtren.</p>}
                      <table>
                        <thead>
                          <tr>
                            <th>AVTAL</th>
                            <th>STATUS</th>
                            <th>SENAST UPPDATERAT</th>
                            <th />
                          </tr>
                        </thead>
                        <tbody>
                          {displayedAgreements
                            .map((e) => (
                              <tr key={e.id}>
                                <td>
                                  <button
                                    className="file-title"
                                    data-agreement-title={e.id}
                                    onClick={() => openAgreement(e, view, true)}
                                  >
                                    <span className="file-icon">
                                      <FileText size={19} />
                                    </span>
                                    <span>
                                      <strong>{e.title}</strong>
                                      <small>Version {e.generation}</small>
                                      <small className="agreement-mobile-date">Uppdaterat {date(e.updated_at)}</small>
                                    </span>
                                  </button>
                                </td>
                                <td>
                                  <Status status={e.status} />
                                </td>
                                <td>{date(e.updated_at)}</td>
                                <td>
                                  <button
                                    className="icon"
                                    data-return-agreement={e.id}
                                    aria-label={`Öppna ${e.title}`}
                                    onClick={() => openAgreement(e)}
                                  >
                                    <ArrowUpRight size={18} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                      {view==="agreements"&&(list.pageNumber>1||list.hasNext)&&<div className="actions">
                        <button className="secondary" disabled={list.pageNumber===1} onClick={() => {cancelDetailRead();list.goBack();}}>Föregående sida</button>
                        <span aria-live="polite">Sida {list.pageNumber}</span>
                        <button className="secondary" disabled={!list.hasNext} onClick={() => {cancelDetailRead();list.goNext();}}>Nästa sida</button>
                      </div>}
                    </div>
                  )}
                </section>
              )}
              {view === "overview" && (
                <div className="footer-note">
                  <LockKeyhole size={14} />
                  Företagets dokument
                  <span>Avtalslänk · Trafexa Nordic AB</span>
                </div>
              )}
              {view === "templates" && templateError && <div className="alert" role="alert">
                Mallarna kunde inte läsas in. {templateError}
                <button className="secondary" onClick={() => void reload()}>Försök igen</button>
              </div>}
              {view === "templates" && (
                <Templates key={orgId}
                  onDirty={setDraftDirty}
                  templates={templates}
                  orgId={orgId}
                  reload={reload}
                  onPdfSaved={saved => setTemplates(current => [saved, ...current.filter(item => item.id !== saved.id)])}
                  createFromPdf={async (title, pdf, requestId, onDraftCreated, isActive) => {
                    const requestedScope = scope.current;
                    const envelope = await rpc<Envelope>("al_create_draft_once", { p_org: orgId, p_title: title, p_request_id: requestId });
                    if (scope.current !== requestedScope) return;
                    setEnvelopes(current => [envelope, ...current.filter(item => item.id !== envelope.id)]);
                    let registration: AgreementPdfRegistration | undefined;
                    async function finishUpload() {
                      if (scope.current !== requestedScope || !isActive()) return;
                      if (registration) {
                        await rpc<Document>("al_register_document", registration);
                        clearUploadRequest(registration);
                      } else await uploadAgreementPdf(pdf, orgId, envelope.id, () => {}, pending => { registration = pending; });
                      if (scope.current !== requestedScope || !isActive()) return;
                      setView("agreements");
                      openAgreement(envelope, "agreements");
                    }
                    if (!isActive()) return;
                    onDraftCreated(finishUpload);
                    await finishUpload();
                  }}
                />
              )}
              {view === "developers" && (
                <>
                  <Developer orgId={orgId} action={action} busy={busy} />
                  <Webhooks key={orgId} orgId={orgId} />
                </>
              )}
              {view === "workspace" && org.kind !== "personal" && (
                <WorkspaceOperations
                  key={orgId}
                  orgId={orgId}
                  action={action}
                  busy={busy}
                  agreementTitles={new Map(envelopes.filter(item => item.organization_id === orgId).map(item => [item.id, item.title]))}
                  onOrganizationSaved={saved => setOrgs(current => current.map(item => item.id === saved.id ? { ...item, ...saved } : item))}
                />
              )}
              {view === "workspace" && org.kind === "personal" && <section className="panel detail-panel"><h2>Din privata arbetsyta</h2><p>Här samlas dina egna avtal. Undertecknare bjuds in till respektive avtal, inte som medlemmar i arbetsytan.</p><AccountRegistrationSummary/>{orgId&&<MyCommercial orgId={orgId}/>}</section>}
              {view === "settings" && (
                <SettingsView
                  org={org}
                  capabilities={capabilities}
                  action={action}
                />
              )}
            </>
          )}
        </div>
      </main>
      {modal === "org" && (
        <Modal title="Skapa ett företagskonto" close={() => setModal(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              action(async () => {
                const id = await rpc<string>("al_create_organization", {
                  p_name: f.get("name"),
                  p_registration_number: f.get("registration") || null,
                });
                await loadOrgs();
                setOrgId(id);
                setModal(null);
              });
            }}
          >
            <label>
              Företagsnamn
              <input name="name" required minLength={2} maxLength={120} />
            </label>
            <label>
              Organisationsnummer
              <input name="registration" maxLength={30} />
            </label>
            <button className="primary full" disabled={busy}>
              Skapa företag
            </button>
          </form>
        </Modal>
      )}
    </div></RegistrationGate>
  );
}
function Brand() {
  return (
    <a className="brand" href="/" aria-label="Avtalslänk startsida">
      <span>
        <Link2 size={24} strokeWidth={2.7} />
      </span>
      avtalslänk<span className="brand-dot">.</span>
    </a>
  );
}
function Empty({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">{icon}</span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
function Status({ status }: { status: EnvelopeStatus }) {
  return (
    <span className={`badge ${status}`}>
      <i />
      {statusLabels[status]}
    </span>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const controls = () =>
      Array.from(
        ref.current?.querySelectorAll<HTMLElement>(
          "button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href]",
        ) ?? [],
      );
    (ref.current?.querySelector<HTMLElement>("[data-dialog-focus]") ?? controls()[1])?.focus();
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
      if (e.key === "Tab") {
        const c = controls(),
          first = c[0],
          last = c[c.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    window.addEventListener("keydown", h);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", h);
      previous?.focus();
    };
  }, []);
  return (
    <div className="modal-backdrop">
      <section
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="modal"
      >
        <div className="modal-heading">
          <h2>{title}</h2>
          <button className="icon" aria-label="Stäng dialog" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
function PasswordReset({
  session,
  notice,
}: {
  session: Session | null;
  notice: string;
}) {
  const [busy, setBusy] = useState(false),
    [done, setDone] = useState(false),
    [attempted, setAttempted] = useState(false),
    [formError, setFormError] = useState("");
  const inFlight = useRef(false);
  const alert = done ? "" : attempted ? formError : notice;
  return (
    <div className="center-screen">
      <Brand />
      <section className="modal">
        <h1>Nytt lösenord</h1>
        {alert && (
          <div className="alert" role="alert">
            {alert}
          </div>
        )}
        {done ? (
          <>
            <p>Lösenordet är uppdaterat.</p>
            <a className="primary" href="/">
              Till arbetsytan
            </a>
          </>
        ) : !isRecoverySession(session) ? (
          <p>
            Öppna en giltig återställningslänk från din e-post för att
            fortsätta.
          </p>
        ) : (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (inFlight.current || !isRecoverySession(session)) return;
              setAttempted(true);
              const f = new FormData(e.currentTarget);
              if (f.get("password") !== f.get("confirm")) {
                setFormError(displayError(new Error("PASSWORD_MISMATCH")));
                return;
              }
              inFlight.current = true;
              setFormError("");
              setBusy(true);
              try {
                const { error } = await supabase.auth.updateUser({
                  password: String(f.get("password")),
                });
                if (error) throw error;
                forgetRecoverySession();
                setDone(true);
              } catch (error) {
                setFormError(displayError(error));
              } finally {
                inFlight.current = false;
                setBusy(false);
              }
            }}
          >
            <label>
              Nytt lösenord
              <input
                type="password"
                name="password"
                minLength={12}
                required
                autoComplete="new-password"
              />
            </label>
            <label>
              Bekräfta lösenord
              <input
                type="password"
                name="confirm"
                minLength={12}
                required
                autoComplete="new-password"
              />
            </label>
            <button disabled={busy} className="primary full">
              Spara nytt lösenord
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
function Auth() {
  const [notice, setNotice] = useState("");
  const [mode, setMode] = useState<"login" | "register" | "reset">(location.pathname.replace(/\/$/,"")==="/signup"?"register":new URLSearchParams(location.search).get("mode")==="reset"?"reset":"login"),
    [showPassword, setShowPassword] = useState(false),
    [busy, setBusy] = useState(false),
    [success, setSuccess] = useState(""),
    [confirmationEmail,setConfirmationEmail]=useState(""),
    [accountKind,setAccountKind]=useState<AccountKind>('company'),
    [plan,setPlan]=useState(selectedPlan(new URLSearchParams(location.search).get("plan"))??"");
  useEffect(()=>{if(!["/login","/signup"].includes(location.pathname.replace(/\/$/,"")))return;const url=new URL(location.href);url.pathname=mode==="register"?"/signup":"/login";if(mode==="reset")url.searchParams.set("mode","reset");else url.searchParams.delete("mode");history.replaceState(null,"",url);},[mode]);
  async function resendConfirmation() {
    const input = emailInput.current;
    if (!input || !input.reportValidity() || busy || !configured) return;
    setBusy(true);
    setNotice("");
    setSuccess("");
    try {
      const result = await bounded(supabase.auth.resend({
        type: "signup",
        email: input.value,
        options: { emailRedirectTo: location.origin + (location.pathname.startsWith("/join") ? "/join/" : "") },
      }));
      if (result.error) throw result.error;
      setSuccess("Om adressen väntar på bekräftelse får du en ny länk via e-post.");
    } catch (error) {
      setNotice(displayError(error));
    } finally {
      setBusy(false);
    }
  }
  function changeMode(next: typeof mode) {
    setNotice("");
    setShowPassword(false);
    setSuccess("");
    setMode(next);
  }
  const confirmationHeading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(confirmationEmail){window.scrollTo({top:0,behavior:'instant'});confirmationHeading.current?.focus();}},[confirmationEmail]);
  const emailInput = useRef<HTMLInputElement>(null);
  const editingEmail = useRef(false);
  useEffect(() => {
    if (!confirmationEmail && editingEmail.current) {
      editingEmail.current = false;
      emailInput.current?.focus();
    }
  }, [confirmationEmail]);
  return (<>
    {confirmationEmail && <main className="auth-layout"><section className="auth-main"><Brand/><div className="auth-form"><h1 ref={confirmationHeading} tabIndex={-1}>Bekräftelsemejl skickat</h1><p role="status">Vi har skickat ett bekräftelsemejl till <strong>{confirmationEmail}</strong>. Öppna mejlet och klicka på länken för att bekräfta ditt konto.</p><p>Kontrollera även skräpposten om mejlet inte finns i inkorgen. Det kan ta några minuter innan det kommer fram.</p><a className="primary full" href="/login">Till inloggningen</a><button className="text-button" onClick={()=>{editingEmail.current = true;setConfirmationEmail('');setSuccess('');}}>Ändra e-postadress</button><p>Behöver du hjälp? <a href="/hjalp">Kontakta oss</a>.</p></div></section></main>}
    <main className="auth-layout" style={confirmationEmail ? { display: "none" } : undefined}>
      <div className="auth-main">
        <Brand />
        <div className="auth-form">
          <h1>
            {mode === "login"
              ? "Logga in"
              : mode === "register"
                ? "Skapa konto"
                : "Återställ lösenord"}
          </h1>
          <p>
            {mode === "login"
              ? "Ange din e-postadress och ditt lösenord."
              : mode === "register"
                ? "Välj företag eller privatperson och fyll i dina kontouppgifter."
                : "Vi skickar en länk till din e-postadress."}
          </p>
          {!configured && (
            <div className="alert">
              Inloggning behöver konfigureras för den här miljön.
            </div>
          )}
          {notice && (
            <div className="alert" role="alert">
              {notice}
            </div>
          )}
          {success && (
            <div className="success" role="status">
              {success}
            </div>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setSuccess("");
              setNotice("");
              const form = e.currentTarget;
              const f = new FormData(form);
              try {
                const email = String(f.get("email"));
                const password = String(f.get("password"));
                const result =
                  mode === "login"
                    ? await supabase.auth.signInWithPassword({
                        email,
                        password,
                      })
                    : mode === "register"
                      ? await supabase.auth.signUp({
                          email,
                          password,
                          options: { emailRedirectTo: location.origin+(location.pathname.startsWith("/join")?"/join/":""),data:{...signupMetadata(accountKind==="company"?plan:null,f.get("terms")==="on"),registration:registrationFromForm(f,accountKind)} },
                        })
                      : await supabase.auth.resetPasswordForEmail(email, {
                          redirectTo: location.origin + "/reset-password",
                        });
                if (result.error) throw result.error;
                if (mode === "register" && !("session" in result.data && result.data.session)) {
                  const input = form.elements.namedItem("password");
                  if (input instanceof HTMLInputElement) input.value = "";
                  setShowPassword(false);
                  setConfirmationEmail(email);
                }
                if (mode !== "login")
                  setSuccess(
                    mode === "register"
                      ? "Kontrollera din inkorg för att verifiera kontot."
                      : "Om adressen har ett konto får du instruktioner via e-post.",
                  );
              } catch (e) {
                setNotice(displayError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            {mode === "register" && <RegistrationFields kind={accountKind} setKind={setAccountKind}/>}
            <label>
              E-postadress
              <div className="input-icon">
                <Mail size={17} />
                <input
                  ref={emailInput}
                  name="email"
                  type="email"
                  placeholder="din@epost.se"
                  required
                  autoComplete="email"
                />
              </div>
            </label>
            {mode !== "reset" && (
              <div className="auth-password">
                <label>
                  Lösenord
                  <div className="input-icon">
                    <LockKeyhole size={17} aria-hidden="true" />
                    <input
                      name="password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={mode === "register" ? 12 : 1}
                      autoComplete={mode === "register" ? "new-password" : "current-password"}
                      placeholder={mode === "register" ? "Minst 12 tecken" : "Ditt lösenord"}
                    />
                  </div>
                </label>
                <button
                  className="auth-password-toggle"
                  type="button"
                  aria-label={showPassword ? "Dölj lösenord" : "Visa lösenord"}
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
            )}
            {mode === "login" && (
              <button className="auth-reset" type="button" disabled={busy} onClick={() => changeMode("reset")}>
                Glömt lösenordet?
              </button>
            )}
            {mode==="register"&&<>
              {accountKind === "company" && <><label>Önskat upplägg<select value={plan} onChange={e=>setPlan(e.target.value)} aria-label="Önskat upplägg"><option value="">Jag väljer senare</option>{plans.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
              <p className="auth-plan">Planvalet är ett önskemål. Inget betalt abonnemang, ingen bindningstid och ingen debitering startar vid registrering.</p></>}
              <div className="auth-legal"><label><input key={accountKind + legalVersion} name="terms" type="checkbox" required/><span>{accountKind === "company" ? "Jag företräder företaget och accepterar" : "Jag accepterar"} <a href={"/villkor?version="+legalVersion} target="_blank" rel="noopener">allmänna villkor för kontot</a> (version {legalVersion}).</span></label><p>Så använder vi dina uppgifter: <a href="/integritet" target="_blank" rel="noopener">integritetspolicy</a>. Detta är information, inte ett samtycke till marknadsföring.</p></div>
            </>}
            <button className="primary full auth-submit" type="submit" disabled={busy || !configured}>
              {busy
                ? "Ett ögonblick…"
                : mode === "login"
                  ? "Logga in"
                  : mode === "register"
                    ? "Skapa konto"
                    : "Skicka återställningslänk"}
              <ArrowRight size={17} />
            </button>
          </form>
          <div className="auth-actions">
            {mode === "login" && <button className="text-button" type="button" disabled={busy || !configured}
              onClick={() => void resendConfirmation()}>Skicka nytt bekräftelsemejl</button>}
            {mode === "login" ? (
              <button className="secondary full" type="button" disabled={busy} onClick={() => changeMode("register")}>
                Skapa konto
              </button>
            ) : (
              <button className="secondary full" type="button" disabled={busy} onClick={() => changeMode("login")}>
                Tillbaka till inloggning
              </button>
            )}
          </div>
        </div>
        <footer>
          <nav className="auth-public-links" aria-label="Avtalslänk">
            <a href="/">Startsida</a>
            <a href="/abonnemang">Abonnemang</a>
            <a href="/integritet">Integritet</a>
            <a href="/cookies">Cookies</a>
            <a href="/villkor">Villkor</a>
            <a href="/hjalp">Hjälp</a>
          </nav>
          <small>Trafexa Nordic AB · 556855-4884</small>
        </footer>
      </div>
    </main>
  </>);
}
const draftFieldLabels = {
  title: "Avtalets namn",
  message: "Meddelande",
  sequential: "Signeringsordning",
  expires_days: "Giltighetstid",
};
type DraftField = keyof typeof draftFieldLabels;

function EnvelopeDetail({
  envelope: e,
  orgId,
  capabilities,
  busy,
  action: runAction,
  back,
  backLabel,
  onSaved,onDirty,
}: {
  onDirty:(dirty:boolean)=>void;
  envelope: Envelope;
  orgId: string;
  capabilities: ProviderCapability[];
  busy: boolean;
  action: (fn: () => Promise<void>) => Promise<void>;
  back: () => void;
  backLabel: string;
  onSaved: (v: Envelope) => void;
}) {
  const actionPending = useRef(false);
  async function action(operation: () => Promise<void>) {
    if (actionPending.current) return;
    actionPending.current = true;
    try { await runAction(operation); }
    finally { actionPending.current = false; }
  }
  const [recipientEdits,setRecipientEdits] = useState<ReadonlySet<string>>(() => new Set());
  const setRecipientDirty = React.useCallback((id: string, dirty: boolean) => {
    setRecipientEdits(current => {
      if (current.has(id) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(id); else next.delete(id);
      return next;
    });
  }, []);
  const [previewCache] = useState(createPdfPreviewCache);
  useEffect(() => () => previewCache.clear(), [previewCache]);
  const [step, setStep] = useState(e.status === "draft" ? 0 : 3),
    [documents, setDocuments] = useState<Document[]>([]),
    [recipients, setRecipients] = useState<Recipient[]>([]),
    [events, setEvents] = useState<Event[]>([]),
    [eventLoad, setEventLoad] = useState<{ error: string }>(),
    [title, setTitle] = useState(e.title),
    [message, setMessage] = useState(e.message),
    [sequential, setSequential] = useState(e.sequential),[expiresDays,setExpiresDays]=useState(e.expires_days),[fieldsDirty,setFieldsDirty]=useState(false);
  const steps = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = steps.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!strip || !active) return;
    const stripBox = strip.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    if (item.right > stripBox.right) strip.scrollLeft += item.right - stripBox.right;
    if (item.left < stripBox.left) strip.scrollLeft += item.left - stripBox.left;
  }, [step, e.status]);
  const recipientHeading = useRef<HTMLHeadingElement>(null);
  const focusRecipients = useRef(false);
  useEffect(() => {
    if (step === 1 && focusRecipients.current) {
      focusRecipients.current = false;
      recipientHeading.current?.focus();
    }
  }, [step]);
  const companyOperation = useRef(false);
  const sending = useRef(false);
  const [quoteAttempt, refreshQuote] = useState(0);
  const [companyUpdating, setCompanyUpdating] = useState(false);
  const [companyRefreshError, setCompanyRefreshError] = useState("");
  function goStep(next: number) {
    if (next === step || companyOperation.current) return;
    if (step === 1 && recipientEdits.size && !confirm("Vill du lämna mottagarsteget och kasta osparade ändringar?")) return;
    if (fieldsDirty && !confirm("Dokumentfälten är inte sparade. Lämna steget och kasta ändringarna?")) return;
    if (step === 3) setPriceHash("");
    setFieldsDirty(false);
    setStep(next);
  }
  const recipientForm=useRef<HTMLFormElement>(null);
  const advanceAfterRecipient=useRef<number|null>(null);
  const documentRequest = useRef(0);
  const recipientRequest = useRef(0);
  const [documentLoad, setDocumentLoad] = useState<{ error: string }>();
  const [recipientLoad, setRecipientLoad] = useState<{ error: string }>();
  const detailsLoaded = documentLoad?.error === "" && recipientLoad?.error === "";
  const [recipientEditNotice, setRecipientEditNotice] = useState("");
  const enabledMethods: string[] = capabilities.filter(capability => capability.enabled).map(capability => capability.method);
  function continueFromRecipients(next:number){
    if(busy)return;
    const editing = recipients.map(recipient => document.getElementById(`recipient-edit-${recipient.id}`))
      .find(node => node instanceof HTMLFormElement);
    if (editing instanceof HTMLFormElement) {
      setRecipientEditNotice("Spara eller stäng mottagarens redigering innan du går vidare.");
      editing.querySelector("input")?.focus();
      return;
    }
    setRecipientEditNotice("");
    const form=recipientForm.current;
    if(form){
      const values=new FormData(form);
      if(String(values.get("name")??"").trim()||String(values.get("email")??"").trim()){
        advanceAfterRecipient.current=next;
        try{form.requestSubmit();}finally{advanceAfterRecipient.current=null;}
        return;
      }
      if(!recipients.length){form.reportValidity();return;}
    }
    goStep(next);
  }
  const draftForm=useRef<HTMLFormElement>(null);
  const [uploadStage,setUploadStage]=useState('');
  const [pendingRegistration, setPendingRegistration] = useState<AgreementPdfRegistration | null>(null);
  const retryRegistration = pendingRegistration?.p_org === orgId && pendingRegistration.p_envelope === e.id
    ? pendingRegistration : null;

  function recordUploadedDocument(document: Document) {
    setPendingRegistration(null);
    setDocuments(current => current.some(existing => existing.id === document.id) ? current : [...current, document]);
    setPriceHash('');
  }
  const [priceHash,setPriceHash]=useState('');
  useEffect(()=>setPriceHash(''),[e.generation]);
  const dirty=e.status==='draft'&&(title!==e.title||message!==e.message||sequential!==e.sequential||expiresDays!==e.expires_days||fieldsDirty||recipientEdits.size>0);
  useEffect(()=>{onDirty(dirty);return()=>onDirty(false);},[dirty,onDirty]);
  useEffect(()=>{const leave=(event:BeforeUnloadEvent)=>{if(dirty){event.preventDefault();event.returnValue='';}};const save=(event:KeyboardEvent)=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'&&draftForm.current){event.preventDefault();if(!busy)draftForm.current.requestSubmit();}};window.addEventListener('beforeunload',leave);window.addEventListener('keydown',save);return()=>{window.removeEventListener('beforeunload',leave);window.removeEventListener('keydown',save);};},[dirty,busy]);
  async function loadDocuments(requireCurrent = false) {
    const request = ++documentRequest.current;
    try {
      const result = await bounded(supabase.from("al_documents").select("*").eq("envelope_id", e.id));
      if (request !== documentRequest.current) return;
      if (result.error) throw result.error;
      setDocuments(result.data ?? []);
      setDocumentLoad({ error: "" });
    } catch (error) {
      if (request === documentRequest.current) setDocumentLoad({ error: displayError(error) });
      if (requireCurrent) throw error;
    }
  }
  async function loadRecipients(requireCurrent = false) {
    const request = ++recipientRequest.current;
    try {
      const result = await bounded(supabase.from("al_recipients").select("*").eq("envelope_id", e.id).order("position"));
      if (request !== recipientRequest.current) return;
      if (result.error) throw result.error;
      setRecipients(result.data ?? []);
      setRecipientLoad({ error: "" });
    } catch (error) {
      if (request === recipientRequest.current) setRecipientLoad({ error: displayError(error) });
      if (requireCurrent) throw error;
    }
  }
  async function load() {
    await Promise.all([loadDocuments(), loadRecipients()]);
  }
  const eventRequest = useRef(0);
  async function loadEvents() {
    const request = ++eventRequest.current;
    setEventLoad(undefined);
    try {
      const result = await bounded(supabase.from("al_events").select("id,kind,created_at")
        .eq("envelope_id", e.id).order("created_at", { ascending: false }).limit(20));
      if (request !== eventRequest.current) return;
      if (result.error) throw result.error;
      setEvents(result.data ?? []);
      setEventLoad({ error: "" });
    } catch (error) {
      if (request === eventRequest.current) setEventLoad({ error: displayError(error) });
    }
  }
  const [draftConflict, setDraftConflict] = useState(false);
  const [conflictingFields, setConflictingFields] = useState<DraftField[]>([]);
  function reconcileDraft(server: Envelope) {
    const local = { title, message, sequential, expires_days: expiresDays };
    const conflicts = (Object.keys(draftFieldLabels) as DraftField[]).filter(key =>
      local[key] !== e[key] && server[key] !== e[key] && server[key] !== local[key],
    );
    if (title === e.title) setTitle(server.title);
    if (message === e.message) setMessage(server.message);
    if (sequential === e.sequential) setSequential(server.sequential);
    if (expiresDays === e.expires_days) setExpiresDays(server.expires_days);
    setConflictingFields(conflicts);
    setDraftConflict(false);
    onSaved(server);
  }
  async function refreshDraft(requireCurrent = false) {
    const result = await bounded(supabase.from("al_envelopes").select("*")
      .eq("organization_id", orgId).eq("id", e.id).single());
    if (result.error) throw result.error;
    reconcileDraft(result.data);
    const reads = await Promise.allSettled([loadDocuments(requireCurrent), loadRecipients(requireCurrent)]);
    const failed = reads.find(read => read.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }
  async function refreshCompanyDetails() {
    try {
      await refreshDraft(true);
      setCompanyRefreshError("");
    } catch (reason) {
      setCompanyRefreshError(displayError(reason));
    }
  }

  async function updateRecipientCompany(
    recipientId: string,
    company: {companyName: string; registrationNumber: string},
    confirmed: () => void,
  ) {
    if (companyOperation.current || sending.current || busy || dirty || locked || companyRefreshError) return;
    companyOperation.current = true;
    setCompanyUpdating(true);
    setPriceHash("");
    try {
      const result = await envelopeApi(orgId, e.id, "party", {recipientId, ...company});
      if (result?.ok !== true) throw Error("INVALID_RESPONSE");
      confirmed();
    } finally {
      await refreshCompanyDetails();
      companyOperation.current = false;
      setCompanyUpdating(false);
    }
  }

  async function retryCompanyRefresh() {
    if (companyOperation.current) return;
    companyOperation.current = true;
    setCompanyUpdating(true);
    try { await refreshCompanyDetails(); }
    finally { companyOperation.current = false; setCompanyUpdating(false); }
  }
  async function reloadAfterEdit() {
    await refreshDraft();
  }
  useEffect(() => {
    void action(load);
    void loadEvents();
    return () => {eventRequest.current++; documentRequest.current++; recipientRequest.current++;};
  }, [e.id]);
  const locked = e.status !== "draft";
  const [sendReadiness, setSendReadiness] = useState<{ ready: boolean; issue?: string }>();
  const [readinessAttempt, refreshReadiness] = useState(0);
  useEffect(() => {
    setSendReadiness(undefined);
    if (locked || step !== 3) return;
    let active = true;
    let next: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const status = await accountApi("/v1/status", orgId);
        if (active) setSendReadiness({
          ready: status.signingConfigured === true,
          issue: status.signingIssue ?? undefined,
        });
      } catch {
        if (active) setSendReadiness({ ready: false });
      } finally {
        if (active) next = setTimeout(check, 30_000);
      }
    }
    void check();
    return () => { active = false; clearTimeout(next); };
  }, [locked, step, orgId, e.id, readinessAttempt]);

  const [followup, setFollowup] = useState<{ expiresAt?: string; declined?: { recipientName: string; reason?: string } }>();
  const [followupError, setFollowupError] = useState("");
  const [followupAttempt, setFollowupAttempt] = useState(0);
  useEffect(() => {
    if (!locked) return;
    let active = true;
    setFollowupError("");
    rpc<NonNullable<typeof followup>>("al_agreement_followup", { p_org: orgId, p_envelope: e.id })
      .then(result => { if (active) setFollowup(result); })
      .catch(error => { if (active) setFollowupError(displayError(error)); });
    return () => { active = false; };
  }, [locked, orgId, e.id, e.status, followupAttempt]);

  const scanning=documents.some(d=>d.status==="pending_scan"||d.status==="scanning");
  useEffect(()=>{
    if (!scanning || busy || locked) return;
    let refreshing=false;
    const timer=window.setInterval(async()=>{
      if(document.hidden||refreshing)return;
      refreshing=true;
      try { await loadDocuments(); } finally { refreshing = false; }
    },2500);
    return ()=>window.clearInterval(timer);
  },[scanning,busy,locked,e.id]);
  const issues = detailsLoaded ? signingReadiness(documents, recipients, capabilities) : [];
  const canReview = detailsLoaded && issues.length === 0 && !dirty && !companyUpdating && !companyRefreshError;
  const canSend = !busy && !locked && canReview && Boolean(priceHash) && sendReadiness?.ready === true;

  return (
    <>
      <button className="back-button" onClick={back}>
        <ChevronLeft size={16} />
        {backLabel}
      </button>
      <div className="page-heading">
        <div>
          <span className="eyebrow">AVTAL · VERSION {e.generation}</span>
          <h1>{e.title}</h1>
          <p>Dokument, mottagare och utskicksinställningar.</p>
        </div>
        <Status status={e.status} />
      </div>
      <DuplicateDraft
        orgId={orgId}
        envelopeId={e.id}
        title={e.title}
        action={action}
        busy={busy||dirty}
        onSaved={onSaved}
      />
      {!locked&&<p role="status">{dirty?'Osparade ändringar':'Ändringarna är sparade'}</p>}
      <div className="steps" ref={steps}>
        {["Dokument", "Mottagare & metod", "Uppgifter", locked ? "Uppföljning" : "Granska & skicka"].map(
          (s, i) => (
            <button
              key={s}
              className={step === i ? "selected" : ""}
              aria-current={step === i ? "step" : undefined}
              onClick={() => step===1&&i>1?continueFromRecipients(i):goStep(i)}
            >
              <span>{i + 1}</span>
              {s}
            </button>
          ),
        )}
      </div>
      <section className="panel detail-panel">
        {step === 0 && (
          <>
            <h2>Lägg till ditt dokument</h2>
            {!documentLoad && <p role="status">Läser in dokument…</p>}
            {documentLoad?.error && <div role="alert" className="alert">
              Dokumenten kunde inte läsas in. {documentLoad.error}
              <button type="button" className="secondary" disabled={busy} onClick={() => action(loadDocuments)}>Hämta dokument igen</button>
            </div>}
            <p className="muted">
              PDF, högst 10 MB. Originalet sparas separat och kontrolleras före
              utskick.
            </p>
            {!locked && (
              <label className={`upload-zone ${busy ? "disabled" : ""}`}>
                <Upload size={30} />
                <strong>
                  {uploadStage || "Välj en PDF att ladda upp"}
                </strong>
                <span>Högst 10 MB per PDF och 50 MB totalt per avtal.</span>
                <input
                  aria-label="Ladda upp PDF"
                  type="file"
                  accept="application/pdf,.pdf"
                  disabled={busy || Boolean(retryRegistration)}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (!file) return;
                    action(async () => {
                      try{
                        if (file.size + documents.reduce((total, document) => total + document.byte_size,0)>52428800) throw Error("DOCUMENT_TOTAL_LIMIT");
                        const uploaded = await uploadAgreementPdf(file,orgId,e.id,setUploadStage,setPendingRegistration);
                        recordUploadedDocument(uploaded);
                      }finally{setUploadStage("");}
                    });
                    event.target.value = "";
                  }}
                />
              </label>
            )}
            {!locked && retryRegistration && <div className="actions">
              <button type="button" className="secondary" disabled={busy} onClick={() => action(async () => {
                const uploaded = await rpc<Document>("al_register_document",retryRegistration);
                clearUploadRequest(retryRegistration);
                recordUploadedDocument(uploaded);
              })}>Försök spara dokumentet igen</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => action(async () => {
                await load();
                clearUploadRequest(retryRegistration);
                setPendingRegistration(null);
              })}>
                Avbryt försöket
              </button>
            </div>}
            {documents.map((d) => (
              <div className="list-row" key={d.id}>
                <DocumentTools
                  orgId={orgId}
                  envelopeId={e.id}
                  document={d}
                  locked={locked}
                  action={action}
                  reload={reloadAfterEdit}
                  onRescan={result => setDocuments(current => current.map(document =>
                    document.id === result.id ? {...document,status:result.status,page_count:null} : document
                  ))}
                  busy={busy}
                />
                <span className="file-icon">
                  <FileText />
                </span>
                <span className="grow">
                  <strong>{d.name}</strong>
                  <small>
                    {(d.byte_size / 1024).toFixed(0)} KB ·{" "}
                    {d.status === "ready"
                      ? "Kontrollerat"
                      : d.status === "rejected"
                        ? documentProcessingFailed(d) ? "Tekniskt fel vid dokumentkontroll" : "Dokumentet kunde inte godkännas"
                        : "Väntar på dokumentkontroll"}
                  </small>
                </span>
                <button
                  className="secondary"
                  disabled={d.status !== "ready"}
                  onClick={() =>
                    action(async () => {
                      const { data, error } = await supabase.storage
                        .from("al-documents")
                        .createSignedUrl(d.storage_path, 60);
                      if (error) throw error;
                      window.open(
                        data.signedUrl,
                        "_blank",
                        "noopener,noreferrer",
                      );
                    })
                  }
                >
                  Öppna
                </button>
              </div>
            ))}
            <button className="primary next" onClick={() => {focusRecipients.current = true; goStep(1);}}>
              Till mottagare
              <ArrowRight size={16} />
            </button>
          </>
        )}
        {step === 1 && (
          <>
            <h2 ref={recipientHeading} tabIndex={-1}>Vem ska signera – och hur?</h2>
            {!recipientLoad && <p role="status">Läser in mottagare…</p>}
            {recipientLoad?.error && <div role="alert" className="alert">
              Mottagarna kunde inte läsas in. {recipientLoad.error}
              <button type="button" className="secondary" disabled={busy} onClick={() => action(loadRecipients)}>Hämta mottagare igen</button>
            </div>}
            <p className="muted">
              Välj metod för varje mottagare. Metoden låses när avtalet skickas.
            </p>
            {recipients.map((r) => (
              <div className="list-row" key={r.id}>
                <span className="recipient-number">{r.position}</span>
                <span className="grow">
                  <strong>{r.name}</strong>
                  <small>{r.email}</small>
                </span>
                <span className="method-label">{methodLabels[r.method]}</span>
                {locked && <span>{recipientStatusLabel(r.status)}</span>}
                {locked && ["sent","in_progress"].includes(e.status) && r.status==="pending" &&
                  (!e.sequential || !recipients.some(previous => previous.position < r.position && previous.status !== "signed")) && <RemindRecipient orgId={orgId} envelopeId={e.id} recipientId={r.id}/>}
                {!locked && (
                  <RecipientTools
                    orgId={orgId}
                    envelopeId={e.id}
                    recipient={r}
                    recipients={recipients}
                    onDirty={setRecipientDirty}
                    enabledMethods={enabledMethods}
                    action={action}
                    reload={reloadAfterEdit}
                    busy={busy}
                  />
                )}
              </div>
            ))}
            {!locked && (
              <ContactPicker
                orgId={orgId}
                onPick={contact => {
                  const form = recipientForm.current;
                  if (!form || busy || actionPending.current) return;
                  const name = form.elements.namedItem("name");
                  const email = form.elements.namedItem("email");
                  if (name instanceof HTMLInputElement && email instanceof HTMLInputElement) {
                    name.value = contact.name;
                    email.value = contact.email;
                    name.focus();
                  }
                }}
              />
            )}
            {!locked && (
              <form
                className="recipient-form"
                ref={recipientForm}
                onSubmit={(ev) => {
                  ev.preventDefault();
                  const form = ev.currentTarget;
                  const f = new FormData(form);
                  const advance=advanceAfterRecipient.current;
                  action(async () => {
                    const method = String(f.get("method") ?? "");
                    if (!enabledMethods.includes(method)) throw Error("SIGNING_METHOD_NOT_READY");
                    const name = String(f.get("name") ?? "").trim();
                    if (name.length < 2) throw Error("RECIPIENT_NAME_REQUIRED");
                    const saved=await rpc<Recipient>("al_add_recipient", {
                      p_org: orgId,
                      p_envelope: e.id,
                      p_name: name,
                      p_email: String(f.get("email") ?? "").trim(),
                      p_method: f.get("method"),
                      p_position: Math.max(0, ...recipients.map(recipient => recipient.position)) + 1,
                    });
                    if (!saved?.id || typeof saved.name !== "string" || typeof saved.email !== "string") throw Error("INVALID_RESPONSE");
                    form.reset();
                    setRecipients(current=>current.some(r=>r.id===saved.id)?current:[...current,saved]);
                    setPriceHash("");
                    if(advance!==null)goStep(advance);
                    await reloadAfterEdit();
                  });
                }}
              >
                <div className="two-columns">
                  <label>
                    Namn
                    <input name="name" required minLength={2} maxLength={120} disabled={busy}/>
                  </label>
                  <label>
                    E-post
                    <input name="email" type="email" required maxLength={254} disabled={busy}/>
                  </label>
                </div>
                <label>
                  Signeringsmetod
                  <select name="method" aria-label="Signeringsmetod" defaultValue="email_approval" disabled={busy}>
                    {Object.entries(methodLabels).map(([key, label]) => (
                      <option key={key} value={key} disabled={!enabledMethods.includes(key)}>
                        {label}
                        {!capabilities.find((c) => c.method === key)?.enabled
                          ? " · kontakta oss"
                          : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="secondary" disabled={busy || enabledMethods.length === 0}>
                  <Plus size={16} />
                  Lägg till mottagare
                </button>
              </form>
            )}
            {recipientEditNotice && <p role="alert">{recipientEditNotice}</p>}
            <div className="actions">
              <button className="primary" disabled={busy} onClick={()=>continueFromRecipients(3)}>
                Gå till granskning <ArrowRight size={16}/>
              </button>
              {!locked&&<button className="secondary" disabled={busy} onClick={()=>continueFromRecipients(2)}>Lägg till PDF-fält eller meddelande</button>}
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <SigningPreparation
              key={e.id}
              orgId={orgId}
              envelopeId={e.id}
              generation={e.generation}
              locked={locked}
              documents={documents}
              recipients={recipients}
              onSaved={onSaved} onDirty={setFieldsDirty} previewCache={previewCache}
            />
            <h2>Uppgifter och meddelande</h2>
            {fieldsDirty&&<p role="status">Spara dokumentfälten innan du går vidare till granskning.</p>}
            <form ref={draftForm}
              onSubmit={(ev) => {
                ev.preventDefault();if (fieldsDirty || busy || locked || draftConflict || conflictingFields.length) return;
                action(async () => {
                  try {
                    const v = await rpc<Envelope>("al_save_draft", {
                      p_org: orgId,
                      p_id: e.id,
                      p_generation: e.generation,
                      p_title: title,
                      p_message: message,
                      p_sequential: sequential,
                      p_expires_days: expiresDays,
                    });
                    setTitle(v.title);setMessage(v.message);setSequential(v.sequential);setExpiresDays(v.expires_days);
                    onSaved(v);
                    setStep(3);
                  } catch (error) {
                    if (typeof error === "object" && error !== null && "message" in error && error.message === "VERSION_CONFLICT") {
                      setDraftConflict(true);
                      return;
                    }
                    throw error;
                  }
                });
              }}
            >
              {draftConflict && <div role="alert" className="alert">
                Avtalet har uppdaterats. Hämta den senaste versionen för att jämföra dina ändringar.
                <button type="button" className="secondary" disabled={busy} onClick={() => action(refreshDraft)}>Hämta senaste version</button>
              </div>}
              {conflictingFields.length > 0 && <div role="alert" className="alert">
                Ändringar krockar i {conflictingFields.map(key => draftFieldLabels[key]).join(", ")}.
                <button type="button" className="secondary" disabled={busy} onClick={() => setConflictingFields([])}>Behåll mina ändringar</button>
                <button type="button" className="secondary" disabled={busy} onClick={() => {
                  if (conflictingFields.includes("title")) setTitle(e.title);
                  if (conflictingFields.includes("message")) setMessage(e.message);
                  if (conflictingFields.includes("sequential")) setSequential(e.sequential);
                  if (conflictingFields.includes("expires_days")) setExpiresDays(e.expires_days);
                  setConflictingFields([]);
                }}>Använd serverns värden för konflikter</button>
              </div>}
              <label>
                Avtalets namn
                <input
                  value={title}
                  onChange={(ev) => setTitle(ev.target.value)}
                  required
                  minLength={2}
                  maxLength={160}
                  disabled={locked || busy}
                />
              </label>
              <label>
                Meddelande
                <textarea
                  value={message}
                  onChange={(ev) => setMessage(ev.target.value)}
                  maxLength={2000}
                  disabled={locked || busy}
                />
              </label>
              <label>Giltighetstid efter utskick (dagar)<input aria-label="Giltighetstid efter utskick (dagar)" type="number" min={1} max={90} step={1} value={expiresDays} disabled={locked || busy} required onChange={ev=>setExpiresDays(Number(ev.target.value))}/></label>
              <p className="muted">1–90 dagar. Tiden börjar räknas när avtalet skickas.</p>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={sequential}
                  onChange={(ev) => setSequential(ev.target.checked)}
                  disabled={locked || busy}
                />
                Signera i angiven turordning
              </label>
              <button className="primary" disabled={busy || locked || fieldsDirty || draftConflict || conflictingFields.length > 0}>
                Spara och granska
                <ArrowRight size={16} />
              </button>
            </form>
          </>
        )}
        {step === 3 && (
          <>
            <h2>{locked ? "Avtalsuppföljning" : "En sista kontroll."}</h2>
            {dirty&&<p role="alert">Spara ändringarna under Uppgifter innan du skickar avtalet.</p>}
            <p className="muted">{locked
              ? "Här visas mottagare, leveranser och händelser för avtalet."
              : "Se över dokument, mottagare och metod innan avtalet skickas."}</p>
            <div className="review-grid">
              <div>
                <small>DOKUMENT</small>
                <strong>{documents.length} PDF</strong>
              </div>
              <div>
                <small>MOTTAGARE</small>
                <strong>{recipients.length} personer</strong>
              </div>
              <div>
                <small>SIGNERINGSORDNING</small>
                <strong>{e.sequential ? "I turordning" : "Parallellt"}</strong>
              </div>
              <div>
                <small>{locked ? "SIGNERINGSFRIST" : "GILTIGHETSTID"}</small>
                <strong>{locked
                  ? followup?.expiresAt
                    ? new Date(followup.expiresAt).toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" }) + " (svensk tid)"
                    : "—"
                  : e.expires_days + " dagar"}</strong>
              </div>
            </div>
            {followupError && <p role="alert">Uppföljningsuppgifterna kunde inte läsas in. {followupError}{" "}
              <button type="button" className="secondary" onClick={() => setFollowupAttempt(current => current + 1)}>Försök läsa uppföljningen igen</button>
            </p>}
            {e.status === "declined" && followup?.declined?.reason && <p>
              <strong>Skäl från {followup.declined.recipientName}</strong>{" "}{followup.declined.reason}
            </p>}
            {recipients.map((r) => (
              <div className="review-recipient" key={r.id}>
                <span>
                  {r.name}
                  <small>{r.email}</small>
                  {locked && <small>{recipientStatusLabel(r.status)}</small>}
                </span>
                <strong>{methodLabels[r.method]}</strong>
              </div>
            ))}
            {!detailsLoaded && <button className="secondary" disabled={busy} onClick={()=>action(load)}>Hämta avtalsuppgifter igen</button>}
            {!locked && issues.length > 0 && (
              <div className="readiness">
                <strong>Innan avtalet kan skickas</strong>
                <ul>
                  {issues.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
                <p>Ingen signeringsinbjudan har skickats.</p>
              </div>
            )}
            {!locked && detailsLoaded && issues.length === 0 && !sendReadiness?.ready && (
              <div role="status">
                <p>{!sendReadiness ? "Kontrollerar signeringstjänsten…" : sendReadiness.issue
                  ? displayError(Error(sendReadiness.issue))
                  : "Signeringstjänstens status kunde inte bekräftas."}</p>
                {sendReadiness && <button className="secondary" type="button" onClick={() => refreshReadiness(current => current + 1)}>
                  Kontrollera signeringstjänsten igen
                </button>}
              </div>
            )}
            {!locked && <>
              <PriceReview key={quoteAttempt} orgId={orgId} envelopeId={e.id} generation={e.generation} documentIds={documents.map(d => d.id)}
                recipientIds={recipients.map(r => r.id)} onAccept={setPriceHash} autoLoad={canReview}/>
              {companyUpdating && <p aria-live="polite">Uppdaterar avtalsunderlaget…</p>}
              {companyRefreshError && <p role="alert">
                Avtalsunderlaget kunde inte uppdateras efter ändringen. {companyRefreshError}{" "}
                <button type="button" className="secondary" disabled={companyUpdating || busy} onClick={() => void retryCompanyRefresh()}>
                  Hämta uppdaterat avtalsunderlag
                </button>
              </p>}
              {recipients.map(recipient => <RecipientCompany key={recipient.id} recipient={recipient}
                disabled={busy || dirty || companyUpdating || Boolean(companyRefreshError)} onSave={updateRecipientCompany}/>)}
            </>}
            <div className="actions">
              <button
                className="secondary danger"
                disabled={
                  busy || companyUpdating || !["draft", "sent", "in_progress"].includes(e.status)
                }
                onClick={() => {
                  if (companyOperation.current) return;
                  if (
                    window.confirm(
                      e.status === "draft"
                        ? "Vill du avbryta det här utkastet?"
                        : "Återkalla utskicket? Mottagarnas signeringslänkar slutar fungera.",
                    )
                  )
                    action(async () => {
                      onSaved({
                        ...e,
                        ...(await envelopeApi(orgId, e.id, "cancel", {})),
                      });
                      await loadEvents();
                    });
                }}
              >
                {e.status === "draft" ? "Avbryt utkast" : "Återkalla utskick"}
              </button>
              {!locked && <button
                className="primary"
                disabled={!canSend}
                onClick={() => {
                  if (!canSend || companyOperation.current || sending.current) return;
                  sending.current = true;
                  void action(async () => {
                    try {
                      onSaved({
                        ...e,
                        ...(await envelopeApi(orgId, e.id, "send", {
                          generation: e.generation, priceHash,
                        })),
                      });
                    } catch (reason) {
                      if (reason instanceof Error && ["PRICE_CHANGED", "VERSION_CONFLICT"].includes(reason.message)) {
                        setPriceHash("");
                        await refreshCompanyDetails();
                        refreshQuote(current => current + 1);
                      }
                      throw reason;
                    } finally {
                      sending.current = false;
                    }
                  });
                }}
              >
                Skicka för signering
                <ArrowUpRight size={16} />
              </button>}
            </div>
          </>
        )}
      </section>
      <DeliveryHistory orgId={orgId} envelopeId={e.id} title={e.title} status={e.status} onRefresh={async () => {
        const result = await bounded(supabase.from("al_envelopes").select("*")
          .eq("organization_id", orgId).eq("id", e.id).single());
        if (result.error) throw result.error;
        if (result.data.status !== e.status) onSaved(result.data);
        await Promise.all([load(), loadEvents()]);
      }} />
      <section className="panel timeline">
        <h2>Händelser</h2>
        {!eventLoad ? <p role="status">Läser in händelser…</p> : eventLoad.error ? (
          <div className="alert" role="alert">Händelserna kunde inte läsas in. {eventLoad.error}
            <button className="secondary" onClick={() => void loadEvents()}>Försök igen</button>
          </div>
        ) : events.length === 0 ? (
          <p className="muted">Inga händelser ännu.</p>
        ) : (
          events.map((v) => (
            <div key={v.id}>
              <i />
              <span>
                {activityLabel(v.kind)}
                <small>{date(v.created_at)}</small>
              </span>
            </div>
          ))
        )}
      </section>
    </>
  );
}
function Templates({
  templates,
  onDirty,
  orgId,
  reload,
  onPdfSaved,
  createFromPdf,
}: {
  templates: Template[];
  onDirty: (dirty: boolean) => void;
  orgId: string;
  reload: () => Promise<void>;
  onPdfSaved: (template: PdfTemplate) => void;
  createFromPdf: CreatePdfDraft;
}) {
  const [editing, setEditing] = useState<Template | null>(null),
    [name, setName] = useState(""),
    [fields, setFields] = useState<TemplateField[]>([]),
    [open, setOpen] = useState(false),[query,setQuery]=useState(""),[sort,setSort]=useState("name");
  const [pdfEditor,setPdfEditor]=useState<{template?:PdfTemplate;useTemplate:boolean}>();
  const [busy, setBusy] = useState(false);
  const actionPending = useRef(false);
  const [templateNotice, setTemplateNotice] = useState("");
  async function saveTemplateAction(operation: () => Promise<unknown>) {
    if (actionPending.current) return;
    actionPending.current = true;
    setBusy(true);
    setTemplateNotice("");
    try {
      await operation();
      await reload();
      setOpen(false);
    } catch (error) {
      setTemplateNotice(displayError(error));
    } finally {
      actionPending.current = false;
      setBusy(false);
    }
  }
  const [pdfDirty, setPdfDirty] = useState(false);
  const handlePdfDirty = React.useCallback((dirty: boolean) => {
    setPdfDirty(dirty);
    onDirty(dirty);
  }, [onDirty]);
  const templateDirty = name !== (editing?.name ?? "") || JSON.stringify(fields) !== JSON.stringify(editing?.fields ?? []);
  useEffect(() => {
    if (pdfEditor) return;
    const dirty = open && templateDirty;
    onDirty(dirty);
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => {
      onDirty(false);
      window.removeEventListener("beforeunload", warnBeforeUnload);
    };
  }, [open, templateDirty, pdfEditor, onDirty]);
  if(pdfEditor)return <section className="panel detail-panel">
    <button type="button" className="back-button" onClick={()=>{if(!pdfDirty||confirm("Vill du lämna PDF-mallen och kasta osparade ändringar?"))setPdfEditor(undefined);}}>Tillbaka till mallar</button>
    <h2>{pdfEditor.useTemplate?"Fyll i PDF-mallen":pdfEditor.template?"Redigera PDF-mall":"Ny PDF-mall"}</h2>
    <PdfTemplateEditor key={JSON.stringify([orgId,pdfEditor.template?.id,pdfEditor.template?.version,pdfEditor.useTemplate])} orgId={orgId} template={pdfEditor.template} useTemplate={pdfEditor.useTemplate}
      onDirty={handlePdfDirty} onCreate={createFromPdf} onSaved={saved=>{onPdfSaved(saved);setPdfEditor(undefined);}}/>
  </section>;
  const shown=templateList(templates,query,sort);

  function begin(t?: Template) {
    setTemplateNotice("");
    setEditing(t ?? null);
    setName(t?.name ?? "");
    setFields(t?.fields ?? []);
    setOpen(true);
  }
  return (
    <>
      <div className="section-actions">
        <button className="primary" onClick={()=>setPdfEditor({useTemplate:false})}><Plus size={16}/> Ny PDF-mall</button>
        <button className="secondary" onClick={() => begin()}>
          <Plus size={16} />
          Ny fältmall
        </button>
      </div>
      <div className="template-filters"><label>Sök mall<input type="search" maxLength={160} value={query} onChange={ev=>setQuery(ev.target.value)} placeholder="Namn, etikett eller mottagarroll"/></label><label>Sortera mallar<select aria-label="Sortera mallar" value={sort} onChange={ev=>setSort(ev.target.value)}><option value="name">Namn A–Ö</option><option value="fields">Flest fält</option><option value="version">Högst version</option></select></label><p aria-live="polite">{shown.length} av {templates.length} mallar</p></div>
      <section className="panel">
        {!templates.length ? (
          <Empty
            icon={<Layers size={27} />}
            title="Börja med en återanvändbar fältmall."
            description="Spara fält och mottagarroller. Koppla mallens roller till mottagare och använd fälten på en PDF i avtalet."
            action={
              <button className="secondary" onClick={() => begin()}>
                Skapa fältmall
              </button>
            }
          />
        ) : !shown.length ? (
          <p className="empty-card">Inga mallar matchar sökningen.</p>
        ) : (
          <>
            {shown.some(t => t.pdf_path) && <section aria-label="PDF-mallar">
              <h3>PDF-mallar</h3>
              {shown.filter(t => t.pdf_path).map(t => (
            <div className="list-row pdf-template-row" key={t.id}>
              <Layers size={18}/><div className="grow"><strong>{t.name}</strong><small>PDF-mall · {t.fields.length} fält</small></div>
              <button className="primary" onClick={()=>setPdfEditor({template:{...t,pdf_path:t.pdf_path!},useTemplate:true})}>Använd mall</button>
              <button className="secondary" aria-label={"Redigera "+t.name} onClick={()=>setPdfEditor({template:{...t,pdf_path:t.pdf_path!},useTemplate:false})}>Redigera</button>
            </div>
              ))}
            </section>}
            {shown.some(t => !t.pdf_path) && <section aria-label="Fältmallar">
              <h3>Fältmallar</h3>
              {shown.filter(t => !t.pdf_path).map(t => (
            <button
              className="template-row"
              key={t.id}
              onClick={() => begin(t)}
            >
              <Layers />
              <span>
                <strong>{t.name}</strong>
                <small>
                  {t.fields.length} fält · version {t.version}
                </small>
              </span>
              <ArrowUpRight size={18} />
            </button>
              ))}
            </section>}
          </>
        )}
      </section>
      {open && (
        <Modal
          title={editing ? "Redigera fältmall" : "Ny fältmall"}
          close={() => {if(!busy&&(!templateDirty||confirm("Vill du stänga mallen och lämna osparade ändringar?")))setOpen(false);}}
        >
          {templateNotice && <p role="alert">{templateNotice}</p>}
          {editing && (
            <div className="operation-tools">
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  saveTemplateAction(async () => {
                    validateTemplateFields(fields);
                    await rpc("al_save_template", {
                      p_org: orgId,
                      p_name: (name.trim() + " – kopia").slice(0, 160),
                      p_fields: fields,
                    });

                  })
                }
              >
                Kopiera fältmall
              </button>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => {
                  if (actionPending.current || !window.confirm(`Vill du ta bort fältmallen ”${editing.name}”?`)) return;
                  void saveTemplateAction(async () => {
                    await rpc("al_delete_template", {
                      p_org: orgId,
                      p_id: editing.id,
                      p_version: editing.version,
                    });

                  });
                }}
              >
                Ta bort fältmall
              </button>
            </div>
          )}
          <form
            onSubmit={(ev) => {
              ev.preventDefault();
              saveTemplateAction(async () => {
                if (name.trim().length < 2) throw Error("TEMPLATE_NAME_REQUIRED");
                validateTemplateFields(fields);
                await rpc("al_save_template", {
                  p_org: orgId,
                  p_name: name.trim(),
                  p_fields: fields,
                  p_id: editing?.id ?? null,
                  p_version: editing?.version ?? null,
                });

              });
            }}
          >
            <fieldset disabled={busy} className="template-form-controls">
            <label>
              Mallnamn
              <input
                data-dialog-focus
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2} maxLength={160}
              />
            </label>
            {fields.map((f, i) => (
              <div className="field-row template-field" key={f.id}>
                <label>
                  Etikett
                  <input
                    value={f.label} required maxLength={120}
                    onChange={(e) =>
                      setFields(
                        fields.map((v, j) =>
                          j === i ? { ...v, label: e.target.value } : v,
                        ),
                      )
                    }
                  />
                </label>
                <label>
                  Typ
                  <select
                    value={f.type}
                    onChange={(e) =>
                      setFields(
                        fields.map((v, j) =>
                          j === i
                            ? {
                                ...v,
                                type: e.target.value as TemplateField["type"],
                              }
                            : v,
                        ),
                      )
                    }
                  >
                    <option value="text">Text</option>
                    <option value="date">Datum</option>
                    {f.type==="signature"&&<option value="signature" disabled>Underskrift (äldre mall)</option>}
                  </select>
                </label>
                <label>Mottagarroll<input aria-label={'Mottagarroll för fält '+(i+1)} maxLength={120} required value={f.recipientRole} onChange={ev=>setFields(fields.map((v,j)=>j===i?{...v,recipientRole:ev.target.value}:v))}/></label>
                <label className="checkbox"><input type="checkbox" checked={f.required} onChange={ev=>setFields(fields.map((v,j)=>j===i?{...v,required:ev.target.checked}:v))}/>Obligatoriskt fält</label>
                <label>Sida<input type="number" min={1} max={100} step={1} value={f.page+1} onChange={ev=>setFields(fields.map((v,j)=>j===i?{...v,page:Number(ev.target.value)-1}:v))}/></label>
                {(['x','y','width','height'] as const).map(k=><label key={k}>{{x:'Från vänster (%)',y:'Från toppen (%)',width:'Bredd (%)',height:'Höjd (%)'}[k]}<input aria-label={k+' för mallfält '+(i+1)} type="number" min={k==='width'||k==='height'?1:0} max={100} step={1} required value={Math.round(f[k]*100)} onChange={ev=>{
                  const value=Number(ev.target.value)/100;
                  setFields(fields.map((v,j)=>{
                    if(j!==i)return v;
                    const next={...v,[k]:k==='width'||k==='height'?Math.max(0.01,value):value};
                    const maxX=Math.round((1-next.width)*100)/100,maxY=Math.round((1-next.height)*100)/100;
                    return {...next,x:Math.max(0,Math.min(next.x,maxX)),y:Math.max(0,Math.min(next.y,maxY))};
                  }));
                }}/></label>)}
                <button
                  type="button"
                  className="icon"
                  aria-label="Ta bort fält"
                  onClick={() => setFields(fields.filter((v) => v.id !== f.id))}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="secondary"
              disabled={busy || fields.length >= 200}
              onClick={() =>
                setFields(current => current.length >= 200 ? current : [
                  ...current,
                  {
                    id: crypto.randomUUID(),
                    label: "Nytt fält",
                    type: "text",
                    recipientRole: "Kund",
                    required: true,
                    page: 0,
                    x: 0.1,
                    y: 0.1,
                    width: 0.3,
                    height: 0.05,
                  },
                ])
              }
            >
              <Plus size={16} />
              Lägg till fält
            </button>
            <p className="muted">
              Fältmallens version sparas separat. Äldre versioner i skickade
              underlag ska inte ändras.
            </p>
            <button className="primary full" disabled={busy}>
              {busy ? "Bearbetar fältmall…" : "Spara fältmall"}
            </button>
            </fieldset>
          </form>
        </Modal>
      )}
    </>
  );
}
function Developer({
  orgId,
  action,
  busy,
}: {
  orgId: string;
  action: (fn: () => Promise<void>) => Promise<void>;
  busy: boolean;
}) {
  return <><SecurityKeys key={orgId} orgId={orgId}/><section className="panel detail-panel"><h2>API-dokumentation</h2><p>Använd Bearer-autentisering. API-specifikationen visar när Idempotency-Key krävs och hur uppladdning, fältsparning och utskick kan upprepas.</p><a href="/openapi.json">Öppna API-specifikationen</a></section></>;
}

function SettingsView({
  org,
  capabilities,
  action,
}: {
  org: Org;
  capabilities: ProviderCapability[];
  action: (fn: () => Promise<void>) => Promise<void>;
}) {
  const [billing, setBilling] = useState<{
    model: string;
    enabled: boolean;
  } | null>(null);
  useEffect(() => {
    let active=true;
    setBilling(null);
    action(async () => {
      const { data, error } = await bounded(supabase.rpc("al_my_payment_status",{p_org:org.id}));
      if (!active) return;
      if (error) throw error;
      setBilling(data);
    });
    return()=>{active=false;};
  }, [org.id]);
  return (
    <div className="settings-grid">
      <AccountRegistrationSummary/>{org&&<MyCommercial orgId={org.id}/>}
      <AccountSecurity/>
      <LegalAccount/>
      <PlanPreference key={"plan-"+org.id} orgId={org.id}/>
      <OperationalStatus key={org.id} orgId={org.id}/>
      <section className="panel detail-panel">
        <h2>{org.kind === 'personal' ? 'Privat arbetsyta' : 'Företag'}</h2>
        <dl>
          <dt>{org.kind === 'personal' ? 'Namn' : 'Företagsnamn'}</dt>
          <dd>{org.name}</dd>
          <dt>{org.kind === 'personal' ? 'Kontotyp' : 'Organisationsnummer'}</dt>
          <dd>{org.kind === 'personal' ? 'Privatperson' : org.registration_number || "Inte angivet"}</dd>
          <dt>Tjänsteleverantör</dt>
          <dd>Trafexa Nordic AB · 556855-4884</dd>
        </dl>
      </section>
      <section className="panel detail-panel">
        <h2>Betalning och förbrukning</h2>
        <span className="badge draft">{billing===null?"Betalningsstatus ej inläst":billing.enabled?"Aktiv betalperiod":"Ingen betalning aktiverad"}</span>
        <p>
          {billing?.enabled?"Arbetsytan har en aktiv betalperiod.":"Debitering startar efter en separat godkänd beställning."}
        </p>
        <p className="muted">
          Pris och omfattning framgår av er godkända beställning. Kontakta oss för frågor om betalplanen.{" "}
          {billing?.enabled
            ? "Kontakta administratören för aktuell betalningsstatus."
            : ""}
        </p>
      </section>
      <section className="panel detail-panel full-grid">
        <h2>Signeringsmetoder</h2>
        <p className="muted">
          Välj metod per mottagare. Kontakta support om ni behöver en annan anslutning.
        </p>
        {capabilities.map((c) => (
          <div className="list-row" key={c.method}>
            <ShieldCheck size={20} />
            <span className="grow">
              <strong>{methodLabels[c.method]}</strong>
              <small>{c.enabled ? "Tillgänglig för signering" : "Kontakta oss för att använda metoden"}</small>
            </span>
            <span className={`badge ${c.enabled ? "completed" : "draft"}`}>
              {c.enabled ? "Aktiv" : "Ej aktiverad"}
            </span>
          </div>
        ))}
      </section>
    </div>
  );
}
function Root(){
  const path=location.pathname.replace(/\/$/,"")||"/";
  if (path === "/s" || path.startsWith("/s/")) return <Signer />;
  if(path!=="/"&&publicPaths.includes(path as typeof publicPaths[number]))return <PublicSite path={path} requestedVersion={new URLSearchParams(location.search).get("version")}/>;
  return <App/>;
}
createRoot(document.getElementById("root")!).render(<Root />);
