import { hmacSha256Hex, verifyHmacSha256Hex } from '../../crypto/src/hmac.ts'
import { sha256Hex } from '../../crypto/src/hash.ts'

export const networkHeader = 'x-avtalslank-network-receipt'
const version = 'al-network-v1'
export const validNetworkSecret = (secret: string) => /^[0-9a-f]{64}$/.test(secret)
const ipLiteral = (ip: string) => /^[0-9a-f:.]{2,45}$/i.test(ip)
const clockWindowSeconds = 90

const signingInput = async (when: string, ip: string, bytes: Uint8Array) =>
  [version, 'POST', '/v1/signer/decide', when, ip, await sha256Hex(bytes)].join('\n')

export async function makeNetworkReceipt(secret: string, ip: string, bytes: Uint8Array, now = Date.now()) {
  if (!validNetworkSecret(secret) || !ipLiteral(ip)) throw Error('SIGNING_NETWORK_UNAVAILABLE')
  const when=String(Math.floor(now / 1000))
  const mac=await hmacSha256Hex(secret, await signingInput(when,ip,bytes))
  return [version,when,ip,mac].join(';')
}

export async function readNetworkReceipt(secret: string, value: string | null, bytes: Uint8Array, now = Date.now()) {
  if (!validNetworkSecret(secret) || !value || value.length>150) return null
  const parts=value.split(';')
  const [v,when='',ip='',mac='']=parts
  if (parts.length!==4 || v!==version || !/^\d{10}$/.test(when) || !ipLiteral(ip)
    || Math.abs(Math.floor(now/1000)-Number(when))>clockWindowSeconds || !/^[a-f0-9]{64}$/.test(mac)) return null
  if (!await verifyHmacSha256Hex(secret,await signingInput(when,ip,bytes),mac)) return null
  return {ip,source:'trusted_edge',observedAt:new Date(Number(when)*1000).toISOString()} as const
}
