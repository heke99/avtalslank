import type { SupabaseClient } from "npm:@supabase/supabase-js@2.110.7";
import { z } from "zod";
import { canonicalJson } from "../../../packages/crypto/src/canonical-json.ts";
import { sha256Hex } from "../../../packages/crypto/src/hash.ts";
import { finalPdf, type SigningField } from "../../../packages/signing/src/index.ts";
import { boundedBytes, storeImmutablePdf } from "./connected.ts";

const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const pdfByteLimit = 10485760;
const draftValues = z.strictObject({
  version: z.number().int().min(1).max(999999999),
  title: z.string().trim().min(2).max(160),
  values: z.record(z.string().min(1).max(160), z.string().max(500)),
});
type TemplateField = Pick<SigningField,"id"|"type"|"label"|"required"|"page"|"x"|"y"|"width"|"height">;

export async function pdfTemplateRoute(req:Request,path:string, db:SupabaseClient, keyHash:string|null, body:Record<string,unknown>) {
  const match=path.match(/^\/v1\/pdf-templates\/([a-f0-9-]+)\/(source|template|draft)$/i);
  if (!match) return null;
  if (!keyHash) throw Error("SCOPE_DENIED");
  const id = match[1].toLowerCase(), operation=match[2];
  if (!uuid.test(id)) throw Error("INVALID_ID");
  async function command(action:string,payload:Record<string,unknown> = {}) {
    const { data,error } = await db.rpc("al_pdf_template_api",{
      p_key_hash:keyHash,p_action:action,p_id:id,p_payload:payload,
    });
    if (error) throw error;
    return data;
  }

  if (operation === "source" && req.method === "GET") return {data:await command("status")};
  if (operation === "source" && req.method === "POST") {
    if (req.headers.get("content-type")?.split(";")[0] !== "application/pdf") throw Error("INVALID_PDF");
    const { path: objectPath } = await command("upload");
    const bytes=await boundedBytes(req,pdfByteLimit);
    if (new TextDecoder().decode(bytes.slice(0,5)) !== "%PDF-") throw Error("INVALID_PDF");
    const sha256=await sha256Hex(bytes);
    await storeImmutablePdf(db,objectPath,bytes,sha256);
    return {data:await command("scan",{sha256,byteSize:bytes.length})};
  }
  if (operation === "template" && req.method === "POST") {
    const input=z.strictObject({
      name:z.string().trim().min(2).max(160),
      fields:z.array(z.object({}).passthrough()).min(1).max(200),
      templateId:z.string().regex(uuid).optional(),
      version:z.number().int().positive().optional(),
    }).refine(value=>(value.templateId===undefined)===(value.version===undefined)).parse(body);
    const saved=await command("save",input);
    const {pdf_path:_, ...data} = saved;
    return {data};
  }
  if (operation === "draft" && req.method === "POST") {
    const requestKey=req.headers.get("idempotency-key");
    if (!requestKey || requestKey.length<8 || requestKey.length>120) throw Error("IDEMPOTENCY_KEY_REQUIRED");
    const input=draftValues.parse(body);
    if (Object.keys(input.values).length>200) throw Error("INVALID_FIELDS");
    const intent={title:input.title,version:input.version,valuesHash:await sha256Hex(canonicalJson(input.values))};
    const prepared=await command("prepare_draft",{requestKey,intent});
    if (prepared.result) return {data:prepared.result};
    const source=prepared.source as {
      path:string;sha256:string;fields:TemplateField[];documentId:string;envelopeId:string;organizationId:string;
    };
    const byId=new Set(source.fields.map(field=>field.id));
    if (Object.keys(input.values).some(field=>!byId.has(field))) throw Error("INVALID_FIELDS");
    const {data:original,error}=await db.storage.from("al-documents").download(source.path);
    if (error) throw error;
    const bytes = new Uint8Array(await original.arrayBuffer());
    if (bytes.length>pdfByteLimit) throw Error("BODY_TOO_LARGE");
    const values:Record<string,string> = {};
    const fields = source.fields.map(field=>{
      const id=crypto.randomUUID();
      values[id]=Object.hasOwn(input.values,field.id)?input.values[field.id]:"";
      const {label,type,required,page,x,y,width,height}=field;
      return {id,label,type,required,page,x,y,width,height,documentId:source.documentId,recipientId:source.documentId};
    });
    const output=await finalPdf(bytes,source.sha256,fields,values,source.documentId);
    if (output.bytes.length>pdfByteLimit) throw Error("BODY_TOO_LARGE");
    await storeImmutablePdf(db,`${source.organizationId}/${source.envelopeId}/${source.documentId}.pdf`,output.bytes,output.sha256);
    const finished=await command("finish_draft",{requestKey,intent,sha256:output.sha256,byteSize:output.bytes.length});
    return {data:finished.result};
  }
  return null;
}
