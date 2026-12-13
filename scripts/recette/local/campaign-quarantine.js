/** @komerce-arch-lite
 * @role g6-local-order-quarantine
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Explicit diagnostic continuation after the authenticated pre-POST failure of pass 4.
 * @impact-areas recette, purchasing, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{createRequire}=require('node:module'),{isDeepStrictEqual:equal}=require('node:util');
const check=(v,c)=>{if(!v)throw Error(c);};
const hash=b=>createHash('sha256').update(b).digest('hex');
const PIN=Object.freeze({
 sha:'a3cbbfaa5f7413713435f26de5bc0c11186a12a8',db_fingerprint:'fe7f91d374d2cd65f0834159',
 run_id:'adf606b8-63b6-443d-849f-9986e04e809b',lock_sha256:'cb1f6c1a233d7bde1caff8e63f3f58869f761e085b5bf9e0c199bbfadfb356dd',
 order_id:'cf684d65-0026-4154-b099-1c57dd7047ba',reference:'KM-IT01-DGNDZ00',
 po_id:'e51e7f1f-0688-4b17-8e0d-c2d7ddc668eb',line_id:'17bc25ac-5189-4c76-880e-d7e0705d5798',supplier_id:'542b8514-95a9-426c-a200-e0f63faf0d0a',
 user_id:'8e3a71d6-9e0d-44e1-ab92-23e3b24144f8',relais_id:'c75ab380-23c4-46a1-9104-8d22456580e6',agent_id:'3a711814-4c41-4340-a646-7edf4ce15ec4',
 sku_id:'0da340ad-fd7d-49c7-8bde-6fa6ed4bfe67',product_id:'2d8999a0-2114-47ad-8b69-ad3db0d62981',
 intent_id:'2da9cd10-316d-4edf-bca8-672cd6706219',failure:'G6_V44_COMMITMENT_PO_SCOPE'
});
const stages=['BUYER','RELAY_CASH','HUB_PO'],keys=['checkout','cash','prepare-po'];
const endpoints=['/api/orders','/api/admin/workspaces/operations/market/KM/orders/'+PIN.reference+'/confirm-cash','/api/purchasing/po/prepare'];
const sideKeys=['N12-KM','N16-KM','N17-KM','N18-KM','N39-N39F2-KM','N39-N39F3-KM','N40-KM'];
function validatePrefix(p,log){
 const po=p?.steps?.[2]?.proof?.pos;
 check(p?.schema==='G6_LOCAL_STOCK_V1'&&p.scenario_id==='M01'&&p.market==='KM'&&p.configuration==='C01'&&p.run_id===PIN.run_id&&p.sha===PIN.sha&&p.db_fingerprint===PIN.db_fingerprint&&p.external_effects===false&&p.certified===false&&p.verdict==='BLOCKED'&&p.failure?.stage==='HUB_COMMITMENT'&&p.failure.reason===PIN.failure&&equal(p.order,{id:PIN.order_id,reference:PIN.reference}),'LOCAL_QUARANTINE_REPORT_SCOPE');
 check(equal(p.actor_scope,{user_id:PIN.user_id,relais_id:PIN.relais_id,agent_id:PIN.agent_id})&&p.steps?.length===3&&p.steps.every((z,j)=>z.id===stages[j]&&z.state==='PASS'&&/^[a-f0-9]{64}$/.test(z.evidence_sha256||'')&&/^[a-f0-9]{64}$/.test(z.proof?.screenshot||''))&&equal(p.steps[0].proof.order,p.order)&&p.steps[0].proof.oracle?.basket_exact===true&&equal(p.steps[0].proof.oracle.v2_ordinals,[1])&&equal(p.steps[1].proof.oracle,{paid:true,cash_count:1,control_count:1}),'LOCAL_QUARANTINE_PREFIX_PROOF');
 check(po?.length===1&&po[0].id===PIN.po_id&&po[0].supplier_id===PIN.supplier_id&&po[0].trigger_mode==='manual'&&equal(po[0].line_ids,[PIN.line_id])&&equal(po[0].lines,[{id:PIN.line_id,quantity:1,unit_price:3.35,currency:'USD'}])&&p.basket?.length===1&&p.basket[0].product_id===PIN.product_id&&p.basket[0].sku_id===PIN.sku_id&&p.basket[0].supplier_id===PIN.supplier_id&&p.basket[0].quantity===1&&p.basket[0].supplier_unit_price===3.35&&p.basket[0].supplier_currency==='USD'&&p.basket[0].fulfillment_source==='IMPORT','LOCAL_QUARANTINE_PO_PROOF');
 check(p.writes?.length===3&&p.writes.every((w,j)=>w.key===keys[j]&&w.endpoint===endpoints[j]&&w.state==='HTTP_ACK'&&w.http===[201,200,201][j])&&log?.length===3&&log.every((w,j)=>w.key===keys[j]&&w.endpoint===endpoints[j]&&Number.isFinite(Date.parse(w.time))&&(j===0||Date.parse(w.time)>Date.parse(log[j-1].time))),'LOCAL_QUARANTINE_WRITE_UNCERTAIN');
 const b=p.checkpoint_refusals?.N11;
 check(Object.keys(p.checkpoint_refusals||{}).length===1&&b?.profile==='N11'&&b.status==='RUNNING'&&equal(b.order,p.order)&&b.po_id===PIN.po_id&&b.steps?.length===0&&b.pending==='N11_PO_NO_COMMITMENT_ATTEMPT'&&b.write_start===3,'LOCAL_QUARANTINE_CHECKPOINT_UNCERTAIN');
 return true;
}
function releaseUnstarted(cells){
 const src=cells.find(x=>x.key==='M01-C01-KM');check(src?.status==='REVIEW_REQUIRED'&&src.reason===PIN.failure,'LOCAL_QUARANTINE_LEDGER_SCOPE');
 const released=[];
 for(const k of sideKeys){
  const x=cells.find(z=>z.key===k);
  if(x?.status==='REVIEW_REQUIRED'&&x.reason==='LOCAL_INLINE_REFUSAL_SOURCE_UNCERTAIN'&&x.source_reference?.key===src.key){
   x.quarantine_previous={status:x.status,reason:x.reason,source_reference:x.source_reference};x.status='PREREQ';x.reason='LOCAL_CHECKPOINT_NOT_STARTED_ON_QUARANTINED_SOURCE';x.blockers=[];delete x.source_reference;released.push(k);
  }
 }
 return released;
}
function paths(cache,i){
 const dir=path.join(cache,'g6-local-M01-'+PIN.run_id);
 return {dir,report:path.join(dir,'journey.json'),archive:path.join(dir,'quarantined-original-write-intent.json'),lock:path.join(cache,'g6-local-M02-pending-'+i.db_fingerprint+'.json')};
}
function archived(cache,i){return fs.existsSync(paths(cache,i).archive);}
function validateFiles(cache,i,fromArchive){
 check(i.sha===PIN.sha&&i.db_fingerprint===PIN.db_fingerprint,'LOCAL_QUARANTINE_TARGET_PIN');
 const f=paths(cache,i),bytes=fs.readFileSync(fromArchive?f.archive:f.lock),marker=JSON.parse(bytes.toString('utf8'));
 check(hash(bytes)===PIN.lock_sha256&&marker.sha===i.sha&&marker.db_fingerprint===i.db_fingerprint&&marker.run_id===PIN.run_id&&path.resolve(marker.report)===f.report,'LOCAL_QUARANTINE_LOCK_DRIFT');
 const reportBytes=fs.readFileSync(f.report),p=JSON.parse(reportBytes.toString('utf8')),log=fs.readFileSync(path.join(f.dir,'writes.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
 validatePrefix(p,log);
 const context={contract:'G6-LOCAL-CANONICAL-v2',cell_key:'M01-C01-KM',scenario_id:'M01',market:'KM',run_id:PIN.run_id,sha:i.sha,db_fingerprint:i.db_fingerprint,environment:'LOCAL_TEST_ONLY',production_permitted:false};
 const j=require('./recipe-journal').inspect(path.join(f.dir,'journal'),context);
 check(j.sequence===8&&j.completed.length===3&&j.pending?.stage_id==='HUB_COMMITMENT'&&j.pending.intent_id===PIN.intent_id&&equal(j.order,{order_id:PIN.order_id,order_reference:PIN.reference})&&equal(j.pending.order,j.order),'LOCAL_QUARANTINE_JOURNAL_DRIFT');
 for(let k=0;k<3;k++){
  const b=fs.readFileSync(path.join(f.dir,'evidence',stages[k]+'.json')),e=JSON.parse(b.toString('utf8'));
  check(j.completed[k].stage_id===stages[k]&&j.completed[k].evidence_sha256===p.steps[k].evidence_sha256&&hash(b)===p.steps[k].evidence_sha256&&equal(e.order,p.order)&&equal(e.proof,p.steps[k].proof)&&e.stage_id===stages[k]&&e.external_effects===false,'LOCAL_QUARANTINE_EVIDENCE_DRIFT');
  check(hash(fs.readFileSync(path.join(f.dir,['01-buyer.png','02-cash.png','03-po.png'][k])))===p.steps[k].proof.screenshot,'LOCAL_QUARANTINE_CAPTURE_DRIFT');
 }
 return {f,report_sha256:hash(reportBytes),lock_sha256:hash(bytes)};
}
async function verifyPg({env,identity,getHealth}){
 const v=await getHealth('/health/version'),h=await getHealth('/health');
 check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&v.flags?.local_recipe_configured===true&&h.target?.db_fingerprint===identity.db_fingerprint&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment,'LOCAL_QUARANTINE_TARGET_DRIFT');
 const req=createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:10000,options:'-c default_transaction_read_only=on'});
 try{
  await db.connect();
  const {rows:[target]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  require('./m06-stage-checkpoint').assertLocalDbIdentity(target,await req('./services/target-identity').computeDbFingerprint(db),identity.db_fingerprint);
  const {rows}=await db.query(`SELECT o.id,o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.payment_mode::text,o.simulation_scope,o.reference_v2_unit_count,m.code market,
   oi.product_id,oi.sku_id,oi.quantity,oi.fulfillment_source::text,pl.id line_id,pl.purchase_order_id,pl.supplier_id,pl.supplier_unit_price,pl.supplier_currency,pl.cancelled_at,
   po.status::text po_status,po.trigger_mode,
   (SELECT count(*)::int FROM cash_collections x WHERE x.order_id=o.id) cash_count,
   (SELECT count(*)::int FROM cash_confirmation_controls x WHERE x.order_id=o.id AND x.state='CONFIRMED') control_count,
   (SELECT count(*)::int FROM purchase_lines x WHERE x.purchase_order_id=po.id AND x.cancelled_at IS NULL) po_lines,
   (SELECT count(*)::int FROM supplier_execution_orders x WHERE x.purchase_order_id=po.id) external_orders,
   (SELECT count(*)::int FROM refunds x WHERE x.order_id=o.id) refunds,
   (SELECT count(*)::int FROM order_reference_unit_receipts x WHERE x.order_id=o.id) receipts
   FROM orders o JOIN markets m ON m.id=o.market_id JOIN order_items oi ON oi.order_id=o.id JOIN purchase_lines pl ON pl.order_item_id=oi.id JOIN purchase_orders po ON po.id=pl.purchase_order_id
   WHERE o.id=$1 AND o.reference=$2`,[PIN.order_id,PIN.reference]);
  const z=rows[0];check(rows.length===1&&z.user_id===PIN.user_id&&z.relais_id===PIN.relais_id&&z.market==='KM'&&z.status==='ordered'&&z.payment_status==='paid'&&z.payment_mode==='cash_relais'&&z.simulation_scope==='G6-LOCAL'&&Number(z.reference_v2_unit_count)===1&&z.product_id===PIN.product_id&&z.sku_id===PIN.sku_id&&Number(z.quantity)===1&&z.fulfillment_source==='IMPORT'&&z.line_id===PIN.line_id&&z.purchase_order_id===PIN.po_id&&z.supplier_id===PIN.supplier_id&&Number(z.supplier_unit_price)===3.35&&z.supplier_currency==='USD'&&!z.cancelled_at&&z.po_status==='draft'&&z.trigger_mode==='manual'&&z.cash_count===1&&z.control_count===1&&z.po_lines===1&&z.external_orders===0&&z.refunds===0&&z.receipts===0,'LOCAL_QUARANTINE_PG_DRIFT');
  return await req('./scripts/recette/canonical/negative-scenarios').oracleN11(db,{orderId:PIN.order_id,poId:PIN.po_id});
 }finally{await db.end().catch(()=>{});}
}
async function verify(args){
 const artifact=args.artifactIdentity||args.identity;
 if(args.artifactIdentity){const migration=require('./campaign-revision-migration');check(migration.applies(args.identity)&&artifact.sha===migration.OLD&&artifact.db_fingerprint===args.identity.db_fingerprint,'LOCAL_QUARANTINE_HISTORICAL_SCOPE');}
 const files=validateFiles(args.env.KOMERCE_RECIPE_CACHE,artifact,true),oracle=await verifyPg(args);
 return {status:'ORDER_QUARANTINED_NOT_PASSED',order_id:PIN.order_id,reference:PIN.reference,po_id:PIN.po_id,run_id:PIN.run_id,report:files.f.report,archive:files.f.archive,report_sha256:files.report_sha256,lock_sha256:files.lock_sha256,oracle,external_effects:false};
}
async function isolate(args,cells){
 const files=validateFiles(args.env.KOMERCE_RECIPE_CACHE,args.identity,false);
 const src=cells.find(x=>x.key==='M01-C01-KM');check(src?.status==='REVIEW_REQUIRED'&&src.reason===PIN.failure,'LOCAL_QUARANTINE_LEDGER_SCOPE');
 check(!fs.existsSync(files.f.archive),'LOCAL_QUARANTINE_ARCHIVE_EXISTS');
 await verifyPg(args);
 // The launcher holds its exclusive process-wide alignment lock. No deletion.
 check(hash(fs.readFileSync(files.f.lock))===files.lock_sha256&&hash(fs.readFileSync(files.f.report))===files.report_sha256,'LOCAL_QUARANTINE_ARTIFACT_CHANGED');
 fs.renameSync(files.f.lock,files.f.archive);
 return verify(args);
}
module.exports={PIN,validatePrefix,releaseUnstarted,archived,verify,isolate};
