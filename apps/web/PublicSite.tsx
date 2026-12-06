import PublicPrices from "./PublicPrices";
import {ProductGuide,MethodOverview,ApiExamples} from "./ProductGuide";
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, ArrowUpRight, Menu, X } from 'lucide-react';
import { plans, legalVersion, pageTitles } from '../../packages/public-site/src/index';
import { LegalContent } from './LegalContent';
export function PublicFooter({ onCookies }: {
    onCookies?: () => void;
}) { return <footer className="public-footer"><div><a className="public-brand" href="/">avtalslänk</a><p>En tjänst från Trafexa Nordic AB<br />556855-4884 · <a href="mailto:info@trafexa.com">info@trafexa.com</a></p></div><nav aria-label="Sidfot"><a href="/abonnemang">Priser</a><a href="/api">API</a><a href="/hjalp">Hjälp och kontakt</a><a href="/sakerhet">Säkerhet</a><a href="/integritet">Integritet</a><a href="/villkor">Allmänna villkor</a><a href="/dataskydd">Dataskydd för företag</a><a href="/cookies">Cookiepolicy</a>{onCookies ? <button onClick={onCookies}>Cookieinställningar</button> : <a href="/cookies">Cookieinställningar</a>}</nav><small>© {new Date().getFullYear()} Trafexa Nordic AB</small></footer>; }
function CookieDetails({ close }: { close: () => void }) {
    const ref = useRef<HTMLDialogElement>(null);
    const closeButton = useRef<HTMLButtonElement>(null);
    const backdropPress = useRef(false);
    useEffect(() => {
        const dialog = ref.current;
        const opener = document.activeElement;
        dialog?.showModal();
        closeButton.current?.focus();
        return () => {
            dialog?.close();
            if (opener instanceof HTMLElement) opener.focus();
        };
    }, []);
    return <dialog className="public-cookie" ref={ref} aria-labelledby="cookie-heading"
        aria-describedby="cookie-description"
        onCancel={event => { event.preventDefault(); close(); }}
        onPointerDown={event => { backdropPress.current = event.target === event.currentTarget; }}
        onClick={event => {
            if (backdropPress.current && event.target === event.currentTarget) close();
            backdropPress.current = false;
        }}>
        <div className="public-cookie-content">
            <h2 id="cookie-heading">Cookieinställningar</h2>
            <p id="cookie-description">Endast nödvändig lagring används för konto och inbjudningar. Ingen analys- eller annonsspårning är aktiverad i webbappen.</p>
            <dl><dt>Nödvändiga funktioner</dt><dd>Aktiva när du använder konto eller inbjudningar.</dd>
                <dt>Analys och marknadsföring</dt><dd>Inte i bruk. Inga val att godkänna.</dd></dl>
            <a href="/cookies">Läs cookiepolicyn</a>
            <button type="button" className="public-button" ref={closeButton} onClick={close}>Stäng inställningar</button>
        </div>
    </dialog>;
}

const publicLinks = [
    { href: "/produkt", label: "Produkten" },
    { href: "/abonnemang", label: "Priser" },
    { href: "/api", label: "För utvecklare" },
    { href: "/hjalp", label: "Kontakt" },
    { href: "/login", label: "Logga in" },
];

function PublicHeader({ path, menu, setMenu }: {
    path: string;
    menu: boolean;
    setMenu: (open: boolean) => void;
}) {
    const [mobile, setMobile] = useState<boolean>();
    const toggle = useRef<HTMLButtonElement>(null);
    const nav = useRef<HTMLElement>(null);

    useEffect(() => {
        const layout = window.matchMedia("(max-width: 760px)");
        const onLayoutChange = (event: MediaQueryListEvent) => {
            if (event.matches && nav.current?.contains(document.activeElement)) toggle.current?.focus();
            setMobile(event.matches);
            setMenu(false);
        };
        setMobile(layout.matches);
        layout.addEventListener("change", onLayoutChange);
        return () => layout.removeEventListener("change", onLayoutChange);
    }, [setMenu]);

    return <header className="public-header" data-enhanced={mobile !== undefined || undefined}
        data-mobile={mobile || undefined}
        onBlur={event => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false);
        }}
        onKeyDown={event => {
            if (event.key !== "Escape" || !menu) return;
            event.preventDefault();
            toggle.current?.focus();
            setMenu(false);
        }}>
        <a className="public-brand" href="/" aria-label="Avtalslänk startsida" aria-current={path === "/" ? "page" : undefined}>avtalslänk</a>
        <button type="button" className="public-menu-toggle" ref={toggle}
            aria-label={menu ? "Stäng meny" : "Öppna meny"}
            aria-expanded={menu} aria-controls="public-nav" onClick={() => setMenu(!menu)}>
            {menu ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        </button>
        <nav id="public-nav" ref={nav} className={menu ? "is-open" : ""} aria-label="Huvudmeny">
            {publicLinks.map(({href, label}) =>
                <a key={href} href={href} aria-current={path === href ? "page" : undefined}>{label}</a>)}
            <a href="/signup" className="public-button">Skapa konto <ArrowUpRight size={16} aria-hidden="true" /></a>
        </nav>
    </header>;
}

