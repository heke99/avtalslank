# Contact transfer — 2026-11-16

Engineering_Startkit_v3.0.0 remains the baseline. Extend Avtalslänk's existing contact model, membership/scope checks, API boundary, shared CSV escaping and HTTP client. No donor connection, imported secrets or extra package dependency.

| Part | Rule / implementation | Verification |
| --- | --- | --- |
| 1. CSV reader | UTF-8, BOM, quotes/escaped quotes/newlines, comma or semicolon; 256KB/30 columns/200 contacts | pure parser cases and browser |
| 2. Column mapping | explicit indexes, different name/email/company columns; optional company | pure + browser reordered columns |
| 3. Preview | local display before confirmation; no raw file upload/storage | browser asserts zero POST before confirmation |
| 4. Validation | names/emails/company lengths, normalized email, indexed error messages | pure + all-or-nothing database test |
| 5. Duplicate policy | duplicate emails within batch reject; existing/archived emails skipped | DB preserves names/version/archive state |
| 6. Atomic import | service-only RPC; active member write permission and tenant object ownership | real PostgreSQL checks + hosted smoke |
| 7. Replay safety | per-org UUID and normalized ordered-payload hash; org advisory transaction lock | identical replay, changed payload conflict, revoked-key denial |
| 8. History | latest20 receipts: counts/reference/time; no raw rows in receipt | member/tenant checks, client direct access denied |
| 9. Export | only visible current-company subset from loaded500; formula-safe CSV | shared escaping test, browser filtered export |
| 10. API | GET/POST /v1/contacts/imports; same transaction as UI | adapter→database, scoped key test and OpenAPI0.7 |

Input is prepared locally, then POSTed as structured rows. Raw CSV is never retained on the server or localStorage. Imported contacts are intentional customer records; receipt hashes/actor metadata are still subject to the product's retention procedures. Receipt history is not an anonymous audit guarantee or a completed retention policy.

No overwritten/restored existing contact, invitations, emails, billing events or charges. No partial import after invalid rows. Server validates all rows before mutation; ordinary concurrent contact creation is protected by the unique organization/email constraint and ON CONFLICT DO NOTHING. Imports serialize through a tenant advisory lock; ordinary contact edits need not acquire that lock, avoiding a parent-row/audit FK lock cycle. The replay cache is checked only after current scope/membership/expiry checks. No automatic POST retries.

A lost response may be retried manually with the same current preview/reference. The reference lives in the mounted workspace. An unconfirmed result locks the file and mapping until a matching receipt is read, the same request succeeds, or the user explicitly releases the file. After leaving/reopening the page, a repeated file has a new reference but existing emails still skip. Receipt count is the historical original result, not current contact state. Export adds a leading apostrophe for formula-like cells; reimport does not strip that protection automatically.

Local verification:93 code/database tests and build/type gates passed. Hosted migration, Edge deployment and browser checks completed as recorded below. Browser requests use network doubles and do not prove real Auth/email/provider flows. Existing signing/payment/runtime gates remain unchanged.

Migration deployment record: Supabase assigned version20261116195314 to contact_imports. The CLI-created local file was renamed to that recorded version after applying; its SQL content is unchanged. This aligns this migration's filename with hosted history without reapplying schema or editing migration statements.


## Final verified release

