import type { SupabaseClient } from "@supabase/supabase-js";

const emailId = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const providerStates = new Map([
  ["delivered", "delivered"], ["opened", "delivered"], ["clicked", "delivered"], ["complained", "delivered"],
  ["bounced", "bounced"], ["delivery_delayed", "delayed"], ["failed", "failed"], ["suppressed", "failed"],
]);
const senderAddress = (from: string) => (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();

export async function syncResendDelivery(db: SupabaseClient, token: string, from: string,
  transport: typeof fetch = globalThis.fetch) {
  if (!token || !from) return;
  const { data: job, error } = await db.rpc("al_claim_resend_delivery_lookup");
  if (error) throw Error("DELIVERY_STATUS_CLAIM_FAILED");
  if (!job) return;
  if (!emailId.test(job.reference)) throw Error("DELIVERY_STATUS_INVALID_REFERENCE");
  let status: string | null = null;
  let errorCode: string | null = null;
  try {
    const response = await transport("https://api.resend.com/emails/" + job.reference, {
      method: "GET", headers: { authorization: `Bearer ${token}` },
      redirect: "error", signal: AbortSignal.timeout(6000),
    });
    if (response.ok) {
      const result = await response.json() as {id?: string; from?: string; last_event?: string};
      if (result.id?.toLowerCase() !== job.reference.toLowerCase() || typeof result.from !== "string"
        || senderAddress(result.from) !== senderAddress(from)) errorCode = "DELIVERY_STATUS_UNVERIFIED";
      else status = providerStates.get(result.last_event ?? "") ?? null;
    } else {
      await response.body?.cancel();
      errorCode = response.status === 401 || response.status === 403 ? "DELIVERY_STATUS_ACCESS_DENIED"
        : response.status === 429 ? "DELIVERY_STATUS_RATE_LIMITED" : "DELIVERY_STATUS_UNAVAILABLE";
    }
  } catch {
    errorCode = "DELIVERY_STATUS_UNAVAILABLE";
  }
  const finish = await db.rpc("al_finish_resend_delivery_lookup", {
    p_job:job.id, p_lease:job.lease, p_status:status, p_error:errorCode,
  });
  if (finish.error) throw Error("DELIVERY_STATUS_FINISH_FAILED");
}
