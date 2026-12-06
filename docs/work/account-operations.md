# Account and operations iteration

Engineering Startkit 3.0.0 applies. Scope: team invitations, invitation landing/account continuation, own membership exit, TOTP MFA, nonce-based password change, global signout, reminders, operational readiness, localized activity and agreement status filtering.

Identity: verified Supabase user before service RPC; invitations bind current confirmed email, organization and offered role. No owner invitations. Active invitations expire after 7 days; revoked/used links never grant fresh membership. The last owner cannot leave. Tokens appear only in a fragment link; server stores the hash. Invitation delivery is explicit copy-link, not a claim that email is configured.

Reminders: sender permission, pending recipient, valid unexpired case/link, current sequential turn, prior provider acceptance. Minimum 30 minutes, maximum 3 reminders per recipient. An uncertain provider outcome requires reconciliation. No new token, status or usage charge is fabricated.

MFA and reauthentication use the installed Supabase SDK. MFA enrollment is optional; once enrolled, AAL2 is required by both direct PostgREST/Storage access policies and Edge user routes. Scoped API keys remain machine credentials. No account enumeration or custom password storage.

Verification: actual PostgreSQL app roles/negative cases and hosted rollback smoke for new RPCs; browser tests for invitations, account controls, reminders and filters. Production provider/Auth paths are separately identified; no real mail/payment test.

Status: all ten implementation parts complete; local/CI/hosted verification passed. Production signing and real Auth delivery remain conditional on the prerequisites below.

No new donor code was imported. All ten features extend Avtalslänk's existing UI, actor/organization controls, audit and durable outbox. The original 18 pinned ports remain unchanged.

Auth release prerequisites: /join/ must be included in the project's allowed Auth redirect URLs. The invitation token is retained with bounded expiry in same-origin local storage to survive confirmation in a new tab; removed on acceptance. Enable Supabase Secure password change for server-enforced nonce validation (Supabase may waive reauthentication for recently signed-in sessions). SDK nonce/confirmation UI alone does not prove server enforcement. Real MFA enrollment, confirmation email and nonce delivery remain unverified without a controlled real account and dedicated SMTP. No user account was enrolled or changed during testing.

Local verification: npm run verify passes with 62 code/database tests, including actual PostgreSQL app-role checks and HTTP-adapter-to-database invitation hashing. TypeScript web/worker/Edge and production build pass; all 18 source-port digests pass. Browser checks execute in CI because local Chromium is restricted in this environment.


Hosted evidence 2026-11-16: team_and_operations applied; API v7 ACTIVE. Expanded two-tenant SQL smoke passed and rolled back: wrong email denied, confirmed invite accepted, leave invalidates access, exact accept retry cannot restore membership, last owner denied, readiness projection scoped. Security advisor returned zero findings. Live HTTP: /health 200, unauthenticated /v1/status and /v1/team/invitations both 401. Vercel deployment dpl_B19dnorB44DFdgsWYByDqs3DfbyJ READY at 01d7c337f5abb2e091e386237eec03b355576b92.

CI 43841774864: 62 code/database tests and worker-container checks passed; 13/15 browser cases passed. Two test selectors omitted the visible version in the agreement button's accessible name. Corrected to the explicitly named Open buttons; rerun pending. No production capability was activated.

| Part | Rule owner | Verification |
| --- | --- | --- |
| 1. Team invitation management | al_team_command | PostgreSQL owner/admin, duplicate/revoke/tenant cases; browser form |
| 2. Accept invitation / continue account | al_team_command + JoinInvitation | Confirmed email binding, accept retry cannot rejoin; browser fragment and explicit acceptance |
| 3. Leave organization | al_team_command | Last owner denied, active membership checked after leave; hosted rollback smoke |
| 4. MFA | Supabase Auth + al_can_access + Edge | PostgreSQL AAL1 deny/AAL2 allow; SDK enrollment/challenge/verify transport in browser |
| 5. Password change | Supabase Auth | Browser nonce and confirmation/mismatch; real server Secure password change setting remains required |
| 6. Global signout | Supabase Auth | Browser asserts global logout endpoint and login screen; JWT lifetime explicitly disclosed |
| 7. Reminders | al_remind_signer | PostgreSQL pending/cooldown/max/reconcile/signed/foreign envelope; browser queue/error |
| 8. Operational status | al_operational_status | Tenant denial, own queue projection, authenticated Edge and browser status |
| 9. Swedish activity labels | domain/activity | Browser activity history; raw event kind retained in export |
| 10. Agreement status filter | App | Browser draft/completed/all control with actual rendered rows |

