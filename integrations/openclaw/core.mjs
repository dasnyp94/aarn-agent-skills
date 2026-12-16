// Canonical route validation and local broker transport. No signer or wallet access.
import http from "node:http";
import { isAbsolute } from "node:path";
import { routes, preview } from "./preview.mjs";
const fail = message => { throw Error(message); };
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const bounded = (s,min,max) => typeof s === "string" && s.trim().length >= min && s.length <= max;
const integer = (n,min,max) => Number.isInteger(n) && n >= min && n <= max;
function url(value) {
  if (!bounded(value,8,2048)) return false;
  try { const u=new URL(value); return ["https:","http:"].includes(u.protocol) && !u.username && !u.password; }
  catch { return false; }
}
const allowed = {
  "web_read:v1":["url","output_format","include_metadata","include_links"],
  "web_content_extraction:v1":["urls","output_format","include_metadata","include_links"],
  "web_search:v1":["query","max_results","language","time_range"],
  "web_extract_json:v1":["url","schema"],
  "web_research:v1":["query","instructions","max_sources"],
};
export function validateRequest(raw) {
  if (!object(raw) || Object.keys(raw).sort().join(",")!=="input,offering_id" ||
      !Object.hasOwn(routes,raw.offering_id) || !object(raw.input)) fail("INVALID_REQUEST");
  const id=raw.offering_id, input=structuredClone(raw.input);
  if (Object.keys(input).some(k=>!allowed[id].includes(k)) ||
      Buffer.byteLength(JSON.stringify(input))>8192) fail("INVALID_REQUEST");
  if (id==="web_read:v1" || id==="web_extract_json:v1") {
    if(!url(input.url)) fail("INVALID_URL");
  }
  if(id==="web_content_extraction:v1" &&
      (!Array.isArray(input.urls)||!integer(input.urls.length,1,5)||!input.urls.every(url))) fail("INVALID_URLS");
  if(id==="web_read:v1"||id==="web_content_extraction:v1"){
    if(input.output_format!==undefined&&!["markdown","text"].includes(input.output_format)) fail("INVALID_FORMAT");
    for(const k of ["include_metadata","include_links"]) if(input[k]!==undefined&&typeof input[k]!=="boolean") fail("INVALID_OPTION");
  }
  if(id==="web_search:v1"||id==="web_research:v1"){
    if(!bounded(input.query,2,500)) fail("INVALID_QUERY");
    input.query=input.query.trim();
    if(id==="web_search:v1"){
      if(input.max_results!==undefined&&!integer(input.max_results,1,5)) fail("INVALID_COUNT");
      if(input.language!==undefined&&!bounded(input.language,1,16)) fail("INVALID_LANGUAGE");
      if(input.time_range!==undefined&&!["day","month","year"].includes(input.time_range)) fail("INVALID_TIME_RANGE");
    } else {
      if(!bounded(input.instructions,1,2000)|| (input.max_sources!==undefined&&!integer(input.max_sources,1,5))) fail("INVALID_RESEARCH");
    }
  }
  if(id==="web_extract_json:v1"){
    const s=input.schema;
    if(!object(s)||s.type!=="object"||s.additionalProperties!==false||
       !object(s.properties)||!Array.isArray(s.required)||
       Object.keys(s).some(k=>!["type","additionalProperties","properties","required"].includes(k))) fail("INVALID_SCHEMA");
    const keys=Object.keys(s.properties);
    if(!integer(keys.length,1,6)||s.required.length!==keys.length||
       new Set(s.required).size!==keys.length||keys.some(k=>!s.required.includes(k))) fail("INVALID_SCHEMA");
    for(const k of keys){
      const p=s.properties[k];
      if(!bounded(k,1,80)||["__proto__","prototype","constructor"].includes(k)||!object(p)||
         Object.keys(p).some(x=>!["type","description"].includes(x))||
         !Array.isArray(p.type)||p.type.length!==2||!p.type.includes("null")||
         !p.type.some(x=>["string","number","integer","boolean"].includes(x))||
         (p.description!==undefined&&!bounded(p.description,1,500))) fail("INVALID_SCHEMA");
    }
  }
  return {offering_id:id,input};
}
export function socketPath(value){
  if(typeof value!=="string"||!isAbsolute(value)||Buffer.byteLength(value)>100||/[\0\r\n]/.test(value)) fail("INVALID_BROKER_SOCKET");
  return value;
}
export async function quote(raw,transport){
  const r=validateRequest(raw);
  return preview(r.offering_id,r.input,transport);
}
export function requestBroker(path,raw,{signal,timeoutMs=330000}={}){
  const body=JSON.stringify(validateRequest(raw)); socketPath(path);
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(Error("BROKER_ABORTED"));return;}
    let timer;
    const req=http.request({socketPath:path,path:"/v1/request",method:"POST",
      headers:{"content-type":"application/json","content-length":Buffer.byteLength(body)},signal},res=>{
      const chunks=[];let size=0;
      res.on("data",chunk=>{
        size+=chunk.length;
        if(size>4*1024*1024+65536){req.destroy(Error("BROKER_RESPONSE_TOO_LARGE"));return;}
        chunks.push(chunk);
      });
      res.on("error",()=>reject(Error("BROKER_UNKNOWN_NO_RETRY")));
      res.on("end",()=>{
        try {
          if(res.statusCode!==200) fail("BROKER_HOLD_NO_RETRY");
          const value=JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if(value.mode!=="RECEIPT_REPORTED"||value.offering_id!==raw.offering_id||
             value.independent_settlement_reconciled!==false||!object(value.result?.output)||
             value.receipt?.success!==true||value.receipt?.network!=="eip155:8453"||
             !/^0x[0-9a-fA-F]{64}$/.test(value.receipt.transaction??"")||
             value.result.transaction_id!==value.receipt.transaction) fail("BROKER_UNKNOWN_NO_RETRY");
          resolve(value);
        }catch{reject(Error("BROKER_HOLD_NO_RETRY"));}
      });
    });
    timer=setTimeout(()=>req.destroy(Error("BROKER_TIMEOUT_NO_RETRY")),timeoutMs);
    req.on("close",()=>clearTimeout(timer));
    req.on("error",()=>reject(Error("BROKER_UNKNOWN_NO_RETRY")));
    req.end(body);
  });
}
export function searchInput(args){
  if(!object(args)||Object.keys(args).some(k=>!["query","count"].includes(k))) fail("INVALID_SEARCH_ARGS");
  return validateRequest({offering_id:"web_search:v1",input:{query:args.query,max_results:args.count??5}});
}
export function searchResult(request,receipt,wrap){
  const r=receipt?.result?.output;
  if(r?.status!=="success"||r.query!==request.input.query||!Array.isArray(r.results)||
     r.results.length<1||r.results.length>request.input.max_results||
     !Array.isArray(r.errors)||r.errors.length!==0) fail("INVALID_SEARCH_DELIVERY");
  const results=r.results.map(v=>{
    if(!url(v.url)||!bounded(v.title,1,500)||typeof v.snippet!=="string"||v.snippet.length>1200) fail("INVALID_SEARCH_DELIVERY");
    return {url:v.url,title:wrap(v.title),description:wrap(v.snippet)};
  });
  return {query:request.input.query,provider:"aarn",count:results.length,results};
}

