import { test, expect, type Page } from "@playwright/test";
import { filterAgreements, type AgreementRow } from "../../packages/workspace/src/index.ts";
const ref = "ykddnagtuacflilbchwx",
  org = "11111111-1111-4111-8111-111111111111";
async function workspace(page: Page, initialEnvelopes:Array<Record<string,unknown>>=[], initialRecipients:Array<Record<string,unknown>>=[], initialTemplates:Array<Record<string,unknown>>=[], initialDocuments:Array<Record<string,unknown>>=[]) {
  let envelopes: Array<Record<string, unknown>> = initialEnvelopes;
  let recipients: Array<Record<string, unknown>> = initialRecipients;
  let templates: Array<Record<string, unknown>> = initialTemplates;
  let contacts: Array<Record<string, unknown>> = [];
  let contactImports:any[]=[];
  let keys:any[]=[];let legalAccepted=false;let planState={plan:null as string|null,revision:0,canManage:true,updatedAt:null as string|null};
  let invitations: Array<Record<string, unknown>> = [];
  await page.addInitScript(
    ({ ref }) => {
      if (sessionStorage.getItem("al.ui.seeded")) return;
      sessionStorage.setItem("al.ui.seeded", "1");
      localStorage.setItem(
        `sb-${ref}-auth-token`,
        JSON.stringify({
          access_token: "test-ui-token",
          refresh_token: "test-ui-refresh",
          token_type: "bearer",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          user: {
            id: "22222222-2222-4222-8222-222222222222",
            email: "test@example.invalid",
            aud: "authenticated",
            app_metadata: { provider: "email" },
            user_metadata: {},
            created_at: new Date().toISOString(),
          },
        }),
      );
    },
    { ref },
  );
  await page.route(`https://${ref}.supabase.co/**`, async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization,content-type,apikey,x-client-info",
      "content-type": "application/json",
    };
    if (req.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    let value: unknown = [];
    if(path.endsWith('/account/registration')) value={data:{profile:{kind:'company',fullName:'Testperson',organizationId:org,email:'test@example.invalid'},hasDraft:false,emailVerified:true}};
    else if(path.endsWith('/contacts/imports')){
      if(req.method()==='POST'){const b=req.postDataJSON();let receipt=contactImports.find(i=>i.requestId===b.requestId);if(!receipt){let created=0,skipped=0;for(const row of b.rows){if(contacts.some(c=>c.email===row.email))skipped++;else{contacts.push({...row,id:crypto.randomUUID(),version:1,archived:false});created++;}}receipt={requestId:b.requestId,createdAt:new Date().toISOString(),result:{requestId:b.requestId,total:b.rows.length,created,skipped,archivedSkipped:0}};contactImports.unshift(receipt);}value={data:receipt.result};}else value={data:contactImports};
    }else if(path.endsWith('/security/keys')){
      if (req.method() === "POST") {
        const body = req.postDataJSON();
        const key = keys.find(item => item.id === body.id);
        if (body.action === "revoke_all") {
          keys = keys.map(item => ({ ...item, revoked_at: new Date().toISOString() }));
          value = { data: { count: keys.length } };
        } else if (body.action === "confirm_rotation") {
          const prior = keys.find(item => item.id === key.rotates_key_id);
          prior.revoked_at = new Date().toISOString();
          key.rotates_key_id = null;
          value = { data: { confirmed: true } };
        } else {
          const next = {
            id: crypto.randomUUID(), name: key?.name ?? body.name, prefix: "al_live_0123abcd",
            scopes: key?.scopes ?? body.scopes, expires_at: key?.expires_at ?? new Date(Date.now() + body.expiryDays*86400000).toISOString(),
            last_used_at: null, revoked_at: null, created_at: new Date().toISOString(),
            rotates_key_id: body.action === "stage_rotation" ? key.id : null,
          };
          keys = [next, ...keys];
          value = { data: { ...next, key: "al_live_ui-only-test-key" } };
        }
      } else value = { data: keys };
    }else if(path.endsWith('/account/legal')){if(req.method()==='POST')legalAccepted=true;value={data:{document:{version:'2026-11-17',sha256:'a'.repeat(64),url:'/legal/2026-11-17/villkor.html'},accepted:legalAccepted,acceptedAt:legalAccepted?'2026-11-16T12:00:00Z':null,history:legalAccepted?[{version:'2026-11-17',sha256:'a'.repeat(64),acceptedAt:'2026-11-16T12:00:00Z'}]:[]}};
    }else if(path.endsWith('/plan-preference')){if(req.method()==='POST'){const b=req.postDataJSON();planState={...planState,plan:b.plan,revision:planState.revision+1,updatedAt:new Date().toISOString()};}value={data:planState};
    }else if(path.endsWith('/team/invitations')){
      if(req.method()==='POST'){const b=req.postDataJSON();const i={id:'44444444-4444-4444-8444-444444444444',email:b.email,role:b.role,expires_at:new Date(Date.now()+86400000).toISOString()};invitations=[i];value={data:{id:i.id,expiresAt:i.expires_at,token:'a'.repeat(64)}};}else value={data:invitations};
    }else if(path.endsWith('/team/revoke')){invitations=invitations.map(i=>({...i,revoked_at:new Date().toISOString()}));value={data:{revoked:true}};}
    else if(path.endsWith('/status'))value={data:{workerFresh:false,signingConfigured:true,deliveries:{pending:2}}};
    else if (path.endsWith("/prepare"))
      value = { data: { envelope: { fields: [] } } };
    else if (path.endsWith("/deliveries")) value = { data: [] };
    else if (path.endsWith("/al_organizations")) {
      const o = {
        id: org,
        name: "Testföretaget",
        registration_number: "000000-0000",
      };
      value = req.headers()["accept"]?.includes("vnd.pgrst.object") ? o : [o];
    } else if (path.endsWith("/al_memberships"))
      value = [
        {
          organization_id: org,
          user_id: "22222222-2222-4222-8222-222222222222",
          role: "owner",
          active: true,
        },
      ];
    else if (path.endsWith("/al_list_workspace_contacts")) {
      const body = req.postDataJSON();
      const query = body.p_query.toLowerCase();
      const matches = contacts.filter(contact => {
        const scope = !contact.organization_id || contact.organization_id === body.p_org;
        const text = [contact.name, contact.email, contact.company].join(" ").toLowerCase();
        return scope && contact.archived === body.p_archived && text.includes(query);
      }).sort((a,b) => String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id)));
      const after = body.p_after_id ? matches.findIndex(contact => contact.id === body.p_after_id) + 1 : 0;
      value = matches.slice(after, after + body.p_limit);
    }
    else if (path.endsWith("/al_save_contact")) {
      const b = req.postDataJSON();
      value = {
        id: b.p_id ?? crypto.randomUUID(),
        name: b.p_name,
        email: b.p_email,
        company: b.p_company,
        version: 1,
        archived: false,
      };
      contacts = [value as Record<string, unknown>];
    } else if (path.endsWith("/al_usage_by_month"))
      value = {
        billing_model: "unconfigured",
        billing_enabled: false,
        counts: {},
      };
    else if (path.endsWith("/al_activity"))
      value = [
        {
          id: "event-1",
          kind: "organization.created",
          created_at: new Date().toISOString(),
          actor_id: null,
          metadata: {},
        },
      ];
    else if (path.endsWith("/al_workspace_agreement_overview")) {
      const body = req.postDataJSON();
      const items = envelopes.filter(item => item.organization_id === body.p_org);
      const count = (statuses: string[]) => items.filter(item => statuses.includes(String(item.status))).length;
      value = { total: items.length, draft:count(["draft"]), pending:count(["sent","in_progress"]),
        finalizing:count(["finalizing"]), completed:count(["completed"]) };
    } else if (path.endsWith("/al_list_workspace_agreements")) {
      const b = req.postDataJSON();
      const items = filterAgreements(envelopes as AgreementRow[], {
        organizationId:b.p_org, query:b.p_query, status:b.p_status ?? "", from:b.p_from ?? "", to:b.p_to ?? "", sort:b.p_sort,
      });
      const offset = b.p_after_id ? items.findIndex(item => item.id === b.p_after_id) + 1 : 0;
      value = items.slice(offset,offset+b.p_limit);
    } else if (path.endsWith("/al_envelopes")) {
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      const organizationId = url.searchParams.get("organization_id")?.replace(/^eq\./, "");
      const limit = Number(url.searchParams.get("limit") ?? 100);
      value = id ? envelopes.find(envelope => envelope.id === id) ?? null
        : filterAgreements(envelopes as AgreementRow[],{organizationId:organizationId ?? org,query:"",status:"",from:"",to:"",sort:"latest"}).slice(0,limit);
    }
    else if (path.endsWith("/al_recipients")) value = recipients;
    else if (path.endsWith("/al_templates")) value = templates;
    else if (path.endsWith("/al_request_template_scan")) value = "ready";
    else if (path.endsWith("/al_documents")) value = initialDocuments;
    else if (
      path.endsWith("/al_events") ||
      path.endsWith("/al_documents") ||
      path.endsWith("/al_api_keys")
    )
      value = [];
    else if (path.endsWith("/al_my_payment_status"))
      value = { model: "unconfigured", enabled: false };
    else if (path.endsWith("/al_capabilities"))
      value = ["bankid", "freja", "email_approval", "drawn_signature"].map(
        (method) => ({
          method,
          enabled: method === "email_approval",
          reason: "Verifiering återstår.",
        }),
      );
    else if (path.endsWith("/al_save_draft") || path.endsWith("/al_create_draft_once")) {
      const b = req.postDataJSON();
      value = {
        id: "33333333-3333-4333-8333-333333333333",
        organization_id: org,
        title: String(b.p_title).trim(),
        message: b.p_message ?? "",
        sequential: b.p_sequential ?? false,
        expires_days: b.p_expires_days ?? 14,
        status: "draft",
        generation: 1,
        updated_at: new Date().toISOString(),
      };
      envelopes = [value as Record<string, unknown>];
    } else if (path.endsWith("/al_add_recipient")) {
      const b = req.postDataJSON();
      value = {
        id: crypto.randomUUID(),
        name: b.p_name,
        email: b.p_email,
        method: b.p_method,
        position: b.p_position,
        status: "pending",
      };
      recipients.push(value as Record<string, unknown>);
    } else if (path.endsWith("/al_edit_recipient_checked")) {
      const b = req.postDataJSON();
      const r = recipients.find((r) => r.id === b.p_id)!;
      Object.assign(r, {
        name: b.p_name,
        email: b.p_email,
        method: b.p_method,
      });
      value = r;
    } else if (path.endsWith("/al_remove_recipient")) {
      const b = req.postDataJSON();
      recipients = recipients.filter((r) => r.id !== b.p_id);
      recipients.forEach((r, i) => (r.position = i + 1));
      value = { removed: b.p_id };
    } else if (path.endsWith("/al_reorder_recipients")) {
      const b = req.postDataJSON();
      recipients = b.p_ids.map((id: string, i: number) => ({
        ...recipients.find((r) => r.id === id),
        position: i + 1,
      }));
      value = b.p_ids;
    } else if (path.endsWith("/al_duplicate_draft")) {
      const b = req.postDataJSON();
      value = { ...envelopes[0], id: crypto.randomUUID(), title: b.p_title };
      envelopes.push(value as Record<string, unknown>);
    } else if (path.endsWith("/al_save_template")) {
      const b = req.postDataJSON();
      value = {
        id: crypto.randomUUID(),
        name: b.p_name,
        fields: b.p_fields,
        version: 1,
      };
      templates.push(value as Record<string, unknown>);
    } else if (path.endsWith("/api-keys"))
      value = {
        data: {
          id: crypto.randomUUID(),
          key: "al_live_ui-only-test-key",
          prefix: "al_live_ui",
        },
      };
    else if (path.includes("/auth/v1/user"))
      value = {
        id: "22222222-2222-4222-8222-222222222222",
        email: "test@example.invalid",
      };
    return route.fulfill({ status: 200, headers, body: JSON.stringify(value) });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Översikt" })).toBeVisible();
}
test("review saves a typed recipient and skips confirmation for free signing", async ({page})=>{
 await workspace(page);
 await page.route('**/rest/v1/rpc/al_capabilities',r=>r.fulfill({json:[{method:'email_approval',enabled:true}]}));
 await page.route('**/rest/v1/al_documents*',r=>r.fulfill({json:[{id:'doc',status:'ready',page_count:1,name:'test.pdf'}]}));
 await page.route('**/v1/envelopes/**/quote*',r=>r.fulfill({json:{data:{hash:'free',complimentary:true,totalOre:0,review:{
  title:'Direkt till granskning',message:'Granskat servermeddelande',sequential:false,expiresDays:14,
  documents:[{id:'doc',name:'test.pdf'}],recipients:[{id:'signer',name:'Testmottagare',email:'signer@example.invalid',method:'email_approval'}],fields:[],
 }}}}));
 await page.reload();
 await page.getByRole('button',{name:'Nytt avtal',exact:true}).click();
 await page.getByLabel('Avtalets namn').fill('Direkt till granskning');
 await page.getByRole('button',{name:'Skapa avtal',exact:true}).click();
 await page.getByRole('button',{name:'Till mottagare'}).click();
 await page.getByLabel('Namn',{exact:true}).fill('Testmottagare');
 await page.getByLabel('E-post',{exact:true}).fill('signer@example.invalid');
 await page.getByRole('button',{name:'Gå till granskning'}).click();
 await expect(page.getByText('signer@example.invalid',{exact:true})).toBeVisible();
 await expect(page.getByText('Signering ingår utan kostnad.')).toBeVisible();
 const review=page.getByRole('region',{name:'Utskicksunderlag'});
 await expect(review.getByText('Granskat servermeddelande')).toBeVisible();
 await expect(review.getByText(/signer@example\.invalid/)).toBeVisible();
 await expect(review.getByText('test.pdf')).toBeVisible();
 await expect(page.getByRole('button',{name:'Skicka för signering',exact:true})).toBeEnabled();
 await expect(page.getByLabel('Jag godkänner priset för detta utskick')).toHaveCount(0);
});

