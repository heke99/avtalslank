import { test, expect } from '@playwright/test';
const auth = 'https://ykddnagtuacflilbchwx.supabase.co';
test('public hero, plans and legal navigation with no optional tracking or storage', async ({ page }) => {
    const external: string[] = [];
    page.on('request', r => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname))
        external.push(u.hostname); });
    await page.goto('/');
    await expect(page.locator('#public-main')).toHaveCSS('margin-left','0px');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Avtal, dokument\s*och mottagare\./);
    await expect(page.getByText('En tjänst från Trafexa Nordic AB.', { exact: true })).toBeVisible();
    await expect(page.locator('#public-main').getByRole('link', { name: 'Skapa konto' })).toHaveAttribute('href', '/signup');
    await page.getByRole('button', { name: 'Cookieinställningar', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Inte i bruk');
    await expect(page.getByRole('button', { name: 'Stäng inställningar' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cookieinställningar', exact: true })).toBeFocused();
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
    expect(await page.context().cookies()).toEqual([]);
    expect(external).toEqual([]);
    await page.screenshot({ path: '.verification/public-home-desktop.png', fullPage: true });
    await page.getByRole('link', { name: 'Jämför abonnemangen' }).click();
    await expect(page.getByRole('heading', { name: 'Välj upplägg för dina avtal' })).toBeVisible();
    await expect(page.getByText('Pris och omfattning enligt separat offert.',{exact:true})).toBeVisible();
    await page.getByRole('link', { name: 'Välj Team', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Skapa konto', exact: true })).toBeVisible();
    await expect(page.getByLabel('Önskat upplägg', { exact: true })).toHaveValue('team');
});
test('signup requires terms, carries only declared plan metadata, and creates no purchase', async ({ page }) => {
    let payload: any = null;
    const commerce: string[] = [];
    page.on('request', r => { if (/checkout|payment|billing|stripe/.test(r.url()))
        commerce.push(r.url()); });
    await page.route(auth + '/auth/v1/signup**', route => { payload = route.request().postDataJSON(); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: '11111111-1111-4111-8111-111111111111', email: 'new@example.invalid', identities: [] }, session: null }) }); });
    await page.goto('/signup?plan=api');
    await page.getByLabel('Bolagsnamn',{exact:true}).fill('Testbolaget');
    await page.getByLabel('Organisationsnummer',{exact:true}).fill('556855-4884');
    await page.getByLabel('Kontaktpersonens fullständiga namn',{exact:true}).fill('Test Kontakt');
    await page.getByLabel('E-postadress', { exact: true }).fill('new@example.invalid');
    await page.getByLabel('Lösenord', { exact: true }).fill('synthetic-test-password');
    await page.getByRole('button', { name: 'Skapa konto', exact: true }).click();
    expect(payload).toBeNull();
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Skapa konto', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('Vi har skickat ett bekräftelsemejl');
    await expect(page.getByRole('heading',{name:'Bekräftelsemejl skickat'})).toBeFocused();
    await expect(page.locator('form')).toBeHidden();
    await expect(page.getByText(/Kontrollera även skräpposten/)).toBeVisible();
    expect(payload.data).toMatchObject({ account_terms_version: '2026-11-17', account_terms_accepted: true, plan_interest: 'api', registration:{kind:'company',companyName:'Testbolaget',registrationNumber:'5568554884',fullName:'Test Kontakt'} });
    expect(commerce).toEqual([]);
    await page.goto('/signup?plan=owner');
    await expect(page.getByLabel('Önskat upplägg', { exact: true })).toHaveValue('');
});
test('public policies and version errors are available signed out and consistently identify the operator', async ({ page }) => {
    for (const [path, heading] of [['/integritet', 'Integritetspolicy'], ['/cookies', 'Cookies och lokal lagring'], ['/villkor', 'Allmänna villkor'], ['/dataskydd', 'Dataskydd för företag'], ['/sakerhet', 'Säkerhet och tillgänglighet'], ['/hjalp', 'Hjälp och kontakt'], ['/api', 'Avtal i ditt eget system'], ['/produkt', 'En arbetsyta för hela avtalsflödet']]) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
        await expect(page.getByRole('contentinfo')).toContainText('556855-4884');
    }
    await page.goto('/villkor?version=unknown');
    await expect(page.getByRole('alert')).toContainText('dokumentversionen finns inte');
    await expect(page.getByRole('heading', { name: '1. Parter och omfattning' })).toHaveCount(0);
});
test('mobile navigation, plans and policy tables stay within viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Öppna meny', exact: true }).click();
    await expect(page.getByRole('navigation', { name: 'Huvudmeny' })).toBeVisible();
    await page.getByRole('navigation', { name: 'Huvudmeny' }).getByRole('link', { name: 'Priser', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Välj upplägg för dina avtal' })).toBeVisible();
    for (const path of ['/', '/abonnemang', '/integritet', '/cookies']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.goto('/');
    await page.screenshot({ path: '.verification/public-home-mobile.png', fullPage: true });
});
test('guided product tour supports keyboard steps without requests or pretending to send',async({page})=>{
 await page.goto('/');await expect(page.locator('.public-document')).toHaveCount(0);await page.getByRole('tab',{name:'Dokument',exact:true}).focus();await page.keyboard.press('ArrowDown');await expect(page.getByRole('tab',{name:'Mottagare',exact:true})).toHaveAttribute('aria-selected','true');await expect(page.getByRole('tabpanel')).toContainText('Bestäm vem');await page.getByRole('button',{name:'Nästa steg',exact:true}).click();await expect(page.getByRole('tabpanel')).toContainText('Granska innan');await expect(page.getByRole('button',{name:'Nästa steg',exact:true})).toBeDisabled();await expect(page.getByText('Inget skickas eller sparas.',{exact:false})).toBeVisible();
});
test('API examples switch language and copy the selected server example',async({page,context})=>{
 await context.grantPermissions(['clipboard-read','clipboard-write']);await page.goto('/api');await expect(page.getByText('API-åtkomst kräver en aktiv betald abonnemangsperiod.',{exact:false})).toBeVisible();await page.getByLabel('Språk för API-exempel').selectOption('javascript');await expect(page.locator('.api-examples pre')).toContainText('process.env.AVTALSLANK_API_KEY');await page.getByRole('button',{name:'Kopiera API-exempel'}).click();await expect(page.getByRole('status')).toHaveText('Exemplet har kopierats.');expect(await page.evaluate(()=>navigator.clipboard.readText())).toContain('process.env.AVTALSLANK_API_KEY');await page.getByLabel('Språk för API-exempel').selectOption('python');await expect(page.locator('.api-examples pre')).toContainText('urllib.request');
});
test('customer pages omit build-stage wording and preserve archived policy versions',async({page})=>{
 for(const path of ['/','/produkt','/abonnemang','/api','/sakerhet','/integritet','/villkor','/dataskydd']){await page.goto(path);await expect(page.locator('body')).not.toContainText(/skarpa utskick|skarp signering|inför lansering/i);}
 await page.goto('/villkor');await expect(page.locator('.public-version')).toContainText('Version 2026-11-17');await expect(page.getByRole('link',{name:'Tidigare version'})).toHaveAttribute('href','/legal/2026-11-16.2/villkor.html');
});
test('account startup presents recovery when session refresh cannot finish',async({page})=>{
 await page.addInitScript(()=>localStorage.setItem('sb-ykddnagtuacflilbchwx-auth-token',JSON.stringify({access_token:'expired-synthetic-token',refresh_token:'synthetic-refresh',token_type:'bearer',expires_at:1,user:{id:'11111111-1111-4111-8111-111111111111',email:'test@example.invalid',aud:'authenticated',app_metadata:{provider:'email'},user_metadata:{},created_at:'2026-01-01T00:00:00Z'}})));
 await page.route('**/auth/v1/token**',()=>new Promise(()=>{}));await page.goto('/login');await expect(page.getByRole('heading',{name:'Inloggningen kunde inte läsas in'})).toBeVisible({timeout:18000});await expect(page.getByRole('button',{name:'Försök igen',exact:true})).toBeEnabled();
});
test('email entry routes work in a fresh browser with or without a trailing slash', async ({ page }) => {
 await page.route('**/functions/v1/avtalslank-api/v1/signer/view', async route => {
  if(route.request().method()==='OPTIONS')return route.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'content-type'}});
  expect(route.request().postDataJSON().token).toBe('f'.repeat(64));
  return route.fulfill({status:401,contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({error:{code:'INVALID_SIGNING_LINK'}})});
 });
 for(const path of ['/s','/s/']){
  await page.goto(path+'#token='+'f'.repeat(64));
  await expect(page.getByRole('heading',{name:'Signeringslänken kan inte öppnas',exact:true})).toBeVisible();
 }
 for(const path of ['/reset-password','/reset-password/']){
  await page.goto(path);await expect(page.getByRole('heading',{name:'Nytt lösenord',exact:true})).toBeVisible();
  await expect(page.getByText('Öppna en giltig återställningslänk från din e-post för att fortsätta.')).toBeVisible();
 }
 for(const path of ['/join','/join/']){
  await page.goto(path+'#token='+'e'.repeat(64));await expect(page.getByRole('heading',{name:'Inbjudan till Avtalslänk',exact:true})).toBeVisible();
 }
});
test('private signup collects identity, excludes company details and carries no billing entitlement',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 let payload:any=null;
 await page.route(auth+'/auth/v1/signup**',route=>{payload=route.request().postDataJSON();return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({user:{id:'11111111-1111-4111-8111-111111111111',email:'private@example.invalid',identities:[]},session:null})});});
 await page.goto('/signup');await page.getByLabel('Kontotyp',{exact:true}).selectOption('personal');
 await expect(page.getByLabel('Bolagsnamn',{exact:true})).toHaveCount(0);await expect(page.getByLabel('Organisationsnummer',{exact:true})).toHaveCount(0);
 await page.getByLabel('Fullständigt namn',{exact:true}).fill('Private Test');await page.getByLabel('Personnummer (ÅÅÅÅMMDDNNNN)',{exact:true}).fill('199001010017');await page.getByLabel('E-postadress',{exact:true}).fill('private@example.invalid');await page.getByLabel('Lösenord',{exact:true}).fill('synthetic-test-password');await page.getByRole('checkbox').check();await page.getByRole('button',{name:'Skapa konto',exact:true}).click();
 await expect(page.getByRole('status')).toContainText('Vi har skickat ett bekräftelsemejl');expect(payload.data.registration).toMatchObject({kind:'personal',fullName:'Private Test',personalNumber:'199001010017'});expect(payload.data.registration.companyName).toBeUndefined();expect(payload.data.plan_interest).toBe(null);expect(payload.data.role).toBeUndefined();
});

