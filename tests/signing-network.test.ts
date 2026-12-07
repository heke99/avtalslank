import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeNetworkReceipt,readNetworkReceipt} from '../packages/signing/src/network-receipt.ts'
import {signingDecisionRelay} from '../api/signing-decision.ts'

import {requiresSigningNetworkRelay} from '../packages/signing/src/decision.ts'

test('only an external approval depends on the network relay',()=>{
 assert.equal(requiresSigningNetworkRelay(true,{intent:'approve'}),true)
 assert.equal(requiresSigningNetworkRelay(true,{intent:'decline'}),false)
 assert.equal(requiresSigningNetworkRelay(undefined,{intent:'approve'}),false)
 assert.equal(requiresSigningNetworkRelay(true,null),false)
})

const key='1'.repeat(64)
const bytes=new TextEncoder().encode('{"token":"synthetic"}')
test('proof binds exact request bytes, key and bounded time',async()=>{
 const now=Date.parse('2026-12-07T08:00:00Z')
 const proof=await makeNetworkReceipt(key,'203.0.113.10',bytes,now)
 assert.equal((await readNetworkReceipt(key,proof,bytes,now))?.source,'trusted_edge')
 assert.equal(await readNetworkReceipt(key,proof.replace('203.0.113.10','203.0.113.11'),bytes,now),null)
 assert.equal(await readNetworkReceipt(key,proof,bytes.slice(0,-1),now),null)
 assert.equal(await readNetworkReceipt('2'.repeat(64),proof,bytes,now),null)
 assert.equal(await readNetworkReceipt(key,proof,bytes,now+91000),null)
})
test('relay requires the configured origin and Vercel platform IP, with no forwarded-header fallback',async()=>{
 const relay=signingDecisionRelay({origin:'https://sign.example.invalid',vercel:true,secret:key,
   edgeBase:'https://edge.example.invalid/functions/v1/avtalslank-api'},async()=>{throw Error('must not fetch')})
 const make=(origin:string)=>new Request('https://sign.example.invalid/api/signing-decision',{method:'POST',
   body:'{}',headers:{origin,'Content-Type':'application/json','x-forwarded-for':'203.0.113.5'}})
 assert.equal((await relay(make('https://other.example.invalid'))).status,403)
 assert.equal((await relay(make('https://sign.example.invalid'))).status,503)
})