test("desktop workspace: draft, unavailable Freja, readiness block, fields, billing remains unconfigured", async ({
  page,
}) => {
  await workspace(page);
  await page.getByRole("button", { name: "Nytt avtal", exact: true }).click();
  await page.getByLabel("Avtalets namn").fill("Samarbetsavtal");
  await page.getByRole("button", { name: "Skapa avtal" }).click();
  await expect(
    page.getByRole("heading", { name: "Samarbetsavtal" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Till mottagare" }).click();
  await page.getByLabel("Namn", { exact: true }).fill("Testperson");
  await page
    .getByLabel("E-post", { exact: true })
    .fill("mottagare@example.invalid");
  await expect(page.locator('option[value="freja"]')).toHaveAttribute("disabled", "");
  await page.getByRole("button", { name: "Lägg till mottagare" }).click();
  await expect(page.locator(".method-label")).toHaveText("Godkännande via e-post");
  await page.getByRole("button", { name: /Granska & skicka/ }).click();
  await expect(
    page.getByRole("button", { name: "Skicka för signering" }),
  ).toBeDisabled();
  await expect(
    page.getByText("Lägg till minst en PDF."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await page.getByRole("button", { name: "Ny fältmall" }).click();
  await page.getByLabel("Mallnamn").fill("Kundavtal");
  await page.getByRole("button", { name: "Lägg till fält" }).click();
  await page.getByLabel("Etikett").fill("Kundens namn");
  await page.getByRole("button", { name: "Spara fältmall" }).click();
  await expect(page.getByText("Kundavtal", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Inställningar", exact: true })
    .click();
  await expect(
    page.getByText("Ingen betalning aktiverad", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Debitering startar efter en separat godkänd beställning.",
    ),
  ).toBeVisible();
});
test("responsive workspace has no horizontal page overflow and menu works", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspace(page);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.getByRole("button", { name: "Öppna meny" }).click();
  await page.getByRole("button", { name: "Avtal", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Alla avtal" })).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: ".verification/mobile-workspace.png",
    fullPage: true,
  });
});
test("login actions work at mobile width", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto("/login");
  const password = page.getByLabel("Lösenord", { exact: true });
  await password.fill("synthetic-password");
  await page.getByRole("button", { name: "Visa lösenord" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Dölj lösenord" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Glömt lösenordet?" }).click();
  await expect(page).toHaveURL(/\/login\?mode=reset$/);
  await expect(page.getByRole("heading", { name: "Återställ lösenord" })).toBeVisible();
  await page.getByRole("button", { name: "Tillbaka till inloggning" }).click();
  await page.getByRole("button", { name: "Skapa konto" }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(page.getByRole("heading", { name: "Skapa konto" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test("login page and invalid signer link never fabricate signed status", async ({
  page,
}) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Logga in" })).toBeVisible();
  await page.screenshot({ path: ".verification/login.png", fullPage: true });
  await page.goto("/s/invalid-token");
  await expect(
    page.getByRole("heading", { name: "Signeringslänken kan inte öppnas" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Försök öppna sidan igen. Kontakta avsändaren om länken fortfarande inte fungerar.",
    ),
  ).toBeVisible();
});
test("desktop empty state uses real counts and provides a primary action", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await workspace(page);
  await expect(page.getByText("Inga avtal ännu")).toBeVisible();
  await page.screenshot({
    path: ".verification/desktop-workspace.png",
    fullPage: true,
  });
});

test("workspace operations: contacts, team guard and usage without billing", async ({
  page,
}) => {
  await workspace(page);
  await page
    .getByRole("button", { name: "Företag & team", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Företagets arbetsyta" }),
  ).toBeVisible();
  await page.getByLabel("Namn", { exact: true }).fill("Kontakt Anna");
  await page.getByLabel("E-post", { exact: true }).fill("anna@example.invalid");
  await page.getByLabel("Företag", { exact: true }).fill("Annas AB");
  await page.getByRole("button", { name: "Spara kontakt" }).click();
  await expect(page.getByText("Kontakt Anna", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Team", exact: true }).click();
  await expect(page.getByText("Du", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Användning", exact: true }).click();
  await page.getByRole("button", { name: "Visa användning" }).click();
  await expect(page.getByText(/Antalen är inte en faktura/)).toBeVisible();
  await page.getByRole("tab", { name: "Aktivitetslogg", exact: true }).click();
  await expect(
    page.getByText("Företag skapat", { exact: true }),
  ).toBeVisible();
});

test("recipient editing, ordering, removal and draft copying refresh the editor", async ({
  page,
}) => {
  await workspace(page);
  await page.getByRole("button", { name: "Nytt avtal", exact: true }).click();
  await page.getByLabel("Avtalets namn").fill("Originalavtal");
  await page.getByRole("button", { name: "Skapa avtal" }).click();
  await page.getByRole("button", { name: "Till mottagare" }).click();
  for (const [name, email] of [
    ["Person Ett", "one@example.invalid"],
    ["Person Två", "two@example.invalid"],
  ]) {
    await page.getByLabel("Namn", { exact: true }).fill(name);
    await page.getByLabel("E-post", { exact: true }).fill(email);
    await page
      .getByRole("button", { name: "Lägg till mottagare", exact: true })
      .click();
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  }
  await page
    .getByRole("button", { name: "Flytta upp Person Två", exact: true })
    .click();
  const first = page.locator(".list-row").filter({ hasText: "Person Två" });
  await expect(first.locator(".recipient-number")).toHaveText("1");
  await first.getByRole("button", { name: "Redigera", exact: true }).click();
  await first.getByLabel("Namn", { exact: true }).fill("Redigerad Person");
  await expect(first.locator('option[value="freja"]')).toHaveAttribute("disabled", "");
  await page.getByRole("button", { name: "Gå till granskning" }).click();
  await expect(page.getByRole("alert")).toContainText("Spara eller stäng");
  await first.getByRole("button", { name: "Spara mottagare" }).click();
  await expect(
    page.getByText("Redigerad Person", { exact: true }),
  ).toBeVisible();
  await page
    .locator(".list-row")
    .filter({ hasText: "Person Ett" })
    .getByRole("button", { name: "Ta bort", exact: true })
    .click();
  await expect(page.getByText("Person Ett", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Kopiera till nytt utkast" }).click();
  await page.getByLabel("Nytt avtalsnamn").fill("Nytt kopierat avtal");
  await page.getByRole("button", { name: "Skapa kopia", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Nytt kopierat avtal", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Uppgifter/ }).click();
  await expect(page.getByLabel("Avtalets namn")).toHaveValue(
    "Nytt kopierat avtal",
  );
});

test("public recipient: document review and explicit approval, no account required", async ({
  page,
}) => {
  const { PDFDocument } = await import("pdf-lib");
  const { createHash } = await import("node:crypto");
  const pdf = await PDFDocument.create();
  pdf.addPage([595, 842]);
  pdf.addPage([595, 842]);
  const bytes = await pdf.save(),
    hash = createHash("sha256").update(bytes).digest("hex");
  let approved = false;
  await page.setViewportSize({ width: 390, height: 844 });
  const extraDocuments = Array.from({ length: 9 }, (_, i) => ({ id: `extra-doc-${i}`, name: `Extra bilaga ${i + 1}.pdf`, sha256: hash }));
  let documentAttempts = 0;
  let downloadAttempts = 0;
  let finalized = false;
  let waiting = true;
  const recipient = "11111111-1111-4111-8111-111111111111",
    documentId = "22222222-2222-4222-8222-222222222222",
    fieldId = "33333333-3333-4333-8333-333333333333";
  await page.route(
    "**/functions/v1/avtalslank-api/v1/signer/**",
    async (route) => {
      const path = new URL(route.request().url()).pathname,
        body = route.request().postDataJSON();
      const headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "authorization,content-type,apikey,x-client-info",
        "content-type": "application/json",
      };
      if (route.request().method() === "OPTIONS")
        return route.fulfill({ status: 204, headers });
      if (path.endsWith("/document") && ++documentAttempts === 1)
        return route.fulfill({ status: 500, headers, body: JSON.stringify({ error: { code: "REQUEST_FAILED" } }) });
      if (path.endsWith("/document"))
        return route.fulfill({
          status: 200,
          headers: { ...headers, "content-type": "application/pdf" },
          body: Buffer.from(bytes),
        });
      if (path.endsWith("/final")) {
        if (++downloadAttempts === 1) return route.fulfill({ status: 503, headers, json: { error: { code: "REQUEST_FAILED" } } });
        return route.fulfill({ status: 200, headers: { ...headers, "content-type": "application/pdf" }, body: Buffer.from(bytes) });
      }
      if (path.endsWith("/decide")) {
        expect(body.decision.identity).toEqual({name:"Anna Andersson",personalNumber:"199001010017"});
        expect(body.decision.consent).toBe(true);
        expect(body.decision.values[fieldId]).toBe("Anna Andersson");
        expect(body.decision.documentSetHash).toBe("a".repeat(64));
        approved = true;
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            data: { status: "signed", envelopeStatus: "finalizing" },
          }),
        });
      }
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: {
            title: "Kundavtal",
            message: "Läs igenom avtalet.",
            status: finalized ? "completed" : approved ? "finalizing" : "sent",
            snapshotHash: "a".repeat(64),
            expiresAt: "2099-01-01T00:00:00Z",
            waiting,
            recipient: {
              id: recipient,
              name: "Anna Andersson",
              method: "email_approval",
              status: approved ? "signed" : "pending",
            },
            fields: [
              {
                id: fieldId,
                label: "Ditt namn",
                type: "text",
                required: true,
                page: 0,
                documentId,
              },
              { id: "extra-field", label: "Ditt namn", type: "text", required: false, page: 1, documentId: "annex-doc" },
            ],
            documents: [
              { id: documentId, name: "kundavtal.pdf", sha256: hash },
              { id: "annex-doc", name: "bilaga.pdf", sha256: hash },
              ...extraDocuments,
            ],
          },
        }),
      });
    },
  );
  await page.goto("/s/#token=" + "f".repeat(64));
  await expect(
    page.getByRole("heading", { name: "Kundavtal", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Väntar på att en tidigare mottagare ska signera.")).toBeVisible();
  waiting = false;
  await expect(page.getByRole("button", { name: "Godkänn avtal", exact: true })).toBeDisabled({ timeout: 8000 });
  const openDocument = page.getByRole("button", { name: "Öppna dokument kundavtal.pdf" });
  await openDocument.click();
  await expect(page.locator(".list-row").getByRole("alert")).toContainText("kundavtal.pdf");
  await openDocument.press("Enter");
  await expect(page.locator(".list-row").getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Hämta kundavtal.pdf" })).toHaveAttribute("download", "kundavtal.pdf");
  await expect(page.getByText("Öppnat", { exact: true })).toBeVisible();
  const closePreview = page.getByRole("button", { name: "Stäng förhandsvisning av kundavtal.pdf" });
  await expect(closePreview).toBeFocused();
  await expect(closePreview).toBeInViewport();
  await closePreview.press("Enter");
  await expect(openDocument).toBeFocused();
  await page.getByRole("button", { name: "Öppna dokument bilaga.pdf" }).click();
  await expect(page.getByRole("button", { name: "Stäng förhandsvisning av bilaga.pdf" })).toBeFocused();
  await expect(page.locator(".list-row").filter({ hasText: "bilaga.pdf" }).getByText("Öppnat", { exact: true })).toBeVisible();
  await openDocument.press("Enter");
  await expect(closePreview).toBeFocused();
  expect(documentAttempts).toBe(3);
  for (const doc of extraDocuments) {
    await page.getByRole("button", { name: `Öppna dokument ${doc.name}`, exact: true }).click();
    await expect(page.getByRole("button", { name: `Stäng förhandsvisning av ${doc.name}`, exact: true })).toBeFocused();
    await expect(page.locator(".list-row").filter({ hasText: doc.name }).getByText("Öppnat", { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("group", { name: "bilaga.pdf" }).getByLabel("Ditt namn · bilaga.pdf · sida 2", { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "kundavtal.pdf" }).getByLabel("Ditt namn · kundavtal.pdf · sida 1 *", { exact: true })).toBeVisible();
  await page.getByLabel("Ditt namn · kundavtal.pdf · sida 1 *", { exact: true }).fill("Anna Andersson");
  await page.getByLabel("Fullständigt namn *",{exact:true}).fill("Anna Andersson");
  const identityField = page.getByLabel("Personnummer (ÅÅÅÅMMDDNNNN) *", { exact: true });
  await identityField.pressSequentially("1990 01 01 0017");
  await expect(identityField).toHaveValue("1990 01 01 0017");
  await identityField.fill("19900101-0018");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Godkänn avtal", exact: true }).click();
  await expect(identityField).toBeFocused();
  await expect(identityField).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("alert")).toHaveText("Ange ett giltigt personnummer med tolv siffror.");
  await identityField.fill("19900101-0017");
  await page
    .getByRole("button", { name: "Godkänn avtal", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Ditt godkännande är registrerat." }),
  ).toBeVisible();
  expect(approved).toBe(true);
  await expect(page.getByText("Slutdokumentet framställs.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Slutdokumentet framställs.", { exact: true })).toBeVisible();
  finalized = true;
  await page.reload();
  await expect(page.getByRole("heading",{name:"Avtalet är färdigt",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Hämta bevisarkiv",exact:true})).toBeEnabled();
  await expect(page.getByRole("button",{name:"Hämta signerat kundavtal.pdf",exact:true})).toBeEnabled();
  const finalDownload = page.getByRole("button", { name: "Hämta signerat kundavtal.pdf", exact: true });
  await finalDownload.click();
  await expect(page.getByRole("alert")).toBeVisible();
  const download = page.waitForEvent("download");
  await finalDownload.click();
  expect((await download).suggestedFilename()).toBe("kundavtal-signerat.pdf");
  const annexDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Hämta signerat bilaga.pdf", exact: true }).click();
  expect((await annexDownload).suggestedFilename()).toBe("bilaga-signerat.pdf");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.screenshot({
    path: ".verification/recipient-approved.png",
    fullPage: true,
  });
});
test("recipient retries an uncertain decline as the same decline", async ({ page }) => {
  const decisions: unknown[] = [];
  await page.route("**/functions/v1/avtalslank-api/v1/signer/**", async route => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
    };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (new URL(route.request().url()).pathname.endsWith("/decide")) {
      decisions.push(route.request().postDataJSON().decision);
      if (decisions.length === 1) return route.fulfill({ status: 503, headers, json: { error: { code: "REQUEST_FAILED" } } });
      return route.fulfill({ headers, json: { data: { status: "declined", envelopeStatus: "declined" } } });
    }
    return route.fulfill({ headers, json: { data: {
      title: "Testavtal", status: "sent", snapshotHash: "a".repeat(64), expiresAt: "2099-01-01T00:00:00Z",
      recipient: { name: "Testperson", status: "pending" }, documents: [], fields: [],
    } } });
  });

  await page.goto("/s/#token=" + "f".repeat(64));
  await page.getByRole("button", { name: "Neka avtalet", exact: true }).click();
  await page.getByLabel("Orsak (valfritt)").fill("Exempelorsak");
  await page.getByRole("button", { name: "Bekräfta att jag nekar avtalet" }).click();
  await expect(page.getByLabel("Orsak (valfritt)")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Godkänn avtal", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Försök registrera nekandet igen" }).click();
  await expect(page.getByRole("heading", { name: "Du har nekat avtalet.", exact: true })).toBeVisible();
  expect(decisions).toHaveLength(2);
  expect(decisions[0]).toMatchObject({ intent: "decline", reason: "Exempelorsak" });
  expect(decisions[1]).toEqual(decisions[0]);
});

test("recipient refreshes status after a decision already made in another tab", async ({ page }) => {
  const decisions: unknown[] = [];
  await page.route("**/functions/v1/avtalslank-api/v1/signer/**", async route => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type",
    };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (new URL(route.request().url()).pathname.endsWith("/decide")) {
      decisions.push(route.request().postDataJSON().decision);
      return route.fulfill({ status: 409, headers, json: { error: { code: "LINK_ALREADY_USED" } } });
    }
    return route.fulfill({ headers, json: { data: {
      title: "Testavtal", status: decisions.length ? "completed" : "sent", snapshotHash: "a".repeat(64), expiresAt: "2099-01-01T00:00:00Z",
      recipient: { name: "Testperson", status: decisions.length ? "signed" : "pending" }, documents: [], fields: [],
    } } });
  });

  await page.goto("/s/#token=" + "f".repeat(64));
  await page.getByRole("button", { name: "Neka avtalet", exact: true }).click();
  await page.getByLabel("Orsak (valfritt)").fill("Exempelorsak");
  await page.getByRole("button", { name: "Bekräfta att jag nekar avtalet" }).click();
  await expect(page.getByRole("heading", { name: "Ditt godkännande är registrerat.", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hämta bevisarkiv", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Godkänn avtal", exact: true })).toHaveCount(0);
  expect(decisions).toHaveLength(1);
});

test("recipient cannot approve before predecessor; link errors do not reveal agreement", async ({
  page,
}) => {
  await page.route(
    "**/functions/v1/avtalslank-api/v1/signer/**",
    async (route) => {
      const headers = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "authorization,content-type,apikey,x-client-info",
        "content-type": "application/json",
      };
      if (route.request().method() === "OPTIONS")
        return route.fulfill({ status: 204, headers });
      return route.fulfill({
        status: 400,
        headers,
        body: JSON.stringify({ error: { code: "INVALID_SIGNING_LINK" } }),
      });
    },
  );
  await page.goto("/s/" + "e".repeat(64));
  await expect(
    page.getByRole("heading", {
      name: "Signeringslänken kan inte öppnas",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Godkänn avtal", exact: true }),
  ).toHaveCount(0);
});

test("sender can recall a sent envelope through the connected API", async ({
  page,
}) => {
  await workspace(page);
  await page.route(
    `https://${ref}.supabase.co/rest/v1/rpc/al_capabilities`,
    (route) =>
      route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "authorization,content-type,apikey,x-client-info",
          "content-type": "application/json",
        },
        body: JSON.stringify(
          ["bankid", "freja", "email_approval", "drawn_signature"].map(
            (method) => ({
              method,
              enabled: method === "email_approval",
              reason: null,
            }),
          ),
        ),
      }),
  );
  await page.route(
    `https://${ref}.supabase.co/rest/v1/al_documents*`,
    (route) =>
      route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "authorization,content-type,apikey,x-client-info",
          "content-type": "application/json",
        },
        body: JSON.stringify([
          {
            id: "44444444-4444-4444-8444-444444444444",
            name: "contract.pdf",
            status: "ready",
            page_count: 1,
            storage_path: "synthetic/path",
            sha256: "a".repeat(64),
            byte_size: 1000,
          },
        ]),
      }),
  );
  await page.route('**/functions/v1/avtalslank-api/v1/envelopes/**/quote*',r=>r.fulfill({json:{data:{hash:'test-price-hash',documents:1,signers:1,unitOre:1000,totalOre:1000}}}));
  let recalled = false;
  await page.route(
    "**/functions/v1/avtalslank-api/v1/envelopes/**/send*",
    (route) =>
      route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "authorization,content-type,apikey,x-client-info",
          "content-type": "application/json",
        },
        body: JSON.stringify({ data: { status: "sent" } }),
      }),
  );
  await page.route(
    "**/functions/v1/avtalslank-api/v1/envelopes/**/cancel*",
    (route) => {
      recalled = true;
      return route.fulfill({
        status: 200,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "authorization,content-type,apikey,x-client-info",
          "content-type": "application/json",
        },
        body: JSON.stringify({ data: { status: "cancelled" } }),
      });
    },
  );
  await page.reload();
  await page.getByRole("button", { name: "Nytt avtal", exact: true }).click();
  await page.getByLabel("Avtalets namn").fill("Återkallat testavtal");
  await page.getByRole("button", { name: "Skapa avtal" }).click();
  await page.getByRole("button", { name: "Till mottagare" }).click();
  await page.getByLabel("Namn", { exact: true }).fill("Testperson");
  await page
    .getByLabel("E-post", { exact: true })
    .fill("person@example.invalid");
  await page
    .getByLabel("Signeringsmetod", { exact: true })
    .selectOption("email_approval");
  await page
    .getByRole("button", { name: "Lägg till mottagare", exact: true })
    .click();
  await page.getByRole("button", { name: /Granska & skicka/ }).click();
  await expect(page.getByRole('button',{name:'Skicka för signering',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Hämta aktuellt signeringspris'}).click();
  await page.getByLabel('Jag godkänner priset för detta utskick').check();
  await expect(
    page.getByRole("button", { name: "Skicka för signering", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Skicka för signering", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Återkalla utskick", exact: true }),
  ).toBeEnabled();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Återkalla utskick", exact: true })
    .click();
  await expect(page.getByText("Avbrutet", { exact: true })).toBeVisible();
  expect(recalled).toBe(true);
});
test('team invitation creates fragment-only link and revokes without email claim',async({page})=>{
 await workspace(page);await page.getByRole('button',{name:'Företag & team',exact:true}).click();await page.getByRole('tab',{name:'Team',exact:true}).click();
 await page.getByLabel('E-post för inbjudan').fill('new@example.invalid');await page.getByRole('button',{name:'Skapa inbjudningslänk'}).click();
 await expect(page.getByLabel('Inbjudningslänk – visas bara nu')).toHaveValue(/\/join\/#token=a{64}$/);
 await page.getByRole('button',{name:'Återkalla inbjudan'}).click();await expect(page.getByText('Återkallad',{exact:true})).toBeVisible();
});
test('invitation landing keeps token out of request URL and submits only on acceptance',async({page})=>{
 await workspace(page);let accepted=false;
 await page.route('**/functions/v1/avtalslank-api/v1/team/accept',route=>{const b=route.request().postDataJSON();expect(b.token).toBe('b'.repeat(64));accepted=true;return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:{code:'INVALID_INVITATION'}})});});
 await page.goto('/join/#token='+'b'.repeat(64));await expect(page.getByRole('heading',{name:'Inbjudan till Avtalslänk'})).toBeVisible();expect(accepted).toBe(false);
 await page.getByRole('button',{name:'Acceptera inbjudan'}).click();await expect(page.getByRole('alert')).toContainText('annan verifierad e-postadress');expect(accepted).toBe(true);
});
test("my account opens settings and only the separate action signs out", async ({ page }) => {
  await workspace(page);
  let logoutRequests = 0;
  await page.route("**/auth/v1/logout?scope=local", route => {
    logoutRequests++;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/app");
  await page.getByRole("button", { name: /Mitt konto/ }).click();
  await expect(page.getByRole("heading", { name: "Inställningar", exact: true })).toBeVisible();
  expect(logoutRequests).toBe(0);
  await page.getByRole("button", { name: "Logga ut", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Logga in", exact: true })).toBeVisible();
  expect(logoutRequests).toBe(1);
});

test('account reauthentication, password confirmation and global signout use Auth endpoints',async({page})=>{
 await workspace(page);let reauth=false,changed=false,global=false;
 await page.route('**/auth/v1/reauthenticate',route=>{reauth=true;return route.fulfill({status:200,contentType:'application/json',body:'{}'});});
 await page.route('**/auth/v1/user',route=>{if(route.request().method()==='PUT'){const b=route.request().postDataJSON();expect(b.nonce).toBe('123456');expect(b.password).toBe('strong-test-password');changed=true;}return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:'22222222-2222-4222-8222-222222222222',email:'test@example.invalid'})});});
 await page.route('**/auth/v1/logout?scope=global',route=>{global=true;return route.fulfill({status:204});});
 await page.getByRole('button',{name:'Inställningar',exact:true}).click();await page.getByRole('button',{name:'Skicka verifieringskod',exact:true}).click();
 await expect(page.getByLabel('Verifieringskod från e-post')).toBeVisible();expect(reauth).toBe(true);await page.getByLabel('Verifieringskod från e-post').fill('123456');await page.getByLabel('Nytt lösenord',{exact:true}).fill('strong-test-password');await page.getByLabel('Bekräfta nytt lösenord').fill('different-password');await page.getByRole('button',{name:'Spara nytt lösenord'}).click();await expect(page.getByRole('alert')).toContainText('stämmer inte');expect(changed).toBe(false);
 await page.getByLabel('Bekräfta nytt lösenord').fill('strong-test-password');await page.getByRole('button',{name:'Spara nytt lösenord'}).click();await expect(page.getByRole('status')).toContainText('Lösenordet är ändrat');expect(changed).toBe(true);
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Logga ut från alla enheter'}).click();await expect(page.getByRole('heading',{name:'Logga in',exact:true})).toBeVisible();expect(global).toBe(true);expect(await page.evaluate(ref=>localStorage.getItem(`sb-${ref}-auth-token`),ref)).toBeNull();
});
test('status filtering and operational health do not claim signing readiness',async({page})=>{
 await workspace(page);await page.route("**/v1/status?**", route => route.fulfill({ json: { data: { workerFresh: false, signingConfigured: false, deliveries: {} } } }));await page.getByRole('button',{name:'Nytt avtal',exact:true}).click();await page.getByLabel('Avtalets namn').fill('Filteravtal');await page.getByRole('button',{name:'Skapa avtal'}).click();await page.getByRole('button',{name:'Avtal',exact:true}).click();
 await expect(page.getByRole('button',{name:'Öppna Filteravtal',exact:true})).toBeVisible();await page.getByLabel('Filtrera avtal efter status',{exact:true}).selectOption('completed');await expect(page.getByRole('button',{name:'Öppna Filteravtal',exact:true})).toHaveCount(0);await page.getByLabel('Filtrera avtal efter status',{exact:true}).selectOption('draft');await expect(page.getByRole('button',{name:'Öppna Filteravtal',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Inställningar',exact:true}).click();await expect(page.getByText('Dokumenthantering: Kontakta support')).toBeVisible();await expect(page.getByText('Signeringsutskick: Kontakta support')).toBeVisible();
});
test('sender reminder shows queue acceptance and cooldown errors',async({page})=>{
 const envelopeId='33333333-3333-4333-8333-333333333333',recipientId='55555555-5555-4555-8555-555555555555';
 await workspace(page,[{id:envelopeId,organization_id:org,title:'Pågående avtal',status:'sent',generation:1,sequential:false,expires_days:14,updated_at:new Date().toISOString()}],[{id:recipientId,name:'Testmottagare',email:'recipient@example.invalid',method:'email_approval',position:1,status:'pending'}]);
 let count=0;await page.route('**/envelopes/'+envelopeId+'/remind',route=>{expect(route.request().postDataJSON()).toMatchObject({organizationId:org,recipientId});count++;return route.fulfill({status:count===1?200:400,contentType:'application/json',body:JSON.stringify(count===1?{data:{queued:true,count:1}}:{error:{code:'REMINDER_COOLDOWN'}})});});
 await page.getByRole('button',{name:'Öppna Pågående avtal',exact:true}).click();await page.getByRole('button',{name:/Mottagare & metod/}).click();await page.getByRole('button',{name:'Skicka påminnelse'}).click();await expect(page.getByRole('status')).toContainText('utskickskön');await page.getByRole('button',{name:'Skicka påminnelse'}).click();await expect(page.getByRole('alert')).toContainText('30 minuter');
});
test('workspace onboarding derives real counts, filters and exports only visible own-company agreements',async({page})=>{
 const rows=[{id:'33333333-3333-4333-8333-333333333331',organization_id:org,title:'Zebra',status:'draft',generation:1,updated_at:'2026-11-15T23:30:00Z'},{id:'33333333-3333-4333-8333-333333333332',organization_id:org,title:'Alfa',status:'completed',generation:1,updated_at:'2026-11-14T10:00:00Z'},{id:'33333333-3333-4333-8333-333333333333',organization_id:'99999999-9999-4999-8999-999999999999',title:'Hemligt',status:'draft',generation:1,updated_at:'2026-11-16T10:00:00Z'}];
 await workspace(page,rows);await expect(page.getByText('1 av 3 förberedelser klara',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Öppna första utkastet',exact:true}).click();await expect(page.getByRole('button',{name:'Öppna Hemligt',exact:true})).toHaveCount(0);await page.getByLabel('Sortera avtal').selectOption('title');await expect(page.locator('tbody .file-title').first()).toContainText('Alfa');await page.getByLabel('Uppdaterad från').fill('2026-11-16');await page.getByLabel('Uppdaterad till').fill('2026-11-16');await expect(page.getByRole('button',{name:'Öppna Alfa',exact:true})).toHaveCount(0);
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Exportera visade avtal (CSV)',exact:true}).click();const download=await pending;const path=await download.path();const {readFile}=await import('node:fs/promises');const csv=await readFile(path!,'utf8');expect(csv).toContain('Zebra');expect(csv).not.toContain('Alfa');expect(csv).not.toContain('Hemligt');
 await page.getByLabel('Uppdaterad till').fill('2026-11-14');await expect(page.getByRole('alert')).toContainText('Fråndatum');await expect(page.getByText('Inga avtal matchar filtren.',{exact:false})).toHaveCount(0);await expect(page.getByRole('button',{name:'Exportera visade avtal (CSV)',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Rensa filter'}).click();await expect(page.getByRole('button',{name:'Öppna Alfa',exact:true})).toBeVisible();await page.setViewportSize({width:390,height:844});await expect(page.getByText('Uppdaterat 16 nov. 2026',{exact:true})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('unsaved draft changes block navigation until confirmed and Ctrl+S saves through the existing command',async({page})=>{
 await workspace(page);await page.getByRole('button',{name:'Nytt avtal',exact:true}).click();await page.getByLabel('Avtalets namn').fill('Skyddat utkast');await page.getByRole('button',{name:'Skapa avtal'}).click();await page.getByRole('button',{name:/Uppgifter/}).click();await page.getByLabel('Avtalets namn').fill('  Ändrat utkast  ');await expect(page.getByRole('status')).toContainText('Osparade ändringar');page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'Avtal',exact:true}).click();await expect(page.getByRole('heading',{name:'Skyddat utkast',exact:true})).toBeVisible();await page.keyboard.press('Control+s');await expect(page.getByRole('heading',{name:'Ändrat utkast',exact:true})).toBeVisible();await expect(page.getByRole('status')).toContainText('Ändringarna är sparade');await page.getByRole('button',{name:'Avtal',exact:true}).click();await expect(page.getByRole('button',{name:'Öppna Ändrat utkast',exact:true})).toBeVisible();
});
test('activity filtering searches localized and technical event names without claiming a complete archive',async({page})=>{
 await workspace(page);await page.getByRole('button',{name:'Företag & team',exact:true}).click();await page.getByRole('tab',{name:'Aktivitetslogg',exact:true}).click();await expect(page.getByText('Företag skapat',{exact:true})).toBeVisible();await page.getByLabel('Sök i visade händelser').fill('ingen match');await expect(page.getByRole('status')).toContainText('Inga visade händelser');await page.getByLabel('Sök i visade händelser').fill('organization.created');await expect(page.getByText('Företag skapat',{exact:true})).toBeVisible();
});
test('invalid upload gives a specific PDF error and resets the upload state for retry',async({page})=>{
 await workspace(page);await page.getByRole('button',{name:'Nytt avtal',exact:true}).click();await page.getByLabel('Avtalets namn').fill('PDF-kontroll');await page.getByRole('button',{name:'Skapa avtal'}).click();const upload=page.getByLabel('Ladda upp PDF');await expect(upload).toBeEnabled();await upload.setInputFiles({name:'invalid.pdf',mimeType:'application/pdf',buffer:Buffer.from('not a pdf')});await expect(page.getByRole('alert')).toContainText('giltig PDF-fil');await expect(page.getByText('Välj en PDF att ladda upp',{exact:true})).toBeVisible();await expect(upload).toBeEnabled();
});

test('a lost document registration response can be retried without uploading the PDF again',async({page})=>{
  await workspace(page);
  const {PDFDocument}=await import('pdf-lib');
  const pdf=await PDFDocument.create();
  pdf.addPage();
  let uploads=0;
  let registration: Record<string,unknown> | undefined;
  await page.route('**/storage/v1/object/al-documents/**',route=>{
    uploads++;
    return route.fulfill({json:{Key:'synthetic-upload'}});
  });
  await page.route('**/rest/v1/rpc/al_register_document',route=>{
    const body=route.request().postDataJSON();
    if(!registration){
      registration=body;
      return route.abort();
    }
    expect(body).toEqual(registration);
    return route.fulfill({json:{
      id:body.p_id,name:body.p_name,byte_size:body.p_byte_size,status:'pending_scan',
    }});
  });
  await page.getByRole('button',{name:'Nytt avtal',exact:true}).click();
  await page.getByLabel('Avtalets namn').fill('Återupptagbart dokument');
  await page.getByRole('button',{name:'Skapa avtal',exact:true}).click();
  await page.getByLabel('Ladda upp PDF').setInputFiles({
    name:'syntetiskt.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save()),
  });
  await page.getByRole('button',{name:'Försök spara dokumentet igen'}).click();
  await expect(page.getByText('syntetiskt.pdf',{exact:true})).toBeVisible();
  expect(uploads).toBe(1);
});

test('a technical document failure can be requeued without replacing the PDF',async({page})=>{
  await workspace(page);
  const technical={id:'technical-document',name:'tekniskt-fel.pdf',byte_size:500,status:'rejected',scan_report:null};
  const rejected={id:'rejected-document',name:'avvisad.pdf',byte_size:500,status:'rejected',scan_report:{pdf:'FAIL'}};
  let current=technical;
  await page.route('**/rest/v1/al_documents*',route=>route.fulfill({json:[current,rejected]}));
  await page.route('**/rest/v1/rpc/al_retry_document_scan',route=>{
    expect(route.request().postDataJSON().p_id).toBe(technical.id);
    current={...technical,status:'pending_scan'};
    return route.fulfill({json:current});
  });
  await page.getByRole('button',{name:'Nytt avtal',exact:true}).click();
  await page.getByLabel('Avtalets namn').fill('Kontrollera igen');
  await page.getByRole('button',{name:'Skapa avtal',exact:true}).click();
  const technicalRow=page.locator('.list-row').filter({hasText:technical.name});
  const rejectedRow=page.locator('.list-row').filter({hasText:rejected.name});
  await expect(rejectedRow).toContainText('Dokumentet kunde inte godkännas');
  await expect(rejectedRow.getByRole('button',{name:'Försök kontrollera PDF igen'})).toHaveCount(0);
  await technicalRow.getByRole('button',{name:'Försök kontrollera PDF igen'}).click();
  await expect(technicalRow).toContainText('Väntar på dokumentkontroll');
});

test('key creation, filtering, planned rotation and bulk revocation',async({page})=>{
 await workspace(page);await page.getByRole('button',{name:'API & integration',exact:true}).click();
 await expect(page.getByRole('button',{name:'Återkalla alla nycklar',exact:true})).toBeEnabled();
 await page.getByLabel('Nyckelnamn').fill('Lagersystem');await page.getByLabel('Giltighetstid').selectOption('30');await page.getByRole('button',{name:'Skapa API-nyckel',exact:true}).click();
 await expect(page.getByText('al_live_ui-only-test-key',{exact:true})).toBeVisible();await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'.verification/security-keys-desktop.png',fullPage:true,animations:'disabled'});await page.setViewportSize({width:390,height:844});await expect.poll(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'.verification/security-keys-mobile.png',fullPage:true,animations:'disabled'});await page.setViewportSize({width:1280,height:900});await page.getByRole('button',{name:'Jag har sparat nyckeln'}).click();await expect(page.getByText('al_live_ui-only-test-key',{exact:true})).toHaveCount(0);
 await page.getByLabel('Sök nyckel').fill('saknas');await expect(page.getByRole('button',{name:'Förbered nyckelbyte',exact:true})).toHaveCount(0);await page.getByLabel('Sök nyckel').fill('Lager');
 await page.getByRole('button',{name:'Förbered nyckelbyte',exact:true}).click();await expect(page.getByText('al_live_ui-only-test-key',{exact:true})).toBeVisible();await page.reload();await page.getByRole('button',{name:'API & integration',exact:true}).click();await expect(page.getByText('al_live_ui-only-test-key',{exact:true})).toHaveCount(0);page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Bekräfta nyckelbyte',exact:true}).click();await page.getByLabel('Nyckelstatus').selectOption('revoked');await expect(page.locator('.list-row small').filter({hasText:'Återkallad'})).toBeVisible();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Återkalla alla nycklar',exact:true}).click();await page.getByLabel('Nyckelstatus').selectOption('active');await expect(page.getByRole('button',{name:'Förbered nyckelbyte',exact:true})).toHaveCount(0);
});
test('terms acceptance is explicit, versioned and separate from plan interest and payment',async({page})=>{
 let legalPosts=0,planPosts=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/account/legal'))legalPosts++;if(r.method()==='POST'&&r.url().includes('/plan-preference'))planPosts++;});
 await workspace(page);await page.getByRole('button',{name:'Inställningar',exact:true}).click();await expect(page.getByRole('button',{name:'Acceptera kontovillkor'})).toBeDisabled();expect(legalPosts).toBe(0);
 await expect(page.getByRole('link',{name:'Läs kontovillkor, version 2026-11-17'})).toHaveAttribute('href','/legal/2026-11-17/villkor.html');await page.getByLabel('Jag accepterar kontovillkoren för mitt konto.').check();await page.getByRole('button',{name:'Acceptera kontovillkor'}).click();await expect(page.getByText(/^Accepterade /)).toBeVisible();expect(legalPosts).toBe(1);
 await page.getByText('Historik över accepterade villkor',{exact:true}).click();await expect(page.getByText('SHA-256:',{exact:false})).toBeVisible();await page.getByLabel('Upplägg',{exact:true}).selectOption('api');await page.getByRole('button',{name:'Spara planintresse'}).click();await expect(page.getByText('Senast sparat',{exact:false})).toBeVisible();expect(planPosts).toBe(1);await expect(page.getByText('Ingen betalning aktiverad',{exact:true})).toBeVisible();
 await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'.verification/account-controls.png',fullPage:true,animations:'disabled'});
});
test('webhook secret replacement requires disabled connection and remains a one-time display',async({page})=>{
 await workspace(page);let active=true,blocked=true;
 await page.route(`https://${ref}.supabase.co/rest/v1/al_webhook_endpoints*`,r=>r.fulfill({json:[{id:'55555555-5555-4555-8555-555555555555',url:'https://example.com/customer-hook',active}]}));
 await page.route(`https://${ref}.supabase.co/functions/v1/avtalslank-api/v1/webhooks`,r=>{active=r.request().postDataJSON().active;return r.fulfill({json:{data:{id:'55555555-5555-4555-8555-555555555555'}}});});
 await page.route(`https://${ref}.supabase.co/functions/v1/avtalslank-api/v1/security/webhook-rotate`,r=>blocked?r.fulfill({status:400,json:{error:{code:'WEBHOOK_DELIVERIES_PENDING',message:'WEBHOOK_DELIVERIES_PENDING'}}}):r.fulfill({json:{data:{rotated:true,secret:'b'.repeat(64)}}}));
 await page.getByRole('button',{name:'API & integration',exact:true}).click();await expect(page.getByRole('button',{name:'Byt hemlighet',exact:true})).toHaveCount(0);await page.getByRole('button',{name:'Stäng av',exact:true}).click();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Byt hemlighet',exact:true}).click();await expect(page.getByRole('alert')).toContainText('pågående eller osäkra leveranser');
 blocked=false;page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Byt hemlighet',exact:true}).click();await expect(page.getByText('b'.repeat(64),{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Aktivera',exact:true})).toBeVisible();await page.getByRole('button',{name:'Jag har sparat hemligheten'}).click();await expect(page.getByText('b'.repeat(64),{exact:true})).toHaveCount(0);expect(active).toBe(false);
});

const editorEnvelopeId='aaaa1111-1111-4111-8111-111111111111',editorRecipientId='bbbb2222-2222-4222-8222-222222222222',editorDocId='cccc3333-3333-4333-8333-333333333333';
const editorTemplate={id:'dddd4444-4444-4444-8444-444444444444',name:'Kunduppgifter',version:3,fields:[{id:'source-field',label:'Kundnamn',type:'text',recipientRole:'Kund',required:false,page:0,x:0.1,y:0.2,width:0.3,height:0.05}]};
async function editorWorkspace(page:Page){
 const envelope={id:editorEnvelopeId,organization_id:org,title:'Mallavtal',message:'',status:'draft',generation:1,sequential:false,expires_days:14,updated_at:new Date().toISOString()};let saved:any[]=[];let generation=1;
 const doc={id:editorDocId,name:'avtal.pdf',status:'ready',page_count:2,storage_path:org+'/'+editorEnvelopeId+'/'+editorDocId+'/original.pdf',byte_size:100};
 await workspace(page,[envelope],[{id:editorRecipientId,name:'Mottagaren',email:'recipient@example.invalid',method:'email_approval',position:1,status:'pending'}],[editorTemplate],[doc]);
 await page.route('**/v1/envelopes/'+editorEnvelopeId+'/prepare*',r=>r.fulfill({json:{data:{envelope:{...envelope,generation,fields:saved}}}}));
 await page.route('**/v1/envelopes/'+editorEnvelopeId+'/fields*',r=>{const b=r.request().postDataJSON();expect(b.generation).toBe(generation);saved=b.fields;generation++;return r.fulfill({json:{data:{...envelope,generation,fields:saved}}});});
 const {PDFDocument}=await import('pdf-lib');const pdf=await PDFDocument.create();pdf.addPage([600,800]);pdf.addPage([600,800]);const bytes=Buffer.from(await pdf.save());await page.route('**/storage/v1/object/al-documents/**',r=>r.fulfill({contentType:'application/pdf',body:bytes}));
 await page.getByRole('button',{name:'Öppna Mallavtal',exact:true}).click();await page.getByRole('button',{name:/Uppgifter/}).click();return{saved:()=>saved};
}
test("new fields can be placed on the second page of a rendered PDF", async ({ page }) => {
  const state = await editorWorkspace(page);
  await page.getByLabel("PDF-sida", { exact: true }).selectOption("1");
  const canvas = page.getByLabel("PDF-sida 2", { exact: true });
  await expect(canvas).toBeVisible();
  await page.getByRole("button", { name: "Lägg till dokumentfält" }).click();
  await expect(page.getByLabel("Fält att placera")).not.toHaveValue("");
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width * 0.25, y: box.height * 0.6 } });
  await page.getByRole("button", { name: "Spara dokumentfält", exact: true }).click();
  await expect.poll(() => state.saved().length).toBe(1);
  expect(state.saved()[0]).toMatchObject({ page: 1, documentId: editorDocId, recipientId: editorRecipientId });
  expect(state.saved()[0].x).toBeCloseTo(0.25, 2);
  expect(state.saved()[0].y).toBeCloseTo(0.6, 2);
});

test("PDF template fields are placed, filled and exported in the agreement PDF", async ({page})=>{
 await workspace(page);
 let stored:any, uploaded:Buffer|undefined;
 const pdfLib=await import('pdf-lib');
 const original=await pdfLib.PDFDocument.create();
 original.addPage([600,800]);
 const bytes=Buffer.from(await original.save());
 await page.route('**/storage/v1/object/al-documents/**',r=>{
  if(r.request().method()==='GET')return r.fulfill({contentType:'application/pdf',body:bytes});
  if(r.request().url().includes('/templates/'))return r.fulfill({json:{Key:'synthetic-template'}});
  uploaded=r.request().postDataBuffer()??undefined;
  return r.fulfill({json:{Key:'synthetic-agreement'}});
 });
 await page.route('**/rest/v1/rpc/al_save_pdf_template',r=>{
  const body=r.request().postDataJSON();
  expect(body.p_fields[0]).toMatchObject({label:'Förnamn',recipientRole:'Avsändare',page:0});
  expect(body.p_fields[0].x).toBeCloseTo(0.3,2);
  stored={id:'pdf-template',version:1,name:body.p_name,fields:body.p_fields,pdf_path:body.p_path};
  return r.fulfill({json:stored});
 });
 await page.route('**/rest/v1/al_templates*',r=>r.fulfill({json:stored?[stored]:[]}));
 await page.getByRole('button',{name:'Mallar',exact:true}).click();
 await page.getByRole('button',{name:'Ny PDF-mall'}).click();
 await page.getByLabel('Mallens PDF',{exact:true}).setInputFiles({name:'Kundmall.pdf',mimeType:'application/pdf',buffer:bytes});
 const canvas=page.getByLabel('PDF-sida 1',{exact:true});
 await expect(canvas).toBeVisible();
 await page.getByRole('button',{name:'Lägg till fält',exact:true}).click();
 await page.getByLabel('Fältnamn',{exact:true}).fill('Förnamn');
 const bounds=(await canvas.boundingBox())!;
 await canvas.click({position:{x:bounds.width*0.3,y:bounds.height*0.4}});
 await page.getByRole('button',{name:'Spara PDF-mall'}).click();
 await page.getByRole('button',{name:'Använd mall'}).click();
 await page.getByLabel('Förnamn · sida 1',{exact:true}).fill('Anna');
 await expect(page.locator('.placed-field')).toHaveText('Anna');
 await page.getByRole('button',{name:'Skapa avtal med ifylld PDF'}).click();
 await expect(page.getByRole('heading',{name:'Kundmall',exact:true})).toBeVisible();
 expect(uploaded).toBeDefined();
 const start=uploaded!.indexOf('%PDF');
 const end=uploaded!.lastIndexOf('%%EOF');
 const filled=await pdfLib.PDFDocument.load(uploaded!.subarray(start,end+5));
 expect(filled.context.enumerateIndirectObjects().some(([,object])=>object instanceof pdfLib.PDFRawStream&&Buffer.from(pdfLib.decodePDFRawStream(object).decode()).toString().includes('416E6E61'))).toBeTruthy();
});

