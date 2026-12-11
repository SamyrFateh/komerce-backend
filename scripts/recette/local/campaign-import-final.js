/** @komerce-arch-lite
 * @role g6-local-import-final-oracles
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Shared readback of completed import, finance, documents and access; no provider execution.
 * @impact-areas recette, finance, documents, safety
 */
'use strict';
const check=(v,c)=>{if(!v)throw Error(c)};
const BASE='http://127.0.0.1:3917';
function assertDocumentAccess(owner,foreign,anonymous){
 check(owner?.list_http===200&&Array.isArray(owner.downloads)&&owner.downloads.filter(d=>d.type==='invoice').length===1&&owner.downloads.filter(d=>d.type==='pickup_proof').length===1&&owner.downloads.every(d=>d.http===200&&d.pdf===true),'LOCAL_N37_OWNER_DOCUMENTS_INCOMPLETE');
 check(Array.isArray(foreign)&&foreign.length>=2&&foreign.every(x=>[200,401,403,404].includes(x.list_http)&&x.count===0&&x.downloads?.length===owner.downloads.length&&x.downloads.every(d=>[401,403,404].includes(d.http)&&d.pdf===false)),'LOCAL_N37_FOREIGN_DOCUMENT_DISCLOSURE');
 check(anonymous?.length===owner.downloads.length&&anonymous.every(x=>[401,403].includes(x.http)),'LOCAL_N37_ANONYMOUS_DOCUMENT_DISCLOSURE');
 return true;
}
async function documentAccess({owner,relay,foreign,order,attest}){
 check(owner.identity.role==='client'&&relay.identity.role==='agent_relais'&&foreign.identity.role==='agent_relais'&&new Set([owner.identity.id,relay.identity.id,foreign.identity.id]).size===3,'LOCAL_N37_ACTOR_SCOPE');
 const list='/api/auth/me/documents?order_reference='+encodeURIComponent(order.reference);
 const read=async a=>{
  await attest();const r=await a.page.request.get(BASE+list,{maxRedirects:0,maxRetries:0,timeout:30000});
  const body=r.status()===200?await r.json():{};
  check(r.status()!==200||Array.isArray(body.documents),'LOCAL_N37_DOCUMENT_LIST_INVALID');
  return {http:r.status(),docs:body.documents||[]};
 };
 const download=async(a,d)=>{
  check(/^[a-f0-9-]{36}$/i.test(d.id),'LOCAL_N37_DOCUMENT_ID');
  await attest();const url=BASE+'/api/auth/me/documents/'+d.id+'/download';
  const r=await a.page.request.get(url,{maxRedirects:0,maxRetries:0,timeout:30000});
  const pdf=r.status()===200&&(await r.body()).subarray(0,4).toString()==='%PDF';
  return {type:d.document_type,http:r.status(),pdf};
 };
 let listOwner;
 for(let i=0;i<6;i++){
  listOwner=await read(owner);
  if(listOwner.http===200&&listOwner.docs.filter(d=>d.document_type==='invoice').length===1&&listOwner.docs.filter(d=>d.document_type==='pickup_proof').length===1)break;
  if(i<5)await new Promise(r=>setTimeout(r,2000));
 }
 check(listOwner.http===200&&listOwner.docs.length>=2&&new Set(listOwner.docs.map(d=>d.id)).size===listOwner.docs.length,'LOCAL_N37_OWNER_LIST_INCOMPLETE');
 const ownerProof={list_http:listOwner.http,downloads:[]};
 for(const d of listOwner.docs)ownerProof.downloads.push(await download(owner,d));
 const foreignProof=[];
 for(const a of [relay,foreign]){
  const l=await read(a),downloads=[];
  for(const d of listOwner.docs)downloads.push(await download(a,d));
  foreignProof.push({role:a.identity.role,list_http:l.http,count:l.docs.length,downloads});
 }
 const anonymous=[];
 for(const d of listOwner.docs){
  await attest();const response=await fetch(BASE+'/api/auth/me/documents/'+d.id+'/download',{redirect:'manual',signal:AbortSignal.timeout(30000)});
  anonymous.push({type:d.document_type,http:response.status});
  await response.body?.cancel();
 }
 assertDocumentAccess(ownerProof,foreignProof,anonymous);
 return {owner:ownerProof,foreign:foreignProof,anonymous,via:'AUTHENTICATED_READ_PROBES_NOT_UI',external_effects:false};
}
async function finalReadback({db,order,poIds,pickup,negative,oracles,attest}){
 await attest();
 check(pickup?.order_status==='collected'&&pickup.collection_scan_id&&poIds.length>0&&new Set(poIds).size===poIds.length,'LOCAL_IMPORT_FINAL_SCOPE');
 const {rows:[o]}=await db.query("SELECT status::text,payment_status::text,simulation_scope,reference FROM orders WHERE id=$1",[order.id]);
 check(o?.status==='collected'&&o.payment_status==='paid'&&o.simulation_scope==='G6-LOCAL'&&o.reference===order.reference,'LOCAL_IMPORT_FINAL_ORDER_DRIFT');
 const finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
 // Existing canonical document and notification oracle is shared by every import profile.
 let documents=null;
 for(let i=0;i<6;i++){try{documents=[];for(const poId of poIds)documents.push(await negative.oracleN37(db,{orderId:order.id,reference:order.reference,poId}));break;}catch(e){if(i===5)throw e;await new Promise(r=>setTimeout(r,2000));}}
 const eco=await negative.oracleN35(db,{orderId:order.id});
 await attest();return {finance,documents,eco,limits:['Canonical O-ECO retains explicit floor/N3 gaps; not certified']};
}
async function dryRun({admin,order,attest,persistIntent,report,save,db,negative}){
 check(admin.identity.role==='admin'&&!admin.ticket&&admin.blocked.length===0,'LOCAL_N38_ADMIN_SCOPE');
 await attest();const endpoint='/api/admin/documents/reconcile';
 persistIntent('n38-reconcile-dry-run',endpoint);
 const w=report.writes.at(-1),r=await admin.page.request.post(BASE+endpoint,{headers:{origin:BASE,'content-type':'application/json'},data:{dry_run:true,limit:200},maxRedirects:0,maxRetries:0,timeout:30000});
 const j=await r.json();w.state='HTTP_ACK';w.http=r.status();save();
 check(r.status()===200&&j.dry_run===true&&j.issued===0&&j.failed===0&&j.families,'LOCAL_N38_DRY_RUN_NOT_PROVEN');
 return {via:'API_PROBE_NO_SCREEN_GESTURE',http:200,dry_run:true,issued:0,failed:0,families:j.families};
}
module.exports={assertDocumentAccess,documentAccess,finalReadback,dryRun};
