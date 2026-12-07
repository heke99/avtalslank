import { test } from "node:test";
import assert from "node:assert/strict";
import { apiErrorStatus } from "../supabase/functions/avtalslank-api/error-status.ts";
import { PDFDocument, PDFName } from "pdf-lib";
import { sha256Hex } from "../packages/crypto/src/hash.ts";
import {
  inspectUpload,
  assignFields,
  pdfRectangle,
  issueLink,
  verifyLink,
  recipientView,
  validateDecision,
  documentSetHash,
  signingInvitation,
  retryDelivery,
  retryAfterSeconds,
  finalPdf,
  evidencePackage,
  workerReadiness,
  signingWebhook,
  type SigningField,
} from "../packages/signing/src/index.ts";
const a = "11111111-1111-4111-8111-111111111111",
  b = "22222222-2222-4222-8222-222222222222",
  c = "33333333-3333-4333-8333-333333333333";
const field: SigningField = {
  id: c,
  documentId: a,
  recipientId: b,
  type: "text",
  label: "Name",
  required: true,
  page: 0,
  x: 0.1,
  y: 0.1,
  width: 0.5,
  height: 0.05,
};
async function original() {
  const p = await PDFDocument.create();
  p.addPage([600, 800]);
  return p.save();
}
test("upload validates bytes, digest, real PDF and page limits", async () => {
  const bytes = await original(),
    meta = {
      documentId: a,
      envelopeId: c,
      name: "avtal.pdf",
      sha256: await sha256Hex(bytes),
      byteSize: bytes.length,
    };
  assert.equal((await inspectUpload(meta, bytes)).pages.length, 1);
  await assert.rejects(
    inspectUpload({ ...meta, sha256: "a".repeat(64) }, bytes),
    /UPLOAD_INTEGRITY/,
  );
  await assert.rejects(inspectUpload({ ...meta, extra: true }, bytes));
});
test("field assignment binds recipient and document, rejects duplicates and out of page", () => {
  assert.equal(assignFields([field], [{ id: a, pages: 1 }], [b]).length, 1);
  for (const fields of [
    [field, field],
    [{ ...field, recipientId: c }],
    [{ ...field, page: 1 }],
    [{ ...field, x: 0.9 }],
  ])
    assert.throws(() => assignFields(fields, [{ id: a, pages: 1 }], [b]));
  assert.deepEqual(pdfRectangle(field, { width: 600, height: 800 }), {
    x: 60,
    y: 680,
    width: 300,
    height: 40,
  });
});
test("opaque links reject wrong token, stale generation, revocation, reuse and expiry", async () => {
  const now = Date.parse("2026-11-16T10:00:00Z");
  const { token, record } = await issueLink(
    {
      recipientId: b,
      envelopeId: a,
      generation: 2,
      expiresAt: new Date(now + 60000).toISOString(),
    },
    now,
  );
  assert.equal((await verifyLink(token, record, 2, now)).recipientId, b);
  for (const r of [
    { ...record, revokedAt: "now" },
    { ...record, consumedAt: "now" },
    record,
  ])
    await assert.rejects(
      verifyLink(token, r, r === record ? 3 : 2, now),
      /INVALID_SIGNING_LINK/,
    );
  await assert.rejects(verifyLink("a".repeat(64), record, 2, now));
  await assert.rejects(verifyLink(token, record, 2, now + 60000));
  assert.ok(!JSON.stringify(record).includes(token));
});
test("recipient projection omits other identities and private storage paths", () => {
  const result = recipientView(
    b,
    [
      {
        id: b,
        name: "Person",
        email: "hidden@example.invalid",
        method: "email_approval",
        position: 1,
        status: "pending",
      },
    ],
    [field],
    [
      {
        id: a,
        name: "Avtal",
        sha256: "a".repeat(64),
        storage_path: "private/path",
      },
    ],
    true,
  );
  assert.ok(!JSON.stringify(result).includes("private/path"));
  assert.ok(!JSON.stringify(result).includes("hidden@example.invalid"));
  assert.equal(result.fields.length, 1);
});
test("approval binds intent, document set, assignment and configured method", () => {
  const d = {
    intent: "approve",
    documentSetHash: "a".repeat(64),
    consent: true,
    consentVersion: "v1",
    values: { [c]: "Person" },
  };
  assert.equal(
    validateDecision(d, d.documentSetHash, [field], b, "email_approval", false)
      .intent,
    "approve",
  );
  for (const [input, hash, method, waiting] of [
    [{ ...d, consent: false }, d.documentSetHash, "email_approval", false],
    [d, "b".repeat(64), "email_approval", false],
    [d, d.documentSetHash, "bankid", false],
    [d, d.documentSetHash, "email_approval", true],
  ] as const)
    assert.throws(() =>
      validateDecision(input, hash, [field], b, method, waiting),
    );
  assert.throws(
    () =>
      validateDecision(
        { ...d, values: { [a]: "foreign" } },
        d.documentSetHash,
        [field],
        b,
        "email_approval",
        false,
      ),
    /UNASSIGNED_FIELD/,
  );
  assert.equal(
    validateDecision(
      { ...d, intent: "decline", consent: false },
      d.documentSetHash,
      [field],
      b,
      "bankid",
      false,
    ).intent,
    "decline",
  );
});
test("snapshot hash is order stable and changes with document or field version", async () => {
  const docs = [
    { id: a, sha256: "a".repeat(64) },
    { id: b, sha256: "b".repeat(64) },
  ];
  const hash = await documentSetHash(docs, [field], 1);
  assert.equal(hash, await documentSetHash([...docs].reverse(), [field], 1));
  assert.notEqual(hash, await documentSetHash(docs, [field], 2));
});
test("email template escapes content and refuses external authentication links", () => {
  const data = {
    name: "<script>",
    title: "A & B",
    senderName: "Nord <Bolag>",
    url: "https://avtalslank.se/s/token",
    expiresAt: "2026-11-17T00:00:00Z",
  };
  const mail = signingInvitation(data, "https://avtalslank.se");
  assert.ok(mail.html.includes("&lt;script&gt;"));
  assert.ok(!mail.html.includes("<script>"));
  assert.ok(mail.text.includes(data.url));
  assert.ok(mail.text.includes("Skickat av Nord <Bolag>"));
  assert.ok(mail.html.includes("Nord &lt;Bolag&gt;"));
  assert.throws(() =>
    signingInvitation(
      { ...data, url: "https://evil.example/s/token" },
      "https://avtalslank.se",
    ),
  );
});
test("unknown delivery outcome requires reconciliation, no blind resend", () => {
  assert.equal(retryDelivery(1, "unknown", 0).status, "reconcile");
  assert.equal(retryDelivery(5, "temporary", 0).status, "failed");
  assert.equal(retryDelivery(1, "accepted", 0).status, "accepted");
  assert.equal(
    retryDelivery(1, "temporary", 0, 120).retryAt,
    "1970-01-01T00:02:00.000Z",
  );
});
test("temporary signing unavailability remains retryable and client errors remain 4xx", () => {
  assert.equal(apiErrorStatus("SIGNING_WORKER_NOT_READY"), 503);
  assert.equal(apiErrorStatus("BODY_TOO_LARGE"), 413);
  assert.equal(apiErrorStatus("VERSION_CONFLICT"), 409);
  assert.equal(apiErrorStatus("CANCELLATION_NOT_SUPPORTED_FOR_STATE"), 409);
  assert.equal(apiErrorStatus("INVALID_LINKS"), 400);
});
test("mail retry accepts seconds and HTTP dates and bounds the provider delay", () => {
  const now = Date.parse("2026-12-06T15:00:00Z");
  assert.equal(retryAfterSeconds("120", now), 120);
  assert.equal(retryAfterSeconds("Sun, 06 Dec 2026 15:02:00 GMT", now), 120);
  assert.equal(retryAfterSeconds("Sun, 06 Dec 2026 14:59:00 GMT", now), 0);
  assert.equal(retryAfterSeconds("invalid", now), 0);
  assert.equal(retryAfterSeconds("999999999", now), 86400);
  assert.equal(retryDelivery(1, "temporary", now, retryAfterSeconds("Sun, 06 Dec 2026 15:02:00 GMT", now)).retryAt,
    "2026-12-06T15:02:00.000Z");
  assert.equal(retryDelivery(1, "unknown", now).status, "reconcile");
});
test("final PDF preserves original, checks hash and renders a separate result", async () => {
  const bytes = await original(),
    hash = await sha256Hex(bytes);
  const final = await finalPdf(bytes, hash, [field], { [c]: "Person" }, a);
  assert.equal(await sha256Hex(bytes), hash);
  assert.notEqual(final.sha256, hash);
  assert.equal((await PDFDocument.load(final.bytes)).getPageCount(), 1);
  await assert.rejects(
    finalPdf(bytes, "a".repeat(64), [field], { [c]: "Person" }, a),
    /ORIGINAL_CHANGED/,
  );
  await assert.rejects(finalPdf(bytes, hash, [field], {}, a), /REQUIRED_FIELD/);
});
test("evidence refuses ambiguous paths and worker readiness never exposes secrets", async () => {
  const f = {
    path: "original.pdf",
    bytes: new Uint8Array([1]),
    mediaType: "application/pdf",
  };
  assert.equal(
    (await evidencePackage(a, [f], {}, "2026-11-16T00:00:00Z")).entries.length,
    1,
  );
  await assert.rejects(evidencePackage(a, [f, f], {}, "2026-11-16T00:00:00Z"));
  await assert.rejects(
    evidencePackage(
      a,
      [{ ...f, path: "../original.pdf" }],
      {},
      "2026-11-16T00:00:00Z",
    ),
  );
  const ready = workerReadiness({ serviceKey: "secret" });
  assert.equal(ready.ready, false);
  assert.ok(!JSON.stringify(ready).includes("secret"));
});

