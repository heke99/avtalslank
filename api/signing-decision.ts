import { isIP } from 'node:net'
import { maxSignerDecisionRequestBytes } from '../packages/signing/src/decision.ts'
import { makeNetworkReceipt, networkHeader, validNetworkSecret } from '../packages/signing/src/network-receipt.ts'

const headers = {'Cache-Control':'no-store','Content-Type':'application/json','Referrer-Policy':'no-referrer'}
const failure=(code:string,status:number)=>Response.json({error:{code}},{status,headers})

export function signingDecisionRelay(
  config:{origin:string;edgeBase:string;secret:string;vercel:boolean},
  send:typeof fetch=fetch,
) {
  return async (request:Request) => {
    if(request.method!=='POST') return failure('METHOD_NOT_ALLOWED',405)
    let target:URL
    try {
      const expected=new URL(config.origin)
      const endpoint=new URL(config.edgeBase)
      if(!config.vercel || !validNetworkSecret(config.secret) || !/^https:\/\/[a-z0-9.-]+$/.test(config.origin)
        || expected.origin!==config.origin || endpoint.protocol!=='https:' || endpoint.username || endpoint.password
        || endpoint.search || endpoint.hash || !endpoint.pathname.endsWith('/functions/v1/avtalslank-api')) throw Error()
      target=new URL(endpoint.href+'/v1/signer/decide')
      if(new URL(request.url).origin!==expected.origin || request.headers.get('origin')!==expected.origin) return failure('ACCESS_DENIED',403)
    } catch { return failure('SIGNING_NETWORK_UNAVAILABLE',503) }
    const ip=request.headers.get('x-vercel-forwarded-for')?.trim()??''
    if(!isIP(ip)) return failure('SIGNING_NETWORK_UNAVAILABLE',503)
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json' || !request.body)
      return failure('INVALID_BODY',400)
    const length=request.headers.get('content-length')
    if(length!==null && (!/^\d+$/.test(length)||Number(length)>maxSignerDecisionRequestBytes))
      return failure('BODY_TOO_LARGE',413)
    const reader=request.body.getReader()
    const chunks:Buffer[]=[]
    let count=0
    try {
      for(;;){
        const part=await reader.read()
        if(part.done)break
        count+=part.value.byteLength
        if(count>maxSignerDecisionRequestBytes){await reader.cancel();return failure('BODY_TOO_LARGE',413)}
        chunks.push(Buffer.from(part.value))
      }
      const bytes=Buffer.concat(chunks,count)
      const proof=await makeNetworkReceipt(config.secret,ip,bytes)
      const response=await send(target,{method:'POST',body:new Uint8Array(bytes),redirect:'error',cache:'no-store',
        headers:{'Content-Type':'application/json',[networkHeader]:proof},signal:AbortSignal.timeout(18000)})
      return new Response(response.body,{status:response.status,headers})
    } catch { return failure('SIGNING_NETWORK_UNAVAILABLE',503) }
    finally {reader.releaseLock()}
  }
}

export default { fetch(request:Request) { return signingDecisionRelay({
  origin:process.env.EXTERNAL_SIGNING_ORIGIN??'',
  edgeBase:process.env.SIGNING_NETWORK_EDGE_BASE??'',
  secret:process.env.SIGNING_NETWORK_SECRET??'',
  vercel:process.env.VERCEL==='1',
})(request) } }