test('template search and editor persist roles, required flags and page geometry',async({page})=>{
 await workspace(page,[],[],[editorTemplate,{...editorTemplate,id:'eeee5555-5555-4555-8555-555555555555',name:'Årsuppgifter',version:1}]);await page.getByRole('button',{name:'Mallar',exact:true}).click();await page.getByLabel('Sök mall').fill('finns inte');await expect(page.getByText('Inga mallar matchar sökningen.')).toBeVisible();await page.getByLabel('Sök mall').fill('Kunduppgifter');await expect(page.locator('.template-row')).toHaveCount(1);await page.getByLabel('Sortera mallar').selectOption('version');await page.locator('.template-row').click();
 const dialog=page.getByRole('dialog',{name:'Redigera fältmall'});await dialog.getByLabel('Mottagarroll för fält 1').fill('Firmatecknare');await dialog.getByLabel('Obligatoriskt fält').check();await dialog.getByLabel('Sida',{exact:true}).fill('2');await dialog.getByLabel('x för mallfält 1').fill('25');
 await dialog.evaluate(el=>el.scrollTop=0);await page.screenshot({path:'.verification/template-editor-desktop.png',animations:'disabled'});await page.setViewportSize({width:390,height:844});expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await dialog.evaluate(el=>el.scrollTop=0);await page.screenshot({path:'.verification/template-editor-mobile.png',animations:'disabled'});
 let payload:any;page.on('request',r=>{if(r.url().endsWith('/al_save_template'))payload=r.postDataJSON();});await dialog.getByRole('button',{name:'Spara fältmall',exact:true}).click();await expect(dialog).toHaveCount(0);expect(payload.p_fields[0]).toMatchObject({recipientRole:'Firmatecknare',required:true,page:1,x:0.25});expect(payload.p_version).toBe(3);
});
test('template application requires role mapping, preserves changes until saved and submits the actual copied fields',async({page})=>{
 const state=await editorWorkspace(page);await page.getByLabel('Fältmall att använda').selectOption(editorTemplate.id);await page.getByLabel('Mallens måldokument').selectOption(editorDocId);await expect(page.getByRole('button',{name:'Lägg in mallens fält'})).toBeDisabled();await expect(page.getByText('Koppla rollen Kund till en mottagare för att lägga in fälten.')).toBeVisible();await page.getByLabel('Mottagare för Kund').selectOption(editorRecipientId);await page.getByRole('button',{name:'Lägg in mallens fält'}).click();await expect(page.getByRole('button',{name:'Spara och granska'})).toBeDisabled();
 page.once('dialog',d=>d.dismiss());await page.locator('.steps button').nth(0).click();await expect(page.getByRole('button',{name:'Spara dokumentfält',exact:true})).toBeVisible();await page.getByRole('button',{name:'Spara dokumentfält',exact:true}).click();await expect(page.getByRole('button',{name:'Spara och granska'})).toBeEnabled();expect(state.saved()).toHaveLength(1);expect(state.saved()[0]).toMatchObject({documentId:editorDocId,recipientId:editorRecipientId,label:'Kundnamn',required:false});expect(state.saved()[0].id).not.toBe('source-field');
 await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'.verification/template-application.png',fullPage:true,animations:'disabled'});await page.setViewportSize({width:390,height:844});await expect.poll(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'.verification/template-application-mobile.png',fullPage:true,animations:'disabled'});
});
test('selected canvas field supports keyboard placement and copies with new ID while preserving the first field',async({page})=>{
 const state=await editorWorkspace(page);await page.getByLabel('Fältmall att använda').selectOption(editorTemplate.id);await page.getByLabel('Mallens måldokument').selectOption(editorDocId);await page.getByLabel('Mottagare för Kund').selectOption(editorRecipientId);await page.getByRole('button',{name:'Lägg in mallens fält'}).click();await page.getByRole('button',{name:'Kopiera dokumentfält',exact:true}).click();await page.getByLabel('Dokument att förhandsvisa',{exact:false}).selectOption(editorDocId);const select=page.getByLabel('Fält att placera');await expect(select.locator('option')).toHaveCount(3);const second=await select.locator('option').nth(2).getAttribute('value');await select.selectOption(second!);await expect(page.getByLabel('PDF-sida 1',{exact:true})).toBeVisible();await page.getByRole('group',{name:'Positionsyta för valt fält'}).press('ArrowRight');await page.getByRole('button',{name:'Spara dokumentfält',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Dokumentfälten är sparade.'})).toBeVisible();
 expect(state.saved()).toHaveLength(2);expect(state.saved()[0].x).toBe(0.1);expect(state.saved()[1].x).toBe(0.13);expect(state.saved()[0].id).not.toBe(state.saved()[1].id);
});
test('draft validity is editable, bounded and sent through the versioned draft command',async({page})=>{
 await workspace(page);await page.getByRole('button',{name:'Nytt avtal',exact:true}).click();await page.getByLabel('Avtalets namn').fill('Giltighetsavtal');await page.getByRole('button',{name:'Skapa avtal'}).click();await page.getByRole('button',{name:/Uppgifter/}).click();await page.getByLabel('Giltighetstid efter utskick (dagar)').fill('91');await page.getByRole('button',{name:'Spara och granska'}).click();await expect(page.getByLabel('Giltighetstid efter utskick (dagar)')).toBeVisible();let days:number|undefined;page.on('request',r=>{if(r.url().endsWith('/al_save_draft'))days=r.postDataJSON().p_expires_days;});await page.getByLabel('Giltighetstid efter utskick (dagar)').fill('30');await page.getByRole('button',{name:'Spara och granska'}).click();await expect(page.getByText('30 dagar',{exact:true})).toBeVisible();expect(days).toBe(30);
});
test('CSV mapping, preview, confirmation, filtered export and import history work without emails',async({page})=>{
 await workspace(page);await page.getByRole('button',{name:'Företag & team',exact:true}).click();let posts=0;page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/contacts/imports'))posts++;});
 await page.getByLabel('CSV-fil med kontakter').setInputFiles({name:'kontakter.csv',mimeType:'text/csv',buffer:Buffer.from('Företag;E-post;Namn\nAcme;anna@example.invalid;Anna\nBeta;bea@example.invalid;Bea')});await expect(page.getByRole('heading',{name:'Förhandsgranskning – 2 kontakter'})).toBeVisible();expect(posts).toBe(0);await page.getByRole('button',{name:'Bekräfta kontaktimport'}).click();await expect(page.getByRole('status').filter({hasText:'Import klar: 2 nya'})).toBeVisible();expect(posts).toBe(1);await expect(page.getByRole('button',{name:'Bekräfta kontaktimport'})).toBeDisabled();
 await page.getByLabel('Sök kontakt').fill('Anna');await expect(page.getByRole('button',{name:'Exportera visade kontakter (1)'})).toBeEnabled();const download=page.waitForEvent('download');await page.getByRole('button',{name:'Exportera visade kontakter (1)'}).click();expect((await download).suggestedFilename()).toBe('avtalslank-kontakter.csv');await page.getByRole('button',{name:'Hämta importhistorik'}).click();await expect(page.getByText('2 nya, 0 överhoppade',{exact:false})).toBeVisible();
 await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:'.verification/contact-import-desktop.png',fullPage:true,animations:'disabled'});await page.setViewportSize({width:390,height:844});await expect.poll(()=>page.locator('.sidebar').evaluate(el=>el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);const preview=page.getByRole('region',{name:'Förhandsgranskning av kontaktimport'});expect(await preview.locator('td').nth(2).evaluate(el=>getComputedStyle(el).display)).toBe('table-cell');await page.screenshot({path:'.verification/contact-import-mobile.png',fullPage:true,animations:'disabled'});
});
test('invalid CSV and duplicate email keep import disabled and oversized selection clears old preview',async({page})=>{
 await workspace(page);await page.getByRole('button',{name:'Företag & team',exact:true}).click();await page.getByLabel('CSV-fil med kontakter').setInputFiles({name:'invalid.csv',mimeType:'text/csv',buffer:Buffer.from('Namn;E-post\nAnna;a@example.invalid\nBea;A@example.invalid')});await expect(page.getByText('Dubblett av e-post i filen.')).toBeVisible();await expect(page.getByRole('button',{name:'Bekräfta kontaktimport'})).toBeDisabled();
 await page.getByLabel('CSV-fil med kontakter').setInputFiles({name:'large.csv',mimeType:'text/csv',buffer:Buffer.alloc(262145,65)});await expect(page.getByRole('alert')).toContainText('högst 256 KB');await expect(page.getByRole('button',{name:'Bekräfta kontaktimport'})).toHaveCount(0);
});
test('unknown import response retains the same request reference for manual retry',async({page})=>{
 await workspace(page);await page.getByRole('button',{name:'Företag & team',exact:true}).click();const ids:string[]=[];await page.route('**/v1/contacts/imports',route=>{if(route.request().method()!=='POST')return route.fallback();ids.push(route.request().postDataJSON().requestId);if(ids.length===1)return route.abort('failed');return route.fulfill({json:{data:{requestId:ids[0],created:1,skipped:0,archivedSkipped:0}}});});await page.getByLabel('CSV-fil med kontakter').setInputFiles({name:'retry.csv',mimeType:'text/csv',buffer:Buffer.from('Namn;E-post\nAnna;retry@example.invalid')});await page.getByRole('button',{name:'Bekräfta kontaktimport'}).click();await expect(page.getByRole('alert')).toContainText('Anslutningen avbröts');expect(ids).toHaveLength(1);await page.getByRole('button',{name:'Bekräfta kontaktimport'}).click();await expect(page.getByRole('status').filter({hasText:'Import klar: 1 nya'})).toBeVisible();expect(ids).toHaveLength(2);expect(ids[0]).toBe(ids[1]);
});
test('verified signup completes its private server draft once and selects the returned workspace',async({page})=>{
 await workspace(page);let complete=0;
 await page.route('**/functions/v1/avtalslank-api/v1/account/registration',async route=>{
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'authorization,content-type,apikey,x-client-info','content-type':'application/json'};
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers});
  const profile={kind:'company',fullName:'Testperson',organizationId:org,email:'test@example.invalid'};
  if(route.request().method()==='POST'){complete++;expect(route.request().postDataJSON()).toEqual({organizationId:null});return route.fulfill({status:200,headers,body:JSON.stringify({data:profile})});}
  return route.fulfill({status:200,headers,body:JSON.stringify({data:{profile:complete?profile:null,hasDraft:!complete,emailVerified:true}})});
 });
 await page.goto('/app');await expect(page.getByRole('button',{name:'Översikt',exact:true})).toBeVisible();expect(complete).toBe(1);
 await page.reload();await expect(page.getByRole('button',{name:'Översikt',exact:true})).toBeVisible();expect(complete).toBe(1);
});

test('platform admin lists companies, audits API suspension and denies ordinary accounts',async({page})=>{
 await workspace(page);let allowed=true;const commands:any[]=[];
 await page.route('**/rest/v1/rpc/al_platform',route=>{const p=route.request().postDataJSON();commands.push(p);if(p.p_action==='status')return route.fulfill({json:{admin:allowed,mfa:false}});if(p.p_action==='list')return route.fulfill({json:[{id:org,name:'Bolag A',kind:'company',registration_number:'5568554884',members:1}]});if(p.p_action==='detail')return route.fulfill({json:{organization:{id:org,name:'Bolag A'},members:[],agreements:[],entitlement:null,audit:[]}});return route.fulfill({json:{ok:true}});});
 await page.goto('/admin');await expect(page.getByRole('heading',{name:'Plattformsadministration'})).toBeVisible();await page.screenshot({path:'.verification/platform-admin-desktop.png',fullPage:true});await page.setViewportSize({width:390,height:844});await expect(page.getByRole('link',{name:'Till arbetsytan'})).toBeVisible();await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.getByRole('button',{name:'Öppna Bolag A'}).click();await page.screenshot({path:'.verification/platform-admin-mobile.png',fullPage:true});await page.getByLabel('Anledning till ändring').fill('Supportärende om API-spärr');await page.getByRole('button',{name:'Spärra API',exact:true}).click();await expect.poll(()=>commands.some(p=>p.p_action==='suspend_api'&&p.p_org===org&&p.p_payload.suspended===true)).toBe(true);
 allowed=false;await page.reload();await expect(page.getByText('Du saknar plattformsbehörighet.',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Spärra API',exact:true})).toHaveCount(0);
});

test('superadmin saves integer-ore price version and publishes separately',async({page})=>{
 await workspace(page);let items:any[]=[];const changes:any[]=[];
 await page.route('**/rest/v1/rpc/al_platform',r=>{const p=r.request().postDataJSON();return r.fulfill({json:p.p_action==='status'?{admin:true,mfa:true}:[]});});
 await page.route('**/rest/v1/rpc/al_platform_commercial',r=>{const p=r.request().postDataJSON();if(p.p_action==='catalog')return r.fulfill({json:items});if(p.p_action==='overview')return r.fulfill({json:{organizations:2,users:3,agreements:4,completed:1,paidApi:0,failedJobs:0}});changes.push(p);if(p.p_action==='save_price')items=[{code:p.p_payload.code,revision:1,latest:1,published:null,active:true,id:'price-test',terms:p.p_payload.terms}];if(p.p_action==='publish_price')items=[{...items[0],published:1,revision:2}];return r.fulfill({json:{ok:true}});});
 await page.goto('/admin');await page.getByText('Priser och paket',{exact:true}).click();await page.getByLabel('Paketkod',{exact:true}).fill('api');await page.getByLabel('Paketnamn',{exact:true}).fill('API Test');await page.getByLabel('Fast pris, kr',{exact:true}).fill('199,50');await page.getByLabel('Anledning till prisändring',{exact:true}).fill('Nytt paket för kontroll');await page.getByRole('button',{name:'Spara prisversion',exact:true}).click();await expect(page.getByRole('status')).toContainText('Ny prisversion sparad');expect(changes[0].p_payload.terms.baseOre).toBe(19950);expect(changes.some(c=>c.p_action==='publish_price')).toBe(false);
 page.once('dialog',d=>d.accept('Publicera kontrollerat paket'));await page.getByRole('button',{name:'Publicera API Test',exact:true}).click();await expect(page.getByRole('status')).toContainText('Prisversionen är publicerad');expect(changes.at(-1).p_payload.revision).toBe(1);
});

test('signed agreement search uses server cursor and signer metadata',async({page})=>{
 await workspace(page);let queries:string[]=[];
 await page.route('**/functions/v1/avtalslank-api/v1/signed-search**',r=>{const u=new URL(r.request().url());queries.push(u.searchParams.get('query')??'');const next=!!u.searchParams.get('cursor');return r.fulfill({json:{data:{items:[{id:next?'33333333-3333-4333-8333-333333333333':'44444444-4444-4444-8444-444444444444',title:next?'Andra signerade avtalet':'Första signerade avtalet',company:'Kundbolaget',finalized_at:'2026-11-17T08:00:00Z',signers:[{name:'Signerad Person',email:'signed@example.invalid',company:'Kundbolaget',registrationNumber:'5568554884'}]}],nextCursor:next?null:'44444444-4444-4444-8444-444444444444'}}});});
 await page.goto('/');await page.getByRole('button',{name:'Avtal',exact:true}).click();await page.getByLabel('Namn, företag, organisationsnummer eller e-post').fill('signed@example.invalid');await page.getByRole('button',{name:'Sök signerade avtal',exact:true}).click();await expect(page.getByText('Första signerade avtalet',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Öppna avtal Första signerade avtalet'})).toBeVisible();await page.getByLabel('Namn, företag, organisationsnummer eller e-post').fill('other@example.invalid');await expect(page.getByRole('status')).toContainText('Resultat för ”signed@example.invalid”');await page.getByRole('button',{name:'Visa fler signerade avtal'}).click();await expect(page.getByText('Andra signerade avtalet',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Öppna avtal Andra signerade avtalet'})).toBeVisible();expect(queries).toEqual(['signed@example.invalid','signed@example.invalid']);
});

test('returning user gets account recovery instead of a permanent registration spinner',async({page})=>{
 await workspace(page);let broken=true;await page.route('**/functions/v1/avtalslank-api/v1/account/registration**',r=>broken?r.fulfill({status:503,json:{error:{code:'REQUEST_FAILED'}}}):r.fulfill({json:{data:{profile:{kind:'company',organizationId:org},hasDraft:false,emailVerified:true}}}));
 await page.goto('/');await expect(page.getByRole('heading',{name:'Kontot kunde inte öppnas'})).toBeVisible();await expect(page.getByRole('button',{name:'Spara kontouppgifter'})).toHaveCount(0);broken=false;await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));await expect(page.getByRole('button',{name:'Nytt avtal',exact:true})).toBeVisible();await page.reload();await expect(page.getByRole('button',{name:'Nytt avtal',exact:true})).toBeVisible();
});

test('account loading times out visibly and can recover without registering a second workspace',async({page})=>{
 await workspace(page);await page.clock.install();let requested=false;let hang=true;
 await page.route('**/functions/v1/avtalslank-api/v1/account/registration**',async r=>{requested=true;if(hang)return new Promise<void>(()=>{});return r.fulfill({json:{data:{profile:{kind:'company',organizationId:org},hasDraft:false,emailVerified:true}}});});
 await page.goto('/');await expect.poll(()=>requested).toBe(true);await page.clock.fastForward(21000);await expect(page.getByRole('heading',{name:'Kontot kunde inte öppnas'})).toBeVisible();await expect(page.getByRole('button',{name:'Spara kontouppgifter'})).toHaveCount(0);hang=false;await page.getByRole('button',{name:'Försök igen',exact:true}).click();await expect(page.getByRole('button',{name:'Nytt avtal',exact:true})).toBeVisible();
});

test('registration data conflicts remain editable instead of being treated as network failures',async({page})=>{
 await workspace(page);await page.route('**/functions/v1/avtalslank-api/v1/account/registration**',r=>r.request().method()==='POST'?r.fulfill({status:400,json:{error:{code:'COMPANY_ALREADY_REGISTERED'}}}):r.fulfill({json:{data:{profile:null,hasDraft:true,emailVerified:true}}}));await page.goto('/');await expect(page.getByRole('heading',{name:'Komplettera ditt konto'})).toBeVisible();await expect(page.getByLabel('Bolagsnamn',{exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Spara kontouppgifter'})).toBeVisible();
});

test("workspace opens for password sessions with a previously enrolled factor", async ({ page }) => {
  await workspace(page);
  await page.evaluate(ref => {
    const key = `sb-${ref}-auth-token`;
    const session = JSON.parse(localStorage.getItem(key)!);
    session.user.factors = [{ id: "factor-previous", status: "verified", factor_type: "totp" }];
    localStorage.setItem(key, JSON.stringify(session));
  }, ref);
  await page.goto("/login");
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { name: "Översikt" })).toBeVisible();
  await page.getByRole("button", { name: "Inställningar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Kontosäkerhet" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tvåstegsverifiering" })).toHaveCount(0);
});

 test('webhook read timeout shows recovery without creating another endpoint',async({page})=>{
 await workspace(page);await page.clock.install();let requested=false,hang=true;
 await page.route('**/rest/v1/al_webhook_endpoints*',r=>{requested=true;if(hang)return new Promise<void>(()=>{});return r.fulfill({json:[{id:'hook',url:'https://example.com/recovered',active:true}]});});
 await page.getByRole('button',{name:'API & integration',exact:true}).click();await expect.poll(()=>requested).toBe(true);await page.clock.fastForward(13000);await expect(page.getByRole('alert')).toContainText('Begäran tog för lång tid');hang=false;await page.getByRole('button',{name:'Hämta webhooklista igen'}).click();await expect(page.getByText('https://example.com/recovered',{exact:true})).toBeVisible();
 });
 test('workspace switch clears a one-time API secret and ignores late key responses',async({page})=>{
 await workspace(page);const second='99999999-9999-4999-8999-999999999999';
 await page.route('**/rest/v1/al_organizations*',r=>r.fulfill({json:[{id:org,name:'Bolag A'},{id:second,name:'Bolag B'}]}));await page.reload();
 await page.getByRole('button',{name:'API & integration',exact:true}).click();await page.getByLabel('Nyckelnamn').fill('Första bolagets nyckel');await page.getByRole('button',{name:'Skapa API-nyckel',exact:true}).click();await expect(page.getByText('al_live_ui-only-test-key',{exact:true})).toBeVisible();
 let release!:()=>void;const wait=new Promise<void>(resolve=>release=resolve);let pending=false;
 await page.route('**/v1/security/keys**',async r=>{if(r.request().method()!=='GET')return r.fallback();if(new URL(r.request().url()).searchParams.get('organizationId')===second)return r.fulfill({json:{data:[]}});pending=true;await wait;return r.fulfill({json:{data:[{id:'late',name:'Sent svar från Bolag A',prefix:'al_test',scopes:[],expires_at:null,revoked_at:null,last_used_at:null}]}});});
 // Existing key isolation must remain intact while read timeouts change.
 await page.getByRole('button',{name:'Företag & team',exact:true}).click();await page.getByRole('button',{name:'API & integration',exact:true}).click();await expect.poll(()=>pending).toBe(true);await page.getByRole("button", { name: "Välj arbetsyta" }).click();await page.getByLabel('Aktivt företag').selectOption(second);release();await expect(page.getByText('al_live_ui-only-test-key',{exact:true})).toHaveCount(0);await expect(page.getByText('Sent svar från Bolag A',{exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Skapa API-nyckel',exact:true})).toBeEnabled();
 });

test('price offer from the previous workspace disappears while the new offer loads',async({page})=>{
 await workspace(page);const second='99999999-9999-4999-8999-999999999999';
 await page.route('**/rest/v1/al_organizations*',r=>r.fulfill({json:[{id:org,name:'Bolag A'},{id:second,name:'Bolag B'}]}));
 let release!:()=>void;const wait=new Promise<void>(resolve=>release=resolve);let pending=false;
 await page.route('**/rest/v1/rpc/al_my_commercial',async r=>{const isSecond=r.request().postDataJSON().p_org===second;if(isSecond){pending=true;await wait;}return r.fulfill({json:{reference:'test',snapshot:{name:isSecond?'Bolag B:s pris':'Bolag A:s pris',baseOre:1000,documentOre:0,includedDocuments:0,bindingMonths:0,noticeMonths:0}}});});
 await page.reload();await page.getByRole('button',{name:'Inställningar',exact:true}).click();await expect(page.getByText('Bolag A:s pris',{exact:true})).toBeVisible();await page.getByRole("button", { name: "Välj arbetsyta" }).click();await page.getByLabel('Aktivt företag').selectOption(second);await expect.poll(()=>pending).toBe(true);await expect(page.getByText('Bolag A:s pris',{exact:true})).toHaveCount(0);release();await expect(page.getByText('Bolag B:s pris',{exact:true})).toBeVisible();
});

test('unanswered draft mutation releases the form without automatically resubmitting',async({page})=>{
 await workspace(page);await page.clock.install();let submissions=0;
 await page.route('**/rest/v1/rpc/al_create_draft_once',r=>{submissions++;return new Promise<void>(()=>{});});
 await page.getByRole('button',{name:'Nytt avtal',exact:true}).click();await page.getByLabel('Avtalets namn').fill('Obesvarat utkast');await page.getByRole('button',{name:'Skapa avtal',exact:true}).click();await expect.poll(()=>submissions).toBe(1);await page.clock.fastForward(13000);await expect(page.getByRole('alert')).toContainText('Kontrollera resultatet innan du försöker igen');await expect(page.getByRole('button',{name:'Skapa avtal',exact:true})).toBeEnabled();await page.clock.fastForward(30000);expect(submissions).toBe(1);await expect(page.getByLabel('Avtalets namn')).toHaveValue('Obesvarat utkast');
});

test('contact and team loading timeout releases unrelated workspace controls',async({page})=>{
 await workspace(page);await page.clock.install();let requested=false;
 await page.route('**/rest/v1/rpc/al_list_workspace_contacts',r=>{requested=true;return new Promise<void>(()=>{});});await page.getByRole('button',{name:'Företag & team',exact:true}).click();await expect.poll(()=>requested).toBe(true);await page.clock.fastForward(13000);await expect(page.getByRole('tabpanel',{name:'Kontakter'}).getByRole('alert')).toContainText('Begäran tog för lång tid');await page.getByRole('button',{name:'Översikt',exact:true}).click();await expect(page.getByRole('button',{name:'Nytt avtal',exact:true})).toBeEnabled();
});

test('returning to the same workspace ignores an older agreement response',async({page})=>{
 await workspace(page);const second='99999999-9999-4999-8999-999999999999';await page.route('**/rest/v1/al_organizations*',r=>r.fulfill({json:[{id:org,name:'Bolag A'},{id:second,name:'Bolag B'}]}));
 let release!:()=>void;const wait=new Promise<void>(resolve=>release=resolve);let first=true,pending=false;
 await page.route('**/rest/v1/al_envelopes*',async r=>{const old=first;first=false;const requested=new URL(r.request().url()).searchParams.get('organization_id')?.slice(3)??org;if(old){pending=true;await wait;}return r.fulfill({json:requested===org?[{id:'33333333-3333-4333-8333-333333333331',organization_id:org,title:old?'Gammalt avtalssvar':'Aktuellt avtalssvar',status:'draft',generation:1,updated_at:'2026-11-17T10:00:00Z'}]:[]});});
 await page.reload();await expect.poll(()=>pending).toBe(true);await page.getByRole("button", { name: "Välj arbetsyta" }).click();await page.getByLabel('Aktivt företag').selectOption(second);await page.getByRole("button", { name: "Välj arbetsyta" }).click();await page.getByLabel('Aktivt företag').selectOption(org);await expect(page.getByText('Aktuellt avtalssvar',{exact:true})).toBeVisible();release();await expect(page.getByText('Gammalt avtalssvar',{exact:true})).toHaveCount(0);await expect(page.getByText('Aktuellt avtalssvar',{exact:true})).toBeVisible();
});

test('delivery read errors clear after recovery and never imply no deliveries',async({page})=>{
 await editorWorkspace(page);let broken=true;
 const delivery=page.locator('section').filter({has:page.getByRole('heading',{name:'Leveranser och slutdokument',exact:true})}).filter({has:page.getByRole('button',{name:'Uppdatera leveransstatus',exact:true})}).last();
 await page.route('**/v1/envelopes/'+editorEnvelopeId+'/deliveries*',r=>broken?r.fulfill({status:400,json:{error:{code:'ACCESS_DENIED'}}}):r.fulfill({json:{data:[{id:'delivery',kind:'invitation',status:'completed'}]}}));
 await page.getByRole('button',{name:'Uppdatera leveransstatus'}).click();await expect(delivery.getByRole('alert')).toBeVisible();await expect(page.getByText('Inga utskick registrerade.',{exact:true})).toHaveCount(0);broken=false;await page.getByRole('button',{name:'Uppdatera leveransstatus'}).click();await expect(page.getByText('Signeringsinbjudan',{exact:true})).toBeVisible();await expect(delivery.getByRole('alert')).toHaveCount(0);
});

test('a late signing price from an older generation is discarded',async({page})=>{
 await editorWorkspace(page);let release!:()=>void;const wait=new Promise<void>(resolve=>release=resolve);let calls=0;
 await page.route('**/v1/envelopes/'+editorEnvelopeId+'/quote*',async r=>{
  if(++calls>1)return r.fulfill({status:409,json:{error:{code:'PRICE_CHANGED'}}});
  await wait;return r.fulfill({json:{data:{documents:1,signers:1,unitOre:1000,totalOre:1000,hash:'a'.repeat(64)}}});
 });
 let partySaved = false;
 await page.route('**/v1/envelopes/'+editorEnvelopeId+'/party*',r=>{
  partySaved = true;
  return r.fulfill({json:{data:{ok:true}}});
 });
 await page.route("**/rest/v1/al_envelopes?**", route => {
   if (!new URL(route.request().url()).searchParams.has("id")) return route.fallback();
   return route.fulfill({ json: {
     id: editorEnvelopeId, organization_id: org, title: "Mallavtal", message: "",
     status: "draft", generation: partySaved ? 2 : 1, sequential: false, expires_days: 14,
     updated_at: "2026-11-15T23:30:00Z",
   } });
 });
 await page.route('**/rest/v1/rpc/al_capabilities',r=>r.fulfill({json:[{method:'email_approval',enabled:true}]}));
 await page.reload();
 await expect(page.getByRole("heading", { name: "Mallavtal", exact: true })).toBeVisible();
 await page.getByRole('button',{name:/Granska & skicka/}).click();
 await expect.poll(()=>calls).toBe(1);
 await page.getByText('Företagsuppgifter för Mottagaren',{exact:true}).click();
 await page.getByRole('button',{name:'Spara mottagarens företag'}).click();
 await expect.poll(()=>calls).toBeGreaterThan(1);
 const response=page.waitForResponse(r=>r.url().includes('/'+editorEnvelopeId+'/quote')&&r.ok());
 release();await (await response).finished();
 await expect(page.getByLabel('Jag godkänner priset för detta utskick')).toHaveCount(0);
});

test('document tariff cannot be edited before loading and can recover explicitly',async({page})=>{
 await workspace(page);await page.clock.install();let hang=true,requested=false;
 await page.route('**/rest/v1/rpc/al_platform',r=>r.fulfill({json:r.request().postDataJSON().p_action==='status'?{admin:true,mfa:true}:[]}));
 await page.route('**/rest/v1/rpc/al_admin_document_tariff',r=>{requested=true;if(hang)return new Promise<void>(()=>{});return r.fulfill({json:{tariff:{id:'tariff',version:1,document_ore:1500,included_signers:1,extra_signer_ore:200},charges:[]}});});
 await page.goto('/admin');await expect.poll(()=>requested).toBe(true);await expect(page.getByRole('button',{name:'Spara dokumentpris',exact:true})).toBeDisabled();await page.clock.fastForward(13000);await expect(page.getByRole('alert')).toContainText('Begäran tog för lång tid');hang=false;await page.getByRole('button',{name:'Hämta sparat dokumentpris'}).click();await expect(page.getByLabel('Dokumentpris i kronor')).toHaveValue('15');await expect(page.getByRole('button',{name:'Spara dokumentpris',exact:true})).toBeEnabled();
});


test('field template fetch timeout recovers without applying fields',async({page})=>{
 await editorWorkspace(page);await page.getByRole('button',{name:/Dokument/}).first().click();await page.clock.install();let hang=true,requested=false;
 await page.route('**/rest/v1/al_templates*',r=>{requested=true;if(hang)return new Promise<void>(()=>{});return r.fulfill({json:[editorTemplate]});});
 await page.getByRole('button',{name:/Uppgifter/}).click();await expect.poll(()=>requested).toBe(true);await page.clock.fastForward(13000);await expect(page.getByRole('button',{name:'Hämta fältmallar igen'})).toBeVisible();hang=false;await page.getByRole('button',{name:'Hämta fältmallar igen'}).click();await expect(page.getByLabel('Fältmall att använda')).toBeEnabled();await page.getByLabel('Fältmall att använda').selectOption(editorTemplate.id);await expect(page.getByRole('button',{name:'Lägg in mallens fält'})).toBeDisabled();await expect(page.getByText('Dokumentfälten har osparade ändringar.',{exact:true})).toHaveCount(0);
});

test('a slow older CSV file cannot replace a later file selection',async({page})=>{
 await workspace(page);await page.getByRole('button',{name:'Företag & team',exact:true}).click();await page.evaluate(()=>{const original=File.prototype.arrayBuffer;File.prototype.arrayBuffer=async function(){if(this.name==='slow.csv')await new Promise<void>(resolve=>(window as any).releaseOldCsv=resolve);return original.call(this);};});
 await page.getByLabel('CSV-fil med kontakter').setInputFiles({name:'slow.csv',mimeType:'text/csv',buffer:Buffer.from('Namn;E-post\nGammal person;old@example.invalid')});await page.getByLabel('CSV-fil med kontakter').setInputFiles({name:'latest.csv',mimeType:'text/csv',buffer:Buffer.from('Namn;E-post\nSenaste personen;latest@example.invalid')});await expect(page.getByRole('cell',{name:'Senaste personen',exact:true})).toBeVisible();await page.evaluate(async()=>{(window as any).releaseOldCsv();await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));});await expect(page.getByRole('cell',{name:'Gammal person',exact:true})).toHaveCount(0);await expect(page.getByRole('cell',{name:'Senaste personen',exact:true})).toBeVisible();
});

test('unanswered envelope detail read releases workspace actions with a visible timeout',async({page})=>{
 await workspace(page,[{id:editorEnvelopeId,organization_id:org,title:'Detaljkontroll',message:'',status:'draft',generation:1,sequential:false,expires_days:14,updated_at:new Date().toISOString()}]);await page.clock.install();let requested=false;await page.route('**/rest/v1/al_documents*',r=>{requested=true;return new Promise<void>(()=>{});});await page.getByRole('button',{name:'Öppna Detaljkontroll',exact:true}).click();await expect.poll(()=>requested).toBe(true);await page.clock.fastForward(13000);await expect(page.getByRole('alert')).toContainText('Begäran tog för lång tid');await page.getByRole('button',{name:'Tillbaka till översikt',exact:true}).click();await expect(page.getByRole('button',{name:'Nytt avtal',exact:true})).toBeEnabled();
});

test("private onboarding opens the first draft directly", async ({ page }) => {
  await workspace(page);
  await page.route("**/rest/v1/al_organizations*", route => route.fulfill({
    json: [{ id: org, name: "Privat arbetsyta", kind: "personal" }],
  }));
  await page.reload();
  await expect(page.getByText("0 av 2 förberedelser klara")).toBeVisible();
  await expect(page.getByText("Fler kollegor i arbetsytan")).toHaveCount(0);
  await page.getByRole("button", { name: "Skapa ditt första utkast" }).click();
  await expect(page.getByRole("heading", { name: "Skapa avtal" })).toBeVisible();
  await expect(page.getByLabel("Avtalets namn")).toBeFocused();
});

test("overview shows finalizing agreements and opens the full unfiltered list", async ({ page }) => {
  await workspace(page, [{
    id: editorEnvelopeId, organization_id: org, title: "Färdigställs", status: "finalizing",
    generation: 1, updated_at: "2026-11-15T23:30:00Z",
  }]);
  await expect(page.locator(".stat").filter({ hasText: "Slutdokument framställs" }).locator("strong")).toHaveText("1");
  await page.getByRole("button", { name: "Avtal", exact: true }).click();
  await page.getByLabel("Sök på avtalstitel").fill("Förra sökningen");
  await page.getByRole("button", { name: "Översikt", exact: true }).click();
  await page.getByRole("button", { name: "Visa alla" }).click();
  await expect(page.getByLabel("Sök på avtalstitel")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Öppna Färdigställs" })).toBeVisible();
});

test("mobile navigation exposes state and restores focus on Escape", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspace(page);
  await page.getByRole("button", { name: "Öppna meny" }).click();
  const close = page.getByRole("button", { name: "Stäng meny" });
  await expect(close).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  const open = page.getByRole("button", { name: "Öppna meny" });
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await expect(open).toBeFocused();
});

test("agreement filters reset when switching companies", async ({ page }) => {
  const otherOrg = "99999999-9999-4999-8999-999999999999";
  await workspace(page);
  await page.route("**/rest/v1/al_organizations*", route => route.fulfill({
    json: [{ id: org, name: "Bolag A" }, { id: otherOrg, name: "Bolag B" }],
  }));
  for (const routePath of ["**/rest/v1/al_envelopes*", "**/rest/v1/rpc/al_list_workspace_agreements"]) {
    await page.route(routePath, route => {
      const request = route.request();
      const requestedOrg = request.method() === "POST" ? request.postDataJSON().p_org
        : new URL(request.url()).searchParams.get("organization_id")?.slice(3);
      const other = requestedOrg === otherOrg;
      return route.fulfill({ json: [{
        id: editorEnvelopeId, organization_id: other ? otherOrg : org,
        title: other ? "Avtal i B" : "Avtal i A", status: "draft",
        generation: 1, updated_at: "2026-11-15T23:30:00Z",
      }] });
    });
  }
  await page.reload();
  await page.getByRole("button", { name: "Avtal", exact: true }).click();
  await page.getByLabel("Sök på avtalstitel").fill("Avtal i A");
  await page.getByLabel("Filtrera avtal efter status").selectOption("draft");
  await page.getByRole("button", { name: "Välj arbetsyta" }).click();await page.getByLabel("Aktivt företag").selectOption(otherOrg);
  await expect(page.getByLabel("Sök på avtalstitel")).toHaveValue("");
  await expect(page.getByLabel("Filtrera avtal efter status")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Öppna Avtal i B" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Öppna Avtal i A" })).toHaveCount(0);
});

test("signed agreement opened late cannot interrupt navigation", async ({ page }) => {
  await workspace(page);
  const title = "Tidigare signerat avtal";
  await page.route("**/v1/signed-search?**", route => route.fulfill({
    json: { data: { items: [{ id: editorEnvelopeId, title, finalized_at: "2026-11-16T08:00:00Z" }], nextCursor: null } },
  }));
  let requested = false;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/al_envelopes?**", async route => {
    if (!new URL(route.request().url()).searchParams.has("id")) return route.fallback();
    requested = true;
    await wait;
    return route.fulfill({ json: { id: editorEnvelopeId, organization_id: org, title, status: "completed", generation: 1 } });
  });
  await page.getByRole("button", { name: "Avtal", exact: true }).click();
  await page.getByLabel("Namn, företag, organisationsnummer eller e-post").fill("Tidigare");
  await page.getByRole("button", { name: "Sök signerade avtal" }).click();
  await page.getByRole("button", { name: `Öppna avtal ${title}` }).click();
  await expect.poll(() => requested).toBe(true);
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  const response = page.waitForResponse(r => r.url().includes(`id=eq.${editorEnvelopeId}`));
  release();
  await response;
  await expect(page.getByRole("heading", { name: "Mallar", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: title })).toHaveCount(0);
});