test('email confirmation keeps token out of request URLs and waits for explicit confirmation',async({page})=>{
 let verification:any=null;const token='a'.repeat(64);const urls:string[]=[];page.on('request',r=>urls.push(r.url()));
 await page.route(auth+'/auth/v1/verify',route=>{verification=route.request().postDataJSON();return route.fulfill({status:403,json:{msg:'Token has expired or is invalid',error_code:'otp_expired'}});});
 await page.goto('/auth/confirm#token_hash='+token+'&type=email');await expect(page.getByRole('heading',{name:'Bekräfta din e-postadress'})).toBeVisible();await expect(page).toHaveURL(/\/auth\/confirm$/);await page.reload();expect(verification).toBeNull();expect(urls.every(u=>!u.includes(token))).toBe(true);await page.getByRole('button',{name:'Bekräfta e-postadress',exact:true}).click();await expect(page.getByRole('alert')).toBeVisible();expect(verification).toMatchObject({token_hash:token,type:'email'});
});
test('invalid confirmation does not call Auth or offer confirmation',async({page})=>{await page.goto('/auth/confirm#token_hash=bad&type=admin');await expect(page.getByText(/Länken saknas eller är ogiltig/)).toBeVisible();await expect(page.getByRole('button',{name:'Bekräfta e-postadress',exact:true})).toHaveCount(0);});

