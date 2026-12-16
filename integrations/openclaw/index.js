import {definePluginEntry,buildJsonPluginConfigSchema} from "openclaw/plugin-sdk/plugin-entry";
import {readFileSync} from "node:fs";
// Host discovery synchronously loads the entry; the reused preview library
// contains top-level await in its CLI path. Keep that ESM graph lazy.
const loadCore=()=>import("./core.mjs");
const loadWeb=()=>import("openclaw/plugin-sdk/provider-web-search");

const manifest=JSON.parse(readFileSync(new URL("./openclaw.plugin.json",import.meta.url),"utf8"));
const names=["web_read:v1","web_content_extraction:v1","web_search:v1","web_extract_json:v1","web_research:v1"];
const parameters={type:"object",additionalProperties:false,required:["offering_id","input"],
  properties:{offering_id:{type:"string",enum:names},input:{type:"object",additionalProperties:true,
    description:"Canonical AARN request body; inspect https://api.aarn.space/.well-known/aarn-buyer.json."}}};
const hold=()=>({content:[{type:"text",text:"AARN HOLD. No confirmed delivery. Do not retry an uncertain paid request; contact the buyer operator."}]});
export function registerAarn(api, deps={}){
  const path=api.pluginConfig?.brokerSocket;
  api.registerTool({name:"aarn_web_quote",label:"AARN unpaid quote",
    description:"Get an unsigned x402 quote for one of five public-web services. Does not read the page or pay.",
    parameters,async execute(_id,params,signal){
      try{signal?.throwIfAborted();const c=await loadCore();const q=await (deps.quote??c.quote)(c.validateRequest(params));signal?.throwIfAborted();
        return {content:[{type:"text",text:JSON.stringify(q)}]};}catch{return hold();}
    }},{optional:true});
  api.registerTool({name:"aarn_web_request",label:"AARN buyer-approved web request",
    description:"Send one bounded AARN request to the separate buyer-operated broker for independent terminal approval. Never retry an uncertain outcome. No approval parameters or wallet access.",
    parameters,async execute(_id,params,signal){
      try{
        if(!path) return hold();
        const c=await loadCore();const {wrapWebContent}=await loadWeb();
        const req=c.validateRequest(params);
        const r=c.validateDelivery(req,await (deps.requestBroker??c.requestBroker)(path,req,{signal}));
        return {content:[{type:"text",text:wrapWebContent(JSON.stringify({
          mode:r.mode,offering_id:r.offering_id,independent_settlement_reconciled:false,
          receipt:r.receipt,result:r.result
        }),"web_fetch")}]};
      }catch{return hold();}
    }},{optional:true});
  api.registerWebSearchProvider({
    id:"aarn",label:"AARN Search (buyer approval)",hint:"Paid x402 web search; separate buyer broker required.",
    requiresCredential:false,envVars:[],credentialPath:"",placeholder:"(buyer broker)",
    signupUrl:"https://aarn.space/get-started/",docsUrl:"https://aarn.space/get-started/",
    autoDetectOrder:10000,
    inactiveSecretPaths:[],getCredentialValue:()=>undefined,setCredentialValue:()=>{},
    createTool:ctx=>({
      description:"Search public web sources through AARN after explicit buyer approval; up to five results. No automatic fallback or payment retry.",
      parameters:{type:"object",additionalProperties:false,required:["query"],
        properties:{query:{type:"string",minLength:2,maxLength:500},count:{type:"integer",minimum:1,maximum:5}}},
      async execute(args,context){
        try{
          // Paid provider is never usable via auto-detection.
          if(ctx.config?.tools?.web?.search?.provider!=="aarn"||!path)
            return {error:"aarn_not_explicitly_configured",message:"Select AARN explicitly and configure a buyer-operated broker."};
          const c=await loadCore();const {wrapWebContent,externalContentStamp}=await loadWeb();
          const req=c.searchInput(args);
          const r=c.validateDelivery(req,await (deps.requestBroker??c.requestBroker)(path,req,{signal:context?.signal}));
          return {...c.searchResult(req,r,s=>wrapWebContent(s)),externalContent:externalContentStamp("aarn")};
        }catch{return {error:"aarn_hold_no_retry",message:"No confirmed search delivery. Reconcile with buyer operator before retrying."};}
      }
    })
  });
}
export default definePluginEntry({
  id:manifest.id,name:manifest.name,description:manifest.description,
  configSchema:buildJsonPluginConfigSchema(manifest.configSchema),
  register:api=>registerAarn(api)
});