test("agreement overview distinguishes loading from empty while templates fail independently", async ({ page }) => {
  await workspace(page);
  let requested = false;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/al_templates?**", route => route.fulfill({ status: 400, json: { message: "Template read failed" } }));
  await page.route("**/rest/v1/al_envelopes?**", async route => {
    requested = true;
    await wait;
    return route.fulfill({ json: [{
      id: editorEnvelopeId, organization_id: org, title: "Långsamt avtal", status: "draft",
      generation: 1, updated_at: "2026-11-15T23:30:00Z",
    }] });
  });
  await page.reload();
  await expect.poll(() => requested).toBe(true);
  await expect(page.getByText("Läser in avtal…")).toBeVisible();
  await expect(page.getByText("Inga avtal ännu")).toHaveCount(0);
  release();
  await expect(page.getByRole("button", { name: "Öppna Långsamt avtal" })).toBeVisible();
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Mallarna kunde inte läsas in");
});

test("agreement timeline recovers from a read failure and refreshes after cancellation", async ({ page }) => {
  await workspace(page, [{
    id: editorEnvelopeId, organization_id: org, title: "Historikavtal", status: "sent",
    generation: 1, expires_days: 14, updated_at: "2026-11-15T23:30:00Z",
  }]);
  let broken = true;
  let cancelled = false;
  await page.route("**/rest/v1/al_events?**", route => broken
    ? route.fulfill({ status: 400, json: { message: "Read failed" } })
    : route.fulfill({ json: cancelled
      ? [{ id: "cancelled", kind: "envelope.cancelled", created_at: "2026-11-16T08:00:00Z" }]
      : [] }));
  await page.route("**/functions/v1/avtalslank-api/v1/envelopes/**/cancel*", route => {
    cancelled = true;
    return route.fulfill({ json: { data: { status: "cancelled" } } });
  });
  await page.getByRole("button", { name: "Öppna Historikavtal" }).click();
  const timeline = page.locator(".timeline");
  await expect(timeline.getByRole("alert")).toContainText("Händelserna kunde inte läsas in");
  await expect(timeline.getByText("Inga händelser ännu.")).toHaveCount(0);
  broken = false;
  await timeline.getByRole("button", { name: "Försök igen" }).click();
  await expect(timeline.getByText("Inga händelser ännu.")).toBeVisible();
  await page.getByRole("button", { name: /Uppföljning/i }).click();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Återkalla utskick" }).click();
  await expect(timeline.getByText("Avtal avbrutet")).toBeVisible();
});