test("webhook binds stable event identity and rejects arbitrary payload data", async () => {
  const input = {
    id: a,
    organizationId: b,
    envelopeId: c,
    type: "envelope.completed",
    occurredAt: "2026-11-16T00:00:00Z",
    generation: 1,
  };
  const result = await signingWebhook(input, "a".repeat(32), 1000);
  const { verifyWebhook } = await import("../packages/webhooks/src/index.ts");
  assert.equal(await verifyWebhook(result, "a".repeat(32), 1000), true);
  assert.equal(result.deliveryKey, `${b}:${a}`);
  const cancelled = await signingWebhook({ ...input, type: "envelope.cancelled" }, "a".repeat(32), 1000);
  assert.equal(JSON.parse(cancelled.body).type, "envelope.cancelled");
  assert.equal(await verifyWebhook(cancelled, "a".repeat(32), 1000), true);
  const signed = await signingWebhook({ ...input, type: "recipient.signed", recipientId: a }, "a".repeat(32), 1000);
  assert.equal(JSON.parse(signed.body).recipientId, a);
  await assert.rejects(
    signingWebhook(
      { ...input, email: "private@example.invalid" },
      "a".repeat(32),
      1000,
    ),
  );
});

test("worker marks a disabled webhook as failed before attempting any delivery", async () => {
  const { processSigningJob } = await import("../apps/worker/signing.ts");
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const db = { rpc: async (name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    return name === "al_webhook_delivery_context"
      ? { data: null, error: { message: "WEBHOOK_DISABLED" } }
      : { data: {}, error: null };
  } };
  await processSigningJob(db as any, {} as any, {
    job: { id: a, kind: "webhook", lease_token: b, payload: {} },
  }, {
    fetch: async () => { throw Error("Unexpected email attempt"); },
    postWebhook: async () => { throw Error("Unexpected webhook attempt"); },
  });
  assert.deepEqual(calls.map(call => call.name), ["al_webhook_delivery_context", "al_signing_worker"]);
  assert.deepEqual(calls[1].args.p_payload, { status: "failed", error: "WEBHOOK_DISABLED" });
});

