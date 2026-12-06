import React, {useEffect, useRef, useState} from "react";
import {bounded} from "./deadline";
import {supabase, displayError} from "./client";
import {
  applyTemplate, templateRoles, validateTemplateFields, type Field, type FieldTemplate, type EditorDocument,
} from "../../packages/editor/src/index";

type TemplateApplyProps = {
  orgId: string;
  documents: (EditorDocument & {name: string})[];
  recipients: {id: string; name: string; email: string}[];
  fields: Field[];
  onApply: (fields: Field[], name: string, version: number) => void;
  disabled: boolean;
};

export function TemplateApply(props: TemplateApplyProps) {
  return <ScopedTemplateApply key={props.orgId} {...props}/>;
}

function ScopedTemplateApply({orgId, documents, recipients, fields, onApply, disabled}: TemplateApplyProps) {
  const [templates, setTemplates] = useState<FieldTemplate[]>([]);
  const [id, setId] = useState("");
  const [docId, setDocId] = useState("");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [applyError, setApplyError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const appliedFields = useRef<Field[] | null>(null);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    bounded(supabase.from("al_templates").select("id,name,version,fields")
      .eq("organization_id", orgId).is("pdf_path", null).order("name"))
      .then(({data,error}) => {
        if (error) throw error;
        if (!Array.isArray(data)) throw Error("INVALID_RESPONSE");
        if (active) setTemplates(data);
      })
      .catch(reason => {
        if (active) { setTemplates([]); setLoadError(displayError(reason)); }
      })
      .finally(() => { if (active) setLoading(false); });
    return () => {active = false;};
  }, [orgId, attempt]);

  const template = templates.find(item => item?.id === id);
  const readyDocuments = documents.filter(doc => doc.status === "ready" && Number.isInteger(doc.page_count) && doc.page_count! > 0);
  const target = readyDocuments.find(doc => doc.id === docId);
  useEffect(() => {
    if (!template && id) setId("");
    setMapping({});
    setApplyError("");
  }, [template?.id, template?.version]);
  useEffect(() => {
    if (!target && docId) setDocId("");
    setApplyError("");
  }, [target?.id]);
  useEffect(() => {
    setMapping(current => Object.fromEntries(Object.entries(current)
      .filter(([, recipientId]) => recipients.some(recipient => recipient.id === recipientId))));
  }, [recipients]);

  let templateError = "";
  if (template) {
    try {
      if (!Array.isArray(template.fields)) throw Error("INVALID_TEMPLATE_LAYOUT");
      if (!template.fields.length) throw Error("EMPTY_TEMPLATE");
      if (template.fields.some(field => field?.type === "signature")) throw Error("TEMPLATE_SIGNATURE_FIELD");
      validateTemplateFields(template.fields);
    } catch (reason) { templateError = displayError(reason); }
  }
  const roles = template && !templateError ? templateRoles(template) : [];
  const assigned = (role: string) => Object.hasOwn(mapping, role) ? mapping[role] : "";
  const missingRole = roles.find(role => !recipients.some(recipient => recipient.id === assigned(role)));
  const lastFieldPage = template && !templateError ? Math.max(...template.fields.map(field => field.page)) + 1 : 0;
  const missingPages = target && lastFieldPage > target.page_count!;

  function apply() {
    if (disabled || loading || loadError || !template || !target || missingRole || missingPages || templateError
      || appliedFields.current === fields) return;
    setApplyError("");
    try {
      const result = applyTemplate(template, target, mapping, recipients, fields);
      appliedFields.current = fields;
      onApply(result, template.name, template.version);
    } catch (reason) { setApplyError(displayError(reason)); }
  }

  return <fieldset className="template-apply" disabled={disabled}>
    <legend>Använd fältmall</legend>
    <p>Välj ett dokument och koppla mallens roller till mottagarna. Spara sedan dokumentfälten.</p>
    {loading && <p aria-live="polite">Hämtar fältmallar…</p>}
    {loadError && <>
      <p role="alert">{loadError}</p>
      <button type="button" className="secondary" disabled={loading} onClick={() => setAttempt(current => current + 1)}>
        Hämta fältmallar igen
      </button>
    </>}
    {!loading && !loadError && templates.length === 0 && <p>Arbetsytan har inga fältmallar ännu.</p>}
    <label>Fältmall
      <select aria-label="Fältmall att använda" disabled={loading || Boolean(loadError) || !templates.length} value={template?.id ?? ""}
        onChange={event => {setId(event.target.value); setMapping({}); setApplyError("");}}>
        <option value="">Välj fältmall</option>
        {templates.filter(item => typeof item?.id === "string" && typeof item.name === "string").map(item =>
          <option key={item.id} value={item.id}>{item.name} · version {item.version}</option>)}
      </select>
    </label>
    <label>Måldokument
      <select aria-label="Mallens måldokument" disabled={!readyDocuments.length} value={target?.id ?? ""}
        onChange={event => {setDocId(event.target.value); setApplyError("");}}>
        <option value="">Välj kontrollerad PDF</option>
        {readyDocuments.map(doc => <option key={doc.id} value={doc.id}>{doc.name}</option>)}
      </select>
    </label>
    {roles.map(role => <label key={role}>Mottagare för {role}
      <select aria-label={"Mottagare för " + role} value={assigned(role)}
        onChange={event => {setMapping(current => ({...current, [role]:event.target.value})); setApplyError("");}}>
        <option value="">Välj mottagare</option>
        {recipients.map(recipient => <option key={recipient.id} value={recipient.id}>{recipient.name} · {recipient.email}</option>)}
      </select>
    </label>)}
    {missingRole && <p>Koppla rollen {missingRole} till en mottagare för att lägga in fälten.</p>}
    {missingPages && <p>Mallen innehåller fält på sida {lastFieldPage}. Välj en PDF med minst {lastFieldPage} sidor.</p>}
    {(templateError || applyError) && <p role="alert">{templateError || applyError}</p>}
    <button type="button" className="secondary" disabled={loading || Boolean(loadError || templateError) || !template
      || !target || Boolean(missingRole || missingPages)} onClick={apply}>
      Lägg in mallens fält
    </button>
  </fieldset>;
}
