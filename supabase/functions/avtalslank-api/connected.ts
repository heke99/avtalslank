import { evidenceDownloadGrant, streamEvidenceArchive } from "./evidence-download.ts";
import { z } from "zod";
import { draftSchema } from "../../../packages/domain/src/index.ts";
import { pdfAttachment, signedDocumentName } from "../../../packages/signing/src/download-name.ts";
import {finalPdf,type SigningField} from "../../../packages/signing/src/index.ts";
import { maxSignerDecisionRequestBytes, signingDecisionFits } from "../../../packages/signing/src/decision.ts";
import { networkHeader, readNetworkReceipt, validNetworkSecret } from "../../../packages/signing/src/network-receipt.ts";
import { normalizePersonalNumber, forwardedNetwork } from "../../../packages/signing/src/identity.ts";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.110.7";
import { sha256Hex } from "../../../packages/crypto/src/hash.ts";
import { randomToken } from "../../../packages/crypto/src/tokens.ts";
import { deliveryToken, validSigningSecret } from "../../../packages/signing/src/links.ts";
import { assertSafeWebhookUrl } from "../../../packages/webhooks/src/index.ts";

type Identity = {
  actor: string | null;
  keyHash: string | null;
  organizationId: string | null;
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const requireId = (v: unknown) => {
  if (typeof v !== "string" || !uuid.test(v)) throw Error("INVALID_ID");
  return v;
};
export async function boundedBytes(req: Request, limit: number) {
  const reader = req.body?.getReader();
  if (!reader) throw Error("INVALID_BODY");
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw Error("BODY_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
export async function storeImmutablePdf(db: SupabaseClient, path: string, bytes: Uint8Array, sha256: string) {
  const bucket = db.storage.from("al-documents");
  const upload = await bucket.upload(path, bytes, { contentType: "application/pdf", upsert: false });
  if (!upload.error) return;
  const existing = await bucket.download(path);
  if (existing.error || (await sha256Hex(new Uint8Array(await existing.data.arrayBuffer()))) !== sha256)
    throw Error("UPLOAD_CONFLICT");
}
async function call(
  client: SupabaseClient,
  name: string,
  args: Record<string, unknown>,
) {
  const { data, error } = await client.rpc(name, args);
  if (error) throw error;
  return data;
}
export async function publicSigning(
  req: Request,
  path: string,
  db: SupabaseClient,
) {
  const match = path.match(/^\/v1\/signer\/(view|document|decide|final|evidence)$/);
  if (!match) return null;
  if (req.method !== "POST") throw Error("INVALID_BODY");
  const rawBody = await boundedBytes(req, match[1] === "decide" ? maxSignerDecisionRequestBytes : 16384);
  const body = JSON.parse(new TextDecoder().decode(rawBody));
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof body.token !== "string" ||
    !/^[a-f0-9]{64}$/.test(body.token)
  )
    throw Error("INVALID_SIGNING_LINK");
  const action = match[1],
    payload =
      action === "decide"
        ? body.decision
        : action === "evidence" ? { documentId: "evidence" } : action === "document" || action === "final"
          ? { documentId: requireId(body.documentId) }
          : {};
  if (
    action === "decide" &&
    (!payload ||
      typeof payload !== "object" ||
      Array.isArray(payload))
  )
    throw Error("INVALID_DECISION");
  if(action === "decide") {
    if(!signingDecisionFits(payload))throw Error("DECISION_TOO_LARGE");
    const hash=await sha256Hex(body.token);
    if(payload.intent === "approve") {
      if(!payload.identity || typeof payload.identity.name !== "string" || payload.identity.name.trim().length<2 || payload.identity.name.length>120)throw Error("INVALID_SIGNER_IDENTITY");
      payload.identity={name:payload.identity.name.trim(),personalNumber:normalizePersonalNumber(String(payload.identity.personalNumber??""))};
      const view=await call(db,"al_signer_command",{p_hash:hash,p_action:"view"});
      // Exact replays remain owned by the durable decision handler.
      if(view.recipient.status==="pending"&&!view.waiting){
        const fields=(view.fields as SigningField[]).filter(f=>typeof payload.values?.[f.id]==="string"&&payload.values[f.id]!=="");
        for(const doc of new Set(fields.map(f=>f.documentId))){
          const source=await call(db,"al_signer_command",{p_hash:hash,p_action:"document",p_payload:{documentId:doc}});
          const file=await db.storage.from("al-documents").download(source.storage_path);
          if(file.error)throw file.error;
          await finalPdf(new Uint8Array(await file.data.arrayBuffer()),source.sha256,fields,payload.values,doc);
        }
      }
    }
    const network = req.headers.has(networkHeader) ? await readNetworkReceipt(
      Deno.env.get("SIGNING_NETWORK_SECRET") ?? "",req.headers.get(networkHeader),rawBody,
    ) : null;
    return {data:await call(db,"al_signer_decide",{p_hash:hash,p_payload:payload,p_network:network??forwardedNetwork(req.headers)})};
  }
  const data = await call(db, "al_signer_command", {
    p_hash: await sha256Hex(body.token),
    p_action: action === "evidence" ? "final" : action,
    p_payload: payload,
  });
  if (action === "view") {
    const required=await call(db,"al_signer_requires_trusted_network",{p_hash:await sha256Hex(body.token)});
    return {data:{...data,requiresTrustedNetwork:required===true}};
  }
  if (action === "evidence") {
    return body.transfer === "direct"
      ? { data: await evidenceDownloadGrant(db, data, "bevisarkiv.zip") }
      : streamEvidenceArchive(db, data, req, "bevisarkiv.zip");
  }
  if (action === "document" || action === "final") {
    const { data: file, error } = await db.storage
      .from(action !== "document" ? "al-final-documents" : "al-documents")
      .download(action !== "document" ? data.path : data.storage_path);
    if (error) throw error;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if ((await sha256Hex(bytes)) !== data.sha256)
      throw Error("ORIGINAL_CHANGED");
    return new Response(bytes, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": action === "final" ? pdfAttachment(data.filename ?? signedDocumentName(String(payload.documentId), [])) : 'inline; filename="document.pdf"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  return { data };
}
export async function connectedRoute(
  req: Request,
  path: string,
  db: SupabaseClient,
  identity: Identity,
  body: Record<string, unknown>,
) {
  const match = path.match(
    /^\/v1\/envelopes\/([a-f0-9-]+)\/(draft|fields|prepare|send|external-delivery|cancel|documents|deliveries|final|quote|party|retry-finalize|recover-email)$/i,
  );
  if (path === "/v1/webhooks" && req.method === "POST") {
    if (!identity.actor || identity.keyHash) throw Error("ADMIN_REQUIRED");
    const secret = randomToken();
    const url = assertSafeWebhookUrl(String(body.url ?? ""));
    const data = await call(db, "al_configure_webhook", {
      p_actor: identity.actor,
      p_org: requireId(identity.organizationId),
      p_url: url.href,
      p_secret: secret,
      p_id: body.id ? requireId(body.id) : null,
      p_active: body.active !== false,
    });
    return { data: { ...data, ...(!body.id ? { secret } : {}) } };
  }
  if (!match) return null;
  const envelopeId = requireId(match[1]),
    operation = match[2];
  const context = {
    p_actor: identity.actor,
    p_key_hash: identity.keyHash,
    p_org: identity.organizationId,
    p_envelope: envelopeId,
  };
  const flow = (action: string, payload: unknown = {}) =>
    call(db, "al_flow_command", {
      ...context,
      p_action: action,
      p_payload: payload,
    });
  const replayKey = identity.keyHash ? req.headers.get("idempotency-key") : null;
  const replay = (action: string, intent: Record<string, unknown>, apply = false, prepared = {}) =>
    call(db, "al_connected_api_replay", {
      p_key_hash: identity.keyHash, p_envelope: envelopeId, p_action: action,
      p_request_key: replayKey, p_intent: intent, p_apply: apply, p_prepared: prepared,
    });
  if (operation === "draft" && req.method === "POST") {
    const { organizationId: _, ...updates } = body;
    const patch = z.strictObject({
      generation: z.number().int().positive(),
      title: draftSchema.shape.title.optional(),
      message: draftSchema.shape.message.removeDefault().optional(),
      sequential: draftSchema.shape.sequential.removeDefault().optional(),
      expiresDays: draftSchema.shape.expiresDays.removeDefault().optional(),
    }).refine(value => Object.keys(value).length > 1).parse(updates);
    return { data: await flow("update_draft", patch) };
  }
  if(operation==="retry-finalize"&&req.method==="POST"){
    if(!identity.actor||identity.keyHash||!identity.organizationId)throw Error("ACCESS_DENIED");
    return {data:await call(db,"al_retry_signing_finalize",{p_actor:identity.actor,p_org:identity.organizationId,p_envelope:envelopeId})};
  }
  if(operation==="recover-email"&&req.method==="POST"){
    if(!identity.actor||identity.keyHash||!identity.organizationId)throw Error("ACCESS_DENIED");
    if(!["retry","accepted"].includes(String(body.outcome))||(body.reference!==undefined&&body.reference!==null&&typeof body.reference!=="string"))throw Error("INVALID_BODY");
    return {data:await call(db,"al_recover_signing_email",{p_actor:identity.actor,p_org:identity.organizationId,p_envelope:envelopeId,p_job:requireId(body.jobId),p_outcome:body.outcome,p_reference:body.reference??null})};
  }
  if(operation==='quote' && req.method==='GET')return {data:await call(db,'al_document_quote',context)};
  if(operation==='party' && req.method==='POST')return {data:await flow('party',body)};
  if (operation === "documents" && req.method === "POST") {
    if (req.headers.get("content-type")?.split(";")[0] !== "application/pdf")
      throw Error("INVALID_PDF");
    const docId = requireId(new URL(req.url).searchParams.get("documentId"));
    const name = new URL(req.url).searchParams.get("name") ?? "document.pdf";
    if (
      !name.toLowerCase().endsWith(".pdf") ||
      name.length > 120 ||
      !name.trim()
    )
      throw Error("INVALID_PDF");
    const bytes = await boundedBytes(req, 10485760);
    if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-")
      throw Error("INVALID_PDF");
    const hash = await sha256Hex(bytes);
    const intent = { id: docId, name, sha256: hash, byteSize: bytes.length };
    if (replayKey !== null) {
      const existing = await replay("register_document", intent);
      if (existing.found) return { data: existing.data };
    }
    // Scope/write authorization before any privileged Storage operation. Lock rechecked at registration.
    const authorization = await flow("authorize_upload", { id: docId, byteSize: bytes.length });
    const org = requireId(authorization.organizationId);
    const path = `${org}/${envelopeId}/${docId}.pdf`;
    await storeImmutablePdf(db, path, bytes, hash);
    const data = replayKey === null ? await flow("register_document", intent)
      : (await replay("register_document", intent, true)).data;
    return { data };
  }
  if (operation === "prepare" && req.method === "GET")
    return { data: await flow("read") };
  if (operation === "fields" && req.method === "POST") {
    const intent = { generation: body.generation, fields: body.fields };
    return { data: replayKey === null ? await flow("fields", intent) : (await replay("fields", intent, true)).data };
  }
  if (operation === "deliveries" && req.method === "GET")
    return { data: await flow("deliveries") };
  if (operation === "cancel" && req.method === "POST")
    return { data: await flow("cancel") };
  async function prepareSend(secret: string) {
    const snapshot = await flow("prepare_send");
    const links = [];
    for (const recipient of snapshot.recipients) {
      const id = crypto.randomUUID();
      links.push({
        id,
        recipientId: recipient.id,
        tokenHash: await sha256Hex(await deliveryToken(secret, id)),
      });
    }
    return { snapshot, links, keyFingerprint: await sha256Hex(secret) };
  }
  if (operation === "external-delivery" && req.method === "POST") {
    if (!identity.keyHash) throw Error("ACCESS_DENIED");
    const intent = z.strictObject({
      generation: z.number().int().positive(),
      priceHash: z.string().regex(/^[0-9a-f]{64}$/),
    }).parse(body);
    if (!replayKey || replayKey.length < 8 || replayKey.length > 120)
      throw Error("IDEMPOTENCY_KEY_REQUIRED");
    const secret = Deno.env.get("SIGNING_LINK_SECRET") ?? "";
    const origin = Deno.env.get("EXTERNAL_SIGNING_ORIGIN") ?? "";
    if (!validSigningSecret(secret) || !validNetworkSecret(Deno.env.get("SIGNING_NETWORK_SECRET") ?? "") || !/^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(origin)
      || new URL(origin).origin !== origin) throw Error("SIGNING_DELIVERY_NOT_CONFIGURED");
    const external = (prepared: unknown = null) => call(db, "al_external_signing_delivery", {
      p_key_hash: identity.keyHash, p_envelope: envelopeId, p_request_key: replayKey,
      p_intent: intent, p_prepared: prepared,
    });
    let result = await external();
    if (!result.found) result = await external(await prepareSend(secret));
    const { linkId, tokenHash, id, status, snapshotHash, recipientId, expiresAt } = result;
    let signingUrl: string | null = null;
    if (linkId && tokenHash) {
      const token = await deliveryToken(secret, requireId(linkId));
      if (await sha256Hex(token) !== tokenHash) throw Error("SIGNING_DELIVERY_NOT_CONFIGURED");
      signingUrl = new URL(`/s/#token=${token}`, origin).href;
    }
    return new Response(JSON.stringify({data: {id,status,snapshotHash,recipientId,expiresAt,signingUrl}}), {
      headers: {"Content-Type":"application/json","Cache-Control":"no-store","Referrer-Policy":"no-referrer"},
    });
  }
  if (operation === "send" && req.method === "POST") {
    const intent = { generation: body.generation, priceHash: body.priceHash };
    if (replayKey !== null) {
      const existing = await replay("send", intent);
      if (existing.found) return { data: existing.data };
    }
    const secret = Deno.env.get("SIGNING_LINK_SECRET") ?? "";
    if (!validSigningSecret(secret)) throw Error("SIGNING_DELIVERY_NOT_CONFIGURED");
    const prepared = await prepareSend(secret);
    return { data: replayKey === null ? await flow("send", { ...prepared, ...intent })
       : (await replay("send", intent, true, prepared)).data };
  }
  if (operation === "final" && req.method === "GET") {
    const result = await flow("download");
    const parameters = new URL(req.url).searchParams;
    if (parameters.get("manifest") === "1") {
      if (!result.manifest || !Array.isArray(result.files)) throw Error("FINAL_DOCUMENT_NOT_READY");
      return { data: { envelopeId, publishedAt: result.publishedAt, manifest: result.manifest,
        files: result.files.map((file: {documentId: string; sha256: string}) =>
          ({documentId: file.documentId, sha256: file.sha256})) } };
    }
    const documentId = parameters.get("documentId") ?? "evidence";
    const file = result.files.find(
      (f: { documentId: string }) => f.documentId === documentId,
    );
    if (!file) throw Error("DOCUMENT_NOT_FOUND");
    if (documentId === "evidence") {
      if (parameters.get("transfer") !== "direct") return streamEvidenceArchive(db, file, req, "evidence.zip");
      const filename = parameters.get("filename") ?? "evidence.zip";
      if (!/^[\p{L}\p{N} _.()-]{1,140}\.zip$/u.test(filename)) throw Error("INVALID_BODY");
      return { data: await evidenceDownloadGrant(db, file, filename) };
    }
    const download = await db.storage
      .from("al-final-documents")
      .download(file.path);
    if (download.error) throw download.error;
    const bytes = new Uint8Array(await download.data.arrayBuffer());
    if ((await sha256Hex(bytes)) !== file.sha256)
      throw Error("ORIGINAL_CHANGED");
    return new Response(bytes, {
      headers: {
        "Content-Type": "application/pdf",
        "X-Content-SHA256": file.sha256,
        "Content-Disposition": pdfAttachment(file.filename ?? signedDocumentName(documentId, [])),
        "Cache-Control": "no-store",
      },
    });
  }
  return null;
}
