# Account and integration controls — 2026-11-16

Engineering_Startkit_v3.0.0 remains the baseline. Existing 18 donor ports and runtime separation remain unchanged. This iteration extends Avtalslänk's own account/API layer; no new donor credentials or external project dependency.

| Part | Rule owner / implementation | Verification |
| --- | --- | --- |
| 1. Frozen terms | private legal registry; published HTML snapshot with matching SHA-256 | database/file digest equality; immutable triggers |
| 2. Explicit acceptance | service-only al_legal_account; verified JWT actor, confirmed email, exact version/hash and true checkbox | wrong hash/checkbox/email rejected; idempotent server timestamp |
| 3. Own history | user-only account route and Settings panel | another user's empty history; authenticated direct RPC denied |
| 4. Plan interest | private commercial_preferences, admin RPC with optimistic revision | reader/foreign tenant denied write; stale revision denied; billing remains disabled |
| 5. Expiry | central key guard at dispatcher, executors and flow_context | expired keys denied at reachable API entry points |
| 6. Atomic rotation | al_manage_keys organization/key locks, existing issuer reused | old invalid/new valid; scope/expiry inheritance; duplicate hash rollback |
| 7. Last-use metadata | successful key calls, throttled one minute | real query updates timestamp; UI shows Stockholm time |
| 8. Revoke all | admin org-scoped transaction across all rows | another tenant's key remains unrevoked |
| 9. Search/status | bounded metadata list and pure filters | expiry boundary, status precedence, intersecting search; browser scenario |
| 10. Webhook rotation | disabled endpoint row lock + unresolved outbox gate | active/foreign/reconcile denial; secret replacement; endpoint stays disabled |

No automatic acceptance or paid plan activation. Signup user_metadata remains untrusted. Acceptance is individual account evidence, not an executed paid order or DPA. Acceptance immutability is not a complete retention/deletion policy; controlled account erasure/legal retention procedures remain to be finalized. Existing public archive is unchanged. New snapshots must use a new version; generator rejects changed content at an existing path.

Keys are random 256-bit opaque tokens; only hashes persist. Secrets are shown once in component memory, never in audit or localStorage. Rotation inherits permissions and expiry. POSTs are not automatically retried. After a lost create/rotation response the administrator must inspect metadata and revoke/recreate a lost credential. Revocation affects subsequent authentication checks; requests already authorized may finish. Existing legacy key issuance remains compatible and has no expiry by default. No organization-wide expiry policy is invented.

Webhook rotation cannot proceed while pending/running/reconcile deliveries exist. Do not force rotation past unknown delivery outcomes. Recipient configuration is manual; never reactivate automatically. Actual provider delivery remains unverified until the dedicated worker/sender is configured.

## Evidence

Local npm run verify: 80 code/database tests passed, 18 provenance checks, Edge/web/worker TypeScript checks, production build and ten public prerenders. Five new PostgreSQL subscenarios include a real HTTP-adapter→RPC→database boundary; browser scenarios are separately run in CI with network doubles. Browser tests are not real Auth/provider evidence.

Hosted account_security_controls migration applied. Expanded two-tenant server-role smoke passed and rolled back; zero synthetic users remain. Terms hash a866f2eb3f0ae8a3ae7765efac8a56e705763f56c38c042874de9613e6f390cf matches the served immutable HTML (HTTP200). Security advisor: zero findings. Direct authenticated execution of new security RPCs denied. API v9 ACTIVE; live health200, unauthenticated legal/key routes401. OpenAPI0.6.0 served200. Vercel dpl_9mjTdFA155MMhJa3dcgAMH6oJrYR READY at initial code6df28ed.

Final review added expiry denial before a real cached mutation response and confirmed rejected-scope calls do not persist last-used timestamps. Fixed bulk-revoke UI availability: all-company revocation remains accessible even when the bounded list has no active entries. Browser status assertion targets the actual record instead of the similarly named select option. CI and final follow-up deployment results pending.

First CI43922396991: 80 code/database tests and container checks passed; 29/31 browser scenarios passed. Two new scenarios had selector failures: status matched both select option and record, and plan label included nested option text. Narrowed the first to the record and gave the plan select an explicit accessible name; assertions remain intact. Full rerun required.

## Final release verdict

