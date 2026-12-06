import React, { useEffect, useState } from 'react';
import { supabase, displayError } from './client';
import { bounded } from './deadline';
export default function GettingStarted({ orgId, envelopes, templates, personal, open, createDraft }: {
    orgId: string;
    envelopes: number;
    templates: number;
    personal: boolean;
    createDraft: () => void;
    open: (view: string) => void;
}) {
    const [team, setTeam] = useState<number | null>(null), [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        let active = true;
        setTeam(null);
        setError('');
        if (personal) return;
        bounded(supabase.from('al_memberships').select('user_id').eq('organization_id', orgId).eq('active', true).limit(2))
            .then(({ data, error }) => {
                if (error) throw error;
                if (active) setTeam(data?.length ?? 0);
            }).catch(reason => { if (active) setError(displayError(reason)); });
        return () => { active = false; };
    }, [orgId, personal, attempt]);
    const steps = [{ label: 'Första utkastet', done: envelopes > 0, detail: 'Skapa ett utkast och lägg till dokument och mottagare.', view: 'agreements' }, { label: 'En återanvändbar mall', done: templates > 0, detail: 'Spara fält som återkommer i era avtal.', view: 'templates' }, { label: 'Fler kollegor i arbetsytan', done: team !== null && team > 1, detail: error ? 'Medlemskapet kunde inte kontrolleras.' : team === null ? 'Medlemskap kontrolleras…' : 'Bjud in en kollega med rätt behörighet.', view: 'workspace' }].filter(step => !personal || step.view !== 'workspace');
    return <section className="panel getting-started"><div className="panel-header"><div><h2>Kom igång med arbetsytan</h2><p>{steps.filter(s => s.done).length} av {steps.length} förberedelser klara</p></div></div>{error && <><p role="alert">{error}</p><button className="secondary" onClick={() => setAttempt(current => current + 1)}>Kontrollera medlemskap igen</button></>}<ol>{steps.map((s, i) => <li key={s.label}><span aria-label={s.done ? 'Klart' : 'Återstår'}>{s.done ? '✓' : String(i + 1).padStart(2, '0')}</span><div><strong>{s.label}</strong><p>{s.detail}</p></div><button className="secondary" onClick={() => s.view === "agreements" && !s.done ? createDraft() : open(s.view)}>{s.view === "agreements" && !s.done ? "Skapa ditt första utkast" : `Öppna ${s.label.toLocaleLowerCase("sv")}`}</button></li>)}</ol><p className="muted">Checklistan följer företagets faktiska uppgifter och hjälper er att hitta nästa steg.</p></section>;
}
