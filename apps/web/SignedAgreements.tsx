import {bounded} from './deadline';
import React,{useState} from 'react';
import {accountApi} from './AccountOperations';import {supabase,displayError,rpc} from './client';import {envelopeApi} from './SigningPreparation';
type SignedAgreementRow = {
  id: string;
  title: string;
  company?: string | null;
  finalized_at?: string | null;
  signers?: {name?: string; email?: string; company?: string; registrationNumber?: string}[] | null;
};
type SignedPage = {items: SignedAgreementRow[]; nextCursor: string | null};
type SignedSearchProps = {orgId?: string; admin?: boolean; onOpen?: (id: string) => void};

export function SignedAgreementSearch(props: SignedSearchProps) {
  return <ScopedSignedAgreementSearch key={JSON.stringify([props.admin, props.orgId])} {...props}/>;
}

function ScopedSignedAgreementSearch({orgId, admin = false, onOpen}: SignedSearchProps) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<(SignedPage & {query: string}) | null>(null);
  const [pending, setPending] = useState<"search" | "more" | null>(null);
  const [error, setError] = useState("");
  const inFlight = React.useRef(false);

  async function search(more = false) {
    const cursor = more ? result?.nextCursor : null;
    if (inFlight.current || (more && !cursor) || (!admin && !orgId)) return;
    const applied = more ? result!.query : query.trim();
    if (applied && /^[- ]+$/.test(applied)) {
      setError("Sök efter ett namn, en e-postadress, ett avtalsnamn eller ett organisationsnummer.");
      setResult(null);
      return;
    }
    inFlight.current = true;
    setPending(more ? "more" : "search");
    setError("");
    if (!more) setResult(null);
    try {
      const parameters = new URLSearchParams({query: applied});
      if (cursor) parameters.set("cursor", cursor);
      if (orgId) parameters.set("organizationId", orgId);
      const page: SignedPage = admin
        ? await rpc<SignedPage>("al_admin_search_signed", {p_query: applied, p_org: orgId ?? null, p_cursor: cursor})
        : await accountApi("/v1/signed-search?" + parameters, null);
      if (!Array.isArray(page?.items) || page.items.some(row => typeof row?.id !== "string"
        || typeof row.title !== "string" || (row.signers != null && !Array.isArray(row.signers)))
        || (page.nextCursor !== null && typeof page.nextCursor !== "string")
        || (cursor && page.nextCursor && page.nextCursor <= cursor)) throw Error("INVALID_RESPONSE");
      const items = new Map((more ? result!.items : []).map(row => [row.id, row]));
      for (const row of page.items) items.set(row.id, row);
      setResult({items: [...items.values()], nextCursor: page.nextCursor, query: applied});
    } catch (reason) {
      setError((more ? "Fler avtal kunde inte hämtas. " : "") + displayError(reason));
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }

  return <section className="panel detail-panel signed-search">
    <h2>Sök signerade avtal</h2>
    <form onSubmit={event => {event.preventDefault(); void search();}}>
      <label>Namn, företag, organisationsnummer eller e-post<input value={query} maxLength={160} onChange={event => setQuery(event.target.value)}/></label>
      <button className="primary" disabled={pending !== null}>{pending === "search" ? "Söker…" : "Sök signerade avtal"}</button>
    </form>
    {error && <p role="alert">{error}</p>}
    <div role={pending || result ? "status" : undefined} aria-live="polite" aria-atomic="true">
      {pending === "search" ? "Söker signerade avtal…" : pending === "more" ? "Hämtar fler signerade avtal…"
        : result && <p>{result.query ? `Resultat för ”${result.query}”` : "Signerade avtal i registret"}</p>}
    </div>
    {result && result.items.length === 0 && <p>Inga signerade avtal matchar sökningen.</p>}
    {result?.items.map(row => {
      const finalizedAt = row.finalized_at ? new Date(row.finalized_at) : null;
      const metadata = [row.company, finalizedAt && Number.isFinite(finalizedAt.getTime())
        ? finalizedAt.toLocaleString("sv-SE", {timeZone: "Europe/Stockholm"}) : null].filter(Boolean).join(" · ");
      return <article className="list-row" key={row.id}>
        <div className="grow">
          <strong>{row.title}</strong>
          {metadata && <p>{metadata}</p>}
          {row.signers?.map((signer, index) => {
            const summary = [signer?.name, signer?.email, signer?.company, signer?.registrationNumber].filter(Boolean).join(" · ");
            return summary && <small key={index}>{summary}</small>;
          })}
        </div>
        {onOpen && <button className="secondary" aria-label={`Öppna avtal ${row.title}`} onClick={() => onOpen(row.id)}>Öppna avtal</button>}
      </article>;
    })}
    {result?.nextCursor && <button className="secondary" disabled={pending !== null} onClick={() => void search(true)}>Visa fler signerade avtal</button>}
  </section>;
}
export function DocumentTariffAdmin({orgId=null}:{orgId?:string|null}){const [state,setState]=useState<any>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);async function load(){const r=await bounded(supabase.rpc('al_admin_document_tariff',{p_org:orgId}));if(r.error)throw r.error;setState(r.data);}React.useEffect(()=>{load().catch(e=>setError(displayError(e)));},[orgId]);return <section className="company-commercial"><h3>{orgId?'Pris per signerad PDF':'Generellt dokumentpris på hemsidan'}</h3>{error&&<p role="alert">{error}</p>}<p>{orgId?'Bolagets eget pris ersätter det generella priset.':'Sparade ändringar visas automatiskt på hemsidans prissida och används för bolag utan eget pris.'} Pris per PDF plus tillägg för signerare utöver inkluderat antal. Sparade prisversioner ändrar inte skickade ärenden. Belopp exkl. moms.</p><button className="secondary" disabled={busy} onClick={async()=>{setBusy(true);setError('');try{await load();}catch(e){setError(displayError(e));}finally{setBusy(false);}}}>Hämta sparat dokumentpris</button><fieldset disabled={busy||!state}><legend>Dokumentpris</legend><form key={state?.tariff?.id??orgId} onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);setError('');try{const ore=(v:FormDataEntryValue|null)=>{const s=String(v).replace(',','.');if(!/^\d+(\.\d{1,2})?$/.test(s))throw Error('INVALID_PRICE');return Math.round(Number(s)*100);};const r=await bounded(supabase.rpc('al_admin_document_tariff',{p_org:orgId,p_payload:{version:state?.tariff?.version??0,documentOre:ore(f.get('base')),includedSigners:Number(f.get('included')),extraSignerOre:ore(f.get('extra')),reason:f.get('reason')}}));if(r.error)throw r.error;await load();}catch(err){setError(displayError(err));}finally{setBusy(false);}}}><label>Dokumentpris i kronor<input name="base" inputMode="decimal" required defaultValue={state?.tariff?String(state.tariff.document_ore/100):''}/></label><label>Inkluderade signerare<input name="included" type="number" required min={1} max={50} defaultValue={state?.tariff?.included_signers??1}/></label><label>Tillägg per extra signerare i kronor<input name="extra" inputMode="decimal" required defaultValue={state?.tariff?String(state.tariff.extra_signer_ore/100):''}/></label><label>Anledning<textarea name="reason" required minLength={10} maxLength={500}/></label><button className="primary" disabled={busy}>Spara dokumentpris</button></form></fieldset><h4>Registrerade dokumentkostnader</h4>{state?.charges?.map((c:any)=><p key={c.id}>{c.document_id} · {c.signers} signerare · {(c.amount_ore/100).toFixed(2)} kr · {c.status==='blocked_provider'?'Väntar på betalningsanslutning':c.status}</p>)}</section>;}
type PriceReviewProps={orgId:string;envelopeId:string;generation:number;documentIds:string[];recipientIds:string[];onAccept:(hash:string)=>void;autoLoad:boolean};
export function PriceReview(props:PriceReviewProps){
 return <VersionPriceReview key={[props.orgId,props.envelopeId,props.generation,...props.documentIds,'recipients',...props.recipientIds].join(':')} {...props}/>;
}
type ReviewSummary = {
  title: string;
  message: string;
  sequential: boolean;
  expiresDays: number;
  documents: { id: string; name: string }[];
  recipients: { id: string; name: string; email: string; method: string }[];
  fields: { id: string; label: string; documentId: string; recipientId: string; page: number; required: boolean }[];
};
function ReviewedAgreement({ review }: { review: ReviewSummary }) {
  return <section aria-label="Utskicksunderlag">
    <h3>Utskicksunderlag</h3>
    <p>{review.title} · Giltigt i {review.expiresDays} dagar efter utskick</p>
    {review.message && <p>{review.message}</p>}
    <h4>Dokument</h4>
    <ul>{review.documents.map(doc => <li key={doc.id}>{doc.name}
      {review.fields.some(field => field.documentId === doc.id) && <ul>
        {review.fields.filter(field => field.documentId === doc.id).map(field =>
          <li key={field.id}>{field.label} · Sida {field.page + 1} · {review.recipients.find(recipient => recipient.id === field.recipientId)?.name}
            {field.required && ' · Obligatoriskt'}</li>)}
      </ul>}
    </li>)}</ul>
    <h4>Mottagare{review.sequential && ' i signeringsordning'}</h4>
    <ol>{review.recipients.map(recipient => <li key={recipient.id}>
      {recipient.name} · {recipient.email} · {recipient.method === 'email_approval' ? 'Godkännande via e-post' : recipient.method}
    </li>)}</ol>
  </section>;
}
function VersionPriceReview({orgId,envelopeId,generation,documentIds,recipientIds,onAccept,autoLoad}:PriceReviewProps){
 const [quote,setQuote]=useState<{hash:string;documents:number;signers:number;unitOre:number;totalOre:number;includedDocuments?:number;includedDocumentUnitOre?:number;complimentary?:boolean;review?:ReviewSummary}|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const request=React.useRef(0);
 async function load(){
  const id=++request.current;
  setBusy(true);setError('');onAccept('');setQuote(null);
  try{
   const next=await envelopeApi(orgId,envelopeId,'quote');
   if(id!==request.current)return;
   const same=(a:string[],b:string[])=>a.length===b.length&&a.every((value,i)=>value===b[i]);
   if((next.generation!==undefined&&next.generation!==generation)||
      (Array.isArray(next.documentIds)&&!same(documentIds.toSorted(),next.documentIds))||
      (Array.isArray(next.recipientIds)&&!same(recipientIds,next.recipientIds)))throw Error('VERSION_CONFLICT');
   setQuote(next);
   if(next.complimentary===true)onAccept(next.hash);
  }catch(e){if(id===request.current)setError(displayError(e));}
  finally{if(id===request.current)setBusy(false);}
 }
 React.useEffect(()=>{
   onAccept('');
   if(autoLoad)void load();
   else {
    setBusy(false);
    setQuote(null);
    setError('');
   }
   return ()=>{request.current++;};
 },[autoLoad]);
 if(quote?.complimentary)return <div>
  {quote.review && <ReviewedAgreement review={quote.review} />}
  <p>Signering ingår utan kostnad.</p>
  <button type="button" className="secondary" disabled={busy||!autoLoad} onClick={()=>void load()}>Uppdatera utskicksunderlaget</button>
 </div>;
 return <section className="panel detail-panel">
  <h3>Kostnad för signering</h3>
  {error&&<p role="alert">{error}</p>}
  <button type="button" className="secondary" disabled={busy||!autoLoad} onClick={()=>void load()}>Hämta aktuellt signeringspris</button>
  {quote&&<>{quote.review && <ReviewedAgreement review={quote.review} />}<p>{quote.documents} PDF · {quote.signers} signerare{quote.includedDocuments ? <> · {quote.includedDocuments} ingår i paketet{Boolean(quote.includedDocumentUnitOre) && <> med {(quote.includedDocumentUnitOre!/100).toFixed(2)} kr för extra signerare per inkluderad PDF</>}{quote.documents > quote.includedDocuments && <> · {(quote.unitOre/100).toFixed(2)} kr per övrig PDF</>}</> : <> · {(quote.unitOre/100).toFixed(2)} kr per PDF</>}. Totalt {(quote.totalOre/100).toFixed(2)} kr exkl. moms.</p>
  <p>Kostnaden registreras först när alla har signerat och dokumentet är färdigställt.</p>
  <label><input type="checkbox" key={quote.hash} onChange={e=>onAccept(e.target.checked?quote.hash:'')}/>Jag godkänner priset för detta utskick</label></>}
 </section>;
}
export function ComplimentarySigning({orgId}:{orgId:string}){
 const [enabled,setEnabled]=useState<boolean|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 async function load(){
  const {data,error}=await bounded(supabase.rpc('al_admin_complimentary_signing',{p_org:orgId}));
  if(error)throw error;
  setEnabled(data);
 }
 React.useEffect(()=>{void load().catch(e=>setError(displayError(e)));},[orgId]);
 return <section className="company-commercial">
  <h3>Kostnadsfri signering</h3>
  {error&&<p role="alert">{error}</p>}
  {enabled===null?<button className="secondary" type="button" onClick={()=>void load().catch(e=>setError(displayError(e)))}>Hämta signeringstillgång</button>:
  <form onSubmit={async event=>{
   event.preventDefault();
   const reason=new FormData(event.currentTarget).get('reason');
   setBusy(true);setError('');
   try{
    const {data,error}=await bounded(supabase.rpc('al_admin_complimentary_signing',{p_org:orgId,p_enabled:!enabled,p_reason:reason}));
    if(error)throw error;
    setEnabled(data);
   }catch(e){setError(displayError(e));}finally{setBusy(false);}
  }}>
   <p>{enabled?'Företaget har kostnadsfri signering.':'Företagets ordinarie signeringspris gäller.'}</p>
   <p>Kund-API:t kräver en aktiv betald period även när signeringen i webben ingår utan kostnad.</p>
   <label>Anledning till ändrad signeringstillgång<input name="reason" required minLength={10} maxLength={500}/></label>
   <button type="submit" className="secondary" disabled={busy}>{enabled?'Ta bort kostnadsfri signering':'Ge kostnadsfri signering'}</button>
  </form>}
 </section>;
}
export function RecipientCompany({orgId,envelopeId,recipient,onSaved}:{orgId:string;envelopeId:string;recipient:any;onSaved:()=>void}){const [error,setError]=useState(''),[busy,setBusy]=useState(false);return <details><summary>Företagsuppgifter för {recipient.name}</summary>{error&&<p role="alert">{error}</p>}<form onSubmit={async e=>{e.preventDefault();const f=new FormData(e.currentTarget);setBusy(true);try{await envelopeApi(orgId,envelopeId,'party',{recipientId:recipient.id,companyName:f.get('company'),registrationNumber:String(f.get('number')??'').replace(/[- ]/g,'')});onSaved();}catch(err){setError(displayError(err));}finally{setBusy(false);}}}><label>Företagsnamn<input name="company" maxLength={120} defaultValue={recipient.company_name??''}/></label><label>Organisationsnummer<input name="number" maxLength={11} pattern="[0-9 -]*" defaultValue={recipient.registration_number??''}/></label><button className="secondary" disabled={busy}>Spara mottagarens företag</button></form></details>;}