test('public pricing refreshes the shared default document tariff automatically',async({page})=>{
 let price={version:1,documentOre:1500,includedSigners:1,extraSignerOre:500};
 await page.route(auth+'/rest/v1/rpc/al_public_document_price',r=>r.fulfill({json:price}));await page.route(auth+'/rest/v1/rpc/al_public_prices',r=>r.fulfill({json:[]}));
 await page.goto('/abonnemang');await expect(page.getByRole('heading',{name:'Per signerat dokument',exact:true})).toBeVisible();await expect(page.getByText(/per PDF med 1 signerare inkluderade/)).toContainText('15,00');
 price={...price,version:2,documentOre:2500};await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await expect(page.getByText(/per PDF med 1 signerare inkluderade/)).toContainText('25,00');
});

test('published package price refreshes alongside the general document price',async({page})=>{
 let baseOre=10000;await page.route(auth+'/rest/v1/rpc/al_public_document_price',r=>r.fulfill({json:null}));await page.route(auth+'/rest/v1/rpc/al_public_prices',r=>r.fulfill({json:[{code:'package-test',version:1,terms:{name:'Pakettest',description:'',baseOre,documentOre:0,interval:'month',includedDocuments:0,bindingMonths:0,noticeMonths:1}}]}));
 await page.goto('/abonnemang');await expect(page.getByRole('row',{name:/Pakettest/})).toContainText('100,00');baseOre=20000;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await expect(page.getByRole('row',{name:/Pakettest/})).toContainText('200,00');
});

 test('signer request deadline releases loading and offers reopening',async({page})=>{
 await page.clock.install();let requested=false;
 await page.route('**/v1/signer/view',r=>{if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'content-type'}});requested=true;return new Promise<void>(()=>{});});
 await page.goto('/s#token='+'f'.repeat(64));await expect.poll(()=>requested).toBe(true);await expect(page.getByText('Öppnar avtal…')).toBeVisible();await page.clock.fastForward(21000);await expect(page.getByRole('alert')).toContainText('Begäran tog för lång tid');await expect(page.getByRole('button',{name:'Öppna länken igen'})).toBeVisible();
 });
 test('signer finalization polling never overlaps slow requests',async({page})=>{
 await page.clock.install();let reads=0;
 await page.route('**/v1/signer/view',r=>{if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'content-type'}});reads++;if(reads>1)return new Promise<void>(()=>{});return r.fulfill({headers:{'access-control-allow-origin':'*'},json:{data:{title:'Avtal under behandling',message:'',status:'finalizing',snapshotHash:'a'.repeat(64),expiresAt:'2030-01-01',waiting:false,recipient:{id:'r',name:'Person',method:'email_approval',status:'signed'},fields:[],documents:[]}}});});
 await page.goto('/s#token='+'f'.repeat(64));await expect(page.getByRole('heading',{name:'Avtal under behandling'})).toBeVisible();await page.clock.fastForward(5000);await expect.poll(()=>reads).toBe(2);await page.clock.fastForward(15000);expect(reads).toBe(2);
 });