/** Validate the delivered output against the selected canonical offering.
 * A valid payment receipt alone is not a valid delivery. Never retry here.
 */
export function validateDelivery(raw,receipt){
  const req=validateRequest(raw), input=req.input, o=receipt?.result?.output;
  const bad=()=>fail("INVALID_DELIVERY_RECONCILE_NO_RETRY");
  const nonempty=v=>typeof v==="string"&&v.trim().length>0;
  const stringArray=v=>Array.isArray(v)&&v.every(x=>typeof x==="string");
  const unique=v=>new Set(v).size===v.length;
  const nullableText=v=>v==null||typeof v==="string";
  const meta=v=>object(v)&&url(v.url)&&url(v.final_url)&&nullableText(v.title)&&
    nullableText(v.description)&&nonempty(v.retrieved_at)&&Number.isFinite(Date.parse(v.retrieved_at))&&
    integer(v.http_status,200,299)&&Number.isSafeInteger(v.word_count)&&v.word_count>=0;
  const tokens=v=>nonempty(v.model)&&Number.isSafeInteger(v.input_tokens)&&v.input_tokens>0&&
    Number.isSafeInteger(v.output_tokens)&&v.output_tokens>0;
  if(!object(o)||receipt.offering_id!==req.offering_id) bad();
  switch(req.offering_id){
    case "web_read:v1":
    case "web_content_extraction:v1": {
      const expected=req.offering_id==="web_read:v1"?[input.url]:input.urls;
      if(!Array.isArray(o.results)||!Array.isArray(o.errors)||!o.results.length||
        o.results.length+o.errors.length!==expected.length||
        o.status!==(o.errors.length?"partial":"success")) bad();
      if(!o.results.every(v=>meta(v)&&nonempty(v.content)&&
        v.content_format===(input.output_format??"markdown"))||
        !o.errors.every(v=>object(v)&&url(v.url)&&nonempty(v.message)&&
          ["INVALID_URL","UNSAFE_URL","FETCH_FAILED","HTTP_ERROR","UNSUPPORTED_CONTENT","CONTENT_EMPTY","TIMEOUT","OUTPUT_LIMIT_EXCEEDED"].includes(v.code))) bad();
      const actual=[...o.results,...o.errors].map(v=>v.url).sort();
      if(JSON.stringify(actual)!==JSON.stringify([...expected].sort())) bad();
      break;
    }
    case "web_search:v1": {
      searchResult({input:{...input,max_results:input.max_results??5}},receipt,x=>x);
      if(!nonempty(o.provider)||!Number.isSafeInteger(o.actual_http_requests)||o.actual_http_requests<0||
        !o.results.every(v=>Number.isSafeInteger(v.rank)&&v.rank>=1)||
        !unique(o.results.map(v=>v.url))) bad();
      break;
    }
    case "web_extract_json:v1": {
      const fields=input.schema.properties, keys=Object.keys(fields).sort();
      if(o.status!=="success"||!tokens(o)||!object(o.result)||
        JSON.stringify(Object.keys(o.result).sort())!==JSON.stringify(keys)||
        !Array.isArray(o.source_urls)||o.source_urls.length!==1||!url(o.source_urls[0])) bad();
      for(const k of keys){
        const v=o.result[k], type=fields[k].type.find(t=>t!=="null");
        if(v!==null&&!(type==="integer"?Number.isSafeInteger(v):
           type==="number"?typeof v==="number"&&Number.isFinite(v):typeof v===type)) bad();
      }
      // The extraction pipeline includes source metadata; bind to the requested URL.
      if(!Array.isArray(o.sources)||o.sources.length!==1||!meta(o.sources[0])||
        o.sources[0].url!==input.url||
        ![o.sources[0].url,o.sources[0].final_url].includes(o.source_urls[0])) bad();
      break;
    }
    case "web_research:v1": {
      const r=o.result;
      if(o.status!=="success"||o.schema_version!=="web-research-x402-v1"||!tokens(o)||
        !Array.isArray(o.sources)||o.sources.length<1||o.sources.length>(input.max_sources??5)||
        !o.sources.every(meta)||!Array.isArray(o.source_failures)||
        !Array.isArray(o.source_urls)||!o.source_urls.length||!o.source_urls.every(url)||
        !object(r)||!nonempty(r.answer)||!stringArray(r.missing_information)||!stringArray(r.limitations)||
        !Array.isArray(r.sources_used)||!r.sources_used.length||!r.sources_used.every(url)||
        !Array.isArray(r.findings)||!r.findings.length) bad();
      const evidence=new Set(o.sources.flatMap(v=>[v.url,v.final_url]));
      const used=new Set(r.sources_used);
      if(!o.source_urls.every(u=>evidence.has(u))||!r.sources_used.every(u=>evidence.has(u))||
        !r.findings.every(v=>object(v)&&nonempty(v.statement)&&nonempty(v.evidence_excerpt)&&
          used.has(v.source_url))) bad();
      break;
    }
    default: bad();
  }
  return receipt;
}