Provider/Auth browser tests use network doubles. PostgreSQL tests run the actual migration and roles; the hosted smoke runs against the real Supabase project and rolls back synthetic data. These are distinct forms of evidence.

CI 43842202287 passed 14/15 browser scenarios; the remaining status filter label included its option text. Added an explicit accessible name to the select and updated that scenario. All existing signing/reminder/MFA/account scenarios pass. Final rerun pending.

## Final release evidence

Verified code commit: 9a7ae8d117307efd83d200755f369ebc7e59c8fa.
[CI run 43842681609](https://github.com/heke99/avtalslank/actions/runs/43842681609): SUCCESS. 62 code/database tests, 15 Chromium scenarios and worker-container job all passed. Web, worker and Edge TypeScript checks, production Vite build and 18 pinned donor provenance checks passed. Two earlier browser-selector failures are resolved; no checks were removed or weakened.

Web deployment dpl_13e4V9yeh8LiYSbrJTqza7hLMFh6 READY at that commit. Stable address: https://avtalslank.vercel.app. API v7 ACTIVE; database migration applied. Post-smoke verification found zero synthetic users/invitations remaining; ordinary authenticated clients have neither team-command execution nor private invitation-table SELECT. Supabase security advisor returned zero findings. Existing avtalslank.se/OPS DNS was not cut over.

Release verdict: this account/operations code is implemented and verified at the levels above. NOT a verified live signing service: Railway worker has no dedicated credentials/deployment, real ClamAV/Resend delivery is unverified, avtalslank.se sender is not configured, and BankID/Freja/drawn signing remain disabled. Email signing also remains disabled live. Real Auth enrollment/email verification/nonce delivery and project redirect/secure-password settings require controlled verification. No real recipient email, charge, provider signature or user-account MFA change was performed.

Next exact work: provision Avtalslänk's own runtime/scanner/shared signing key and verified sender; configure Auth redirects and password protection; run controlled real account and signing flows. Activate each signing capability only after its actual delivery/evidence path passes. Billing remains unconfigured, with no selected subscription/document price or payment provider.

## Inbjudningar, teamlistan och kontosäkerhet

| Fynd | Rättning |
| --- | --- |
| 1. Två samtidiga klick kan starta samma konto- eller teamåtgärd före nästa omritning | Åtgärden låses direkt när den startar. |
| 2. Ett läsfel i teamlistan saknar en egen väg tillbaka | Listan visar laddning, tomt läge och ett separat återförsök. |
| 3. En lyckad inbjudan kan uppfattas som misslyckad när listan inte går att läsa om | Skapad länk och sparbekräftelse visas tillsammans med ett eventuellt listfel. |
| 4. Ett ofullständigt svar kan skapa en oanvändbar inbjudningslänk i vyn | Vyn kontrollerar mottaget ID, token och giltighet före visning. |
| 5. En återkallad länk kan ligga kvar för kopiering om listan inte går att läsa om | Länken tas bort direkt när återkallelsen bekräftas. |
| 6. En öppen teamlista markerar en länk som aktiv efter att giltigheten gått ut | Fristen bevakas och kontrolleras även när fliken blir aktiv igen. |
| 7. Ett ogiltigt giltighetsdatum visas som ett aktivt erbjudande | Raden visar att giltighetstid saknas och erbjuder ingen återkallelse av det oklara tillståndet. |
| 8. Ett länkbyte i samma flik kan lämna tidigare inbjudan aktiv | Inbjudningssidan läser om token när fragmentet ändras. |
| 9. En trasig uttrycklig länk kan ersättas av en äldre sparad inbjudan | Sparad inbjudan används endast när webbadressen saknar fragment. |
| 10. Blockerad webbläsarlagring kan hindra en i övrigt giltig länk | Inbjudan fungerar i aktuell flik även när lagringen inte kan nås. |
| 11. En sparad inbjudan kan ligga kvar som val i en öppen vy efter sin lokala frist | Vyn uppdateras vid fristen och rensar den gamla posten. |
| 12. Ett sent svar från en tidigare inbjudan kan styra om sidan och rensa den senaste länken | Ett svar får bara styra om den fortfarande aktuella inbjudan. |
| 13. En väntande begäran om verifieringskod eller kontoändring kan låsa vyn | Kontovyn har tidsgräns och visar när användaren behöver kontrollera utfallet. |
| 14. Ett verifieringskodfält med enbart blanksteg skickas till Auth | Koden trimmas och tom inmatning förklaras i formuläret. |
| 15. Koden och de nya lösenorden går att ändra medan en verifiering pågår | Inmatningen låses tills begäran har fått ett besked. |

Servern avgör medlemskap, inbjudans giltighet, verifierad e-postadress och lösenordsändring. Webbläsarproven använder syntetiska konton och kontrollerade API-svar.

## Aktivitetslogg och månadsrapport

| Fynd | Rättning |
| --- | --- |
| 1. Inträde på aktivitetsfliken under en annan åtgärd kan lämna loggen oläst. | Loggen läses första gången fliken öppnas med ett eget anropslås. |
| 2. Ett misslyckat första svar visar varken ett lokalt fel eller en tydlig väg tillbaka. | Loggen visar fel och en knapp för att hämta den igen. |
| 3. Ett misslyckat sidbyte kräver omläsning eller manuell omstart från senaste händelser. | Äldre händelser kan hämtas om från samma markör. |
| 4. Överlappande sidor kan ge dubbla rader. | Sidor sammanfogas med händelse-ID som nyckel. |
| 5. En server som återger samma sidmarkör kan lämna loggen i en upprepningsslinga. | En sida som inte flyttar markören avvisas medan redan lästa rader bevaras. |
| 6. Ogiltiga aktivitetsrader kan ritas ut med fel datum eller göra vyn obrukbar. | Läsresultatet kontrolleras innan loggen uppdateras. |
| 7. Ett tomt register går inte att skilja från en pågående laddning. | Vyn visar separat laddningsbesked, bekräftad tom historik och tomt sökresultat. |
| 8. Tidigare rader kan exporteras medan loggen uppdateras eller efter en misslyckad omläsning. | Export väntar på att omläsningen ska lyckas. |
| 9. Sökningen kan missa en avtalstitel som ändå visas på raden. | Sökning och presentation använder samma avtalsnamn. |
| 10. Sökningen har ingen rensningsåtgärd som bevarar tangentbordsfokus. | Rensningsknappen återför fokus till sökfältet. |
| 11. En långsam månadsrapport låser månadsvalet. | Valet går att ändra under läsning och gamla svar tillämpas bara på den begäran de tillhör. |
| 12. Ett tomt eller ogiltigt månadsval kan lämnas till rapportfunktionen. | Månadens format och intervall kontrolleras före anrop. |
| 13. En omläsning av samma månad tar bort redan bekräftade siffror vid fel. | Senast hämtad rapport för månaden visas med hämtningstid och ett uttryckligt läsfel. |
| 14. Ett trasigt räknarsvar kan ge fel siffror eller slå ut rapporten. | Svar med ogiltiga värden eller avvikande period avvisas. |
| 15. Betalstatus kan saknas utan besked eller visa tekniska prismodellskoder. | Status visas separat med svensk prismodell och ett besked när uppgifterna inte går att bekräfta. |

Aktivitet och användning läses via befintliga serverfunktioner. Webbläsarproven använder syntetiska arbetsytor och kontrollerade rapportdata.
