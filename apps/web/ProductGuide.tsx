import React, { useEffect, useId, useRef, useState } from 'react';
const steps = [{ name: 'Dokument', title: 'Börja med underlaget.', text: 'Lägg till en PDF och namnge utkastet. Dokumentet måste kontrolleras innan det kan skickas.', detail: 'Kontrollpunkt: rätt dokument, läsbar PDF och färdig dokumentkontroll.' }, { name: 'Mottagare', title: 'Bestäm vem som ska göra vad.', text: 'Ange namn, e-post och önskad metod för varje mottagare. Välj om personerna ska signera i turordning.', detail: 'Kontrollpunkt: rätt person, rätt metod och rätt ordning.' }, { name: 'Granskning', title: 'Granska innan du skickar.', text: 'Kontrollera dokument, fält och mottagare. Du kan spara utkastet och fortsätta senare.', detail: 'Kontrollpunkt: korrekt innehåll, rätt mottagare och en tillgänglig signeringsmetod.' }] as const;
export function ProductGuide() {
    const [step, setStep] = useState(0);
    const [horizontal, setHorizontal] = useState(false);
    const id = useId();
    const tabs = useRef<Array<HTMLButtonElement | null>>([]);
    const tabId = (index: number) => `${id}-tab-${index}`;
    const panelId = (index: number) => `${id}-panel-${index}`;
    useEffect(() => {
        const mobile = window.matchMedia("(max-width: 600px)");
        const updateOrientation = () => setHorizontal(mobile.matches);
        updateOrientation();
        mobile.addEventListener("change", updateOrientation);
        return () => mobile.removeEventListener("change", updateOrientation);
    }, []);

    function selectStep(index: number) {
        setStep(index);
        tabs.current[index]?.focus();
    }

    return <section className="register-guide" aria-labelledby={`${id}-heading`}>
        <div className="register-section-label">
            <span aria-hidden="true">01 / ARBETSGÅNG</span>
            <h2 id={`${id}-heading`}>Gå igenom ett avtal.</h2>
            <p>En genomgång av gränssnittet. Inget skickas eller sparas.</p>
        </div>
        <div className="register-guide-body">
            <div role="tablist" aria-label="Avtalsgenomgång" aria-orientation={horizontal ? "horizontal" : "vertical"}>
                {steps.map((item, index) => <button type="button" key={item.name} role="tab"
                    ref={element => { tabs.current[index] = element; }}
                    id={tabId(index)} aria-selected={step === index} aria-controls={panelId(index)}
                    tabIndex={step === index ? 0 : -1} onClick={() => setStep(index)}
                    onKeyDown={event => {
                        let next: number;
                        switch (event.key) {
                            case "Home": next = 0; break;
                            case "End": next = steps.length - 1; break;
                            case "ArrowDown": if (horizontal) return;
                            case "ArrowRight": next = (index + 1) % steps.length; break;
                            case "ArrowUp": if (horizontal) return;
                            case "ArrowLeft": next = (index + steps.length - 1) % steps.length; break;
                            default: return;
                        }
                        event.preventDefault();
                        selectStep(next);
                    }}>
                    <span aria-hidden="true">{String(index + 1).padStart(2, "0")} </span>{item.name}
                </button>)}
            </div>
            {steps.map((item, index) => <div key={item.name} role="tabpanel" hidden={step !== index}
                id={panelId(index)} aria-labelledby={tabId(index)} tabIndex={0}>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
                <p className="register-guide-check">{item.detail}</p>
                <div>
                    <button type="button" disabled={index === 0} onClick={() => selectStep(index - 1)}>Föregående</button>
                    <button type="button" disabled={index === steps.length - 1} onClick={() => selectStep(index + 1)}>Nästa steg</button>
                </div>
            </div>)}
        </div>
    </section>;
}
export function MethodOverview() { return <section className="register-methods"><div className="register-section-label"><span>02 / SIGNERINGSSÄTT</span><h2 id="method-overview">Metoden väljs per mottagare.</h2><p>Välj metod efter avtalets behov. Tillgängliga alternativ visas i arbetsytan.</p></div><div className="public-table" role="region" aria-labelledby="method-overview" tabIndex={0}><table><thead><tr><th scope="col">Metod</th><th scope="col">Användning</th><th scope="col">Tillgänglighet</th></tr></thead><tbody>{[['BankID', 'Identifiering och signering via en ansluten leverantör.'], ['Freja eID', 'Elektronisk identifiering via en verifierad Freja-anslutning.'], ['E-postgodkännande', 'Ett uttryckligt godkännande knutet till en personlig länk.'], ['Ritad underskrift', 'En ritad namnteckning med ett separat bevisflöde.']].map(([name, text]) => <tr key={name}><th scope="row">{name}</th><td>{text}</td><td>Visas för ert företag i arbetsytan</td></tr>)}</tbody></table></div><a href="/sakerhet">Läs om tillgänglighet och verifiering →</a></section>; }
const samples = { curl: 'curl "$AVTALSLANK_API/v1/envelopes" \\\n  -H "Authorization: Bearer $AVTALSLANK_API_KEY"', javascript: '// Kör på er server. Lägg inte API-nyckeln i webbläsaren.\nconst response = await fetch(\n  `${process.env.AVTALSLANK_API}/v1/envelopes`,\n  { headers: { Authorization: `Bearer ${process.env.AVTALSLANK_API_KEY}` } }\n);\nif (!response.ok) throw new Error(`HTTP ${response.status}`);\nconst result = await response.json();', python: 'import os\nimport urllib.request\n\nrequest = urllib.request.Request(\n    os.environ["AVTALSLANK_API"] + "/v1/envelopes",\n    headers={"Authorization": "Bearer " + os.environ["AVTALSLANK_API_KEY"]},\n)\nwith urllib.request.urlopen(request, timeout=15) as response:\n    print(response.read().decode())' } as const;
export function ApiExamples() {
    const [language, setLanguage] = useState<keyof typeof samples>("curl");
    const [notice, setNotice] = useState("");
    const [copying, setCopying] = useState(false);
    const selection = useRef(0);

    async function copyExample() {
        const version = selection.current;
        setCopying(true);
        setNotice("");
        try {
            await navigator.clipboard.writeText(samples[language]);
            if (version === selection.current) setNotice("Exemplet har kopierats.");
        } catch {
            if (version === selection.current) setNotice("Kopiering är inte tillgänglig. Markera och kopiera texten i exemplet.");
        } finally {
            setCopying(false);
        }
    }

    return <section className="api-examples" id="api-examples" tabIndex={-1} aria-labelledby="api-examples-heading">
        <h2 id="api-examples-heading">Hämta avtal från er server.</h2>
        <label>Språk för API-exempel
            <select value={language} onChange={event => {
                selection.current += 1;
                setLanguage(event.target.value as keyof typeof samples);
                setNotice("");
            }}>
                <option value="curl">cURL</option>
                <option value="javascript">JavaScript</option>
                <option value="python">Python</option>
            </select>
        </label>
        <pre tabIndex={0} aria-labelledby="api-examples-heading"><code>{samples[language]}</code></pre>
        <button type="button" className="secondary" aria-disabled={copying} onClick={() => {
            if (!copying) void copyExample();
        }}>Kopiera API-exempel</button>
        <p role="status" className="api-copy-status">{notice}</p>
        <p>Exemplen körs inte på sidan. Basadress och behörigheter finns i <a href="/openapi.json" download>OpenAPI-specifikationen</a>.</p>
    </section>;
}