test("template dialog focuses name, reports save errors and confirms removal", async ({ page }) => {
  await workspace(page, [], [], [editorTemplate]);
  await page.route("**/rest/v1/rpc/al_save_template", route => route.fulfill({
    status: 400, json: { message: "VERSION_CONFLICT" },
  }));
  let deletes = 0;
  await page.route("**/rest/v1/rpc/al_delete_template", route => {
    deletes++;
    return route.fulfill({ json: null });
  });
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  const row = page.locator(".template-row").first();
  await row.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Mallnamn")).toBeFocused();
  await dialog.getByLabel("Mallnamn").fill("Namn under redigering");
  await dialog.getByRole("button", { name: "Spara fältmall", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByLabel("Mallnamn")).toHaveValue("Namn under redigering");
  page.once("dialog", d => d.dismiss());
  await dialog.getByRole("button", { name: "Ta bort fältmall" }).click();
  expect(deletes).toBe(0);
  page.once("dialog", d => d.accept());
  await dialog.getByRole("button", { name: "Ta bort fältmall" }).click();
  await expect(dialog).toHaveCount(0);
  expect(deletes).toBe(1);
});

test("team invitation status and contact search explain unavailable actions", async ({ page }) => {
  await workspace(page);
  await page.route("**/v1/team/invitations?**", route => route.fulfill({ json: { data: [{
    id: "expired", email: "expired@example.invalid", role: "reader", expires_at: "2020-01-02T18:00:00Z",
  }] } }));
  await page.route("**/v1/team/invitations", route => {
    const email = route.request().postDataJSON().email;
    return route.fulfill(email === "second@example.invalid"
      ? { status: 400, json: { error: { code: "REQUEST_FAILED" } } }
      : { json: { data: { id: "created", expiresAt: "2099-12-03T16:00:00Z", token: "a".repeat(64) } } });
  });
  await page.getByRole("button", { name: "Företag & team", exact: true }).click();
  await page.getByLabel("Sök kontakt").fill("Ingen match");
  await expect(page.getByText("Inga kontakter matchar sökningen.")).toBeVisible();
  await page.getByRole("tab", { name: "Team", exact: true }).click();
  const expired = page.locator(".list-row").filter({ hasText: "expired@example.invalid" });
  await expect(expired.getByText("Utgången")).toBeVisible();
  await expect(expired.getByText(/Läsare.*Giltig till/)).toBeVisible();
  await expect(expired.getByRole("button", { name: "Återkalla inbjudan" })).toHaveCount(0);
  await page.getByLabel("E-post för inbjudan").fill("first@example.invalid");
  await page.getByRole("button", { name: "Skapa inbjudningslänk" }).click();
  const link = page.getByLabel("Inbjudningslänk – visas bara nu");
  await expect(link).toHaveValue(/a{64}$/);
  await page.getByLabel("E-post för inbjudan").fill("second@example.invalid");
  await page.getByRole("button", { name: "Skapa inbjudningslänk" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(link).toHaveValue(/a{64}$/);
});

test("delivery refresh holds its lock, updates recipients and leaves sent review accurate", async ({ page }) => {
  const envelope = {
    id: editorEnvelopeId, organization_id: org, title: "Statusavtal", status: "sent",
    generation: 1, expires_days: 14, updated_at: "2026-11-15T23:30:00Z",
  };
  const recipient = {
    id: editorRecipientId, name: "Testmottagare", email: "recipient@example.invalid",
    method: "email_approval", position: 1, status: "pending",
  };
  await workspace(page, [envelope], [recipient]);
  let requests = 0;
  let release!: () => void;
  let updated = false;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/al_envelopes?**", async route => {
    if (!new URL(route.request().url()).searchParams.has("id")) return route.fallback();
    requests++;
    if (requests > 1) return route.fulfill({ json: envelope });
    await wait;
    updated = true;
    return route.fulfill({ json: { ...envelope, status: "completed" } });
  });
  await page.route("**/rest/v1/al_recipients?**", route => route.fulfill({
    json: [{ ...recipient, status: updated ? "signed" : "pending" }],
  }));
  await page.getByRole("button", { name: "Öppna Statusavtal" }).click();
  await page.getByRole("button", { name: /Mottagare & metod/ }).click();
  await expect(page.getByText("Väntar på svar", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Skicka påminnelse" })).toBeVisible();
  const refresh = page.getByRole("button", { name: "Uppdatera leveransstatus" });
  await refresh.click();
  await expect.poll(() => requests).toBe(1);
  await expect(refresh).toBeDisabled();
  release();
  await expect(page.getByText("Godkänd", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Skicka påminnelse" })).toHaveCount(0);
  await expect(refresh).toBeEnabled();
  expect(requests).toBe(1);
  await page.getByRole("button", { name: /Uppföljning/i }).click();
  await expect(page.getByText("Färdigt", { exact: true })).toBeVisible();
  await expect(page.getByText("Ditt utkast är sparat.", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Hämta dokument och bevispaket" })).toBeVisible();
  await refresh.click();
  await expect.poll(() => requests).toBe(2);
  await expect(refresh).toBeEnabled();
  await expect(page.getByRole("button", { name: "Hämta dokument och bevispaket" })).toBeVisible();
});

test("workspace tabs support arrows, Home and End with a labelled panel", async ({ page }) => {
  await workspace(page);
  await page.getByRole("button", { name: "Företag & team" }).click();
  const contacts = page.getByRole("tab", { name: "Kontakter" });
  await contacts.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Team", selected: true })).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Team" })).toBeVisible();
  await page.keyboard.press("End");
  await expect(page.getByRole("tab", { name: "Användning", selected: true })).toBeFocused();
  await page.keyboard.press("Home");
  await expect(contacts).toBeFocused();
  await expect(page.getByRole("tabpanel", { name: "Kontakter" })).toBeVisible();
});

test("contact failure leaves team permissions usable and can be retried", async ({ page }) => {
  await workspace(page);
  let broken = true;
  await page.route("**/rest/v1/rpc/al_list_workspace_contacts", route => broken
    ? route.fulfill({ status: 400, json: { message: "Read failed" } })
    : route.fulfill({ json: [] }));
  await page.getByRole("button", { name: "Företag & team" }).click();
  await expect(page.getByRole("alert")).toContainText("Kontaktregistret kunde inte läsas in");
  await page.getByRole("tab", { name: "Team" }).click();
  await expect(page.getByLabel("E-post för inbjudan")).toBeVisible();
  await expect(page.getByText("Du", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Kontakter" }).click();
  broken = false;
  await page.getByRole("button", { name: "Försök igen" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("unsaved contact fields survive a workspace tab change", async ({ page }) => {
  await workspace(page);
  await page.getByRole("button", { name: "Företag & team" }).click();
  const panel = page.getByRole("tabpanel", { name: "Kontakter" });
  await panel.getByLabel("Namn", { exact: true }).fill("Osparad kontakt");
  await panel.getByLabel("E-post", { exact: true }).fill("draft@example.invalid");
  await page.getByRole("tab", { name: "Team" }).click();
  await page.getByRole("tab", { name: "Kontakter" }).click();
  await expect(panel.getByLabel("Namn", { exact: true })).toHaveValue("Osparad kontakt");
  await expect(panel.getByLabel("E-post", { exact: true })).toHaveValue("draft@example.invalid");
});

test("saving the company profile updates the sidebar without reloading agreements", async ({ page }) => {
  await workspace(page);
  await page.route("**/rest/v1/rpc/al_update_organization", route => route.fulfill({
    json: { id: org, name: "Uppdaterat bolag", registration_number: "000000-0000" },
  }));
  await page.getByRole("button", { name: "Företag & team" }).click();
  await page.getByRole("tab", { name: "Företagsprofil" }).click();
  let agreementReads = 0;
  page.on("request", r => { if (new URL(r.url()).pathname.endsWith("/al_envelopes")) agreementReads++; });
  await page.getByLabel("Företagsnamn").fill("Uppdaterat bolag");
  await page.getByRole("button", { name: "Spara företagsprofil" }).click();
  await expect(page.locator(".sidebar .organization")).toContainText("Uppdaterat bolag");
  expect(agreementReads).toBe(0);
  await page.getByRole("button", { name: "Inställningar", exact: true }).click();
  await expect(page.locator("main")).toContainText("Uppdaterat bolag");
});

test("activity search retains older loaded events when switching tabs", async ({ page }) => {
  await workspace(page);
  let requests = 0;
  let exactPage = false;
  await page.route("**/rest/v1/rpc/al_activity", route => {
    requests++;
    const rows = route.request().postDataJSON().p_before_id
      ? [{ id: "older", kind: "envelope.completed", created_at: "2026-11-15T10:00:00Z" }]
      : Array.from({ length: exactPage ? 50 : 51 }, (_, index) => ({
          id: String(index), kind: "organization.created", created_at: "2026-11-16T10:00:00Z",
        }));
    return route.fulfill({ json: rows });
  });
  await page.getByRole("button", { name: "Företag & team" }).click();
  await page.getByRole("tab", { name: "Aktivitetslogg" }).click();
  await page.getByRole("button", { name: "Visa äldre händelser" }).click();
  await page.getByLabel("Sök i visade händelser").fill("färdigställt");
  await expect(page.getByText("Avtal färdigställt", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Team" }).click();
  await page.getByRole("tab", { name: "Aktivitetslogg" }).click();
  await expect(page.getByLabel("Sök i visade händelser")).toHaveValue("färdigställt");
  await expect(page.getByText("Avtal färdigställt", { exact: true })).toBeVisible();
  expect(requests).toBe(2);
  await expect(page.getByRole("button", { name: "Visa äldre händelser" })).toHaveCount(0);
  exactPage = true;
  await page.getByRole("button", { name: "Uppdatera", exact: true }).click();
  await expect(page.getByText("Inga visade händelser matchar sökningen.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Visa äldre händelser" })).toHaveCount(0);
});

test("workspace selector separates switching from creating a company", async ({ page }) => {
  await workspace(page);
  await page.route("**/rest/v1/al_organizations*", route => route.fulfill({
    json: [{ id: org, name: "Bolag A" }, { id: "99999999-9999-4999-8999-999999999999", name: "Bolag B" }],
  }));
  await page.reload();
  const picker = page.getByRole("button", { name: "Välj arbetsyta" });
  await picker.click();
  await expect(picker).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByLabel("Aktivt företag").locator("option")).toHaveText(["Bolag A", "Bolag B"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Skapa företag", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Skapa ett företagskonto" })).toBeVisible();
});

test("draft title is retained during navigation and detail return restores the source row", async ({ page }) => {
  await workspace(page, [{
    id: editorEnvelopeId, organization_id: org, title: "Testavtal", status: "draft",
    generation: 1, updated_at: "2026-11-15T23:30:00Z",
  }]);
  await page.getByRole("button", { name: "Nytt avtal", exact: true }).click();
  await page.getByLabel("Avtalets namn").fill("Påbörjad titel");
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await page.getByRole("button", { name: "Avtal", exact: true }).click();
  await page.getByRole("button", { name: "Nytt avtal", exact: true }).click();
  await expect(page.getByLabel("Avtalets namn")).toHaveValue("Påbörjad titel");
  await page.getByRole("button", { name: "Översikt", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const row = page.getByRole("button", { name: "Öppna Testavtal", exact: true });
  await row.click();
  await page.getByRole("button", { name: "Tillbaka till översikt" }).click();
  await expect(row).toBeFocused();
  await page.getByRole("button", { name: "Visa alla" }).click();
  await row.click();
  await page.getByRole("button", { name: "Tillbaka till avtal" }).click();
  await expect(row).toBeFocused();
});

test("field template labels distinguish duplicate names and open the applied document page", async ({ page }) => {
  const otherDoc = "dddd3333-3333-4333-8333-333333333333";
  const otherRecipient = "eeee2222-2222-4222-8222-222222222222";
  const rows = [editorDocId, otherDoc].map((id, index) => ({
    id, name: index ? "Bilaga B" : "Huvudavtal", status: "ready", page_count: 2,
    storage_path: `${org}/${editorEnvelopeId}/${id}/original.pdf`,
  }));
  await workspace(page, [{
    id: editorEnvelopeId, title: "Mallprov", organization_id: org, generation: 1,
    status: "draft", updated_at: "2026-11-15T23:30:00Z",
  }], [editorRecipientId, otherRecipient].map((id, index) => ({
    id, name: "Samma namn", email: `person${index}@example.invalid`, method: "email_approval", position: index + 1,
  })), [{ ...editorTemplate, fields: [{ ...editorTemplate.fields[0], page: 1 }] }], rows);
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 800]);
  pdf.addPage([600, 800]);
  const bytes = Buffer.from(await pdf.save());
  await page.route("**/storage/v1/object/al-documents/**", route => route.fulfill({ body: bytes, contentType: "application/pdf" }));
  await page.getByRole("button", { name: "Öppna Mallprov" }).click();
  await page.getByRole("button", { name: /Uppgifter/ }).click();
  await page.getByLabel("Fältmall att använda").selectOption(editorTemplate.id);
  await page.getByLabel("Mallens måldokument").selectOption(otherDoc);
  const mapping = page.getByLabel("Mottagare för Kund");
  await expect(mapping.locator("option")).toHaveText(["Välj mottagare", "Samma namn · person0@example.invalid", "Samma namn · person1@example.invalid"]);
  await mapping.selectOption(otherRecipient);
  await page.getByRole("button", { name: "Lägg in mallens fält" }).click();
  await expect(page.getByLabel("Dokument att förhandsvisa")).toHaveValue(otherDoc);
  await expect(page.getByLabel("PDF-sida", { exact: true })).toHaveValue("1");
});

test("field step explains when the uploaded PDF is awaiting its scan", async ({ page }) => {
  await workspace(page, [{
    id: editorEnvelopeId, title: "Skanningsprov", organization_id: org, generation: 1,
    status: "draft", updated_at: "2026-11-15T23:30:00Z",
  }], [], [], [{ id: editorDocId, name: "Pågående.pdf", status: "pending_scan" }]);
  await page.getByRole("button", { name: "Öppna Skanningsprov" }).click();
  await page.getByRole("button", { name: /Uppgifter/ }).click();
  await expect(page.getByText("Dokumentkontrollen pågår. Fält kan läggas till när en PDF har godkänts.")).toBeVisible();
  await expect(page.getByText("Ladda upp en PDF i dokumentsteget.", { exact: false })).toHaveCount(0);
});

test("choosing a saved contact only fills the shared recipient form", async ({ page }) => {
  await workspace(page, [{
    id: editorEnvelopeId, organization_id: org, title: "Kontaktavtal", status: "draft",
    generation: 1, updated_at: "2026-11-15T23:30:00Z",
  }]);
  await page.route("**/rest/v1/rpc/al_list_workspace_contacts", route => route.fulfill({
    json: [{ id: "saved", name: "Sparad kontakt", email: "saved@example.invalid" }],
  }));
  const writes: unknown[] = [];
  page.on("request", r => {
    if (new URL(r.url()).pathname.endsWith("/al_add_recipient")) writes.push(r.postDataJSON());
  });
  await page.getByRole("button", { name: "Öppna Kontaktavtal" }).click();
  await page.getByRole("button", { name: "Till mottagare" }).click();
  await page.getByLabel("Fyll i från sparad kontakt").selectOption("saved");
  const form = page.locator(".recipient-form");
  await expect(form.getByLabel("Namn", { exact: true })).toHaveValue("Sparad kontakt");
  await expect(form.getByLabel("E-post", { exact: true })).toHaveValue("saved@example.invalid");
  await expect(form.getByLabel("Signeringsmetod")).toHaveValue("email_approval");
  expect(writes).toHaveLength(0);
  await form.getByRole("button", { name: "Lägg till mottagare", exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ p_method: "email_approval", p_email: "saved@example.invalid" });
});

test("draft fields are locked until the save response arrives", async ({ page }) => {
  const draft = {
    id: editorEnvelopeId, organization_id: org, title: "Sparat avtal", message: "",
    status: "draft", generation: 1, sequential: false, expires_days: 14, updated_at: "2026-11-15T23:30:00Z",
  };
  await workspace(page, [draft]);
  let pending = false;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/rpc/al_save_draft", async route => {
    const body = route.request().postDataJSON();
    pending = true;
    await wait;
    return route.fulfill({ json: { ...draft, title: body.p_title, generation: 2 } });
  });
  await page.getByRole("button", { name: "Öppna Sparat avtal" }).click();
  await page.getByRole("button", { name: /Uppgifter/ }).click();
  await page.getByLabel("Avtalets namn").fill("Ny rubrik");
  await page.getByRole("button", { name: "Spara och granska" }).click();
  await expect.poll(() => pending).toBe(true);
  await expect(page.getByLabel("Avtalets namn")).toBeDisabled();
  await expect(page.getByLabel("Meddelande", { exact: true })).toBeDisabled();
  await expect(page.getByLabel("Giltighetstid efter utskick (dagar)")).toBeDisabled();
  await expect(page.getByLabel("Signera i angiven turordning")).toBeDisabled();
  release();
  await expect(page.getByRole("heading", { name: "Ny rubrik" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "En sista kontroll." })).toBeVisible();
});

test("recipient read failure preserves the loaded PDF and offers a local retry", async ({ page }) => {
  await workspace(page, [{
    id: editorEnvelopeId, organization_id: org, title: "Läsprov", status: "draft",
    generation: 1, updated_at: "2026-11-15T23:30:00Z",
  }], [], [], [{ id: editorDocId, name: "Korrekt dokument.pdf", status: "ready", byte_size: 100 }]);
  let broken = true;
  await page.route("**/rest/v1/al_recipients?**", route => broken
    ? route.fulfill({ status: 400, json: { message: "READ_FAILED" } })
    : route.fulfill({ json: [{
      id: editorRecipientId, name: "Hämtad mottagare", email: "reader@example.invalid",
      method: "email_approval", position: 1, status: "pending",
    }] }));
  await page.getByRole("button", { name: "Öppna Läsprov" }).click();
  await expect(page.getByText("Korrekt dokument.pdf", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Till mottagare" }).click();
  await expect(page.getByRole("alert")).toContainText("Mottagarna kunde inte läsas in");
  broken = false;
  await page.getByRole("button", { name: "Hämta mottagare igen" }).click();
  await expect(page.getByText("Hämtad mottagare", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("PDF template replacement shows a preview and can preserve placed fields", async ({ page }) => {
  await workspace(page);
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await page.getByRole("button", { name: "Ny PDF-mall" }).click();
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 800]);
  const bytes = Buffer.from(await pdf.save());
  const fileInput = page.getByLabel("Mallens PDF", { exact: true });
  await fileInput.setInputFiles({ name: "Original.pdf", mimeType: "application/pdf", buffer: bytes });
  await page.getByRole("button", { name: "Lägg till fält" }).click();
  await page.getByLabel("Fältnamn").fill("Bevarat fält");
  await fileInput.setInputFiles({ name: "Ersättning.pdf", mimeType: "application/pdf", buffer: bytes });
  const confirmation = page.getByRole("status").filter({ hasText: "Byte till Ersättning.pdf" });
  await expect(confirmation).toContainText("1 placerade fält");
  await expect(confirmation.getByLabel("PDF-sida 1")).toBeVisible();
  await confirmation.getByRole("button", { name: "Behåll nuvarande PDF och fält" }).click();
  await expect(page.getByLabel("Fältnamn")).toHaveValue("Bevarat fält");
  await fileInput.setInputFiles({ name: "Ersättning.pdf", mimeType: "application/pdf", buffer: bytes });
  await page.getByRole("button", { name: "Byt PDF och ta bort fälten" }).click();
  await expect(page.getByLabel("Fältnamn")).toHaveCount(0);
});

test("saved PDF template retries its file and reopens from the version returned by save", async ({ page }) => {
  const template = { ...editorTemplate, pdf_path: org + "/templates/test.pdf" };
  await workspace(page, [], [], [template]);
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 800]);
  const bytes = Buffer.from(await pdf.save());
  let downloads = 0;
  let reads = 0;
  const versions: number[] = [];
  await page.route("**/storage/v1/object/al-documents/**", route => ++downloads === 1
    ? route.fulfill({ status: 400, json: { message: "DOWNLOAD_FAILED" } })
    : route.fulfill({ body: bytes, contentType: "application/pdf" }));
  await page.route("**/rest/v1/rpc/al_save_pdf_template", route => {
    const body = route.request().postDataJSON();
    versions.push(body.p_version);
    return route.fulfill({ json: { ...template, name: body.p_name, version: body.p_version + 1 } });
  });
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await page.getByRole("button", { name: "Redigera Kunduppgifter" }).click();
  await page.getByLabel("Mallnamn").fill("Uppdaterad mall");
  await page.getByRole("button", { name: "Försök hämta PDF igen" }).click();
  await expect(page.getByLabel("PDF-sida 1")).toBeVisible();
  await expect(page.getByLabel("Mallnamn")).toHaveValue("Uppdaterad mall");
  await page.route("**/rest/v1/al_templates?**", route => {
    reads++;
    return route.fulfill({ status: 400, json: { message: "READ_FAILED" } });
  });
  await page.getByRole("button", { name: "Spara PDF-mall" }).click();
  await page.getByRole("button", { name: "Redigera Uppdaterad mall" }).click();
  await page.getByRole("button", { name: "Spara PDF-mall" }).click();
  await expect.poll(() => versions).toEqual([3, 4]);
  expect(reads).toBe(0);
});

test("PDF values navigate to their page and long text is marked on the correct field", async ({ page }) => {
  const template = {
    ...editorTemplate, pdf_path: org + "/templates/test.pdf",
    fields: [0, 1].map(page => ({
      ...editorTemplate.fields[0], id: `legacy-field-${page}`, label: "Referens", width: 0.1, page,
    })),
  };
  await workspace(page, [], [], [template]);
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 800]);
  pdf.addPage([600, 800]);
  const bytes = Buffer.from(await pdf.save());
  await page.route("**/storage/v1/object/al-documents/**", route => route.fulfill(
    route.request().method() === "GET" ? { body: bytes, contentType: "application/pdf" } : { json: { Key: "stored" } }));
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await page.getByRole("button", { name: "Använd mall" }).click();
  const first = page.getByLabel("Referens · sida 1", { exact: true });
  const second = page.getByLabel("Referens · sida 2", { exact: true });
  await first.fill("För lång ".repeat(20));
  await second.fill("A12");
  await expect(page.getByLabel("Mallens PDF-sida")).toHaveValue("1");
  await expect(page.locator(".placed-field")).toHaveText("A12");
  await second.fill("");
  await expect(page.locator(".placed-field")).toHaveCount(0);
  await page.getByRole("button", { name: "Skapa avtal med ifylld PDF" }).click();
  await expect(first).toHaveAttribute("aria-invalid", "true");
  await expect(first).toBeFocused();
  await expect(page.getByLabel("Mallens PDF-sida")).toHaveValue("0");
  await first.fill("B12");
  await page.getByRole("button", { name: "Skapa avtal med ifylld PDF" }).click();
  await expect(page.getByRole("heading", { name: "Kunduppgifter", exact: true })).toBeVisible();
});

test("PDF draft retry reuses one draft and does not upload the file again after storage succeeds", async ({ page }) => {
  const template = { ...editorTemplate, pdf_path: org + "/templates/test.pdf" };
  await workspace(page, [], [], [template]);
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 800]);
  const bytes = Buffer.from(await pdf.save());
  let drafts = 0;
  let uploads = 0;
  const registrations: unknown[] = [];
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/rpc/al_create_draft_once", async route => {
    drafts++;
    await wait;
    return route.fulfill({ json: {
      id: editorEnvelopeId, organization_id: org, title: "Testutkast", generation: 1,
      status: "draft", updated_at: "2026-11-15T23:30:00Z",
    } });
  });
  await page.route("**/storage/v1/object/al-documents/**", route => {
    if (route.request().method() === "GET") {
      const path = new URL(route.request().url()).pathname;
      return path.endsWith(template.pdf_path)
        ? route.fulfill({ body: bytes, contentType: "application/pdf" })
        : route.fulfill({ status: 404, json: { message: "Object not found" } });
    }
    uploads++;
    return uploads === 1 ? route.fulfill({ status: 400, json: { message: "UPLOAD_FAILED" } })
      : route.fulfill({ json: { Key: "stored" } });
  });
  await page.route("**/rest/v1/rpc/al_register_document", route => {
    registrations.push(route.request().postDataJSON());
    return registrations.length === 1 ? route.fulfill({ status: 400, json: { message: "REGISTER_FAILED" } })
      : route.fulfill({ json: { id: editorDocId, name: "Testutkast.pdf", status: "pending_scan" } });
  });
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await page.getByRole("button", { name: "Använd mall" }).click();
  const title = page.getByLabel("Avtalets namn");
  const value = page.getByLabel("Kundnamn · sida 1", { exact: true });
  await title.fill("Testutkast");
  await value.fill("A12");
  await page.getByRole("button", { name: "Skapa avtal med ifylld PDF" }).click();
  await expect.poll(() => drafts).toBe(1);
  await expect(title).toBeDisabled();
  await expect(value).toBeDisabled();
  release();
  const retry = page.getByRole("button", { name: "Försök ladda upp igen" });
  await expect(retry).toBeEnabled();
  await expect(value).toHaveValue("A12");
  await retry.click();
  await expect.poll(() => registrations.length).toBe(1);
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(page.getByRole("heading", { name: "Testutkast", exact: true })).toBeVisible();
  expect(drafts).toBe(1);
  expect(uploads).toBe(2);
  expect(registrations[0]).toEqual(registrations[1]);
});

test("activity lists distinguish agreements completed at the same time", async ({ page }) => {
  const secondId = "feee3333-3333-4333-8333-333333333333";
  const updated = "2026-11-16T10:00:00Z";
  await workspace(page, [editorEnvelopeId, secondId].map((id, index) => ({
    id, organization_id: org, title: `Avtal ${index + 1}`, status: "completed", generation: 1, updated_at: updated,
  })));
  await page.route("**/rest/v1/rpc/al_activity", route => route.fulfill({
    json: [editorEnvelopeId, secondId].map((id, index) => ({
      id: String(index), envelope_id: id, kind: "envelope.completed", created_at: updated,
    })),
  }));
  await page.getByRole("button", { name: "Företag & team" }).click();
  await page.getByRole("tab", { name: "Aktivitetslogg" }).click();
  await expect(page.getByText(`Avtal 1 · Referens ${editorEnvelopeId}`)).toBeVisible();
  await expect(page.getByText(`Avtal 2 · Referens ${secondId}`)).toBeVisible();
});

test("evidence packages have safe distinct filenames for equal agreement titles", async ({ page }) => {
  const secondId = "feee3333-3333-4333-8333-333333333333";
  const title = "Årsavtal / " + "långt namn ".repeat(11).trim();
  await workspace(page, [editorEnvelopeId, secondId].map(id => ({
    id, organization_id: org, title, status: "completed", generation: 1, updated_at: "2026-11-16T10:00:00Z",
  })));
  await page.route("**/v1/envelopes/*/final?**", route => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("transfer")).toBe("direct");
    const storage = new URL(`https://${ref}.supabase.co/storage/v1/object/sign/al-final-documents/archive.zip`);
    storage.searchParams.set("download", params.get("filename")!);
    return route.fulfill({ json: { data: { url: storage.href } } });
  });
  await page.route("**/storage/v1/object/sign/al-final-documents/**", route => {
    expect(route.request().headers().authorization).toBeUndefined();
    const filename = new URL(route.request().url()).searchParams.get("download")!;
    return route.fulfill({
      body: "fake archive", contentType: "application/zip",
      headers: { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}` },
    });
  });
  const files: string[] = [];
  for (const id of [editorEnvelopeId, secondId]) {
    await page.locator(`[data-return-agreement="${id}"]`).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Hämta dokument och bevispaket" }).click();
    files.push((await download).suggestedFilename());
    await page.getByRole("button", { name: "Tillbaka till översikt" }).click();
  }
  expect(new Set(files).size).toBe(2);
  for (const file of files) {
    expect(file).toMatch(/^Årsavtal _ .*?-bevispaket-[a-z0-9]{12}\.zip$/);
    expect(file.length).toBeLessThan(140);
  }
});

test("a stale draft loads the current generation and preserves both senders' non-conflicting edits", async ({ page }) => {
  const prior = {
    id: editorEnvelopeId, organization_id: org, title: "Tidigare rubrik", message: "",
    status: "draft", generation: 1, sequential: false, expires_days: 14, updated_at: "2026-11-15T23:30:00Z",
  };
  const server = { ...prior, title: "Kollegans rubrik", generation: 2 };
  await workspace(page, [prior]);
  const writes: Array<{ p_generation: number; p_title: string; p_message: string }> = [];
  await page.route("**/rest/v1/rpc/al_save_draft", route => {
    const body = route.request().postDataJSON();
    writes.push(body);
    return writes.length === 1 ? route.fulfill({ status: 409, json: { message: "VERSION_CONFLICT" } })
      : route.fulfill({ json: { ...server, generation: 3, message: body.p_message } });
  });
  await page.route("**/rest/v1/al_envelopes?**", route => new URL(route.request().url()).searchParams.has("id")
    ? route.fulfill({ json: server })
    : route.fallback());
  await page.getByRole("button", { name: "Öppna Tidigare rubrik" }).click();
  await page.getByRole("button", { name: /Uppgifter/ }).click();
  await page.getByRole("textbox", { name: "Meddelande", exact: true }).fill("Mitt meddelande");
  const save = page.getByRole("button", { name: "Spara och granska" });
  await save.click();
  await page.getByRole("button", { name: "Hämta senaste version" }).click();
  await expect(page.getByLabel("Avtalets namn")).toHaveValue("Kollegans rubrik");
  await expect(page.getByRole("textbox", { name: "Meddelande", exact: true })).toHaveValue("Mitt meddelande");
  await save.click();
  await expect(page.getByRole("heading", { name: "En sista kontroll." })).toBeVisible();
  expect(writes[1]).toMatchObject({ p_generation: 2, p_title: "Kollegans rubrik", p_message: "Mitt meddelande" });
});

test("conflicting changes to the same draft field require an explicit choice", async ({ page }) => {
  const prior = {
    id: editorEnvelopeId, organization_id: org, title: "Gemensam rubrik", message: "",
    status: "draft", generation: 1, sequential: false, expires_days: 14, updated_at: "2026-11-15T23:30:00Z",
  };
  const server = { ...prior, title: "Kollegans rubrik", generation: 2 };
  await workspace(page, [prior]);
  let writes = 0;
  await page.route("**/rest/v1/rpc/al_save_draft", route => {
    const body = route.request().postDataJSON();
    writes++;
    if (writes === 1) return route.fulfill({ status: 409, json: { message: "VERSION_CONFLICT" } });
    expect(body).toMatchObject({ p_generation: 2, p_title: "Kollegans rubrik", p_message: "Mitt meddelande" });
    return route.fulfill({ json: { ...server, generation: 3, message: body.p_message } });
  });
  await page.route("**/rest/v1/al_envelopes?**", route => new URL(route.request().url()).searchParams.has("id")
    ? route.fulfill({ json: server })
    : route.fallback());
  await page.getByRole("button", { name: "Öppna Gemensam rubrik" }).click();
  await page.getByRole("button", { name: /Uppgifter/ }).click();
  await page.getByRole("textbox", { name: "Avtalets namn" }).fill("Min rubrik");
  await page.getByRole("textbox", { name: "Meddelande", exact: true }).fill("Mitt meddelande");
  const save = page.getByRole("button", { name: "Spara och granska" });
  await save.click();
  await page.getByRole("button", { name: "Hämta senaste version" }).click();
  await expect(page.getByRole("alert")).toContainText("Ändringar krockar i Avtalets namn");
  await expect(save).toBeDisabled();
  await expect(page.getByRole("textbox", { name: "Avtalets namn" })).toHaveValue("Min rubrik");
  await page.getByRole("button", { name: "Använd serverns värden för konflikter" }).click();
  await expect(page.getByRole("textbox", { name: "Avtalets namn" })).toHaveValue("Kollegans rubrik");
  await save.click();
  await expect(page.getByRole("heading", { name: "En sista kontroll." })).toBeVisible();
  expect(writes).toBe(2);
});

test("admin mutations keep the displayed company page and require a reason before submitting", async ({ page }) => {
  await workspace(page);
  const lists: Array<{ search: string; offset: number }> = [];
  let suspended = false;
  await page.route("**/rest/v1/rpc/al_platform", route => {
    const body = route.request().postDataJSON();
    if (body.p_action === "status") return route.fulfill({ json: { admin: true } });
    if (body.p_action === "list") {
      lists.push(body.p_payload);
      return route.fulfill({ json: body.p_payload.offset === 200
        ? [{ id: org, name: "Bolag sida två", suspended, members: 1 }]
        : Array.from({ length: 200 }, (_, index) => ({ id: String(index), name: "Bolag " + index, members: 1 })) });
    }
    if (body.p_action === "detail") return route.fulfill({ json: {
      organization: { id: org, name: "Bolag sida två" }, members: [], agreements: [],
      entitlement: { suspended }, audit: [],
    } });
    if (body.p_action === "suspend_api") suspended = body.p_payload.suspended;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/admin");
  await page.getByRole("button", { name: "Nästa arbetsytor" }).click();
  await page.getByRole("button", { name: "Öppna Bolag sida två" }).click();
  const suspend = page.getByRole("button", { name: "Spärra API", exact: true });
  await expect(suspend).toBeDisabled();
  await page.getByLabel("Sök bolag").fill("Oskickad sökning");
  await page.getByLabel("Anledning till ändring").fill("Godkänd testmotivering");
  await expect(suspend).toBeEnabled();
  await suspend.click();
  await expect(page.getByRole("button", { name: "Ta bort API-spärr" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Öppna Bolag sida två" })).toBeVisible();
  await expect(page.getByLabel("Sök bolag")).toHaveValue("Oskickad sökning");
  expect(lists.at(-1)).toMatchObject({ search: "", offset: 200 });
});

test("stockholm payment time is independent of the browser timezone", async ({ browser }) => {
  for (const timezoneId of ["UTC", "Europe/Stockholm"]) {
    const context = await browser.newContext({ timezoneId });
    const page = await context.newPage();
    try {
      await workspace(page);
      const submitted: string[] = [];
      await page.route("**/rest/v1/rpc/al_platform", route => {
        const body = route.request().postDataJSON();
        if (body.p_action === "status") return route.fulfill({ json: { admin: true } });
        if (body.p_action === "list") return route.fulfill({ json: [{ id: org, name: "Testbolag" }] });
        if (body.p_action === "detail") return route.fulfill({ json: {
          organization: { id: org, name: "Testbolag" }, members: [], agreements: [], audit: [],
        } });
        if (body.p_action === "record_payment") submitted.push(body.p_payload.paidUntil);
        return route.fulfill({ json: { ok: true } });
      });
      await page.goto("/admin");
      await page.getByRole("button", { name: "Öppna Testbolag" }).click();
      await page.getByLabel("Anledning till ändring").fill("Giltig testmotivering");
      await page.getByLabel("Betalningsreferens", { exact: true }).fill("TEST-12345");
      const date = page.getByLabel("Betald period till (svensk tid)");
      await date.fill("2026-10-25T02:30");
      await page.getByRole("button", { name: "Registrera betalrättighet" }).click();
      await expect(page.getByText("Klockslaget inträffar två gånger", { exact: false })).toBeVisible();
      expect(submitted).toHaveLength(0);
      await date.fill("2026-12-03T17:00");
      await page.getByRole("button", { name: "Registrera betalrättighet" }).click();
      await expect.poll(() => submitted).toEqual(["2026-12-03T16:00:00.000Z"]);
    } finally {
      await context.close();
    }
  }
});

test("commercial admin retries billing status and starts a fresh new package", async ({ page }) => {
  await workspace(page);
  await page.route("**/rest/v1/rpc/al_platform", route => route.fulfill({
    json: route.request().postDataJSON().p_action === "status" ? { admin: true } : [],
  }));
  await page.route("**/rest/v1/rpc/al_platform_commercial", route => route.fulfill({
    json: route.request().postDataJSON().p_action === "catalog" ? [] : {},
  }));
  let failed = true;
  await page.route("**/rest/v1/rpc/al_platform_billing_status", route => failed
    ? route.fulfill({ status: 400, json: { message: "READ_FAILED" } })
    : route.fulfill({ json: { connections: [{ id: "payment", name: "Betaltest", configured: true }] } }));
  await page.goto("/admin");
  const billingRetry = page.getByRole("button", { name: "Hämta betalningsanslutningar igen" });
  await expect(billingRetry).toBeVisible();
  failed = false;
  await billingRetry.click();
  await expect(page.getByText("Betaltest · Ansluten", { exact: false })).toBeVisible();
  await expect(billingRetry).toHaveCount(0);
  await page.getByText("Priser och paket", { exact: true }).click();
  const code = page.getByRole("textbox", { name: "Paketkod" });
  await code.fill("osparat");
  await page.getByRole("button", { name: "Nytt paket", exact: true }).click();
  await expect(code).toHaveValue("");
});

test("saved notes and current offers remain visible when related commercial reads fail", async ({ page }) => {
  await workspace(page);
  await page.route("**/rest/v1/rpc/al_platform", route => {
    const action = route.request().postDataJSON().p_action;
    return route.fulfill({ json: action === "status" ? { admin: true } : action === "list"
      ? [{ id: org, name: "Bolag med offert" }]
      : { organization: { id: org, name: "Bolag med offert" }, members: [], agreements: [], audit: [] } });
  });
  const snapshot = { name: "Befintlig offert", baseOre: 100, documentOre: 0 };
  let notes = 0;
  let companyReadsFail = false;
  await page.route("**/rest/v1/rpc/al_platform_commercial", route => {
    const action = route.request().postDataJSON().p_action;
    if (action === "catalog") return route.fulfill({ status: 400, json: { message: "CATALOG_FAILED" } });
    if (action === "note") { notes++; companyReadsFail = true; return route.fulfill({ json: { ok: true } }); }
    if (action === "company" && companyReadsFail) return route.fulfill({ status: 400, json: { message: "READ_FAILED" } });
    if (action === "company") return route.fulfill({ json: {
      offer: { snapshot, reference: "Offert 1", revision: 1 },
      notes: notes ? [{ body: "Ny anteckning", created_at: "2026-11-15T23:30:00Z" }] : [],
    } });
    return route.fulfill({ json: {} });
  });
  await page.goto("/admin");
  await page.getByRole("button", { name: "Öppna Bolag med offert" }).click();
  await expect(page.getByRole("heading", { name: "Befintlig offert" })).toBeVisible();
  await expect(page.getByText("Inget prisupplägg registrerat.")).toHaveCount(0);
  await expect(page.getByText("Priskatalogen kunde inte hämtas.", { exact: false })).toBeVisible();
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Spara anteckning" }) });
  await form.getByLabel("Anteckning", { exact: true }).fill("Ny anteckning");
  await form.getByLabel("Anledning", { exact: true }).fill("Internt testärende");
  await form.getByRole("button", { name: "Spara anteckning" }).click();
  await expect(page.getByText("Anteckningen sparades.", { exact: true })).toBeVisible();
  await expect(form.getByLabel("Anteckning", { exact: true })).toHaveValue("");
  companyReadsFail = false;
  await page.getByRole("button", { name: "Hämta bolagets uppgifter igen" }).click();
  await expect(page.getByText("Ny anteckning", { exact: false })).toBeVisible();
  expect(notes).toBe(1);
});

test("reversing a payment refreshes the API panel and company row", async ({ page }) => {
  await workspace(page);
  let reversed = false;
  const future = "2099-12-03T16:00:00Z";
  await page.route("**/rest/v1/rpc/al_platform", route => {
    const action = route.request().postDataJSON().p_action;
    return route.fulfill({ json: action === "status" ? { admin: true } : action === "list"
      ? [{ id: org, name: "Bolag med betalning", model: "subscription", paid_until: reversed ? null : future }]
      : { organization: { id: org, name: "Bolag med betalning" }, members: [], agreements: [], audit: [],
          entitlement: { paid_until: reversed ? null : future } } });
  });
  await page.route("**/rest/v1/rpc/al_platform_commercial", route => {
    const action = route.request().postDataJSON().p_action;
    return route.fulfill({ json: action === "catalog" ? [] : action === "company"
      ? { payments: [{ reference: "PAY-1234", paid_until: future, reversed_at: reversed ? future : null }] } : {} });
  });
  await page.route("**/rest/v1/rpc/al_reverse_recorded_payment", route => {
    reversed = true;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/admin");
  await page.getByRole("button", { name: "Öppna Bolag med betalning" }).click();
  await page.getByText("Prishistorik, betalningar och användning").click();
  page.once("dialog", dialog => dialog.accept("Kontrollerad återföring"));
  await page.getByRole("button", { name: "Markera referensen som återförd" }).click();
  await expect(page.getByText("Återförd", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Markera referensen som återförd" })).toHaveCount(0);
  await expect(page.getByText("Betald till: Ingen betald period.", { exact: false })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: "Bolag med betalning" })).toContainText("Betalning krävs");
});

test("late initial webhook list cannot replace the list loaded after save", async ({ page }) => {
  await workspace(page);
  let reads = 0;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/al_webhook_endpoints?**", async route => {
    if (++reads === 1) {
      await wait;
      return route.fulfill({ json: [] });
    }
    return route.fulfill({ json: [{ id: "latest", url: "https://receiver.example.invalid/new", active: true }] });
  });
  await page.route("**/v1/webhooks", route => route.fulfill({ json: { data: { id: "latest", secret:"c".repeat(64) } } }));
  await page.getByRole("button", { name: "API & integration" }).click();
  await expect.poll(() => reads).toBe(1);
  await page.getByLabel("Mottagaradress (HTTPS)").fill("https://receiver.example.invalid/new");
  await page.getByRole("button", { name: "Lägg till webhook" }).click();
  await expect(page.getByText("https://receiver.example.invalid/new", { exact: true })).toBeVisible();
  const response = page.waitForResponse(item => item.url().includes("/al_webhook_endpoints"));
  release();
  await response;
  await expect(page.getByText("https://receiver.example.invalid/new", { exact: true })).toBeVisible();
});

test("reopening the field step reuses the loaded PDF in the same agreement", async ({ page }) => {
  let downloads = 0;
  page.on("request", r => {
    if (r.url().includes("/storage/v1/object/al-documents/") && r.method() === "GET") downloads++;
  });
  await editorWorkspace(page);
  await expect(page.getByLabel("PDF-sida 1", { exact: true })).toBeVisible();
  expect(downloads).toBe(1);
  await page.getByRole("button", { name: "1 Dokument" }).click();
  await page.getByRole("button", { name: /Uppgifter/ }).click();
  await expect(page.getByLabel("PDF-sida 1", { exact: true })).toBeVisible();
  expect(downloads).toBe(1);
  await page.getByRole("button", { name: "Tillbaka till översikt" }).click();
  await page.getByRole("button", { name: "Öppna Mallavtal" }).click();
  await page.getByRole("button", { name: /Uppgifter/ }).click();
  await expect(page.getByLabel("PDF-sida 1", { exact: true })).toBeVisible();
  expect(downloads).toBe(2);
});

test("failed editor field lookup can be retried in place", async ({ page }) => {
  await workspace(page, [{
    id: editorEnvelopeId, organization_id: org, title: "Läsfel fält", status: "draft",
    generation: 1, updated_at: "2026-11-15T23:30:00Z",
  }]);
  let broken = true;
  await page.route("**/v1/envelopes/*/prepare?**", route => broken
    ? route.fulfill({ status: 400, json: { error: { code: "REQUEST_FAILED" } } })
    : route.fulfill({ json: { data: { envelope: { fields: [] } } } }));
  await page.getByRole("button", { name: "Öppna Läsfel fält" }).click();
  await page.getByRole("button", { name: /Uppgifter/ }).click();
  const save = page.getByRole("button", { name: "Spara dokumentfält" });
  await expect(save).toBeDisabled();
  broken = false;
  await page.getByRole("button", { name: "Hämta dokumentfält igen" }).click();
  await expect(save).toBeEnabled();
});

test("PDF template field can be moved to another page and placed with the keyboard", async ({ page }) => {
  await workspace(page);
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 800]);
  pdf.addPage([600, 800]);
  const bytes = Buffer.from(await pdf.save());
  let fields: Array<{ page: number; x: number; y: number }> = [];
  await page.route("**/storage/v1/object/al-documents/**", route => route.fulfill({ json: { Key: "stored" } }));
  await page.route("**/rest/v1/rpc/al_save_pdf_template", route => {
    const body = route.request().postDataJSON();
    fields = body.p_fields;
    return route.fulfill({ json: { ...editorTemplate, fields, pdf_path: body.p_path } });
  });
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await page.getByRole("button", { name: "Ny PDF-mall" }).click();
  await page.getByLabel("Mallens PDF", { exact: true }).setInputFiles({
    name: "Testmall.pdf", mimeType: "application/pdf", buffer: bytes,
  });
  await page.getByRole("button", { name: "Lägg till fält" }).click();
  await page.getByLabel("Flytta fält till sida").selectOption("1");
  await expect(page.getByLabel("PDF-sida 2", { exact: true })).toBeVisible();
  const placement = page.getByRole("group", { name: "Positionsyta för valt mallfält" });
  await placement.press("ArrowRight");
  await placement.press("Shift+ArrowDown");
  await page.getByRole("button", { name: "Spara PDF-mall" }).click();
  await expect.poll(() => fields.length).toBe(1);
  expect(fields[0]).toMatchObject({ page: 1, x: 0.11, y: 0.15 });
});

test("the closed mobile sidebar is skipped by keyboard navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspace(page);
  const menu = page.getByRole("button", { name: "Öppna meny" });
  await expect(menu).toBeVisible();
  await expect(page.locator(".sidebar")).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(menu).toBeFocused();
  await menu.press("Enter");
  await expect(page.locator(".sidebar")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".sidebar")).toBeHidden();
  await expect(menu).toBeFocused();
});

test("oversized generated PDF is rejected before creating a draft", async ({ page }) => {
  const template = { ...editorTemplate, pdf_path: org + "/templates/large.pdf" };
  await workspace(page, [], [], [template]);
  const { PDFDocument } = await import("pdf-lib");
  const { randomBytes } = await import("node:crypto");
  const limit = 10 * 1024 * 1024;
  const attachment = randomBytes(limit);
  async function makePdf(size: number) {
    const pdf = await PDFDocument.create();
    pdf.addPage([600, 800]);
    await pdf.attach(attachment.subarray(0, size), "data.bin");
    return pdf.save();
  }
  const sampleSize = limit - 8192;
  const sample = await makePdf(sampleSize);
  const bytes = Buffer.from(await makePdf(sampleSize + limit - sample.byteLength - 100));
  expect(bytes.byteLength).toBeLessThanOrEqual(limit);
  expect(bytes.byteLength).toBeGreaterThan(limit - 200);
  let drafts = 0;
  await page.route("**/rest/v1/rpc/al_create_draft_once", route => {
    drafts++;
    return route.fulfill({ json: null });
  });
  await page.route("**/storage/v1/object/al-documents/**", route => route.fulfill({
    body: bytes, contentType: "application/pdf",
  }));
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await page.getByRole("button", { name: "Använd mall" }).click();
  await page.getByLabel("Kundnamn · sida 1").fill("Testvärde");
  await page.getByRole("button", { name: "Skapa avtal med ifylld PDF" }).click();
  await expect(page.getByRole("alert")).toContainText("PDF-filen får vara högst 10 MB.", { timeout: 10000 });
  expect(drafts).toBe(0);
});

test("sent and completed agreements open on follow-up while drafts open in the editor", async ({ page }) => {
  const cases = [
    { id: editorEnvelopeId, title: "Klart avtal", status: "completed" },
    { id: "eeee3333-3333-4333-8333-333333333333", title: "Skickat avtal", status: "sent" },
    { id: "ffff3333-3333-4333-8333-333333333333", title: "Öppet utkast", status: "draft" },
  ];
  await workspace(page, cases.map(row => ({
    ...row, organization_id: org, generation: 1, updated_at: "2026-11-15T23:30:00Z",
  })));
  await page.getByRole("button", { name: "Öppna Klart avtal" }).click();
  await expect(page.getByRole("heading", { name: "Avtalsuppföljning" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hämta dokument och bevispaket" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Skicka för signering" })).toHaveCount(0);
  await page.getByRole("button", { name: "Tillbaka till översikt" }).click();
  await page.getByRole("button", { name: "Visa alla" }).click();
  await page.getByRole("button", { name: "Öppna Skickat avtal" }).click();
  await expect(page.getByRole("heading", { name: "Avtalsuppföljning" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Återkalla utskick" })).toBeEnabled();
  await page.getByRole("button", { name: "Tillbaka till avtal" }).click();
  await page.getByRole("button", { name: "Öppna Öppet utkast" }).click();
  await expect(page.getByRole("heading", { name: "Lägg till ditt dokument" })).toBeVisible();
});

test("agreement address survives refresh and keeps the original return view", async ({ page }) => {
  const title = "Avtal med beständig adress";
  await workspace(page, [{
    id: editorEnvelopeId, title, organization_id: org, status: "draft",
    generation: 1, updated_at: "2026-11-15T23:30:00Z",
  }]);
  const open = page.getByRole("button", { name: `Öppna ${title}` });
  await open.click();
  const link = new URL(page.url());
  expect(link.pathname).toBe("/app");
  expect(link.searchParams.get("avtal")).toBe(editorEnvelopeId);
  expect(link.searchParams.get("arbetsyta")).toBe(org);
  await page.reload();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Tillbaka till översikt" }).click();
  await expect(open).toBeFocused();
  expect(new URL(page.url()).searchParams.get("avtal")).toBeNull();
});

test("agreement address cannot select a workspace outside the user's memberships", async ({ page }) => {
  await workspace(page);
  let scopedReads = 0;
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/al_envelopes") && url.searchParams.has("id")) scopedReads++;
  });
  const deniedOrg = "99999999-9999-4999-8999-999999999999";
  await page.goto(`/app?avtal=${editorEnvelopeId}&arbetsyta=${deniedOrg}`);
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Alla avtal", exact: true })).toBeVisible();
  expect(scopedReads).toBe(0);
  expect(new URL(page.url()).searchParams.get("avtal")).toBeNull();
});

test("agreement follow-up shows the stored deadline and the sender's decline explanation", async ({ page }) => {
  await workspace(page, [{
    id: editorEnvelopeId, title: "Nekat testavtal", organization_id: org, status: "declined",
    generation: 1, updated_at: "2026-11-15T23:30:00Z",
  }]);
  await page.route("**/rest/v1/rpc/al_agreement_followup", route => route.fulfill({
    json: { expiresAt: "2026-12-03T16:00:00Z", declined: { recipientName: "Testmottagare", reason: "Fel avtalsuppgift" } },
  }));
  await page.getByRole("button", { name: "Öppna Nekat testavtal" }).click();
  await expect(page.getByText("2026-12-03 17:00:00 (svensk tid)", { exact: true })).toBeVisible();
  await expect(page.getByText("Skäl från Testmottagare")).toBeVisible();
  await expect(page.getByText("Fel avtalsuppgift", { exact: false })).toBeVisible();
});

test("team member emails identify members when the administrator changes roles", async ({ page }) => {
  await workspace(page);
  const target = "77777777-7777-4777-8777-777777777777";
  await page.route("**/rest/v1/al_memberships?**", route => route.fulfill({ json: [
    { organization_id: org, user_id: "22222222-2222-4222-8222-222222222222", role: "owner", active: true },
    { organization_id: org, user_id: target, role: "reader", active: true },
  ] }));
  await page.route("**/rest/v1/rpc/al_team_member_labels", route => route.fulfill({ json: {
    [target]: "medlem@example.invalid",
  } }));
  let changed: unknown;
  await page.route("**/rest/v1/rpc/al_set_member_role", route => {
    changed = route.request().postDataJSON();
    return route.fulfill({ json: {} });
  });
  await page.getByRole("button", { name: "Företag & team" }).click();
  await page.getByRole("tab", { name: "Team" }).click();
  const member = page.locator("form").filter({ hasText: "medlem@example.invalid" });
  await member.getByLabel("Roll").selectOption("sender");
  await member.getByRole("button", { name: "Spara roll" }).click();
  await expect.poll(() => changed).toMatchObject({ p_user: target, p_role: "sender" });
});

test("completed signer view labels sender, deadline and expired downloads independently", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-03T15:59:50Z") });
  await page.route("**/v1/signer/view", route => route.fulfill({ json: { data: {
    title: "Färdigt mottagaravtal", senderName: "Fryst testbolag", status: "completed",
    snapshotHash: "a".repeat(64), expiresAt: "2026-12-02T16:00:00Z", downloadUntil: "2026-12-03T16:00:00Z",
    recipient: { id: editorRecipientId, name: "Testmottagaren", method: "email_approval", status: "signed" },
    fields: [], documents: [], waiting: false,
  } } }));
  await page.goto("/s/#token=" + "a".repeat(64));
  await expect(page.getByText("Skickat av Fryst testbolag")).toBeVisible();
  await expect(page.getByText("Signeringsfrist", { exact: false })).toBeVisible();
  await expect(page.getByText("Slutdokument och bevisarkiv kan hämtas till", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hämta bevisarkiv" })).toBeEnabled();
  await page.clock.fastForward(11000);
  await expect(page.getByText("Nedladdningslänken har löpt ut.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hämta bevisarkiv" })).toHaveCount(0);
});

test("accepting an invitation selects the returned workspace after memberships are reloaded", async ({ page }) => {
  await workspace(page);
  const invited = "99999999-9999-4999-8999-999999999999";
  let accepted = false;
  await page.route("**/v1/team/accept", route => {
    accepted = true;
    return route.fulfill({ json: { data: { organizationId: invited, accepted: true } } });
  });
  await page.route("**/rest/v1/al_organizations*", route => route.fulfill({
    json: accepted ? [{ id: org, name: "Äldre bolag" }, { id: invited, name: "Inbjudande bolag" }]
      : [{ id: org, name: "Äldre bolag" }],
  }));
  await page.goto("/join/#token=" + "b".repeat(64));
  await page.getByRole("button", { name: "Acceptera inbjudan" }).click();
  await expect(page.locator(".sidebar .organization")).toContainText("Inbjudande bolag");
  expect(accepted).toBe(true);
});

test("removing a document or recipient lists the fields that would be discarded", async ({ page }) => {
  const title = "Utkast med fält";
  await workspace(page, [{
    id: editorEnvelopeId, title, organization_id: org, status: "draft",
    generation: 1, updated_at: "2026-11-15T23:30:00Z",
  }], [{
    id: editorRecipientId, name: "Testmottagare", email: "test@example.invalid", method: "email_approval", position: 1,
  }], [], [{ id: editorDocId, name: "Testbilaga.pdf", status: "ready", byte_size: 100 }]);
  await page.route("**/v1/envelopes/*/prepare?**", route => route.fulfill({
    json: { data: { envelope: { fields: [{
      label: "Kontaktfält", page: 0, documentId: editorDocId, recipientId: editorRecipientId,
    }] } } },
  }));
  let removals = 0;
  page.on("request", r => { if (/al_remove_(recipient|document)$/.test(new URL(r.url()).pathname)) removals++; });
  await page.getByRole("button", { name: `Öppna ${title}` }).click();
  const documentDialog = page.waitForEvent("dialog");
  const documentClick = page.getByRole("button", { name: "Ta bort från utkast" }).click();
  const confirmDocument = await documentDialog;
  expect(confirmDocument.message()).toContain("Kontaktfält (sida 1)");
  await confirmDocument.dismiss();
  await documentClick;
  await expect(page.getByText("Testbilaga.pdf", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Till mottagare" }).click();
  const recipientDialog = page.waitForEvent("dialog");
  const recipientClick = page.getByRole("button", { name: "Ta bort", exact: true }).click();
  const confirmRecipient = await recipientDialog;
  expect(confirmRecipient.message()).toContain("Kontaktfält (sida 1)");
  await confirmRecipient.dismiss();
  await recipientClick;
  await expect(page.getByText("Testmottagare", { exact: true })).toBeVisible();
  expect(removals).toBe(0);
});

test("unsaved PDF template work is protected and invalid replacement blocks saving", async ({ page }) => {
  await workspace(page);
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await page.getByRole("button", { name: "Ny PDF-mall" }).click();
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage([600, 800]);
  const input = page.getByLabel("Mallens PDF", { exact: true });
  await input.setInputFiles({ name: "Original.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await page.getByRole("button", { name: "Lägg till fält" }).click();
  await page.getByLabel("Fältnamn").fill("Osparat fält");
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button", { name: "Tillbaka till mallar" }).click();
  await expect(page.getByLabel("Fältnamn")).toHaveValue("Osparat fält");
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button", { name: "Avtal", exact: true }).click();
  await expect(page.getByLabel("Fältnamn")).toHaveValue("Osparat fält");
  await input.setInputFiles({ name: "Fel.pdf", mimeType: "application/pdf", buffer: Buffer.from("invalid pdf") });
  await expect(page.getByText("Aktiv PDF: Original.pdf")).toBeVisible();
  await expect(page.getByRole("button", { name: "Spara PDF-mall" })).toBeDisabled();
  await page.getByRole("button", { name: "Behåll nuvarande PDF efter filfel" }).click();
  await expect(page.getByRole("button", { name: "Spara PDF-mall" })).toBeEnabled();
});

test("mobile review gates sending during a signing outage and recovers after refresh", async ({ page }) => {
  await editorWorkspace(page);
  await page.route("**/rest/v1/rpc/al_capabilities", route => route.fulfill({ json: [{ method: "email_approval", enabled: true }] }));
  await page.route("**/v1/envelopes/*/quote?**", route => route.fulfill({ json: { data: {
    generation: 1, documentIds: [editorDocId], recipientIds: [editorRecipientId], hash: "a".repeat(64),
    totalOre: 250, unitOre: 250, documents: 1, signers: 1,
    review: { title: "Mallavtal", message: "Det frysta meddelandet", expiresDays: 14, sequential: false,
      documents: [{ id: editorDocId, name: "Bilaga för granskning.pdf" }],
      recipients: [{ id: editorRecipientId, name: "Mottagaren", email: "recipient@example.invalid", method: "email_approval" }],
      fields: [] },
  } } }));
  let ready = false;
  await page.route("**/v1/status?**", route => route.fulfill({ json: { data: {
    workerFresh: ready, signingConfigured: ready, signingIssue: ready ? null : "SIGNING_WORKER_NOT_READY",
  } } }));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Mallavtal" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const review = page.getByRole("button", { name: /Granska.*skicka/ });
  await review.click();
  await expect(review).toHaveAttribute("aria-current", "step");
  const region = page.getByRole("region", { name: "Utskicksunderlag" });
  await expect(region).toContainText("Det frysta meddelandet");
  await expect(region).toContainText("Bilaga för granskning.pdf");
  await expect(page.getByRole("button", { name: "Skicka för signering" })).toBeDisabled();
  await page.getByLabel("Jag godkänner priset för detta utskick").check();
  await expect(page.getByRole("button", { name: "Skicka för signering" })).toBeDisabled();
  ready = true;
  await page.getByRole("button", { name: "Kontrollera signeringstjänsten igen" }).click();
  await expect(page.getByRole("button", { name: "Skicka för signering" })).toBeEnabled();
  await page.getByRole("button", { name: /Uppgifter/ }).click();
  await page.getByLabel("Avtalets namn").fill("Osparat avtalsnamn");
  await review.click();
  await expect(page.getByRole("button", { name: "Skicka för signering" })).toBeDisabled();
  await expect(page.getByText("Spara ändringarna under Uppgifter innan du skickar avtalet.")).toBeVisible();
});

test("month report keeps today's payment status out of historical usage", async ({ page }) => {
  await workspace(page);
  let enabled = false;
  await page.route("**/rest/v1/rpc/al_usage_by_month", route => route.fulfill({ json: {
    billing_enabled: enabled, billing_model: enabled ? "subscription" : "unconfigured",
    billing_as_of: "2026-12-03T16:00:00Z", counts: { envelope_completed: route.request().postDataJSON().p_month === "2026-10" ? 7 : 12 },
  } }));
  await page.getByRole("button", { name: "Företag & team" }).click();
  await page.getByRole("tab", { name: "Användning" }).click();
  await page.getByLabel("Månad").fill("2026-10");
  await page.getByRole("button", { name: "Visa användning" }).click();
  const report = page.locator(".operation-form").filter({ has: page.getByRole("heading", { name: "Registrerad användning för 2026-10" }) });
  const billing = page.getByRole("region", { name: "Aktuell betalstatus" });
  await expect(report).toContainText("Färdiga avtal7");
  await expect(report).not.toContainText("Betalning:");
  await expect(billing).toContainText("Betalning: Inte aktiverad");
  enabled = true;
  await page.getByRole("button", { name: "Visa användning" }).click();
  await expect(billing).toContainText("Betalning: Aktiverad");
  await expect(report).toContainText("Färdiga avtal7");
  await page.getByLabel("Månad").fill("2026-11");
  await expect(report).toHaveCount(0);
  await page.getByRole("button", { name: "Visa användning" }).click();
  const next = page.locator(".operation-form").filter({ has: page.getByRole("heading", { name: "Registrerad användning för 2026-11" }) });
  await expect(next).toContainText("Färdiga avtal12");
});

test("delivery history distinguishes recipients, provider references and pending retry times", async ({ page }) => {
  await workspace(page, [{
    id: editorEnvelopeId, organization_id: org, title: "Leveransdetaljer", status: "sent", generation: 1,
    updated_at: "2026-12-03T10:00:00Z",
  }]);
  await page.route("**/v1/envelopes/*/deliveries?**", route => route.fulfill({ json: { data: [
    { id: "one", kind: "invitation", status: "accepted", recipient_name: "Mottagare A", provider_reference: "provider-ref-123", provider_status:"delivered" },
    { id: "two", kind: "invitation", status: "pending", recipient_name: "Mottagare B", retry_at: "2026-12-03T16:00:00Z" },
    { id: "three", kind: "invitation", status: "accepted", recipient_name: "Mottagare C", provider_status:"bounced" },
  ] } }));
  await page.getByRole("button", { name: "Öppna Leveransdetaljer" }).click();
  await expect(page.locator(".list-row").filter({ hasText: "Mottagare A" })).toContainText("provider-ref-123");
  await expect(page.locator(".list-row").filter({ hasText: "Mottagare A" })).toContainText("mottagarens e-postserver");
  await expect(page.locator(".list-row").filter({ hasText: "Mottagare C" })).toContainText("E-post studsade");
  await expect(page.locator(".list-row").filter({ hasText: "Mottagare B" })).toContainText("Nästa försök: 2026-12-03 17:00:00");
});

test("ordinary upload checks the total PDF limit before sending bytes", async ({ page }) => {
  const draft = { id: editorEnvelopeId, organization_id: org, title: "Fullt avtal", status: "draft", generation: 1, updated_at: "2026-12-03T10:00:00Z" };
  await workspace(page, [draft], [], [], [{
    id: editorDocId, envelope_id: editorEnvelopeId, organization_id: org,
    name: "Befintlig bilaga.pdf", byte_size: 52428799, status: "ready", page_count: 1,
  }]);
  let writes = 0;
  await page.route("**/storage/v1/object/al-documents/**", route => {
    writes++;
    return route.fulfill({ json: {} });
  });
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage();
  await page.getByRole("button", { name: "Öppna Fullt avtal" }).click();
  await expect(page.getByText("Befintlig bilaga.pdf")).toBeVisible();
  await page.getByLabel("Ladda upp PDF").setInputFiles({
    name: "Ny bilaga.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()),
  });
  await expect(page.getByRole("alert")).toContainText("50 MB");
  expect(writes).toBe(0);
});

test("failed recipient PDF rendering leaves a verified file available for download", async ({ page }) => {
  const { createHash } = await import("node:crypto");
  const invalidPdf = Buffer.from("%PDF-1.7\n");
  const hash = createHash("sha256").update(invalidPdf).digest("hex");
  await page.route("**/v1/signer/view", route => route.fulfill({ json: { data: {
    title: "Läsbarhetskontroll", status: "sent", snapshotHash: "a".repeat(64), expiresAt: "2099-01-01",
    recipient: { id: editorRecipientId, name: "Testmottagare", method: "email_approval", status: "pending" },
    fields: [], documents: [{ id: editorDocId, name: "Bilagan.pdf", sha256: hash }],
  } } }));
  await page.route("**/v1/signer/document", route => route.fulfill({ body: invalidPdf, contentType: "application/pdf" }));
  await page.goto("/s/#token=" + "a".repeat(64));
  await page.getByRole("button", { name: "Öppna dokument Bilagan.pdf" }).click();
  await expect(page.getByRole("alert")).toContainText("PDF-sidan kunde inte visas");
  await expect(page.getByText("Ej öppnat", { exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Hämta Bilagan.pdf" }).click();
  expect((await download).suggestedFilename()).toBe("Bilagan.pdf");
  await expect(page.getByText("Hämtat för läsning", { exact: true })).toBeVisible();
});

test("adding a recipient appends after existing gapped positions", async ({ page }) => {
  const draft = { id: editorEnvelopeId, organization_id: org, title: "Mottagarordning", status: "draft", generation: 1, updated_at: "2026-12-03T10:00:00Z" };
  const existing = [2, 3].map(position => ({
    id: String(position), envelope_id: editorEnvelopeId, name: "Person " + position,
    email: position + "@example.invalid", method: "email_approval", position, status: "pending",
  }));
  await workspace(page, [draft], existing);
  await page.getByRole("button", { name: "Öppna Mottagarordning" }).click();
  await page.getByRole("button", { name: "Till mottagare" }).click();
  await expect(page.getByRole("button", { name: "Flytta upp Person 2" })).toBeDisabled();
  await page.getByLabel("Namn", { exact: true }).fill("Person 4");
  await page.getByLabel("E-post", { exact: true }).fill("4@example.invalid");
  const saved = page.waitForRequest(request => request.url().endsWith("/rpc/al_add_recipient"));
  await page.getByRole("button", { name: "Lägg till mottagare" }).click();
  expect((await saved).postDataJSON().p_position).toBe(4);
  await expect(page.getByText("Person 4", { exact: true })).toBeVisible();
});

test("templates distinguish reusable fields from PDF forms", async ({ page }) => {
  const pdfTemplate = { ...editorTemplate, id: "pdf-template", name: "Avtalsblankett", pdf_path: org + "/templates/form.pdf" };
  await workspace(page, [], [], [editorTemplate, pdfTemplate]);
  await page.getByRole("button", { name: "Mallar", exact: true }).click();
  await expect(page.getByRole("region", { name: "Fältmallar" }).locator(".template-row")).toHaveCount(1);
  await expect(page.getByRole("region", { name: "PDF-mallar" })).toContainText("Avtalsblankett");
  await expect(page.getByText("2 av 2 mallar")).toBeVisible();
});

test("settings show a confirmed payment period from the backend", async ({ page }) => {
  await workspace(page);
  await page.route("**/rest/v1/rpc/al_my_payment_status", route => route.fulfill({
    json: { model: "subscription", enabled: true, apiAccess: true, paidUntil: "2099-12-01T00:00:00Z" },
  }));
  await page.getByRole("button", { name: "Inställningar", exact: true }).click();
  await expect(page.getByText("Aktiv betalperiod", { exact: true })).toBeVisible();
  await expect(page.getByText("Ingen betalning aktiverad", { exact: true })).toHaveCount(0);
});

test("an uncertain upload retry verifies and registers the same stored PDF", async ({ page }) => {
  const draft = { id: editorEnvelopeId, organization_id: org, title: "Återupptagen PDF", status: "draft", generation: 1, updated_at: "2026-12-03T10:00:00Z" };
  await workspace(page, [draft]);
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = Buffer.from(await pdf.save());
  let post = 0;
  let storedPath = "";
  await page.route("**/storage/v1/object/al-documents/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "POST") {
      post++;
      storedPath = path;
      return route.abort();
    }
    expect(path).toBe(storedPath);
    return route.fulfill({ contentType:"application/pdf", body: bytes });
  });
  await page.route("**/rest/v1/rpc/al_register_document", route => {
    const body = route.request().postDataJSON();
    expect(storedPath).toContain(body.p_id);
    return route.fulfill({ json: {id:body.p_id,name:body.p_name,byte_size:body.p_byte_size,status:"pending_scan"} });
  });
  await page.getByRole("button", {name:"Öppna Återupptagen PDF"}).click();
  const input = page.getByLabel("Ladda upp PDF");
  const fixture = {name:"Bilaga.pdf",mimeType:"application/pdf",buffer:bytes};
  await input.setInputFiles(fixture);
  await expect(page.getByRole("alert")).toBeVisible();
  expect(post).toBe(1);
  await input.setInputFiles(fixture);
  await expect(page.getByText("Bilaga.pdf",{exact:true})).toBeVisible();
  expect(post).toBe(1);
});

test("an unanswered draft creation uses the same reference on retry", async ({ page }) => {
  await workspace(page);
  const requests: string[] = [];
  await page.route("**/rest/v1/rpc/al_create_draft_once", route => {
    const body = route.request().postDataJSON();
    requests.push(body.p_request_id);
    if (requests.length === 1) return route.abort();
    return route.fulfill({ json: { id:editorEnvelopeId,title:body.p_title,organization_id:org,
      status:"draft",generation:1,message:"",sequential:false,expires_days:14,updated_at:"2026-12-03T10:00:00Z" } });
  });
  await page.getByRole("button", {name:"Nytt avtal",exact:true}).click();
  await page.getByLabel("Avtalets namn").fill("Precis ett utkast");
  await page.getByRole("button", {name:"Skapa avtal"}).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", {name:"Skapa avtal"}).click();
  await expect(page.getByRole("heading", {name:"Precis ett utkast"})).toBeVisible();
  expect(requests).toHaveLength(2);
  expect(requests[0]).toBe(requests[1]);
});

test("Escape keeps unsaved field template changes when dismissal is declined", async ({ page }) => {
  await workspace(page, [], [], [editorTemplate]);
  await page.getByRole("button", {name:"Mallar",exact:true}).click();
  await page.locator(".template-row").first().click();
  await page.getByLabel("Mallnamn").fill("Osparat mallnamn");
  page.once("dialog", dialog => dialog.dismiss());
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("Mallnamn")).toHaveValue("Osparat mallnamn");
  page.once("dialog", dialog => dialog.accept());
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test('contact search reaches older contacts and discards results from a failed new search', async ({page}) => {
  await workspace(page);
  const old = { id: crypto.randomUUID(), name: "Alma Aktiv", email: "alma@example.invalid", archived: false };
  const remote = { id: crypto.randomUUID(), name: "Örjan Äldre", email: "orjan@example.invalid", archived: false };
  await page.route("**/rest/v1/rpc/al_list_workspace_contacts", route => {
    const body = route.request().postDataJSON();
    expect(body.p_org).toBe(org);
    if (body.p_query === "fel") return route.fulfill({ status: 500, json: { message: "READ_FAILED" } });
    return route.fulfill({ json: body.p_query === "Örjan" ? [remote] : [old] });
  });
  await page.getByRole("button", {name:"Företag & team"}).click();
  await expect(page.getByText(old.email)).toBeVisible();
  const search = page.getByLabel("Sök kontakt", {exact:true});
  await search.fill("Örjan");
  await expect(page.getByText(remote.email)).toBeVisible();
  await expect(page.getByText(old.email)).toHaveCount(0);
  await search.fill("fel");
  await expect(page.getByText("Kontaktregistret kunde inte läsas in.", {exact:false})).toBeVisible();
  await expect(page.getByText(remote.email)).toHaveCount(0);
  await expect(page.getByText("Inga kontakter matchar sökningen.")).toHaveCount(0);
});

test('saved contact import remains successful if the list needs a separate retry', async ({page}) => {
  await workspace(page);
  let imports = 0;
  let breakRefresh = false;
  await page.route("**/rest/v1/rpc/al_list_workspace_contacts", route => breakRefresh
    ? route.fulfill({ status: 503, json: {message:"LIST_UNAVAILABLE"} })
    : route.fulfill({ json: [] }));
  await page.route("**/v1/contacts/imports**", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { data: [] } });
    imports++;
    breakRefresh = true;
    return route.fulfill({ json: { data: {requestId:route.request().postDataJSON().requestId,created:1,skipped:0,archivedSkipped:0} } });
  });
  await page.getByRole("button", {name:"Företag & team"}).click();
  await page.getByLabel("CSV-fil med kontakter").setInputFiles({
    name:"kontakter.csv", mimeType:"text/csv", buffer:Buffer.from("Namn;E-post\nTest Namn;testnamn@example.invalid\n"),
  });
  await page.getByRole("button", {name:"Bekräfta kontaktimport"}).click();
  await expect(page.getByText("Import klar:", {exact:false})).toBeVisible();
  await expect(page.getByText("Importen sparades. Kontaktlistan kunde inte uppdateras.")).toBeVisible();
  breakRefresh = false;
  await page.getByRole("button", {name:"Försök igen",exact:true}).click();
  await expect(page.getByText("Kontaktregistret kunde inte läsas in.", {exact:false})).toHaveCount(0);
  expect(imports).toBe(1);
});

test('agreement overview fetches five records and a page change ignores a pending signed detail', async ({page}) => {
  const historical = Array.from({ length: 205 }, (_, i) => ({
    id: '55000000-0000-4000-8000-' + String(i).padStart(12, '0'), organization_id:org,
    title:'Historikavtal ' + String(i).padStart(3,'0'), status:'completed', generation:1,
    updated_at:new Date(Date.UTC(2026, 10, 17, 0, i)).toISOString(),
  }));
  const detail = historical[0];
  const recentLimits: string[] = [];
  const cursorIds: (string|null)[] = [];
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/al_envelopes') && !url.searchParams.has('id')) recentLimits.push(url.searchParams.get('limit') ?? '');
    if (url.pathname.endsWith('/al_list_workspace_agreements')) cursorIds.push(request.postDataJSON().p_after_id);
  });
  await workspace(page, historical);
  await expect(page.getByRole('button',{name:'Öppna Historikavtal 204',exact:true})).toBeVisible();
  expect(recentLimits.length).toBeGreaterThan(0);
  expect(recentLimits.every(limit => limit === '5')).toBe(true);
  expect(cursorIds).toEqual([]);
  await page.getByRole('button',{name:'Avtal',exact:true}).click();
  await expect(page.getByRole('button',{name:'Öppna Historikavtal 105',exact:true})).toBeVisible();
  await page.route('**/v1/signed-search?**', route => route.fulfill({
    json:{data:{items:[{...detail,finalized_at:detail.updated_at}],nextCursor:null}},
  }));
  let requested = false;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/rest/v1/al_envelopes?**', async route => {
    if (!new URL(route.request().url()).searchParams.has('id')) return route.fallback();
    requested = true;
    await wait;
    return route.fulfill({ json: detail });
  });
  await page.getByLabel('Namn, företag, organisationsnummer eller e-post').fill('Första');
  await page.getByRole('button',{name:'Sök signerade avtal',exact:true}).click();
  await page.getByRole('button',{name:'Öppna avtal Historikavtal 000',exact:true}).click();
  await expect.poll(() => requested).toBe(true);
  await page.getByRole('button',{name:'Nästa sida',exact:true}).click();
  await expect(page.getByText('Sida 2',{exact:true})).toBeVisible();
  release();
  await expect(page.getByRole('button',{name:'Öppna Historikavtal 104',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:detail.title,exact:true})).toHaveCount(0);
  expect(cursorIds).toEqual([null,historical[105].id]);
});

test('failed new signed search clears prior rows while a failed next page preserves the labelled selection', async ({page}) => {
  await workspace(page);
  await page.route('**/v1/signed-search?**', route => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('query') === 'Fel' || params.has('cursor'))
      return route.fulfill({status:503,json:{error:{code:'TEMPORARY_FAILURE'}}});
    return route.fulfill({json:{data:{
      items:[{id:editorEnvelopeId,title:'Befintligt resultat',company:'Bolag',finalized_at:'2026-11-17T08:00:00Z'}],
      nextCursor:editorEnvelopeId,
    }}});
  });
  await page.getByRole('button',{name:'Avtal',exact:true}).click();
  const search = page.getByLabel('Namn, företag, organisationsnummer eller e-post');
  await search.fill('Första');
  await page.getByRole('button',{name:'Sök signerade avtal',exact:true}).click();
  await expect(page.getByText('Befintligt resultat',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Visa fler signerade avtal'}).click();
  await expect(page.locator('.signed-search').getByRole('alert')).toBeVisible();
  await expect(page.getByText('Resultat för ”Första”')).toBeVisible();
  await expect(page.getByText('Befintligt resultat',{exact:true})).toBeVisible();
  await search.fill('Fel');
  await page.getByRole('button',{name:'Sök signerade avtal',exact:true}).click();
  await expect(page.locator('.signed-search').getByRole('alert')).toBeVisible();
  await expect(page.getByText('Befintligt resultat',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Resultat för ”Första”')).toHaveCount(0);
});

test('workspace owner grants and revokes case access to exactly one agreement', async ({page}) => {
  await workspace(page);
  const grantId = "98919161-8ac1-4d02-92c7-a1ab16c41cc4";
  const staff = "b9de5877-37b4-4bd6-b89f-aad73ba3907a";
  const expires = "2099-12-06T22:00:00Z";
  const changes: string[] = [];
  let active: boolean|null = null;
  await page.route("**/rest/v1/rpc/al_manage_agreement_support", route => {
    const body = route.request().postDataJSON();
    expect(body.p_org).toBe(org);
    changes.push(body.p_action);
    if(body.p_action==="grant"){
      expect(body).toMatchObject({p_envelope:editorEnvelopeId,p_support_user:staff,p_case:"CASE-304"});
      active=true;
    }
    if(body.p_action==="revoke"){
      expect(body.p_grant).toBe(grantId);
      active=false;
    }
    return route.fulfill({ json:body.p_action==="list" ? active===null ? []
      : [{id:grantId,envelope_id:editorEnvelopeId,case_reference:"CASE-304",expires_at:expires,revoked_at:active?null:expires}]
      : {id:grantId,expiresAt:expires} });
  });
  await page.getByRole("button",{name:"Företag & team"}).click();
  await page.getByRole("tab",{name:"Företagsprofil"}).click();
  await page.getByText("Supportåtkomst till avtal",{exact:true}).click();
  await page.getByLabel("Ärendereferens").fill("CASE-304");
  await page.getByLabel("Avtals-ID",{exact:true}).fill(editorEnvelopeId);
  await page.getByLabel("Supportmedarbetarens användar-ID").fill(staff);
  await page.getByRole("button",{name:"Ge tidsbegränsad åtkomst"}).click();
  await expect(page.getByText("Åtkomst-ID "+grantId)).toBeVisible();
  await page.getByRole("button",{name:"Återkalla supportåtkomst"}).click();
  await expect(page.getByText("Supportåtkomsten har återkallats.")).toBeVisible();
  await expect(page.getByRole("button",{name:"Hämta senaste supportåtkomster"})).toBeEnabled();
  expect(changes).toEqual(["grant","list","revoke","list"]);
});

test("template draft creation keeps its request when the first response is lost", async ({page}) => {
  const template={...editorTemplate,pdf_path:org+"/templates/replay.pdf"};
  await workspace(page,[],[],[template]);
  const {PDFDocument}=await import("pdf-lib");
  const source=await PDFDocument.create();
  source.addPage();
  const bytes=Buffer.from(await source.save());
  await page.route("**/storage/v1/object/al-documents/**",route => route.request().method()==="GET"
    ? route.fulfill({body:bytes,contentType:"application/pdf"}) : route.fulfill({json:{Key:"stored"}}));
  const attempts:string[]=[];
  await page.route("**/rest/v1/rpc/al_create_draft_once",route => {
    attempts.push(route.request().postDataJSON().p_request_id);
    return attempts.length===1 ? route.abort("failed") : route.fulfill({json:{
      id:editorEnvelopeId,title:"Kundavtal",organization_id:org,status:"draft",generation:1,updated_at:"2026-12-06T12:00:00Z",
    }});
  });
  await page.route("**/rest/v1/rpc/al_register_document",route => route.fulfill({json:{id:editorDocId,status:"pending_scan"}}));
  await page.getByRole("button",{name:"Mallar",exact:true}).click();
  await page.getByRole("button",{name:"Använd mall"}).click();
  await page.getByLabel("Avtalets namn").fill("Kundavtal");
  await page.getByLabel("Kundnamn · sida 1").fill("Testkund");
  const submit=page.getByRole("button",{name:"Skapa avtal med ifylld PDF"});
  await submit.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await submit.click();
  await expect(page.getByRole("heading",{name:"Kundavtal"})).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toBe(attempts[0]);
});

test("workspace checklist recovers from a membership read failure",async({page})=>{
  await workspace(page);
  let broken=true;
  await page.route("**/rest/v1/al_memberships?**",route=>{
    const params=new URL(route.request().url()).searchParams;
    if(params.get("select")!=="user_id")return route.fallback();
    expect(params.get("limit")).toBe("2");
    return broken?route.fulfill({status:400,json:{message:"UNAVAILABLE"}})
      :route.fulfill({json:[{user_id:"one"},{user_id:"two"}]});
  });
  await page.reload();
  await expect(page.getByText("Medlemskapet kunde inte kontrolleras.")).toBeVisible();
  broken=false;
  await page.getByRole("button",{name:"Kontrollera medlemskap igen"}).click();
  await expect(page.getByText("Bjud in en kollega med rätt behörighet.")).toBeVisible();
});

test("webhook creation keeps its receipt when reloading the list fails",async({page})=>{
  await workspace(page);
  let saved=false;
  await page.route("**/rest/v1/al_webhook_endpoints?**",route=>saved
    ?route.fulfill({status:400,json:{message:"UNAVAILABLE"}})
    :route.fulfill({json:[]}));
  await page.route("**/v1/webhooks",route=>{
    saved=true;
    return route.fulfill({json:{data:{id:"saved-hook",secret:"test-one-time-secret"}}});
  });
  await page.getByRole("button",{name:"API & integration",exact:true}).click();
  const input=page.getByLabel("Mottagaradress (HTTPS)");
  await input.fill("https://test.example/webhook");
  await page.getByRole("button",{name:"Lägg till webhook"}).click();
  await expect(input).toHaveValue("");
  await expect(page.getByText("Ändringen sparades. Listan kunde inte uppdateras.",{exact:false})).toBeVisible();
  await expect(page.getByText("test-one-time-secret",{exact:true})).toBeVisible();
  await expect(page.getByRole("status").filter({hasText:"test-one-time-secret"})).toHaveCount(0);
});

test("template scan uses the same stored PDF after an interrupted upload",async({page})=>{
  await workspace(page);
  const {PDFDocument}=await import("pdf-lib");
  const pdf=await PDFDocument.create();
  pdf.addPage();
  let uploads=0;
  let storedPath="";
  let scannedPath="";
  await page.route("**/storage/v1/object/al-documents/**",route=>{
    uploads++;
    storedPath=new URL(route.request().url()).pathname.split("/al-documents/")[1];
    return route.abort("failed");
  });
  await page.route("**/rest/v1/rpc/al_request_template_scan",route=>{
    scannedPath=route.request().postDataJSON().p_path;
    return route.fulfill({json:"ready"});
  });
  await page.route("**/rest/v1/rpc/al_save_pdf_template",route=>route.fulfill({json:{
    ...editorTemplate,name:"Återupptagen mall",pdf_path:scannedPath,
  }}));
  await page.getByRole("button",{name:"Mallar",exact:true}).click();
  await page.getByRole("button",{name:"Ny PDF-mall"}).click();
  await page.getByLabel("Mallens PDF",{exact:true}).setInputFiles({
    name:"Återupptagen mall.pdf",mimeType:"application/pdf",buffer:Buffer.from(await pdf.save()),
  });
  await page.getByRole("button",{name:"Lägg till fält"}).click();
  const save=page.getByRole("button",{name:"Spara PDF-mall"});
  await save.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await save.click();
  await expect(page.getByRole("button",{name:"Redigera Återupptagen mall"})).toBeVisible();
  expect(uploads).toBe(1);
  expect(scannedPath).toBe(storedPath);
});

test("agreement page failure keeps the previous page available",async({page})=>{
  await workspace(page);
  const rows=Array.from({length:101},(_,index)=>({
    id:crypto.randomUUID(),title:"Avtal "+index,organization_id:org,status:"draft",
    generation:1,updated_at:"2026-12-06T12:00:00Z",
  }));
  await page.route("**/rest/v1/rpc/al_list_workspace_agreements",route=>route.request().postDataJSON().p_after_id
    ?route.fulfill({status:503,json:{message:"UNAVAILABLE"}})
    :route.fulfill({json:rows}));
  await page.getByRole("button",{name:"Avtal",exact:true}).click();
  await page.getByRole("button",{name:"Nästa sida"}).click();
  await expect(page.getByText("Avtalslistan kunde inte läsas in.",{exact:false})).toBeVisible();
  await page.getByRole("button",{name:"Föregående sida"}).click();
  await expect(page.getByRole("button",{name:"Öppna Avtal 0",exact:true})).toBeVisible();
});

test("contact pagination retries the failed cursor without losing the first page",async({page})=>{
  await workspace(page);
  const rows=Array.from({length:201},(_,i)=>({
    id:crypto.randomUUID(),name:"Kontakt "+i,email:"contact-"+i+"@example.invalid",company:"",archived:false,
  }));
  let failed=false;
  const cursors:string[]=[];
  await page.route("**/rest/v1/rpc/al_list_workspace_contacts",route=>{
    const args=route.request().postDataJSON();
    if(!args.p_after_id)return route.fulfill({json:rows});
    cursors.push(args.p_after_id);
    if(!failed){
      failed=true;
      return route.fulfill({status:503,json:{message:"UNAVAILABLE"}});
    }
    return route.fulfill({json:[rows[200]]});
  });
  await page.getByRole("button",{name:"Företag & team",exact:true}).click();
  await page.getByRole("button",{name:"Visa fler kontakter"}).click();
  await expect(page.getByText("Kontaktregistret kunde inte läsas in.",{exact:false})).toBeVisible();
  await page.getByRole("button",{name:"Försök igen",exact:true}).click();
  await expect(page.getByText("Kontakt 200",{exact:true})).toBeVisible();
  await expect(page.getByText("Kontakt 0",{exact:true})).toBeVisible();
  expect(cursors).toEqual([rows[199].id,rows[199].id]);
});

test("visible support status closes when its grant expires",async({page})=>{
  await workspace(page);
  await page.clock.install();
  await page.route("**/rest/v1/rpc/al_platform",route=>{
    const action=route.request().postDataJSON().p_action;
    return route.fulfill({json:action==="status"?{admin:true}:action==="list"
      ?[{id:org,name:"Bolag med support",members:1}]
      :{organization:{id:org,name:"Bolag med support"},members:[],agreements:[],entitlement:null,audit:[]}});
  });
  const now=await page.evaluate(()=>Date.now());
  await page.route("**/rest/v1/rpc/al_read_agreement_support",route=>route.fulfill({json:{
    id:editorEnvelopeId,title:"Avtal i supportärendet",status:"draft",
    updatedAt:new Date(now).toISOString(),caseReference:"CASE-414",expiresAt:new Date(now+60000).toISOString(),
  }}));
  await page.goto("/admin");
  await page.getByRole("button",{name:"Öppna Bolag med support"}).click();
  await page.getByText("Avtalsstatus i supportärende",{exact:true}).click();
  await page.getByLabel("Åtkomst-ID").fill(editorEnvelopeId);
  await page.getByRole("button",{name:"Visa avtalsstatus"}).click();
  await expect(page.getByText("Avtal i supportärendet",{exact:true})).toBeVisible();
  await page.clock.fastForward(61000);
  await expect(page.getByText("Avtal i supportärendet",{exact:true})).toHaveCount(0);
  await expect(page.getByText("Supportåtkomsten har gått ut.",{exact:true})).toBeVisible();
});

test("signer keeps the same decline after an ambiguous rate limit and malformed response",async({page})=>{
  const decisions:unknown[]=[];
  await page.route("**/v1/signer/view",route=>route.fulfill({json:{data:{
    title:"Avtal för omförsök",status:"sent",snapshotHash:"a".repeat(64),expiresAt:"2099-01-01",
    recipient:{id:editorRecipientId,name:"Anna",status:"pending"},fields:[],documents:[],
  }}}));
  await page.route("**/v1/signer/decide",route=>{
    decisions.push(route.request().postDataJSON().decision);
    if(decisions.length===1)return route.fulfill({status:429,json:{error:{code:"RATE_LIMITED"}}});
    if(decisions.length===2)return route.fulfill({status:200,body:"not JSON"});
    return route.fulfill({json:{data:{status:"declined",envelopeStatus:"declined"}}});
  });
  await page.goto("/s/#token="+"a".repeat(64));
  await page.getByRole("button",{name:"Neka avtalet",exact:true}).click();
  await page.getByLabel("Orsak (valfritt)").fill("Det svar som ska bevaras");
  await page.getByRole("button",{name:"Bekräfta att jag nekar avtalet"}).click();
  const retry=page.getByRole("button",{name:"Försök registrera nekandet igen"});
  await expect(page.getByLabel("Orsak (valfritt)")).toBeDisabled();
  await retry.click();
  await expect(page.getByText("Tjänsten gav ett oväntat svar.",{exact:false})).toBeVisible();
  await retry.click();
  await expect(page.getByRole("heading",{name:"Du har nekat avtalet."})).toBeVisible();
  expect(decisions).toEqual([decisions[0],decisions[0],decisions[0]]);
});

test("signing form cannot submit before all documents are reviewed and closes at the deadline",async({page})=>{
  await page.clock.install({time:new Date("2026-12-06T15:00:00Z")});
  let requests=0;
  await page.route("**/v1/signer/view",route=>route.fulfill({json:{data:{
    title:"Avtal med tidsfrist",status:"sent",snapshotHash:"a".repeat(64),expiresAt:"2026-12-06T15:01:00Z",
    recipient:{id:editorRecipientId,name:"Anna Andersson",status:"pending"},fields:[],
    documents:[{id:editorDocId,name:"Oläsad bilaga.pdf",sha256:"b".repeat(64)}],
  }}}));
  await page.route("**/v1/signer/decide",route=>{requests++;return route.fulfill({status:500,json:{error:{code:"UNEXPECTED"}}});});
  await page.goto("/s/#token="+"a".repeat(64));
  await page.getByLabel("Personnummer",{exact:false}).fill("199001010017");
  await page.getByRole("checkbox").check();
  await page.locator("form").evaluate(form=>(form as HTMLFormElement).requestSubmit());
  expect(requests).toBe(0);
  await expect(page.getByRole("button",{name:"Godkänn avtal"})).toBeDisabled();
  await page.clock.fastForward(61000);
  await expect(page.getByText("Signeringsfristen har gått ut eller signeringen är avslutad.")).toBeVisible();
  await expect(page.getByRole("button",{name:"Neka avtalet",exact:true})).toHaveCount(0);
  expect(requests).toBe(0);
});

test("signing link can recover a failed initial view inside the same page",async({page})=>{
  let requests=0;
  let navigations=0;
  page.on("framenavigated", frame=>{if(frame===page.mainFrame())navigations++;});
  await page.route("**/v1/signer/view",route=>{
    if(++requests===1)return route.abort("failed");
    return route.fulfill({json:{data:{
      title:"Öppnat efter omförsök",status:"sent",snapshotHash:"a".repeat(64),expiresAt:"2099-01-01",
      recipient:{id:editorRecipientId,name:"Anna",status:"pending"},fields:[],documents:[],
    }}});
  });
  await page.goto("/s/#token="+"a".repeat(64));
  await expect(page.getByText("Anslutningen avbröts.",{exact:false})).toBeVisible();
  const previous=navigations;
  await page.getByRole("button",{name:"Öppna länken igen"}).click();
  await expect(page.getByRole("heading",{name:"Öppnat efter omförsök"})).toBeVisible();
  expect(navigations).toBe(previous);
});

test("a revoked signing link removes the waiting agreement from view",async({page})=>{
  let revoked=false;
  await page.route("**/v1/signer/view",route=>revoked
    ?route.fulfill({status:401,json:{error:{code:"INVALID_SIGNING_LINK"}}})
    :route.fulfill({json:{data:{
      title:"Avtal med återkallad länk",status:"sent",snapshotHash:"a".repeat(64),expiresAt:"2099-01-01",waiting:true,
      recipient:{id:editorRecipientId,name:"Anna",status:"pending"},fields:[],documents:[],
    }}}));
  await page.goto("/s/#token="+"a".repeat(64));
  await expect(page.getByRole("heading",{name:"Avtal med återkallad länk"})).toBeVisible();
  revoked=true;
  await page.getByRole("button",{name:"Kontrollera status igen"}).click();
  await expect(page.getByRole("heading",{name:"Signeringslänken kan inte öppnas"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Avtal med återkallad länk"})).toHaveCount(0);
});

test("opening another signing token in the same tab replaces the previous agreement",async({page})=>{
  const tokens:string[]=[];
  await page.route("**/v1/signer/view",route=>{
    const token=route.request().postDataJSON().token;
    tokens.push(token);
    const first=token.startsWith("a");
    return route.fulfill({json:{data:{
      title:first?"Första privata avtalet":"Andra privata avtalet",status:"sent",snapshotHash:(first?"a":"b").repeat(64),
      expiresAt:"2099-01-01",recipient:{id:editorRecipientId,name:first?"Första personen":"Andra personen",status:"pending"},
      fields:[],documents:[],
    }}});
  });
  await page.goto("/s/#token="+"a".repeat(64));
  await expect(page.getByRole("heading",{name:"Första privata avtalet"})).toBeVisible();
  await page.getByLabel("Fullständigt namn",{exact:false}).fill("Osparad inmatning");
  await page.evaluate(()=>{location.hash="token="+"b".repeat(64);});
  await expect(page.getByRole("heading",{name:"Andra privata avtalet"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Första privata avtalet"})).toHaveCount(0);
  await expect(page.getByLabel("Fullständigt namn",{exact:false})).toHaveValue("Andra personen");
  expect(tokens).toEqual(["a".repeat(64),"b".repeat(64)]);
});

test("signed agreement pagination preserves the applied search and rejects a repeated cursor", async ({page}) => {
  await workspace(page);
  const nextId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const queries: (string | null)[] = [];
  let pages = 0;
  await page.route("**/v1/signed-search?**", route => {
    const params = new URL(route.request().url()).searchParams;
    queries.push(params.get("query"));
    const first = {id:editorEnvelopeId,title:"Signerat huvudavtal", company:"", finalized_at:null};
    if (!params.has("cursor")) return route.fulfill({json:{data:{items:[first],nextCursor:editorEnvelopeId}}});
    if (++pages === 1) return route.fulfill({json:{data:{items:[first,{id:nextId,title:"Signerat tillägg"}],nextCursor:nextId}}});
    return route.fulfill({json:{data:{items:[],nextCursor:nextId}}});
  });
  await page.getByRole("button",{name:"Avtal",exact:true}).click();
  const search = page.getByLabel("Namn, företag, organisationsnummer eller e-post");
  await search.fill("   ");
  await page.getByRole("button",{name:"Sök signerade avtal",exact:true}).click();
  await expect(page.getByText("Signerade avtal i registret")).toBeVisible();
  await search.fill("En ny sökning");
  const more = page.getByRole("button",{name:"Visa fler signerade avtal"});
  await more.click();
  await expect(page.getByText("Signerat tillägg",{exact:true})).toBeVisible();
  await expect(page.getByText("Signerat huvudavtal",{exact:true})).toHaveCount(1);
  await more.click();
  await expect(page.locator(".signed-search").getByRole("alert")).toContainText("Fler avtal kunde inte hämtas.");
  await expect(page.getByText("Signerat huvudavtal",{exact:true})).toBeVisible();
  expect(queries).toEqual(["","",""]);
});

test("delivery recovery keeps its confirmation if the refreshed history fails", async ({page}) => {
  await workspace(page, [{id:editorEnvelopeId,organization_id:org,title:"Slutdokument att starta om",status:"finalizing",generation:1,updated_at:"2026-12-03T10:00:00Z"}]);
  let sent = 0;
  let readingWorks = false;
  await page.route("**/v1/envelopes/*/deliveries?**", route => {
    if (sent && !readingWorks) return route.fulfill({status:503,json:{error:{code:"TEMPORARY_FAILURE"}}});
    return route.fulfill({json:{data:[{id:"job",kind:"finalize",status:sent?"pending":"failed",canRecover:!sent}]}});
  });
  await page.route("**/v1/envelopes/*/retry-finalize?**", route => {
    sent++;
    return route.fulfill({json:{data:{queued:true}}});
  });
  await page.getByRole("button",{name:"Öppna Slutdokument att starta om"}).click();
  const requeue = page.getByRole("button",{name:"Starta om slutdokument"});
  await requeue.click();
  await expect(page.getByText("Slutdokumenten har lagts i kö.",{exact:true})).toBeVisible();
  await expect(page.getByText("Leveransstatus kunde inte läsas in.",{exact:false})).toBeVisible();
  await expect(requeue).toBeDisabled();
  readingWorks = true;
  await page.getByRole("button",{name:"Uppdatera leveransstatus"}).click();
  await expect(page.getByText("I kö",{exact:true})).toBeVisible();
  await expect(requeue).toHaveCount(0);
  expect(sent).toBe(1);
});

test("leaving a completed agreement stops an in-flight evidence download", async ({page}) => {
  await workspace(page, [{id:editorEnvelopeId,organization_id:org,title:"Stäng före hämtning",status:"completed",generation:1,updated_at:"2026-12-03T10:00:00Z"}]);
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  let storageRequests = 0;
  await page.route("**/v1/envelopes/*/final?**", async route => {
    await gate;
    await route.fulfill({json:{data:{url:`https://${ref}.supabase.co/storage/v1/object/sign/al-final-documents/earlier.zip`}}}).catch(() => undefined);
  });
  await page.route("**/storage/v1/object/sign/al-final-documents/**", route => {
    storageRequests++;
    return route.fulfill({body:"test"});
  });
  await page.getByRole("button",{name:"Öppna Stäng före hämtning"}).click();
  const requested = page.waitForRequest("**/v1/envelopes/*/final?**");
  await page.getByRole("button",{name:"Hämta dokument och bevispaket"}).click();
  const request = await requested;
  const aborted = page.waitForEvent("requestfailed", {predicate: failed => failed === request});
  await page.getByRole("button",{name:"Tillbaka till översikt"}).click();
  release();
  await aborted;
  expect(storageRequests).toBe(0);
});

test("owner sees support authorization expire in the open list", async ({page}) => {
  await workspace(page);
  await page.clock.install();
  const now = await page.evaluate(() => Date.now());
  await page.route("**/rest/v1/rpc/al_manage_agreement_support", route => route.fulfill({json:[{
    id:"f89c1d16-469e-4e00-b2d0-77d81f7b8d5d",envelope_id:editorEnvelopeId,case_reference:"CASE-EXP",
    expires_at:new Date(now+60000).toISOString(),revoked_at:null,
  }]}));
  await page.getByRole("button",{name:"Företag & team"}).click();
  await page.getByRole("tab",{name:"Företagsprofil"}).click();
  await page.getByText("Supportåtkomst till avtal",{exact:true}).click();
  await page.getByRole("button",{name:"Hämta senaste supportåtkomster"}).click();
  await expect(page.getByRole("button",{name:"Återkalla supportåtkomst"})).toBeVisible();
  await page.clock.fastForward(61000);
  await expect(page.getByRole("button",{name:"Återkalla supportåtkomst"})).toHaveCount(0);
  await expect(page.getByText("Utgången",{exact:false})).toBeVisible();
});

test("signing review rejects an invalid quote and requests fresh approval after a price change", async ({page}) => {
  await editorWorkspace(page);
  await page.route("**/rest/v1/rpc/al_capabilities", route => route.fulfill({json:[{method:"email_approval",enabled:true}]}));
  let quoteReads = 0;
  let sends = 0;
  await page.route("**/v1/envelopes/*/quote?**", route => {
    const read = ++quoteReads;
    return route.fulfill({json:{data:{
      hash:read===1?"":String(read).repeat(64),documents:1,signers:1,unitOre:read*125,totalOre:read*125,
    }}});
  });
  await page.route("**/v1/envelopes/*/send?**", route => {
    sends++;
    return route.fulfill({status:409,json:{error:{code:"PRICE_CHANGED"}}});
  });
  await page.reload();
  await expect(page.getByRole("heading",{name:"Mallavtal"})).toBeVisible();
  await page.getByRole("button",{name:/Granska & skicka/}).click();
  const send = page.getByRole("button",{name:"Skicka för signering",exact:true});
  const approval = page.getByLabel("Jag godkänner priset för detta utskick");
  await expect(page.getByRole("alert")).toContainText("Tjänsten gav ett oväntat svar");
  await expect(send).toBeDisabled();
  await page.getByRole("button",{name:"Hämta aktuellt signeringspris"}).click();
  await approval.check();
  await send.click();
  await expect.poll(() => quoteReads).toBe(3);
  await expect(approval).toBeVisible();
  await expect(approval).not.toBeChecked();
  await expect(send).toBeDisabled();
  expect(sends).toBe(1);
});

test("confirmed recipient company save survives an unavailable draft refresh", async ({page}) => {
  await editorWorkspace(page);
  await page.route("**/rest/v1/rpc/al_capabilities", route => route.fulfill({json:[{method:"email_approval",enabled:true}]}));
  await page.route("**/v1/envelopes/*/quote?**", route => route.fulfill({json:{data:{
    hash:"a".repeat(64),documents:1,signers:1,unitOre:250,totalOre:250,
  }}}));
  let writes = 0;
  let refreshAvailable = false;
  await page.route("**/v1/envelopes/*/party?**", async route => {
    writes++;
    expect(route.request().postDataJSON()).toMatchObject({companyName:"Partex AB",registrationNumber:"5568554884"});
    await route.fulfill({json:{data:{ok:true}}});
  });
  await page.route("**/rest/v1/al_envelopes?**", route => {
    if (!writes || !new URL(route.request().url()).searchParams.has("id")) return route.fallback();
    if (!refreshAvailable) return route.fulfill({status:400,json:{message:"UNAVAILABLE"}});
    return route.fulfill({json:{id:editorEnvelopeId,organization_id:org,title:"Mallavtal",message:"",
      status:"draft",generation:2,sequential:false,expires_days:14,updated_at:"2026-11-15T23:30:00Z"}});
  });
  await page.reload();
  await expect(page.getByRole("heading",{name:"Mallavtal"})).toBeVisible();
  await page.getByRole("button",{name:/Granska & skicka/}).click();
  const approval = page.getByLabel("Jag godkänner priset för detta utskick");
  await approval.check();
  await page.getByText("Företagsuppgifter för Mottagaren",{exact:true}).click();
  const form = page.locator("details").filter({hasText:"Företagsuppgifter för Mottagaren"});
  await form.getByLabel("Företagsnamn").fill("  Partex AB  ");
  await form.getByLabel("Organisationsnummer").fill("556855-4881");
  const save = form.getByRole("button",{name:"Spara mottagarens företag"});
  await save.click();
  await expect(form.getByRole("alert")).toHaveText("Ange ett giltigt organisationsnummer med tio siffror.");
  expect(writes).toBe(0);
  await form.getByLabel("Organisationsnummer").fill("556855-4884");
  await save.click();
  await expect(form.getByText("Mottagarens företagsuppgifter har sparats.")).toBeVisible();
  await expect(page.getByText("Avtalsunderlaget kunde inte uppdateras efter ändringen.",{exact:false})).toBeVisible();
  await expect(page.getByRole("button",{name:"Skicka för signering",exact:true})).toBeDisabled();
  await expect(save).toBeDisabled();
  refreshAvailable = true;
  await page.getByRole("button",{name:"Hämta uppdaterat avtalsunderlag"}).click();
  await expect(approval).toBeVisible();
  await expect(approval).not.toBeChecked();
  expect(writes).toBe(1);
});

test("field template explains when the target PDF has too few pages", async ({page}) => {
  const state = await editorWorkspace(page);
  await page.route("**/rest/v1/al_templates?**", route => route.fulfill({json:[
    {...editorTemplate,fields:[{...editorTemplate.fields[0],page:4}]},
  ]}));
  await page.getByRole("button",{name:/Dokument/}).first().click();
  await page.getByRole("button",{name:/Uppgifter/}).click();
  await page.getByLabel("Fältmall att använda").selectOption(editorTemplate.id);
  await page.getByLabel("Mallens måldokument").selectOption(editorDocId);
  await page.getByLabel("Mottagare för Kund").selectOption(editorRecipientId);
  await expect(page.getByText("Mallen innehåller fält på sida 5. Välj en PDF med minst 5 sidor.")).toBeVisible();
  await expect(page.getByRole("button",{name:"Lägg in mallens fält"})).toBeDisabled();
  expect(state.saved()).toHaveLength(0);
});

test("rapid repeated template application copies its fields only once", async ({page}) => {
  const state = await editorWorkspace(page);
  await page.getByLabel("Fältmall att använda").selectOption(editorTemplate.id);
  await page.getByLabel("Mallens måldokument").selectOption(editorDocId);
  await page.getByLabel("Mottagare för Kund").selectOption(editorRecipientId);
  await page.getByRole("button",{name:"Lägg in mallens fält"}).evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  await page.getByRole("button",{name:"Spara dokumentfält",exact:true}).click();
  await expect.poll(() => state.saved()).toHaveLength(1);
});

test("revoked team invitation clears its visible link even when the list cannot update", async ({page}) => {
  await workspace(page);
  const id = "77777777-7777-4777-8777-777777777777";
  const expiry = "2099-12-01T10:00:00Z";
  const email = "invitee@example.invalid";
  let created = false;
  let revoked = false;
  await page.route("**/v1/team/invitations", route => {
    created = true;
    return route.fulfill({json:{data:{id,token:"c".repeat(64),expiresAt:expiry}}});
  });
  await page.route("**/v1/team/invitations?**", route => revoked
    ? route.fulfill({status:400,json:{error:{code:"REQUEST_FAILED"}}})
    : route.fulfill({json:{data:created?[{id,email,role:"sender",expires_at:expiry}]:[]}}));
  await page.route("**/v1/team/revoke", route => {
    expect(route.request().postDataJSON().id).toBe(id);
    revoked = true;
    return route.fulfill({json:{data:{revoked:true}}});
  });

  await page.getByRole("button",{name:"Företag & team",exact:true}).click();
  await page.getByRole("tab",{name:"Team",exact:true}).click();
  await page.getByLabel("E-post för inbjudan").fill(email);
  await page.getByRole("button",{name:"Skapa inbjudningslänk"}).click();
  const link = page.getByLabel("Inbjudningslänk – visas bara nu");
  await expect(link).toHaveValue(/c{64}$/);
  await page.getByRole("button",{name:"Återkalla inbjudan"}).click();
  await expect(link).toHaveCount(0);
  await expect(page.getByText("Inbjudan har återkallats.",{exact:true})).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Inbjudningslistan kunde inte hämtas.");
  await expect(page.locator(".list-row").filter({hasText:email})).toContainText("Återkallad");
});

test("replacing or damaging an invitation fragment never accepts a different saved link", async ({page}) => {
  await workspace(page);
  const tokens: string[] = [];
  await page.route("**/v1/team/accept", route => {
    tokens.push(route.request().postDataJSON().token);
    return route.fulfill({status:400,json:{error:{code:"INVALID_INVITATION"}}});
  });
  await page.goto("/join/#token=" + "a".repeat(64));
  const accept = page.getByRole("button",{name:"Acceptera inbjudan"});
  await expect(accept).toBeEnabled();
  await page.evaluate(() => { location.hash = "token=trasig"; });
  await expect(accept).toBeDisabled();
  await expect(page.getByRole("alert")).toContainText("Inbjudningslänken saknas eller är ogiltig.");
  await page.evaluate(() => { location.hash = "token=" + "b".repeat(64); });
  await expect(accept).toBeEnabled();
  await accept.click();
  await expect(page.getByRole("alert")).toContainText("annan verifierad e-postadress");
  expect(tokens).toEqual(["b".repeat(64)]);
});

test("an explicit team invitation can be accepted when browser storage is blocked for invitations", async ({page}) => {
  await workspace(page);
  await page.addInitScript(() => {
    for (const method of ["getItem","setItem","removeItem"] as const) {
      const original = Storage.prototype[method];
      Object.defineProperty(Storage.prototype, method, {value:function(this: Storage, key: string, ...args: string[]) {
        if (key === "al.join") throw new DOMException("Storage blocked","SecurityError");
        return Reflect.apply(original,this,[key,...args]);
      }});
    }
  });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  let sent = "";
  await page.route("**/v1/team/accept", route => {
    sent = route.request().postDataJSON().token;
    return route.fulfill({status:400,json:{error:{code:"INVALID_INVITATION"}}});
  });
  await page.goto("/join/#token=" + "d".repeat(64));
  await page.getByRole("button",{name:"Acceptera inbjudan"}).click();
  await expect(page.getByRole("alert")).toContainText("annan verifierad e-postadress");
  expect(sent).toBe("d".repeat(64));
  expect(errors).toEqual([]);
});

test("team invitation status expires while the list remains open", async ({page}) => {
  await workspace(page);
  await page.clock.install();
  const expiry = new Date(await page.evaluate(() => Date.now()+60000)).toISOString();
  await page.route("**/v1/team/invitations?**", route => route.fulfill({json:{data:[{
    id:"88888888-8888-4888-8888-888888888888",email:"deadline@example.invalid",role:"reader",expires_at:expiry,
  }]}}));
  await page.getByRole("button",{name:"Företag & team",exact:true}).click();
  await page.getByRole("tab",{name:"Team",exact:true}).click();
  await expect(page.getByRole("button",{name:"Återkalla inbjudan"})).toBeVisible();
  await page.clock.fastForward(61000);
  await expect(page.getByText("Utgången",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Återkalla inbjudan"})).toHaveCount(0);
});

test("late acceptance of an earlier invitation does not replace the new link in the same tab", async ({page}) => {
  await workspace(page);
  let release!: () => void;
  const responseGate = new Promise<void>(resolve => {release=resolve;});
  let requests = 0;
  await page.route("**/v1/team/accept", async route => {
    requests++;
    const token = route.request().postDataJSON().token;
    if (token === "e".repeat(64)) {
      await responseGate;
      return route.fulfill({json:{data:{accepted:true,organizationId:org}}});
    }
    expect(token).toBe("f".repeat(64));
    return route.fulfill({status:400,json:{error:{code:"INVALID_INVITATION"}}});
  });
  await page.goto("/join/#token=" + "e".repeat(64));
  const accept = page.getByRole("button",{name:"Acceptera inbjudan"});
  await accept.click();
  await expect.poll(() => requests).toBe(1);
  await page.evaluate(() => {location.hash="token="+"f".repeat(64);});
  await expect(accept).toBeEnabled();
  const response = page.waitForResponse(item => item.url().endsWith("/v1/team/accept") && item.ok());
  release();
  await (await response).finished();
  await accept.click();
  await expect(page.getByRole("alert")).toContainText("annan verifierad e-postadress");
  await expect(page).toHaveURL(/\/join\/#token=f{64}$/);
  expect(requests).toBe(2);
});

test("account code request releases the UI after timeout and rejects a blank trimmed code", async ({page}) => {
  await workspace(page);
  await page.clock.install();
  let requests = 0;
  let passwordUpdates = 0;
  await page.route("**/auth/v1/reauthenticate", route => {
    if (++requests === 1) return new Promise<void>(() => {});
    return route.fulfill({json:{}});
  });
  await page.route("**/auth/v1/user", route => {
    if (route.request().method() === "PUT") passwordUpdates++;
    return route.fulfill({json:{id:"22222222-2222-4222-8222-222222222222",email:"test@example.invalid"}});
  });
  await page.getByRole("button",{name:"Inställningar",exact:true}).click();
  const request = page.getByRole("button",{name:"Skicka verifieringskod",exact:true});
  await request.click();
  await expect.poll(() => requests).toBe(1);
  await expect(request).toBeDisabled();
  await page.clock.fastForward(13000);
  await expect(page.getByRole("alert")).toContainText("Begäran tog för lång tid.");
  await request.click();
  await page.getByLabel("Verifieringskod från e-post").fill("   ");
  await page.getByLabel("Nytt lösenord",{exact:true}).fill("syntetiskt-losenord-123");
  await page.getByLabel("Bekräfta nytt lösenord").fill("syntetiskt-losenord-123");
  await page.getByRole("button",{name:"Spara nytt lösenord"}).click();
  await expect(page.getByRole("alert")).toContainText("Ange verifieringskoden från mejlet.");
  expect(passwordUpdates).toBe(0);
});

test("contact import detects comma and asks for explicit mapping of duplicate named columns", async ({page}) => {
  await workspace(page);
  await page.getByRole("button",{name:"Företag & team",exact:true}).click();
  const file = page.getByLabel("CSV-fil med kontakter");
  await file.setInputFiles({name:"komma.csv",mimeType:"text/csv",buffer:Buffer.from(
    "Email address,Full name,Company name\nbert@example.invalid,Bertil,Bertils företag",
  )});
  await expect(page.getByLabel("CSV-avgränsare")).toHaveValue(",");
  await expect(page.getByRole("cell",{name:"Bertil",exact:true})).toBeVisible();
  await expect(page.getByRole("cell",{name:"Bertils företag",exact:true})).toBeVisible();
  await file.setInputFiles({name:"två-epostkolumner.csv",mimeType:"text/csv",buffer:Buffer.from(
    "Namn;E-post;E-post\nBertil;gammal@example.invalid;ny@example.invalid",
  )});
  const confirm = page.getByRole("button",{name:"Bekräfta kontaktimport"});
  await expect(page.getByLabel("E-postkolumn")).toHaveValue("-1");
  await expect(confirm).toBeDisabled();
  await page.getByLabel("E-postkolumn").selectOption("2");
  await expect(page.getByRole("cell",{name:"ny@example.invalid",exact:true})).toBeVisible();
  await expect(confirm).toBeEnabled();
});

test("malformed contact import receipt remains retryable with the original reference", async ({page}) => {
  await workspace(page);
  const ids:string[] = [];
  await page.route("**/v1/contacts/imports", route => {
    const {requestId} = route.request().postDataJSON();
    ids.push(requestId);
    return route.fulfill({json:{data:{requestId,created:ids.length===1?2:1,skipped:0,archivedSkipped:0}}});
  });
  await page.getByRole("button",{name:"Företag & team",exact:true}).click();
  await page.getByLabel("CSV-fil med kontakter").setInputFiles({
    name:"underlag.csv",mimeType:"text/csv",buffer:Buffer.from("Namn;E-post\nPerson;person@example.invalid"),
  });
  const confirm = page.getByRole("button",{name:"Bekräfta kontaktimport"});
  await confirm.click();
  await expect(page.getByRole("alert")).toContainText("Tjänsten gav ett oväntat svar");
  await expect(page.getByText("Import klar:",{exact:false})).toHaveCount(0);
  await page.getByRole("button",{name:"Hämta importhistorik"}).click();
  await expect(page.getByText("Ingen kontaktimport finns i historiken.")).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Tjänsten gav ett oväntat svar");
  await confirm.click();
  await expect(page.getByText("Import klar: 1 nya",{exact:false})).toBeVisible();
  expect(ids).toEqual([ids[0],ids[0]]);
});

test("late contact history read cannot replace the receipt returned after an import", async ({page}) => {
  await workspace(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release=resolve;});
  let historyRequests = 0;
  let requestId = "";
  await page.route("**/v1/contacts/imports?**", async route => {
    if (++historyRequests === 1) {
      await gate;
      return route.fulfill({json:{data:[]}});
    }
    return route.fulfill({json:{data:[{requestId,createdAt:"2026-12-03T10:00:00Z",
      result:{requestId,created:1,skipped:0,archivedSkipped:0}}]}});
  });
  await page.route("**/v1/contacts/imports", route => {
    requestId = route.request().postDataJSON().requestId;
    return route.fulfill({json:{data:{requestId,created:1,skipped:0,archivedSkipped:0}}});
  });
  await page.getByRole("button",{name:"Företag & team",exact:true}).click();
  await page.getByRole("button",{name:"Hämta importhistorik"}).click();
  await expect.poll(() => historyRequests).toBe(1);
  await page.getByLabel("CSV-fil med kontakter").setInputFiles({
    name:"underlag.csv",mimeType:"text/csv",buffer:Buffer.from("Namn;E-post\nPerson;person@example.invalid"),
  });
  await page.getByRole("button",{name:"Bekräfta kontaktimport"}).click();
  await expect(page.getByText("1 nya, 0 överhoppade",{exact:false})).toBeVisible();
  const response = page.waitForResponse(item => item.url().includes("/v1/contacts/imports?"));
  release();
  await (await response).finished();
  await expect(page.getByText("1 nya, 0 överhoppade",{exact:false})).toBeVisible();
});

test("saved contact is confirmed even when the subsequent list refresh fails", async ({page}) => {
  await workspace(page);
  let writes = 0;
  await page.route("**/rest/v1/rpc/al_save_contact", route => {
    const body = route.request().postDataJSON();
    writes++;
    expect(body).toMatchObject({p_name:"Kontakt under sparning",p_email:"new@example.invalid"});
    return route.fulfill({json:{id:"ee111111-1111-4111-8111-111111111111"}});
  });
  await page.route("**/rest/v1/rpc/al_list_workspace_contacts", route => writes
    ? route.fulfill({status:400,json:{message:"READ_FAILED"}})
    : route.fulfill({json:[]}));
  await page.getByRole("button",{name:"Företag & team",exact:true}).click();
  await page.getByLabel("Namn",{exact:true}).fill("Kontakt under sparning");
  await page.getByLabel("E-post",{exact:true}).fill("new@example.invalid");
  await page.getByRole("button",{name:"Spara kontakt",exact:true}).click();
  await expect(page.getByText("Kontakten är sparad.",{exact:true})).toBeVisible();
  await expect(page.getByText("Kontaktregistret kunde inte läsas in.",{exact:false})).toBeVisible();
  expect(writes).toBe(1);
});

test("failed agreement summary does not hide independently loaded recent agreements", async ({page}) => {
  const draft = { id:editorEnvelopeId, organization_id:org, title:"Tillgängligt avtal", status:"draft", generation:1, updated_at:"2026-11-17T10:00:00Z" };
  await workspace(page,[draft]);
  let failed = true;
  await page.route("**/rest/v1/rpc/al_workspace_agreement_overview", route => failed
    ? route.fulfill({status:400,json:{message:"SUMMARY_UNAVAILABLE"}})
    : route.fulfill({json:{total:1,draft:1,pending:0,finalizing:0,completed:0}}));
  await page.reload();
  await expect(page.getByText("Avtalssammanfattningen kunde inte läsas in.",{exact:false})).toBeVisible();
  await expect(page.getByRole("button",{name:"Öppna Tillgängligt avtal",exact:true})).toBeVisible();
  await expect(page.getByText("0 avtal i arbetsytan",{exact:true})).toHaveCount(0);
  failed = false;
  await page.getByRole("button",{name:"Uppdatera avtalssammanfattningen"}).click();
  await expect(page.getByText("1 avtal i arbetsytan",{exact:true})).toBeVisible();
});

test("agreement page refresh preserves title focus and holds CSV export until the current page is confirmed", async ({page}) => {
  const draft = { id:editorEnvelopeId, organization_id:org, title:"Avtal för omläsning", status:"draft", generation:1, updated_at:"2026-11-17T10:00:00Z" };
  await workspace(page,[draft]);
  await page.getByRole("button",{name:"Avtal",exact:true}).click();
  const opener = page.getByRole("button",{name:/^Avtal för omläsning/});
  await opener.click();
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release=resolve;});
  await page.route("**/rest/v1/rpc/al_list_workspace_agreements", async route => {
    await gate;
    return route.fulfill({json:[draft]});
  });
  await page.getByRole("button",{name:"Tillbaka till avtal",exact:true}).click();
  await expect(page.getByText("Uppdaterar avtalslistan…",{exact:true})).toBeVisible();
  const exportButton = page.getByRole("button",{name:"Exportera visade avtal (CSV)",exact:true});
  await expect(exportButton).toBeDisabled();
  await expect(opener).toBeFocused();
  release();
  await expect(exportButton).toBeEnabled();
});

test("a repeated agreement-page cursor is recoverable without a second navigation", async ({page}) => {
  const rows = Array.from({length:101},(_,index) => ({
    id:"88888888-8888-4888-8888-"+String(index).padStart(12,"0"), organization_id:org,
    title:"Avtal "+index, status:"draft", generation:1,updated_at:new Date(Date.UTC(2026,10,17,0,index)).toISOString(),
  }));
  await workspace(page);
  const cursors:(string|null)[] = [];
  await page.route("**/rest/v1/rpc/al_list_workspace_agreements", route => {
    cursors.push(route.request().postDataJSON().p_after_id);
    return route.fulfill({json:rows});
  });
  await page.getByRole("button",{name:"Avtal",exact:true}).click();
  await page.getByRole("button",{name:"Nästa sida",exact:true}).evaluate((button: HTMLButtonElement) => {
    button.click(); button.click();
  });
  await expect(page.getByText("Avtalslistan kunde inte läsas in.",{exact:false})).toBeVisible();
  await page.getByRole("button",{name:"Föregående sida",exact:true}).click();
  await expect(page.getByText("Sida 1",{exact:true})).toBeVisible();
  expect(cursors).toEqual([null,rows[99].id,null]);
});

test("changing an agreement filter discards an in-flight signed detail read", async ({page}) => {
  const agreement = { id:editorEnvelopeId, organization_id:org, title:"Försenad detalj", status:"completed", generation:1, updated_at:"2026-11-17T10:00:00Z" };
  await workspace(page,[agreement]);
  await page.getByRole("button",{name:"Avtal",exact:true}).click();
  await page.route("**/v1/signed-search?**", route => route.fulfill({json:{data:{
    items:[{...agreement,finalized_at:agreement.updated_at}],nextCursor:null,
  }}}));
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release=resolve;});
  await page.route("**/rest/v1/al_envelopes?**", async route => {
    if (!new URL(route.request().url()).searchParams.has("id")) return route.fallback();
    await gate;
    return route.fulfill({json:agreement});
  });
  await page.getByRole("button",{name:"Sök signerade avtal",exact:true}).click();
  await page.getByRole("button",{name:"Öppna avtal Försenad detalj",exact:true}).click();
  await expect(page.getByText("Öppnar avtalet…",{exact:true})).toBeVisible();
  await page.getByRole("combobox",{name:"Filtrera avtal efter status"}).selectOption("draft");
  await expect(page.getByText("Öppnar avtalet…",{exact:true})).toHaveCount(0);
  const response = page.waitForResponse(item => item.url().includes("/al_envelopes?") && new URL(item.url()).searchParams.has("id"));
  release();
  await (await response).finished();
  await expect(page.getByRole("heading",{name:"Alla avtal",exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"Försenad detalj",exact:true})).toHaveCount(0);
});

test("latest PDF selection wins when earlier template file reading finishes late", async ({page}) => {
  await workspace(page);
  await page.evaluate(() => {
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async function() {
      if (this.name === "Äldre.pdf") await new Promise<void>(resolve => {Object.assign(window, {releaseTemplatePdf:resolve});});
      return read.call(this);
    };
  });
  const {PDFDocument} = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const buffer = Buffer.from(await pdf.save());
  await page.getByRole("button",{name:"Mallar",exact:true}).click();
  await page.getByRole("button",{name:"Ny PDF-mall"}).click();
  const picker = page.getByLabel("Mallens PDF",{exact:true});
  await picker.setInputFiles({name:"Äldre.pdf",mimeType:"application/pdf",buffer});
  await page.waitForFunction(() => "releaseTemplatePdf" in window);
  await picker.setInputFiles({name:"Aktuell.pdf",mimeType:"application/pdf",buffer});
  await expect(page.getByText("Aktiv PDF: Aktuell.pdf")).toBeVisible();
  await page.evaluate(async () => {
    (window as unknown as {releaseTemplatePdf:() => void}).releaseTemplatePdf();
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(page.getByText("Aktiv PDF: Aktuell.pdf")).toBeVisible();
  await expect(page.getByLabel("Mallnamn")).toHaveValue("Aktuell");
});

test("field template save locks the form and ignores a simultaneous second submission", async ({page}) => {
  await workspace(page,[],[],[editorTemplate]);
  let saves = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release=resolve;});
  await page.route("**/rest/v1/rpc/al_save_template", async route => {
    saves++;
    await gate;
    return route.fulfill({json:{...editorTemplate,version:4,name:"En uppdaterad mall"}});
  });
  await page.getByRole("button",{name:"Mallar",exact:true}).click();
  await page.getByRole("button",{name:/Kunduppgifter/}).click();
  const dialog = page.getByRole("dialog",{name:"Redigera fältmall"});
  await dialog.getByLabel("Mallnamn").fill("En uppdaterad mall");
  await dialog.locator("form").evaluate((form:HTMLFormElement) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(dialog.getByLabel("Mallnamn")).toBeDisabled();
  await expect.poll(() => saves).toBe(1);
  release();
  await expect(dialog).toHaveCount(0);
  expect(saves).toBe(1);
});

test("PDF template field chooser switches to the selected field page", async ({page}) => {
  const {PDFDocument} = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  pdf.addPage();
  pdf.addPage();
  await workspace(page,[],[],[{...editorTemplate,pdf_path:org+"/templates/choose.pdf",
    fields:[editorTemplate.fields[0],{...editorTemplate.fields[0],id:"second-page-field",label:"Fält på andra sidan",page:1}]}]);
  const buffer = Buffer.from(await pdf.save());
  await page.route("**/storage/v1/object/al-documents/**", route => route.fulfill({body:buffer,contentType:"application/pdf"}));
  await page.getByRole("button",{name:"Mallar",exact:true}).click();
  await page.getByRole("button",{name:"Redigera Kunduppgifter"}).click();
  await page.getByLabel("Välj placerat mallfält").selectOption("second-page-field");
  await expect(page.getByLabel("Mallens PDF-sida")).toHaveValue("1");
  await expect(page.getByLabel("Fältnamn",{exact:true})).toHaveValue("Fält på andra sidan");
});

test("webhook creation validates HTTPS and blocks rapid repeat submissions", async ({page}) => {
  await workspace(page);
  let writes = 0;
  let committed = false;
  await page.route("**/rest/v1/al_webhook_endpoints?**", route => route.fulfill({json:committed
    ? [{id:"created",url:"https://receiver.example.invalid/new",active:true}] : []}));
  await page.route("**/v1/webhooks",route => {
    writes++;
    committed = true;
    return route.fulfill({json:{data:{id:"created",secret:"d".repeat(64)}}});
  });
  await page.getByRole("button",{name:"API & integration"}).click();
  const url = page.getByLabel("Mottagaradress (HTTPS)");
  const submit = page.getByRole("button",{name:"Lägg till webhook"});
  await url.fill("http://receiver.example.invalid/new");
  await submit.click();
  await expect(page.getByRole("alert")).toContainText("Ange en HTTPS-adress");
  expect(writes).toBe(0);
  await url.fill("https://receiver.example.invalid/new");
  await submit.evaluate((button: HTMLButtonElement) => {
    button.form!.requestSubmit();
    button.form!.requestSubmit();
  });
  await expect(page.getByText("d".repeat(64),{exact:true})).toBeVisible();
  await expect(submit).toBeDisabled();
  expect(writes).toBe(1);
});

test("uncertain webhook receipt requires a list reload before another creation", async ({page}) => {
  await workspace(page);
  let reads = 0;
  let writes = 0;
  await page.route("**/rest/v1/al_webhook_endpoints?**", route => {
    reads++;
    return route.fulfill({json:[]});
  });
  await page.route("**/v1/webhooks",route => {
    writes++;
    return route.fulfill({json:{data:{id:"created"}}});
  });
  await page.getByRole("button",{name:"API & integration"}).click();
  await expect(page.getByText("Inga webhooks har skapats.",{exact:true})).toBeVisible();
  await page.getByLabel("Mottagaradress (HTTPS)").fill("https://receiver.example.invalid/new");
  const submit = page.getByRole("button",{name:"Lägg till webhook"});
  await submit.click();
  await expect(page.getByText("Ändringens resultat är osäkert.",{exact:false})).toBeVisible();
  await expect(submit).toBeDisabled();
  await page.getByRole("button",{name:"Hämta webhooklista igen"}).click();
  await expect(submit).toBeEnabled();
  expect(reads).toBe(2);
  expect(writes).toBe(1);
});

test("operational status retains only the last confirmed figures when refresh data is invalid", async ({page}) => {
  await workspace(page);
  let invalid = false;
  await page.route("**/v1/status?**",route => route.fulfill({json:{data:invalid
    ? {workerFresh:false,signingConfigured:false,deliveries:null}
    : {workerFresh:true,signingConfigured:true,deliveries:{pending:3}}}}));
  await page.getByRole("button",{name:"Inställningar",exact:true}).click();
  await expect(page.getByText("I kö: 3",{exact:true})).toBeVisible();
  invalid = true;
  await page.getByRole("button",{name:"Uppdatera driftstatus"}).click();
  await expect(page.getByText("Driftstatus kunde inte hämtas.",{exact:false})).toBeVisible();
  await expect(page.getByText("Senast bekräftade driftstatus",{exact:true})).toBeVisible();
  await expect(page.getByText("I kö: 3",{exact:true})).toBeVisible();
});

test("recipient edits survive cancelled dismissal and concurrent submits save only once", async ({page}) => {
  const draft = {id:editorEnvelopeId,organization_id:org,title:"Mottagarutkast",status:"draft",generation:1,updated_at:"2026-11-17T10:00:00Z"};
  const recipient = {id:editorRecipientId,name:"Tidigare namn",email:"recipient@example.invalid",method:"email_approval",position:1};
  await workspace(page,[draft],[recipient]);
  await page.route("**/rest/v1/rpc/al_capabilities",route=>route.fulfill({json:[{method:"email_approval",enabled:true}]}));
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release=resolve;});
  await page.route("**/rest/v1/rpc/al_edit_recipient_checked",async route => {
    calls++;
    expect(route.request().postDataJSON().p_name).toBe("Uppdaterat namn");
    await gate;
    return route.fulfill({json:{...recipient,name:"Uppdaterat namn"}});
  });
  await page.reload();
  await page.getByRole("button",{name:"Öppna Mottagarutkast"}).click();
  await page.getByRole("button",{name:"Till mottagare"}).click();
  await page.getByRole("button",{name:"Redigera",exact:true}).click();
  const form = page.locator("#recipient-edit-"+editorRecipientId);
  const name = form.getByLabel("Namn",{exact:true});
  await expect(name).toBeFocused();
  await name.fill(" Uppdaterat namn ");
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button",{name:"Stäng redigering"}).click();
  await expect(name).toHaveValue(" Uppdaterat namn ");
  await form.evaluate((element: HTMLFormElement)=>{element.requestSubmit();element.requestSubmit();});
  await expect(name).toBeDisabled();
  await expect.poll(()=>calls).toBe(1);
  release();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("button",{name:"Redigera",exact:true})).toBeFocused();
  expect(calls).toBe(1);
});

