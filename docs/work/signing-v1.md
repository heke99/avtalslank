# Signing v1

Baseline: Engineering Startkit 3.0.0, imported unchanged under docs/engineering. Source ZIP SHA-256: 6f18979f0f812c2c4de8beb4077c0b4b719d483b15fd5747f1fae812e27e3481

Actor: organization sender prepares immutable documents; link recipient approves or declines only their own assigned fields. External effects are queued, never performed in the preparation transaction. All signing methods stay disabled until the integrated path is verified. Billing stays undecided.

Ten work items: UPLOAD (bounded PDF API); FIELDS (PDF geometry); ASSIGN (recipient ownership); LINK (hash-bound expiring link); VIEW (recipient data projection); DECIDE (approve/decline with document-bound intent); EMAIL (versioned safe templates/retry); FINAL (original hash verification and final PDF); WEBHOOK (signed event contract/retry); WORKER (configuration/readiness and immutable processing).

Risk: high, covering identity, original document integrity and external effects. Modules alone do not prove database transactions, RLS or end-to-end delivery.

Profiles: React/Supabase, organization isolation, external data exchange. Payments are applicable but commercial activation deferred until model is decided. Offline mutation and AI features are not applicable.

Verification: npm run verify; database tests use actual PostgreSQL roles; browser tests use synthetic transport. Live email/provider and worker checks require their own configuration.

## Integrated checkpoint (2026-11-16)

The ten signing-core parts are now wired into actual request handlers, PostgreSQL commands, web views and worker orchestration:

| Requirement | Rule owner and implementation | Verification |
| --- | --- | --- |
| UPLOAD | connected.ts -> al_flow_command -> immutable private Storage + scan job | real-PG connected journey, bounded stream tests |
| FIELDS | SigningPreparation -> API -> validate_envelope_fields, generation check | same-envelope assignment/page/geometry/stale edit SQL tests |
| ASSIGN | frozen fields and recipient-only projection in al_signer_command | foreign-recipient, other-tenant and private-path denial tests |
| LINK | links.ts HMAC-derived random session ID; DB stores token hash only | key/session binding, expiry, revoke and consumption tests |
| VIEW | Signer.tsx -> public POST handlers -> private case | Chromium recipient journey and invalid-link case |
| DECIDE | al_signer_command locks envelope then link, consent/version/hash checks, exact replay | real-role PostgreSQL, duplicate/changed decisions and sequential release |
| EMAIL | transactional outbox -> signing worker -> versioned Resend request | synthetic transport and persistent accepted/reconcile states |
| FINAL | all signers -> finalize job -> checked originals -> separate PDF/receipt/ZIP -> guarded completion | real-PG request/worker journey, final artifact and unchanged original checks |
| WEBHOOK | event trigger -> durable outbox -> private per-endpoint secret -> DNS-pinned HTTPS | target-policy tests, worker transport and signing event tests |
| WORKER | index.ts -> signingTick, per-attempt lease, scanner page count and key fingerprint heartbeat | lost lease fencing, late attempt, synthetic worker journey |

Ten further behaviors implemented in this integration: (1) sequential invitation release, (2) send replay deduplication, (3) exact decision replay, (4) cancellation after sending and revocation, (5) automatic expiry, (6) sender delivery history, (7) sender evidence download, (8) recipient final-PDF download, (9) webhook registration/deactivation and one-time secret display, (10) fragment-based new links, request/aggregate bounds and explicit unknown-outcome reconciliation.

### Trust and runtime limits

- Orchestration RPCs are service-only. The Edge verifies the user token before passing actor ID, or derives the organization from a scoped API-key hash. Caller JSON never chooses the actor.
- Cases, links, outbox, heartbeat and webhook secrets are private with no client grants and explicit restrictive RLS. Composite constraints bind tenant/case and recipient/envelope.
- Snapshot digest is authoritative in PostgreSQL over the frozen JSONB representation. Client-side core hash utilities are not an alternative authority for a live case.
- New links use /s/#token=...; the fragment is not sent to the frontend hosting server. Legacy path links can still be read. Referrer is suppressed; no analytics are added.
- Email provider acceptance is not mailbox delivery. Uncertain email outcome or a lost external-effect lease requires reconciliation; no blind resend. Provider delivery/bounce webhook ingestion is not implemented.
- Webhook DNS resolution is IPv4-only and validated before the pinned HTTPS socket; redirects are not followed. IPv6-only endpoints are not supported in this version.
- Final PDFs include an email-approval receipt; no claim of a qualified signature or independent PDF cryptographic seal. Signed data and original/final hashes are preserved in the evidence archive.
- PDF field placement has numeric normalized coordinates and an approximate preview overlay, not a pixel-exact PDF.js canvas. No drawn-signature field is enabled.
- Limits: individual originals 10 MiB, 100 pages, at most 20 originals and 50 MiB aggregate at send, 200 fields, 50 recipients, 16 KiB for non-decision signer requests and 640 KiB for encoded decisions public signing request and 64 KiB ordinary JSON requests.
- Sending remains disabled unless capability, dedicated shared link key, verified email sender and fresh configured worker all exist. BankID/Freja/drawn methods stay disabled. Billing stays unconfigured.

### Evidence and delivery status

Local npm run verify: 58 tests pass, Edge/web/worker typechecks and production build pass. Includes a real-PGlite request -> RPC -> worker -> approval -> final PDF/evidence journey with memory Storage and synthetic scanner verdict/email/webhook transports. This proves orchestration and PostgreSQL behavior, not live Auth, ClamAV, external email delivery or Railway networking. Hosted rollback smoke passes for two-tenant access, fields and fail-closed send; synthetic rows are rolled back. The two additive migrations are installed in Supabase. Security advisors return no findings.

Cloud CI/browser and exact deployment records are appended after observing outcomes. Existing browser suite is extended with recipient approval and invalid-link cases.

### Actual runtime blockers

Railway staging document-worker was inspected: no variables, no source or deployment. The connector exposes only Supabase publishable keys, so this session cannot provision the worker's own server credential. Dedicated worker SUPABASE_SERVICE_ROLE_KEY, scanner host, Resend sending key/from-domain and shared SIGNING_LINK_SECRET still require secure provisioning. No donor credentials are reused. The connected database/API/web code can be delivered while email capabilities remain disabled.

Next activation action: provision dedicated server variables using docs/SIGNING_OPERATIONS.md, deploy scanner/worker, verify live scanner and sender, then run a controlled signing journey before enabling email_approval. No permission to access another product's credentials is inferred from this requirement.

## Observed release evidence

