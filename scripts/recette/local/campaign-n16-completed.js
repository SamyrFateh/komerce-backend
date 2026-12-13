/** @komerce-arch-lite
 * @role g6-local-retained-n16-proof
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Admit the exact completed N16 journal without replay, with independent read-only checks.
 * @impact-areas recette, logistics, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const {PIN}=require('./campaign-n16-resume'),STAGES=require('../canonical/stage-registry').N16_STAGE_IDS;
const check=(v,c)=>{if(!v)throw Error(c);};
const hash=b=>createHash('sha256').update(b).digest('hex');
const ORDER={id:'a8ec207b-35fd-4366-9e1a-d4f1adf0dcdf',reference:'KM-IT01-DB4W600'};
const BOX='84c5cefb-f21d-41da-aadd-d07f7239b914',REF='KOM-BOX-A94AD97D665526690F',SHIP='EXP-2026-0012',ALLOC='c66a80f0-a6fd-42e6-86a3-b5f834386c84',LABEL='bc8915a2-b304-4d9d-a491-0e480b90f078';
const API='/api/admin/workspaces/operations/market/KM',R4='/api/admin/workspaces/shipping-customs/market/KM/international/'+SHIP,PO='/api/purchasing/po/'+PIN.po;
const PREFIX=[['checkout','/api/orders',201],['cash',API+'/orders/'+ORDER.reference+'/confirm-cash',200],['prepare-po','/api/purchasing/po/prepare',201],['commitment',PO+'/authorize-commitment',201],['internal-submit',PO+'/submit',200],['sim-local-sent',PO+'/sent',200],['sim-local-confirm',PO+'/confirm',200],['internal-payment-auth',PO+'/authorize-payment',201],['receive-'+PIN.po,'/api/scans/hub/receive',201]];
const WRITES=[...PREFIX,['issue-label-'+ALLOC,API+'/labels/articles/'+ALLOC+'/issue',201],['create-box-KM|IT01|SEA',API+'/boxes',201],['fill-'+LABEL,API+'/boxes/'+BOX+'/fill',200],['close-'+BOX,API+'/boxes/'+BOX+'/close',200],['open-shipment-'+BOX,API+'/boxes/shipment',201],['attach-'+BOX,API+'/boxes/'+BOX+'/shipment',201],['n16-early',R4+'/transition',409],['dispatch-'+BOX,API+'/boxes/'+BOX+'/advance',200],['handover-scan-'+BOX,R4+'/box-scan',201],['handover-'+BOX,R4+'/transition',200],['n16-detach',API+'/boxes/'+BOX+'/detach',409],['n16-fill',API+'/boxes/'+BOX+'/fill',409],['n16-close',API+'/boxes/'+BOX+'/close',409],['n16-advance',API+'/boxes/'+BOX+'/advance',400]];
const ATTEMPTS=[['early-handover',409,'JOURNEY_HUB_UNITS_NOT_DISPATCHED'],['detach',409,'HUB_SHIPMENT_CLOSED'],['fill',409,'HUB_PHYSICAL_UNIT_CONTENT_FROZEN'],['close',409,'HUB_BOX_NOT_CLOSABLE'],['advance',400,'HUB_OPERATOR_TRANSITION_FORBIDDEN']].map(([label,http,code])=>({label,http,code,via:'AUTHENTICATED_API_PROBE'}));
const SHOTS=['01-buyer.png','02-cash.png','03-po.png','04-commitment.png','05-local-readiness.png','06-local-vendor.png','07-receipts.png',null,'09-packed.png','n16-frozen.png',null];
function verify(dir,p,i){
 check(i.sha===PIN.sha&&i.db_fingerprint===PIN.fp&&p.run_id===PIN.run&&p.sha===i.sha&&p.db_fingerprint===i.db_fingerprint&&p.schema==='G6_LOCAL_STOCK_V1'&&p.scenario_id==='N16'&&p.market==='KM'&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.certified===false&&p.external_effects===false&&p.full_chain_certified===false&&p.verdict==='LOCAL_N16_LOGISTICS_TECHNICAL_ONLY'&&p.next_stage===null&&!p.failure&&equal(p.order,ORDER),'LOCAL_N16_COMPLETED_SCOPE');
 const context={contract:'G6-LOCAL-CANONICAL-v2',cell_key:'N16-KM',scenario_id:'N16',market:'KM',run_id:PIN.run,sha:i.sha,db_fingerprint:i.db_fingerprint,environment:'LOCAL_TEST_ONLY',production_permitted:false};
 const state=require('./recipe-journal').inspect(path.join(dir,'journal'),context);
 check(!state.pending&&state.next_stage===null&&state.completed.length===STAGES.length&&p.steps.length===STAGES.length&&equal(state.order,{order_id:ORDER.id,order_reference:ORDER.reference}),'LOCAL_N16_COMPLETED_JOURNAL');
 for(let n=0;n<STAGES.length;n++){
  const id=STAGES[n],b=fs.readFileSync(path.join(dir,'evidence',id+'.json')),e=JSON.parse(b),s=p.steps[n],j=state.completed[n];
  check(s.id===id&&s.state==='PASS'&&j.stage_id===id&&j.evidence_sha256===s.evidence_sha256&&hash(b)===s.evidence_sha256&&e.stage_id===id&&equal(e.context,context)&&equal(e.order,ORDER)&&equal(e.proof,s.proof)&&e.external_effects===false&&e.full_chain_certified===false&&(!SHOTS[n]||hash(fs.readFileSync(path.join(dir,SHOTS[n])))===s.proof.screenshot),'LOCAL_N16_COMPLETED_EVIDENCE');
 }
 const log=fs.readFileSync(path.join(dir,'writes.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
 check(p.writes.length===WRITES.length&&log.length===WRITES.length&&WRITES.every(([key,endpoint,http],n)=>equal(p.writes[n],{key,endpoint,state:'HTTP_ACK',http})&&log[n].key===key&&log[n].endpoint===endpoint&&Number.isFinite(Date.parse(log[n].time))),'LOCAL_N16_COMPLETED_WRITE_DRIFT');
 check(p.resume_history?.length===1&&/^journey-before-resume-[a-f0-9-]{36}\.json$/.test(p.resume_history[0].archive),'LOCAL_N16_COMPLETED_RESUME_ARCHIVE');
 const old=JSON.parse(fs.readFileSync(path.join(dir,p.resume_history[0].archive),'utf8'));
 check(old.verdict==='BLOCKED'&&old.failure?.stage==='HUB_KOMBOX_DIRECT'&&old.failure.reason==='LOCAL_STOCK_UI_TIMEOUT'&&equal(old.failure,p.resume_history[0].failure)&&equal(old.order,ORDER)&&old.run_id===PIN.run&&old.sha===i.sha&&old.db_fingerprint===i.db_fingerprint&&equal(old.steps,p.steps.slice(0,8))&&equal(old.writes,p.writes.slice(0,9)),'LOCAL_N16_COMPLETED_RESUME_DRIFT');
 const overlay=p.steps[8].proof.runtime_overlay;
 check(overlay?.base_sha===i.sha&&overlay.fix_sha==='414ed7ce72d1c44c4b4e1adb1ab098738f32e74d'&&overlay.previous_fix_sha==='9c2a127c9ddcb48859795c5e98aa0f854f69d1ba'&&overlay.asset==='/dashboards/v43/hub/v42-adapter.js'&&overlay.sha256==='2531bf28c787bfc9b5ff96dee3557668381893fbe931cf0bab82cea4792c3d55'&&overlay.qr_fix?.fix_sha==='f012165cb057a840c74b7b7dd2977a2371ea06f5'&&overlay.qr_fix.sha256==='150c0a7ddc63bdb54878636bf8ccae2bd75d22b2540a5b99fbeb648fc8cd0b85'&&p.steps.slice(8).every(s=>equal(s.proof.runtime_overlay,overlay)),'LOCAL_N16_COMPLETED_OVERLAY_DRIFT');
 const b=p.steps[8].proof.boxes?.[0],r=p.steps[9].proof,o=p.steps[10].proof.oracle;
 check(p.steps[8].proof.boxes.length===1&&b.id===BOX&&b.reference===REF&&b.units===1&&equal(b.allocations,[ALLOC])&&equal(b.ordinals,[1])&&equal(p.physical.boxes,[b])&&r.box_id===BOX&&r.shipment_ref===SHIP&&equal(r.attempts,ATTEMPTS)&&equal(p.logistics_edge.attempts,ATTEMPTS)&&equal(p.logistics_edge.oracle,o)&&o.box_state==='DISPATCHED'&&o.shipment_stage==='handed_over'&&o.unit_scans===1&&o.effective===1&&o.qty===1&&o.parcel_shipped===1,'LOCAL_N16_COMPLETED_REFUSAL_DRIFT');
 return o;
}
async function prior(cache,c,i,env){
 if(c.key!=='N16-KM'||i.sha!==PIN.sha||i.db_fingerprint!==PIN.fp)return null;
 const dir=path.join(cache,'g6-local-N16-'+PIN.run),f=path.join(dir,'journey.json');
 if(!fs.existsSync(f))return null;
 const bytes=fs.readFileSync(f),p=JSON.parse(bytes);
 // Only a completed proof is imported; an interrupted run remains fenced.
 if(p.verdict!=='LOCAL_N16_LOGISTICS_TECHNICAL_ONLY')return null;
 const baseline=verify(dir,p,i),req=require('node:module').createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 db.on('error',()=>{});
 try{
  await db.connect();
  const {rows:[t]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  require('./m06-stage-checkpoint').assertLocalDbIdentity(t,await req('./services/target-identity').computeDbFingerprint(db),i.db_fingerprint);
  const {rows:[o]}=await db.query("SELECT o.reference,o.payment_status::text,o.simulation_scope,o.user_id,o.relais_id,m.code market,(SELECT count(*)::int FROM cash_collections x WHERE x.order_id=o.id) cash_count,(SELECT count(*)::int FROM cash_confirmation_controls x WHERE x.order_id=o.id AND x.state='CONFIRMED') control_count,(SELECT count(*)::int FROM refunds x WHERE x.order_id=o.id) refunds FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1",[ORDER.id]);
  check(o?.reference===ORDER.reference&&o.payment_status==='paid'&&o.simulation_scope==='G6-LOCAL'&&o.market==='KM'&&o.user_id===p.actor_scope.user_id&&o.relais_id===p.actor_scope.relais_id&&o.cash_count===1&&o.control_count===1&&o.refunds===0,'LOCAL_N16_COMPLETED_PG_ORDER');
  const {rows:links}=await db.query("SELECT e.allocation_id,a.order_id,s.label_id,u.reference,sh.reference shipment_ref FROM hub_box_effective_placements e JOIN hub_purchase_allocations a ON a.id=e.allocation_id JOIN hub_scan_label_box_scans s ON s.box_unit_id=e.box_unit_id AND s.allocation_id=e.allocation_id AND s.removed_at IS NULL JOIN hub_physical_units u ON u.id=e.box_unit_id JOIN international_shipment_hub_units h ON h.physical_unit_id=u.id JOIN international_shipments sh ON sh.id=h.shipment_id WHERE u.id=$1",[BOX]);
  check(links.length===1&&links[0].allocation_id===ALLOC&&links[0].order_id===ORDER.id&&links[0].label_id===LABEL&&links[0].reference===REF&&links[0].shipment_ref===SHIP,'LOCAL_N16_COMPLETED_PG_LINEAGE');
  await req('./scripts/recette/canonical/negative-scenarios').oracleN16(db,{orderId:ORDER.id,boxRef:REF,shipmentRef:SHIP,baseline});
  check(hash(fs.readFileSync(f))===hash(bytes),'LOCAL_N16_COMPLETED_SOURCE_CHANGED');
  return {proof:p,source:f,source_sha256:hash(bytes)};
 }finally{await db.end().catch(()=>{});}
}
module.exports={prior,verify};
