import React, { useEffect, useRef, useState } from "react";
import { moveField, validateTemplateFields } from "../../packages/editor/src/index";
import type { TemplateField } from "../../packages/domain/src/index";
import { sha256Hex } from "../../packages/crypto/src/hash";
import { displayError, rpc, supabase } from "./client";
import { bounded } from "./deadline";
import { PdfFieldPage, fieldOverlay, fieldPosition, type PageGeometry } from "./PdfFieldPage";

export type PdfTemplate = { id: string; version: number; name: string; fields: TemplateField[]; pdf_path: string };

const ignoreGeometry = () => {};

export type CreatePdfDraft = (name: string, pdf: File, requestId: string, onDraftCreated: (retry: () => Promise<void>) => void, isActive: () => boolean) => Promise<void>;

export function PdfTemplateEditor({orgId, template, useTemplate, onSaved, onCreate, onDirty}: {
  orgId: string;
  template?: PdfTemplate;
  useTemplate: boolean;
  onSaved: (template: PdfTemplate) => void;
  onCreate: CreatePdfDraft;
  onDirty: (dirty: boolean) => void;
}) {
  const active = useRef(true);
  const submitting = useRef(false);
  const fileVersion = useRef(0);
  const draftRequest = useRef<{ title: string; id: string } | undefined>(undefined);
  const pendingSource = useRef<{ file: Blob; path: string } | undefined>(undefined);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; fileVersion.current++; };
  }, []);
  const [name,setName]=useState(template?.name??"");
  const [fields,setFields]=useState<TemplateField[]>(template?.fields??[]);
  const [source,setSource]=useState<Blob>();
  const [pageCount,setPageCount]=useState(0);
  const [page,setPage]=useState(0);
  const [geometry,setGeometry]=useState<PageGeometry>();
  const [selected,setSelected]=useState("");
  const [values,setValues]=useState<Record<string,string>>({});
  const [uploadedPath,setUploadedPath]=useState(template?.pdf_path);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(Boolean(template));
  const [busy,setBusy]=useState(false);
  const [progress,setProgress]=useState("");
  const [retryUpload, setRetryUpload] = useState<() => Promise<void>>();
  const [fieldError, setFieldError] = useState<{ id: string; message: string }>();
  const [downloadAttempt, setDownloadAttempt] = useState(0);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [replacementFailed, setReplacementFailed] = useState(false);
  const [replacement, setReplacement] = useState<{ file: File; pageCount: number }>();
  useEffect(() => {
    if (busy || !fieldError) return;
    const index = fields.findIndex(field => field.id === fieldError.id);
    document.getElementById(`pdf-template-value-${index}`)?.focus();
  }, [busy, fieldError, fields]);
  const activeField=fields.find(field=>field.id===selected&&field.page===page);

  const dirty = name !== (template?.name ?? "") || JSON.stringify(fields) !== JSON.stringify(template?.fields ?? []) ||
    (!template && !!source) || Boolean(replacement || retryUpload) || busy || Object.values(values).some(Boolean);
  useEffect(() => {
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
  }, [dirty, onDirty]);

  async function validatePdf(pdf: Blob) {
    if (!pdf.size) throw Error("INVALID_PDF");
    if(pdf.size>10485760)throw Error("DOCUMENT_TOO_LARGE");
    const [{PDFDocument}, bytes] = await Promise.all([import("pdf-lib"), bounded(pdf.arrayBuffer())]);
    let count:number;
    try{count=(await PDFDocument.load(bytes)).getPageCount();}
    catch{throw Error("INVALID_PDF");}
    if(count<1||count>100)throw Error("INVALID_PDF");
    return count;
  }

  useEffect(()=>{
    if(!template)return;
    let active=true;
    setLoading(true);
    setError("");
    setDownloadFailed(false);
    async function load(){
      const {data,error}=await bounded(supabase.storage.from("al-documents").download(template!.pdf_path));
      if(error)throw error;
      const count=await validatePdf(data);
      if(active){setSource(data);setPageCount(count);}
    }
    void load().catch(e=>{if(active){setDownloadFailed(true);setError(displayError(e));}}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[template?.pdf_path, downloadAttempt]);

  function changeField(id:string, patch:Partial<TemplateField>){
    setFields(current=>current.map(field=>field.id===id?{...field,...patch}:field));
  }

  async function applyTemplate(pdf: Blob){
    setProgress("Förbereder ifylld PDF…");
    const {finalPdf}=await import("../../packages/signing/src/index");
    const original=new Uint8Array(await bounded(pdf.arrayBuffer()));
    if (!active.current) return;
    const documentId=crypto.randomUUID(), recipientId=crypto.randomUUID();
    const renderValues: Record<string, string> = {};
    const renderFields = new Map<string, TemplateField>();
    const signingFields=fields.map(field => {
      const renderId = crypto.randomUUID();
      renderValues[renderId] = Object.hasOwn(values, field.id) ? values[field.id] : "";
      renderFields.set(renderId, field);
      const { label, type, required, page, x, y, width, height } = field;
      return { id: renderId, label, type, required, page, x, y, width, height, documentId, recipientId };
    });
    let result: Awaited<ReturnType<typeof finalPdf>>;
    try {
      result = await finalPdf(original, await sha256Hex(original), signingFields, renderValues, documentId);
    } catch (error) {
      if (error instanceof Error && "fieldId" in error && typeof error.fieldId === "string") {
        const field = renderFields.get(error.fieldId);
        if (field) {
          setFieldError({ id: field.id, message: displayError(error) });
          if (page !== field.page) setGeometry(undefined);
          setPage(field.page);

          return;
        }
      }
      throw error;
    }
    if (result.bytes.byteLength > 10485760) throw Error("DOCUMENT_TOO_LARGE");
    const safeName=name.trim().replace(/[^\p{L}\p{N}_.-]+/gu,"_").slice(0,110);
    if (!active.current) return;
    const title = name.trim();
    if (draftRequest.current?.title !== title) draftRequest.current = { title, id: crypto.randomUUID() };
    setProgress("Skapar avtal och laddar upp PDF…");
    await onCreate(title,new File([new Uint8Array(result.bytes)],(safeName || "avtal")+".pdf",{type:"application/pdf"}), draftRequest.current.id,
      retry => { if (active.current) setRetryUpload(() => retry); }, () => active.current);
  }

  async function save(pdf:Blob){
    setProgress("Kontrollerar mallens PDF…");
    const previous = pendingSource.current?.file === pdf ? pendingSource.current : undefined;
    const path = uploadedPath ?? previous?.path ?? orgId+"/templates/"+crypto.randomUUID()+".pdf";
    const request = { p_org: orgId, p_path: path, p_sha256: await sha256Hex(new Uint8Array(await bounded(pdf.arrayBuffer()))), p_byte_size: pdf.size };
    if (!active.current) return;
    let scan: string | undefined;
    if (previous && !uploadedPath) {
      try { scan = await rpc<string>("al_request_template_scan", request); }
      catch (reason) { if ((reason as Error).message !== "UPLOAD_NOT_FOUND") throw reason; }
    }
    if (!uploadedPath && scan === undefined) {
      if (!active.current) return;
      setProgress("Laddar upp mallens PDF…");
      pendingSource.current = { file: pdf, path };
      const {error}=await bounded(supabase.storage.from("al-documents").upload(path,pdf,{contentType:"application/pdf",upsert:false}));
      if(error)throw error;
    }
    if (!active.current) return;
    setUploadedPath(path);
    setProgress("Väntar på dokumentkontroll…");
    scan ??= await rpc<string>("al_request_template_scan", request);
    for (let attempt = 0; active.current && (scan === "pending" || scan === "running") && attempt < 30; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (!active.current) return;
      scan = await rpc<string>("al_request_template_scan", request);
    }
    if (!active.current) return;
    if (scan === "rejected") throw Error("TEMPLATE_SCAN_REJECTED");
    if (scan !== "ready") throw Error("DOCUMENT_SCAN_REQUIRED");
    setProgress("Sparar mallens fält…");
    const saved = await rpc<PdfTemplate>("al_save_pdf_template",{p_org:orgId,p_name:name.trim(),p_fields:fields,p_path:path,p_id:template?.id??null,p_version:template?.version??null});
    if (!saved?.id || saved.pdf_path !== path || !Number.isInteger(saved.version)) throw Error("INVALID_RESPONSE");
    if (active.current) onSaved(saved);
  }

  function useReplacement(file: File, count: number) {
    setSource(file);
    setPageCount(count);
    setPage(0);
    setFields([]);
    setSelected("");
    setUploadedPath(undefined);
    pendingSource.current = undefined;
    setGeometry(undefined);
    setReplacement(undefined);
    if (!name.trim()) setName(file.name.replace(/\.pdf$/i, "").trim().slice(0, 160));
  }

  return <form className="pdf-template-form" onSubmit={async event=>{
    event.preventDefault();
    if(!source||submitting.current||loading||replacement||replacementFailed)return;
    submitting.current=true;
    setBusy(true);setError("");setFieldError(undefined);
    try{
      if (retryUpload) { setProgress("Återupptar uppladdningen…"); await retryUpload(); return; }
      if (name.trim().length < 2) throw Error("TEMPLATE_NAME_REQUIRED");
      validateTemplateFields(fields, pageCount);
      if(useTemplate)await applyTemplate(source);
      else await save(source);
    }catch(e){setError(displayError(e));}
    finally{submitting.current=false;setBusy(false);setProgress("");}
  }}>
    <label>{useTemplate?"Avtalets namn":"Mallnamn"}<input value={name} disabled={busy || !!retryUpload} onChange={event=>setName(event.target.value)} required minLength={2} maxLength={160}/></label>
    {!template&&<label>Mallens PDF<input type="file" accept=".pdf,application/pdf" disabled={busy} onChange={async event=>{
      const file=event.target.files?.[0];
      event.target.value = "";
      if(!file || submitting.current)return;
      const attempt = ++fileVersion.current;
      setError("");setReplacement(undefined);setReplacementFailed(false);setLoading(true);
      try{
        const count=await validatePdf(file);
        if (attempt !== fileVersion.current) return;
        if (fields.length) setReplacement({ file, pageCount: count });
        else useReplacement(file, count);
      } catch (reason) {
        if (attempt === fileVersion.current) {setError(displayError(reason)); setReplacementFailed(Boolean(source));}
      } finally {
        if (attempt === fileVersion.current) setLoading(false);
      }
    }}/></label>}
    {!template && source instanceof File && <p>Aktiv PDF: {source.name}</p>}
    {loading&&<p role="status">Öppnar mallens PDF…</p>}
    {busy && progress && <p aria-live="polite">{progress}</p>}
    {error&&<p className="alert" role="alert">{error}</p>}
    {retryUpload && <p role="status">Utkastet är skapat. Försök igen för att slutföra uppladdningen till samma avtal.</p>}
    {downloadFailed && <button type="button" className="secondary" onClick={() => setDownloadAttempt(current => current + 1)}>Försök hämta PDF igen</button>}
    {replacementFailed && <button type="button" className="secondary" onClick={() => {
      setReplacementFailed(false);
      setError("");
    }}>Behåll nuvarande PDF efter filfel</button>}
    {replacement && <div role="status">
      <p>Byte till {replacement.file.name} tar bort {fields.length} placerade fält.</p>
      <PdfFieldPage source={replacement.file} page={0} onRendered={ignoreGeometry} />
      <button type="button" className="secondary" onClick={() => setReplacement(undefined)}>Behåll nuvarande PDF och fält</button>
      <button type="button" className="secondary" onClick={() => useReplacement(replacement.file, replacement.pageCount)}>Byt PDF och ta bort fälten</button>
    </div>}
    {source&&<>
      <div className="field-preview-controls">
        <label>PDF-sida<select aria-label="Mallens PDF-sida" value={page} disabled={busy || Boolean(retryUpload)} onChange={event=>{setGeometry(undefined);setPage(Number(event.target.value));}}>
          {Array.from({length:pageCount},(_,index)=><option key={index} value={index}>Sida {index+1}</option>)}
        </select></label>
        {!useTemplate && fields.length > 0 && <label>Välj placerat mallfält
          <select value={selected} disabled={busy || loading || Boolean(replacement)} onChange={event => {
            const field = fields.find(item => item.id === event.target.value);
            setSelected(field?.id ?? "");
            if (field && field.page !== page) {setGeometry(undefined); setPage(field.page);}
          }}>
            <option value="">Välj fält</option>
            {fields.map((field,index) => <option key={field.id} value={field.id}>{field.label || `Fält ${index+1}`} · sida {field.page+1}</option>)}
          </select>
        </label>}
        {!useTemplate&&<button type="button" className="secondary" disabled={busy||loading||Boolean(replacement)||replacementFailed||fields.length>=200} onClick={()=>{
          const id=crypto.randomUUID();
          setFields(current=>[...current,{id,label:"Fält "+(current.length+1),required:true,type:"text",recipientRole:"Avsändare",page,x:0.1,y:0.1,width:0.3,height:0.05}]);
          setSelected(id);
        }}>Lägg till fält</button>}
      </div>
      {!useTemplate&&<p>Välj ett fält och klicka på PDF:en för att placera det.</p>}
      <div className={"field-canvas"+(!useTemplate&&activeField?" can-place":"")} role={useTemplate ? undefined : "group"}
        aria-label={useTemplate ? undefined : "Positionsyta för valt mallfält"}
        tabIndex={useTemplate ? undefined : 0}
        onKeyDown={event => {
          if (busy || loading || replacement || replacementFailed || !activeField || event.target !== event.currentTarget) return;
          const movement = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
            event.key as "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown"
          ];
          if (!movement) return;
          event.preventDefault();
          const scale = event.shiftKey ? 0.05 : 0.01;
          changeField(activeField.id, moveField(activeField, movement[0] * scale, movement[1] * scale));
        }}
        onClick={event=>{
        if(useTemplate||busy||loading||replacement||replacementFailed||!activeField||!geometry||!(event.target instanceof HTMLCanvasElement))return;
        const rect=event.target.getBoundingClientRect();
        changeField(activeField.id,fieldPosition(activeField,geometry,(event.clientX-rect.left)/rect.width,(event.clientY-rect.top)/rect.height));
      }}>
        <PdfFieldPage source={source} page={page} onRendered={setGeometry}/>
        {geometry&&fields.filter(field=>field.page===page).map(field=>{
          const entered = Object.hasOwn(values, field.id) ? values[field.id] : "";
          const shown = useTemplate ? entered : field.label;
          if (useTemplate && !shown?.trim()) return null;
          return useTemplate
            ? <span key={field.id} className="placed-field" style={fieldOverlay(field,geometry)}>{shown}</span>
            : <button key={field.id} type="button" className={"placed-field"+(field.id===selected?" selected":"")} style={fieldOverlay(field,geometry)} aria-pressed={field.id===selected} disabled={busy || loading || Boolean(replacement) || replacementFailed} onClick={()=>setSelected(field.id)}>{shown}</button>;
        })}
      </div>
      {!useTemplate&&activeField&&<fieldset className="operation-form" disabled={busy || loading || Boolean(replacement) || replacementFailed}>
        <legend>Valt fält</legend>
        <label>Fältnamn<input required maxLength={120} value={activeField.label} onChange={event=>changeField(activeField.id,{label:event.target.value})}/></label>
        <label>Flytta fält till sida<select value={activeField.page} disabled={busy} onChange={event => {
          const destination = Number(event.target.value);
          changeField(activeField.id, { page: destination });
          setGeometry(undefined);
          setPage(destination);
        }}>
          {Array.from({ length: pageCount }, (_, index) => <option key={index} value={index}>Sida {index + 1}</option>)}
        </select></label>
        <label>Typ<select value={activeField.type} onChange={event=>changeField(activeField.id,{type:event.target.value as "text"|"date"})}><option value="text">Text</option><option value="date">Datum</option></select></label>
        <label>Bredd (%)<input type="number" inputMode="numeric" min={1} max={100} value={Math.round(activeField.width*100)} onChange={event=>{
          const width=Math.max(0.01,Math.min(1,Number(event.target.value)/100));
          changeField(activeField.id,{width,x:Math.min(activeField.x,Math.round((1-width)*100)/100)});
        }}/></label>
        <label className="checkbox"><input type="checkbox" checked={activeField.required} onChange={event=>changeField(activeField.id,{required:event.target.checked})}/>Obligatoriskt</label>
        <button type="button" className="secondary" onClick={()=>{setFields(current=>current.filter(field=>field.id!==selected));setSelected("");}}>Ta bort fält</button>
      </fieldset>}
      {useTemplate&&fields.map((field,index)=><div key={field.id}><label>{field.label} · sida {field.page + 1}
        <input type={field.type==="date"?"date":"text"} maxLength={500} required={field.required} disabled={busy || !!retryUpload}
          id={`pdf-template-value-${index}`} aria-invalid={fieldError?.id === field.id || undefined}
          aria-describedby={fieldError?.id === field.id ? `pdf-template-error-${index}` : undefined}
          value={Object.hasOwn(values, field.id) ? values[field.id] : ""} onFocus={() => {
            if (page !== field.page) { setGeometry(undefined); setPage(field.page); }
          }} onChange={event=>{
            if (fieldError?.id === field.id) setFieldError(undefined);
            setValues(current=>({...current,[field.id]:event.target.value}));
          }}/>
        </label>
        {fieldError?.id === field.id && <small id={`pdf-template-error-${index}`} role="alert">{fieldError.message}</small>}
      </div>)}
    </>}
    <button className="primary" type="submit" disabled={busy||loading||!!replacement||replacementFailed||!source||!fields.length}>{busy?(useTemplate?"Skapar avtal…":"Sparar…"):retryUpload?"Försök ladda upp igen":useTemplate?"Skapa avtal med ifylld PDF":"Spara PDF-mall"}</button>
  </form>;
}
