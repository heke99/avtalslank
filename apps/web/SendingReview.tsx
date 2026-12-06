import React, {useEffect, useRef, useState} from "react";
import {normalizeOrganizationNumber} from "../../packages/accounts/src/index";
import {displayError} from "./client";
import {envelopeApi} from "./SigningPreparation";

type PriceReviewProps={orgId:string;envelopeId:string;generation:number;documentIds:string[];recipientIds:string[];onAccept:(hash:string)=>void;autoLoad:boolean};
export function PriceReview(props:PriceReviewProps){
 return <VersionPriceReview key={JSON.stringify([props.orgId,props.envelopeId,props.generation,props.documentIds.toSorted(),props.recipientIds])} {...props}/>;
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
type PriceQuote = {
  hash: string;
  generation?: number;
  documentIds?: string[];
  recipientIds?: string[];
  documents: number;
  signers: number;
  unitOre: number;
  totalOre: number;
  includedDocuments?: number;
  includedDocumentUnitOre?: number;
  complimentary?: boolean;
  review?: ReviewSummary;
};

const amount = new Intl.NumberFormat("sv-SE", {style: "currency", currency: "SEK"});
const isCount = (value: number) => Number.isSafeInteger(value) && value >= 0;
const same = (left: string[], right: string[]) =>
  left.length === right.length && left.every((value, index) => value === right[index]);

function validQuote(quote: PriceQuote) {
  if (typeof quote?.hash !== "string" || !quote.hash.trim() || !isCount(quote.totalOre)) return false;
  const review = quote.review;
  if (review && (typeof review.title !== "string" || !Number.isInteger(review.expiresDays)
    || !Array.isArray(review.documents) || !review.documents.every(doc => typeof doc?.id === "string" && typeof doc.name === "string")
    || !Array.isArray(review.recipients) || !review.recipients.every(recipient => typeof recipient?.id === "string"
      && typeof recipient.name === "string" && typeof recipient.email === "string" && typeof recipient.method === "string")
    || !Array.isArray(review.fields) || !review.fields.every(field => typeof field?.id === "string"
      && typeof field.label === "string" && Number.isInteger(field.page)))) return false;
  if (quote.complimentary === true) return quote.totalOre === 0;
  return [quote.documents, quote.signers, quote.unitOre, quote.includedDocumentUnitOre ?? 0].every(isCount)
    && isCount(quote.includedDocuments ?? 0) && (quote.includedDocuments ?? 0) <= quote.documents;
}

function VersionPriceReview({orgId,envelopeId,generation,documentIds,recipientIds,onAccept,autoLoad}:PriceReviewProps){
 const [quote,setQuote]=useState<PriceQuote|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 const request=useRef(0);
 const pending=useRef(false);
 async function load(){
  if(!autoLoad || pending.current) return;
  pending.current=true;
  const id=++request.current;
  setBusy(true);setError('');onAccept('');setQuote(null);
  try{
   const next=await envelopeApi(orgId,envelopeId,'quote');
   if(id!==request.current)return;
   if(!validQuote(next)) throw Error('INVALID_RESPONSE');
   if((next.generation!==undefined&&next.generation!==generation)||
      (next.documentIds!==undefined&&(!Array.isArray(next.documentIds)||!same(documentIds.toSorted(),next.documentIds)))||
      (next.recipientIds!==undefined&&(!Array.isArray(next.recipientIds)||!same(recipientIds,next.recipientIds))))throw Error('VERSION_CONFLICT');
   setQuote(next);
   if(next.complimentary===true)onAccept(next.hash);
  }catch(e){if(id===request.current)setError(displayError(e));}
  finally{if(id===request.current){pending.current=false;setBusy(false);}}
 }
 useEffect(()=>{
   pending.current=false;
   onAccept('');
   if(autoLoad)void load();
   else {
    setBusy(false);
    setQuote(null);
    setError('');
   }
   return ()=>{request.current++;pending.current=false;};
 },[autoLoad]);
 if(!autoLoad) return null;
 if(quote?.complimentary)return <div>
  {quote.review && <ReviewedAgreement review={quote.review} />}
  <p>Signering ingår utan kostnad.</p>
  <button type="button" className="secondary" disabled={busy||!autoLoad} onClick={()=>void load()}>Uppdatera utskicksunderlaget</button>
 </div>;
 return <section className="panel detail-panel">
  <h3>Kostnad för signering</h3>
  {error&&<p role="alert">{error}</p>}
  {busy&&<p aria-live="polite">Hämtar aktuellt signeringspris…</p>}
  <button type="button" className="secondary" disabled={busy||!autoLoad} onClick={()=>void load()}>Hämta aktuellt signeringspris</button>
  {quote&&<>{quote.review && <ReviewedAgreement review={quote.review} />}<p>{quote.documents} PDF · {quote.signers} signerare{quote.includedDocuments ? <> · {quote.includedDocuments} ingår i paketet{Boolean(quote.includedDocumentUnitOre) && <> med {amount.format(quote.includedDocumentUnitOre!/100)} för extra signerare per inkluderad PDF</>}{quote.documents > quote.includedDocuments && <> · {amount.format(quote.unitOre/100)} per övrig PDF</>}</> : <> · {amount.format(quote.unitOre/100)} per PDF</>}. Totalt {amount.format(quote.totalOre/100)} exkl. moms.</p>
  <p>Kostnaden registreras först när alla har signerat och dokumentet är färdigställt.</p>
  <label><input type="checkbox" key={quote.hash} onChange={e=>onAccept(e.target.checked?quote.hash:'')}/>Jag godkänner priset för detta utskick</label></>}
 </section>;
}
type CompanyDetails = {companyName: string; registrationNumber: string};
type RecipientCompanyProps = {
  recipient: {id: string; name: string; company_name?: string | null; registration_number?: string | null};
  disabled: boolean;
  onSave: (recipientId: string, company: CompanyDetails, confirmed: () => void) => Promise<void>;
};

export function RecipientCompany({recipient, disabled, onSave}: RecipientCompanyProps) {
  const [values, setValues] = useState<CompanyDetails>({
    companyName: recipient.company_name ?? "", registrationNumber: recipient.registration_number ?? "",
  });
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const numberInput = useRef<HTMLInputElement>(null);
  const edited = useRef(false);
  useEffect(() => {
    if (!edited.current) setValues({
      companyName: recipient.company_name ?? "", registrationNumber: recipient.registration_number ?? "",
    });
  }, [recipient.company_name, recipient.registration_number]);

  function change(update: Partial<CompanyDetails>) {
    edited.current = true;
    setValues(current => ({...current, ...update}));
    setError("");
    setSaved(false);
  }

  return <details>
    <summary>Företagsuppgifter för {recipient.name}</summary>
    {error && <p role="alert">{error}</p>}
    {saved && <p role="status">Mottagarens företagsuppgifter har sparats.</p>}
    <form onSubmit={async event => {
      event.preventDefault();
      if (disabled) return;
      setError("");
      setSaved(false);
      let registrationNumber = "";
      try {
        if (values.registrationNumber.trim()) registrationNumber = normalizeOrganizationNumber(values.registrationNumber);
      } catch {
        setError("Ange ett giltigt organisationsnummer med tio siffror.");
        numberInput.current?.focus();
        return;
      }
      const company = {companyName: values.companyName.trim(), registrationNumber};
      try {
        await onSave(recipient.id, company, () => {
          edited.current = false;
          setValues(company);
          setSaved(true);
        });
      } catch (reason) { setError(displayError(reason)); }
    }}>
      <label>Företagsnamn<input name="company" maxLength={120} disabled={disabled}
        value={values.companyName} onChange={event => change({companyName: event.target.value})}/></label>
      <label>Organisationsnummer<input name="number" maxLength={20} inputMode="numeric" ref={numberInput} disabled={disabled}
        value={values.registrationNumber} onChange={event => change({registrationNumber: event.target.value})}/></label>
      <button className="secondary" disabled={disabled}>Spara mottagarens företag</button>
    </form>
  </details>;
}
