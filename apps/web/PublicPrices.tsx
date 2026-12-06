import { bounded } from './deadline';
import React,{useEffect,useState} from 'react';

export default function PublicPrices(){
 const [prices,setPrices]=useState<any[]>([]),[document,setDocument]=useState<any>(null);
 const [status,setStatus]=useState<'loading'|'ready'|'error'>('loading');
 const [attempt,setAttempt]=useState(0);
 useEffect(()=>{
   let active=true;
   let request: AbortController | undefined;
   const refresh=async()=>{
     if (request) return;
     const controller = new AbortController();
     request = controller;
     try{
       const {supabase}=await import('./client');
       const [d,p]=await bounded(Promise.all([
         supabase.rpc('al_public_document_price').abortSignal(controller.signal),
         supabase.rpc('al_public_prices').abortSignal(controller.signal),
       ]), 'REQUEST_TIMEOUT', 25000);
       if(!active)return;
       if(!d.error)setDocument(d.data);
       if(!p.error&&Array.isArray(p.data))setPrices(p.data);
       setStatus(d.error||p.error?'error':'ready');
     }catch{if(active)setStatus('error');}finally{controller.abort();request=undefined;}
   };
   void refresh();
   const timer=setInterval(refresh,15000);
   window.addEventListener('focus',refresh);
   return()=>{active=false;request?.abort();clearInterval(timer);window.removeEventListener('focus',refresh);};
 },[attempt]);
 const money=(n:number)=>new Intl.NumberFormat('sv-SE',{style:'currency',currency:'SEK'}).format(n/100);
 return <section className="public-section"><h2>Priser</h2>
   {status==='loading'&&<p role="status">Hämtar aktuella priser…</p>}
   {status==='error'&&<><p role="status">Alla priser kunde inte hämtas just nu.</p><button className="secondary" onClick={()=>{setStatus('loading');setAttempt(n=>n+1);}}>Hämta priser igen</button></>}
   {status==='ready'&&!document&&!prices.length&&<p>Kontakta oss för en offert.</p>}
   {document&&<article><h3>Per signerat dokument</h3><p><strong>{money(document.documentOre)}</strong> per PDF med {document.includedSigners} signerare inkluderade. Därefter {money(document.extraSignerOre)} per extra signerare.</p><p>Kostnaden registreras när alla har signerat och dokumentet är färdigställt.</p></article>}
   {(document||prices.length>0)&&<p>Priser i SEK exklusive moms. Beställning och betalning sker separat från kontoregistreringen.</p>}
   {prices.length>0&&<div className="public-table"><table><thead><tr><th>Paket</th><th>Fast pris</th><th>Dokumentpris</th><th>Villkor</th></tr></thead><tbody>{prices.map(p=><tr key={p.code}><th>{p.terms.name}<small style={{display:'block'}}>{p.terms.description}</small></th><td>{money(p.terms.baseOre)} / {p.terms.interval==='year'?'år':'månad'}</td><td>{money(p.terms.documentOre)} / dokument · {p.terms.includedSigners??1} signerare ingår · {money(p.terms.extraSignerOre??0)} / extra signerare</td><td>{p.terms.includedDocuments} inkluderade dokument · bindning {p.terms.bindingMonths} mån · uppsägning {p.terms.noticeMonths} mån</td></tr>)}</tbody></table></div>}
 </section>;
}