test("OpenAPI documents the current admin auth and unchanged review hash for complimentary signing", async () => {
  const { readFile } = await import("node:fs/promises");
  const spec = JSON.parse(await readFile(new URL("../docs/openapi.json", import.meta.url), "utf8"));
  assert.match(spec.info.description, /authorized platform administrators/);
  assert.doesNotMatch(spec.info.description, /MFA-authenticated platform administrators/);
  assert.match(spec.info.description, /including for complimentary signing/);
  const send = spec.paths["/v1/envelopes/{id}/send"].post;
  const schema = send.requestBody.content["application/json"].schema;
  assert.ok(schema.required.includes("priceHash"));
  assert.equal(schema.properties.priceHash.type, "string");
  assert.ok(spec.paths["/v1/envelopes/{id}/draft"].post.responses["409"]);
});

test("signed PDFs are rejected before upload and never rewritten by finalization", async () => {
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const signature = pdf.context.obj({ Type: "Sig", ByteRange: [0, 10, 20, 10] });
  pdf.catalog.set(PDFName.of("Perms"), pdf.context.obj({ DocMDP: pdf.context.register(signature) }));
  const bytes = await pdf.save();
  const sha256 = await sha256Hex(bytes);
  await assert.rejects(inspectUpload({
    documentId: a, envelopeId: b, name: "signed.pdf", sha256, byteSize: bytes.length,
  }, bytes), /SIGNED_PDF_UNSUPPORTED/);
  await assert.rejects(finalPdf(bytes, sha256, [], {}, a), /SIGNED_PDF_UNSUPPORTED/);
});