test("incomplete field information prevents document removal", async ({page}) => {
  const draft = {id:editorEnvelopeId,organization_id:org,title:"Utkast för borttagning",status:"draft",generation:1,updated_at:"2026-11-17T10:00:00Z"};
  await workspace(page,[draft],[],[],[{id:editorDocId,name:"Bilaga.pdf",status:"ready",byte_size:100}]);
  await page.route("**/v1/envelopes/*/prepare?**",route=>route.fulfill({json:{data:{envelope:{}}}}));
  let removals = 0;
  await page.route("**/rest/v1/rpc/al_remove_document",route => {
    removals++;
    return route.fulfill({json:{ok:true}});
  });
  await page.getByRole("button",{name:"Öppna Utkast för borttagning"}).click();
  await page.getByRole("button",{name:"Ta bort från utkast"}).click();
  await expect(page.getByRole("alert")).toContainText("Tjänsten gav ett oväntat svar");
  await expect(page.getByText("Bilaga.pdf",{exact:true})).toBeVisible();
  expect(removals).toBe(0);
});

test("an unconfirmed draft copy cannot be submitted a second time in the same form", async ({page}) => {
  const draft = {id:editorEnvelopeId,organization_id:org,title:"Källavtal",status:"draft",generation:1,updated_at:"2026-11-17T10:00:00Z"};
  await workspace(page,[draft]);
  let writes = 0;
  await page.route("**/rest/v1/rpc/al_duplicate_draft",route => {
    writes++;
    return route.fulfill({json:{id:draft.id,organization_id:org,status:"draft"}});
  });
  await page.getByRole("button",{name:"Öppna Källavtal"}).click();
  await page.getByRole("button",{name:"Kopiera till nytt utkast"}).click();
  await expect(page.getByLabel("Nytt avtalsnamn")).toBeFocused();
  const copy = page.getByRole("button",{name:"Skapa kopia",exact:true});
  await copy.click();
  await expect(page.getByText("Kopieringen kunde inte bekräftas.",{exact:false})).toBeVisible();
  await expect(copy).toBeDisabled();
  await expect(page.getByRole("heading",{name:"Källavtal"})).toBeVisible();
  expect(writes).toBe(1);
});

