// Buyer-owned process only. No key generation or wallet access in this module.
import http from "node:http";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { preview } from "./preview.mjs";
import { executeApproved } from "./approved-payment.mjs";
import { validateRequest, validateDelivery } from "./core.mjs";

const fail = message => { throw Error(message); };
const atomic = x => typeof x==="string"&&/^[1-9]\d{0,8}$/.test(x);
export function createLedger(file,{payee,maxPerCallAtomic,maxTotalAtomic}){
  if(!/^0x[0-9a-f]{40}$/.test(payee??"")||/^0x0{40}$/.test(payee)||
     !atomic(maxPerCallAtomic)||!atomic(maxTotalAtomic)||Number(maxPerCallAtomic)>Number(maxTotalAtomic)) fail("INVALID_BUYER_POLICY");
  const db=new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS policy (id INTEGER PRIMARY KEY CHECK(id=1), payee TEXT, per_call INTEGER, total INTEGER); CREATE TABLE IF NOT EXISTS reservations (id TEXT PRIMARY KEY, amount INTEGER NOT NULL CHECK(amount>0), status TEXT NOT NULL CHECK(status IN ('pending','receipt_reported')), request_digest TEXT NOT NULL, challenge_digest TEXT NOT NULL, transaction_id TEXT)");
  db.prepare("INSERT OR IGNORE INTO policy VALUES(1,?,?,?)").run(payee,Number(maxPerCallAtomic),Number(maxTotalAtomic));
  const p=db.prepare("SELECT payee,per_call,total FROM policy WHERE id=1").get();
  if(p.payee!==payee||p.per_call!==Number(maxPerCallAtomic)||p.total!==Number(maxTotalAtomic)){db.close();fail("BUYER_POLICY_CHANGED");}
  const stats=()=>db.prepare("SELECT COALESCE(SUM(amount),0) AS spent, COALESCE(SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END),0) AS pending FROM reservations").get();
  const canReserve=q=>{
    const s=stats();
    return q.payee===payee&&atomic(q.amount_atomic)&&Number(q.amount_atomic)<=p.per_call&&
      s.pending===0&&s.spent+Number(q.amount_atomic)<=p.total;
  };
  return {
    stats,canReserve,
    reserve(approval,q){
      db.exec("BEGIN IMMEDIATE");
      try{
        if(!canReserve(q)||db.prepare("SELECT 1 FROM reservations WHERE id=?").get(approval.approval_id)){
          db.exec("ROLLBACK");return false;
        }
        db.prepare("INSERT INTO reservations VALUES(?,?,'pending',?,?,NULL)").run(
          approval.approval_id,Number(q.amount_atomic),q.request_sha256,q.challenge_sha256);
        db.exec("COMMIT");return true;
      }catch(e){try{db.exec("ROLLBACK");}catch{}throw e;}
    },
    receipt(id,tx){
      const r=db.prepare("UPDATE reservations SET status='receipt_reported',transaction_id=? WHERE id=? AND status='pending'").run(tx,id);
      if(r.changes!==1) fail("LEDGER_RECEIPT_UNKNOWN");
    },
    close(){db.close();}
  };
}
export function createBuyerHandler({ledger,confirm,x402Client,transport=fetch}){
  let busy=false;
  return async function handle(raw,{signal}={}){
    if(busy) fail("BROKER_BUSY_NO_RETRY");
    busy=true;
    try{
      const req=validateRequest(raw);
      signal?.throwIfAborted();
      const q=await preview(req.offering_id,req.input,transport);
      if(!ledger.canReserve(q)) fail("BUYER_BUDGET_OR_RECONCILIATION_HOLD");
      const id=randomUUID();
      const expires=Date.now()+90000;
      // Only a buyer-owned confirmation callback can authorize. No agent-supplied flags.
      if(await confirm({id,quote:q,request:req.input,expires,signal})!==true||
         Date.now()>=expires||signal?.aborted) fail("BUYER_DENIED_OR_EXPIRED");
      const approval={...q,approved:true,approval_id:id,expires_at_ms:expires,max_total_atomic:q.amount_atomic};
      const r=await executeApproved(req.offering_id,req.input,approval,{x402Client,transport,
        consumeApproval:async(a,actual)=>{
          if(signal?.aborted||Date.now()>=expires||a.approval_id!==id)return false;
          return ledger.reserve(a,actual);
        }});
      // Invalid delivery remains a durable pending reservation. Buyer must reconcile.
      validateDelivery(req,r);
      ledger.receipt(id,r.receipt.transaction);
      return r;
    }finally{busy=false;}
  };
}

export function createBrokerServer(handle){
  const server=http.createServer({maxHeaderSize:4096,requestTimeout:10000,headersTimeout:5000},async(req,res)=>{
    const ac=new AbortController();
    res.on("close",()=>ac.abort());
    const reply=(status,value)=>{if(!res.destroyed){res.writeHead(status,{"content-type":"application/json","cache-control":"no-store"});res.end(JSON.stringify(value));}};
    try{
      if(req.method!=="POST"||req.url!=="/v1/request"||req.headers["content-type"]!=="application/json")return reply(400,{mode:"HOLD"});
      let size=0;const chunks=[];
      for await(const chunk of req){size+=chunk.length;if(size>16384){req.destroy();return;}chunks.push(chunk);}
      const raw=JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const result=await handle(raw,{signal:ac.signal});
      reply(200,result);
    }catch{reply(409,{mode:"HOLD",message:"No confirmed delivery; reconcile with buyer operator. No automatic retry."});}
  });
  server.maxConnections=8;
  return server;
}