Verified code: **0c3e0725f8410fa6aa425b09dbe38eee338dbbac**.
[CI43923517826](https://github.com/heke99/avtalslank/actions/runs/43923517826): **SUCCESS** — 80 code/database tests, 31 Chromium scenarios, 18 pinned donor provenance checks, web/worker/Edge type checks, production build, ten public prerenders/OpenAPI/sitemap and packaged worker-container checks. No skipped tests. Prior CI43923033992 also passed; the final run strengthens settled-mobile-menu assertions and visual capture.

Browser artifact14254837648 contains desktop/mobile key controls and account-settings evidence. Images were downloaded and visually inspected: labels, permission controls, secret display, record actions and plan/terms history fit the layouts; the 390px page has no horizontal overflow and the closed mobile sidebar is fully offscreen before capture. Screenshots use synthetic credentials only. These are UI/network-double checks, not real customer authentication or delivery evidence.

Vercel **dpl_BHjoxVnKN7tfSNFmV5X1YUcsTrzs** READY at that code commit; https://avtalslank.vercel.app/. Supabase migration account_security_controls applied, API v9 ACTIVE. Hosted smoke passed with complete rollback and zero synthetic users. All four key entry/delegation functions contain the expiry guard. Security advisor: zero findings. Live health200; unauthenticated legal/list and API-credential access to user-only key administration401. Served terms200 with matching immutable hash; OpenAPI0.6.0 served200. Snapshot generator rerun produced identical bytes and left the repository unchanged.

All ten scoped parts are implemented, deployed and verified at these levels. Payment remains unconfigured; no price, charge, subscription or entitlement was invented. Real Railway worker/scanner/verified sender, actual Auth email/secure password/MFA flows, real BankID/Freja identity and evidence verification, processor/retention annexes and controlled live signing remain outside this verified release. Account-acceptance records are synthetic in tests and no real person's terms were accepted by automation. Original avtalslank.se/OPS DNS and donor projects remain unchanged.

Next exact work: complete dedicated runtime/Auth/email provisioning, execute controlled real registration and signing flows, and finalize processor/retention terms. Use the implemented lifecycle controls for credentials; preserve unresolved-delivery rotation blocks. Implement paid-order acceptance/entitlements only after the commercial model is decided.

## Webhookåtgärder och leveransstatus

| Fynd | Rättning |
| --- | --- |
| 1. Två samtidiga inskick kan skapa dubbla webhookanslutningar | Skrivningar har ett direkt anropslås. |
| 2. Ett sent listresultat kan ersätta status under pågående ändring | En skrivning gör tidigare listläsningar inaktuella. |
| 3. En trasig webhooklista kan ge renderingsfel | Svarets form och uppgifter kontrolleras före visning. |
| 4. En väntande lista ser ut som en tom lista | Listan visar ett eget laddningsbesked. |
| 5. Rader från en misslyckad omläsning kan fortfarande erbjuda ändringar | Radåtgärder kräver att aktuell listläsning lyckas. |
| 6. Formuläret skickar adresser som saknar grundläggande HTTPS-format | Adressen kontrolleras redan i formuläret. |
| 7. Ett ofullständigt svar kan behandlas som en sparad webhook eller rotation | Vyn kontrollerar att bekräftelsen motsvarar åtgärden. |
| 8. Ett osäkert skrivsvar kan omedelbart följas av samma ändring | Vyn ber användaren hämta och kontrollera listan innan nästa försök. |
| 9. En ny åtgärd kan ersätta en signeringshemlighet som ännu inte sparats av användaren | Skapande och rotation väntar tills användaren stängt den aktuella engångsvisningen. |
| 10. En visad hemlighet saknar koppling till mottagaradressen | Mottagaradressen visas bredvid hemligheten. |
| 11. En lyckad rotation kan framstå som misslyckad när listan inte går att läsa om | Bekräftelsen och listfelet visas separat. |
| 12. Ett trasigt driftstatussvar kan krascha panelen | Statusfält och jobbräkning kontrolleras innan de visas. |
| 13. Gamla driftuppgifter kan uppfattas som aktuella när nästa läsning misslyckas | Panelen markerar att uppgifterna är från den senaste bekräftade läsningen. |
| 14. Ett svar utan köbekräftelse kan visas som en köad påminnelse | Påminnelsen visas som köad först efter uttrycklig bekräftelse. |
| 15. Ett överlappande leveranssvar kan visa flera rader för samma jobb | Leveransrader sammanförs på jobb-ID. |

Webbläsarproven använder syntetiska mottagare och kontrollerade API-svar.

## API-nycklar, kontovillkor och planintresse

| Fynd | Rättning |
| --- | --- |
| 1. Ett felaktigt nyckellistsvar kan krascha vyn eller visa en nyckel med okänd giltighet som aktiv | Rader och giltighet kontrolleras innan de visas. |
| 2. Ett tomt nyckelregister och ett filter utan träff ser likadana ut | Vyn visar olika besked för laddning, tomt register och urval utan träff. |
| 3. En öppen nyckellista kan visa en utgången nyckel som aktiv | Giltigheten kontrolleras vid fristen och när fliken återfår fokus. |
| 4. En nyckel kan erbjuda ett nytt förberett byte trots en aktiv ersättare | Vyn visar att en ersättningsnyckel finns. |
| 5. En ny nyckel kan ersätta en engångsnyckel som användaren ännu inte sparat | Utfärdande och förberedelse väntar tills engångsvisningen har stängts. |
| 6. Hela engångsnyckeln kan läsas upp automatiskt som status | Automatiskt uppläst status innehåller bara instruktionen. |
| 7. Ett bekräftat skapande kan se misslyckat ut när nyckellistan inte går att läsa om | Skapandebesked, engångsnyckel och listfel visas var för sig. |
| 8. Ett osäkert eller ofullständigt skrivsvar kan följas av ett nytt utfärdande | Användaren får kontrollera listan innan nästa utfärdande. |
| 9. Ett blankt nyckelnamn eller tomt behörighetsval kan skickas till servern | Formuläret kontrollerar namn och val först. |
| 10. En misslyckad villkorsläsning saknar en egen återställningsväg | Villkorspanelen kan hämta om den aktuella versionen. |
| 11. Villkorslänkar och historik kan visas från ett ofullständigt svar | Version, dokumentreferens, hash och historik kontrolleras före visning. |
| 12. Ett gammalt godkännande kan följa med efter en versionskonflikt | Kryssrutan nollställs och aktuell version måste hämtas och granskas. |
| 13. Omläsning efter en planversionskonflikt kan radera användarens lokala val | Ett osparat val bevaras när den sparade revisionen hämtas. |
| 14. Ett oförändrat planval kan skickas om och ett osparat val saknar återställningsväg | Endast ändringar kan sparas och den sparade versionen kan återställas i formuläret. |
| 15. Ett planval kan visas som sparat utan bekräftad revision och rätt värde | Sparbesked kräver det inskickade värdet och en ny revision. |

Verifieringen använder syntetiska arbetsytor, API-nycklar och kontrollerade API-svar.
