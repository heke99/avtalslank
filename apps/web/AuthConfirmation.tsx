import React,{useState} from 'react';
import type {EmailOtpType} from '@supabase/supabase-js';
import {supabase,displayError} from './client';
const types=['email','signup','recovery','invite','magiclink','email_change'];
export default function AuthConfirmation(){
 const [link]=useState(()=>{
   const query=new URLSearchParams(location.hash.slice(1)||location.search.slice(1));
   const previous=history.state?.avtalslankConfirmation;
   const token=query.get('token_hash') ?? (query.size===0 ? previous?.token : '') ?? '';
   const type=query.get('type') ?? (query.size===0 ? previous?.type : '') ?? '';
   const valid=/^[a-zA-Z0-9_-]{32,512}$/.test(token) && types.includes(type);
   history.replaceState(valid?{avtalslankConfirmation:{token,type}}:null,'','/auth/confirm');
   return {token,type};
 });
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const valid=link.token.length>=32&&link.token.length<=512&&/^[a-zA-Z0-9_-]+$/.test(link.token)&&types.includes(link.type);
 return <main className="auth-layout"><section className="auth-main"><a href="/" className="public-brand">avtalslänk</a><div className="auth-form"><h1>{link.type==='recovery'?'Återställ ditt lösenord':'Bekräfta din e-postadress'}</h1><p>{valid?'Klicka nedan för att fortsätta. Länken kan användas en gång och fungerar även på en annan enhet.':'Länken saknas eller är ogiltig. Öppna länken från mejlet igen. Om den inte längre fungerar kan du begära ett nytt mejl via inloggningssidan.'}</p>{error&&<p role="alert">{error}</p>}{valid&&<button className="primary full" disabled={busy} onClick={async()=>{setBusy(true);setError('');try{const r=await supabase.auth.verifyOtp({token_hash:link.token,type:link.type as EmailOtpType});if(r.error)throw r.error;let pendingInvitation=false;try{const v=JSON.parse(localStorage.getItem('al.join')??'null');pendingInvitation=!!v && v.until>Date.now() && /^[a-f0-9]{64}$/.test(v.token);}catch{}location.replace(link.type==='recovery'?'/reset-password':pendingInvitation?'/join/':'/');}catch(e){setError(displayError(e)+' Länken kan ha gått ut eller redan använts. Begär i så fall ett nytt mejl.');setBusy(false);}}}>{busy?'Bekräftar…':link.type==='recovery'?'Fortsätt till nytt lösenord':'Bekräfta e-postadress'}</button>}<p><a href="/login">Till inloggningen</a></p></div></section></main>;
}
