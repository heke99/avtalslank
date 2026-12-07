import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { sha256Hex } from "../packages/crypto/src/hash.ts";

test("real PostgreSQL: isolated organizations, guarded commands, private uploads, scoped keys and durable jobs", async (t) => {
  const db = new PGlite();
  await db.waitReady;
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create schema storage;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz default now(),raw_user_meta_data jsonb default '{}');grant usage on schema auth,storage to anon,authenticated,service_role;
 create table auth.mfa_factors(id uuid primary key default gen_random_uuid(),user_id uuid,status text);
 create function auth.uid() returns uuid language sql stable as $$select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid$$;
 `);
  await db.exec(`create function auth.role() returns text language sql stable as $$select nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role'$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,unique(bucket_id,name));
 alter table storage.objects enable row level security;grant select,insert,update on storage.objects to authenticated;
 insert into auth.users values('11111111-1111-4111-8111-111111111111','a@example.invalid'),('22222222-2222-4222-8222-222222222222','b@example.invalid'),('33333333-3333-4333-8333-333333333333','reader@example.invalid');`);
  for (const file of (
    await readdir(new URL("../supabase/migrations/", import.meta.url))
  )
    .filter((f) => f.endsWith(".sql"))
    .sort())
    await db.exec(
      await readFile(
        new URL("../supabase/migrations/" + file, import.meta.url),
        "utf8",
      ),
    );
  const actor = async (user: string, role = "authenticated") => {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claims',$1,false)", [
      JSON.stringify({ sub: user, role }),
    ]);
    await db.exec(`set role ${role}`);
  };
  const one = async (sql: string, params: unknown[] = []) =>
    (await db.query<Record<string, any>>(sql, params)).rows[0];
  const a = "11111111-1111-4111-8111-111111111111",
    b = "22222222-2222-4222-8222-222222222222";
  let oa: string, ob: string, ea: string, eb: string;
  await t.test(
    "owners create independent organizations and draft envelopes",
    async () => {
      await actor(a);
      oa = (await one("select public.al_create_organization('Företag A') id"))
        .id;
      ea = (await one("select public.al_save_draft($1,'Avtal A') data", [oa]))
        .data.id;
      await actor(b);
      ob = (await one("select public.al_create_organization('Företag B') id"))
        .id;
      eb = (await one("select public.al_save_draft($1,'Avtal B') data", [ob]))
        .data.id;
      assert.notEqual(oa, ob);
      assert.notEqual(ea, eb);
    },
  );
  await db.exec('reset role');
  await db.query("insert into al_private.api_entitlements(organization_id,model,paid_until,payment_reference) values($1,'subscription',now()+interval '1 day','fixture-a'),($2,'subscription',now()+interval '1 day','fixture-b')",[oa!,ob!]);
  await db.query("insert into al_private.document_tariffs(organization_id,version,document_ore,included_signers,extra_signer_ore) values($1,1,0,1,0),($2,1,0,1,0)",[oa!,ob!]);
  await db.query("insert into al_private.payment_receipts(reference,organization_id,paid_until,recorded_by) values('fixture-a',$1,now()+interval '2 days',$3),('fixture-b',$2,now()+interval '2 days',$3)",[oa!,ob!,a]);
  await t.test("RLS denies reads/writes across organizations", async () => {
    await actor(a);
    assert.equal(
      (await db.query("select * from public.al_envelopes where id=$1", [eb]))
        .rows.length,
      0,
    );
    await assert.rejects(
      db.query("select public.al_save_draft($1,'Försök')", [ob]),
      /ACCESS_DENIED/,
    );
    await assert.rejects(
      db.query(
        "update public.al_envelopes set status='completed' where id=$1",
        [ea],
      ),
      /permission denied/,
    );
    await assert.rejects(
      db.query(
        "insert into public.al_usage_events(organization_id,event_key,kind,quantity,envelope_id) values($1,'fake','envelope_completed',1,$2)",
        [oa, ea],
      ),
      /permission denied/,
    );
  });
  await t.test("reader can read but cannot mutate", async () => {
    await db.exec("reset role");
    await db.query(
      "insert into public.al_memberships values($1,'33333333-3333-4333-8333-333333333333','reader',true)",
      [oa],
    );
    await actor("33333333-3333-4333-8333-333333333333");
    assert.equal(
      (await db.query("select * from public.al_envelopes where id=$1", [ea]))
        .rows.length,
      1,
    );
    await assert.rejects(
      db.query(
        "select public.al_add_recipient($1,$2,'Namn','a@b.se','bankid',1)",
        [oa, ea],
      ),
      /ACCESS_DENIED/,
    );
  });
  await t.test(
    "recipient method is persisted; duplicate recipients rejected",
    async () => {
      await actor(a);
      const r = (
        await one(
          "select public.al_add_recipient($1,$2,'Testperson','TEST@EXAMPLE.INVALID','freja',1) data",
          [oa, ea],
        )
      ).data;
      assert.equal(r.method, "freja");
      assert.equal(r.email, "test@example.invalid");
      await assert.rejects(
        db.query(
          "select public.al_add_recipient($1,$2,'Testperson','test@example.invalid','bankid',2)",
          [oa, ea],
        ),
        /duplicate key/,
      );
    },
  );
  await t.test(
    "optimistic version check and missing document block sending",
    async () => {
      await assert.rejects(
        db.query("select public.al_save_draft($1,'Ändrat','',false,14,$2,9)", [
          oa,
          ea,
        ]),
        /VERSION_CONFLICT/,
      );
      await assert.rejects(
        db.query("select public.al_send_envelope($1,$2,1)", [oa, ea]),
        /DOCUMENT_REQUIRED/,
      );
    },
  );
  const doc = "44444444-4444-4444-8444-444444444444";
  let lease: { id: string; leaseToken: string };
  await t.test(
    "private upload path, immutable object and atomic scan job",
    async () => {
      const path = `${oa}/${ea}/${doc}.pdf`;
      await db.query(
        "insert into storage.objects(bucket_id,name) values('al-documents',$1)",
        [path],
      );
      assert.equal(
        (
          await db.query(
            "update storage.objects set name=name where name=$1 returning name",
            [path],
          )
        ).rows.length,
        0,
      );
      await assert.rejects(
        db.query(
          "insert into storage.objects(bucket_id,name) values('al-documents',$1)",
          [`${ob}/${eb}/${doc}.pdf`],
        ),
        /row-level security/,
      );
      await db.query("select public.al_register_document($1,$2,$3,$4,$5,100)", [
        oa,
        ea,
        doc,
        "Test.pdf",
        "a".repeat(64),
      ]);
      await assert.rejects(
        db.query("select public.al_send_envelope($1,$2,1)", [oa, ea]),
        /DOCUMENT_SCAN_REQUIRED/,
      );
      await actor(b);
      assert.equal(
        (await db.query("select * from storage.objects")).rows.length,
        0,
      );
    },
  );
  const raw = "al_live_" + "b".repeat(64),
    hash = await sha256Hex(raw);
  await t.test(
    "API secrets hidden from users and scoped issuance guarded",
    async () => {
      await actor(a);
      await db.query(
        "select public.al_issue_api_key($1,'Integration','al_live_bbbbbbbb',$2,array['envelopes:read','envelopes:write','billing:read'])",
        [oa, hash],
      );
      await assert.rejects(
        db.query("select token_hash from public.al_api_keys"),
        /permission denied/,
      );
      await assert.rejects(
        db.query("select public.al_api_dispatch($1,'list_envelopes')", [hash]),
        /permission denied/,
      );
    },
  );
  await t.test(
    "API derives organization, retries exactly once, rejects changed request",
    async () => {
      await actor(a, "service_role");
      const payload = { title: "API-avtal", organizationId: ob };
      const x = (
        await one(
          "select public.al_api_dispatch($1,'save_draft',$2,'request-123') data",
          [hash, JSON.stringify(payload)],
        )
      ).data;
      const y = (
        await one(
          "select public.al_api_dispatch($1,'save_draft',$2,'request-123') data",
          [hash, JSON.stringify(payload)],
        )
      ).data;
      assert.equal(x.id, y.id);
      assert.equal(x.organization_id, oa);
      await assert.rejects(
        db.query(
          "select public.al_api_dispatch($1,'save_draft',$2,'request-123')",
          [hash, JSON.stringify({ title: "Ändrat" })],
        ),
        /IDEMPOTENCY_CONFLICT/,
      );
      const billing = (
        await one("select public.al_api_dispatch($1,'billing') data", [hash])
      ).data;
      assert.equal(billing.model, "unconfigured");
      assert.equal(billing.enabled, false);
      assert.equal(billing.priceVersion, null);
    },
  );
  await t.test(
    "durable job rejects wrong lease and verifies document hash",
    async () => {
      await actor(a, "service_role");
      lease = (await one("select public.al_claim_document_job() data")).data;
      assert.ok(lease.id);
      await assert.rejects(
        db.query("select public.al_finish_document_job($1,$2,$3)", [
          lease.id,
          crypto.randomUUID(),
          JSON.stringify({
            sha256: "a".repeat(64),
            byteSize: 100,
            malware: "CLEAN",
            pdf: "PASS",
          }),
        ]),
        /LEASE_LOST/,
      );
      await assert.rejects(
        db.query("select public.al_finish_document_job($1,$2,$3)", [
          lease.id,
          lease.leaseToken,
          JSON.stringify({
            sha256: "b".repeat(64),
            byteSize: 100,
            malware: "CLEAN",
            pdf: "PASS",
          }),
        ]),
        /SCAN_REPORT_INVALID/,
      );
      await db.query("select public.al_finish_document_job($1,$2,$3)", [
        lease.id,
        lease.leaseToken,
        JSON.stringify({
          sha256: "a".repeat(64),
          byteSize: 100,
          malware: "CLEAN",
          pdf: "PASS",
        }),
      ]);
      await actor(a);
      assert.equal(
        (await one("select status from public.al_documents where id=$1", [doc]))
          .status,
        "ready",
      );
      await assert.rejects(
        db.query("select public.al_send_envelope($1,$2,1)", [oa, ea]),
        /SIGNING_METHOD_NOT_READY/,
      );
    },
  );
  await t.test(
    "field validation; cancellation remains idempotent and locks writes",
    async () => {
      await actor(a);
      await assert.rejects(
        db.query("select public.al_save_template($1,'Ogiltig',$2)", [
          oa,
          JSON.stringify([
            {
              id: "x",
              type: "text",
              label: "Namn",
              recipientRole: "Kund",
              required: true,
              page: 0,
              x: 0.9,
              y: 0,
              width: 0.5,
              height: 0.1,
            },
          ]),
        ]),
        /FIELD_OUTSIDE_PAGE/,
      );
      const c = (
        await one("select public.al_cancel_envelope($1,$2) data", [oa, ea])
      ).data;
      assert.equal(c.status, "cancelled");
      assert.equal(
        (await one("select public.al_cancel_envelope($1,$2) data", [oa, ea]))
          .data.status,
        "cancelled",
      );
      await assert.rejects(
        db.query(
          "select public.al_add_recipient($1,$2,'Person','new@example.invalid','bankid',2)",
          [oa, ea],
        ),
        /DOCUMENT_LOCKED/,
      );
    },
  );
  await t.test(
    "revoked key cannot replay an earlier successful response",
    async () => {
      await actor(a);
      const id = (await one("select id from public.al_api_keys")).id;
      await db.query("select public.al_revoke_api_key($1,$2)", [oa, id]);
      await actor(a, "service_role");
      await assert.rejects(
        db.query(
          "select public.al_api_dispatch($1,'save_draft',$2,'request-123')",
          [hash, JSON.stringify({ title: "API-avtal", organizationId: ob })],
        ),
        /INVALID_API_KEY/,
      );
    },
  );

  let work: string, r1: string, r2: string, contact: string, template: string;
  await t.test(
    "recipient edits and ordering are atomic; malformed and foreign IDs are rejected",
    async () => {
      await actor(a);
      work = (
        await one("select public.al_save_draft($1,'Arbetsflöde') data", [oa])
      ).data.id;
      r1 = (
        await one(
          "select public.al_add_recipient($1,$2,'Person Ett','one@example.invalid','bankid',1) data",
          [oa, work],
        )
      ).data.id;
      r2 = (
        await one(
          "select public.al_add_recipient($1,$2,'Person Två','two@example.invalid','freja',2) data",
          [oa, work],
        )
      ).data.id;
      const edited = (
        await one(
          "select public.al_edit_recipient($1,$2,$3,'Uppdaterad Person','NEW@example.invalid','drawn_signature') data",
          [oa, work, r1],
        )
      ).data;
      assert.equal(edited.email, "new@example.invalid");
      assert.equal(edited.method, "drawn_signature");
      await db.query("select public.al_reorder_recipients($1,$2,$3)", [
        oa,
        work,
        [r2, r1],
      ]);
      assert.equal(
        (
          await one("select position from public.al_recipients where id=$1", [
            r2,
          ])
        ).position,
        1,
      );
      for (const ids of [
        [r1, r1],
        [r1],
        ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", r2],
      ])
        await assert.rejects(
          db.query("select public.al_reorder_recipients($1,$2,$3)", [
            oa,
            work,
            ids,
          ]),
          /INVALID_RECIPIENT_ORDER/,
        );
      await actor(b);
      await assert.rejects(
        db.query(
          "select public.al_edit_recipient($1,$2,$3,'Intrång','x@example.invalid','bankid')",
          [oa, work, r1],
        ),
        /ACCESS_DENIED/,
      );
    },
  );
  await t.test(
    "removing a recipient compacts order without duplicate positions",
    async () => {
      await actor(a);
      await db.query("select public.al_remove_recipient($1,$2,$3)", [
        oa,
        work,
        r2,
      ]);
      assert.equal(
        (
          await one("select position from public.al_recipients where id=$1", [
            r1,
          ])
        ).position,
        1,
      );
      await assert.rejects(
        db.query("select public.al_remove_recipient($1,$2,$3)", [oa, work, r2]),
        /RECIPIENT_NOT_FOUND/,
      );
    },
  );
  await t.test(
    "document detach cancels durable scan jobs but keeps immutable original object",
    async () => {
      await actor(a);
      const id = "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        path = `${oa}/${work}/${id}.pdf`;
      await db.query(
        "insert into storage.objects(bucket_id,name) values('al-documents',$1)",
        [path],
      );
      await db.query(
        "select public.al_register_document($1,$2,$3,'remove.pdf',$4,5)",
        [oa, work, id, "a".repeat(64)],
      );
      await db.query("select public.al_remove_document($1,$2,$3)", [
        oa,
        work,
        id,
      ]);
      assert.equal(
        (await db.query("select id from public.al_documents where id=$1", [id]))
          .rows.length,
        0,
      );
      assert.equal(
        (await db.query("select id from storage.objects where name=$1", [path]))
          .rows.length,
        1,
      );
      await db.exec("reset role");
      assert.equal(
        (
          await db.query(
            "select id from al_private.jobs where document_id=$1",
            [id],
          )
        ).rows.length,
        0,
      );
    },
  );
  await t.test(
    "copying creates fresh draft and pending recipients, never billing usage or documents",
    async () => {
      await actor(a);
      const copy = (
        await one("select public.al_duplicate_draft($1,$2,'Kopia') data", [
          oa,
          work,
        ])
      ).data;
      assert.equal(copy.status, "draft");
      assert.equal(copy.generation, 1);
      assert.notEqual(copy.id, work);
      assert.equal(
        (
          await one(
            "select status from public.al_recipients where envelope_id=$1",
            [copy.id],
          )
        ).status,
        "pending",
      );
      assert.equal(
        (
          await db.query(
            "select id from public.al_documents where envelope_id=$1",
            [copy.id],
          )
        ).rows.length,
        0,
      );
      assert.equal(
        (
          await db.query(
            "select id from public.al_usage_events where envelope_id=$1",
            [copy.id],
          )
        ).rows.length,
        0,
      );
    },
  );
  await t.test(
    "contacts normalize addresses, reject stale updates and isolate tenant reads",
    async () => {
      await actor(a);
      const c = (
        await one(
          "select public.al_save_contact($1,'Kontakt','CONTACT@example.invalid','AB') data",
          [oa],
        )
      ).data;
      contact = c.id;
      assert.equal(c.email, "contact@example.invalid");
      await db.query(
        "select public.al_save_contact($1,'Kontakt Ny','contact@example.invalid','AB',$2,1,true)",
        [oa, contact],
      );
      await assert.rejects(
        db.query(
          "select public.al_save_contact($1,'Fel','contact@example.invalid','AB',$2,1,false)",
          [oa, contact],
        ),
        /VERSION_CONFLICT/,
      );
      await actor(b);
      assert.equal(
        (
          await db.query("select id from public.al_contacts where id=$1", [
            contact,
          ])
        ).rows.length,
        0,
      );
      await assert.rejects(
        db.query(
          "select public.al_save_contact($1,'Intrång','x@example.invalid')",
          [oa],
        ),
        /ACCESS_DENIED/,
      );
    },
  );
  await t.test(
    "organization profile is admin-only and reader cannot change contacts",
    async () => {
      await actor("33333333-3333-4333-8333-333333333333");
      await assert.rejects(
        db.query("select public.al_update_organization($1,'Intrång','123')", [
          oa,
        ]),
        /ACCESS_DENIED/,
      );
      await assert.rejects(
        db.query(
          "select public.al_save_contact($1,'Intrång','x@example.invalid')",
          [oa],
        ),
        /ACCESS_DENIED/,
      );
      await actor(a);
      assert.equal(
        (
          await one(
            "select public.al_update_organization($1,'Företag Nytt','556855-4884') data",
            [oa],
          )
        ).data.name,
        "Företag Nytt",
      );
    },
  );
  await t.test(
    "membership commands preserve last owner and prevent administrator escalation",
    async () => {
      await actor(a);
      await assert.rejects(
        db.query("select public.al_set_member_role($1,$2,'reader',true)", [
          oa,
          a,
        ]),
        /LAST_OWNER/,
      );
      await db.query(
        "select public.al_set_member_role($1,'33333333-3333-4333-8333-333333333333','admin',true)",
        [oa],
      );
      await actor("33333333-3333-4333-8333-333333333333");
      await assert.rejects(
        db.query("select public.al_set_member_role($1,$2,'reader',true)", [
          oa,
          a,
        ]),
        /OWNER_REQUIRED/,
      );
      await assert.rejects(
        db.query(
          "select public.al_set_member_role($1,'33333333-3333-4333-8333-333333333333','owner',true)",
          [oa],
        ),
        /OWNER_REQUIRED/,
      );
      await actor(a);
      await db.query(
        "select public.al_set_member_role($1,'33333333-3333-4333-8333-333333333333','reader',true)",
        [oa],
      );
    },
  );
  await t.test(
    "template deletion checks version and organization",
    async () => {
      await actor(a);
      template = (
        await one(
          "select public.al_save_template($1,'Raderbar mall',$2) data",
          [oa,JSON.stringify([{id:"fixture-field",label:"Kund",recipientRole:"Kund",type:"text",required:true,page:0,x:0.1,y:0.1,width:0.4,height:0.1}])],
        )
      ).data.id;
      await assert.rejects(
        db.query("select public.al_delete_template($1,$2,2)", [oa, template]),
        /VERSION_CONFLICT/,
      );
      await actor(b);
      await assert.rejects(
        db.query("select public.al_delete_template($1,$2,1)", [oa, template]),
        /ACCESS_DENIED/,
      );
      await actor(a);
      await db.query("select public.al_delete_template($1,$2,1)", [
        oa,
        template,
      ]);
    },
  );
  await t.test(
    "activity keyset pages have no duplicates and never cross tenants",
    async () => {
      await actor(a);
      const first = (await one("select public.al_activity($1,3) data", [oa]))
        .data;
      const last = first.at(-1);
      const next = (
        await one("select public.al_activity($1,3,$2,$3) data", [
          oa,
          last.created_at,
          last.id,
        ])
      ).data;
      assert.equal(first.length, 3);
      assert.equal(next.length, 3);
      assert.equal(new Set([...first, ...next].map((x) => x.id)).size, 6);
      assert.ok(first.every((x: any) => x.organization_id === oa));
      await actor(b);
      await assert.rejects(
        db.query("select public.al_activity($1)", [oa]),
        /ACCESS_DENIED/,
      );
    },
  );
  await t.test(
    "usage summary is read-only, period bounded, and billing stays undecided",
    async () => {
      await actor(a);
      const u = (
        await one(
          "select public.al_usage_summary($1,'2026-11-01','2026-12-01') data",
          [oa],
        )
      ).data;
      assert.equal(u.billing_model, "unconfigured");
      assert.equal(u.billing_enabled, false);
      assert.deepEqual(u.counts, {});
      await assert.rejects(
        db.query(
          "select public.al_usage_summary($1,'2025-01-01','2027-01-01')",
          [oa],
        ),
        /INVALID_PERIOD/,
      );
      await actor(b);
      await assert.rejects(
        db.query(
          "select public.al_usage_summary($1,'2026-11-01','2026-12-01')",
          [oa],
        ),
        /ACCESS_DENIED/,
      );
    },
  );
  await t.test(
    "extension API honors read scope, derives tenant, and deduplicates contact creation",
    async () => {
      await actor(a);
      const writeHash = "b".repeat(64),
        readHash = "c".repeat(64);
      await db.query(
        "select public.al_issue_api_key($1,'Operations','al_live_bbbbbbbb',$2,ARRAY['envelopes:read','envelopes:write','billing:read'])",
        [oa, writeHash],
      );
      await db.query(
        "select public.al_issue_api_key($1,'Read','al_live_cccccccc',$2,ARRAY['envelopes:read'])",
        [oa, readHash],
      );
      await actor(a, "service_role");
      const payload = {
        name: "API Kontakt",
        email: "api@example.invalid",
        organizationId: ob,
      };
      const c = (
        await one(
          "select public.al_api_dispatch($1,'save_contact',$2,'contact-request-001') data",
          [writeHash, payload],
        )
      ).data;
      assert.equal(c.organization_id, oa);
      assert.equal(
        (
          await one(
            "select public.al_api_dispatch($1,'save_contact',$2,'contact-request-001') data",
            [writeHash, payload],
          )
        ).data.id,
        c.id,
      );
      const contacts = (
        await one("select public.al_api_dispatch($1,'list_contacts') data", [
          readHash,
        ])
      ).data;
      assert.ok(contacts.every((c: any) => c.organization_id === oa));
      await assert.rejects(
        db.query(
          "select public.al_api_dispatch($1,'save_contact',$2,'contact-request-002')",
          [readHash, { name: "Forbidden", email: "denied@example.invalid" }],
        ),
        /SCOPE_DENIED/,
      );
      await assert.rejects(
        db.query("select public.al_api_dispatch($1,'usage_summary',$2)", [
          readHash,
          { from: "2026-11-01", to: "2026-12-01" },
        ]),
        /SCOPE_DENIED/,
      );
    },
  );
  await t.test("all mutation commands refuse cancelled envelopes", async () => {
    await actor(a);
    await db.query("select public.al_cancel_envelope($1,$2)", [oa, work]);
    for (const sql of [
      "select public.al_edit_recipient($1,$2,$3,'Låst','locked@example.invalid','freja')",
      "select public.al_remove_recipient($1,$2,$3)",
      "select public.al_remove_document($1,$2,$3)",
    ])
      await assert.rejects(db.query(sql, [oa, work, r1]), /DOCUMENT_LOCKED/);
    await assert.rejects(
      db.query("select public.al_reorder_recipients($1,$2,$3)", [
        oa,
        work,
        [r1],
      ]),
      /DOCUMENT_LOCKED/,
    );
  });

  const service = async () => actor(a, "service_role");
  const flow = async (
    id: string,
    action: string,
    payload: unknown = {},
    org: string = oa,
  ) => {if(action==='send'){const q=(await one('select public.al_document_quote($1,null,$2,$3) data',[a,org,id])).data;payload={...(payload as object),priceHash:q.hash};}
    return (
      await one("select public.al_flow_command($1,null,$2,$3,$4,$5) data", [
        a,
        org,
        id,
        action,
        payload,
      ])
    ).data;};
  let connected: string,
    first: string,
    second: string,
    firstHash = "d".repeat(64),
    secondHash = "e".repeat(64),
    snapshot: any,
    firstLink: string,
    secondLink: string,
    fieldId: string,
    docId: string,
    webhookId: string;
  await t.test(
    "connected preparation uses membership and only service orchestration",
    async () => {
      await actor(a);
      connected = (
        await one(
          "select public.al_save_draft($1,'Connected signing','',true) data",
          [oa],
        )
      ).data.id;
      first = (
        await one(
          "select public.al_add_recipient($1,$2,'Signer One','first@example.invalid','email_approval',1) data",
          [oa, connected],
        )
      ).data.id;
      second = (
        await one(
          "select public.al_add_recipient($1,$2,'Signer Two','second@example.invalid','email_approval',2) data",
          [oa, connected],
        )
      ).data.id;
      await assert.rejects(
        db.query("select public.al_flow_command($1,null,$2,$3,'read')", [
          a,
          oa,
          connected,
        ]),
        /permission denied/,
      );
      await service();
      await assert.rejects(flow(connected, "read", {}, ob), /ACCESS_DENIED/);
      await assert.rejects(
        db.query("select public.al_flow_command($1,null,$2,$3,'read')", [
          b,
          oa,
          connected,
        ]),
        /ACCESS_DENIED/,
      );
      assert.equal((await flow(connected, "read")).envelope.id, connected);
      const keyRead = "c".repeat(64);
      await assert.rejects(
        db.query(
          "select public.al_flow_command(null,$1,null,$2,'authorize_upload')",
          [keyRead, connected],
        ),
        /SCOPE_DENIED/,
      );
    },
  );
  await t.test(
    "PDF registration through API stays pending scan; repeat ID is idempotent",
    async () => {
      await service();
      docId = crypto.randomUUID();
      const path = `${oa}/${connected}/${docId}.pdf`;
      await db.exec("reset role");
      await db.query(
        "insert into storage.objects(bucket_id,name) values('al-documents',$1)",
        [path],
      );
      await service();
      const payload = {
        id: docId,
        name: "connected.pdf",
        sha256: "a".repeat(64),
        byteSize: 5,
      };
      assert.equal(
        (await flow(connected, "register_document", payload)).status,
        "pending_scan",
      );
      assert.equal(
        (await flow(connected, "register_document", payload)).id,
        docId,
      );
      await assert.rejects(
        flow(connected, "register_document", {
          ...payload,
          sha256: "b".repeat(64),
        }),
        /UPLOAD_CONFLICT/,
      );
      await assert.rejects(
        flow(connected, "register_document", {...payload,name:"different.pdf"}),
        /UPLOAD_CONFLICT/,
      );
      await actor(a);
      const registerFromWeb = (name: string) => one(
        'select public.al_register_document($1,$2,$3,$4,$5,$6) data',
        [oa,connected,docId,name,payload.sha256,payload.byteSize],
      );
      assert.equal((await registerFromWeb(payload.name)).data.id,docId);
      await assert.rejects(registerFromWeb("different.pdf"),/UPLOAD_CONFLICT/);
      await actor(b);
      await assert.rejects(registerFromWeb(payload.name),/ACCESS_DENIED/);
      await db.exec("reset role");
      assert.equal((await one("select count(*)::int n from al_private.jobs where document_id=$1",[docId])).n,1);
      assert.equal((await one("select count(*)::int n from public.al_events where envelope_id=$1 and kind='document.uploaded' and metadata->>'document_id'=$2",[connected,docId])).n,1);
      await db.query("update public.al_documents set status='rejected',scan_report='{\"pdf\":\"FAIL\"}' where id=$1",[docId]);
      await db.query("update al_private.jobs set status='completed' where document_id=$1",[docId]);
      const retryScan = () => one("select public.al_retry_document_scan($1,$2,$3) data",[oa,connected,docId]);
      await actor(a);
      await assert.rejects(retryScan(),/DOCUMENT_SCAN_NOT_RETRYABLE/);
      await db.exec("reset role");
      await db.query("update public.al_documents set scan_report=null where id=$1",[docId]);
      await db.query("update al_private.jobs set status='failed',attempts=5,last_error='SCANNER_UNAVAILABLE' where document_id=$1",[docId]);
      await actor(b);
      await assert.rejects(retryScan(),/ACCESS_DENIED/);
      await actor(a);
      assert.equal((await retryScan()).data.status,"pending_scan");
      assert.equal((await retryScan()).data.status,"pending_scan");
      await db.exec("reset role");
      assert.deepEqual(await one("select status,attempts,last_error from al_private.jobs where document_id=$1",[docId]),
        {status:"pending",attempts:0,last_error:null});
      assert.equal((await one("select count(*)::int n from public.al_events where envelope_id=$1 and kind='document.scan_retried'",[connected])).n,1);
      await db.query(
        "update public.al_documents set status='ready',page_count=1 where id=$1",
        [docId],
      );
      await service();
    },
  );
  await t.test(
    "document fields bind real same-envelope recipient and page; stale edits fail",
    async () => {
      await service();
      fieldId = crypto.randomUUID();
      const field = {
        id: fieldId,
        documentId: docId,
        recipientId: first,
        type: "text",
        label: "Kundnamn",
        required: true,
        page: 0,
        x: 0.1,
        y: 0.1,
        width: 0.4,
        height: 0.05,
      };
      await assert.rejects(
        flow(connected, "fields", {
          generation: 1,
          fields: [{ ...field, recipientId: b }],
        }),
        /INVALID_FIELD_ASSIGNMENT/,
      );
      await assert.rejects(
        flow(connected, "fields", {
          generation: 1,
          fields: [{ ...field, page: 1 }],
        }),
        /INVALID_FIELD_ASSIGNMENT/,
      );
      assert.equal(
        (await flow(connected, "fields", { generation: 1, fields: [field] }))
          .generation,
        2,
      );
      await assert.rejects(flow(connected, "fields", { generation: 2, fields: [
        field, {...field,id:crypto.randomUUID(),recipientId:second},
      ] }), /FIELD_OVERLAP/);
      await db.exec("reset role");
      await db.query("update public.al_documents set scan_report=jsonb_build_object('pageBounds',jsonb_build_array(jsonb_build_object('x',0.15,'y',0.15,'width',0.7,'height',0.7))) where id=$1",[docId]);
      await service();
      await assert.rejects(flow(connected, "fields", { generation: 2, fields: [field] }), /FIELD_OUTSIDE_PAGE/);
      await db.exec("reset role");
      await db.query("update public.al_documents set scan_report=null where id=$1",[docId]);
      await service();
      const retry = await flow(connected, "fields", { generation: 1, fields: [field] });
      assert.equal(retry.generation, 2);
      await assert.rejects(
        flow(connected, "fields", { generation: 1, fields: [] }),
        /VERSION_CONFLICT/,
      );
    },
  );
  await t.test(
    "send fails closed without capability/worker; freezes snapshot and queues one sequential invitation",
    async () => {
      await service();
      snapshot = await flow(connected, "read");
      firstLink = crypto.randomUUID();
      secondLink = crypto.randomUUID();
      const payload = {
        generation: 2,
        snapshot,
        links: [
          { id: firstLink, recipientId: first, tokenHash: firstHash },
          { id: secondLink, recipientId: second, tokenHash: secondHash },
        ],
        keyFingerprint: "f".repeat(64),
      };
      await assert.rejects(
        flow(connected, "send", payload),
        /SIGNING_METHOD_NOT_READY/,
      );
      await db.exec("reset role");
      await db.exec(
        "update al_private.capabilities set enabled=true where method='email_approval'",
      );
      await service();
      await assert.rejects(
        flow(connected, "send", payload),
        /SIGNING_WORKER_NOT_READY/,
      );
      await db.query(
        "select public.al_signing_worker('heartbeat',null,null,$1)",
        [{ ready: true, keyFingerprint: "f".repeat(64) }],
      );
      webhookId = (
        await one(
          "select public.al_configure_webhook($1,$2,'https://example.com/hooks',$3) data",
          [a, oa, "9".repeat(64)],
        )
      ).data.id;
      const result = await flow(connected, "send", payload);
      assert.equal(result.status, "sent");
      assert.equal(
        (await flow(connected, "send", payload)).snapshotHash,
        result.snapshotHash,
      );
      await db.exec("reset role");
      assert.equal(
        (
          await one(
            "select count(*)::int n from al_private.signing_outbox where envelope_id=$1 and kind='invitation'",
            [connected],
          )
        ).n,
        1,
      );
      assert.equal(
        (
          await one(
            "select count(*)::int n from al_private.signing_links where envelope_id=$1",
            [connected],
          )
        ).n,
        2,
      );
      await service();
      await assert.rejects(
        flow(connected, "fields", { generation: 2, fields: [] }),
        /DOCUMENT_LOCKED/,
      );
    },
  );
  await t.test(
    "signer projection hides other recipients, secrets and storage paths; ordering enforced",
    async () => {
      await service();
      const view = (
        await one("select public.al_signer_command($1,'view') data", [
          firstHash,
        ])
      ).data;
      assert.equal(view.recipient.id, first);
      assert.equal(view.fields.length, 1);
      assert.ok(!JSON.stringify(view).includes("second@example.invalid"));
      assert.ok(!JSON.stringify(view).includes("storage_path"));
      assert.ok(!JSON.stringify(view).includes(firstHash));
      await assert.rejects(
        db.query("select public.al_signer_command($1,'document',$2)", [
          secondHash,
          { documentId: docId },
        ]),
        /WAITING_FOR_PREVIOUS_RECIPIENT/,
      );
      await assert.rejects(
        db.query("select public.al_signer_command($1,'view')", [
          "0".repeat(64),
        ]),
        /INVALID_SIGNING_LINK/,
      );
      await assert.rejects(
        db.query("select public.al_signer_command($1,'document',$2)", [
          firstHash,
          { documentId: b },
        ]),
        /DOCUMENT_NOT_FOUND/,
      );
    },
  );
  let firstDecision: any;
  await t.test(
    "approval binds frozen hash, required fields and exact retry; usage recorded once",
    async () => {
      await service();
      const v = (
        await one("select public.al_signer_command($1,'view') data", [
          firstHash,
        ])
      ).data;
      firstDecision = {
        intent: "approve",
        documentSetHash: v.snapshotHash,
        consentVersion: "email-approval-v1",
        consent: true,
        values: { [fieldId]: "Test person" },
      };
      await assert.rejects(
        db.query("select public.al_signer_command($1,'decide',$2)", [
          firstHash,
          { ...firstDecision, documentSetHash: "0".repeat(64) },
        ]),
        /DOCUMENT_SET_CHANGED/,
      );
      await assert.rejects(
        db.query("select public.al_signer_command($1,'decide',$2)", [
          firstHash,
          { ...firstDecision, values: {} },
        ]),
        /REQUIRED_FIELD/,
      );
      await assert.rejects(
        db.query("select public.al_signer_command($1,'decide',$2)", [
          firstHash,
          { ...firstDecision, values: { [b]: "foreign" } },
        ]),
        /UNASSIGNED_FIELD/,
      );
      assert.equal(
        (
          await one("select public.al_signer_command($1,'decide',$2) data", [
            firstHash,
            firstDecision,
          ])
        ).data.status,
        "signed",
      );
      assert.equal(
        (
          await one("select public.al_signer_command($1,'decide',$2) data", [
            firstHash,
            firstDecision,
          ])
        ).data.status,
        "signed",
      );
      await assert.rejects(
        db.query("select public.al_signer_command($1,'decide',$2)", [
          firstHash,
          { ...firstDecision, values: { [fieldId]: "changed" } },
        ]),
        /LINK_ALREADY_USED/,
      );
      await db.exec("reset role");
      assert.equal(
        (
          await one(
            "select count(*)::int n from public.al_usage_events where event_key=$1",
            ["signed:" + first],
          )
        ).n,
        1,
      );
      assert.equal(
        (
          await one(
            "select count(*)::int n from al_private.signing_outbox where effect_key=$1",
            ["invite:" + second],
          )
        ).n,
        1,
      );
      await service();
    },
  );
  await t.test(
    "last approval creates one durable finalization and does not prematurely complete envelope",
    async () => {
      await service();
      const v = (
        await one("select public.al_signer_command($1,'view') data", [
          secondHash,
        ])
      ).data;
      const decision = {
        intent: "approve",
        documentSetHash: v.snapshotHash,
        consentVersion: "email-approval-v1",
        consent: true,
        values: {},
      };
      const r = (
        await one("select public.al_signer_command($1,'decide',$2) data", [
          secondHash,
          decision,
        ])
      ).data;
      assert.equal(r.envelopeStatus, "finalizing");
      await db.exec("reset role");
      assert.equal(
        (
          await one(
            "select count(*)::int n from al_private.signing_outbox where envelope_id=$1 and kind='finalize'",
            [connected],
          )
        ).n,
        1,
      );
      await service();
      await assert.rejects(
        flow(connected, "download"),
        /FINAL_DOCUMENT_NOT_READY/,
      );
    },
  );
  await t.test(
    "worker leases fence late completion and accepted mail is not counted as document completion",
    async () => {
      await db.exec("reset role");
      await db.query(
        "update al_private.signing_outbox set status='cancelled' where envelope_id=$1 and kind<>'finalize'",
        [connected],
      );
      await service();
      const work = (await one("select public.al_signing_worker('claim') data"))
        .data;
      assert.equal(work.job.kind, "finalize");
      await assert.rejects(
        db.query("select public.al_signing_worker('finish',$1,$2,$3)", [
          work.job.id,
          crypto.randomUUID(),
          { status: "completed", result: { files: [] } },
        ]),
        /LEASE_LOST/,
      );
      await assert.rejects(
        db.query("select public.al_signing_worker('finish',$1,$2,$3)", [
          work.job.id,
          work.job.lease_token,
          { status: "accepted" },
        ]),
        /INVALID_JOB_RESULT/,
      );
      await db.exec("reset role");
      await db.query(
        "update al_private.signing_outbox set lease_until=now()-interval '1 second' where id=$1",
        [work.job.id],
      );
      await service();
      const newer = (await one("select public.al_signing_worker('claim') data"))
        .data;
      assert.notEqual(newer.job.lease_token, work.job.lease_token);
      await assert.rejects(
        db.query("select public.al_signing_worker('finish',$1,$2,$3)", [
          work.job.id,
          work.job.lease_token,
          { status: "failed" },
        ]),
        /LEASE_LOST/,
      );
      const files = [docId, "evidence"].map((documentId) => ({
        documentId,
        path: `${oa}/${connected}/${newer.job.lease_token}/${documentId}.${documentId === "evidence" ? "zip" : "pdf"}`,
        sha256: "a".repeat(64),
      }));
      await db.exec("reset role");
      for (const f of files)
        await db.query(
          "insert into storage.objects(bucket_id,name) values('al-final-documents',$1)",
          [f.path],
        );
      await service();
      await db.query("select public.al_signing_worker('finish',$1,$2,$3)", [
        work.job.id,
        newer.job.lease_token,
        { status: "completed", result: { files } },
      ]);
      assert.equal((await flow(connected, "download")).files.length, 2);
      await db.exec("reset role");
      assert.equal(
        (
          await one("select status from public.al_envelopes where id=$1", [
            connected,
          ])
        ).status,
        "completed",
      );
      assert.equal(
        (
          await one(
            "select count(*)::int n from public.al_usage_events where event_key=$1",
            ["completed:" + connected],
          )
        ).n,
        1,
      );
      await service();
    },
  );
  await t.test(
    "private signing tables and RPCs reject ordinary authenticated users",
    async () => {
      await actor(a);
      for (const table of [
        "signing_cases",
        "signing_links",
        "signing_outbox",
        "webhook_secrets",
      ])
        await assert.rejects(
          db.query("select * from al_private." + table),
          /permission denied/,
        );
      for (const sql of [
        "select public.al_signing_worker('claim')",
        "select public.al_signer_command('fake','view')",
      ])
        await assert.rejects(db.query(sql), /permission denied/);
    },
  );

  await t.test(
    "connected HTTP handlers -> real PostgreSQL -> delivery worker -> recipient approval -> PDF evidence -> completed",
    async () => {
      const { connectedRoute, publicSigning } = await import(
        "../supabase/functions/avtalslank-api/connected.ts"
      );
      const { processSigningJob } = await import("../apps/worker/signing.ts");
      const { PDFDocument } = await import("pdf-lib");
      const secret = "8".repeat(64),
        config = {
          secret,
          publicOrigin: "https://avtalslank.test",
          resendKey: "synthetic-key",
          from: "signing@example.invalid",
          domainVerified: true,
        };
      const oldDeno = (globalThis as any).Deno;
      (globalThis as any).Deno = {
        env: {
          get: (name: string) =>
            name === "SIGNING_LINK_SECRET" ? secret : undefined,
        },
      };
      const objects = new Map<string, Uint8Array>();
      const previousFetch = globalThis.fetch;
      let issuedGrants = 0;
      globalThis.fetch = async (input, options) => {
        const requested = new URL(String(input));
        if (requested.origin !== "https://storage.example.invalid") return previousFetch(input, options);
        const key = decodeURIComponent(requested.pathname.slice(1));
        const source = objects.get(key);
        if (!source) return new Response(null, { status: 404 });
        const headers = new Headers({ "Accept-Ranges": "bytes" });
        const range = new Headers(options?.headers).get("Range");
        if (range === "bytes=4-9") {
          headers.set("Content-Range", `bytes 4-9/${source.length}`);
          return new Response(source.slice(4, 10), { status: 206, headers });
        }
        return new Response(new Uint8Array(source), { headers });
      };
      let sentToken = "";
      const client: any = {
        rpc: async (name: string, args: Record<string, unknown> = {}) => {
          try {
            await service();
            const keys = Object.keys(args);
            if (
              !/^[a-z_]+$/.test(name) ||
              keys.some((k) => !/^[a-z_]+$/.test(k))
            )
              throw Error("UNSAFE_TEST_RPC");
            const sql = `select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(",")}) data`;
            return {
              data: (await one(sql, Object.values(args))).data,
              error: null,
            };
          } catch (error) {
            return { data: null, error };
          }
        },
        storage: {
          from: (bucket: string) => ({
            upload: async (path: string, bytes: Uint8Array | Blob) => {
              if (objects.has(bucket + "/" + path))
                return { error: Error("EXISTS") };
              objects.set(bucket + "/" + path, bytes instanceof Blob ? new Uint8Array(await bytes.arrayBuffer()) : bytes);
              await db.exec("reset role");
              await db.query(
                "insert into storage.objects(bucket_id,name) values($1,$2)",
                [bucket, path],
              );
              await service();
              return { data: { path }, error: null };
            },
            createSignedUrl: async (path: string, duration: number, options: { download: string }) => {
              assert.equal(duration, 60);
              assert.equal(bucket, "al-final-documents");
              issuedGrants++;
              const key = bucket + "/" + path;
              return objects.has(key) ? { data: {
                signedUrl: `https://storage.example.invalid/${encodeURIComponent(key)}?download=${encodeURIComponent(options.download)}`,
              }, error: null } : { data: null, error: Error("NOT_FOUND") };
            },
            download: async (path: string) =>
              objects.has(bucket + "/" + path)
                ? {
                    data: new Blob([
                      new Uint8Array(objects.get(bucket + "/" + path)!),
                    ]),
                    error: null,
                  }
                : { data: null, error: Error("NOT_FOUND") },
          }),
        },
      };
      try {
        await actor(a);
        const envelope = (
          await one(
            "select public.al_save_draft($1,'Full connected journey') data",
            [oa],
          )
        ).data;
        const recipient = (
          await one(
            "select public.al_add_recipient($1,$2,'Synthetic Signer','signer@example.invalid','email_approval',1) data",
            [oa, envelope.id],
          )
        ).data;
        const secondRecipient = (await one(
          "select public.al_add_recipient($1,$2,'Second Signer','second@example.invalid','email_approval',2) data",
          [oa,envelope.id],
        )).data;
        const identity = { actor: a, keyHash: null, organizationId: oa };
        const keyHash = await sha256Hex("synthetic-connected-write-key");
        await db.query("select public.al_issue_api_key($1,'Write integration','al_live_66333726',$2,array['envelopes:write'])", [oa, keyHash]);
        const writeIdentity = { actor: null, keyHash, organizationId: null };
        const route = (operation: string, body?: any, replayKey?: string) =>
          connectedRoute(
            new Request(
              `https://api.test/v1/envelopes/${envelope.id}/${operation}?organizationId=${oa}`,
              {
                method: body ? "POST" : "GET",
                headers: { "content-type": "application/json", ...(replayKey ? {"idempotency-key":replayKey} : {}) },
                ...(body ? { body: JSON.stringify(body) } : {}),
              },
            ),
            `/v1/envelopes/${envelope.id}/${operation}`,
            client,
            operation === "send" || replayKey ? writeIdentity : identity,
            body ?? {},
          );
        await assert.rejects(connectedRoute(
          new Request(`https://api.test/v1/envelopes/${envelope.id}/prepare`),
          `/v1/envelopes/${envelope.id}/prepare`, client, writeIdentity, {},
        ), /SCOPE_DENIED/);
        const documentId = crypto.randomUUID();
        const appendixId = crypto.randomUUID();
        const documentBytes = new Map<string, Uint8Array>();
        await db.exec("reset role");
        await db.exec("update al_private.jobs set status='completed' where status='pending'");
        for (const [id,name,pageSize] of [
          [documentId,'contract.pdf',[595,842]],
          [appendixId,'appendix.pdf',[842,595]],
        ] as const) {
          const pdf = await PDFDocument.create();
          pdf.addPage([...pageSize]);
          const bytes = await pdf.save();
          documentBytes.set(id,bytes);
          const upload = (filename: string) => connectedRoute(
            new Request(
              `https://api.test/v1/envelopes/${envelope.id}/documents?organizationId=${oa}&documentId=${id}&name=${filename}`,
              {method:'POST',headers:{'content-type':'application/pdf','idempotency-key':'test-upload-'+id},body:new Uint8Array(bytes)},
            ),
            `/v1/envelopes/${envelope.id}/documents`, client, writeIdentity, {},
          );
          const uploaded: any = await upload(name);
          assert.equal(uploaded.data.status,"pending_scan");
          assert.deepEqual(await upload(name),uploaded);
          await assert.rejects(upload('different.pdf'),/IDEMPOTENCY_CONFLICT/);
          const scan = (await client.rpc("al_claim_document_job")).data;
          assert.equal(scan.document.id,id);
          // The worker receives a synthetic scanner verdict in this integration test.
          const result = await client.rpc("al_finish_document_job",{
            p_id:scan.id,p_lease:scan.leaseToken,
            p_report:{sha256:await sha256Hex(bytes),byteSize:bytes.length,malware:"CLEAN",pdf:"PASS",pageCount:1},
          });
          if(result.error)throw result.error;
        }
        const fid = crypto.randomUUID();
        const dateField = crypto.randomUUID();
        const fieldIntent = {
          generation: 1,
          fields: [
            {
              id: fid,
              documentId,
              recipientId: recipient.id,
              label: "Name",
              type: "text",
              required: true,
              page: 0,
              x: 0.1,
              y: 0.1,
              width: 0.5,
              height: 0.05,
            },
            {
              id: dateField, documentId, recipientId: recipient.id, label: "Date",
              type: "date", required: false, page: 0, x: 0.1, y: 0.2, width: 0.5, height: 0.05,
            },
          ],
        };
        const fieldsWritten = await route("fields",fieldIntent,"test-fields-write");
        assert.deepEqual(await route("fields",fieldIntent,"test-fields-write"),fieldsWritten);
        await assert.rejects(route("fields",{...fieldIntent,generation:2},"test-fields-write"),/IDEMPOTENCY_CONFLICT/);
        await client.rpc("al_signing_worker", {
          p_action: "heartbeat",
          p_payload: { ready: true, keyFingerprint: await sha256Hex(secret) },
        });
        await db.exec('reset role');await db.query("insert into al_private.document_tariffs(organization_id,version,document_ore,included_signers,extra_signer_ore) values($1,2,1000,1,250)",[oa]);
        const quote = (await route("quote") as any).data;
        assert.deepEqual(quote.review.recipients.map((r: any) => r.email),["signer@example.invalid","second@example.invalid"]);
        assert.equal(quote.review.documents.length,2);
        assert.equal(quote.totalOre,2500);
        await assert.rejects(route('send',{generation:2,priceHash:'stale'}),/PRICE_CHANGED/);
        const started: any = await route("send", { generation: 2,priceHash:quote.hash },"test-send-write");
        assert.equal(started.data.status, "sent");
        assert.deepEqual(await route("send",{generation:2,priceHash:quote.hash},"test-send-write"),started);
        await assert.rejects(route("send",{generation:2,priceHash:"different-review"},"test-send-write"),/IDEMPOTENCY_CONFLICT/);
        assert.deepEqual(await route("send",{generation:2,priceHash:quote.hash}),started);
        await assert.rejects(route("send",{generation:2,priceHash:"different-review"}),/PRICE_CHANGED/);
        await assert.rejects(route("send",{generation:3,priceHash:quote.hash}),/VERSION_CONFLICT/);
        await db.exec("reset role");
        await db.query(
          "update al_private.signing_outbox set status='cancelled' where envelope_id<>$1 or kind='webhook'",
          [envelope.id],
        );
        await service();
        await db.exec("reset role");
        const frozenCompanyName = (await one("select name from public.al_organizations where id=$1", [oa])).name;
        await service();
        const invitationTokens = new Map<string,string>();
        for (let count = 0; count < 2; count++) {
          const invitation = (await client.rpc("al_signing_worker",{p_action:"claim"})).data;
          assert.equal(invitation.job.kind,"invitation");
          assert.equal((await client.rpc("al_signing_mail_preflight", {
            p_job: invitation.job.id, p_lease: invitation.job.lease_token, p_token_hash: "0".repeat(64),
          })).data, false);

          await processSigningJob(client,config,invitation,{
            fetch:async (_input: any,init: any) => {
              const mail = JSON.parse(init.body);
              assert.ok(mail.text.includes("Skickat av " + frozenCompanyName));
              assert.equal(init.headers["idempotency-key"],invitation.job.effect_key);
              const token = new URL(mail.text.match(/https:\/\/[^\s]+/)[0]).hash.slice("#token=".length);
              assert.equal(token.length,64);
              invitationTokens.set(mail.to[0],token);
              return new Response(JSON.stringify({id:`synthetic-provider-${count}`}),{status:200});
            },
            postWebhook:async()=>204,
          } as any);
        }
        assert.equal(invitationTokens.size,2);
        sentToken=invitationTokens.get("signer@example.invalid")!;
        const signer = (action: string, body: any = {}) =>
          publicSigning(
            new Request("https://api.test/v1/signer/" + action, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ token: sentToken, ...body }),
            }),
            "/v1/signer/" + action,
            client,
          );
        await db.exec("reset role");
        const originalName = (await one("select name from public.al_organizations where id=$1", [oa])).name;
        await db.query("update public.al_organizations set name='Nytt företagsnamn' where id=$1", [oa]);
        await service();
        const frozenSender: any = await signer("view");
        assert.equal(frozenSender.data.senderName, originalName);
        await db.exec("reset role");
        await db.query("update public.al_organizations set name=$2 where id=$1", [oa, originalName]);
        await actor(a);
        const followup = (await one("select public.al_agreement_followup($1,$2) data", [oa, envelope.id])).data;
        assert.equal(Date.parse(followup.expiresAt), Date.parse(frozenSender.data.expiresAt));
        assert.equal(followup.declined, null);
        await actor(b);
        await assert.rejects(db.query("select public.al_agreement_followup($1,$2)", [oa, envelope.id]), /ACCESS_DENIED/);
        await service();
        const view: any = await signer("view");
        assert.equal(view.data.recipient.id, recipient.id);
        assert.ok(!JSON.stringify(view).includes("storage_path"));
        assert.equal(view.data.documents.length,2);
        for (const [id,bytes] of documentBytes) {
          const file=await signer("document",{documentId:id});
          assert.ok(file instanceof Response);
          assert.equal(await sha256Hex(new Uint8Array(await file.arrayBuffer())),await sha256Hex(bytes));
        }
        const decision = {
          intent: "approve",
          documentSetHash: view.data.snapshotHash,
          consentVersion: "email-approval-v1",
          consent: true,
          values: { [fid]: "Synthetic Signer" },
          identity:{name:"Synthetic Signer",personalNumber:"199001010017"},
        };
        await assert.rejects(()=>signer("decide",{decision:{...decision,identity:{name:"X",personalNumber:"199001010018"}}}),/INVALID_SIGNER_IDENTITY/);
        await assert.rejects(() => signer("decide", {
          decision: { ...decision, values: { ...decision.values, [dateField]: "2026-02-30" } },
        }), /INVALID_DATE/);
        const approved: any = await signer("decide", { decision });
        assert.equal(approved.data.envelopeStatus,"in_progress");
        const firstToken=sentToken;
        sentToken=invitationTokens.get("second@example.invalid")!;
        const secondView: any=await signer("view");
        assert.equal(secondView.data.recipient.id,secondRecipient.id);
        assert.equal(secondView.data.documents.length,2);
        const secondApproval: any=await signer("decide",{decision:{
          ...decision,values:{},identity:{name:"Second Signer",personalNumber:"199001010025"},
        }});
        assert.equal(secondApproval.data.envelopeStatus,"finalizing");
        await db.exec("reset role");
        await db.query("update al_private.signing_links set expires_at=now()-interval '1 minute' where envelope_id=$1 and recipient_id=$2", [envelope.id, recipient.id]);
        await db.query("update al_private.signing_outbox set status='running',attempts=5,lease_until=now()-interval '1 second',lease_token=gen_random_uuid() where envelope_id=$1 and kind='finalize'", [envelope.id]);
        await service();
        // Claim closes exhausted finalize work before selecting its next job.
        const recoveredRecipientIds: string[] = [];
        const firstQueued = (await client.rpc("al_signing_worker",{p_action:"claim"})).data;
        if (firstQueued?.job?.kind === "webhook") {
          await processSigningJob(client, config, firstQueued, { fetch: globalThis.fetch, postWebhook: async (_url, body) => {
            const event = JSON.parse(body);
            assert.equal(event.type, "recipient.signed");
            assert.ok(event.recipientId);
            recoveredRecipientIds.push(event.recipientId);
            return 204;
          } });
        }

        await service();
        const failedView: any = await signer("view");
        assert.equal(failedView.data.recipient.status, "signed");
        assert.equal(failedView.data.finalizationFailed, true);
        assert.deepEqual(failedView.data.documents, []);
        await assert.rejects(signer("document", { documentId }), /INVALID_SIGNING_LINK|LINK_ALREADY_USED/);
        await one("select public.al_retry_signing_finalize($1,$2,$3) data", [a, oa, envelope.id]);
        const resumedView: any = await signer("view");
        assert.equal(resumedView.data.finalizationFailed, false);

        sentToken=firstToken;
        const deliveredRecipients: string[] = recoveredRecipientIds;
        let finalize = (await client.rpc("al_signing_worker",{p_action:"claim"})).data;
        for (let count = 0; count < 2 && finalize.job.kind === "webhook"; count++) {
          await processSigningJob(client,config,finalize,{
            fetch:globalThis.fetch,
            postWebhook:async(_url, body) => {
              const event = JSON.parse(body);
              assert.equal(event.type, "recipient.signed");
              assert.equal(event.email, undefined);
              deliveredRecipients.push(event.recipientId);
              return 204;
            },
          });
          finalize = (await client.rpc("al_signing_worker",{p_action:"claim"})).data;
        }
        assert.deepEqual(deliveredRecipients.toSorted(), [recipient.id, secondRecipient.id].toSorted());
        assert.equal(finalize.job.kind, "finalize");
        const queuedAt = new Date(Date.now() - 86400000).toISOString();
        await processSigningJob(client, config, { ...finalize, job: { ...finalize.job, created_at: queuedAt } });
        await service();
        await assert.rejects(db.query("select public.al_document_quote($1,null,$2,$3)", [b, ob, envelope.id]), /ENVELOPE_NOT_FOUND/);
        await db.exec("begin");
        try {
          for (const action of ["read", "deliveries", "download"]) {
            const read = await one("select public.al_flow_command($1,null,$2,$3,$4,'{}') data", [a, oa, envelope.id, action]);
            assert.ok(read.data);
            if (action === "deliveries") assert.ok(read.data.some((delivery: any) => delivery.recipient_name));
          }
          assert.ok((await one("select public.al_document_quote($1,null,$2,$3) data", [a, oa, envelope.id])).data.hash);
          const locks = await one("select count(*)::int as count from pg_locks where pid=pg_backend_pid() and relation='public.al_envelopes'::regclass and mode='RowShareLock'");
          assert.equal(locks.count, 0);
        } finally {
          await db.exec("rollback");
        }
        const result: any = await route("final");
        assert.ok(result instanceof Response);
        const archive = new Uint8Array(await result.arrayBuffer());
        const {verifyEvidenceZip}=await import("../packages/evidence/src/zip.ts");
        const checkedArchive = await verifyEvidenceZip(archive);
        assert.equal(checkedArchive.verified, true);
        assert.ok(checkedArchive.manifest?.entries.some((entry) => entry.path === "snapshot.json"));
        const packageBytes = Buffer.from(archive);
        for (const [id, name] of [[documentId, "contract.pdf"], [appendixId, "appendix.pdf"]]) {
          const original = checkedArchive.manifest!.entries.find((entry) => entry.path === `original/${id}.pdf`);
          assert.ok(original);
          assert.ok(packageBytes.includes(`"name": "${name}",\n      "sha256": "${original.sha256}"`));
        }
        assert.ok(!packageBytes.includes('"storage_path"'));
        assert.ok(Date.parse(checkedArchive.manifest!.createdAt) > Date.parse(queuedAt));
        assert.equal((checkedArchive.manifest!.metadata as Record<string, string>).queuedAt, queuedAt);
        await db.exec("reset role");
        const publication = await one("select finalized_at=(result->>'publishedAt')::timestamptz as matches,result->>'publishedAt' published from al_private.signing_cases where envelope_id=$1", [envelope.id]);
        assert.equal(publication.matches, true);
        assert.ok(Date.parse(publication.published) >= Date.parse(checkedArchive.manifest!.createdAt));
        await service();
        const grant: any = await signer("evidence", { transfer: "direct" });
        assert.ok(grant.data.url.endsWith("?download=bevisarkiv.zip"));
        assert.equal(grant.data.sha256, await sha256Hex(archive));
        const finalPath = `/v1/envelopes/${envelope.id}/final`;
        const ranged = await connectedRoute(new Request(`https://api.test${finalPath}`, {
          headers: { Range: "bytes=4-9" },
        }), finalPath, client, identity, {});
        assert.ok(ranged instanceof Response);
        assert.equal(ranged.status, 206);
        assert.equal(ranged.headers.get("Content-Range"), `bytes 4-9/${archive.length}`);
        assert.equal(ranged.headers.get("X-Content-SHA256"), await sha256Hex(archive));
        assert.deepEqual(new Uint8Array(await ranged.arrayBuffer()), archive.slice(4, 10));
        const previousGrants = issuedGrants;
        await assert.rejects(connectedRoute(new Request(`https://api.test${finalPath}?transfer=direct`),
          finalPath, client, { actor: b, keyHash: null, organizationId: ob }, {}), /ENVELOPE_NOT_FOUND/);
        assert.equal(issuedGrants, previousGrants);
        const signerArchive=await signer("evidence");assert.ok(signerArchive instanceof Response);
        assert.equal(await sha256Hex(new Uint8Array(await (signerArchive as Response).arrayBuffer())),await sha256Hex(archive));
        assert.equal(archive[0], 0x50);
        assert.equal(archive[1], 0x4b);
        await db.exec("reset role");
        await db.query("update al_private.signing_links set expires_at=now()-interval '1 minute' where envelope_id=$1 and recipient_id=$2", [envelope.id, recipient.id]);
        await service();
        const completedView: any = await signer("view");
        assert.ok(Date.parse(completedView.data.downloadUntil) > Date.parse(completedView.data.expiresAt));
        const recipientFinal = await signer("final", { documentId });
        assert.ok(recipientFinal instanceof Response);
        assert.equal(
          (
            await PDFDocument.load(
              await (recipientFinal as Response).arrayBuffer(),
            )
          ).getPageCount(),
          2,
        );
        await db.exec("reset role");
        await db.query("update al_private.signing_links set expires_at=$3 where envelope_id=$1 and recipient_id=$2", [envelope.id, recipient.id, view.data.expiresAt]);
        const originalEvidence=(await one("select signer_evidence as ev from al_private.signing_links where envelope_id=$1 and recipient_id=$2",[envelope.id,recipient.id])).ev;
        assert.equal(originalEvidence.personalNumber,"199001010017");assert.match(originalEvidence.signingHash,/^[a-f0-9]{64}$/);
        await service();const replay=await signer("decide",{decision});assert.equal((replay as any).data.status,"signed");
        await db.exec("reset role");assert.deepEqual((await one("select signer_evidence as ev from al_private.signing_links where envelope_id=$1 and recipient_id=$2",[envelope.id,recipient.id])).ev,originalEvidence);
        const completion=(await one("select count(*)::int n from al_private.signing_outbox where envelope_id=$1 and kind='completion'",[envelope.id])).n;assert.equal(completion,2);
        await db.query("update al_private.signing_outbox set status='cancelled' where status='pending' and (envelope_id<>$1 or kind<>'completion')",[envelope.id]);await service();
        const mailJob=(await client.rpc("al_signing_worker",{p_action:"claim"})).data;assert.equal(mailJob.job.kind,"completion");
        await processSigningJob(client,config,mailJob,{fetch:async(_url:any,init:any)=>{const m=JSON.parse(init.body);assert.match(m.subject,/signerade avtal/);assert.ok(!JSON.stringify(m).includes("199001010017"));return new Response(JSON.stringify({id:"synthetic-completion-reference"}),{status:200});},postWebhook:async()=>204} as any);

        await db.exec("reset role");
        assert.equal(
          (
            await one("select status from public.al_envelopes where id=$1", [
              envelope.id,
            ])
          ).status,
          "completed",
        );
        assert.equal(
          (
            await one(
              "select sum(quantity)::int n from public.al_usage_events where envelope_id=$1 and kind='envelope_completed'",
              [envelope.id],
            )
          ).n,
          1,
        );
        assert.equal(
          (
            await one(
              "select count(*)::int n from al_private.signing_outbox where envelope_id=$1 and kind='invitation' and status='accepted'",
              [envelope.id],
            )
          ).n,
          2,
        );
        assert.equal(
          await sha256Hex(
            objects.get(`al-documents/${oa}/${envelope.id}/${documentId}.pdf`)!,
          ),
          await sha256Hex(documentBytes.get(documentId)!),
        );
        const appendix=await signer("final",{documentId:appendixId});
        assert.ok(appendix instanceof Response);
        assert.equal((await PDFDocument.load(await appendix.arrayBuffer())).getPageCount(),2);
      } finally {
        globalThis.fetch = previousFetch;
        (globalThis as any).Deno = oldDeno;
      }
    },
  );

  await t.test(
    "cancellation, decline and expiry revoke future signing and never complete an envelope",
    async () => {
      async function started(twoRecipients = false) {
        await actor(a);
        const e = (
          await one("select public.al_save_draft($1,'Lifecycle test') data", [
            oa,
          ])
        ).data;
        const r = (
          await one(
            "select public.al_add_recipient($1,$2,'Lifecycle Signer','lifecycle@example.invalid','email_approval',1) data",
            [oa, e.id],
          )
        ).data;
        const other = twoRecipients ? (await one(
          "select public.al_add_recipient($1,$2,'Second Lifecycle Signer','second-lifecycle@example.invalid','email_approval',2) data",
          [oa, e.id],
        )).data : null;
        const otherHash = other ? await sha256Hex(crypto.randomUUID()) : null;
        const d = crypto.randomUUID(),
          hash = await sha256Hex(crypto.randomUUID());
        await db.exec("reset role");
        await db.query(
          "insert into storage.objects(bucket_id,name) values('al-documents',$1)",
          [`${oa}/${e.id}/${d}.pdf`],
        );
        await service();
        await flow(e.id, "register_document", {
          id: d,
          name: "lifecycle.pdf",
          sha256: "a".repeat(64),
          byteSize: 5,
        });
        await db.exec("reset role");
        await db.query(
          "update public.al_documents set status='ready',page_count=1 where id=$1",
          [d],
        );
        await service();
        await db.query(
          "select public.al_signing_worker('heartbeat',null,null,$1)",
          [{ ready: true, keyFingerprint: "f".repeat(64) }],
        );
        const result = await flow(e.id, "send", {
          generation: 1,
          snapshot: await flow(e.id, "read"),
          links: [
            { id: crypto.randomUUID(), recipientId: r.id, tokenHash: hash },
            ...(other ? [{ id: crypto.randomUUID(), recipientId: other.id, tokenHash: otherHash }] : []),
          ],
          keyFingerprint: "f".repeat(64),
        });
        return { e, r, hash, result, otherHash };
      }
      async function leaseInvitation(envelopeId: string) {
        const lease = crypto.randomUUID();
        await db.exec("reset role");
        const job = await one(
          `update al_private.signing_outbox set status='running', lease_token=$2,
            lease_until=now()+interval '5 minutes', attempts=1
           where envelope_id=$1 and kind='invitation' returning id`,
          [envelopeId, lease],
        );
        await service();
        return { id: job.id, lease };
      }
      async function beginHandoff(job: {id: string; lease: string}, tokenHash: string) {
        return (await one("select public.al_signing_mail_preflight($1,$2,$3) data", [
          job.id, job.lease, tokenHash,
        ])).data;
      }
      const cancelled = await started();
      const unstarted = await leaseInvitation(cancelled.e.id);
      assert.equal((await flow(cancelled.e.id, "cancel")).status, "cancelled");
      assert.equal(await beginHandoff(unstarted, cancelled.hash), false);
      await db.query("select public.al_signing_worker('finish',$1,$2,$3)", [
        unstarted.id, unstarted.lease, {status:"failed", error:"EMAIL_LINK_NOT_ELIGIBLE"},
      ]);
      await db.exec("reset role");
      const stoppedMail = await one(
        "select status,mail_handoff_started_at,lease_token from al_private.signing_outbox where id=$1",
        [unstarted.id],
      );
      assert.deepEqual(stoppedMail, {status:"cancelled",mail_handoff_started_at:null,lease_token:null});
      await service();
      assert.equal((await flow(cancelled.e.id, "cancel")).status, "cancelled");
      await db.exec("reset role");
      const cancelEvents = await one("select count(*)::int as n from public.al_events where envelope_id=$1 and kind='envelope.cancelled'", [cancelled.e.id]);
      assert.equal(cancelEvents.n, 1);
      const eventDelivery = await one(
        `select id from al_private.signing_outbox where envelope_id=$1 and kind='webhook'
           and payload->>'endpointId'=$2 and payload->'event'->>'type'='envelope.cancelled'`,
        [cancelled.e.id,webhookId],
      );
      const { processSigningJob } = await import("../apps/worker/signing.ts");
      const { verifyWebhook } = await import("../packages/webhooks/src/index.ts");
      const appliedEvents = new Set<string>();
      for (const attempt of [1,2]) {
        await db.exec("reset role");
        const lease = crypto.randomUUID();
        const job = await one(
          `update al_private.signing_outbox set status='running',lease_token=$2,
            lease_until=now()+interval '5 minutes',attempts=$3
           where id=$1 and status='pending' returning *`,
          [eventDelivery.id,lease,attempt],
        );
        await service();
        const client = {
          rpc: async (method: string, args: Record<string, unknown>) => {
            if (method === "al_webhook_delivery_context") return {data:(await one(
              "select public.al_webhook_delivery_context($1,$2) data",[args.p_id,args.p_lease],
            )).data,error:null};
            assert.equal(method,"al_signing_worker");
            return {data:(await one("select public.al_signing_worker($1,$2,$3,$4) data", [
              args.p_action,args.p_id,args.p_lease,args.p_payload,
            ])).data,error:null};
          },
        };
        await processSigningJob(client as any, {} as any, {job}, {
          fetch: async () => { throw Error("EMAIL_MUST_NOT_BE_USED"); },
          postWebhook: async (_url,body,headers) => {
            const event = JSON.parse(body);
            assert.equal(event.type,"envelope.cancelled");
            assert.equal(event.envelopeId,cancelled.e.id);
            assert.equal(headers["x-avtalslank-event-id"],event.id);
            assert.equal(await verifyWebhook({
              body,timestamp:headers["x-avtalslank-timestamp"],signature:headers["x-avtalslank-signature"],
            },"9".repeat(64)),true);
            appliedEvents.add(event.id);
            return attempt === 1 ? 503 : 204;
          },
        });
      }
      await db.exec("reset role");
      assert.equal((await one("select status from al_private.signing_outbox where id=$1",[eventDelivery.id])).status,"completed");
      assert.equal(appliedEvents.size,1);
      await service();
      await assert.rejects(
        db.query("select public.al_signer_command($1,'view')", [
          cancelled.hash,
        ]),
        /INVALID_SIGNING_LINK/,
      );
      const alreadyStarted = await started();
      const handedOff = await leaseInvitation(alreadyStarted.e.id);
      assert.equal(await beginHandoff(handedOff, alreadyStarted.hash), true);
      assert.equal(await beginHandoff(handedOff, alreadyStarted.hash), false);
      assert.equal((await flow(alreadyStarted.e.id, "cancel")).status, "cancelled");
      await db.exec("reset role");
      const activeDelivery = await one(
        "select status,mail_handoff_started_at from al_private.signing_outbox where id=$1", [handedOff.id],
      );
      assert.equal(activeDelivery.status, "running");
      assert.ok(activeDelivery.mail_handoff_started_at);
      await db.query("update al_private.signing_outbox set lease_until=now()-interval '1 minute' where id=$1", [
        handedOff.id,
      ]);
      await service();
      await db.query("select public.al_signing_worker('claim')");
      await db.exec("reset role");
      assert.deepEqual(await one(
        "select status,last_error from al_private.signing_outbox where id=$1", [handedOff.id],
      ), {status:"reconcile",last_error:"LEASE_EXPIRED_UNKNOWN_OUTCOME"});
      await service();

      const declined = await started();
      const response = (
        await one("select public.al_signer_command($1,'decide',$2) data", [
          declined.hash,
          {
            intent: "decline",
            documentSetHash: declined.result.snapshotHash,
            reason: "Incorrect agreement",
          },
        ])
      ).data;
      assert.equal(response.envelopeStatus, "declined");
      await actor(a);
      const followup = (await one("select public.al_agreement_followup($1,$2) data", [oa, declined.e.id])).data;
      assert.equal(followup.declined.reason, "Incorrect agreement");
      assert.ok(followup.declined.recipientName);
      await service();

      await assert.rejects(
        db.query("select public.al_signer_command($1,'decide',$2)", [
          declined.hash,
          {
            intent: "approve",
            documentSetHash: declined.result.snapshotHash,
            consent: true,
            consentVersion: "email-approval-v1",
            values: {},
          },
        ]),
        /LINK_ALREADY_USED/,
      );
      const split = await started(true);
      await one("select public.al_signer_command($1,'decide',$2) data", [split.hash, {
        intent: "approve", documentSetHash: split.result.snapshotHash,
        consent: true, consentVersion: "email-approval-v1", values: {},
      }]);
      await one("select public.al_signer_command($1,'decide',$2) data", [split.otherHash, {
        intent: "decline", documentSetHash: split.result.snapshotHash, reason: "Synthetic refusal",
      }]);
      const own = (await one("select public.al_signer_command($1,'view') data", [split.hash])).data;
      assert.equal(own.status, "declined");
      assert.equal(own.recipient.status, "signed");
      assert.deepEqual(own.documents, []);
      assert.deepEqual(own.fields, []);
      assert.ok(!JSON.stringify(own).includes("Synthetic refusal"));
      await assert.rejects(db.query("select public.al_signer_command($1,'document')", [split.hash]), /INVALID_SIGNING_LINK/);
      const expired = await started();
      await db.exec("reset role");
      await db.query(
        "update al_private.signing_cases set expires_at=now()-interval '1 second' where envelope_id=$1",
        [expired.e.id],
      );
      await service();
      assert.equal((await one("select public.al_expire_signing() n")).n, 1);
      await assert.rejects(
        db.query("select public.al_signer_command($1,'view')", [expired.hash]),
        /INVALID_SIGNING_LINK/,
      );
      await db.exec("reset role");
      assert.equal(
        (
          await one("select status from public.al_envelopes where id=$1", [
            expired.e.id,
          ])
        ).status,
        "expired",
      );
      assert.equal(
        (
          await one(
            "select count(*)::int n from public.al_usage_events where envelope_id=any($1::uuid[]) and kind='envelope_completed'",
            [[cancelled.e.id, declined.e.id, expired.e.id]],
          )
        ).n,
        0,
      );
    },
  );
  await t.test('team invitations bind verified email, role and organization; retries cannot restore access',async()=>{
    const reader='33333333-3333-4333-8333-333333333333';
    const team=async(user:string,org:string|null,action:string,payload:unknown={})=>(await one('select public.al_team_command($1,$2,$3,$4) data',[user,org,action,payload])).data;
    await actor(a);
    await assert.rejects(team(a,oa,'list'),/permission denied/);
    await service();
    await assert.rejects(team(b,oa,'list'),/ACCESS_DENIED/);
    const hash='9'.repeat(64);
    const inv=await team(a,oa,'create',{email:' B@example.invalid ',role:'sender',tokenHash:hash});
    assert.ok(inv.id);
    await assert.rejects(team(a,oa,'create',{email:'b@example.invalid',role:'reader',tokenHash:'8'.repeat(64)}),/duplicate key/);
    await assert.rejects(team(a,null,'accept',{tokenHash:hash}),/INVALID_INVITATION/);
    await db.exec('reset role');await db.query('update auth.users set email_confirmed_at=null where id=$1',[b]);await service();
    await assert.rejects(team(b,null,'accept',{tokenHash:hash}),/INVALID_INVITATION/);
    await db.exec('reset role');await db.query('update auth.users set email_confirmed_at=now() where id=$1',[b]);await service();
    assert.equal((await team(b,null,'accept',{tokenHash:hash})).organizationId,oa);
    assert.equal((await team(b,null,'accept',{tokenHash:hash})).accepted,true);
    await assert.rejects(team(b,oa,'create',{email:'new@example.invalid',role:'sender',tokenHash:'7'.repeat(64)}),/ADMIN_REQUIRED/);
    await assert.rejects(team(a,oa,'create',{email:'b@example.invalid',role:'admin',tokenHash:'8'.repeat(64)}),/ALREADY_MEMBER/);
    const listed=await team(a,oa,'list');assert.equal(JSON.stringify(listed).includes(hash),false);
    await assert.rejects(team(a,oa,'leave'),/LAST_OWNER/);
    assert.equal((await team(b,oa,'leave')).left,true);
    assert.equal((await team(b,null,'accept',{tokenHash:hash})).accepted,true);
    await assert.rejects(team(b,oa,'list'),/ACCESS_DENIED/);
    const revoked=await team(a,oa,'create',{email:'b@example.invalid',role:'reader',tokenHash:'8'.repeat(64)});
    await assert.rejects(team(b,ob,'revoke',{id:revoked.id}),/INVITATION_NOT_FOUND/);
    await team(a,oa,'revoke',{id:revoked.id});
    await assert.rejects(team(b,null,'accept',{tokenHash:'8'.repeat(64)}),/INVALID_INVITATION/);
    await db.exec('reset role');await db.query("update public.al_memberships set active=true,role='admin' where organization_id=$1 and user_id=$2",[oa,b]);await service();
    await assert.rejects(team(b,oa,'create',{email:'new@example.invalid',role:'admin',tokenHash:'7'.repeat(64)}),/OWNER_REQUIRED/);
    await db.exec('reset role');await db.query('update public.al_memberships set active=false where organization_id=$1 and user_id=$2',[oa,b]);
    await actor(reader);await assert.rejects(db.query('select * from al_private.team_invitations'),/permission denied/);
  });
  await t.test('password sessions with enrolled MFA are still scoped to their organization',async()=>{
    await db.exec('reset role');await db.query("insert into auth.mfa_factors(user_id,status) values($1,'verified')",[a]);
    await actor(a);
    assert.equal((await db.query('select id from public.al_organizations where id=$1',[oa])).rows.length,1);
    assert.equal((await db.query('select id from public.al_organizations where id=$1',[ob])).rows.length,0);
    await assert.rejects(db.query("select public.al_save_draft($1,'Outside organization')",[ob]),/ACCESS_DENIED/);
    await db.exec('reset role');await db.query('delete from auth.mfa_factors where user_id=$1',[a]);
  });
  await t.test('reminders preserve link, fence repeated requests and isolate status projections',async()=>{
    await actor(a);const e=(await one("select public.al_save_draft($1,'Reminder test') data",[oa])).data;
    const r=(await one("select public.al_add_recipient($1,$2,'Reminder','reminder@example.invalid','email_approval',1) data",[oa,e.id])).data;
    await db.exec('reset role');
    await db.query("update public.al_envelopes set status='sent' where id=$1",[e.id]);
    await db.query("insert into al_private.signing_cases(envelope_id,organization_id,snapshot,snapshot_hash,expires_at) values($1,$2,'{}',$3,now()+interval '1 day')",[e.id,oa,'a'.repeat(64)]);
    const link=crypto.randomUUID();await db.query("insert into al_private.signing_links(id,envelope_id,recipient_id,token_hash,expires_at) values($1,$2,$3,$4,now()+interval '1 day')",[link,e.id,r.id,'b'.repeat(64)]);
    await db.query("insert into al_private.signing_outbox(organization_id,envelope_id,kind,effect_key,payload,status,created_at,accepted_at) values($1,$2,'invitation',$3,$4,'accepted',now()-interval '31 minutes',now()-interval '31 minutes')",[oa,e.id,crypto.randomUUID(),{recipientId:r.id,linkId:link}]);
    const remind=async(user=a,org=oa)=>(await one('select public.al_remind_signer($1,null,$2,$3,$4) data',[user,org,e.id,r.id])).data;
    await service();await assert.rejects(remind(b,ob),/ENVELOPE_NOT_FOUND/);
    await db.exec("reset role");
    await db.query("update al_private.signing_outbox set accepted_at=now() where envelope_id=$1", [e.id]);
    await service();await assert.rejects(remind(), /REMINDER_COOLDOWN/);
    await db.exec("reset role");
    await db.query("update al_private.signing_outbox set accepted_at=now()-interval '31 minutes' where envelope_id=$1", [e.id]);
    await service();
    assert.equal((await remind()).count,1);await assert.rejects(remind(),/DELIVERY_PENDING/);
    await db.exec('reset role');await db.query("update al_private.signing_outbox set status='accepted' where envelope_id=$1",[e.id]);await service();await assert.rejects(remind(),/REMINDER_COOLDOWN/);
    for(let i=2;i<=3;i++){
      await db.exec('reset role');await db.query("update al_private.signing_outbox set status='accepted',created_at=now()-interval '31 minutes' where envelope_id=$1",[e.id]);await db.query("update al_private.signing_outbox set accepted_at=now()-interval '31 minutes' where envelope_id=$1",[e.id]);await db.query("update al_private.signing_reminders set last_queued_at=now()-interval '31 minutes' where recipient_id=$1",[r.id]);await service();assert.equal((await remind()).count,i);
    }
    await db.exec('reset role');await db.query("update al_private.signing_outbox set status='reconcile' where envelope_id=$1",[e.id]);await service();await assert.rejects(remind(),/DELIVERY_RECONCILIATION_REQUIRED/);
    await db.exec('reset role');await db.query("update al_private.signing_outbox set status='accepted' where envelope_id=$1",[e.id]);await service();await assert.rejects(remind(),/REMINDER_LIMIT/);
    const own=(await one('select public.al_operational_status($1,null,$2) data',[a,oa])).data;
    assert.ok(own.deliveries.accepted>=4);await assert.rejects(db.query('select public.al_operational_status($1,null,$2)',[b,oa]),/ACCESS_DENIED/);
    await db.exec('reset role');assert.equal((await one('select count(*)::int n from al_private.signing_links where envelope_id=$1',[e.id])).n,1);
    await db.query("update public.al_recipients set status='signed' where id=$1",[r.id]);
    await db.query("update al_private.signing_outbox set status='failed' where envelope_id=$1",[e.id]);
    const failed = await one("select id from al_private.signing_outbox where envelope_id=$1 limit 1", [e.id]);
    await service();await assert.rejects(remind(),/RECIPIENT_NOT_PENDING/);
    await assert.rejects(db.query("select public.al_recover_signing_email($1,$2,$3,$4,'retry')",[a,oa,e.id,failed.id]),/RECIPIENT_NOT_PENDING/);
  });
  await t.test('team HTTP adapter hashes opaque tokens before storage and rejects API-key team access',async()=>{
    const {operationsRoute}=await import('../supabase/functions/avtalslank-api/operations.ts');
    const client:any={rpc:async(name:string,args:Record<string,unknown>)=>{try{await service();const keys=Object.keys(args);return{data:(await one(`select public.${name}(${keys.map((k,i)=>`${k} => $${i+1}`).join(',')}) data`,Object.values(args))).data,error:null};}catch(error){return{data:null,error};}}};
    const identity={actor:a,keyHash:null,organizationId:oa};
    const request=new Request('https://avtalslank.test/v1/team/invitations',{method:'POST'});
    const v:any=await operationsRoute(request,'/v1/team/invitations',client,identity,{email:'http@example.invalid',role:'reader'});
    assert.match(v.data.token,/^[a-f0-9]{64}$/);
    await db.exec('reset role');const stored=await one('select token_hash from al_private.team_invitations where id=$1',[v.data.id]);assert.equal(stored.token_hash,await sha256Hex(v.data.token));assert.notEqual(stored.token_hash,v.data.token);
    await assert.rejects(operationsRoute(request,'/v1/team/invitations',client,{actor:null,keyHash:'a'.repeat(64),organizationId:null},{email:'http@example.invalid',role:'owner'}),/AUTH_REQUIRED/);
    await assert.rejects(operationsRoute(request,'/v1/team/invitations',client,identity,{email:'http@example.invalid',role:'owner'}),/INVALID_INVITATION/);
  });
  await t.test('cursor API listing enforces roles and tenant scope, intersects filters and does not skip tied timestamps',async()=>{
    await actor(a);await assert.rejects(db.query('select public.al_query_envelopes($1,null,$2)',[a,oa]),/permission denied/);
    await db.exec('reset role');
    const ids=['cc000001-0000-4000-8000-000000000001','cc000001-0000-4000-8000-000000000002','cc000001-0000-4000-8000-000000000003'];
    for(const id of ids)await db.query("insert into public.al_envelopes(id,organization_id,title,status,created_by,updated_at) values($1,$2,'Cursor literal %_','draft',$3,'2026-11-16T10:00:00Z')",[id,oa,a]);
    await service();
    const list=async(actor:string,org:string,filters:any)=>(await one('select public.al_query_envelopes($1,null,$2,$3) data',[actor,org,filters])).data;
    await assert.rejects(list(b,oa,{}),/ACCESS_DENIED/);
    const first=await list(a,oa,{limit:2,query:'literal %_',status:'draft',from:'2026-11-16T00:00:00Z',to:'2026-11-16T23:59:59Z'});assert.equal(first.items.length,2);assert.ok(first.nextCursor);
    const second=await list(a,oa,{limit:2,query:'literal %_',cursor:first.nextCursor});assert.equal(second.items.length,1);assert.equal(second.nextCursor,null);assert.deepEqual([...first.items,...second.items].map((r:any)=>r.id),ids.toReversed());
    assert.equal((await list(a,oa,{query:'nonexistent %_'})).items.length,0);
    for(const filters of [{limit:101},{status:'signed'},{from:'2026-11-17T00:00:00Z',to:'2026-11-16T00:00:00Z'}])await assert.rejects(list(a,oa,filters),/INVALID_QUERY/);
    await assert.rejects(list(a,oa,{cursor:{id:ids[0]}}),/INVALID_CURSOR/);
    await assert.rejects(db.query('select public.al_query_envelopes(null,$1,null,$2)',['not-a-real-key',{}]),/INVALID_API_KEY/);
    const readHash=await sha256Hex('query-synthetic-read-key'),writeHash=await sha256Hex('query-synthetic-write-key');
    await actor(a);const readId=(await one("select public.al_issue_api_key($1,'Query read','al_live_0123abcd',$2,array['envelopes:read']) id",[oa,readHash])).id;
    await db.query("select public.al_issue_api_key($1,'Query write','al_live_0123abce',$2,array['envelopes:write'])",[oa,writeHash]);
    await service();const keyed=(await one('select public.al_query_envelopes(null,$1,$2,$3) data',[readHash,ob,{query:'literal %_'}])).data;assert.equal(keyed.items.length,3);assert.ok(keyed.items.every((e:any)=>e.organization_id===oa));await assert.rejects(db.query('select public.al_query_envelopes(null,$1,null)',[writeHash]),/SCOPE_DENIED/);
    await db.exec("reset role");
    await db.query("update public.al_envelopes set status='finalizing' where id=$1", [ids[0]]);
    await service();
    const { queryRoute: queryByKey } = await import('../supabase/functions/avtalslank-api/query.ts');
    const keyedClient: any = { rpc: async (_name: string, args: any) => ({
      data: (await one('select public.al_query_envelopes($1,$2,$3,$4) data',
        [args.p_actor,args.p_key_hash,args.p_org,args.p_filters])).data, error: null,
    }) };
    const filtered = await queryByKey(new Request('https://avtalslank.test/v1/envelopes?query=literal&status=finalizing'),
      '/v1/envelopes', keyedClient, { actor: null, keyHash: readHash, organizationId: null });
    assert.deepEqual(filtered?.data.map((row: any) => row.id), [ids[0]]);
    await actor(a);await db.query('select public.al_revoke_api_key($1,$2)',[oa,readId]);await service();await assert.rejects(db.query('select public.al_query_envelopes(null,$1,null)',[readHash]),/INVALID_API_KEY/);
    const {queryRoute}=await import('../supabase/functions/avtalslank-api/query.ts');
    const client:any={rpc:async(_name:string,args:any)=>({data:(await one('select public.al_query_envelopes($1,$2,$3,$4) data',[args.p_actor,args.p_key_hash,args.p_org,args.p_filters])).data,error:null})};
    const response=await queryRoute(new Request('https://avtalslank.test/v1/envelopes?query=literal&limit=2'),'/v1/envelopes',client,{actor:a,keyHash:null,organizationId:oa});assert.ok(response);assert.equal(response.data.length,2);assert.ok(response.page!.nextCursor);
  });
  await t.test('key lifecycle preserves permissions and expiry, rejects expired keys, and rolls back failed rotation',async()=>{
    await service();const manage=async(action:string,payload:any={},who=a,org=oa)=>(await one('select public.al_manage_keys($1,$2,$3,$4) data',[who,org,action,payload])).data;
    const h=await sha256Hex('security-test-key'),h2=await sha256Hex('security-test-rotated');const expiry=new Date(Date.now()+86400000).toISOString();
    const k=await manage('create',{name:'Security integration',prefix:'al_live_99887766',tokenHash:h,scopes:['envelopes:read'],expiresAt:expiry});
    await assert.rejects(manage('list',{},b,oa),/ACCESS_DENIED/);await assert.rejects(manage('list',{},'33333333-3333-4333-8333-333333333333',oa),/ACCESS_DENIED|ADMIN_REQUIRED/);
    const listed=await manage('list');assert.ok(listed.some((x:any)=>x.id===k.id));assert.ok(listed.every((x:any)=>!('token_hash' in x)));
    await one('select public.al_query_envelopes(null,$1,null) data',[h]);await db.exec('reset role');assert.ok((await one('select last_used_at from public.al_api_keys where id=$1',[k.id])).last_used_at);await service();
    await assert.rejects(manage('rotate',{id:k.id,prefix:'al_live_99887767',tokenHash:h}),/duplicate key/);
    await one('select public.al_query_envelopes(null,$1,null) data',[h]);
    const rotated=await manage('rotate',{id:k.id,prefix:'al_live_99887768',tokenHash:h2,scopes:['envelopes:write'],expiresAt:null});
    await assert.rejects(one('select public.al_query_envelopes(null,$1,null) data',[h]),/INVALID_API_KEY/);await one('select public.al_query_envelopes(null,$1,null) data',[h2]);
    await assert.rejects(manage('rotate',{id:k.id,prefix:'al_live_99887769',tokenHash:await sha256Hex('third')}),/KEY_NOT_ACTIVE/);
    await db.exec('reset role');const row=await one('select scopes,expires_at from public.al_api_keys where id=$1',[rotated.id]);assert.deepEqual(row.scopes,['envelopes:read']);assert.equal(new Date(row.expires_at).toISOString(),expiry);
    await db.query("update public.al_api_keys set expires_at=now()-interval '1 second' where id=$1",[rotated.id]);await service();
    for(const sql of ['select public.al_query_envelopes(null,$1,null)','select public.al_api_dispatch($1,\'envelopes.list\',\'{}\',null)','select al_private.api_execute($1,\'envelopes.list\',\'{}\')'])await assert.rejects(db.query(sql,[h2]),/INVALID_API_KEY/);
    await assert.rejects(manage('create',{name:'Expired',prefix:'al_live_99887770',tokenHash:await sha256Hex('expired'),scopes:['envelopes:read'],expiresAt:'2020-01-01T00:00:00Z'}),/INVALID_KEY_EXPIRY/);
    const cacheHash=await sha256Hex('cached-security-key');const cacheKey=await manage('create',{name:'Cached mutation',prefix:'al_live_99887772',tokenHash:cacheHash,scopes:['envelopes:write']});
    await assert.rejects(one('select public.al_query_envelopes(null,$1,null) data',[cacheHash]),/SCOPE_DENIED/);await db.exec('reset role');assert.equal((await one('select last_used_at from public.al_api_keys where id=$1',[cacheKey.id])).last_used_at,null);await service();
    const cached=await one("select public.al_api_dispatch($1,'save_draft',$2,'security-cache-001') data",[cacheHash,{title:'Security cached mutation'}]);assert.deepEqual((await one("select public.al_api_dispatch($1,'save_draft',$2,'security-cache-001') data",[cacheHash,{title:'Security cached mutation'}])).data,cached.data);
    await db.exec('reset role');await db.query("update public.al_api_keys set expires_at=now()-interval '1 second' where id=$1",[cacheKey.id]);await service();await assert.rejects(one("select public.al_api_dispatch($1,'save_draft',$2,'security-cache-001') data",[cacheHash,{title:'Security cached mutation'}]),/INVALID_API_KEY/);
    const foreign=await manage('create',{name:'Other tenant',prefix:'al_live_99887771',tokenHash:await sha256Hex('foreign-security'),scopes:['envelopes:read']},b,ob);
    await service();
    const previousHash = await sha256Hex("synthetic-original-rotation");
    const replacementHash = await sha256Hex("synthetic-replacement-rotation");
    const previous = await manage("create", { name:"Planned rotation",prefix:"al_live_99887773",
      tokenHash:previousHash,scopes:["envelopes:read"],expiresAt:expiry });
    const planned = (await one("select public.al_plan_api_key_rotation($1,$2,'stage',$3) data",[a,oa,
      {id:previous.id,prefix:"al_live_99887774",tokenHash:replacementHash},
    ])).data;
    const listedPlan = (await manage("list")).find((row:any) => row.id===planned.id);
    assert.equal(listedPlan.rotates_key_id,previous.id);
    // Both keys remain authorized even if the integration never received the stage response.
    for (const hash of [previousHash,replacementHash]) await one('select public.al_query_envelopes(null,$1,null) data',[hash]);
    await assert.rejects(db.query("select public.al_plan_api_key_rotation($1,$2,'stage',$3)",[a,oa,
      {id:previous.id,prefix:"al_live_99887775",tokenHash:"d".repeat(64)},
    ]),/KEY_ROTATION_PENDING/);
    const confirmPlan = () => one("select public.al_plan_api_key_rotation($1,$2,'confirm',$3) data",[a,oa,{id:planned.id}]);
    assert.deepEqual((await confirmPlan()).data,{id:planned.id,confirmed:true});
    assert.deepEqual((await confirmPlan()).data,{id:planned.id,confirmed:true});
    await assert.rejects(one('select public.al_query_envelopes(null,$1,null) data',[previousHash]),/INVALID_API_KEY/);
    await one('select public.al_query_envelopes(null,$1,null) data',[replacementHash]);
    assert.ok((await manage('revoke_all')).count>0);await db.exec('reset role');assert.equal((await one('select revoked_at from public.al_api_keys where id=$1',[foreign.id])).revoked_at,null);
  });
  await t.test('legal evidence matches the published snapshot, requires explicit verified acceptance and is immutable',async()=>{
    await service();const legal=async(who:string,action='read',payload={})=>(await one('select public.al_legal_account($1,$2,$3) data',[who,action,payload])).data;
    const before=await legal(a);assert.equal(before.accepted,false);assert.deepEqual(before.history,[]);
    const html=await readFile(new URL('../public'+before.document.url,import.meta.url),'utf8');assert.equal(await sha256Hex(html),before.document.sha256);
    await assert.rejects(legal(a,'accept',{...before.document,accepted:false}),/TERMS_REQUIRED/);
    await assert.rejects(legal(a,'accept',{...before.document,accepted:true,sha256:'0'.repeat(64)}),/LEGAL_VERSION_CHANGED/);
    const accepted=await legal(a,'accept',{...before.document,accepted:true});assert.equal(accepted.accepted,true);assert.ok(accepted.acceptedAt);assert.equal(accepted.history.length,1);
    assert.equal((await legal(a,'accept',{...before.document,accepted:true})).acceptedAt,accepted.acceptedAt);assert.equal((await legal(b)).history.length,0);
    await db.exec('reset role');await assert.rejects(db.query('update al_private.legal_acceptances set accepted_at=now() where user_id=$1',[a]),/IMMUTABLE_LEGAL_EVIDENCE/);await assert.rejects(db.query('delete from al_private.legal_documents'),/IMMUTABLE_LEGAL_EVIDENCE/);
    await db.query('update auth.users set email_confirmed_at=null where id=$1',[b]);await service();await assert.rejects(legal(b,'accept',{...before.document,accepted:true}),/EMAIL_VERIFICATION_REQUIRED/);
    await actor(a);await assert.rejects(db.query('select * from al_private.legal_acceptances'),/permission denied/);await assert.rejects(db.query("select public.al_legal_account($1,'read')",[b]),/permission denied/);
  });
  await t.test('plan interest uses optimistic revisions and never activates billing',async()=>{
    await service();const pref=async(who:string,save=false,plan:string|null=null,revision:number|null=null)=>(await one('select public.al_plan_preference($1,$2,$3,$4,$5) data',[who,oa,save,plan,revision])).data;
    const old=await pref(a);assert.equal(old.revision,0);assert.equal(old.canManage,true);assert.equal((await pref('33333333-3333-4333-8333-333333333333')).canManage,false);
    await assert.rejects(pref(b),/ACCESS_DENIED/);await assert.rejects(pref('33333333-3333-4333-8333-333333333333',true,'team',0),/ACCESS_DENIED|ADMIN_REQUIRED/);
    assert.equal((await pref(a,true,'team',0)).revision,1);await assert.rejects(pref(a,true,'api',0),/VERSION_CONFLICT/);await assert.rejects(pref(a,true,'invented',1),/INVALID_PLAN/);
    assert.equal((await pref(a,true,null,1)).plan,null);await db.exec('reset role');assert.equal((await one('select enabled from public.al_billing_accounts where organization_id=$1',[oa])).enabled,false);
  });
  await t.test('webhook rotation requires a disabled tenant-owned endpoint and blocks uncertain delivery',async()=>{
    await service();const w=(await one("select public.al_configure_webhook($1,$2,'https://example.com/security-webhook',$3) data",[a,oa,'a'.repeat(64)])).data;
    await assert.rejects(db.query(
      "select public.al_configure_webhook($1,$2,'https://different.example.invalid/hooks',$3,$4,false)",
      [a,oa,'b'.repeat(64),w.id],
    ),/WEBHOOK_URL_IMMUTABLE/);
    const rotate=async(who=a,org=oa)=>(await one('select public.al_rotate_webhook($1,$2,$3,$4) data',[who,org,w.id,'b'.repeat(64)])).data;
    await assert.rejects(rotate(),/WEBHOOK_MUST_BE_DISABLED/);await assert.rejects(rotate(b,ob),/WEBHOOK_NOT_FOUND/);
    await db.exec('reset role');await db.query('update public.al_webhook_endpoints set active=false where id=$1',[w.id]);await db.query("insert into al_private.signing_outbox(organization_id,envelope_id,kind,effect_key,payload,status) values($1,$2,'webhook',$3,$4,'reconcile')",[oa,(await one('select envelope_id from al_private.signing_cases where organization_id=$1 limit 1',[oa])).envelope_id,crypto.randomUUID(),{endpointId:w.id}]);await service();await assert.rejects(rotate(),/WEBHOOK_DELIVERIES_PENDING/);
    await db.exec('reset role');await db.query("update al_private.signing_outbox set status='accepted' where payload->>'endpointId'=$1",[w.id]);await service();assert.equal((await rotate()).rotated,true);await db.exec('reset role');assert.equal((await one('select secret from al_private.webhook_secrets where endpoint_id=$1',[w.id])).secret,'b'.repeat(64));
  });
  await t.test('security HTTP boundary uses verified identity and stores a hash instead of the raw API credential',async()=>{
    const {securityRoute}=await import('../supabase/functions/avtalslank-api/security.ts');const client:any={rpc:async(name:string,args:Record<string,unknown>)=>{try{await service();const ks=Object.keys(args);return{data:(await one(`select public.${name}(${ks.map((k,i)=>`${k} => $${i+1}`).join(',')}) data`,Object.values(args))).data,error:null};}catch(error){return{data:null,error};}}};
    const req=new Request('https://avtalslank.test/v1/security/keys',{method:'POST'}),identity={actor:a,keyHash:null,organizationId:oa};
    const v:any=await securityRoute(req,'/v1/security/keys',client,identity,{action:'create',name:'HTTP integration',scopes:['envelopes:read'],expiryDays:30});assert.match(v.data.key,/^al_live_[a-f0-9]{64}$/);
    await db.exec('reset role');const stored=await one('select token_hash,expires_at from public.al_api_keys where id=$1',[v.data.id]);assert.equal(stored.token_hash,await sha256Hex(v.data.key));assert.ok(stored.expires_at);
    await assert.rejects(securityRoute(req,'/v1/security/keys',client,{...identity,keyHash:'x'},{action:'revoke_all'}),/AUTH_REQUIRED/);
    await assert.rejects(securityRoute(req,'/v1/security/keys',client,identity,{action:'create',name:'Bad',scopes:['owner'],expiryDays:30}),/INVALID_KEY/);
  });
  await t.test('copied template fields persist independently with version fencing, tenant checks and bounded draft expiry',async()=>{
    const {applyTemplate}=await import('../packages/editor/src/index.ts');
    await actor(a);const e=(await one("select public.al_save_draft($1,'Template editor contract') data",[oa])).data;
    const recipient=(await one("select public.al_add_recipient($1,$2,'Mapped signer','mapped@example.invalid','email_approval',1) data",[oa,e.id])).data;
    const source=[{id:crypto.randomUUID(),label:'Kundnamn',type:'text',recipientRole:'Kund',required:false,page:1,x:0.1,y:0.2,width:0.4,height:0.05}];
    const template=(await one("select public.al_save_template($1,'Editor template',$2) data",[oa,source])).data;
    const doc={id:crypto.randomUUID(),status:'ready',page_count:2};await db.exec('reset role');await db.query("insert into public.al_documents(id,organization_id,envelope_id,name,storage_path,sha256,byte_size,status,page_count) values($1,$2,$3,'editor.pdf',$4,$5,5,'ready',2)",[doc.id,oa,e.id,oa+'/'+e.id+'/'+doc.id+'/original.pdf','a'.repeat(64)]);
    const copied=applyTemplate(template,doc,{Kund:recipient.id},[recipient],[]);await service();let current=(await flow(e.id,'read')).envelope;
    const saved=await flow(e.id,'fields',{generation:current.generation,fields:copied});assert.equal(saved.fields[0].required,false);assert.equal(saved.fields[0].page,1);assert.notEqual(saved.fields[0].id,source[0].id);
    assert.equal((await flow(e.id,'fields',{generation:current.generation,fields:copied})).generation,saved.generation);
    await assert.rejects(flow(e.id,'fields',{generation:saved.generation,fields:[{...copied[0],recipientId:b}]}),/INVALID_FIELD_ASSIGNMENT/);
    await assert.rejects(db.query("select public.al_flow_command($1,null,$2,$3,'fields',$4)",[b,ob,e.id,{generation:saved.generation,fields:copied}]),/ENVELOPE_NOT_FOUND/);
    await actor(a);await one('select public.al_save_template($1,$2,$3,$4,$5) data',[oa,'Changed editor template',[{...source[0],label:'Changed role text'}],template.id,template.version]);
    assert.equal((await one('select fields from public.al_envelopes where id=$1',[e.id])).fields[0].label,'Kundnamn');
    const updated=(await one("select public.al_save_draft($1,'Template editor contract','',false,30,$2,$3) data",[oa,e.id,saved.generation])).data;assert.equal(updated.expires_days,30);
    for(const days of [0,91])await assert.rejects(db.query("select public.al_save_draft($1,'Invalid expiry','',false,$2,$3,$4)",[oa,days,e.id,updated.generation]),/al_envelopes_expires_days_check/);
    await db.query('select public.al_cancel_envelope($1,$2)',[oa,e.id]);await service();await assert.rejects(flow(e.id,'fields',{generation:updated.generation,fields:copied}),/DOCUMENT_LOCKED/);
  });
  await t.test('contact import validates the entire batch, normalizes identity, skips existing and replays safely',async()=>{
    await service();const request=crypto.randomUUID();const run=async(rows:any,id=request,who=a,org=oa)=>(await one('select public.al_contact_import($1,null,$2,$3,$4) data',[who,org,id,rows])).data;
    await assert.rejects(run([{name:'Should roll back',email:'rollback-import@example.invalid',company:''},{name:'X',email:'bad'}]),/INVALID_CONTACT_IMPORT/);
    await db.exec('reset role');assert.equal((await one("select count(*)::int n from public.al_contacts where email='rollback-import@example.invalid'")).n,0);await service();
    await assert.rejects(run([{name:'First',email:'Dupe@example.invalid'},{name:'Second',email:'dupe@example.invalid'}]),/DUPLICATE_IMPORT_EMAIL/);
    const first=await run([{name:' Import Contact ',email:' IMPORT@EXAMPLE.INVALID ',company:' Co '}]);assert.equal(first.created,1);assert.equal(first.total,1);
    assert.deepEqual(await run([{name:'Import Contact',email:'import@example.invalid',company:'Co'}]),first);
    await assert.rejects(run([{name:'Different',email:'other-import@example.invalid'}]),/IDEMPOTENCY_CONFLICT/);
    await db.exec('reset role');const row=await one("select * from public.al_contacts where organization_id=$1 and email='import@example.invalid'",[oa]);await db.query('update public.al_contacts set archived=true where id=$1',[row.id]);await service();
    const skipped=await run([{name:'Do not overwrite',email:'import@example.invalid',company:'Changed'}],crypto.randomUUID());assert.equal(skipped.skipped,1);assert.equal(skipped.archivedSkipped,1);
    await db.exec('reset role');const preserved=await one('select * from public.al_contacts where id=$1',[row.id]);assert.equal(preserved.name,'Import Contact');assert.equal(preserved.version,row.version);assert.equal(preserved.archived,true);await service();
    await assert.rejects(run([{name:'Foreign',email:'foreign-import@example.invalid'}],crypto.randomUUID(),b,oa),/ACCESS_DENIED/);
    await assert.rejects(run([{name:'Reader',email:'reader-import@example.invalid'}],crypto.randomUUID(),'33333333-3333-4333-8333-333333333333',oa),/ACCESS_DENIED/);
    const history=(await one('select public.al_contact_import($1,null,$2) data',[a,oa])).data;assert.ok(history.some((h:any)=>h.requestId===request));assert.ok(!JSON.stringify(history).includes('import@example.invalid'));
    await actor(a);await assert.rejects(db.query('select * from al_private.contact_imports'),/permission denied/);await assert.rejects(db.query('select public.al_contact_import($1,null,$2)',[a,oa]),/permission denied/);
  });
  await t.test('contact import HTTP adapter and API-key scope reject unauthorized replay and metadata injection',async()=>{
    await service();const {contactsRoute}=await import('../supabase/functions/avtalslank-api/contacts.ts');const client:any={rpc:async(name:string,args:any)=>{try{await service();const ks=Object.keys(args);return{data:(await one(`select public.${name}(${ks.map((k,i)=>`${k} => $${i+1}`).join(',')}) data`,Object.values(args))).data,error:null};}catch(error){return{data:null,error};}}};
    const req=new Request('https://avtalslank.test/v1/contacts/imports',{method:'POST'});const body={requestId:crypto.randomUUID(),rows:[{name:'API import',email:'api-import@example.invalid'}]};
    const hash=await sha256Hex('contact-import-api-key');await actor(a);const key=(await one("select public.al_issue_api_key($1,'Contact import','al_live_87654321',$2,array['envelopes:write']) id",[oa,hash])).id;
    const identity={actor:null,keyHash:hash,organizationId:ob};const v:any=await contactsRoute(req,'/v1/contacts/imports',client,identity,body);assert.equal(v.data.created,1);
    await assert.rejects(contactsRoute(new Request('https://avtalslank.test/v1/contacts/imports'),'/v1/contacts/imports',client,identity,{}),/SCOPE_DENIED/);
    await assert.rejects(contactsRoute(req,'/v1/contacts/imports',client,{actor:a,keyHash:null,organizationId:oa},{...body,requestId:crypto.randomUUID(),rows:[{name:'Injected',email:'inject@example.invalid',organizationId:ob}]}),/INVALID_CONTACT_IMPORT/);
    await actor(a);await db.query('select public.al_revoke_api_key($1,$2)',[oa,key]);await assert.rejects(contactsRoute(req,'/v1/contacts/imports',client,identity,body),/INVALID_API_KEY/);
  });
  await t.test('registration intent stays private until verified email and company provisioning is idempotent',async()=>{
    await db.exec('reset role');const user=crypto.randomUUID();const payload={kind:'company',fullName:'Test Contact',companyName:'Registration Test AB',registrationNumber:'559999-9991',companyEmail:'office@example.invalid',phone:'010000000',role:'owner',organizationId:ob};
    await db.query("insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values($1,'registration-company@example.invalid',null,$2)",[user,{registration:payload,plan_interest:'api'}]);
    const stored=await one('select raw_user_meta_data from auth.users where id=$1',[user]);assert.ok(!stored.raw_user_meta_data.registration);assert.equal(stored.raw_user_meta_data.plan_interest,'api');
    assert.equal((await one('select count(*)::int n from public.al_memberships where user_id=$1',[user])).n,0);
    await service();const reg=async(action='read',data={})=>(await one('select public.al_registration($1,$2,$3) data',[user,action,data])).data;
    assert.equal((await reg()).hasDraft,true);await assert.rejects(reg('complete'),/EMAIL_VERIFICATION_REQUIRED/);
    await db.exec('reset role');await db.query('update auth.users set email_confirmed_at=now() where id=$1',[user]);await service();
    const first=await reg('complete');assert.equal(first.kind,'company');assert.equal(first.email,'registration-company@example.invalid');assert.notEqual(first.organizationId,ob);assert.deepEqual(await reg('complete',{kind:'personal'}),first);
    await db.exec('reset role');const org=await one('select * from public.al_organizations where id=$1',[first.organizationId]);assert.equal(org.name,'Registration Test AB');assert.equal(org.registration_number,'5599999991');assert.equal(org.kind,'company');
    assert.equal((await one('select count(*)::int n from public.al_memberships where user_id=$1',[user])).n,1);assert.equal((await one('select enabled from public.al_billing_accounts where organization_id=$1',[first.organizationId])).enabled,false);assert.equal((await one('select count(*)::int n from al_private.registration_drafts where user_id=$1',[user])).n,0);
    const other=crypto.randomUUID();await db.query("insert into auth.users(id,email) values($1,'registration-other@example.invalid')",[other]);await service();
    await assert.rejects(db.query("select public.al_registration($1,'complete',$2)",[other,{...payload,existingOrganizationId:first.organizationId}]),/ACCESS_DENIED/);
    await assert.rejects(db.query("select public.al_registration($1,'complete',$2)",[other,payload]),/COMPANY_ALREADY_REGISTERED/);
    await actor(other);assert.equal((await db.query('select id from public.al_organizations where id=$1',[first.organizationId])).rows.length,0);
    await db.exec('reset role');await db.query("insert into public.al_memberships(organization_id,user_id,role,active) values($1,$2,'reader',true)",[first.organizationId,other]);await service();const joined=(await one("select public.al_registration($1,'complete',$2) data",[other,payload])).data;assert.equal(joined.organizationId,first.organizationId);await db.exec('reset role');assert.equal((await one('select role from public.al_memberships where user_id=$1 and organization_id=$2',[other,first.organizationId])).role,'reader');await actor(other);await assert.rejects(db.query('select * from al_private.account_profiles'),/permission denied/);await assert.rejects(db.query("select public.al_registration($1,'read')",[user]),/permission denied/);
  });
  await t.test('private signup creates only its own workspace and keeps personal number out of memberships and JWT metadata',async()=>{
    await db.exec('reset role');const user=crypto.randomUUID();const payload={kind:'personal',fullName:'Private Test',personalNumber:'199001010017',phone:'010000001',companyName:'Ignored',registrationNumber:'5568554884'};
    await db.query("insert into auth.users(id,email,raw_user_meta_data) values($1,'registration-private@example.invalid',$2)",[user,{registration:payload}]);
    assert.ok(!JSON.stringify((await one('select raw_user_meta_data from auth.users where id=$1',[user])).raw_user_meta_data).includes('199001010017'));
    await service();const result=(await one("select public.al_registration($1,'complete') data",[user])).data;assert.equal(result.kind,'personal');assert.ok(!JSON.stringify(result).includes('199001010017'));
    await assert.rejects(db.query("select public.al_team_command($1,$2,'create',$3)",[user,result.organizationId,{email:'not-invited@example.invalid',role:'reader',tokenHash:'f'.repeat(64)}]),/COMPANY_ACCOUNT_REQUIRED/);
    await db.exec('reset role');const org=await one('select * from public.al_organizations where id=$1',[result.organizationId]);assert.equal(org.kind,'personal');assert.equal(org.registration_number,null);assert.ok(!JSON.stringify(org).includes('199001010017'));assert.equal((await one('select personal_number from al_private.account_profiles where user_id=$1',[user])).personal_number,'199001010017');
    await assert.rejects(db.query("insert into auth.users(id,email,raw_user_meta_data) values($1,'invalid-registration@example.invalid',$2)",[crypto.randomUUID(),{registration:{...payload,personalNumber:'199001010018'}}]),/INVALID_REGISTRATION/);
  });

  await t.test('platform requires an explicit admin grant; payments gate every key and cached replay',async()=>{
    await actor(a);await assert.rejects(db.query("select public.al_platform('list')"),/PLATFORM_ADMIN_REQUIRED/);
    await db.exec('reset role');await db.query('insert into al_private.platform_admins(user_id) values($1)',[a]);
    await actor(a);
    assert.ok(Array.isArray((await one("select public.al_platform('list') data")).data));
    await assert.rejects(db.query("select public.al_platform('member',$1,$2)",[oa,{userId:a,role:'reader',active:true,reason:'Test last owner protection'}]),/LAST_OWNER/);
    await assert.rejects(db.query("select public.al_platform('record_payment',$1,$2)",[oa,{model:'per_document',reference:'not-paid',paidUntil:new Date(Date.now()+86400000).toISOString(),reason:'Test unsupported billing model'}]),/INVALID_PAYMENT/);
    await one("select public.al_platform('suspend_api',$1,$2)",[oa,{suspended:true,reason:'Test payment enforcement'}]);
    await db.exec('reset role');const hash='f'.repeat(64);await db.query("insert into public.al_api_keys(organization_id,name,prefix,token_hash,scopes,created_by) values($1,'payment-test','al_test',$2,array['envelopes:read'],$3)",[oa,hash,a]);
    await actor(a,'service_role');await assert.rejects(db.query('select public.al_api_payment_guard($1)',[hash]),/PAYMENT_REQUIRED/);
    await assert.rejects(db.query("select public.al_api_dispatch($1,'list_envelopes','{}',null)",[hash]),/PAYMENT_REQUIRED/);
    await db.exec('reset role');await db.query('update al_private.api_entitlements set suspended=false where organization_id=$1',[oa]);
    await actor(a,'service_role');await db.query('select public.al_api_payment_guard($1)',[hash]);
    await db.exec('reset role');await db.query("update al_private.api_entitlements set paid_until=now()-interval '1 second' where organization_id=$1",[oa]);await actor(a,'service_role');await assert.rejects(db.query('select public.al_api_payment_guard($1)',[hash]),/PAYMENT_REQUIRED/);
  });


  await t.test('commercial prices preserve versions and company snapshots; paid API cannot be granted by price edits',async()=>{
    await actor(b);await assert.rejects(db.query("select public.al_platform_commercial('catalog')"),/PLATFORM_ADMIN_REQUIRED/);
    await actor(a);assert.ok((await one("select public.al_platform_commercial('catalog') data")).data);
    const admin=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:a,role:'authenticated',aal:'aal2'})]);await db.exec('set role authenticated');};
    await admin();const call=async(action:string,payload:any={},org:string|null=null)=>(await one('select public.al_platform_commercial($1,$2,$3) data',[action,org,payload])).data;
    const terms={name:'API Test',description:'Synthetic only',model:'subscription',interval:'month',baseOre:19900,documentOre:0,includedDocuments:100,userLimit:5,bindingMonths:2,noticeMonths:1,apiIncluded:true};
    await assert.rejects(call('save_price',{code:'api',revision:0,reason:'Testing invalid money',terms:{...terms,baseOre:-1}}),/INVALID_PRICE/);
    await call('save_price',{code:'api',revision:0,reason:'Initial synthetic catalog',terms});
    let catalog=await call('catalog');assert.equal(catalog[0].revision,1);const priceId=catalog[0].id;
    assert.deepEqual((await one('select public.al_public_prices() data')).data,[]);
    await call('publish_price',{code:'api',revision:1,reason:'Publishing test catalog'});
    await call('assign_offer',{priceId,revision:0,reference:'private-offer-a',baseOre:15000,reason:'Customer specific test offer'},oa);
    await assert.rejects(call('assign_offer',{priceId,revision:0,reference:'duplicate',reason:'Reject stale assignment'},oa),/VERSION_CONFLICT/);
    await call('save_price',{code:'api',revision:2,reason:'Update list price only',terms:{...terms,baseOre:29900}});
    assert.equal((await one('select public.al_public_prices() data')).data[0].terms.baseOre,19900);
    let company=await call('company',{},oa);assert.equal(company.offer.snapshot.baseOre,15000);
    await call('publish_price',{code:'api',revision:3,reason:'Publish revised list price'});
    assert.equal((await one('select public.al_public_prices() data')).data[0].terms.baseOre,29900);
    await db.exec('reset role');await assert.rejects(db.query('update al_private.catalog_versions set terms=$1 where id=$2',[terms,priceId]),/IMMUTABLE_AUDIT/);
    await actor(b);await assert.rejects(db.query('select public.al_my_commercial($1)',[oa]),/ACCESS_DENIED/);await assert.rejects(db.query('select * from al_private.commercial_offers'),/permission denied/);
    await actor(a,'service_role');await assert.rejects(db.query('select public.al_api_payment_guard($1)',['f'.repeat(64)]),/PAYMENT_REQUIRED/);
    await admin();await call('save_price',{code:'noapi',revision:0,reason:'Non API price test',terms:{...terms,apiIncluded:false}});catalog=await call('catalog');const noapi=catalog.find((c:any)=>c.code==='noapi');
    await db.exec('reset role');await db.query("update al_private.api_entitlements set paid_until=now()+interval '1 day' where organization_id=$1",[oa]);
    await admin();
    const beforeApiCount=(await call('overview')).paidApi;
    await call('assign_offer',{priceId:noapi.id,revision:1,reference:'no-api-offer',reason:'Remove API from price scope'},oa);
    assert.equal((await call('overview')).paidApi,beforeApiCount-1);
    assert.deepEqual(((await one("select public.al_my_payment_status($1) data",[oa])).data).apiAccess,false);

    await db.exec('reset role');await db.query("update al_private.api_entitlements set paid_until=now()+interval '1 day' where organization_id=$1",[oa]);await actor(a,'service_role');await assert.rejects(db.query('select public.al_api_payment_guard($1)',['f'.repeat(64)]),/PAYMENT_REQUIRED/);
    await admin();await call('note',{body:'Synthetic support note',reason:'Record support context'},oa);company=await call('company',{},oa);assert.equal(company.history.length,2);assert.equal(company.notes[0].body,'Synthetic support note');
    const billing=(await one('select public.al_platform_billing_status() data')).data;assert.equal(Number(billing.sync.find((j:any)=>j.status==='blocked').count),4);
    await call('archive_price',{code:'api',revision:4,reason:'Archive the published synthetic price'});
    assert.deepEqual((await one('select public.al_public_prices() data')).data,[]);
    await db.exec('reset role');
    const sync=await one("select terms,status from al_private.billing_sync_tasks where target_type='price_visibility' and catalog_revision=5");
    assert.equal(sync.terms.active,false);
    assert.equal(sync.status,'blocked');
    await admin();
    await call('archive_price',{code:'api',revision:5,reason:'Restore synthetic price after test'});

    await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({role:'anon'})]);await db.exec('set role anon');const pub=await one('select public.al_public_prices() data');assert.ok(!JSON.stringify(pub).includes('private-offer-a'));await assert.rejects(db.query("select public.al_platform_commercial('catalog')"),/permission denied/);
  });

  await t.test('signed search isolates tenants and final document charges are unique frozen records',async()=>{
    await db.exec('reset role');const row=await one("select e.id,c.price_quote from public.al_envelopes e join al_private.signing_cases c on c.envelope_id=e.id where e.organization_id=$1 and e.status='completed' and c.price_quote is not null limit 1",[oa]);assert.ok(row);
    await db.exec('reset role');const count=await one('select count(*)::int n from al_private.document_charges where envelope_id=$1',[row.id]);assert.equal(count.n,row.price_quote.documents);
    const r=await one('select name,email from public.al_recipients where envelope_id=$1 limit 1',[row.id]);
    await actor(a,'service_role');const search=(await one('select public.al_search_signed($1,null,$2,$3,null,100) data',[a,oa,r.email])).data;assert.ok(search.items.some((x:any)=>x.id===row.id));assert.ok(!JSON.stringify(search).includes('personalNumber'));
    await assert.rejects(db.query('select public.al_search_signed($1,null,$2,$3,null,100)',[b,oa,r.email]),/ACCESS_DENIED/);
    await db.exec('reset role');await db.query('update al_private.signing_cases set finalized_at=finalized_at where envelope_id=$1',[row.id]);assert.equal((await one('select count(*)::int n from al_private.document_charges where envelope_id=$1',[row.id])).n,count.n);
    await assert.rejects(db.query("update al_private.signing_cases set price_quote='{}' where envelope_id=$1",[row.id]),/IMMUTABLE_PRICE_QUOTE/);
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:a,role:'authenticated',aal:'aal2'})]);await db.exec('set role authenticated');const tariff=(await one('select public.al_admin_document_tariff($1) data',[oa])).data;assert.equal(tariff.tariff.document_ore,1000);
    await one('select public.al_admin_document_tariff($1,$2) data',[oa,{version:tariff.tariff.version,documentOre:10000,includedSigners:1,extraSignerOre:2500,reason:'Verify future tariff isolation'}]);
    await db.exec('reset role');const fixture=crypto.randomUUID(),recipient=crypto.randomUUID();
    await db.query("insert into public.al_envelopes(id,organization_id,title,status,created_by) values($1,$2,'Signed party search fixture','completed',$3)",[fixture,oa,a]);
    await db.query("insert into public.al_recipients(id,organization_id,envelope_id,name,email,method,position,status,company_name,registration_number) values($1,$2,$3,'Search Signer','signed-party@example.invalid','email_approval',1,'signed','Kundbolag Sök AB','5568554884')",[recipient,oa,fixture]);
    await db.query("insert into al_private.signing_cases(envelope_id,organization_id,snapshot,snapshot_hash,expires_at,finalized_at) values($1,$2,'{}',$3,now()+interval '1 day',now())",[fixture,oa,'a'.repeat(64)]);
    await actor(a,'service_role');for(const term of ['Kundbolag Sök','556855-4884','signed-party@example.invalid','Search Signer']){const found=(await one('select public.al_search_signed($1,null,$2,$3,null,100) data',[a,oa,term])).data;assert.ok(found.items.some((x:any)=>x.id===fixture));}
    const firstPage=(await one("select public.al_search_signed($1,null,$2,'',null,1) data",[a,oa])).data;assert.equal(firstPage.items.length,1);assert.ok(firstPage.nextCursor);const nextPage=(await one("select public.al_search_signed($1,null,$2,'',$3,1) data",[a,oa,firstPage.nextCursor])).data;assert.notEqual(nextPage.items[0].id,firstPage.items[0].id);
    await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:a,role:'authenticated',aal:'aal2'})]);await db.exec('set role authenticated');assert.ok((await one("select public.al_admin_search_signed('Kundbolag Sök') data")).data.items.some((x:any)=>x.id===fixture));
    await db.exec('reset role');const saved=await one('select price_quote from al_private.signing_cases where envelope_id=$1',[row.id]);assert.deepEqual(saved.price_quote,row.price_quote);
  });

  await t.test('global document price is public and versioned while company overrides win',async()=>{
    await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:a,role:'authenticated',aal:'aal2'})]);await db.exec('set role authenticated');
    await one('select public.al_admin_document_tariff(null,$1) data',[{version:0,documentOre:2000,includedSigners:1,extraSignerOre:500,reason:'Publish general document price'}]);
    const pub=(await one('select public.al_public_document_price() data')).data;assert.equal(pub.documentOre,2000);assert.equal(pub.organization_id,undefined);
    await assert.rejects(db.query('select public.al_admin_document_tariff(null,$1)',[{version:0,documentOre:3000,includedSigners:1,extraSignerOre:500,reason:'Stale general price update'}]),/VERSION_CONFLICT/);
    await db.exec('reset role');const globalOrg=crypto.randomUUID();await db.query("insert into public.al_organizations(id,name) values($1,'Default price fixture')",[globalOrg]);await db.query("insert into public.al_memberships(organization_id,user_id,role) values($1,$2,'owner')",[globalOrg,a]);
    await db.query('update al_private.platform_admins set active=false where user_id=$1',[a]);
    for(const [org,expected] of [[globalOrg,2500],[oa,12500]] as const){const env=crypto.randomUUID(),doc=crypto.randomUUID();await db.query("insert into public.al_envelopes(id,organization_id,title,created_by) values($1,$2,'Price inheritance test',$3)",[env,org,a]);await db.query("insert into public.al_documents(id,organization_id,envelope_id,name,storage_path,sha256,byte_size) values($1,$2,$3,'test.pdf',$4,$5,5)",[doc,org,env,doc+'.pdf','a'.repeat(64)]);for(let i=1;i<=2;i++)await db.query("insert into public.al_recipients(organization_id,envelope_id,name,email,method,position) values($1,$2,'Test signer',$3,'email_approval',$4)",[org,env,'default'+i+'@example.invalid',i]);await actor(a,'service_role');assert.equal((await one('select public.al_document_quote($1,null,$2,$3) data',[a,org,env])).data.unitOre,expected);await db.exec('reset role');}
    await db.query('update al_private.platform_admins set active=true where user_id=$1',[a]);
    await actor(b);await assert.rejects(db.query('select public.al_admin_document_tariff(null,$1)',[{version:1,documentOre:10,includedSigners:1,extraSignerOre:0,reason:'Unauthorized price change'}]),/PLATFORM_ADMIN_REQUIRED/);
  });

  await t.test('catalog document offers feed signing tariff and changed recipients invalidate accepted price',async()=>{
    const admin=async()=>{await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:a,role:'authenticated',aal:'aal2'})]);await db.exec('set role authenticated');};await admin();
    const terms={name:'Signer plan',description:'Test tariff',model:'per_document',interval:'month',baseOre:0,documentOre:1000,includedDocuments:0,userLimit:0,bindingMonths:0,noticeMonths:0,apiIncluded:true,includedSigners:2,extraSignerOre:300};
    await one("select public.al_platform_commercial('save_price',null,$1) data",[{code:'signerplan',revision:0,reason:'Create integrated signer pricing',terms}]);
    const catalog=(await one("select public.al_platform_commercial('catalog') data")).data;const plan=catalog.find((x:any)=>x.code==='signerplan');assert.equal(plan.terms.extraSignerOre,300);
    const company=(await one("select public.al_platform_commercial('company',$1) data",[oa])).data;
    await one("select public.al_platform_commercial('assign_offer',$1,$2) data",[oa,{priceId:plan.id,revision:company.offer.revision,reference:'integrated-signer-plan',reason:'Use package price for signing'}]);
    await db.exec('reset role');await db.query("insert into public.al_memberships(organization_id,user_id,role,active) values($1,$2,'sender',true) on conflict(organization_id,user_id) do update set role='sender',active=true",[oa,b]);const e=await one("select id,generation from public.al_envelopes where organization_id=$1 and title='Price inheritance test' limit 1",[oa]);await service();const q=(await one('select public.al_document_quote($1,null,$2,$3) data',[b,oa,e.id])).data;assert.equal(q.unitOre,1000);
    await admin();await db.query("select public.al_add_recipient($1,$2,'Extra signer','extra-signer@example.invalid','email_approval',3)",[oa,e.id]);
    await service();const next=(await one('select public.al_document_quote($1,null,$2,$3) data',[b,oa,e.id])).data;assert.equal(next.unitOre,1300);assert.notEqual(next.hash,q.hash);
    const snap=await flow(e.id,'read');const payload={generation:e.generation,snapshot:snap,keyFingerprint:'f'.repeat(64),priceHash:q.hash,links:await Promise.all(snap.recipients.map(async(r:any)=>({id:crypto.randomUUID(),recipientId:r.id,tokenHash:await sha256Hex(crypto.randomUUID())})))};
    await db.exec('reset role');await db.query("update public.al_documents set status='ready',page_count=1 where envelope_id=$1",[e.id]);await service();await db.query("select public.al_signing_worker('heartbeat',null,null,$1)",[{ready:true,keyFingerprint:'f'.repeat(64)}]);payload.snapshot=await flow(e.id,'read');
    await assert.rejects(db.query("select public.al_flow_command($1,null,$2,$3,'send',$4)",[b,oa,e.id,payload]),/PRICE_CHANGED/);
    await db.exec('reset role');assert.equal((await one('select count(*)::int n from al_private.signing_cases where envelope_id=$1',[e.id])).n,0);
    await service();
    const paidReview = (await one('select public.al_document_quote($1,null,$2,$3) data',[b,oa,e.id])).data;
    await db.exec("reset role");
    await db.query("update public.al_recipients set email='paid-changed@example.invalid' where id=$1",[payload.snapshot.recipients[0].id]);
    await service();
    payload.snapshot = await flow(e.id,'read');
    await assert.rejects(db.query("select public.al_flow_command($1,null,$2,$3,'send',$4)",[b,oa,e.id,{
      ...payload, priceHash: paidReview.hash,
    }]), /PRICE_CHANGED/);
    await admin();
    assert.equal((await one('select public.al_admin_complimentary_signing($1,true,$2) data',[oa,'Grant free signing for test company'])).data,true);
    await actor(b);
    await assert.rejects(db.query('select public.al_admin_complimentary_signing($1,false,$2)',[oa,'User cannot revoke assigned access']),/PLATFORM_ADMIN_REQUIRED/);
    await service();const free=(await one('select public.al_document_quote($1,null,$2,$3) data',[b,oa,e.id])).data;
    assert.equal(free.complimentary,true);assert.equal(free.totalOre,0);
    await actor(a);
    const extraAfterReview = (await one("select public.al_add_recipient($1,$2,'Late signer','late-signer@example.invalid','email_approval',4) data",[oa,e.id])).data;
    await service();
    const newSnapshot = await flow(e.id,'read');
    await assert.rejects(db.query("select public.al_flow_command($1,null,$2,$3,'send',$4)",[b,oa,e.id,{
      ...payload, generation: newSnapshot.envelope.generation, snapshot: newSnapshot, priceHash: free.hash,
      links: await Promise.all(newSnapshot.recipients.map(async (recipient:any) => ({
        id: crypto.randomUUID(), recipientId: recipient.id, tokenHash: await sha256Hex(crypto.randomUUID()),
      }))),
    }]), /PRICE_CHANGED/);
    await actor(a);
    await db.query("select public.al_remove_recipient($1,$2,$3)", [oa,e.id,extraAfterReview.id]);
    await service();
    payload.generation = (await flow(e.id,'read')).envelope.generation;

    await db.exec('reset role');
    await db.query("update public.al_recipients set email='updated-review@example.invalid' where id=$1",[payload.snapshot.recipients[0].id]);
    await service();
    payload.snapshot=await flow(e.id,'read');
    payload.priceHash=free.hash;
    await assert.rejects(db.query("select public.al_flow_command($1,null,$2,$3,'send',$4)",[b,oa,e.id,payload]),/PRICE_CHANGED/);
    const refreshed=(await one('select public.al_document_quote($1,null,$2,$3) data',[b,oa,e.id])).data;
    assert.equal(refreshed.totalOre,0);
    assert.notEqual(refreshed.hash,free.hash);
    await db.exec('reset role');
    for(const table of ['signing_cases','signing_outbox','document_charges']){
      assert.equal((await one(`select count(*)::int n from al_private.${table} where envelope_id=$1`,[e.id])).n,0);
    }
    await admin();
    assert.equal((await one('select public.al_admin_complimentary_signing($1,false,$2) data',[oa,'Revoke free signing for test company'])).data,false);
    await service();assert.equal((await one('select public.al_document_quote($1,null,$2,$3) data',[a,oa,e.id])).data.complimentary,true);
    assert.equal((await one('select public.al_document_quote($1,null,$2,$3) data',[b,oa,e.id])).data.totalOre,1300);
    await db.exec('reset role');
    await admin();
    const subscription=(await one("select public.al_platform_commercial('catalog') data")).data.find((item:any) => item.code==='api');
    const current=(await one("select public.al_platform_commercial('company',$1) data",[oa])).data;
    await one("select public.al_platform_commercial('assign_offer',$1,$2) data",[oa,{priceId:subscription.id,
      revision:current.offer.revision,reference:'zero-rate-package',reason:'Switch from per-document to zero-rate subscription'}]);
    await service();
    const zero=(await one("select public.al_document_quote($1,null,$2,$3) data",[b,oa,e.id])).data;
    assert.notEqual(zero.complimentary,true);
    assert.equal(zero.unitOre,0);
    await db.exec('reset role');
    await db.query("update public.al_memberships set role='admin',active=false where organization_id=$1 and user_id=$2",[oa,b]);

  });
  await t.test('operational status requires an enabled method and a fresh worker with the matching key', async () => {
    await db.exec('reset role');
    const before = await one("select * from al_private.signing_worker where id='main'");
    const method = await one("select enabled from al_private.capabilities where method='email_approval'");
    const fingerprint = 'e'.repeat(64);
    async function status(key: string | null) {
      await service();
      return (await one('select public.al_operational_status($1,null,$2,$3) data',[a,oa,key])).data;
    }
    try {
      await db.query("update al_private.capabilities set enabled=true where method='email_approval'");
      await db.query("update al_private.signing_worker set ready=true,scan_ready=false,heartbeat_at=now(),key_fingerprint=$1 where id='main'",[fingerprint]);
      const scannerDown = await status(fingerprint);
      assert.equal(scannerDown.signingConfigured,true);
      assert.equal(scannerDown.workerFresh,false);
      assert.equal((await status('f'.repeat(64))).signingConfigured,false);
      assert.equal((await status(null)).signingConfigured,false);
      await db.exec('reset role');
      await db.exec("update al_private.signing_worker set heartbeat_at=now()-interval '3 minutes' where id='main'");
      assert.equal((await status(fingerprint)).signingConfigured,false);
      await db.exec('reset role');
      await db.exec("update al_private.signing_worker set heartbeat_at=now() where id='main'; update al_private.capabilities set enabled=false where method='email_approval'");
      assert.equal((await status(fingerprint)).signingConfigured,false);
    } finally {
      await db.exec('reset role');
      await db.query("update al_private.signing_worker set ready=$1,heartbeat_at=$2,key_fingerprint=$3,scan_ready=$4 where id='main'",[before.ready,before.heartbeat_at,before.key_fingerprint,before.scan_ready]);
      await db.query("update al_private.capabilities set enabled=$1 where method='email_approval'",[method.enabled]);
    }
  });
  await t.test('PDF templates bind a private existing source and reject foreign organization access',async()=>{
    const path=oa+'/templates/'+crypto.randomUUID()+'.pdf';
    const fields=[{id:crypto.randomUUID(),label:'Förnamn',recipientRole:'Avsändare',type:'text',required:true,page:0,x:0.1,y:0.2,width:0.4,height:0.05}];
    await actor(a);
    await assert.rejects(db.query('select public.al_save_pdf_template($1,$2,$3,$4)',[oa,'Test PDF',fields,path]),/UPLOAD_NOT_FOUND/);
    await db.query("insert into storage.objects(bucket_id,name) values('al-documents',$1)",[path]);
    await assert.rejects(db.query('select public.al_save_pdf_template($1,$2,$3,$4)',[oa,'Test PDF',fields,path]),/DOCUMENT_SCAN_REQUIRED/);
    const digest="b".repeat(64);
    const pending=await one("select public.al_request_template_scan($1,$2,$3,100) data",[oa,path,digest]);
    assert.equal(pending.data,"pending");
    await service();
    const planned=(await one("select public.al_claim_template_scan() data")).data;
    assert.equal(planned.path,path);
    await assert.rejects(db.query("select public.al_finish_template_scan($1,$2,'ready',1)",[path,crypto.randomUUID()]),/LEASE_LOST/);
    await db.query("select public.al_finish_template_scan($1,$2,'ready',1)",[path,planned.lease]);
    await actor(a);
    await assert.rejects(db.query('select public.al_save_pdf_template($1,$2,$3,$4)',[oa,'Out of bounds',[{...fields[0],page:2}],path]),/INVALID_TEMPLATE_LAYOUT/);
    const first = {...fields[0],id:"legacy-field:a"};
    const companion = {...first,id:"legacy-field:b",label:"Adress",recipientRole:" Avsändare "};
    const fieldTemplate = (await one("select public.al_save_template($1,'Legacy fields',$2) data", [
      oa,[first,companion],
    ])).data;
    assert.equal(fieldTemplate.fields[0].id,first.id);
    await assert.rejects(db.query("select public.al_save_template($1,'Bad field',$2)",[
      oa,[{...first,type:null}],
    ]),/INVALID_FIELDS/);
    await assert.rejects(db.query("select public.al_save_pdf_template($1,$2,$3,$4)",[
      oa,"Overlapping PDF",[first,{...companion,recipientRole:"Avsändare"}],path,
    ]),/FIELD_OVERLAP/);
    const saved=(await one('select public.al_save_pdf_template($1,$2,$3,$4) data',[oa,'Test PDF',fields,path])).data;
    assert.equal((await one('select public.al_save_pdf_template($1,$2,$3,$4) data',[oa,'Test PDF',fields,path])).data.id,saved.id);
    await assert.rejects(db.query('select public.al_save_template($1,$2,$3,$4,$5)',[
      oa,'Wrong editor',[{...fields[0],recipientRole:'Kund'}],saved.id,saved.version,
    ]),/TEMPLATE_PDF_EDITOR_REQUIRED/);

    assert.equal(saved.pdf_path,path);
    assert.equal((await one("select count(*)::int n from storage.objects where name=$1",[path])).n,1);
    await actor(b);
    assert.equal((await one("select count(*)::int n from storage.objects where name=$1",[path])).n,0);
    await assert.rejects(db.query('select public.al_save_pdf_template($1,$2,$3,$4)',[ob,'Foreign template',fields,path]),/ACCESS_DENIED/);
  });

  await t.test('payment replay never rolls back later access; reversal blocks the exact receipt immediately',async()=>{
    await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:a,role:'authenticated',aal:'aal2'})]);await db.exec('set role authenticated');
    const first={model:'subscription',reference:'integrity-payment-1',paidUntil:new Date(Date.now()+2*86400000).toISOString(),reason:'Record first verified payment'};const second={...first,reference:'integrity-payment-2',paidUntil:new Date(Date.now()+3*86400000).toISOString()};
    await one("select public.al_platform('record_payment',$1,$2) data",[oa,first]);await one("select public.al_platform('record_payment',$1,$2) data",[oa,second]);assert.equal((await one("select public.al_platform('record_payment',$1,$2) data",[oa,first])).data.replay,true);
    await one("select public.al_platform('record_payment',$1,$2) data",[oa,{...first,reference:'integrity-late-short-period'}]);
    const detail=(await one("select public.al_platform('detail',$1) data",[oa])).data;assert.equal(detail.entitlement.payment_reference,second.reference);
    await one('select public.al_reverse_recorded_payment($1,$2) data',[first.reference,'Earlier receipt was reversed']);await service();await db.query('select public.al_api_payment_guard($1)',['f'.repeat(64)]);
    await db.exec('reset role');await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:a,role:'authenticated',aal:'aal2'})]);await db.exec('set role authenticated');await one('select public.al_reverse_recorded_payment($1,$2) data',[second.reference,'Current receipt was reversed']);
    await assert.rejects(db.query("select public.al_platform('record_payment',$1,$2)",[oa,second]),/PAYMENT_REVERSED/);
    const fallback=(await one("select public.al_platform('detail',$1) data",[oa])).data.entitlement;
    assert.equal(fallback.payment_reference,"integrity-late-short-period");
    assert.equal((await one("select public.al_my_payment_status($1) data",[oa])).data.apiAccess,true);
    await service();
    await db.query('select public.al_api_payment_guard($1)',['f'.repeat(64)]);
    await db.exec("reset role");
    await db.query("update public.al_api_keys set scopes=array['envelopes:read','billing:read'] where token_hash=$1",["f".repeat(64)]);
    await service();
    const billing=(await one("select public.al_api_dispatch($1,'billing','{}',null) data",["f".repeat(64)])).data;
    assert.equal(billing.enabled,false);
    assert.equal(billing.paymentPeriod.apiAccess,true);
    await db.exec("reset role");
    const remaining = await db.query<{ reference: string }>("select reference from al_private.payment_receipts p where organization_id=$1 and paid_until>now() and not exists(select 1 from al_private.payment_reversals r where r.reference=p.reference)",[oa]);
    await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:a,role:'authenticated',aal:'aal2'})]);
    await db.exec("set role authenticated");
    for (const row of remaining.rows) await one("select public.al_reverse_recorded_payment($1,'No remaining validation period') data",[row.reference]);
    await service();
    await assert.rejects(db.query('select public.al_api_payment_guard($1)',['f'.repeat(64)]),/PAYMENT_REQUIRED/);
    await actor(b);await assert.rejects(db.query('select public.al_reverse_recorded_payment($1,$2)',[second.reference,'Unauthorized reversal attempt']),/PLATFORM_ADMIN_REQUIRED/);
  });
  await t.test("audit recovery closes exhausted leases and allows only tenant admins to restart finalization",async()=>{
    await db.exec("reset role");
    await db.exec("begin");
    try {
      const envelope=await one("select envelope_id from al_private.signing_outbox where organization_id=$1 and kind='finalize' limit 1",[oa]);
      await db.query("update public.al_envelopes set status='finalizing' where id=$1",[envelope.envelope_id]);
      await db.query("update al_private.signing_outbox set attempts=5,status='running',lease_until=now()-interval '1 second',lease_token=gen_random_uuid() where envelope_id=$1 and kind='finalize'",[envelope.envelope_id]);
      await service();
      await one("select public.al_signing_worker('claim') data");
      await db.exec("reset role");
      const state=await one("select status,last_error from al_private.signing_outbox where envelope_id=$1 and kind='finalize'",[envelope.envelope_id]);
      assert.deepEqual(state,{status:"failed",last_error:"FINALIZATION_ATTEMPTS_EXHAUSTED"});
      await actor(a);
      const before = (await one("select public.al_platform_commercial('overview') data")).data;
      assert.ok(before.failedFinalizeJobs >= 1);

      await service();
      assert.deepEqual((await one("select public.al_retry_signing_finalize($1,$2,$3) data",[a,oa,envelope.envelope_id])).data,{queued:true});
      await db.exec("reset role");
      assert.deepEqual(await one("select status,attempts from al_private.signing_outbox where envelope_id=$1 and kind='finalize'",[envelope.envelope_id]),{status:"pending",attempts:0});
      await actor(a);
      const after = (await one("select public.al_platform_commercial('overview') data")).data;
      assert.equal(after.failedFinalizeJobs, before.failedFinalizeJobs - 1);
      await service();
      await assert.rejects(db.query("select public.al_retry_signing_finalize($1,$2,$3)",[b,oa,envelope.envelope_id]),/ACCESS_DENIED/);
      // Postgres aborts the transaction after the expected rejection.
    }finally{await db.exec("rollback");}
  });
  await t.test("storage reconciliation reserves abandoned artifacts and preserves published references",async()=>{
    await db.exec("reset role");
    await db.exec("begin");
    try {
      await db.exec("alter table storage.objects add column created_at timestamptz default now()-interval '8 days'");
      const registered=await one("select storage_path from public.al_documents limit 1");
      const published=await one("select f.value->>'path' path from al_private.signing_cases c cross join lateral jsonb_array_elements(c.result->'files') f limit 1");
      const orphanOriginal=`${oa}/${ea}/${crypto.randomUUID()}.pdf`;
      const orphanFinal=`${oa}/${ea}/${crypto.randomUUID()}/evidence.zip`;
      await db.query("insert into storage.objects(bucket_id,name) values('al-documents',$1),('al-final-documents',$2)",[orphanOriginal,orphanFinal]);
      await service();
      const cleanup=(await one("select public.al_storage_cleanup_batch() data")).data;
      assert.ok(cleanup.some((item:any)=>item.path===orphanOriginal));
      assert.ok(cleanup.some((item:any)=>item.path===orphanFinal));
      assert.ok(!cleanup.some((item:any)=>[registered.storage_path,published.path].includes(item.path)));
      await db.exec("reset role");
      const active = await one("select id,organization_id,envelope_id from al_private.signing_outbox where kind='finalize' limit 1");
      const activeLease = crypto.randomUUID();
      const activeOutput = `${active.organization_id}/${active.envelope_id}/${activeLease}/evidence.zip`;
      await db.query("update al_private.signing_outbox set status='running',lease_token=$1,lease_until=now()+interval '1 minute' where id=$2", [activeLease, active.id]);
      await db.query("insert into storage.objects(bucket_id,name) values('al-final-documents',$1)", [activeOutput]);
      const queue = Array.from({ length: 25 }, (_, index) => `synthetic-orphan-${String(index).padStart(2, "0")}`);
      await db.query("insert into al_private.storage_cleanup(bucket,path) select 'al-documents',unnest($1::text[])", [queue]);
      await service();
      const firstPass = (await one("select public.al_storage_cleanup_batch() data")).data;
      const secondPass = (await one("select public.al_storage_cleanup_batch() data")).data;
      assert.equal(firstPass.length, 20);
      assert.ok(![...firstPass, ...secondPass].some((row: any) => row.path === activeOutput));
      assert.equal(secondPass.length, 5);
      assert.deepEqual([...firstPass, ...secondPass].map((row: any) => row.path).sort(), queue);
      assert.deepEqual((await one("select public.al_storage_cleanup_batch() data")).data, []);
      await db.exec("reset role");
      await db.query("update al_private.storage_cleanup set last_attempt_at=now()-interval '2 minutes' where path=$1", [queue[0]]);
      await service();
      assert.deepEqual((await one("select public.al_storage_cleanup_batch() data")).data, [{ bucket: "al-documents", path: queue[0] }]);

    }finally{await db.exec("rollback");}
  });
  await t.test("team labels are limited to an authorized administrator's organization", async () => {
    await actor(a);
    const isolated = (await one("select public.al_create_organization('Avgränsat team',null) id")).id;
    const labels = (await one("select public.al_team_member_labels($1) data", [isolated])).data;
    assert.equal(labels[a], "a@example.invalid");
    assert.equal(labels[b], undefined);
    await actor(b);
    await assert.rejects(db.query("select public.al_team_member_labels($1)", [isolated]), /ACCESS_DENIED/);
  });
  await t.test("removing documents and recipients atomically prunes only their draft fields", async () => {
    await actor(a);
    const draft = (await one("select public.al_save_draft($1,'Field pruning') data", [oa])).data;
    const recipients: string[] = [];
    const documents: string[] = [];
    for (let index = 0; index < 2; index++) {
      const row = (await one("select public.al_add_recipient($1,$2,'Person',$3,'email_approval',$4) data",
        [oa, draft.id, `prune-${index}@example.invalid`, index + 1])).data;
      recipients.push(row.id);
      const id = crypto.randomUUID();
      documents.push(id);
      await db.query("insert into storage.objects(bucket_id,name) values('al-documents',$1)", [`${oa}/${draft.id}/${id}.pdf`]);
      await db.query("select public.al_register_document($1,$2,$3,'prune.pdf',$4,5)", [oa, draft.id, id, "a".repeat(64)]);
    }
    const fields = [[0, 0], [1, 0], [1, 1]].map(([document, recipient], index) => ({
      id: crypto.randomUUID(), documentId: documents[document], recipientId: recipients[recipient],
      label: "Fält", type: "text", required: false, page: 0, x: 0.1, y: 0.1 + index / 5, width: 0.5, height: 0.05,
    }));
    await db.exec("reset role");
    await db.query("update public.al_envelopes set fields=$1::jsonb where id=$2", [JSON.stringify(fields), draft.id]);
    await actor(a);
    await db.query("select public.al_remove_document($1,$2,$3)", [oa, draft.id, documents[0]]);
    const afterDocument = await one("select fields,generation from public.al_envelopes where id=$1", [draft.id]);
    assert.deepEqual(afterDocument.fields.map((field: any) => field.id), [fields[1].id, fields[2].id]);
    await db.query("select public.al_remove_recipient($1,$2,$3)", [oa, draft.id, recipients[0]]);
    const afterRecipient = await one("select fields,generation from public.al_envelopes where id=$1", [draft.id]);
    assert.deepEqual(afterRecipient.fields.map((field: any) => field.id), [fields[2].id]);
    assert.ok(afterRecipient.generation > afterDocument.generation);
  });
  await t.test("deactivation permanently retires the issuer's API keys and pending invitations", async () => {
    await db.exec("reset role");
    const invitee = crypto.randomUUID();
    await db.query("insert into auth.users(id,email,email_confirmed_at) values($1,'issuer-invitee@example.invalid',now())", [invitee]);
    await actor(a);
    const workspace = (await one("select public.al_create_organization('Issuer retirement',null) id")).id;
    await db.exec("reset role");
    await db.query("insert into public.al_memberships(organization_id,user_id,role,active) values($1,$2,'admin',true)", [workspace, b]);
    await actor(b);
    const tokenHash = await sha256Hex("synthetic-stale-issuer-key");
    const keyId = (await one("select public.al_issue_api_key($1,'Issuer credential','al_live_6d80abcb',$2,array['envelopes:read']) id", [workspace, tokenHash])).id;
    await service();
    const invitationHash = await sha256Hex("synthetic-stale-issuer-invitation");
    const invitation = (await one("select public.al_team_command($1,$2,'create',$3) data", [
      b, workspace, { email: "issuer-invitee@example.invalid", role: "reader", tokenHash: invitationHash },
    ])).data;
    await actor(a);
    for (const active of [false, true]) {
      await db.query("select public.al_set_member_role($1,$2,'admin',$3)", [workspace, b, active]);
    }
    await db.exec("reset role");
    assert.ok((await one("select revoked_at from public.al_api_keys where id=$1", [keyId])).revoked_at);
    assert.ok((await one("select revoked_at from al_private.team_invitations where id=$1", [invitation.id])).revoked_at);
    await service();
    await assert.rejects(db.query("select public.al_query_envelopes(null,$1,null)", [tokenHash]), /INVALID_API_KEY/);
    await assert.rejects(db.query("select public.al_team_command($1,null,'accept',$2)", [
      invitee, { tokenHash: invitationHash },
    ]), /INVALID_INVITATION/);
  });
  await t.test("checked recipient edits reject stale email and copies preserve company details", async () => {
    await actor(a);
    const draft = (await one("select public.al_save_draft($1,'Recipient guard') data", [oa])).data;
    const added = (await one("select public.al_add_recipient($1,$2,'Test Person','old@example.invalid','email_approval',1) data", [oa,draft.id])).data;
    const edit = (name:string, email:string, original:string) => one(
      "select public.al_edit_recipient_checked($1,$2,$3,$4,$5,'email_approval','Test Person',$6,'email_approval') data",
      [oa,draft.id,added.id,name,email,original]);
    await edit("Test Person","correct@example.invalid","old@example.invalid");
    await assert.rejects(edit("Changed name","old@example.invalid","old@example.invalid"),/VERSION_CONFLICT/);
    await db.exec("reset role");
    await db.query("update public.al_recipients set company_name='Testbolag',registration_number='5568554884' where id=$1",[added.id]);
    await actor(a);
    const copy = (await one("select public.al_duplicate_draft($1,$2,'Copy with company') data",[oa,draft.id])).data;
    const recipient = await one("select position,email,company_name,registration_number from public.al_recipients where envelope_id=$1",[copy.id]);
    assert.deepEqual(recipient,{position:1,email:"correct@example.invalid",company_name:"Testbolag",registration_number:"5568554884"});
  });
  await t.test("profile rejects an invalid number and new profile data is absent from earlier signed search", async () => {
    await actor(a);
    const workspace = (await one("select public.al_create_organization('Historical sender',null) id")).id;
    const agreement = (await one("select public.al_save_draft($1,'Historical agreement') data", [workspace])).data;
    await db.exec("reset role");
    await db.query("update public.al_envelopes set status='completed' where id=$1",[agreement.id]);
    await db.query("insert into al_private.signing_cases(envelope_id,organization_id,snapshot,snapshot_hash,expires_at,finalized_at) values($1,$2,'{}',$3,now()+interval '1 day',now())",[agreement.id,workspace,"c".repeat(64)]);
    await actor(a);
    await db.query("select public.al_update_organization($1,'Historical sender','5590123450')", [workspace]);
    await assert.rejects(db.query("select public.al_update_organization($1,'Historical sender','5590123451')",[workspace]), /INVALID_REGISTRATION/);
    assert.equal((await one("select registration_number from public.al_organizations where id=$1",[workspace])).registration_number,"5590123450");
    await service();
    const query = async (term:string) => (await one("select public.al_search_signed($1,null,$2,$3,null,100) data",[a,workspace,term])).data;
    assert.ok((await query("Historical agreement")).items.some((item:any) => item.id === agreement.id));
    assert.deepEqual((await query("5590123450")).items,[]);
  });
  await t.test("active invitations precede history and monthly usage follows Stockholm dates", async () => {
    await actor(a);
    const workspace=(await one("select public.al_create_organization('Listing boundaries',null) id")).id;
    const agreement=(await one("select public.al_save_draft($1,'Month boundary') data",[workspace])).data;
    await db.exec("reset role");
    await db.query("insert into public.al_usage_events(organization_id,event_key,kind,quantity,envelope_id,occurred_at) values($1,'local-month-1','document_completed',3,$2,'2026-10-31T23:30:00Z'),($1,'local-month-2','document_completed',7,$2,'2026-11-30T23:30:00Z')",[workspace,agreement.id]);
    await db.query("insert into al_private.team_invitations(organization_id,email,role,token_hash,created_by,created_at,revoked_at) select $1,'old-'||n||'@example.invalid','reader',encode(sha256(convert_to(n::text,'UTF8')),'hex'),$2,now(),now() from generate_series(1,205) n",[workspace,a]);
    await db.query("insert into al_private.team_invitations(organization_id,email,role,token_hash,created_by,created_at) values($1,'pending-boundary@example.invalid','reader',$3,$2,now()-interval '1 day')",[workspace,a,"e".repeat(64)]);
    await actor(a);
    assert.equal((await one("select public.al_usage_by_month($1,'2026-11') data",[workspace])).data.counts.document_completed,3);
    await service();
    const invites=(await one("select public.al_team_command($1,$2,'list') data",[a,workspace])).data;
    assert.equal(invites.length,200);
    assert.ok(invites.some((invitation:any) => invitation.email==="pending-boundary@example.invalid"));
  });
  await t.test('contact queries page a large register and keep their workspace boundary', async () => {
    await db.exec("reset role");
    await db.query(
      `insert into public.al_contacts(organization_id,name,email,company)
       select $1,'A kontakt '||lpad(i::text,3,'0'),'paged-contact-'||i||'@example.invalid','Prov'
       from generate_series(1,510) i`, [oa],
    );
    await db.query(
      `insert into public.al_contacts(organization_id,name,email,company)
       values ($1,'Örjan Äldre','old-contact@example.invalid','Sökbolag'),
              ($2,'Örjan Privat','private-contact@example.invalid','Sökbolag')`, [oa,ob],
    );
    await actor(a);
    const first = (await db.query(
      "select id,name from public.al_list_workspace_contacts($1,false,'A kontakt',200)", [oa],
    )).rows as {id: string; name: string}[];
    const after = first.at(-1)!;
    const second = (await db.query(
      "select id,name from public.al_list_workspace_contacts($1,false,'A kontakt',200,$2,$3)",
      [oa,after.name,after.id],
    )).rows as {id: string; name: string}[];
    assert.equal(first.length,200);
    assert.equal(second.length,200);
    assert.equal(second[0].name,"A kontakt 201");
    assert.equal(new Set([...first,...second].map(contact => contact.id)).size,400);
    const targeted = (await db.query(
      "select email from public.al_list_workspace_contacts($1,false,'Sökbolag',200)", [oa],
    )).rows;
    assert.deepEqual(targeted,[{email:"old-contact@example.invalid"}]);
    await assert.rejects(db.query("select public.al_list_workspace_contacts($1)",[ob]),/ACCESS_DENIED/);
  });

  await t.test('workspace summary and agreement pages cover a large tenant without returning its full history', async () => {
    await db.exec("reset role");
    await db.query(
      `insert into public.al_envelopes(organization_id,title,status,updated_at,created_by)
       select $1,'Historikunderlag '||lpad(i::text,3,'0'),'draft',
         '2026-03-29 21:00:00+00'::timestamptz+i*interval '1 second',$2
       from generate_series(1,305) i`, [oa,a],
    );
    await db.query(
      `insert into public.al_envelopes(organization_id,title,status,updated_at,created_by)
       values ($1,'Historikunderlag efter svensk midnatt','draft','2026-03-29 22:01:00+00',$2),
              ($3,'Historikunderlag Privat','draft','2026-03-29 21:20:00+00',$4)`, [oa,a,ob,b],
    );
    await actor(a);
    const summary = (await one("select public.al_workspace_agreement_overview($1) data",[oa])).data;
    assert.ok(summary.total >= 306);
    assert.ok(summary.draft >= 306);
    const page = async (after?: {id:string;updated_at:string}) =>
      (await db.query(
        `select id,title,updated_at from public.al_list_workspace_agreements(
           $1,'Historikunderlag','draft','2026-03-29','2026-03-29','latest',100,$2,$3
         )`,[oa,after?.updated_at??null,after?.id??null],
      )).rows as {id:string;title:string;updated_at:string}[];
    const first = await page();
    const second = await page(first.at(-1));
    assert.equal(first.length,100);
    assert.equal(first[0].title,"Historikunderlag 305");
    assert.equal(second[0].title,"Historikunderlag 205");
    assert.equal(new Set([...first,...second].map(row=>row.id)).size,200);
    assert.ok(![...first,...second].some(row=>row.title.includes("midnatt")||row.title.includes("Privat")));
    await assert.rejects(db.query("select public.al_workspace_agreement_overview($1)",[ob]),/ACCESS_DENIED/);
    await assert.rejects(db.query("select public.al_list_workspace_agreements($1)",[ob]),/ACCESS_DENIED/);
  });

  await t.test("package limits charge only overage and fence new or returning members",async()=>{
    const third = "33333333-3333-4333-8333-333333333333";
    await actor(b);
    const workspace = (await one("select public.al_create_organization('Kvotprov') data")).data;
    await db.exec("reset role");
    const plan = crypto.randomUUID(), offer = crypto.randomUUID();
    await db.query("insert into al_private.catalog_heads(code) values('quota-test')");
    const terms = {model:"hybrid",interval:"month",includedDocuments:2,userLimit:2};
    await db.query("insert into al_private.catalog_versions(id,code,version,terms,created_by) values($1,'quota-test',1,$2,$3)", [plan,terms,a]);
    await db.query(`insert into al_private.commercial_offers(id,organization_id,price_id,snapshot,reference,created_by)
      values($1,$2,$3,$4,'quota-fixture',$5)`, [offer,workspace,plan,terms,a]);
    await db.query("insert into al_private.organization_commercial(organization_id,offer_id) values($1,$2)",[workspace,offer]);
    await db.query(`insert into al_private.document_tariffs(organization_id,version,document_ore,included_signers,extra_signer_ore,commercial_offer_id)
      values($1,1,250,1,50,$2)`,[workspace,offer]);
    const invites = [await sha256Hex(crypto.randomUUID()),await sha256Hex(crypto.randomUUID())];
    await db.query(`insert into al_private.team_invitations(organization_id,email,role,token_hash,created_by)
      values($1,'reader@example.invalid','reader',$2,$4),($1,'a@example.invalid','reader',$3,$4)`,[workspace,...invites,b]);
    await service();
    const accept = (user:string,tokenHash:string) => one("select public.al_team_command($1,null,'accept',$2) data",[user,{tokenHash}]);
    assert.ok((await accept(third,invites[0])).data.accepted);
    await assert.rejects(accept(a,invites[1]),/PACKAGE_USER_LIMIT/);
    await actor(b);
    await db.query("select public.al_set_member_role($1,$2,'reader',false)",[workspace,third]);
    await service();
    assert.ok((await accept(a,invites[1])).data.accepted);
    await actor(b);
    await assert.rejects(db.query("select public.al_set_member_role($1,$2,'reader',true)",[workspace,third]),/PACKAGE_USER_LIMIT/);

    async function draft(title:string,count:number) {
      await actor(b);
      const envelope = (await one("select public.al_save_draft($1,$2) data",[workspace,title])).data;
      const signerId = (await one(
        "select public.al_add_recipient($1,$2,'Quota signer','quota@example.invalid','email_approval',1) data",[workspace,envelope.id],
      )).data.id;
      await db.exec("reset role");
      for (let i=0;i<count;i++) {
        const id=crypto.randomUUID();
        await db.query(`insert into public.al_documents(id,organization_id,envelope_id,name,storage_path,sha256,byte_size,page_count,status)
          values($1,$2,$3,'quota.pdf',$4,$5,20,1,'ready')`,[id,workspace,envelope.id,id+'.pdf',"c".repeat(64)]);
      }
      return {id:envelope.id, generation:envelope.generation, signerId};
    }
    const first = await draft("Första offerten",1);
    const second = await draft("Andra offerten",2);
    await service();
    await db.query("select public.al_signing_worker('heartbeat',null,null,$1)",[{ready:true,keyFingerprint:"f".repeat(64)}]);
    const quote = async (id:string) => (await one("select public.al_document_quote($1,null,$2,$3) data",[b,workspace,id])).data;
    const send = async (draft:{id:string;generation:number;signerId:string},priceHash:string) => {
      const snapshot=(await one("select public.al_flow_command($1,null,$2,$3,'read') data",[b,workspace,draft.id])).data;
      return (await one("select public.al_flow_command($1,null,$2,$3,'send',$4) data",[b,workspace,draft.id,{
        generation:draft.generation,priceHash,snapshot,keyFingerprint:"f".repeat(64),
        links:[{id:crypto.randomUUID(),recipientId:draft.signerId,tokenHash:await sha256Hex(crypto.randomUUID())}],
      }])).data;
    };
    const q1=await quote(first.id), stale=await quote(second.id);
    assert.deepEqual([q1.includedDocuments,q1.totalOre,stale.includedDocuments,stale.totalOre],[1,0,2,0]);
    assert.equal((await send(first,q1.hash)).status,"sent");
    await assert.rejects(send(second,stale.hash),/PRICE_CHANGED/);
    const current=await quote(second.id);
    assert.deepEqual([current.includedDocuments,current.totalOre],[1,250]);
    assert.equal((await send(second,current.hash)).status,"sent");
    const thirdDraft=await draft("Tredje offerten",1);
    await service();
    assert.equal((await quote(thirdDraft.id)).totalOre,250);
    await db.exec("reset role");
    await db.query("update public.al_recipients set status='signed' where id=$1",[second.signerId]);
    await db.query("update al_private.signing_cases set finalized_at=now() where envelope_id=$1",[second.id]);
    assert.deepEqual((await db.query(
      "select amount_ore::int as amount from al_private.document_charges where envelope_id=$1 order by amount",[second.id]
    )).rows,[{amount:0},{amount:250}]);
    await service();
    await one("select public.al_flow_command($1,null,$2,$3,'cancel') data",[b,workspace,first.id]);
    assert.equal((await quote(thirdDraft.id)).totalOre,0);
  });

  await t.test("delivery lookups apply once on the current lease and preserve confirmed delivery",async()=>{
    await db.exec("reset role");
    const envelope=(await one("select envelope_id as id,organization_id from al_private.signing_cases where organization_id=$1 limit 1",[oa]));
    const outbox=crypto.randomUUID(), ref=crypto.randomUUID();
    await db.query(`insert into al_private.signing_outbox(id,organization_id,envelope_id,kind,effect_key,status,
      provider_reference,accepted_at,payload) values($1,$2,$3,'invitation',$4,'accepted',$5,now()-interval '29 days','{}')`,
      [outbox,envelope.organization_id,envelope.id,"resend-status:"+outbox,ref]);
    await service();
    const lease=(await one("select public.al_claim_resend_delivery_lookup() data")).data;
    assert.equal(lease.id,outbox);
    assert.equal(lease.reference,ref);
    await db.query("select public.al_finish_resend_delivery_lookup($1,$2,'delayed',null)",[outbox,lease.lease]);
    await db.exec("reset role");
    await db.query("update al_private.signing_outbox set provider_poll_at=now() where id=$1",[outbox]);
    await service();
    const newer=(await one("select public.al_claim_resend_delivery_lookup() data")).data;
    await db.query("select public.al_finish_resend_delivery_lookup($1,$2,'delivered',null)",[outbox,newer.lease]);
    await db.query("select public.al_finish_resend_delivery_lookup($1,$2,'bounced',null)",[outbox,lease.lease]);
    await db.query("select public.al_finish_resend_delivery_lookup($1,$2,'bounced',null)",[outbox,newer.lease]);
    await db.exec("reset role");
    assert.equal((await one("select provider_status from al_private.signing_outbox where id=$1",[outbox])).provider_status,"delivered");
  });

  await t.test("agreement support grants bind one owner-approved case, staff identity and workspace",async()=>{
    const staff="33333333-3333-4333-8333-333333333333";
    await db.exec("reset role");
    await db.query("insert into al_private.platform_admins(user_id) values($1) on conflict do nothing",[staff]);
    await actor(b);
    await assert.rejects(db.query(
      "select public.al_manage_agreement_support($1,'grant','CASE-01',$2,$3)",[oa,ea,staff]),/ACCESS_DENIED/);
    await actor(a);
    const grant=(await one("select public.al_manage_agreement_support($1,'grant','CASE-01',$2,$3) data",[oa,ea,staff])).data;
    await actor(b);
    await assert.rejects(db.query("select public.al_read_agreement_support($1,$2)",[oa,grant.id]),/PLATFORM_ADMIN_REQUIRED/);
    await actor(staff);
    await assert.rejects(db.query("select public.al_read_agreement_support($1,$2)",[ob,grant.id]),/SUPPORT_GRANT_INACTIVE/);
    const projection=(await one("select public.al_read_agreement_support($1,$2) data",[oa,grant.id])).data;
    assert.equal(projection.id,ea);
    assert.deepEqual(Object.keys(projection).sort(),["caseReference","expiresAt","id","status","title","updatedAt"]);
    await actor(a);
    await assert.rejects(db.query("select public.al_read_agreement_support($1,$2)",[oa,grant.id]),/SUPPORT_GRANT_INACTIVE/);
    await actor(a);
    await one("select public.al_manage_agreement_support($1,'revoke',null,null,null,$2) data",[oa,grant.id]);
    await actor(staff);
    await assert.rejects(db.query("select public.al_read_agreement_support($1,$2)",[oa,grant.id]),/SUPPORT_GRANT_INACTIVE/);
    await db.exec("reset role");
    assert.equal((await one(`select count(*)::int n from al_private.platform_audit where actor_id=$1
      and metadata->>'grant_id'=$2 and action='support.agreement.read'`,[staff,grant.id])).n,1);
    await db.query("update al_private.platform_admins set active=false where user_id=$1",[staff]);
  });

  await t.test("scoped PDF template client uploads, waits for scan and creates one versioned draft after an uncertain result",async()=>{
    const {pdfTemplateRoute}=await import("../supabase/functions/avtalslank-api/pdf-templates.ts");
    const {PDFDocument}=await import("pdf-lib");
    await actor(b);
    const workspace=(await one("select public.al_create_organization('PDF API-provet') data")).data;
    const key=await sha256Hex(crypto.randomUUID());
    const readKey=await sha256Hex(crypto.randomUUID());
    await db.query("select public.al_issue_api_key($1,'PDF Integration','al_live_99887772',$2,array['templates:read','templates:write','envelopes:write'])",[workspace,key]);
    await db.query("select public.al_issue_api_key($1,'PDF Read','al_live_99887773',$2,array['templates:read'])",[workspace,readKey]);
    await db.exec("reset role");
    await db.query(`insert into al_private.payment_receipts(reference,organization_id,paid_until,recorded_by)
      values('pdf-api-fixture',$1,now()+interval '1 day',$2)`,[workspace,b]);
    await db.query(`insert into al_private.api_entitlements(organization_id,model,paid_until,payment_reference)
      values($1,'subscription',now()+interval '1 day','pdf-api-fixture')`,[workspace]);
    const asset=crypto.randomUUID();
    const sourcePath=workspace+"/templates/"+asset+".pdf";
    const objects=new Map<string,Uint8Array>();
    let failFinish = false;
    const client={
      rpc:async (method:string,args:Record<string,unknown>)=>{
        assert.equal(method,"al_pdf_template_api");
        if (failFinish && args.p_action==="finish_draft") {
          failFinish=false;
          return {data:null,error:Error("Lost connection before commit")};
        }
        try {
          await service();
          const result=await one("select public.al_pdf_template_api($1,$2,$3,$4) data",[
            args.p_key_hash,args.p_action,args.p_id,args.p_payload,
          ]);
          return {data:result.data,error:null};
        } catch(error) { return {data:null,error}; }
      },
      storage:{from:()=>({
        upload:async(path:string,bytes:Uint8Array)=>{
          if(objects.has(path))return {error:Error("EXISTS")};
          objects.set(path,bytes);
          await db.exec("reset role");
          await db.query("insert into storage.objects(bucket_id,name) values('al-documents',$1)",[path]);
          return {error:null};
        },
        download:async(path:string)=>({data:objects.has(path)?new Blob([new Uint8Array(objects.get(path)!)]):null,
          error:objects.has(path)?null:Error("NOT_FOUND")}),
      })},
    };
    const sourcePdf=await PDFDocument.create();
    sourcePdf.addPage();
    const source=await sourcePdf.save();
    const request=(id:string,action:string, method="POST",body:Record<string,unknown>={},token=key,requestKey="pdf-draft-client-01")=>{
      const path="/v1/pdf-templates/"+id+"/"+action;
      return pdfTemplateRoute(new Request("https://api.test"+path,{
        method,headers:{"content-type":action==="source"?"application/pdf":"application/json","Idempotency-Key":requestKey},
        ...(method==="POST"?{body:action==="source"?new Uint8Array(source):JSON.stringify(body)}:{}),
      }),path,client as any,token,body);
    };
    await assert.rejects(request(asset,"source","POST",{},readKey),/SCOPE_DENIED/);
    const uploaded=await request(asset,"source");
    assert.equal(uploaded?.data.status,"pending");
    assert.equal(objects.size,1);
    const fields=[{id:"old:client",label:"Kundnamn",recipientRole:"Avsändare",type:"text",required:true,
      page:0,x:0.1,y:0.1,width:0.4,height:0.07}];
    await assert.rejects(request(asset,"template","POST",{name:"API PDF",fields}),/DOCUMENT_SCAN_REQUIRED/);
    await service();
    const job=(await one("select public.al_claim_template_scan() data")).data;
    assert.equal(job.path,sourcePath);
    await db.query("select public.al_finish_template_scan($1,$2,'ready',1)",[job.path,job.lease]);
    assert.deepEqual((await request(asset,"source","GET"))?.data,{status:"ready",pages:1});
    const template=(await request(asset,"template","POST",{name:"API PDF",fields}))?.data;
    assert.equal(template.pdf_path,undefined);
    assert.ok(template.id);
    const draftBody={version:template.version,title:"Avtal från given version",values:{"old:client":"Ett kontraktsprov"}};
    await assert.rejects(request(template.id,"draft","POST",draftBody,readKey),/SCOPE_DENIED/);
    await assert.rejects(request(template.id,"draft","POST",{...draftBody,version:template.version+1},key,"pdf-wrong-version"),/VERSION_CONFLICT/);
    failFinish=true;
    await assert.rejects(request(template.id,"draft","POST",draftBody),/Lost connection/);
    assert.equal(objects.size,2);
    // Allow time to separate this retry from the original render's timestamp.
    await new Promise(resolve=>setTimeout(resolve,1100));
    const completed=(await request(template.id,"draft","POST",draftBody))?.data;
    assert.equal(completed.envelope.title,draftBody.title);
    assert.equal(completed.document.status,"pending_scan");
    assert.deepEqual((await request(template.id,"draft","POST",draftBody))?.data,completed);
    await assert.rejects(request(template.id,"draft","POST",{...draftBody,values:{"old:client":"Ändrat"}}),/IDEMPOTENCY_CONFLICT/);
    assert.equal(objects.size,2);
    await db.exec("reset role");
    assert.equal((await one("select count(*)::int as n from public.al_envelopes where organization_id=$1",[workspace])).n,1);
  });

  await t.test("complimentary browser signing does not silently activate a customer API key",async()=>{
    await actor(b);
    const workspace=(await one("select public.al_create_organization('Gratis signering utan API') data")).data;
    const hash=await sha256Hex(crypto.randomUUID());
    await db.query("select public.al_issue_api_key($1,'Entitlement probe','al_live_99887774',$2,array['envelopes:read'])",[workspace,hash]);
    await db.exec("reset role");
    await db.query("insert into al_private.complimentary_signing(organization_id) values($1)",[workspace]);
    await service();
    await assert.rejects(db.query("select public.al_api_payment_guard($1)",[hash]),/PAYMENT_REQUIRED/);
    await assert.rejects(db.query("select public.al_query_envelopes(null,$1,null,'{}')",[hash]),/PAYMENT_REQUIRED/);
    await actor(b);
    assert.ok((await one("select public.al_save_draft($1,'Webben har åtkomst') data",[workspace])).data.id);
  });

  await t.test("a lost draft creation response retains one draft and rejects a different title", async () => {
    await actor(a);
    const id = crypto.randomUUID();
    const create = (title: string) => one("select public.al_create_draft_once($1,$2,$3) data",[oa,id,title]);
    const original = (await create("One draft only")).data;
    assert.equal((await create("One draft only")).data.id,original.id);
    await assert.rejects(create("Changed title"), /IDEMPOTENCY_CONFLICT/);
    const saved = await one("select count(*)::int as n from public.al_envelopes where organization_id=$1 and title='One draft only'",[oa]);
    assert.equal(saved.n,1);
    await actor(b);
    await assert.rejects(create("One draft only"), /ACCESS_DENIED/);
  });
  await t.test("draft API updates use the existing optimistic edit without clearing omitted fields", async () => {
    await actor(a);
    const draft = (await one("select public.al_save_draft($1,'API draft','Keep this message',true,31) data", [oa])).data;
    const { connectedRoute } = await import("../supabase/functions/avtalslank-api/connected.ts");
    const client: any = { rpc: async (name: string, args: Record<string, unknown>) => {
      try {
        await service();
        const keys = Object.keys(args);
        const row = await one(`select public.${name}(${keys.map((key, index) => `${key} => $${index + 1}`).join(",")}) data`, Object.values(args));
        return { data: row.data, error: null };
      } catch (error) {
        return { data: null, error };
      }
    }};
    const path = `/v1/envelopes/${draft.id}/draft`;
    const request = new Request(`https://avtalslank.test${path}`, { method: "POST" });
    const updated: any = await connectedRoute(request, path, client, { actor: a, keyHash: null, organizationId: oa }, {
      generation: draft.generation, title: "Updated title",
    });
    assert.equal(updated.data.title, "Updated title");
    assert.equal(updated.data.message, "Keep this message");
    assert.equal(updated.data.sequential, true);
    assert.equal(updated.data.expires_days, 31);
    assert.equal(updated.data.generation, draft.generation + 1);
    await assert.rejects(connectedRoute(request, path, client, { actor: a, keyHash: null, organizationId: oa },
      { generation: draft.generation, title: "Stale edit" }), /VERSION_CONFLICT/);
    await assert.rejects(connectedRoute(request, path, client, { actor: b, keyHash: null, organizationId: ob },
      { generation: updated.data.generation, title: "Other workspace" }), /ENVELOPE_NOT_FOUND/);
  });
  await t.test("external delivery is tenant opt-in, non-mailing and exactly replayable", async () => {
    const { connectedRoute, publicSigning } = await import("../supabase/functions/avtalslank-api/connected.ts");
    const { processSigningJob } = await import("../apps/worker/signing.ts");
    const { PDFDocument } = await import("pdf-lib");
    const objects=new Map<string,Uint8Array>();
    const originals=new Map<string,string>();
    await actor(a);
    const pilot=(await one("select public.al_create_organization('External delivery pilot') id")).id;
    const id=(await one("select public.al_save_draft($1,'OPS-owned delivery') data",[pilot])).data.id;
    const recipient = (await one("select public.al_add_recipient($1,$2,'Synthetic Customer','customer@example.invalid','email_approval',1) data",[pilot,id])).data.id;
    const [readKey,writeKey,foreignKey] = await Promise.all(["external read","external write","other integration"].map(sha256Hex));
    await db.query("select public.al_issue_api_key($1,'External read','al_live_07819512',$2,array['envelopes:read'])",[pilot,readKey]);
    await db.query("select public.al_issue_api_key($1,'External write','al_live_07819513',$2,array['envelopes:read','envelopes:write'])",[pilot,writeKey]);
    await actor(b);
    await db.query("select public.al_issue_api_key($1,'Other delivery','al_live_07819511',$2,array['envelopes:read','envelopes:write'])",[ob,foreignKey]);
    await db.exec("reset role");
    await db.query("insert into al_private.api_entitlements(organization_id,model,paid_until,payment_reference) values($1,'subscription',now()+interval '1 day','external-fixture')",[pilot]);
    await db.query("insert into al_private.payment_receipts(reference,organization_id,paid_until,recorded_by) values('external-fixture',$1,now()+interval '1 day',$2)",[pilot,a]);
    await db.query("insert into al_private.document_tariffs(organization_id,version,document_ore,included_signers,extra_signer_ore) values($1,1,0,1,0)",[pilot]);
    const oldDeno = (globalThis as any).Deno;
    const secret = "b".repeat(64), networkSecret = "a".repeat(64);
    (globalThis as any).Deno = {env: {get: (k: string) => k === "SIGNING_LINK_SECRET" ? secret :
      k === "EXTERNAL_SIGNING_ORIGIN" ? "https://avtalslank.test" : k === "SIGNING_NETWORK_SECRET" ? networkSecret : undefined}};
    try {
      await service();
      for (const name of ["avtal.pdf","fullmakt.pdf"]) {
        const document = crypto.randomUUID();
        await db.exec("reset role");
        await db.query("insert into storage.objects(bucket_id,name) values('al-documents',$1)",[`${pilot}/${id}/${document}.pdf`]);
        await service();
        const pdf=await PDFDocument.create(); pdf.addPage();
        const bytes=await pdf.save(),digest=await sha256Hex(bytes);
        objects.set(`al-documents/${pilot}/${id}/${document}.pdf`,bytes);
        originals.set(document,digest);
        await flow(id,"register_document",{id:document,name,sha256:digest,byteSize:bytes.length},pilot);
        await db.exec("reset role");
        await db.query("update public.al_documents set status='ready',page_count=1 where id=$1",[document]);
      }
      const client: any = {rpc: async (name: string,args: Record<string, unknown>) => {
        try {
          await service();
          const keys=Object.keys(args);
          const sql=`select public.${name}(${keys.map((k,i)=>`${k} => $${i+1}`).join(",")}) data`;
          return {data:(await one(sql,Object.values(args))).data,error:null};
        } catch(error) { return {data:null,error}; }
      }, storage: {from: (bucket:string) => ({
        download: async (path:string) => ({data:new Blob([new Uint8Array(objects.get(bucket+"/"+path)!)]),error:null}),
        upload: async (path:string,data:Uint8Array|Blob) => {
          objects.set(bucket+"/"+path,data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data);
          await db.exec("reset role");
          await db.query("insert into storage.objects(bucket_id,name) values($1,$2)",[bucket,path]);
          await service();
          return {data:{path},error:null};
        },
      })}};
      await service();
      const quote=(await one("select public.al_document_quote(null,$1,null,$2) data",[writeKey,id])).data;
      const path=`/v1/envelopes/${id}/external-delivery`;
      const payload={generation:quote.generation,priceHash:quote.hash};
      const route=(keyHash: string|null=writeKey, requestKey="fixture-external-send", intent=payload) =>
        connectedRoute(new Request(`https://api.test${path}`,{method:"POST",headers:{"Idempotency-Key":requestKey}}),
          path,client,{actor:keyHash?null:a,keyHash,organizationId:keyHash?null:pilot},intent);
      await assert.rejects(route(null),/ACCESS_DENIED/);
      await assert.rejects(route(readKey),/SCOPE_DENIED/);
      await assert.rejects(route(foreignKey),/ENVELOPE_NOT_FOUND/);
      await assert.rejects(route(),/ACCESS_DENIED/);
      await db.exec("reset role");
      await db.query("insert into al_private.external_signing_delivery_orgs values($1)",[pilot]);
      await service();
      await db.query("select public.al_signing_worker('heartbeat',null,null,$1)",[{ready:true,keyFingerprint:await sha256Hex(secret)}]);
      await assert.rejects(route(writeKey,"fixture-external-send",{...payload,priceHash:"f".repeat(64)}),/PRICE_CHANGED/);
      const response=await route();
      assert.ok(response instanceof Response);
      assert.equal(response.headers.get("cache-control"),"no-store");
      const {data: opened}=await response.json();
      assert.equal(opened.recipientId,recipient);
      assert.match(opened.signingUrl,/^https:\/\/avtalslank\.test\/s\/#token=[0-9a-f]{64}$/);
      assert.ok(!JSON.stringify(opened).includes("tokenHash"));
      const retry=await route();
      assert.ok(retry instanceof Response);
      assert.deepEqual((await retry.json()).data,opened);
      await assert.rejects(route(writeKey,"another-external-send"),/IDEMPOTENCY_CONFLICT/);
      await db.exec("reset role");
      const tokens=await one("select count(*)::int n from al_private.signing_links where envelope_id=$1",[id]);
      assert.equal(tokens.n,1);
      const token=new URL(opened.signingUrl).hash.slice(7);
      const viewPath="/v1/signer/view";
      const callSigner=(path:string,body:Record<string,unknown>)=>
        publicSigning(new Request(`https://api.test${path}`,{method:"POST",body:JSON.stringify({token,...body})}),path,client);
      const view:any=await callSigner(viewPath,{});
      assert.equal(view.data.documents.length,2);
      assert.equal(view.data.requiresTrustedNetwork,true);
      const decision = {decision:{intent:"approve",documentSetHash:view.data.snapshotHash,
        consentVersion:"email-approval-v1",consent:true,values:{},identity:{name:"Synthetic Customer",personalNumber:"199001010017"}}};
      await assert.rejects(callSigner("/v1/signer/decide",decision),/SIGNING_NETWORK_REQUIRED/);
      const {signingDecisionRelay}=await import("../api/signing-decision.ts");
      const relay=signingDecisionRelay({secret:networkSecret,origin:"https://avtalslank.test",vercel:true,
        edgeBase:"https://edge.example.invalid/functions/v1/avtalslank-api"},async(input,init)=>{
          const result=await publicSigning(new Request(input,init),"/v1/signer/decide",client);
          assert.ok(result && !(result instanceof Response));
          return Response.json(result);
        });
      const relayed=await relay(new Request("https://avtalslank.test/api/signing-decision",{method:"POST",
        headers:{"content-type":"application/json","origin":"https://avtalslank.test",
          "x-vercel-forwarded-for":"203.0.113.15","x-forwarded-for":"192.0.2.9",
          "x-avtalslank-network-receipt":"untrusted"},
        body:JSON.stringify({token,...decision})}));
      assert.equal(relayed.status,200);
      const signed=await relayed.json();
      await db.exec("reset role");
      const proof=(await one("select signer_evidence as evidence from al_private.signing_links where envelope_id=$1",[id])).evidence;
      assert.equal(proof.ip,"203.0.113.15");
      assert.equal(proof.ipSource,"trusted_edge");
      assert.equal(proof.identityAssurance,"self_declared");
      assert.ok(proof.ipObservedAt);
      assert.equal(signed.data.envelopeStatus,"finalizing");
      const after=await route();
      assert.ok(after instanceof Response);
      assert.equal((await after.json()).data.signingUrl,null);
      await db.exec("reset role");
      await db.query("update al_private.signing_outbox set status='cancelled' where status='pending' and envelope_id<>$1",[id]);
      const claimed=(await client.rpc("al_signing_worker",{p_action:"claim"})).data;
      assert.equal(claimed.job.envelope_id,id);
      assert.equal(claimed.job.kind,"finalize");
      assert.equal(claimed.integratorOwnedMail,true);
      // The exact same job must not be publishable by an older worker.
      await assert.rejects(processSigningJob(client,{} as any,{...claimed,integratorOwnedMail:undefined}),/EXTERNAL_MINIMAL_RECEIPT_REQUIRED/);
      // Reassign a new lease in the test after the rejected worker result so
      // the actual worker never conflicts with the failed attempt's files.
      await db.exec("reset role");
      await db.query("update al_private.signing_outbox set lease_until=now()-interval '1 second' where id=$1",[claimed.job.id]);
      const retried=(await client.rpc("al_signing_worker",{p_action:"claim"})).data;
      assert.equal(retried.job.id,claimed.job.id);
      await processSigningJob(client,{} as any,retried);
      const finalPath=`/v1/envelopes/${id}/final`;
      const readFinal=(query:string)=>connectedRoute(new Request(`https://api.test${finalPath}${query}`),
        finalPath,client,{actor:null,keyHash:readKey,organizationId:null},{});
      const final:any=await readFinal("?manifest=1");
      assert.equal(final.data.envelopeId,id);
      assert.equal(final.data.manifest.metadata.snapshotHash,opened.snapshotHash);
      assert.equal(final.data.manifest.metadata.receiptProfile,"minimal_v1");
      assert.equal(final.data.files.length,3);
      assert.ok(!JSON.stringify(final.data).includes("storage_path"));
      for(const [doc,digest] of originals){
        const projection=final.data.manifest.entries.find((entry:any)=>entry.path===`original/${doc}.pdf`);
        assert.equal(projection.sha256,digest);
        const pdf=await readFinal(`?documentId=${doc}`);
        assert.ok(pdf instanceof Response);
        const actual=await sha256Hex(new Uint8Array(await pdf.arrayBuffer()));
        assert.equal(actual,pdf.headers.get("X-Content-SHA256"));
        assert.equal(actual,final.data.files.find((file:any)=>file.documentId===doc).sha256);
      }
      await db.exec("reset role");
      const jobs=await db.query<{kind:string,status:string}>("select kind,status from al_private.signing_outbox where envelope_id=$1",[id]);
      assert.ok(jobs.rows.some(j=>j.kind==="finalize"&&j.status==="completed"));
      assert.ok(!jobs.rows.some(j=>j.kind==="invitation"||j.kind==="completion"));
    } finally { (globalThis as any).Deno=oldDeno; }
  });
  await db.close();
});