export function PublicSite({ path, requestedVersion }: {
    path: string;
    requestedVersion?: string | null;
}) {
    const [menu, setMenu] = useState(false), [cookies, setCookies] = useState(false);
    const main = useRef<HTMLElement>(null);
    useEffect(() => { document.title = (path === '/' ? 'Avtalslänk – avtal för företag' : pageTitles[path] + ' | Avtalslänk'); }, [path]);
    return <div className="public-site">
        <a href="#public-main" className="public-skip" onClick={() => {
            setMenu(false);
            main.current?.focus({ preventScroll: true });
        }}>Hoppa till innehållet</a>
        <PublicHeader path={path} menu={menu} setMenu={setMenu}/>
        <main id="public-main" tabIndex={-1} ref={main}>
 {path === '/' ? <>
 <section className="register-hero"><div className="register-folio"><span>AVTALSLÄNK / AVTALSTJÄNST</span><a href="/api">WEBBAPP + API ↗</a></div><h1>Avtal, dokument<br/>och mottagare.</h1><div className="register-intro"><p>Förbered dina eller företagets avtal på ett ställe. Välj dokument, ange mottagare och håll ordning på nästa steg.</p><div><a className="register-create" href="/signup">Skapa konto <ArrowUpRight size={19}/></a><a href="/login">Jag har redan ett konto →</a><small>Inget kort behövs. Registrering startar inget betalt abonnemang.</small></div></div><dl className="register-facts"><div><dt>Tjänst</dt><dd>Avtalslänk</dd></div><div><dt>Arbetssätt</dt><dd>Webbapp eller API</dd></div><div><dt>Leverantör</dt><dd>Trafexa Nordic AB</dd></div><div><dt>Tillgängligt nu</dt><dd>Konton och utkast</dd></div></dl></section>
 <div className="register-availability"><strong>En tjänst från Trafexa Nordic AB.</strong><p>Avtal via webbapp och API.</p><a href="/hjalp">Kontakta oss →</a></div>
 <ProductGuide/><MethodOverview/><PlanSection/>
 <section className="register-api-link"><span>FÖR UTVECKLARE</span><h2>Avtalen kan börja i ert eget system.</h2><p>Egna API-nycklar och avgränsade behörigheter. Samma fristående tjänst som i webbappen.</p><a href="/api">Se API-guide och kodexempel →</a></section></>
            : path === '/abonnemang' ? <><PageIntro path={path} text="Se aktuella dokumentpriser och jämför upplägg. Kontakta oss för övriga avtalsvillkor."/><PlanSection standalone/><PublicPrices/><section className="public-section"><h2 id="compare-plans">Jämför arbetssätt</h2><div className="public-table" role="region" aria-labelledby="compare-plans" tabIndex={0}><table><thead><tr><th scope="col">Behov</th>{plans.map(p => <th scope="col" key={p.id}>{p.name}</th>)}</tr></thead><tbody><tr><th scope="row">Passar för</th><td>Enstaka avtal</td><td>Flera kollegor</td><td>Eget system</td></tr><tr><th scope="row">Kontakter och mallar</th><td>Webbapp</td><td>Gemensam arbetsyta</td><td>Webbapp och integration</td></tr><tr><th scope="row">Pris och inkluderad volym</th><td colSpan={3}>Pris och omfattning enligt separat offert.</td></tr><tr><th scope="row">Signeringsmetoder</th><td colSpan={3}>Väljs per mottagare. Tillgängliga metoder visas för ditt företag i arbetsytan.</td></tr></tbody></table></div><p>Välj det upplägg som passar er. Pris och omfattning godkänns separat; registrering startar ingen betalning.</p></section><Faq /></>
                : path === '/produkt' ? <><PageIntro path={path} text="Förbered avtalet, välj mottagare och följ arbetet från en gemensam arbetsyta."/><ProductGuide/><MethodOverview/><section className="public-section public-split"><div><h2>Rätt person. Rätt åtkomst.</h2><p>Bjud in kollegor med roller för ägare, administratörer, avsändare och läsare. Håll företagets material samlat och skilj företagets arbetsytor åt.</p><a href="/signup" className="public-button">Skapa konto <ArrowRight size={16}/></a></div><div><h2>Välj signeringssätt före utskick.</h2><p>Välj signeringsmetod för varje mottagare. Arbetsytan visar vilka metoder som är tillgängliga för ert företag.</p><a href="/sakerhet">Läs om säkerhet</a></div></section><Faq /></>
                    : path === '/api' ? <><PageIntro path={path} text="Avtalslänk är en fristående tjänst. Anslut ert system med egna, avgränsade API-nycklar."/><section className="public-section public-split"><div><h2>Samma avtal, två arbetssätt.</h2><p>Skapa utkast, hantera mottagare och följ avtal via API. API-åtkomst kräver en aktiv betald abonnemangsperiod. Om företaget har ett tilldelat paket måste API ingå i paketet. Företagets behörigheter och dokumentstatus styr vilka operationer som får genomföras.</p><ol><li>Skapa företag och ange behörigheter.</li><li>Skapa en API-nyckel i ”API & integration”.</li><li>Skapa ert första utkast med dokument och mottagare.</li><li>Följ dokumentstatus och verifiera mottagna webhook-händelser.</li></ol><a href="/openapi.json" className="public-button" download>Ladda ned OpenAPI-specifikation <ArrowUpRight size={16}/></a></div><div className="public-api-preview"><h2>Anslut till API:et</h2><p>Basadress:</p><code>https://ykddnagtuacflilbchwx.supabase.co/functions/v1/avtalslank-api</code><small>Förvara API-nyckeln på er server.</small><a href="#api-examples">Gå till kodexemplen</a></div></section><section className="public-section"><ApiExamples/><h2>Förutsägbara integrationer</h2><p>Behörighetsomfattning, versionskontroller och idempotens beskrivs i API-specifikationen. En accepterad köoperation innebär inte att ett mejl har levererats eller att ett avtal är signerat. Använd dokumenterad status och leveranshistorik.</p><p>API-åtkomst startar ingen betalning. <a href="/abonnemang">Se API-upplägget</a>.</p></section></>
                        : path === '/sakerhet' ? <><PageIntro path={path} text="Så hanteras åtkomst, dokument och säkerhetsfrågor."/><section className="public-section public-reading"><h2>Företagets arbetsyta</h2><p>Hantera avtal, dokument, kontakter och team i företagets egen arbetsyta. Funktioner och signeringsmetoder visas utifrån företagets aktuella behörigheter och anslutningar.</p><h2>Åtkomst och dokument</h2><p>Aktivt medlemskap och roll styr företagsåtkomsten. Dokument lagras privat. API-nycklar har avgränsade behörigheter och kan återkallas. Autentiseringsapp kan aktiveras för kontot; när den är verifierad krävs höjd säkerhetsnivå för åtkomst till företagets uppgifter.</p><h2>Dokument och underskrifter</h2><p>Dokument kontrolleras före utskick. En underskrift får sin status från signeringsflödet; ett sparat utkast är inte en underskrift. Typen av underskrift och tillgängligheten avgörs av vald metod och företagets anslutning.</p><h2>Rapportera en säkerhetsfråga</h2><p>Kontakta <a href="mailto:info@trafexa.com?subject=Avtalsl%C3%A4nk%20%E2%80%93%20s%C3%A4kerhet">info@trafexa.com</a> med ämnet ”Avtalslänk – säkerhet”. Beskriv problemet utan att bifoga lösenord, API-nycklar, kundavtal eller andra hemligheter. Vi återkommer med lämplig väg för mer information.</p><a href="/dataskydd">Dataskydd och personuppgiftsbiträde →</a></section></>
                            : path === '/hjalp' ? <><PageIntro path={path} text="Frågor om konto, avtal eller ett framtida upplägg? Kontakta oss."/><section className="public-section public-contact"><div><h2>Prata med Avtalslänk.</h2><p>Trafexa Nordic AB<br />Organisationsnummer 556855-4884</p><a className="public-contact-link" href="mailto:info@trafexa.com?subject=Avtalsl%C3%A4nk">info@trafexa.com <ArrowUpRight size={21}/></a><p>Beskriv vad du vill göra och vilket företag frågan gäller. Skicka inte personnummer, kundavtal, lösenord eller API-nycklar i ett första mejl.</p><p>För integritetsfrågor, använd ämnet ”Avtalslänk – integritet”. För säkerhetsfrågor, använd ”Avtalslänk – säkerhet”.</p></div><div><h2>Redan ett konto?</h2><a className="public-button" href="/login">Logga in <ArrowRight size={16}/></a><p>Glömt lösenordet? Du kan begära en återställningslänk på inloggningssidan.</p><a href="/integritet">Information om personuppgifter</a></div></section><Faq /></>
                                : <><PageIntro path={path}/><article className="public-section public-reading"><p className="public-version">Version {legalVersion} · Trafexa Nordic AB · <a href={"/legal/2026-11-16.2/"+path.slice(1)+".html"}>Tidigare version</a></p>{requestedVersion && requestedVersion !== legalVersion ? <p role="alert">Den begärda dokumentversionen finns inte här. <a href={path}>Öppna aktuell version</a> eller kontakta oss för en äldre version.</p> : <LegalContent path={path}/>}<div className="public-legal-actions"><button className="public-text-link" onClick={() => window.print()}>Skriv ut eller spara som PDF</button><a href="/hjalp">Kontakta oss om innehållet</a></div></article></>}
 </main><PublicFooter onCookies={() => setCookies(true)}/>{cookies && <CookieDetails close={() => setCookies(false)}/>}</div>;
}
function PageIntro({ path, text }: {
    path: string;
    text?: string;
}) { return <section className="public-page-intro"><p className="public-kicker">AVTALSLÄNK</p><h1>{pageTitles[path]}</h1>{text && <p className="public-lead">{text}</p>}</section>; }
function PlanSection({standalone=false}:{standalone?:boolean}){
 return <section className="register-plans">{!standalone&&<div className="register-section-label"><span>03 / UPPLÄGG</span><h2>Utgå från hur ni arbetar.</h2><a href="/abonnemang">Jämför abonnemangen →</a></div>}<p className="register-plan-note">Upplägg för företagets arbetssätt. Pris och omfattning enligt separat offert.</p><ol>{plans.map((p,i)=><li key={p.id}><span className="register-plan-number">0{i+1}</span><div><h3>{p.name}</h3><p>{p.audience}</p></div><div><p>{p.description}</p><ul>{p.features.map(f=><li key={f}>{f}</li>)}</ul></div><div className="register-plan-action"><strong>Begär pris</strong><a aria-label={'Välj '+p.name} href={'/signup?plan='+p.id}>Välj {p.name} <span aria-hidden="true">↗</span></a><small>Önskat upplägg, inget köp.</small></div></li>)}</ol><p className="register-plan-note">Pris, omfattning och avtalsperiod godkänns separat. Ingen debitering startar vid registrering.</p></section>;
}
function Faq() {
    return <section className="public-section public-faq"><div><p className="public-kicker">VANLIGA FRÅGOR</p><h2>Innan du börjar.</h2><a href="/hjalp">Fråga oss →</a></div><div>{[
            ['Kostar det att skapa konto?', 'Registrering startar inget betalt abonnemang. Priser, inkluderade volymer och avtalsperioder visas och godkänns separat innan betalning öppnas.'],
            ['Hur väljer vi signeringsmetod?', 'Välj metod när du lägger till mottagare. Arbetsytan visar vad som är tillgängligt för ert företag. Kontakta oss om ni behöver en annan anslutning.'],
            ['Kan flera företag använda tjänsten?', 'Ja. Varje företag har sin egen arbetsyta och sina egna medlemskap. Du kan bjudas in till flera företag utan att deras dokument blandas.'],
            ['Kan vi ansluta vårt eget system?', 'API-nycklar och integrationsinställningar finns i arbetsytan. Följ API-specifikationen för dokument, mottagare, status och händelser.'],
            ['Hur avslutar jag mitt konto?', 'Kontakta info@trafexa.com för kontoavslut och frågor om radering. Att logga ut eller lämna ett företag raderar inte företagets uppgifter.'],
        ].map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></section>;
}