Verified application code **4c29e43bbe68de26dbf96d536ee2256681d0b359**. [CI43945151803](https://github.com/heke99/avtalslank/actions/runs/43945151803): **SUCCESS** —93 code/database tests,38 Chromium scenarios,18 pinned provenance checks, Edge/web/worker type checks, production build, ten public prerenders/OpenAPI/sitemap and packaged worker-container checks. No skipped scenarios. Initial CI43944394182 also passed; visual inspection then found and corrected the inherited mobile table style hiding email. The regression asserts that email cells remain rendered at390px. All preview columns remain available through the labelled keyboard-focusable scroll region.

Hosted contact_imports migration version20261116195314 applied. tests/import-hosted-smoke.sql passed and rolled back: normalization, stored replay, changed-payload conflict, whole-batch rollback, skip-existing behavior and foreign-tenant history denial. Zero synthetic import users remain. Ordinary authenticated clients cannot execute the privileged RPC directly. Security advisor returned zero findings. Functional tests cover the transaction and lock path; no separate multi-session load/concurrency test is claimed.

API **v10 ACTIVE**; live health200, unauthenticated import history401. Vercel **dpl_HzESR78GvhLpuLjGf9q2mbqSJzGt** READY at the verified application commit4c29e43. OpenAPI0.7.0 describes both endpoints, body/reference rules, scopes, limits, results and replay conditions; includes structured request/response schemas and a synthetic example. Browser artifact **14263787946** contains final desktop/mobile evidence; images reviewed, with the corrected mobile email column visible and no page-level horizontal overflow.

All ten scoped parts complete and published. No real customer contact import, recipient email, provider signature or charge was performed. Browser mocks are separate from actual database role/tenant checks. Signing/payment readiness remains unchanged; dedicated runtime/scanner/sender, real Auth/provider acceptance tests and final processor/retention terms remain outside this verified contact release. Donor projects and original avtalslank.se/OPS DNS were not changed.

Next exact work: dedicated runtime and sender provisioning, then controlled real account/signing acceptance. Preserve this importer’s skip-existing and current-authorization-before-replay guarantees. Extend the loaded500-contact list with server pagination before claiming whole-company export or search at larger volumes.

## Kontaktregister, CSV och importkvitton

| Fynd | Rättning |
| --- | --- |
| 1. En kommaseparerad fil kan kräva ett manuellt omval innan förhandsgranskningen visas | Importen provar den andra avgränsaren när den förvalda inte ger en användbar tabell. |
| 2. Dubbla rubriker för e-post kan välja fel adresskolumn | Tvetydiga rubriker kräver ett aktivt kolumnval. |
| 3. En fil som tolkas som en enda kolumn ger ett otydligt mappningsfel | Vyn förklarar att namn och e-post behöver egna kolumner och visar avgränsarvalet. |
| 4. En långsam filläsning ser ut som en tom import | Laddningsbesked visas medan filen läses och filnamnet visas när den är inläst. |
| 5. Byte av avgränsare kan kasta resultatet från en redan bekräftad import | Den färdiga förhandsgranskningen låses tills användaren väljer en ny fil. |
| 6. Användaren måste gå igenom varje rad för att upptäcka hur många poster som behöver rättas | Förhandsgranskningen visar antalet felaktiga poster tillsammans med radfelen. |
| 7. Samtidiga klick kan skicka samma import flera gånger före nästa omritning | Bekräftelsen har ett omedelbart anropslås. |
| 8. Ett felaktigt kvitto kan visas som genomförd import | Kvittot måste motsvara importreferensen och antalet poster. Vid avvikelse går samma underlag att prova igen. |
| 9. En historikläsning kan radera felmeddelandet för ett osäkert importutfall | Importfel och historikfel har egna besked. |
| 10. En sparad import med misslyckad omläsning saknar en egen återställningsväg | Kontaktlistan kan hämtas om utan att importen körs igen. |
| 11. En tidigare historikläsning kan skriva över den nya importens kvitto | En omläsning efter import får företräde framför ett äldre historiksvar. |
| 12. En tom eller trasig historik visas som en blank yta eller kan ge renderingsfel | Historiken hanterar tomt innehåll och kontrollerar svaret före visning. |
| 13. En överlappande kontaktsida kan lägga till dubbla rader eller upprepa sidmarkören | Rader sammanförs på kontakt-ID och en upprepad sidmarkör avvisas. |
| 14. Ett tomt kontaktregister utan sökord saknar ett eget besked | Registret skiljer tomt register, tomt arkivurval och sökning utan träff. |
| 15. Ett bekräftat kontaktsparande kan se misslyckat ut om listan inte går att läsa om | Vyn bekräftar sparandet separat och erbjuder återförsök för listningen. |

Verifieringen använder syntetiska CSV-filer och kontrollerade webbsvar. Serverns befintliga medlems-, arbetsyte- och importkontroller gäller för själva lagringen.

## Återställning och kontroll av kontaktimport

| Fynd | Rättning |
| --- | --- |
| 1. Efter ett avbrutet svar går det att ändra fil och kolumner direkt och få en ny importreferens. | Vid ett obekräftat utfall låses underlaget till den befintliga referensen. |
| 2. Ett kvitto som redan finns i historiken kan inte avsluta den pågående importen i vyn. | Historikläsningen stämmer av referens och antal innan den visar importen som slutförd. |
| 3. En tom historik kan uppfattas som ett besked om att importen aldrig sparades. | Vyn förklarar att en saknad referens bland de senaste importerna lämnar utfallet öppet. |
| 4. Det saknas ett uttryckligt sätt att släppa ett obekräftat underlag. | Användaren kan bekräfta att underlaget ska släppas och får då tillbaka fokus i filväljaren. |
| 5. Det senaste bekräftade kvittot försvinner när en ny fil väljs. | Kvittot och dess referens visas tills ett nyare kvitto bekräftas. |
| 6. En långsam historikläsning håller filväljaren låst efter bekräftad import. | Efterföljande läsningar körs separat. Nästa import väntar på en pågående omläsning av kontakter. |
| 7. Export går att starta från gamla kontaktrader efter en misslyckad omläsning. | Export väntar på en aktuell kontaktlista. |
| 8. Exporten saknar ett besked när fler sidor går att läsa in. | Vyn förklarar hur fler kontakter kan tas med innan exporten. |
| 9. Ett fel när webbläsaren läser filen kan beskrivas som fel teckenkodning. | Filläsning och UTF-8-avkodning har skilda felbesked. |
| 10. Filnamnet försvinner vid storleksfel och visas först när läsningen är klar. | Den valda filens namn visas under läsning och vid avvisning. |
| 11. En giltig tolkning med den förvalda avgränsaren kan vinna även när den andra känner igen fler rubriker. | Automatiskt filval jämför igenkända rubriker när båda tolkningarna går att läsa. |
| 12. Okända rubriker kan automatiskt kopplas till namn och e-post i fel ordning. | Okända namn- och e-postkolumner kräver val i förhandsgranskningen. |
| 13. Flera tomma e-postfält beskrivs både som ogiltiga och som dubbletter. | Tomma adresser markeras som ogiltiga. Dubblettkontrollen gäller ifyllda adresser. |
| 14. Fil- och kolumnfel saknar koppling till den kontroll som användaren ska rätta. | Kontrollerna kopplas till aktuellt felbesked. Kolumnbeskedet förklarar att företag är valfritt. |
| 15. Historiken visar inget besked om sitt omfång och utelämnar hur många arkiverade kontakter som har hoppats över. | Vyn visar gränsen på 20 kvitton och antalet arkiverade kontakter som hoppades över per import. |

Återställning och export testas med syntetiska arbetsytor och kontrollerade svar. Samma befintliga servertransaktion används för importen.
