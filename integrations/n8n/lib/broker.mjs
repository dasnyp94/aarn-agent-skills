// Launch from a buyer-controlled terminal and separate OS account.
// The trusted signer module is supplied and reviewed by that buyer, never by the agent.
import {readFileSync,lstatSync,chmodSync} from "node:fs";
import {join,isAbsolute,dirname} from "node:path";
import {pathToFileURL} from "node:url";
import {createInterface} from "node:readline/promises";
import {createLedger,createBuyerHandler,createBrokerServer} from "./broker-core.mjs";
import {socketPath} from "./core.mjs";

const safePrint=x=>JSON.stringify(x,null,2).replace(/[^\x20-\x7e\n]/g,c=>"\\u"+c.charCodeAt(0).toString(16).padStart(4,"0"));
async function main(){
  process.umask(0o077);
  if(process.argv.length!==3||!process.stdin.isTTY||!process.stderr.isTTY||typeof process.getuid!=="function"||process.getuid()===0)
    throw Error("Buyer-owned non-root terminal and config required");
  const configFile=process.argv[2], info=lstatSync(configFile);
  if(!info.isFile()||info.uid!==process.getuid()||(info.mode&0o077)!==0||info.size>8192)throw Error("Unsafe buyer config");
  const c=JSON.parse(readFileSync(configFile,"utf8"));
  if(Object.keys(c).sort().join(",")!=="maxPerCallAtomic,maxTotalAtomic,payee,signerModule,socketPath,stateDir")throw Error("Unexpected config");
  socketPath(c.socketPath);
  const socketDir=lstatSync(dirname(c.socketPath));
  if(!socketDir.isDirectory()||socketDir.uid!==process.getuid()||(socketDir.mode&0o022)!==0)
    throw Error("Buyer-owned non-writable socket directory required");
  if(!isAbsolute(c.stateDir)||!isAbsolute(c.signerModule))throw Error("Absolute buyer paths required");
  const state=lstatSync(c.stateDir), signer=lstatSync(c.signerModule);
  if(!state.isDirectory()||state.uid!==process.getuid()||(state.mode&0o077)!==0||
     !signer.isFile()||signer.uid!==process.getuid()||(signer.mode&0o022)!==0)throw Error("Unsafe buyer-owned paths");
  const ledger=createLedger(join(c.stateDir,"ledger.sqlite"),c);
  const {x402Client}=await import(pathToFileURL(c.signerModule).href);
  if(typeof x402Client?.createPaymentPayload!=="function")throw Error("Missing qualified buyer SDK");
  const rl=createInterface({input:process.stdin,output:process.stderr});
  const handle=createBuyerHandler({ledger,x402Client,confirm:async({id,quote,request,expires,signal})=>{
    const command="APPROVE "+id;
    process.stderr.write("\nAARN ONE-TIME BUYER PAYMENT (atomic USDC, six decimals)\n"+safePrint({quote,request})+"\n");
    const timeout=AbortSignal.timeout(Math.max(1,expires-Date.now()));
    try{return (await rl.question("Type "+command+" to approve once, anything else to deny: ",
      {signal:signal?AbortSignal.any([signal,timeout]):timeout})).trim()===command;}catch{return false;}
  }});
  const server=createBrokerServer(handle);
  server.on("error",()=>{process.stderr.write("BROKER HOLD: listener error\n");process.exit(1);});
  // No TCP port, no overwriting pre-existing socket. Buyer controls parent
  // directory and group; OpenClaw runs under a different, unprivileged user.
  server.listen(c.socketPath,()=>{chmodSync(c.socketPath,0o660);process.stderr.write("AARN buyer broker ready; no payment initiated.\n");});
}
main().catch(()=>{process.stderr.write("BROKER HOLD: invalid buyer environment or configuration\n");process.exitCode=1;});
