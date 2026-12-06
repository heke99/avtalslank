import { test } from "node:test";
import assert from "node:assert/strict";
import { syncResendDelivery } from "../apps/worker/resend-status.ts";

test("delivery status binds the authenticated lookup to the expected provider ID and sender", async () => {
  const calls: {method:string;args:any}[] = [];
  const reference = "289f1614-27b0-4444-958d-689af98effad";
  const db = {rpc:async (method:string,args?:any) => {
    calls.push({method,args});
    return {data:method === "al_claim_resend_delivery_lookup" ? {id:"job",lease:"lease",reference} : null,error:null};
  }};
  const from = "Avtalslänk <signering@avtalslank.test>";
  const token = "synthetic-provider-lookup";
  async function check(state:string, sentFrom=from, id=reference) {
    await syncResendDelivery(db as any,token,from,async (input,settings) => {
      assert.equal(String(input),"https://api.resend.com/emails/"+reference);
      assert.equal(new Headers(settings?.headers).get("authorization"),"Bearer "+token);
      assert.equal(settings?.method,"GET");
      return Response.json({id,from:sentFrom,last_event:state,subject:"Do not persist",text:"Do not persist"});
    });
    return calls.at(-1)?.args;
  }
  assert.deepEqual(await check("delivered"),{p_job:"job",p_lease:"lease",p_status:"delivered",p_error:null});
  assert.equal((await check("bounced")).p_status,"bounced");
  assert.equal((await check("delivery_delayed")).p_status,"delayed");
  assert.equal((await check("sent")).p_status,null);
  assert.equal((await check("delivered","other@example.invalid")).p_error,"DELIVERY_STATUS_UNVERIFIED");
  assert.equal((await check("delivered",from,crypto.randomUUID())).p_error,"DELIVERY_STATUS_UNVERIFIED");
  await syncResendDelivery(db as any,token,from,async () => new Response(null,{status:403}));
  assert.equal(calls.at(-1)?.args.p_error,"DELIVERY_STATUS_ACCESS_DENIED");
});