test("API key receipt and secret survive a failure to refresh key metadata", async ({page}) => {
  await workspace(page);
  let created = false;
  await page.route("**/v1/security/keys?**",route=>created
    ? route.fulfill({status:400,json:{error:{code:"REQUEST_FAILED"}}})
    : route.fulfill({json:{data:[]}}));
  await page.route("**/v1/security/keys",route=>{
    created = true;
    return route.fulfill({json:{data:{id:"synthetic-key",key:"al_live_synthetic_key"}}});
  });
  await page.getByRole("button",{name:"API & integration"}).click();
  await page.getByLabel("Nyckelnamn").fill("Testintegration");
  const create = page.getByRole("button",{name:"Skapa API-nyckel",exact:true});
  await create.click();
  await expect(page.getByText("API-nyckeln är skapad.",{exact:true})).toBeVisible();
  await expect(page.getByText("Nyckellistan kunde inte uppdateras.",{exact:false})).toBeVisible();
  await expect(page.getByText("al_live_synthetic_key",{exact:true})).toBeVisible();
  await expect(page.getByRole("status").filter({hasText:"al_live_synthetic_key"})).toHaveCount(0);
  await expect(create).toBeDisabled();
  await page.getByRole("button",{name:"Jag har sparat nyckeln"}).click();
  await expect(page.getByText("al_live_synthetic_key",{exact:true})).toHaveCount(0);
});