- Code commit 602209b6d95d7c2188c62cf9934a79dff7bfecc2: [CI run 43837967913](https://github.com/heke99/avtalslank/actions/runs/43837967913) passed 58 code/database tests and nine Chromium scenarios, including public approval and sender recall.
- Supabase Edge avtalslank-api v6 ACTIVE; health 200 and invalid recipient link 401 observed. Both connected migrations are applied; hosted two-tenant rollback smoke passed and advisors returned no findings.
- Vercel deployment dpl_CjDwLVrVYEELxNyRVtYAWgDgLaQq READY at code commit 602209b6d95d7c2188c62cf9934a79dff7bfecc2; stable hostname https://avtalslank.vercel.app.
- A separate CI worker-container job now builds the packaged image and verifies qpdf plus fail-closed unconfigured readiness. Its observed result is recorded after completion. No Railway worker deployment is claimed.

### Completed container/browser release verification

[CI run 43838642068](https://github.com/heke99/avtalslank/actions/runs/43838642068) passed on d3918d7853bccb1050326dba04952782a4b3587f: verify job (58 code/database tests, nine Chromium scenarios) and worker-container job both succeeded. The container built, qpdf 11.3.0 ran and the unconfigured packaged worker correctly returned HTTP 503 with configured=false, healthy=false and signingConfigured=false. This is container packaging/fail-closed verification, not a live scanner/email integration result. Vercel deployment dpl_B36eBF3kHKdTaXbY5WxYNMjdukYc is READY for the same code. Dedicated Railway runtime provisioning remains blocked as described above; no real email, contract or charge was sent in testing.

## Runtime status superseded — 2026-11-16

Railway worker and private ClamAV are now deployed in staging/Amsterdam. Worker /live healthcheck passed, and actual private scanner/EICAR and PDF probes passed. The worker's own database server key is still missing, so business readiness and signing remain disabled. See [railway-runtime.md](railway-runtime.md) for exact deployments,100-test/38-browser CI evidence and remaining credential/provider work. Earlier statements above that no Railway source/deployment exists are historical.

## Genomförandeplan 6 december 2026

Utgångspunkt är `424c340ec55a11a243848571494474140962e187`, verifierad mot GitHubs `main`. GitHub visade inga öppna PR:er när arbetet startade. Baslinjens `npm run verify` gav 122 godkända prov. Det ordinarie Chromium-provet gav 69 av 69 vid första körningen, och det riktade upprepningsprovet återskapade sparracet i ett av tre försök. Testet väntar nu på användarens sparbesked innan det läser sparresultatet.

| Etapp | Kod och verifiering | Status |
| --- | --- | --- |
| 0 | Åtgärdsregistret 3 december, byggplanen 3 december och Engineering Startkit 3.1.0 länkades från genomförandeplanen. Källfilerna saknades i arbetsytan. Repot innehåller Engineering Standard 3.0.0 och historiskt underlag för AL-serien. | Källkoppling och fältvis täckning för 3DEC-01–84, UI-01–88 och AL-01–46 är blockerad till dess uppdragsägaren gör de tre källfilerna tillgängliga. Inget käll-ID markeras stängt. |
| 1 | `/v1/status` och utskick använder samma SQL-kontroll av aktuell workerheartbeat och matchande signeringsnyckel. Status kräver även aktiverad e-postmetod. UI använder befintlig skanningsrapport för att särskilja tekniskt slutligt skanningsfel från en avvisad PDF. | Riktade prov i lokal PGlite med approller. Återstart av dokumentjobb och full driftberedskap återstår att verifiera. |
| 2 | Befintlig `priceHash` innehåller nu avtalets innehåll och giltighetstid för alla priser. Utskick jämför den faktiskt frysta versionen innan skrivningen committas. Serverns granskningsunderlag visas i webben. Gamla pågående granskningar behöver hämtas på nytt vid aktivering. | Lokal integration verifierar 0 kr med ändrad mottagare och inga bestående utskickseffekter, prissatt tvådokumentavtal och idempotent upprepning efter commit. Separata samtidiga databasanslutningar och skrivavsikt för övriga utkastkommandon återstår. |
| 3–4 | Befintligt integrationsprov utökat från ett dokument och en mottagare till två dokument och två mottagare. Provet kör ordinarie sammanlänkade HTTP-hanterare, riktig PostgreSQL-motor i PGlite, signerarlänkar, jobbkedja, två slut-PDF:er och verifierat bevisarkiv. | Skanningsbesked, fillagring och e-postleverantör är syntetiska i provet. Kontroll från mall i samma resa, extern leverans, stor fil och komplett webbläsarresa mot riktig testmiljö återstår. |
| 5–7 | Chromium använder nätverksdubblar. Separata providerprov och fullständig registeravstämning krävs för en samlad leverans. | Öppet. |

Railway rapporterade att produktionsmiljöns `document-worker` och `clamav` var online och saknade pågående driftsändringar. Driftstatusen avser befintlig kod. Migrationerna ska tillämpas före uppdaterad Edge-funktion när en aktivering godkänts. De bevarar äldre sparade prisunderlag och den tidigare SQL-signaturen för statusprovet. För ett tidigare utskick fortsätter befintlig fryst offert att returneras.

Dokumentregistreringen i etapp 2 använder nu samma jämförelse av dokument-ID, namn, storlek och hash i webbens RPC och API-operationen. Vid förlorat registreringssvar efter bekräftad filuppladdning kan användaren upprepa registreringen i det öppna utkastet utan en ny uppladdning. PGlite-provet verifierar samma post, exakt ett skanningsjobb, en audithändelse, konflikt vid ändrat namn och nekad åtkomst för en annan arbetsyta. Chromium-provet simulerar ett avbrutet svar och kontrollerar att nästa begäran använder identiska uppgifter. Återhämtning efter en avbruten filöverföring eller omladdning återstår.

Återförsök för utskick som har sparats med granskningsbindningen kontrollerar den ursprungliga generationen och granskningshashen. Samma begäran returnerar tidigare utfall. Ändrad generation eller hash ger en konflikt. Provresan testar båda konflikterna innan den hämtar de två ursprungliga utskicksjobben. Tidigare frysta prisunderlag behåller sitt befintliga återförsöksbeteende.

Ett dokument i ett utkast vars skanningsjobb har uttömt sina tekniska försök kan nu kontrolleras på nytt från webben. Samma jobb återgår till kön och en audithändelse registreras. Originalet ligger kvar. Proverna täcker behörighet per arbetsyta, upprepat anrop och att en PDF som underkänts av kontrollen inte kan återstartas via denna väg.

### Sparpunkt inför överföring till main

Arbetet från PR #5 omfattar granskningsbundna utskick och återförsök, gemensam beredskapskontroll för signeringsworkern, återupptagbar dokumentregistrering och omstart av tekniskt misslyckade skanningsjobb. Provresan omfattar två dokument och två mottagare till två slut-PDF:er och verifierat bevisarkiv med syntetisk skanning, e-post och lagring.

Kodrevision `033c7f3` klarade 123 lokala verifieringsprov och två riktade Chromium-prov för dokumentregistrering och skanningsomstart. Tidigare revision `12efadc` klarade 70 Chromium-prov och GitHub Actions. Länken till PR #5 samlar revisionshistorik och CI-resultat.

Originalregistret med de 218 fynden, byggplanen från 3 december och Engineering Startkit 3.1.0 saknades i arbetsytan. Avstämning per fynd-ID och verifiering av verklig extern leverans återstår. För att aktivera de nya databasfunktionerna tillämpas tilläggsmigrationerna före Edge-uppdateringen. Överföringen av Git-historiken till main är en separat åtgärd från den aktiveringen.

### Fortsatt rättning efter PR #5

UI-16, UI-17, UI-80 och UI-81 följs upp i mottagarvyn. Dokumentets namn följer med förhandsvisning och originalnedladdning. Inläsning och fel visas på dokumentraden, och godkännandedelen visar vilka dokument som återstår. En tidigare öppnad fil behåller sitt eget namn om nästa fil inte kan hämtas.

Lokal verifiering: 123 tester, typkontroller och produktionsbygge. Det riktade Chromium-provet kör det publika mottagarflödet med ett simulerat filfel, ett lyckat nytt försök och godkännande. Avstämning av återstående fynd och externa prov fortsätter separat.

### Första omgången på PR #6

15 fynd rättade och lokalt provade: UI-13, UI-14, UI-15, UI-16, UI-17, UI-36, UI-79, UI-80, UI-81, UI-82, UI-83, UI-84, UI-85, UI-86 och UI-88. Fyra Chromium-prov täcker mottagarflödet, inklusive elva dokument vid 390 px, tangentbordsfokus, inläsning A → B → A, misslyckad och återupptagen nedladdning, status i en andra flik och osäkert nekande. `npm run verify` gav 123 godkända prov och godkänt produktionsbygge. GitHub CI och driftstatus redovisas separat. Övriga fynd står kvar för avstämning.

### Andra omgången på PR #6

| Fynd | Rättning och lokal evidens |
| --- | --- |
| 3DEC-20 | Signerade PDF-filer har dokumentbaserade, unika filnamn. Tester för namngivning och nedladdningsmetadata samt mottagarens nedladdning i Chromium. |
| UI-09, UI-56 | Mitt konto öppnar kontoinställningar med separat utloggning. Felmeddelanden hör till det aktuella autentiseringsformuläret. Chromium verifierar navigation, utloggning och lösenordsåterställning med simulerade Auth-svar. |
| UI-11, UI-57, UI-58 | Signeradsökningen namnger öppnaknappar och visar vilken sökning som gav resultatet. Ett fördröjt avtalsanrop tar inte över en ny vy. Chromium provar paginering med redigerat sökfält, olika knappnamn och flikbyte under anrop. |
| UI-18, UI-19 | Privat checklista utelämnar kollegor. Första utkastet kan påbörjas direkt med fokus i titelns inmatningsfält. Chromium provar båda i en privat arbetsyta. |
| UI-20, UI-63, UI-64 | Visa alla och byte av arbetsyta återställer avtalsfiltren. Ett ogiltigt datumintervall visar en förklaring utan tomt sökresultat, och export är avstängd. Chromium verifierar alla tre vägarna. |
| UI-21, UI-62 | Uppdateringsdatum visas även vid 390 px och räknas i svensk tid, precis som datumfiltret. Chromium provar en uppdatering som infaller på olika kalenderdagar i UTC och svensk tid. |
| UI-52, UI-65 | Mobilmenyn visar öppet tillstånd, stängs med Escape och lämnar tillbaka fokus. Översikten räknar också avtal där slutdokument framställs. Chromium provar tangentbord och räknare. |

Den här omgången omfattar 15 register-ID:n. Lokal verifiering körs med `npm run verify` och Chromium med simulerade svar. Produktionsstatus och externa leverantörsprov redovisas separat.

### Tredje omgången på PR #6

15 fynd rättade och lokalt provade. UI-01 och UI-02 skiljer avtalslistans laddning, fel och tomma utfall från mallhämtningens resultat. UI-03 och UI-04 ger en separat felvy för historiken och hämtar nya händelser efter återkallning och leveransuppdatering. UI-07 flyttar tangentbordsfokus till mottagarsteget.

UI-32, UI-40 och UI-41 visar inbjudans roll och tidsfrist, behåller föregående inbjudningslänk vid en senare misslyckad begäran och visar tomt sökresultat för kontakter. UI-49–51 ger fokus på mallnamnet, visar sparfel i dialogen och bekräftar borttagning. UI-34, UI-59, UI-60 och UI-67 visar mottagarstatus, uppdaterar mottagare och avtal tillsammans, visar utkastbesked endast för utkast och spärrar samtidiga leveransuppdateringar.

`npm run verify` klarade 124 prov och produktionsbygget. Sju riktade Chromium-prov kördes med simulerade serversvar.

### Fjärde omgången

15 register-ID:n har egna riktade Chromium-prov eller täcks av ett gemensamt flödesprov.

| Fynd | Rättning och prov |
| --- | --- |
| UI-08, UI-10, UI-61 | Val av arbetsyta och skapande av företag har egna åtgärder. Företagsflikarna har tangentbordsstöd och namngiven panel. Avtalsdetaljen återgår till rätt lista och återställer fokus. |
| UI-12, UI-27, UI-29, UI-30, UI-33 | Kontaktfel påverkar inte Team. Påbörjat avtalsnamn och kontaktuppgifter finns kvar vid navigering inom respektive flöde. Sparat företagsnamn uppdateras direkt och tidigare hämtade aktivitetssidor behålls vid flikbyte. |
| UI-53, UI-54, UI-55 | Uppgifter för respektive kontotyp återställs vid typbyte. Ändrad villkorstext kräver ny markering. Korrigering av e-postadress behåller andra inmatade uppgifter och rensar lösenordet. |
| UI-74, UI-75, UI-76, UI-78 | Mallfält kräver komplett rollmappning. E-post skiljer mottagare med samma namn. Förhandsvisningen går till det tillämpade fältets dokument och sida. Fältsteget visar när dokumentkontrollen pågår. |

Den här omgången ändrar webben. Riktade Chromium-prov använder simulerade svar.

### Femte omgången

| Fynd | Rättning och prov |
| --- | --- |
| UI-05, UI-06, UI-24 | En ny mall-PDF kan förhandsvisas utan att befintliga fält tas bort. En sparad mall kan hämta om sin PDF. Fältens sidnummer syns och förhandsvisningen följer valt fält. |
| UI-22, UI-23, UI-26, UI-28 | Titelsökningen anger sitt omfång. En kontakt förifyller mottagarformuläret utan skrivning. Utkastfält spärras medan de sparas. Dokument och mottagare har egna lässtatusar och återförsök. |
| UI-42, UI-66 | Aktivitetsrader visar avtal och referens. Bevispaket får avtalstitel och stabil referens i filnamnet. |
| UI-69, UI-70, UI-71 | PDF-uppladdning kan fortsätta i samma utkast. En bekräftad filuppladdning upprepas inte om dokumentregistreringen fallerar. Mallistan uppdateras från sparsvaret och skapandets inmatningar skyddas medan det pågår. |
| UI-72, UI-73, UI-77 | PDF-motorn pekar ut fältet vid textfel, förhandsvisningen utelämnar tomma värden och äldre mall-ID:n mappas till interna renderings-ID:n. |

Alla 15 källposter har riktade Chromium-scenarier med simulerade svar. Ingen ny migration behövs.

### Sjätte omgången

| Fynd | Rättning och verifiering |
| --- | --- |
| UI-25 | En versionskonflikt hämtar hela avtalsutkastet. Ändringar i olika fält bevaras och ändringar i samma fält kräver ett aktivt val. |
| UI-35, UI-39 | Fältsteget återanvänder den senast öppnade PDF:en inom samma avtal. Ett äldre svar kan inte ersätta en nyare webhooklista. |
| UI-37, UI-43, UI-44, UI-45 | Sparade supportanteckningar bekräftas även om listan inte kan läsas. Återföring uppdaterar API-panel och bolagsrad. Bolagsåtgärder behåller aktiv sökning och sida. Motivering krävs innan åtgärderna aktiveras. |
| UI-38, UI-46, UI-47, UI-48 | Betalperioder använder svensk tid. Betalningsanslutningarna har separat återförsök. Ett sparat prisupplägg syns även när katalogen inte kan läsas. Nytt paket återställer formuläret. |
| 3DEC-68, 3DEC-78, 3DEC-80, 3DEC-81, 3DEC-83 | Ifyllda PDF-filer över 10 MB stoppas innan utkastet skapas. Dokumentfält kan läsas in igen. Mallfält kan flyttas till en annan sida och placeras med tangentbord. Stängd mobilmeny hoppas över vid tabbning. |

Omgångens 16 källposter provas med Chromium och simulerade serversvar. Ingen ny migration. Ändringen i editorpaketet breddar en typgräns utan att ändra kommandots beteende.

### Sjunde omgången

| Fynd | Rättning och prov |
| --- | --- |
| 3DEC-03, 3DEC-04, 3DEC-79 | Osparat mallarbete skyddas vid navigering. Borttagning av dokument eller mottagare visar kopplade fält före skrivning. Ett ogiltigt filbyte spärrar sparning tills felet rättas eller bytet avbryts. |
| 3DEC-06, 3DEC-27, UI-68, UI-87 | Avsändaren ser lagrad signeringsfrist och, vid skrivbehörighet, skälet till nekande. Mottagaren ser det frysta avsändarnamnet för nya utskick och den faktiska tidsgränsen för slutfilen. Tidigare frysta utskick backfylls inte. |
| 3DEC-30, 3DEC-43 | Ett svar med HTTP 429 kan använda antal sekunder eller HTTP-datum för att ange nästa mejlförsök. Ett tillfälligt utskicksstopp ger HTTP 503 med samma felkod. |
| 3DEC-32, UI-31 | Efter inbjudningsacceptans väljs den returnerade arbetsytan efter kontroll mot aktuella medlemskap. Administratören kan identifiera arbetsytans medlemmar med e-postadress. |
| 3DEC-74, 3DEC-76, 3DEC-77, 3DEC-84 | Det frysta granskningsunderlaget har ett riktat prov. Skickade avtal öppnas i uppföljningen. Avtalsadressen överlever omladdning och återgången går till rätt lista. Det aktiva granskningssteget exponeras och rullas in på mobil. |

15 källposter. Produktion kräver att migrationen för avsändaruppgifter och uppföljning tillämpas före uppdaterad webb och Edge. Chromium använder simulerade svar, och SQL-prov körs med riktiga approller i en lokal PostgreSQL-motor.

### Åttonde omgången

| Fynd | Rättning och prov |
| --- | --- |
| 3DEC-08, 3DEC-29, 3DEC-54, 3DEC-60 | Avstängda webhooks stoppas före leveransförsöket. Adressbyte kräver en ny webhook. Avbrutna avtal har en giltig webhookhändelse och signeringshändelser anger mottagarens ID. Databas- och workerprov täcker leveransgränsen. |
| 3DEC-55, 3DEC-57, 3DEC-58, 3DEC-59, 3DEC-61 | Workern kontrollerar länken före utskick. Påminnelseintervall räknas från leverantörens accept. Omförsök kräver en mottagare som fortfarande kan få utskicket. Leveranshistoriken visar nästa försök och referens. Inbjudan visar fryst avsändarnamn. |
| 3DEC-11, 3DEC-40, 3DEC-73 | Inloggningen erbjuder ny bekräftelselänk. Aktuell debitering visas separat från månadsrapporten. Publika priser kan läsas om efter fel och hanterar långsamma svar. Chromium provar flödena med simulerade svar. |
| 3DEC-23, 3DEC-52, 3DEC-72 | API-dokumentationen beskriver faktiskt behörighetskrav och granskningshash. API-nycklar med skrivbehörighet kan ändra utkast med generationskontroll. Administratören kan skilja misslyckad filskanning från misslyckad PDF-finalisering. Databasprov kör med approller. |

Fyra databasmigreringar behövs före uppdatering av webben, API:t och workern.

### Nionde omgången

| Fynd | Rättning och prov |
| --- | --- |
| 3DEC-10, 3DEC-31, 3DEC-75 | Dokumentkontroll och signeringsjobb har separata beredskapsstatusar. Utskicksgranskningen visar aktuell spärr och kan kontrollera status igen. Databas- och Chromium-proven täcker färskhet, nyckel och återhämtning. |
| 3DEC-35, 3DEC-64 | PDF-formulär låses i slutkopian. PDF-dokument med befintliga signaturer spärras vid uppladdningskontroll och slutbehandling. Originalet lämnas intakt. |
| 3DEC-62, 3DEC-63 | Bevisarkivet innehåller en versionsmärkt fryst avtalsbild och en dokumentförteckning som binder originalfilnamn till arkivpost och hash. Kötid, skapandetid och publiceringstid kommer från respektive steg. |
| AL-46 | Aktivitetsloggen hämtar en extra rad för att avgöra om det finns en nästa sida. Chromium provar ett avslut med exakt 50 händelser. |
| 3DEC-18, AL-13, AL-44 | Befintlig rättning verifierad för omprov av tekniskt dokumentfel på samma fil, filtrering på `finalizing` med läsnyckel och HTTP 413 vid överskriden storleksgräns. |
| AL-32, AL-34, AL-38, AL-39 | Befintlig rättning verifierad för återföringsknappen, rensning av föregående månads siffror och CSV-export som kan återimporteras med ursprungliga värden och inom filgränserna. |

Databasmigreringen lägger till separata statusar för dokumentkontroll och publiceringstid för nya slutdokument. Äldre workers stöds under utrullningen.

Ett kompletterande databasprov verifierar att arbetsytans avtal måste matcha vid läsning av en låst offert. Det provar också leveranshistoriken mot databasen och kontrollerar att läsning av avtalsunderlag, leveranser och slutdokument undviker lås för skrivning.

### Tionde omgången

| Fynd | Rättning och prov |
| --- | --- |
| 3DEC-05 | PDF-raden markeras öppnad efter lyckad rendering. Vid renderingsfel kan mottagaren hämta den redan integritetskontrollerade filen. |
| 3DEC-07, 3DEC-26, 3DEC-56, AL-02 | Mottagaren kan läsa sitt eget registrerade svar efter avtalsfrist eller en annan mottagares nekande i den avgränsade statusvyn. Ett uttömt slutjobb visas separat, och avsändarens omstart behåller svaren. |
| 3DEC-66, 3DEC-67 | Edge strömmar ZIP-filen och skickar byteintervall vidare till lagringen. Webben hämtar en kortlivad adress innan den startar arkivhämtning i webbläsaren. Databasprovet kontrollerar arbetsyta, signeringslänk, SHA-256 och delvis hämtning med simulerad lagring. |
| 3DEC-39, AL-03, AL-04 | Rensningskön låser varje batch och prioriterar filer som ännu inte har provats. Testet täcker övergivna objekt, registrerade och publicerade filer, aktiv slutlease och 25 köade rader. |
| AL-29 | Ett äldre svar får inte flytta ett färdigställt avtal bakåt och dölja nedladdningen. |
| AL-11, AL-24, AL-27, AL-43 | Befintlig rättning verifierad för idempotent avbrytning, atomisk borttagning av fältreferenser, tidiga filgränser och begripligt svar vid ogiltigt kalenderdatum. |

Två migreringar behövs före webben, API:t och workern. Minnesprovet för stora slutjobb fortsätter under 3DEC-65.

### Elfte omgången

| Fynd | Rättning och prov |
| --- | --- |
| 3DEC-24, 3DEC-25 | Avaktivering av utfärdaren spärrar nycklar och väntande inbjudningar permanent. Ett PostgreSQL-prov avaktiverar och återaktiverar samma medlem. |
| 3DEC-46 | En skrivnyckel kan ladda upp och skicka via anslutna API-flöden utan separat läsbehörighet. Det ordinarie förberedelseanropet behåller läskravet. |
| 3DEC-14, 3DEC-19, 3DEC-45, 3DEC-47 | Granskningen väntar på att mottagarredigeringen sparas eller stängs. Otillgängliga signeringsmetoder kan inte väljas. Sparningen kontrollerar ursprungliga mottagaruppgifter. En ny mottagare läggs efter högsta befintliga position. |
| 3DEC-44, AL-23, AL-06 | Befintlig granskningsbindning verifierad för en sent tillagd mottagare och ändrad e-post vid både betalt och kostnadsfritt utskick. OpenAPI kräver samma hash som servern. Testet kör ändring före utskick i samma lokala PostgreSQL-motor. |
| AL-01, AL-10 | Befintliga återställningsflöden verifierade för uttömd slutlease och tekniskt skanningsfel. Slutprovet återupptar jobbet och publicerar en gång. |
| AL-25, AL-26, AL-42 | Befintlig rättning verifierad för kopiering av mottagarens företagsuppgifter, avvisning av ogiltigt organisationsnummer och historisk sökning efter en senare profiländring. |

Tillämpa de tre databasmigreringarna före uppdatering av webben och API:t.

### Tolfte omgången

| Fynd | Rättning och prov |
| --- | --- |
| 3DEC-12 | Ett planerat API-nyckelbyte behåller den befintliga nyckeln tills administratören bekräftar bytet. Lokal integration provar båda nycklarna, upprepad bekräftelse och senare spärr av den tidigare nyckeln. |
| 3DEC-65 | Slutjobbet skriver arkivdelar stegvis till temporär fil och läser tillbaka dem med storleks- och hashkontroll före uppladdning. Ett lokalt prov med fem PDF-filer på sammanlagt cirka 48,6 MiB gick från 754 till 362 MiB i minnestopp med simulerad lagring och strömmad konsumtion. |
| 3DEC-51, AL-20 | Återställningsformuläret visas för en verifierad återställningssession. Bekräftelselänken överlever omladdning i samma historikpost utan token i adressen. |
| 3DEC-50, 3DEC-71 | API:t visar debiteringskonfiguration och effektiv API-rätt i separata fält. Om den senaste betalperioden återförs används den längsta kvarvarande giltiga perioden. PostgreSQL-provet kontrollerar även att åtkomsten upphör när samtliga perioder återförts. |
| 3DEC-82 | Mallvyn grupperar PDF-formulär och återanvändbara fältmallar separat. Sökning och antal avser båda grupperna. |
| AL-07, AL-08, AL-19, AL-21 | Befintlig rättning verifierad för aktuell betalstatus, utebliven tom pakettabell, återgång till väntande teaminbjudan och prioritering av aktiva inbjudningar vid 200-radersgränsen. |
| AL-30, AL-31, AL-33, AL-35 | Befintlig rättning verifierad för tariffbyte till noll, paketspärr i admintalet, svensk månadsgräns för användning och köad synk vid arkivering. Leverantörssynk ligger kvar spärrad tills leverantören är konfigurerad. |

Tillämpa de två databasmigreringarna före webb och Edge. Workern kan rullas ut från samma revision.

### Trettonde omgången

| Fynd | Rättning och prov |
| --- | --- |
| 3DEC-34, 3DEC-48, 3DEC-49 | Återförsök återanvänder filreferens, fältsparning eller utkastreferens. Ett avbrutet uppladdningssvar kan återhämta redan lagrade bytes. En ändrad begäran med samma referens avvisas. |
| 3DEC-53 | Granskningspris och fryst underlag läses från samma ögonblicksbild utan skrivlås på avtalsraden. Utskicket behåller låsen. PostgreSQL-provet kontrollerar låstyperna. |
| 3DEC-01, 3DEC-16, AL-17 | Fält för olika mottagare får inte överlappa. Fältförhandsvisning och PDF-rendering använder sidans ursprung, beskärning och synliga gränser. Databas- och renderingsprov täcker synliga ytor, rotation och för bred text. |
| 3DEC-17, AL-22 | Beslutets storleksgräns rymmer svar för samtliga 200 fält i webbformuläret. API-provet skickar 130 längre svar. |
| 3DEC-02, 3DEC-36, 3DEC-37, 3DEC-38 | Mallens PDF skannas före registrering och delning. Sparningen använder verifierat sidantal och återger tidigare sparad version vid identiskt omförsök. PDF-mallar ändras via PDF-redigerarens kontrakt. |
| AL-28, AL-41 | Prov förhindrar utskick med osparade avtalsuppgifter. Escape och navigering frågar innan osparat mallarbete kastas. |

De fem migrationsfilerna tillämpas före ny webb, Edge och worker. Dokumentkontrollen återanvänder befintliga PDF- och scannerprov. PDF-mallens verifierade fil lagras privat.

### Fjortonde omgången

| Fynd | Rättning och prov |
| --- | --- |
| 3DEC-28, AL-18 | Signeringsbilagan bäddar in ett arabiskt typsnitt, formar texten från höger till vänster och bevarar avtalets originalhash. PDF-proven extraherar svenska, polska och arabiska namn samt text med diakritiska tecken. Ändringen gäller nygenererade bilagor. |
| 3DEC-15, AL-05 | Återkallelse och start av mejlöverlämning använder samma avtalslås. Jobb med okänt utfall går till avstämning. Databas- och workerprov täcker återkallelse före och efter överlämning, accepterad leverans, signerad mottagare och HTTP-datum vid 429. |
| AL-12 | Ett avbrutet avtal når en simulerad webhookmottagare med verifierad signatur. När samma händelse återkommer efter 503 kan mottagaren känna igen den på samma händelse-ID. |
| 3DEC-33, AL-14, AL-16 | Översikten hämtar fem avtal och separata räknare. Avtalslistan hämtar högst 101 rader inklusive kontrollraden för nästa sida. PostgreSQL provar 305 avtal i daterat urval. Chromium provar att sent detaljsvar ignoreras efter sidbyte och att arbetsytebyte behåller isoleringen. |
| 3DEC-41, AL-40 | Kontaktregistret och mottagarväljaren söker på servern med samma arbetsyte- och sidvillkor. Ett lyckat importkvitto visas även när omläsningen misslyckas. Upprepad läsning skickar ingen ny import. |
| AL-36, AL-37 | Fältmall och PDF-mall använder samma grundvalidering för fälttyper, geometri och äldre mall-ID. PDF-mallar tillämpar sidantal och spärrar överlappande tryckfält före användning. |
| AL-09, AL-15, AL-45 | Nya sökord skiljs från tidigare träffar, bevarade nästa-sida-träffar behåller söketiketten och superadmin stannar på samma företagssida efter en ändring. Aktivitetsloggen får avtalsnamnet från den avgränsade databassidan även för äldre avtal. |

Tillämpa de fyra migreringarna före webb och worker. Webbläsarprov använder syntetiska arbetsytor och leverantörssvar.

### Femtonde omgången

| Fynd | Rättning och prov |
| --- | --- |
| 3DEC-13 | API-nycklar kan binda uppladdning, fältsparning och utskick till ett oförändrat anrop. Samma begäran returnerar tidigare utfall och ändrat innehåll med samma nyckel avvisas. PostgreSQL-provet kör de riktiga HTTP-adaptrarna, två PDF-uppladdningar och utskick med syntetisk mejltransport. |
| 3DEC-42 | API:t kan ladda upp en privat PDF, följa källskanningen, spara mallfält och skapa ett utkast från angiven version. Klientprovet simulerar en avbruten registrering efter uppladdning och verifierar samma genererade bytes, samma utkast och rätt nyckelbehörigheter. |
| 3DEC-69 | Offert och kostnadsunderlag tillämpar samma frysta dokumentkvot. Kalendermånad eller kalenderår följer paketets intervall i svensk tid. Inkluderade PDF:er drar av grundpriset per dokument. Extra signerare följer tarifferna. Samtidiga utskick från samma arbetsyta samordnas under ett gemensamt lås. PostgreSQL-provet verifierar att en inaktuell offert avvisas och att de två slutliga kostnadsraderna stämmer. Ingen betalprocessor anropas. |
| 3DEC-70 | Ett positivt användarantal i det tilldelade paketet kontrolleras när en medlem tillkommer eller återaktiveras. Båda vägarna låser samma arbetsyta. Noll innebär att gräns saknas. PostgreSQL-provet verifierar inbjudan och återaktivering vid gränsen. |
| 3DEC-22 | En arbetsyteägare kan ge en namngiven plattformsadministratör tillgång till status för ett avtal i ett supportärende i en timme. Tilldelning, läsning och återkallelse loggas. Avtalsinnehåll, mottagare och ändringsrätt ingår inte. Rollen, arbetsytan och återkallelsen provas. |
| 3DEC-09 | Leveransstatus hämtas per accepterad referens från Resends autentiserade API. Mottagen av leverantören, levererad till mottagarens e-postserver och studsad visas separat. Endast aktuell lease kan registrera status. Mottagaradresser och mejlinnehåll sparas inte av statusjobbet. |

Tillämpa de sex databasmigreringarna före webb, Edge och worker. Workern kan använda en separat statusnyckel via `RESEND_STATUS_API_KEY`; annars används den befintliga Resend-nyckeln. Statusjobbet hämtar enbart leveransreferenser som Avtalslänk redan har registrerat.

### Uppföljning efter femtonde omgången

| Fynd | Rättning |
| --- | --- |
| 1. Oklart svar när ett PDF-utkast skapas | Webben återanvänder samma utkastreferens vid omförsök. |
| 2. Oklart svar när en mall-PDF laddas upp | Webben begär kontroll av samma lagringsobjekt före en ny uppladdning. |
| 3. Mallfält redigerbara under sparning | Fältens redigeringskontroller låses tills sparningen är klar. |
| 4. Skanningsarbete efter stängd redigerare | Väntande läsning avbryts före nästa anrop och ett sent sparat svar öppnar ingen stängd vy. |
| 5. Äldre fält-ID kan få ett ärvt inmatningsvärde | PDF-redigeraren använder enbart värden som uttryckligen hör till fältet. |
| 6. Kontaktsökning visar tomt innan servern svarat | Visar laddning under väntan och tills det aktuella sökordet har besvarats. |
| 7. Kontaktlistan kan fastna på ett överlappande resultat | Sidmarkören kommer från serverns sista använda rad även när en dubblett filtreras bort. |
| 8. Omförsök på nästa kontaktsida tappar föregående sida | Omförsöket återanvänder den misslyckade sidans markör. |
| 9. Importhistoriken visar ett tidigare läsfel efter återhämtning | Lyckad omläsning rensar historikens fel och behåller separat besked om kontaktlistan. |
| 10. En tidigare avtalssida återkommer när filter återställs | Ett nytt filterurval börjar på första sidan. |
| 11. Avtalslistan visar ett gammalt fel under omförsök | Väntande omförsök visas som laddning. |
| 12. Misslyckad avtalssida saknar väg tillbaka | Föregående sida är tillgänglig även vid läsfel. |
| 13. Supportvyn behåller avtalsstatus efter utgång | Den öppna vyn döljer statusen vid den tidpunkt som servern har angett. |
| 14. Ett läsfel efter en lyckad supportåtgärd förväxlas med skrivfel | Sparbesked och läsfel visas separat. Återkallad åtkomst visas direkt i listan. |
| 15. Ett läsfel efter skapad webhook kan leda till ett nytt skapandeförsök | Formuläret töms efter bekräftad skapning. Hemligheten och ett separat omläsningsbesked behålls. |

Medlemskapskontrollen i checklistan har timeout, omförsök och en begränsad läsning. Hela webhookhemligheten läses inte längre upp via live-regionen. Förhandsgranskning av pris och underlag nollställs när automatisk laddning spärras. För 3DEC-21 visar administrationen den befintliga regeln om en betald API-period. Produktbeslutet finns under [Åtkomst till kund-API](#åtkomst-till-kund-api).

### Mottagarens signeringsvy

| Fynd | Rättning |
| --- | --- |
| 1. Ett länkbyte i samma flik lämnar föregående avtal öppet | En ny länk får en egen signeringsvy och egna inmatningsvärden. |
| 2. Ett avslutat mottagarbesök lämnar nedladdningar eller statusanrop igång | Anrop avbryts när vyn stängs eller länken byts. |
| 3. Ett nätavbrott vid öppning ger generellt fel | Nätfel får ett eget besked i signeringsvyn. |
| 4. Omförsök efter läsfel kräver en omladdning | Mottagaren kan öppna samma länk på nytt direkt i vyn. |
| 5. Ett 429- eller 408-svar låser upp ett svar med okänt utfall | Mottagaren kan försöka igen med samma beslut och värden. |
| 6. En tom eller trasig bekräftelse kan tolkas som ett registrerat svar | Vyn kräver en bekräftad mottagarstatus för att visa beslutet som klart. |
| 7. Ett återkallat avtal ligger kvar efter misslyckad statusläsning | Avtalet och tillhörande PDF-filer rensas när tjänsten avvisar länken. |
| 8. Tidigare dokumentgenomgång följer med till ett annat avtalsunderlag | Förhandsvisning, markerade dokument och värden rensas vid ändrat underlag. |
| 9. Signeringsformuläret ligger öppet efter fristen | Vyn bevakar fristen och spärrar nya beslut även när fliken återupptas. |
| 10. Formulärets inskickningsfunktion förlitar sig på knappen | Inskickningsfunktionen kontrollerar att samtliga nuvarande dokument öppnats och att godkännande markerats. |
| 11. Samtidiga klick kan starta två anrop före omritning | Beslut, dokumentöppning och sluthämtning har omedelbart lås där anrop kan överlappa. |
| 12. Förhandsvisningen saknar snabb väg tillbaka med tangentbordet | Escape stänger förhandsvisningen och återställer fokus. |
| 13. Slutdokument kan begäras i övergången precis när fristen löper ut | Nedladdningen kontrollerar fristen också vid klick. |
| 14. Ett färdigt avtal hänvisar till en nedladdning som har löpt ut | Hänvisningen visas så länge slutdokumenten är tillgängliga. |
| 15. Mottagaren kan bara vänta vid långsam statusuppdatering | Manuell statusläsning finns vid väntan, pågående slutbehandling och ett osäkert beslut. |

Kontrollerna i webben kompletterar tjänstens befintliga kontroll av signeringslänk, avtalsunderlag, samtycke, frist och beständig registrering. Ändringen berör enbart mottagarens webbgränssnitt.

### Avtalsregister, leveranser och supportåtkomst

| Fynd | Rättning |
| --- | --- |
| 1. En tom sökning presenteras som resultat för ett tomt citat | Registret visar en egen rubrik för den ofiltrerade listan. |
| 2. Tangentbordsinskick kan överlappa med pågående sökning eller sidläsning | Båda använder samma omedelbara anropslås. |
| 3. Ett överlappande resultat visas flera gånger | Senare sidor sammanförs på avtals-ID. |
| 4. En felaktig eller upprepad sidmarkör kan ge en loop | Sidan kontrolleras innan föregående lista eller sidmarkör ersätts. |
| 5. Saknat datum eller bolagsnamn ger trasig metadata i registret | Endast tillgängliga uppgifter visas, med svensk tidszon för avslut. |
| 6. Leveransuppdatering och omköning kan starta samtidigt | Läsning och ändring använder ett gemensamt anropslås. |
| 7. Ett fel i avtalsstatus kan skriva över felet för leveranshistoriken | De två statusläsningarna har egna felmeddelanden. |
| 8. Ett bekräftat omförsök syns inte om omläsningen misslyckas | Bekräftelsen visas tillsammans med det separata läsfelet. |
| 9. Gamla jobbrader kan erbjuda nya ändringar efter osäkert utfall eller fel vid uppdatering | Användaren hämtar aktuell status innan återställningsknapparna aktiveras igen. |
| 10. En för kort eller lång avstämningsreferens ger ett generellt API-fel | Gränssnittet förklarar och kontrollerar gränsen på 3–160 tecken. |
| 11. En sen hämtning av bevispaket kan starta efter att användaren lämnat avtalet | Hämtningen avbryts när avtalsvyn stängs. |
| 12. Snabba inskick kan skapa dubbla supportåtkomster | Ändringar låses direkt och formuläret låses medan anropet pågår. |
| 13. Blanksteg kan få en för kort ärendereferens att passera formuläret | Minimilängden kontrolleras efter trimning. |
| 14. En utgången supportåtkomst kan ligga kvar som aktiv i ägarens öppna lista | Listan uppdateras vid fristen och återkontrolleras när fliken får fokus. |
| 15. Avtalsstatus i supportärendet ligger kvar efter att panelen stängts | Panelen rensar statusen och bortser från ett svar som tillhör en tidigare öppning. |

Ändringarna berör webben. Befintliga kontroller av arbetsyta, roll, avtal, jobbstatus och åtkomstfrist i API och databas ligger till grund för vad gränssnittet visar.

### Utskicksgranskning, företagsuppgifter och fältmallar

| Fynd | Rättning |
| --- | --- |
| 1. Ett prissvar utan användbar referens kan visas och godkännas | Referens och belopp kontrolleras innan priset visas. |
| 2. Ett ofullständigt granskningsunderlag kan krascha granskningen | Dokument, mottagare och fält kontrolleras före visning. |
| 3. Ett svar kan ange både kostnadsfri signering och ett debiterbart belopp | Uppgiften om kostnadsfri signering kräver totalsumma noll. |
| 4. Flera klick kan starta överlappande prisuppdateringar | Prisuppdateringen har ett omedelbart anropslås. |
| 5. Granskningen kan visa ett pris medan avtalet har osparade ändringar | Prisunderlag och godkännande spärras tills den aktuella versionen går att granska. |
| 6. Ett ändrat pris kan lämna det gamla godkännandet tillgängligt efter avvisat utskick | Pris- och versionskonflikter hämtar aktuellt underlag och begär nytt godkännande. |
| 7. Ett utskick eller en annan företagsändring kan startas under pågående sparning | Företagsändringar, återkallning och utskick spärras under uppdateringen. |
| 8. Ett felaktigt organisationsnummer ger ett generellt serverfel | Mottagarformuläret återanvänder nummersvalideringen och fokuserar rätt fält. |
| 9. Ett bekräftat sparande kan se misslyckat ut när avtalet inte kan läsas om | Sparbekräftelsen behålls och omläsningen kan göras separat innan utskick. |
| 10. Ett öppet formulär kan visa äldre företagsuppgifter efter en uppdatering | Uppdaterade servervärden visas när användaren inte har osparad inmatning. |
| 11. En tom eller väntande mallista ser ut som en färdig lista utan val | Mallväljaren visar laddning, tomt läge och återförsök vid läsfel. |
| 12. Ett oväntat mallsvar eller en ogiltig fältlayout ger fel först vid kopiering | Listan och den valda mallens innehåll kontrolleras innan den kan användas. |
| 13. Gammal mallversion, otillgängligt måldokument eller borttagen mottagare kan lämna gamla val kvar | Berörda val återställs när deras underlag försvinner eller ändras. |
| 14. Det märks först vid kopiering att mål-PDF:en är för kort | Mallen visar vilken sidgräns PDF:en måste klara innan den kan användas. |
| 15. Samtidiga klick kan tillämpa samma mall på samma uppsättning fält | Efter en kopiering måste fältlistan uppdateras innan nästa klick kan tillämpa mallen. |

Granskningen och fältkopieringen ligger i webben. Befintliga serverkontroller för avtalsversion, prisreferens, fält, arbetsyta och signeringsberedskap används vid sparning och utskick.

### Mottagarredigering, PDF-förhandsvisning och utkastkopior

| Fynd | Rättning |
| --- | --- |
| 1. Samtidiga inskick kan starta flera avtalsåtgärder | Detaljvyn reserverar åtgärden direkt före anropet. |
| 2. Stängning av mottagarformuläret kan kasta osparade värden utan varning | Ändrade värden skyddas med en bekräftelse. |
| 3. Navigering från mottagarsteget kan kasta ändringar | Mottagarformulärets osparade värden ingår i utkastets navigeringsskydd. |
| 4. Öppning och stängning av mottagarformuläret kan lämna tangentbordsfokus på fel plats | Fokus går till formuläret och tillbaka till redigeringsknappen. |
| 5. Mottagaruppgifter kan ändras medan ett pågående anrop sparar de tidigare värdena | Inmatningen och val av sparad kontakt pausas medan åtgärden pågår. |
| 6. En redigering utan ändrade värden kan skapa en onödig sparning | Spara-knappen väntar på en ändring och en tillgänglig signeringsmetod. |
| 7. Ett mottagarnamn som består av blanksteg kan passera formuläret | Namnet trimmas och valideras före anropet. |
| 8. Ett ofullständigt svar vid tillägg eller redigering kan stänga eller rensa formuläret som om ändringen sparats | Sparbeskedet kontrolleras innan formuläret nollställs. |
| 9. Ett ofullständigt granskningsunderlag kan behandlas som om det saknade beroende PDF-fält | Borttagning avbryts om fältlistan inte kan läsas och valideras. |
| 10. En försenad PDF-hämtning kan öppna en tidigare dokumentversion eller lämna en oanvänd förhandsvisning | Hämtningen får bara öppna aktuell förhandsvisning för samma dokument. |
| 11. En felaktig kontrollsumma kan döljas bakom ett allmänt felmeddelande | Dokumentets kontrollsumma får ett eget besked. |
| 12. Förhandsvisningen saknar snabb tangentbordsväg ut | Escape stänger förhandsvisningen och återställer fokus. |
| 13. Ett ofullständigt svar vid ny PDF-kontroll kan ändra statusen felaktigt | Vyn kräver rätt dokument-ID och bekräftad köstatus. |
| 14. Ett kopieringssvar kan återöppna källavtalet eller visa ett oväntat avtal | Vyn kräver ett nytt utkast i samma arbetsyta. |
| 15. Ett osäkert kopieringssvar kan följas av ännu en kopia från samma formulär | Användaren får kontrollera avtalslistan före ett nytt försök. |

Verifieringen använder syntetiska mottagare, dokument och kontrollerade API-svar.


### Åtkomst till kund-API

3DEC-21 stängt genom produktbeslut den 7 december 2026. Kund-API kräver en giltig, betald abonnemangsperiod och en giltig nyckel med rätt behörighet. När företaget har ett tilldelat paket ska API ingå i paketet. Kostnadsfri signering i webbappen hanteras separat. Samma behörighetsregler gäller pilotkunder.

En återförd betalning upphör att styrka perioden. En annan giltig bekräftad betalning kan fortfarande ge åtkomst. Den befintliga serverkontrollen och betalningsregistreringen används. Den publika API-guiden förklarar periodkravet. Befintliga PostgreSQL-prov täcker periodens utgång, spärr och paket utan API. Webbprovet kontrollerar att periodkravet visas i API-guiden.