test("finalization flattens existing form values without changing the original", async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  const field = pdf.getForm().createTextField("Amount");
  field.addToPage(page, { x: 10, y: 10, width: 100, height: 20 });
  field.setText("123");
  const original = await pdf.save();
  const final = await finalPdf(original, await sha256Hex(original), [], {}, a);
  assert.equal((await PDFDocument.load(original)).getForm().getTextField("Amount").getText(), "123");
  assert.deepEqual((await PDFDocument.load(final.bytes)).getForm().getFields(), []);
});

test("fields stay inside cropped visible pages at every quarter-turn rotation", async () => {
  const { degrees } = await import("pdf-lib");
  for (const angle of [0, 90, 180, 270]) {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([600, 800]);
    page.setMediaBox(25, 30, 600, 800);
    page.setCropBox(145, 190, 360, 480);
    page.setRotation(degrees(angle));
    const bytes = await pdf.save(), digest = await sha256Hex(bytes);
    const visible = { ...field, x: 0.3, y: 0.25, width: 0.25, height: 0.05 };
    const generated = await finalPdf(bytes, digest, [visible], { [visible.id]: "Svenskt namn ÅÄÖ" }, visible.documentId);
    assert.equal((await PDFDocument.load(generated.bytes)).getPage(0).getRotation().angle, angle);
    assert.equal(await sha256Hex(bytes), digest);
    await assert.rejects(finalPdf(bytes, digest, [{ ...visible, x: 0.75 }], { [visible.id]: "Utanför" }, visible.documentId), /FIELD_OUTSIDE_PAGE/);
    await assert.rejects(finalPdf(bytes, digest, [visible], { [visible.id]: "x".repeat(500) }, visible.documentId), /FIELD_TEXT_OVERFLOW/);
  }
});