test("plan preference retains the local choice when reloading after a revision conflict", async ({page}) => {
  await workspace(page);
  let revision = 0;
  let attempts = 0;
  await page.route("**/v1/plan-preference?**",route=>route.fulfill({json:{data:{
    plan:revision ? "team" : null,revision,canManage:true,updatedAt:revision?"2026-12-03T10:00:00Z":null,
  }}}));
  await page.route("**/v1/plan-preference",route=>{
    attempts++;
    const body = route.request().postDataJSON();
    expect(body.plan).toBe("api");
    if (attempts === 1) {
      expect(body.revision).toBe(0);
      revision = 1;
      return route.fulfill({status:409,json:{error:{code:"VERSION_CONFLICT"}}});
    }
    expect(body.revision).toBe(1);
    return route.fulfill({json:{data:{plan:"api",revision:2,canManage:true,updatedAt:"2026-12-03T10:00:00Z"}}});
  });
  await page.getByRole("button",{name:"Inställningar",exact:true}).click();
  const select = page.getByLabel("Upplägg",{exact:true});
  await select.selectOption("api");
  const save = page.getByRole("button",{name:"Spara planintresse",exact:true});
  await save.click();
  await expect(save).toBeDisabled();
  await page.getByRole("button",{name:"Hämta sparat val"}).click();
  await expect(select).toHaveValue("api");
  await save.click();
  await expect(page.getByText("Planintresset har sparats.",{exact:true})).toBeVisible();
  await expect(save).toBeDisabled();
  expect(attempts).toBe(2);
});

test("changing legal terms resets acceptance and requires reviewing the current version",async({page})=>{
  await workspace(page);
  let version = "2026-11-17";
  await page.route("**/v1/account/legal",route=>{
    if (route.request().method() === "POST") {
      version = "2026-12-03";
      return route.fulfill({status:409,json:{error:{code:"LEGAL_VERSION_CHANGED"}}});
    }
    return route.fulfill({json:{data:{document:{version,sha256:"a".repeat(64),url:"/legal/"+version+"/villkor.html"},
      accepted:false,acceptedAt:null,history:[]}}});
  });
  await page.getByRole("button",{name:"Inställningar",exact:true}).click();
  const checkbox = page.getByLabel("Jag accepterar kontovillkoren för mitt konto.");
  await checkbox.check();
  const submit = page.getByRole("button",{name:"Acceptera kontovillkor"});
  await submit.click();
  await expect(submit).toBeDisabled();
  await page.getByRole("button",{name:"Hämta kontovillkoren igen"}).click();
  await expect(page.getByRole("link",{name:"Läs kontovillkor, version 2026-12-03"})).toBeVisible();
  await expect(checkbox).not.toBeChecked();
  await expect(submit).toBeDisabled();
});

test("an uncertain contact import can be confirmed from history without sending it again", async ({page}) => {
  await workspace(page);
  let requestId = "";
  let writes = 0;
  let found = false;
  await page.route("**/v1/contacts/imports", route => {
    writes++;
    requestId = route.request().postDataJSON().requestId;
    return route.abort("failed");
  });
  await page.route("**/v1/contacts/imports?**", route => route.fulfill({json:{data:found ? [{
    requestId,createdAt:"2026-12-06T09:00:00Z",result:{requestId,created:0,skipped:1,archivedSkipped:1},
  }] : []}}));
  await page.getByRole("button",{name:"Företag & team"}).click();
  const file = page.getByLabel("CSV-fil med kontakter");
  await file.setInputFiles({
    name:"underlag.csv",mimeType:"text/csv",buffer:Buffer.from("Namn;E-post\nTestperson;import@example.invalid"),
  });
  const confirm = page.getByRole("button",{name:"Bekräfta kontaktimport"});
  await confirm.click();
  await expect(page.getByText("Importens utfall är okänt.",{exact:false})).toBeVisible();
  await expect(file).toBeDisabled();
  await expect(page.getByLabel("E-postkolumn")).toBeDisabled();
  const history = page.getByRole("button",{name:"Hämta importhistorik"});
  await history.click();
  await expect(page.getByText("Utfallet är fortfarande okänt.",{exact:false})).toBeVisible();
  await expect(confirm).toBeEnabled();
  found = true;
  await history.click();
  await expect(page.getByText("Import klar: 0 nya, 1 befintliga hoppades över (1 arkiverade).")).toBeVisible();
  await expect(confirm).toBeDisabled();
  await expect(file).toBeEnabled();
  await file.setInputFiles({
    name:"nästa.csv",mimeType:"text/csv",buffer:Buffer.from("Namn;E-post\nNy person;nasta@example.invalid"),
  });
  await expect(page.getByText("Senaste bekräftade import:",{exact:false})).toBeVisible();
  await expect(page.getByText("Kvittoreferens "+requestId,{exact:true})).toBeVisible();
  await expect(confirm).toBeEnabled();
  expect(writes).toBe(1);
});

test("clearing an unconfirmed contact import requires explicit confirmation and restores focus", async ({page}) => {
  await workspace(page);
  await page.route("**/v1/contacts/imports", route => route.abort("failed"));
  await page.getByRole("button",{name:"Företag & team"}).click();
  const file = page.getByLabel("CSV-fil med kontakter");
  await file.setInputFiles({
    name:"test.csv",mimeType:"text/csv",buffer:Buffer.from("Namn;E-post\nTestperson;test@example.invalid"),
  });
  await page.getByRole("button",{name:"Bekräfta kontaktimport"}).click();
  const clear = page.getByRole("button",{name:"Släpp importunderlaget"});
  page.once("dialog", dialog => dialog.dismiss());
  await clear.click();
  await expect(page.getByRole("cell",{name:"test@example.invalid"})).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await clear.click();
  await expect(page.getByRole("cell",{name:"test@example.invalid"})).toHaveCount(0);
  await expect(file).toBeEnabled();
  await expect(file).toBeFocused();
});

test("a contact CSV with unknown headers requires an explicit mapping", async ({page}) => {
  await workspace(page);
  await page.getByRole("button",{name:"Företag & team"}).click();
  await page.getByLabel("CSV-fil med kontakter").setInputFiles({
    name:"namnlista.csv",mimeType:"text/csv",buffer:Buffer.from("Adress;Person\nkontakt@example.invalid;Testkontakt"),
  });
  const email = page.getByLabel("E-postkolumn");
  const name = page.getByLabel("Namnkolumn");
  const confirm = page.getByRole("button",{name:"Bekräfta kontaktimport"});
  await expect(email).toHaveValue("-1");
  await expect(name).toHaveValue("-1");
  await expect(email).toHaveAccessibleDescription(/Företagskolumnen är frivillig/);
  await expect(confirm).toBeDisabled();
  await email.selectOption("0");
  await name.selectOption("1");
  await expect(confirm).toBeEnabled();
  await expect(page.getByRole("cell",{name:"Testkontakt",exact:true})).toBeVisible();
});

test("contact export stays unavailable after a refresh fails with already loaded rows", async ({page}) => {
  await workspace(page);
  let failRefresh = false;
  await page.route("**/rest/v1/rpc/al_list_workspace_contacts", route => failRefresh
    ? route.fulfill({status:503,json:{message:"LIST_UNAVAILABLE"}})
    : route.fulfill({json:[{id:"b9de5877-37b4-4bd6-b89f-aad73ba3907a",name:"Befintlig",email:"test@example.invalid",company:"",version:1,archived:false}]}));
  await page.route("**/v1/contacts/imports", route => {
    const {requestId}=route.request().postDataJSON();
    failRefresh = true;
    return route.fulfill({json:{data:{requestId,created:1,skipped:0,archivedSkipped:0}}});
  });
  await page.getByRole("button",{name:"Företag & team"}).click();
  const button = page.getByRole("button",{name:"Exportera visade kontakter (1)"});
  await expect(button).toBeEnabled();
  await page.getByLabel("CSV-fil med kontakter").setInputFiles({
    name:"test.csv",mimeType:"text/csv",buffer:Buffer.from("Namn;E-post\nNy person;import@example.invalid"),
  });
  await page.getByRole("button",{name:"Bekräfta kontaktimport"}).click();
  await expect(page.getByText("Uppdatera kontaktlistan innan du exporterar.")).toBeVisible();
  await expect(button).toBeDisabled();
  failRefresh = false;
  await page.getByRole("button",{name:"Uppdatera kontakterna efter import"}).click();
  await expect(button).toBeEnabled();
});

test("activity retries the failed page and deduplicates overlapping history", async ({page}) => {
  await workspace(page);
  const started = "2026-11-16T10:00:00Z";
  const recent = Array.from({length:51}, (_, i) => ({
    id:"event-"+i, kind:"organization.created", created_at:started,
  }));
  const cursors: Array<string|null> = [];
  let repeated = false;
  await page.route("**/rest/v1/rpc/al_activity", route => {
    const {p_before_id} = route.request().postDataJSON();
    cursors.push(p_before_id);
    if (!p_before_id) {
      return repeated ? route.fulfill({status:503,json:{message:"UNAVAILABLE"}}) : route.fulfill({json:recent});
    }
    if (cursors.length === 2) return route.fulfill({json:recent});
    return route.fulfill({json:[recent[49], {id:"older",kind:"envelope.completed",created_at:"2026-11-15T10:00:00Z"}]});
  });
  await page.getByRole("button",{name:"Företag & team"}).click();
  await page.getByRole("tab",{name:"Aktivitetslogg"}).click();
  const panel = page.getByRole("tabpanel",{name:"Aktivitetslogg"});
  await panel.getByRole("button",{name:"Visa äldre händelser"}).click();
  await expect(panel.getByRole("alert")).toContainText("Äldre händelser kunde inte hämtas");
  await panel.getByRole("button",{name:"Försök hämta äldre händelser igen"}).click();
  await expect(panel.getByText("51 av 51 inlästa händelser matchar.",{exact:true})).toBeVisible();
  expect(cursors).toEqual([null,"event-49","event-49"]);
  await expect(panel.getByText("Företag skapat",{exact:true})).toHaveCount(50);
  repeated = true;
  await panel.getByRole("button",{name:"Uppdatera",exact:true}).click();
  await expect(panel.getByRole("alert")).toContainText("Uppdatera listan före export");
  await expect(panel.getByRole("button",{name:"Exportera visade händelser"})).toBeDisabled();
  await expect(panel.getByText("Avtal färdigställt",{exact:true})).toBeVisible();
});

test("activity distinguishes a malformed initial response from a confirmed empty log", async ({page}) => {
  await workspace(page);
  let malformed = true;
  await page.route("**/rest/v1/rpc/al_activity", route => route.fulfill({json:malformed
    ? [{id:"event",kind:"organization.created",created_at:"not a date"}] : []}));
  await page.getByRole("button",{name:"Företag & team"}).click();
  await page.getByRole("tab",{name:"Aktivitetslogg"}).click();
  const panel = page.getByRole("tabpanel",{name:"Aktivitetslogg"});
  await expect(panel.getByRole("alert")).toContainText("Aktivitetsloggen kunde inte uppdateras");
  await expect(panel.getByText("Det finns inga händelser i aktivitetsloggen.")).toHaveCount(0);
  malformed = false;
  await panel.getByRole("button",{name:"Hämta aktivitetsloggen igen"}).click();
  await expect(panel.getByRole("status")).toHaveText("Det finns inga händelser i aktivitetsloggen.");
});

test("usage ignores an old month response and keeps confirmed counts after a failed refresh", async ({page}) => {
  await workspace(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let firstStarted = false;
  let invalid = false;
  await page.route("**/rest/v1/rpc/al_usage_by_month", async route => {
    const {p_month} = route.request().postDataJSON();
    if (p_month === "2026-10") {
      firstStarted = true;
      await gate;
    }
    return route.fulfill({json:{
      counts:{envelope_completed: p_month === "2026-10" ? 9 : 7},
      from:p_month === "2026-10" ? "2026-09-30T22:00:00Z" : "2026-10-31T23:00:00Z",
      to:p_month === "2026-10" ? "2026-10-31T23:00:00Z" :
        invalid ? "2026-12-01T23:00:00Z" : "2026-11-30T23:00:00Z",
      billing_enabled: true, billing_model: "subscription", billing_as_of: "2026-12-03T16:00:00Z",
    }});
  });
  await page.getByRole("button",{name:"Företag & team"}).click();
  await page.getByRole("tab",{name:"Användning"}).click();
  const panel = page.getByRole("tabpanel",{name:"Användning"});
  const month = panel.getByLabel("Månad");
  const submit = panel.getByRole("button",{name:"Visa användning"});
  await month.fill("2026-10");
  await submit.click();
  await expect.poll(() => firstStarted).toBe(true);
  await month.fill("2026-11");
  await submit.click();
  await expect(panel.getByRole("heading",{name:"Registrerad användning för 2026-11"})).toBeVisible();
  await expect(panel.getByText("Prismodell: Abonnemang.",{exact:false})).toBeVisible();
  const old = page.waitForResponse(response => response.url().endsWith("/al_usage_by_month") &&
    response.request().postDataJSON().p_month === "2026-10");
  release();
  await (await old).finished();
  await expect(panel.getByRole("heading",{name:"Registrerad användning för 2026-10"})).toHaveCount(0);
  invalid = true;
  await submit.click();
  await expect(panel.getByRole("alert")).toContainText("Den senast hämtade rapporten för månaden visas.");
  await expect(panel).toContainText("Färdiga avtal7");
});

for (const intent of ["approve","decline"] as const) {
  test(`external recipient can ${intent} through the correct signing endpoint`,async({page})=>{
    const decisions: Array<{endpoint: string; intent: string}> = []
    await page.route("**/v1/signer/view",route=>route.fulfill({json:{data:{
      title:"Avtal från OPS",status:"sent",snapshotHash:"a".repeat(64),expiresAt:"2099-01-01",
      recipient:{id:editorRecipientId,name:"Anna",method:"email_approval",status:"pending"},fields:[],documents:[],
      requiresTrustedNetwork:true,
    }}}))
    await page.route("**/v1/signer/decide",route=>{
      decisions.push({endpoint:"direct",intent:route.request().postDataJSON().decision.intent})
      return route.fulfill({json:{data:{status:"declined",envelopeStatus:"declined"}}})
    })
    await page.route("**/api/signing-decision",route=>{
      decisions.push({endpoint:"relay",intent:route.request().postDataJSON().decision.intent})
      if(intent==="decline") return route.fulfill({status:503})
      return route.fulfill({json:{data:{status:"signed",envelopeStatus:"finalizing"}}})
    })
    await page.goto("/s/#token="+"a".repeat(64))
    if (intent==="approve") {
      await page.getByLabel("Fullständigt namn *",{exact:true}).fill("Anna Andersson")
      await page.getByLabel("Personnummer (ÅÅÅÅMMDDNNNN) *",{exact:true}).fill("19900101-0017")
      await page.getByRole("checkbox").check()
      await page.getByRole("button",{name:"Godkänn avtal",exact:true}).click()
      await expect.poll(()=>decisions).toEqual([{endpoint:"relay",intent}])
    } else {
      await page.getByRole("button",{name:"Neka avtalet",exact:true}).click()
      await page.getByRole("button",{name:"Bekräfta att jag nekar avtalet"}).click()
      await expect(page.getByRole("heading",{name:"Du har nekat avtalet."})).toBeVisible()
      expect(decisions).toEqual([{endpoint:"direct",intent}])
    }
  })
}
