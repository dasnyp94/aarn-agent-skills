import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
const origin = "https://api.aarn.space";
const asset = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const routes = Object.freeze({"web_read:v1":"/v1/web/read","web_content_extraction:v1":"/v1/web-content/extract","web_search:v1":"/v1/web/search","web_extract_json:v1":"/v1/web/extract-json","web_research:v1":"/v1/web/research"});
const fail = message => { throw new Error(message); };
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
function atomic(value) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,6})?$/.test(value)) fail("Invalid USDC decimal");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, "0"));
}
export function selectOffering(guide, id) {
  if (!Object.hasOwn(routes, id) || guide?.schema !== "aarn-buyer-integration/v1" ||
      guide?.protocol?.network !== "eip155:8453" || guide?.protocol?.version !== 2 ||
      guide?.buyer_funded_only !== true || !Array.isArray(guide.offerings)) fail("Invalid guide or offering");
  const matches = guide.offerings.filter(row => row?.offering_id === id);
  const row = matches[0];
  if (matches.length !== 1 || row.url !== origin + routes[id] || row.method !== "POST" ||
      row.availability !== "LIVE") fail("Unavailable or noncanonical offering");
  if (atomic(row.indicative_price_usdc) <= 0n) fail("Invalid guide price");
  return row;
}
export function inspectChallenge(encoded, row) {
  if (typeof encoded !== "string" || encoded.length > 65536 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded))
    fail("Invalid PAYMENT-REQUIRED");
  let c;
  try { c = JSON.parse(Buffer.from(encoded, "base64").toString("utf8")); }
  catch { fail("Malformed challenge"); }
  if (c?.x402Version !== 2 || c?.resource?.url !== row.url ||
      !Array.isArray(c.accepts) || c.accepts.length !== 1) fail("Unexpected challenge");
  const a = c.accepts[0];
  if (!object(a) || a.scheme !== "exact" || a.network !== "eip155:8453" ||
      typeof a.asset !== "string" || a.asset.toLowerCase() !== asset ||
      typeof a.amount !== "string" || !/^[1-9]\d{0,14}$/.test(a.amount) ||
      BigInt(a.amount) > atomic(row.indicative_price_usdc) ||
      typeof a.payTo !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(a.payTo) ||
      /^0x0{40}$/i.test(a.payTo)) fail("Unsafe or changed payment terms");
  return {mode:"PREVIEW_UNPAID", offering_id:row.offering_id, resource:row.url,
    network:a.network, asset, amount_atomic:a.amount, payee:a.payTo.toLowerCase(),
    delivery:false, settlement:false};
}
async function boundedJson(response, max = 262144) {
  if (!response.body) fail("Missing guide body");
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) fail("Guide too large");
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } finally { await reader.cancel().catch(() => {}); }
}
export async function prepare(id, request, transport = fetch) {
  if (!Object.hasOwn(routes, id) || !object(request)) fail("Unknown offering or invalid request object");
  const body = JSON.stringify(request);
  if (Buffer.byteLength(body) > 32768) fail("Request exceeds preview limit");
  const opts = () => ({redirect:"error", signal:AbortSignal.timeout(20000), credentials:"omit"});
  const guide = await transport(origin + "/.well-known/aarn-buyer.json", opts());
  if (guide.status !== 200 || guide.redirected) fail("Guide unavailable");
  const row = selectOffering(await boundedJson(guide), id);
  const res = await transport(row.url, {...opts(), method:"POST",
    headers:{"content-type":"application/json"}, body});
  try {
    if (res.status !== 402 || res.redirected) fail("Expected unsigned 402; stop");
    const encoded = res.headers.get("PAYMENT-REQUIRED");
    const quote = inspectChallenge(encoded, row);
    const digest = value => createHash("sha256").update(value).digest("hex");
    return {quote:{...quote, request_sha256:digest(body), challenge_sha256:digest(encoded)}, body,
      paymentRequired:JSON.parse(Buffer.from(encoded,"base64").toString("utf8"))};
  } finally { await res.body?.cancel().catch(() => {}); }
}
export async function preview(id, request, transport = fetch) {
  return (await prepare(id, request, transport)).quote;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) fail("Usage: node preview.mjs OFFERING_ID < request.json");
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 32768) fail("Request exceeds preview limit");
      chunks.push(chunk);
    }
    console.log(JSON.stringify(await preview(process.argv[2], JSON.parse(Buffer.concat(chunks))),null,2));
  } catch {
    console.error("HOLD: preview failed; no payment initiated.");
    process.exitCode = 1;
  }
}
