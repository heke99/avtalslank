import {bounded} from './session';
import React,{useEffect,useState} from 'react';
import {supabase,displayError} from './client';
export const money=(ore:number)=>new Intl.NumberFormat('sv-SE',{style:'currency',currency:'SEK'}).format(ore/100);
async function rpc(action:string,org:string|null=null,payload:Record<string,unknown>={}){const r=await bounded(supabase.rpc('al_platform_commercial',{p_action:action,p_org:org,p_payload:payload}));if(r.error)throw r.error;return r.data;}
function toOre(value:FormDataEntryValue|null){const s=String(value??'').trim().replace(',','.');if(!/^\d+(\.\d{1,2})?$/.test(s))throw Error('INVALID_PRICE');return Math.round(Number(s)*100);}
const defaultTerms={name:'',description:'',model:'subscription',interval:'month',baseOre:0,documentOre:0,includedDocuments:0,userLimit:0,bindingMonths:0,noticeMonths:0,apiIncluded:false,includedSigners:1,extraSignerOre:0};
function Summary({s}:{s:any}){return <p>{money(s.baseOre)} / {s.interval==='year'?'år':'månad'} · {money(s.documentOre)} / dokument · {s.includedDocuments} dokument inkluderade · {s.userLimit||'Ej specificerat'} användare · Bindning {s.bindingMonths} mån · Uppsägning {s.noticeMonths} mån · API {s.apiIncluded?'ingår':'ingår inte'}. Extra signerare: {money(s.extraSignerOre??0)} efter {s.includedSigners??1} inkluderade. Belopp exkl. moms.</p>;}
export function CommercialAdmin(){
 const [catalog,setCatalog]=useState<any[]>([]),[overview,setOverview]=useState<any>(null),[selected,setSelected]=useState<any>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[billing,setBilling]=useState<any>(null);
 const [billingError, setBillingError] = useState("");
 const [billingLoading, setBillingLoading] = useState(false);
 const [formRevision, setFormRevision] = useState(0);
 async function loadBilling() {
   setBillingLoading(true);
   setBillingError("");
   try {
     const result = await bounded(supabase.rpc("al_platform_billing_status"));
     if (result.error) throw result.error;
     setBilling(result.data);
   } catch (error) {
     setBillingError(displayError(error));
   } finally {
     setBillingLoading(false);
   }
 }
 async function load() {
   const [c, o] = await Promise.all([rpc("catalog"), rpc("overview"), loadBilling()]);
   setCatalog(Array.isArray(c) ? c : []);
   setOverview(o);
 }
 async function run(fn:()=>Promise<void>){setBusy(true);setError('');setMessage('');try{await fn();}catch(e){setError(displayError(e));}finally{setBusy(false);}}
 useEffect(()=>{void run(load);},[]);
 const t=selected?.terms??defaultTerms;
 return <section className="commercial-admin"><h2>Plattformsöversikt</h2>{error&&<><p className="alert" role="alert">{error}</p><button className="secondary" disabled={busy} onClick={()=>run(load)}>Hämta sparade uppgifter</button></>}{message&&<p role="status">{message}</p>}<div className="commercial-metrics">{[['Arbetsytor','organizations'],['Användare','users'],['Avtal','agreements'],['Slutförda','completed'],['Betalda API-perioder','paidApi'],['Misslyckade PDF-kontroller','failedScanJobs'],['Misslyckade slutdokument','failedFinalizeJobs']].map(([label,key])=><div className="panel" key={key}><span>{label}</span><strong>{overview?.[key]??'—'}</strong></div>)}</div><section className="panel commercial-catalog"><h3>Betalningsanslutningar</h3>{billingError && <p role="alert">Betalningsanslutningarna kunde inte läsas in. {billingError} <button type="button" className="secondary" disabled={billingLoading} onClick={() => void loadBilling()}>Hämta betalningsanslutningar igen</button></p>}{billing?.connections?.map((c:any)=><p key={c.id}>{c.name} · {c.configured?'Ansluten':'Konfiguration saknas'} · {c.newPayments?'Vald för nya betalningar':'Inte vald för nya betalningar'}</p>)}{billing?.sync?.map((j:any)=><p key={j.status}>Prissynk {j.status}: {j.count}</p>)}<p>Prisändringar köas för synk. En köad ändring är inte en bekräftad uppdatering hos betalningsleverantören. Befintliga abonnemang behåller sin leverantör tills de flyttas separat.</p></section><details className="panel commercial-catalog"><summary>Priser och paket</summary><p>Belopp anges i kronor exkl. moms. Varje ändring skapar en ny version. Publicera separat när priset ska visas på prissidan. Befintliga bolagspriser ändras inte.</p><button className="secondary" disabled={busy} onClick={()=>{setSelected(null);setFormRevision(value => value + 1);setMessage('Nytt paket valt. Fyll i formuläret nedan.');}}>Nytt paket</button>{catalog.map(c=><article key={c.code}><h3>{c.terms.name} <small>({c.code}, version {c.latest})</small></h3><Summary s={c.terms}/><p>{c.active?'Aktivt':'Arkiverat'} · Publik version: {c.published??'Ingen'}</p><div className="commercial-actions"><button className="secondary" disabled={busy} onClick={()=>setSelected(c)}>Redigera {c.terms.name}</button><button className="secondary" disabled={busy||!c.active||c.published===c.latest} onClick={()=>{const reason=prompt('Anledning till publiceringen (minst 10 tecken)');if(reason)run(async()=>{await rpc('publish_price',null,{code:c.code,revision:c.revision,reason});await load();setSelected(null);setMessage('Prisversionen är publicerad.');});}}>Publicera {c.terms.name}</button><button className="secondary" disabled={busy} onClick={()=>{const reason=prompt('Anledning till ändrad paketstatus (minst 10 tecken)');if(reason)run(async()=>{await rpc('archive_price',null,{code:c.code,revision:c.revision,reason});await load();setSelected(null);});}}>{c.active?'Arkivera':'Återaktivera'} {c.terms.name}</button></div></article>)}<form key={selected?selected.code+':'+selected.revision:'new:'+formRevision} className="commercial-price-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);run(async()=>{await rpc('save_price',null,{code:f.get('code'),revision:selected?.revision??0,reason:f.get('reason'),terms:{name:f.get('name'),description:f.get('description'),model:f.get('model'),interval:f.get('interval'),baseOre:toOre(f.get('base')),documentOre:toOre(f.get('document')),includedDocuments:Number(f.get('included')),userLimit:Number(f.get('users')),bindingMonths:Number(f.get('binding')),noticeMonths:Number(f.get('notice')),apiIncluded:f.get('api')==='on',includedSigners:Number(f.get('includedSigners')),extraSignerOre:toOre(f.get('extraSigner'))}});await load();setSelected(null);setMessage('Ny prisversion sparad. Publicering görs separat.');});}}><h3>{selected?'Ny version av '+selected.terms.name:'Skapa paket'}</h3><label>Paketkod<input name="code" required pattern="[a-z][a-z0-9_-]{2,39}" readOnly={!!selected} defaultValue={selected?.code??''} placeholder="start, team, api eller egen kod"/></label><label>Paketnamn<input name="name" required minLength={2} maxLength={80} defaultValue={t.name}/></label><label>Beskrivning<textarea name="description" maxLength={500} defaultValue={t.description}/></label><label>Betalmodell<select name="model" defaultValue={t.model}><option value="subscription">Abonnemang</option><option value="per_document">Per dokument</option><option value="hybrid">Abonnemang och dokument</option></select></label><label>Prisperiod<select name="interval" defaultValue={t.interval}><option value="month">Månad</option><option value="year">År</option></select></label><label>Fast pris, kr<input name="base" required inputMode="decimal" defaultValue={(t.baseOre/100).toFixed(2)}/></label><label>Pris per dokument, kr<input name="document" required inputMode="decimal" defaultValue={(t.documentOre/100).toFixed(2)}/></label><label>Inkluderade signerare per dokument<input name="includedSigners" type="number" min={1} max={50} required defaultValue={t.includedSigners??1}/></label><label>Pris per extra signerare, kr<input name="extraSigner" inputMode="decimal" required defaultValue={((t.extraSignerOre??0)/100).toFixed(2)}/></label>{[['included','Inkluderade dokument',t.includedDocuments,100000000],['users','Användarantal (0 = ej specificerat)',t.userLimit,100000000],['binding','Bindningstid i månader',t.bindingMonths,120],['notice','Uppsägningstid i månader',t.noticeMonths,120]].map(([name,label,value,max])=><label key={String(name)}>{label}<input name={String(name)} type="number" min={0} max={Number(max)} step={1} required defaultValue={Number(value)}/></label>)}<label className="commercial-check"><input name="api" type="checkbox" defaultChecked={t.apiIncluded}/>API ingår i paketet</label><label>Anledning till prisändring<textarea name="reason" required minLength={10} maxLength={500}/></label><p>Abonnemang: dokumentpriset ska vara 0. Per dokument: det fasta priset ska vara 0. Inkluderade dokument gäller den valda kalenderperioden i svensk tid. Angivet användarantal begränsar nya och återaktiverade medlemmar. Dokumentkostnader sammanställs internt.</p><button className="primary" disabled={busy}>Spara prisversion</button></form></details></section>;
}
export function CompanyCommercial({orgId, onPaymentReversed}:{orgId:string; onPaymentReversed: () => Promise<void>}){
 const [state,setState]=useState<any>(null),[prices,setPrices]=useState<any[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [companyError, setCompanyError] = useState("");
 const [catalogError, setCatalogError] = useState("");
 async function loadCompany() {
   try {
     setState(await rpc("company", orgId));
     setCompanyError("");
   } catch (failure) {
     setCompanyError(displayError(failure));
   }
 }
 async function loadCatalog() {
   try {
     const catalog = await rpc("catalog");
     setPrices(Array.isArray(catalog) ? catalog.filter(item => item.active) : []);
     setCatalogError("");
   } catch (failure) {
     setCatalogError(displayError(failure));
   }
 }
 async function act(action: string, payload: Record<string, unknown>, onCommitted?: () => void) {
   setBusy(true);
   setError("");
   setMessage("");
   try {
     await rpc(action, orgId, payload);
     setMessage(action === "note" ? "Anteckningen sparades." : "Ändringen är sparad.");
     onCommitted?.();
     await loadCompany();
   } catch (failure) {
     setError(displayError(failure));
   } finally {
     setBusy(false);
   }
 }
 useEffect(() => { void loadCompany(); void loadCatalog(); }, [orgId]);
 return <section className="company-commercial"><h3>Prisupplägg och användning</h3>{error&&<p className="alert" role="alert">{error}</p>}{message&&<p role="status">{message}</p>}{companyError && <p role="alert">Bolagets uppgifter kunde inte hämtas. {companyError} <button type="button" className="secondary" disabled={busy} onClick={() => void loadCompany()}>Hämta bolagets uppgifter igen</button></p>}
 {catalogError && <p role="alert">Priskatalogen kunde inte hämtas. {catalogError} <button type="button" className="secondary" disabled={busy} onClick={() => void loadCatalog()}>Hämta priskatalog igen</button></p>}
 {state?.offer?<><h4>{state.offer.snapshot.name}</h4><Summary s={state.offer.snapshot}/><p>Referens: {state.offer.reference}</p></>:state && !companyError ? <p>Inget prisupplägg registrerat.</p> : null}<form key={orgId+':'+state?.offer?.revision} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);const payload:Record<string,unknown>={priceId:f.get('price'),revision:state?.offer?.revision??0,reference:f.get('reference'),reason:f.get('reason')};try{if(f.get('base'))payload.baseOre=toOre(f.get('base'));if(f.get('document'))payload.documentOre=toOre(f.get('document'));act('assign_offer',payload);}catch(err){setError(displayError(err));}}}><h4>Koppla ett prisupplägg</h4><label>Prisversion<select name="price" required><option value="">Välj paket</option>{prices.map(p=><option key={p.id} value={p.id}>{p.terms.name} · version {p.latest}</option>)}</select></label><label>Avtals- eller offertreferens<input name="reference" minLength={3} maxLength={160} required/></label><label>Bolagets fasta pris, kr (lämna tomt för paketpris)<input name="base" inputMode="decimal"/></label><label>Bolagets dokumentpris, kr (lämna tomt för paketpris)<input name="document" inputMode="decimal"/></label><label>Anledning<textarea name="reason" minLength={10} maxLength={500} required/></label><p>Detta registrerar prisvillkor. För per dokument och hybrid skapas även den signerartariff som används vid utskick. Det aktiverar ingen betalning eller API-rättighet. Tidigare versioner bevaras.</p><button className="primary" disabled={busy||!!catalogError||!!companyError||!state||!prices.length}>Spara bolagets prisupplägg</button></form><details><summary>Prishistorik, betalningar och användning</summary>{state?.history?.map((h:any)=><article key={h.id}><strong>{h.reference}</strong><Summary s={h.snapshot}/><small>{new Date(h.created_at).toLocaleString('sv-SE')}</small></article>)}<h4>Bekräftade betalreferenser</h4>{state?.payments?.map((p:any)=><p key={p.reference}>{p.reference} · period till {new Date(p.paid_until).toLocaleString('sv-SE')} {p.reversed_at?<strong>Återförd</strong>:<button className="secondary danger-button" disabled={busy} onClick={async()=>{const reason=prompt('Markera betalreferensen som återförd? Detta återbetalar inga pengar hos leverantören. Ange anledning (minst 10 tecken).');if(!reason)return;setBusy(true);setError('');try{const r=await bounded(supabase.rpc('al_reverse_recorded_payment',{p_reference:p.reference,p_reason:reason}));if(r.error)throw r.error;setMessage('Betalreferensen är återförd i åtkomstkontrollen. Ingen extern återbetalning har gjorts.');await Promise.all([loadCompany(),onPaymentReversed()]);}catch(e){setError(displayError(e));}finally{setBusy(false);}}}>Markera referensen som återförd</button>}</p>)}<h4>Registrerad användning</h4>{state?.usage?.map((u:any)=><p key={u.kind}>{u.kind}: {u.quantity}</p>)}</details><h3>Arbetsytans namn</h3><form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);act('rename_company',{name:f.get('name'),reason:f.get('reason')});}}><label>Nytt visningsnamn<input name="name" required minLength={2} maxLength={120}/></label><label>Anledning<textarea name="reason" required minLength={10} maxLength={500}/></label><p>Organisationsnummer och signerade avtal ändras inte. Läs in bolagslistan igen för att se det nya namnet.</p><button className="secondary" disabled={busy}>Spara arbetsytans namn</button></form><h3>Interna supportanteckningar</h3><form onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const f=new FormData(form);void act('note',{body:f.get('body'),reason:f.get('reason')},()=>form.reset());}}><label>Anteckning<textarea name="body" required maxLength={2000}/></label><label>Anledning<textarea name="reason" required minLength={10} maxLength={500}/></label><p>Skriv inte lösenord, API-nycklar eller personnummer här.</p><button className="secondary" disabled={busy}>Spara anteckning</button></form>{state?.notes?.map((n:any,i:number)=><p key={i}>{n.body} · {new Date(n.created_at).toLocaleString('sv-SE')}</p>)}</section>;
}
export function MyCommercial({orgId}:{orgId:string}){return <OrganizationCommercial key={orgId} orgId={orgId}/>;}
function OrganizationCommercial({orgId}:{orgId:string}){const [offer,setOffer]=useState<any>(null),[error,setError]=useState('');useEffect(()=>{let active=true;bounded(supabase.rpc('al_my_commercial',{p_org:orgId})).then(r=>{if(r.error)throw r.error;if(active)setOffer(r.data?.snapshot?r.data:null);}).catch(e=>{if(active)setError(displayError(e));});return()=>{active=false;};},[orgId]);return error?<p role="alert">Prisupplägget kunde inte hämtas: {error}</p>:offer?<section className="panel detail-panel"><h2>Arbetsytans prisupplägg</h2><strong>{offer.snapshot.name}</strong><Summary s={offer.snapshot}/><p>Referens: {offer.reference}. Betalstatus hanteras separat.</p></section>:null;}