test('auth mode URLs survive refresh when switching between signup login and recovery',async({page})=>{
 await page.goto('/signup');await page.getByRole('button',{name:'Tillbaka till inloggning',exact:true}).click();await expect(page).toHaveURL(/\/login$/);await page.reload();await expect(page.getByRole('heading',{name:'Logga in',exact:true})).toBeVisible();await page.getByRole('button',{name:'Glömt lösenordet?',exact:true}).click();await expect(page).toHaveURL(/\/login\?mode=reset$/);await page.reload();await expect(page.getByRole('heading',{name:'Återställ lösenord',exact:true})).toBeVisible();await page.getByRole('button',{name:'Tillbaka till inloggning',exact:true}).click();await page.getByRole('button',{name:'Skapa konto',exact:true}).click();await expect(page).toHaveURL(/\/signup$/);await page.reload();await expect(page.getByRole('heading',{name:'Skapa konto',exact:true})).toBeVisible();
});

test("auth errors clear when switching to password recovery and back", async ({ page }) => {
  await page.route("**/auth/v1/**", async route => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "*",
    };
    if (route.request().method() === "OPTIONS") {
      return route.fulfill({ status: 204, headers });
    }
    await route.fulfill({
      status: 400,
      headers,
      json: { code: "invalid_credentials", message: "Invalid login credentials" },
    });
  });
  await page.goto("/login");
  await page.getByLabel("E-postadress", { exact: true }).fill("test@example.invalid");
  await page.getByLabel("Lösenord", { exact: true }).fill("synthetic-test-password");
  await page.getByRole("button", { name: "Logga in", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();

  await page.getByRole("button", { name: "Glömt lösenordet?" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("E-postadress", { exact: true })).toHaveValue("test@example.invalid");
  await page.getByRole("button", { name: "Skicka återställningslänk" }).click();
  await expect(page.getByRole("alert")).toBeVisible();

  await page.getByRole("button", { name: "Tillbaka till inloggning" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("signup keeps account-type drafts and requires renewed acceptance when the wording changes", async ({ page }) => {
  await page.goto("/signup");
  await page.getByLabel("Bolagsnamn").fill("Testbolaget");
  await page.getByLabel("Organisationsnummer", { exact: true }).fill("556855-4884");
  await page.getByRole("checkbox").check();
  await page.getByLabel("Kontotyp").selectOption("personal");
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  const personalNumber = page.getByLabel(/Personnummer/);
  await personalNumber.fill("199001010017");
  await page.getByRole("checkbox").check();
  await page.getByLabel("Kontotyp").selectOption("company");
  await expect(page.getByRole("checkbox")).not.toBeChecked();
  await expect(page.getByLabel("Bolagsnamn")).toHaveValue("Testbolaget");
  await expect(page.getByLabel("Organisationsnummer", { exact: true })).toHaveValue("556855-4884");
  await page.getByLabel("Kontotyp").selectOption("personal");
  await expect(personalNumber).toHaveValue("199001010017");
});

test("correcting a signup email preserves company details and clears the password", async ({ page }) => {
  const submitted: Array<{ email: string; data: { registration: unknown } }> = [];
  await page.route(auth + "/auth/v1/signup**", route => {
    const body = route.request().postDataJSON();
    submitted.push(body);
    return route.fulfill({ json: { user: { id: "11111111-1111-4111-8111-111111111111", email: body.email }, session: null } });
  });
  await page.goto("/signup");
  await page.getByLabel("Bolagsnamn").fill("Testbolaget");
  await page.getByLabel("Organisationsnummer", { exact: true }).fill("556855-4884");
  await page.getByLabel("Kontaktpersonens fullständiga namn").fill("Test Kontakt");
  const email = page.getByLabel("E-postadress", { exact: true });
  const password = page.getByLabel("Lösenord", { exact: true });
  await email.fill("fel@example.invalid");
  await password.fill("synthetic-test-password");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Skapa konto", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("fel@example.invalid");
  await page.getByRole("button", { name: "Ändra e-postadress" }).click();
  await expect(email).toBeFocused();
  await expect(password).toHaveValue("");
  await expect(page.getByLabel("Bolagsnamn")).toHaveValue("Testbolaget");
  await expect(page.getByLabel("Kontaktpersonens fullständiga namn")).toHaveValue("Test Kontakt");
  await email.fill("ratt@example.invalid");
  await password.fill("synthetic-test-password");
  await page.getByRole("button", { name: "Skapa konto", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("ratt@example.invalid");
  expect(submitted.map(item => item.email)).toEqual(["fel@example.invalid", "ratt@example.invalid"]);
  expect(submitted[1].data.registration).toEqual(submitted[0].data.registration);
});

test("public prices accept a response slower than the refresh interval without overlap", async ({ page }) => {
  await page.clock.install();
  let activeReads = 0;
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/rpc/al_public_document_price", async route => {
    activeReads++;
    await wait;
    return route.fulfill({ json: { documentOre: 425, includedSigners: 2, extraSignerOre: 100 } });
  });
  await page.route("**/rest/v1/rpc/al_public_prices", route => route.fulfill({ json: [] }));
  await page.goto("/abonnemang");
  await expect.poll(() => activeReads).toBe(1);
  await page.clock.fastForward(17000);
  expect(activeReads).toBe(1);
  release();
  await expect(page.getByText("4,25 kr", { exact: true })).toBeVisible();
  await expect(page.getByText("Hämtar aktuella priser…")).toHaveCount(0);
});

test("login resends signup confirmation after reload without another registration", async ({ page }) => {
  let resends = 0;
  let registrations = 0;
  await page.route(auth + "/auth/v1/signup**", route => {
    registrations++;
    return route.fulfill({ status: 400, json: { message: "Signup was not expected" } });
  });
  await page.route(auth + "/auth/v1/resend**", route => {
    resends++;
    expect(route.request().postDataJSON()).toMatchObject({ email: "pending@example.invalid", type: "signup" });
    return route.fulfill({ json: {} });
  });
  await page.goto("/login");
  await page.reload();
  await page.getByLabel("E-postadress", { exact: true }).fill("pending@example.invalid");
  await page.getByRole("button", { name: "Skicka nytt bekräftelsemejl" }).click();
  await expect(page.getByRole("status")).toContainText("Om adressen väntar på bekräftelse");
  expect(resends).toBe(1);
  expect(registrations).toBe(0);
});

test("email confirmation returns to a pending team invitation", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("al.join", JSON.stringify({
    token: "c".repeat(64), until: Date.now() + 60000,
  })));
  await page.route(auth + "/auth/v1/verify", route => route.fulfill({
    json: { user: { id: "11111111-1111-4111-8111-111111111111", email: "invitee@example.invalid" } },
  }));
  await page.goto("/auth/confirm#token_hash=" + "a".repeat(64) + "&type=email");
  await page.getByRole("button", { name: "Bekräfta e-postadress", exact: true }).click();
  await expect(page).toHaveURL(/\/join\/$/);
  await expect(page.getByRole("heading", { name: "Inbjudan till Avtalslänk" })).toBeVisible();
});

test("password reset is offered only after verifying a recovery link", async ({ page }) => {
  const sub = "11111111-1111-4111-8111-111111111111";
  const user = { id: sub, email: "reset@example.invalid", aud: "authenticated", created_at: "2026-01-01T00:00:00Z",
    app_metadata: { provider: "email" }, user_metadata: {} };
  const makeSession = (id: string) => ({
    access_token: `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ sub, session_id: id, exp: Math.floor(Date.now()/1000)+3600 })).toString("base64url")}.test`,
    refresh_token: "synthetic-refresh-" + id, expires_at: Math.floor(Date.now()/1000)+3600, expires_in: 3600,
    token_type: "bearer", user,
  });
  const sessionKey = "sb-ykddnagtuacflilbchwx-auth-token";
  const ordinary = makeSession("ordinary");
  const recovery = makeSession("recovery");
  await page.addInitScript(({ sessionKey, ordinary }) => {
    if (!localStorage.getItem(sessionKey)) localStorage.setItem(sessionKey, JSON.stringify(ordinary));
  }, { sessionKey, ordinary });
  await page.route(auth + "/auth/v1/verify", route => route.fulfill({ json: recovery }));
  let writes = 0;
  await page.route(auth + "/auth/v1/user", route => {
    if(route.request().method()==="PUT") writes++;
    return route.fulfill({json: user});
  });
  await page.goto("/reset-password");
  await expect(page.getByLabel("Nytt lösenord", { exact: true })).toHaveCount(0);
  await page.goto("/auth/confirm#token_hash=" + "b".repeat(64) + "&type=recovery");
  await page.getByRole("button", { name: "Fortsätt till nytt lösenord" }).click();
  await expect(page.getByLabel("Nytt lösenord", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Nytt lösenord", { exact: true })).toBeVisible();
  await page.getByLabel("Nytt lösenord", { exact: true }).fill("synthetic-example-A");
  await page.getByLabel("Bekräfta lösenord", { exact: true }).fill("synthetic-example-B");
  await page.getByRole("button",{name:"Spara nytt lösenord"}).click();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(writes).toBe(0);
  await page.getByLabel("Bekräfta lösenord", { exact: true }).fill("synthetic-example-A");
  await page.getByRole("button",{name:"Spara nytt lösenord"}).click();
  await expect(page.getByText("Lösenordet är uppdaterat.",{exact:true})).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(writes).toBe(1);
});

test("price page omits an empty package table", async ({ page }) => {
  await page.route(auth + "/rest/v1/rpc/al_public_document_price", route => route.fulfill({ json: null }));
  await page.route(auth + "/rest/v1/rpc/al_public_prices", route => route.fulfill({ json: [] }));
  await page.goto("/abonnemang");
  await expect(page.getByText("Kontakta oss för en offert.", { exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Fast pris", exact: true })).toHaveCount(0);
});

test("mobile menu releases focus, closes on Escape and follows the current page", async ({page}) => {
    await page.setViewportSize({width: 390, height: 640});
    await page.goto("/api");
    const nav = page.getByRole("navigation", {name: "Huvudmeny"});
    const toggle = page.getByRole("button", {name: / meny$/});
    await toggle.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(nav.getByRole("link", {name: "Produkten"})).toBeFocused();
    await expect(nav.getByRole("link", {name: "För utvecklare"})).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("Escape");
    await expect(nav).toBeHidden();
    await expect(toggle).toBeFocused();
    await toggle.click();
    await nav.getByRole("link", {name: "Skapa konto"}).focus();
    await page.keyboard.press("Tab");
    await expect(nav).toBeHidden();
    await toggle.click();
    await page.setViewportSize({width: 1024, height: 768});
    await nav.getByRole("link", {name: "Priser"}).focus();
    await page.setViewportSize({width: 390, height: 640});
    await expect(nav).toBeHidden();
    await expect(toggle).toBeFocused();
    await page.getByRole("link", {name: "Hoppa till innehållet"}).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("main")).toBeFocused();
});

test("mobile product guide keeps each tab connected to its panel", async ({page}) => {
    await page.setViewportSize({width: 390, height: 660});
    await page.goto("/produkt");
    const tabs = page.getByRole("tablist", {name: "Avtalsgenomgång"});
    await expect(tabs).toHaveAttribute("aria-orientation", "horizontal");
    const controls = tabs.getByRole("tab");
    for (const tab of await controls.all()) {
        const panel = await tab.getAttribute("aria-controls");
        await expect(page.locator(`[id="${panel}"]`)).toHaveCount(1);
    }
    await controls.first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(controls.nth(1)).toBeFocused();
    await page.getByRole("button", {name: "Nästa steg"}).click();
    await expect(controls.last()).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("tabpanel", {name: "Granskning"})).toBeFocused();
});

test("public cookie details preserve interior clicks and restore focus after backdrop dismissal", async ({page}) => {
    await page.setViewportSize({width: 390, height: 660});
    await page.goto("/cookies");
    const opener = page.getByRole("button", {name: "Cookieinställningar"});
    await opener.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveAccessibleDescription(/Endast nödvändig lagring/);
    await dialog.locator(".public-cookie-content").click({position: {x: 4, y: 4}});
    await expect(dialog).toBeVisible();
    await page.mouse.click(2, 2);
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    await expect(page.getByRole("region", {name: "Vad lagras i webbläsaren?"})).toHaveAttribute("tabindex", "0");
});

test("API example copy ignores an old result after switching language", async ({page}) => {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, "clipboard", {value: {
            writeText: () => new Promise(resolve => {
                document.addEventListener("finish-copy", resolve, {once: true});
            }),
        }});
    });
    await page.goto("/api");
    const copy = page.getByRole("button", {name: "Kopiera API-exempel"});
    await expect(page.locator(".api-examples pre")).toContainText("$AVTALSLANK_API_KEY");
    await copy.click();
    await expect(copy).toHaveAttribute("aria-disabled", "true");
    await page.getByLabel("Språk för API-exempel").selectOption("python");
    await page.evaluate(() => document.dispatchEvent(new Event("finish-copy")));
    await expect(copy).toHaveAttribute("aria-disabled", "false");
    await expect(page.getByText("Exemplet har kopierats.")).toHaveCount(0);
    await copy.click();
    await page.evaluate(() => document.dispatchEvent(new Event("finish-copy")));
    await expect(page.getByRole("status")).toHaveText("Exemplet har kopierats.");
});
