// Optional buyer-side library. No CLI, no private keys, no automatic approval.
// The buyer's trusted controller supplies a qualified official x402 client
// and an atomic, durable, independently authenticated approval consumer.
import { prepare } from "./preview.mjs";

const same = (a,b) => typeof a === "string" && a === b;
const fail = message => { throw new Error(message); };
const decimalAtomic = value => typeof value === "string" && /^[1-9]\d{0,14}$/.test(value);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const base64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
function decode(value, label) {
  if(typeof value !== "string" || value.length > 65536 || !base64.test(value)) fail(label);
  let result;
  try { result=JSON.parse(Buffer.from(value,"base64").toString("utf8")); } catch { fail(label); }
  if(!object(result)) fail(label);
  return result;
}
function approvalCheck(approval,quote,now) {
  if(!object(approval) || approval.approved !== true ||
      typeof approval.approval_id !== "string" || !/^[A-Za-z0-9_-]{16,128}$/.test(approval.approval_id) ||
      !Number.isSafeInteger(approval.expires_at_ms) || approval.expires_at_ms <= now ||
      approval.expires_at_ms > now + 300000 ||
      !decimalAtomic(approval.max_total_atomic) ||
      BigInt(approval.max_total_atomic) < BigInt(quote.amount_atomic))
    fail("Approval missing, expired or over budget");
  for (const field of ["offering_id","resource","network","asset","payee","amount_atomic","request_sha256","challenge_sha256"])
    if(!same(approval[field],quote[field])) fail("Approval does not bind this exact request");
}
function paymentTerms(required) {
  const a=required.accepts[0];
  // AARN currently advertises native USDC exact ERC-3009 authorization.
  // Never silently negotiate a different payment flow or extension.
  if(!object(a.extra) || a.extra.name !== "USD Coin" || a.extra.version !== "2" ||
      Object.keys(a.extra).some(k=>!["name","version"].includes(k)) ||
      !Number.isSafeInteger(a.maxTimeoutSeconds) || a.maxTimeoutSeconds < 1 || a.maxTimeoutSeconds > 900)
    fail("Unsupported exact authorization terms");
  if(required.extensions && (!object(required.extensions) ||
      Object.keys(required.extensions).some(k=>k!=="bazaar"))) fail("Unsupported payment extension");
  return a;
}
function validateSigned(payload, required, quote) {
  const a=payload?.accepted, expected=required.accepts[0];
  if(payload?.x402Version!==2 || payload?.resource?.url!==quote.resource ||
      !object(a) || a.scheme!==expected.scheme || a.network!==expected.network ||
      a.amount!==expected.amount || a.asset?.toLowerCase()!==quote.asset ||
      a.payTo?.toLowerCase()!==quote.payee || a.maxTimeoutSeconds!==expected.maxTimeoutSeconds ||
      a.extra?.name!==expected.extra.name || a.extra?.version!==expected.extra.version ||
      Object.keys(a.extra).some(k=>!["name","version"].includes(k))) fail("Signed terms mismatch");
  const auth=payload.payload?.authorization;
  if(!object(auth) || auth.to?.toLowerCase()!==quote.payee || auth.value!==quote.amount_atomic ||
      !/^0x[0-9a-fA-F]{40}$/.test(auth.from??"") ||
      !/^0x[0-9a-fA-F]{64}$/.test(auth.nonce??"") ||
      !/^\d{1,12}$/.test(auth.validAfter??"") || !/^\d{1,12}$/.test(auth.validBefore??"") ||
      !/^0x[0-9a-fA-F]+$/.test(payload.payload.signature??"")) fail("Unexpected signed authorization");
  const seconds=Math.floor(Date.now()/1000);
  if(Number(auth.validAfter)>seconds || Number(auth.validBefore)<=seconds ||
      Number(auth.validBefore)>seconds+expected.maxTimeoutSeconds+5 ||
      Number(auth.validAfter)>=Number(auth.validBefore)) fail("Unbounded authorization validity");
}
async function limitedJson(response,max=4*1024*1024) {
  if(!response.body) fail("Missing paid response body");
  const reader=response.body.getReader(), chunks=[];
  let size=0;
  try {
    while(true) {
      const {done,value}=await reader.read();
      if(done) break;
      size+=value.byteLength;
      if(size>max) fail("Oversized paid response");
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { await reader.cancel().catch(()=>{}); }
}
/**
 * Trusted buyer-side use ONLY. consumeApproval must verify an independent
 * buyer's authorization and atomically consume approval_id against a durable
 * cumulative spending ledger. Never expose it as an unrestricted agent tool.
 * x402Client is an already configured, reviewed @x402/core/client instance.
 * The application must reconcile any consumed approval, including errors.
 */
export async function executeApproved(id,request,approval,{x402Client,consumeApproval,transport=fetch}={}) {
  if(typeof x402Client?.createPaymentPayload!=="function" || typeof consumeApproval!=="function")
    fail("Buyer-controlled signer and durable approval consumer required");
  // Snapshot caller-owned approval before awaiting any external code.
  const approved=structuredClone(approval);
  const prepared=await prepare(id,request,transport);
  const {quote,body,paymentRequired}=prepared;
  paymentTerms(paymentRequired);
  approvalCheck(approved,quote,Date.now());
  const immutableApproval=Object.freeze(approved);
  const immutableQuote=Object.freeze(quote);
  let consumed;
  try { consumed=await consumeApproval(immutableApproval,immutableQuote); }
  catch { fail("APPROVAL_STATE_UNKNOWN_RECONCILE_BEFORE_ANY_FURTHER_PAYMENT"); }
  if(consumed!==true) fail("Buyer approval rejected or already consumed");
  // From here onward the approval is spent/reserved; never retry automatically.
  try {
    approvalCheck(approved,quote,Date.now());
    const signed=await x402Client.createPaymentPayload(structuredClone(paymentRequired));
    validateSigned(signed,paymentRequired,quote);
    const header=Buffer.from(JSON.stringify(signed)).toString("base64");
    if(header.length>65536) fail("Oversized signature");
    approvalCheck(approved,quote,Date.now());
    const res=await transport(quote.resource,{method:"POST",redirect:"error",credentials:"omit",
      headers:{"content-type":"application/json","PAYMENT-SIGNATURE":header},
      body,signal:AbortSignal.timeout(150000)});
    try {
      if(res.status!==200 || res.redirected) fail("Paid outcome not confirmed");
      const receipt=decode(res.headers.get("PAYMENT-RESPONSE"),"Invalid payment response");
      if(receipt.success!==true || receipt.network!==quote.network ||
          !/^0x[0-9a-fA-F]{64}$/.test(receipt.transaction??"")) fail("Unconfirmed receipt");
      const result=await limitedJson(res);
      if(!object(result) || result.transaction_id!==receipt.transaction ||
          typeof result.job_id!=="string" || !result.job_id ||
          !object(result.output)) fail("Unconfirmed delivery");
      return {mode:"RECEIPT_REPORTED",offering_id:id,approval_id:approved.approval_id,
        receipt,result,independent_settlement_reconciled:false};
    } finally { if(res.body && !res.body.locked) await res.body.cancel().catch(()=>{}); }
  } catch {
    // No raw exception, signed header, payload or upstream body leakage.
    fail("APPROVAL_CONSUMED_RECONCILE_BEFORE_ANY_FURTHER_PAYMENT");
  }
}
