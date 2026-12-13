/** @komerce-arch-lite
 * @role g6-local-diagnostic-order-fence
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Reconcile acknowledged confirmed import prefixes before payment or physical receiving; preserve isolated failures.
 * @impact-areas recette, purchasing, logistics, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{createRequire}=require('node:module'),{isDeepStrictEqual:equal}=require('node:util');
const registry=require('./campaign-registry'),physical=require('./campaign-import-physical'),vendor=require('./campaign-import-vendor');
const check=(v,c)=>{if(!v)throw Error(c);};
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,HASH=/^[a-f0-9]{64}$/;
const STAGES=['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','HUB_VENDOR_READINESS','HUB_VENDOR_SIMULATION'];
const SHOTS=['01-buyer','02-cash','03-po','04-commitment','05-local-readiness','06-local-vendor'];
const ARCHIVE='quarantined-pre-receipt-intent.json';
const sort=x=>[...x].sort();
// Match only the exact canonical stage graph; do not infer safety from a timeout alone.
function cellFor(p){
 return registry.expand().find(c=>c.profile===p?.scenario_id&&c.market===p.market&&c.config===p.configuration&&c.module==='./campaign-local-stock'&&c.family==='IMPORT'&&equal(c.stage_ids.slice(0,STAGES.length),STAGES)&&c.stage_ids[STAGES.length]===p.failure?.stage);
}
function policy(p){
 if(p.scenario_id==='N12'&&p.failure?.stage==='N12_PAYMENT_SINGLE_VALIDATOR')return {authCount:1,requireVendor:false};
 if(p.scenario_id==='N14'&&p.failure?.stage==='N14_RECEIVING_QTY_ATTEMPTS')return {authCount:1,requireVendor:true,receiptEdge:true};
 if(!['N12','N14'].includes(p.scenario_id)&&p.failure?.stage==='HUB_RECEIVING')return {authCount:2,requireVendor:true};
 return null;
}
function validatePrefix(p,log,i){
 const cell=cellFor(p),rule=p&&policy(p);
 check(cell&&rule&&p.schema==='G6_LOCAL_STOCK_V1'&&p.sha===i.sha&&p.db_fingerprint===i.db_fingerprint&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.verdict==='BLOCKED'&&p.certified===false&&p.external_effects===false&&p.failure.reason==='LOCAL_STOCK_UI_TIMEOUT'&&UUID.test(p.run_id||'')&&UUID.test(p.order?.id||'')&&/^[A-Z0-9-]{8,64}$/.test(p.order?.reference||'')&&p.actor_scope&&['user_id','relais_id','agent_id'].every(k=>UUID.test(p.actor_scope[k]||'')),'LOCAL_DIAGNOSTIC_RECEIPT_SCOPE');
 check(p.steps?.length===STAGES.length&&p.steps.every((z,j)=>z.id===STAGES[j]&&z.state==='PASS'&&HASH.test(z.evidence_sha256||'')&&HASH.test(z.proof?.screenshot||''))&&equal(p.steps[0].proof.order,p.order)&&p.steps[0].proof.oracle?.basket_exact===true&&equal(p.steps[1].proof.oracle,{paid:true,cash_count:1,control_count:1}),'LOCAL_DIAGNOSTIC_PREFIX_PROOF');
 check(!Object.keys(p.checkpoint_refusals||{}).length,'LOCAL_DIAGNOSTIC_SIDE_EFFECTS_REQUIRE_REVIEW');
 const pos=p.steps[2].proof.pos,basket=p.basket;
 check(Array.isArray(pos)&&pos.length>0&&new Set(pos.map(x=>x.id)).size===pos.length&&Array.isArray(basket)&&basket.length>0&&basket.every(b=>b.fulfillment_source==='IMPORT'&&UUID.test(b.product_id||'')&&UUID.test(b.sku_id||'')&&UUID.test(b.supplier_id||'')&&Number.isSafeInteger(b.quantity)&&b.quantity>0)&&new Set(basket.map(b=>b.sku_id)).size===basket.length,'LOCAL_DIAGNOSTIC_PO_SCOPE');
 const lines=pos.flatMap(po=>{check(UUID.test(po.id||'')&&UUID.test(po.supplier_id||'')&&po.trigger_mode==='manual'&&Array.isArray(po.lines)&&po.lines.length>0&&equal(sort(po.line_ids),sort(po.lines.map(l=>l.id)))&&po.lines.every(l=>UUID.test(l.id||'')),'LOCAL_DIAGNOSTIC_PO_SCOPE');vendor.quoteFor(po);return po.lines;});
 check(lines.length===basket.length&&new Set(lines.map(l=>l.id)).size===lines.length&&equal(p.steps[0].proof.oracle.v2_ordinals,Array.from({length:basket.reduce((n,b)=>n+b.quantity,0)},(_,j)=>j+1)),'LOCAL_DIAGNOSTIC_BASKET_SCOPE');
 const commit=p.steps[3].proof.pos,ready=p.steps[4].proof.pos,finish=p.steps[5].proof.pos;
 check([commit,ready,finish].every(x=>Array.isArray(x)&&x.length===pos.length&&equal(sort(x.map(z=>z.po_id)),sort(pos.map(z=>z.id))))&&(rule.requireVendor?equal(p.vendor,rule.receiptEdge?{pos:finish,receiptEdge:true}:finish):p.vendor===undefined),'LOCAL_DIAGNOSTIC_VENDOR_PROOF');
 if(rule.authCount===1)check(pos.length===1&&pos[0].lines.length===1&&pos[0].lines[0].quantity===1,'LOCAL_DIAGNOSTIC_SINGLE_PO_SCOPE');
 for(const po of pos){
  const money=vendor.quoteFor(po),c=commit.find(z=>z.po_id===po.id),v=ready.find(z=>z.po_id===po.id),f=finish.find(z=>z.po_id===po.id);
  check(c.amount===money.amount&&c.currency===money.currency&&c.internal_only===true&&v.local_simulation_action_visible===true&&v.live_supplier_readiness_certified===false&&f.simulated===true&&f.external_orders===0&&f.external_payments===0&&f.live_preflight_performed===false&&f.units===po.lines.reduce((n,l)=>n+l.quantity,0)&&equal(f.money,money)&&(rule.authCount===1?f.payment_authorization_skipped===true:f.payment_authorization_skipped!==true),'LOCAL_DIAGNOSTIC_VENDOR_PROOF');
 }
 const expected=[['checkout','/api/orders',201],['cash','/api/admin/workspaces/operations/market/'+p.market+'/orders/'+p.order.reference+'/confirm-cash',200],...pos.map(()=>['prepare-po','/api/purchasing/po/prepare',201]),...pos.flatMap(po=>[['commitment','/api/purchasing/po/'+po.id+'/authorize-commitment',201],['internal-submit','/api/purchasing/po/'+po.id+'/submit',200]]),...pos.flatMap(po=>[['sim-local-sent','/api/purchasing/po/'+po.id+'/sent',200],['sim-local-confirm','/api/purchasing/po/'+po.id+'/confirm',200],...(rule.authCount===2?[['internal-payment-auth','/api/purchasing/po/'+po.id+'/authorize-payment',201]]:[])])];
 check(p.writes?.length===expected.length&&log?.length===expected.length&&expected.every(([key,endpoint,http],j)=>p.writes[j].key===key&&p.writes[j].endpoint===endpoint&&p.writes[j].state==='HTTP_ACK'&&(p.writes[j].http===http||key==='internal-submit'&&p.writes[j].http===201||key==='cash'&&p.writes[j].http===201)&&log[j].key===key&&log[j].endpoint===endpoint&&Number.isFinite(Date.parse(log[j].time))&&(j===0||Date.parse(log[j].time)>=Date.parse(log[j-1].time))),'LOCAL_DIAGNOSTIC_WRITE_UNCERTAIN');
 return {cell,pos,basket,rule};
}
function loadFiles(cache,i,markerFile,cells){
 const bytes=fs.readFileSync(markerFile),marker=JSON.parse(bytes.toString('utf8')),report=path.resolve(marker.report),dir=path.dirname(report);
 check(marker.sha===i.sha&&marker.db_fingerprint===i.db_fingerprint&&UUID.test(marker.run_id||'')&&path.dirname(dir)===cache&&/^g6-local-(?:M01|N[0-9]{2}(?:F[123])?)-[a-f0-9-]{36}$/.test(path.basename(dir))&&path.basename(report)==='journey.json','LOCAL_DIAGNOSTIC_MARKER_SCOPE');
 const b=fs.readFileSync(report),p=JSON.parse(b.toString('utf8')),log=fs.readFileSync(path.join(dir,'writes.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
 const {cell,pos,basket,rule}=validatePrefix(p,log,i),x=cells.find(x=>x.key===cell.key);
 check(dir===path.join(cache,'g6-local-'+p.scenario_id+'-'+marker.run_id)&&p.run_id===marker.run_id&&x?.status==='REVIEW_REQUIRED'&&x.reason===p.failure.reason&&x.attempts?.length>0,'LOCAL_DIAGNOSTIC_LEDGER_SCOPE');
 const context={contract:'G6-LOCAL-CANONICAL-v2',cell_key:cell.key,scenario_id:p.scenario_id,market:p.market,run_id:p.run_id,sha:i.sha,db_fingerprint:i.db_fingerprint,environment:'LOCAL_TEST_ONLY',production_permitted:false};
 const j=require('./recipe-journal').inspect(path.join(dir,'journal'),context);
 check(j.sequence===2*STAGES.length+2&&j.completed.length===STAGES.length&&j.pending?.stage_id===p.failure.stage&&equal(j.order,{order_id:p.order.id,order_reference:p.order.reference})&&equal(j.pending.order,j.order),'LOCAL_DIAGNOSTIC_JOURNAL_DRIFT');
 for(let k=0;k<STAGES.length;k++){
  const bytes=fs.readFileSync(path.join(dir,'evidence',STAGES[k]+'.json')),e=JSON.parse(bytes.toString('utf8'));
  check(j.completed[k].stage_id===STAGES[k]&&j.completed[k].evidence_sha256===p.steps[k].evidence_sha256&&hash(bytes)===p.steps[k].evidence_sha256&&equal(e.context,context)&&equal(e.order,p.order)&&equal(e.proof,p.steps[k].proof)&&e.stage_id===STAGES[k]&&e.external_effects===false&&hash(fs.readFileSync(path.join(dir,SHOTS[k]+'.png')))===p.steps[k].proof.screenshot,'LOCAL_DIAGNOSTIC_EVIDENCE_DRIFT');
 }
 return {p,pos,basket,cell,rule,dir,report,report_sha256:hash(b),lock_sha256:hash(bytes),archive:path.join(dir,ARCHIVE)};
}
async function verifyPg({env,identity,getHealth},f){
 const v=await getHealth('/health/version'),h=await getHealth('/health');
 check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&v.flags?.local_recipe_configured===true&&h.target?.db_fingerprint===identity.db_fingerprint&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment,'LOCAL_DIAGNOSTIC_TARGET_DRIFT');
 const req=createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 try{
  await db.connect();
  const q=async(s,p)=>(await db.query(s,p)).rows;
  const [target]=await q("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  require('./m06-stage-checkpoint').assertLocalDbIdentity(target,await req('./services/target-identity').computeDbFingerprint(db),identity.db_fingerprint);
  const {p,pos,basket,rule}=f,oid=p.order.id,ids=pos.map(x=>x.id);
  const rows=await q(`SELECT o.id,o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.payment_mode::text,o.simulation_scope,o.reference_v2_unit_count,m.code market,
  (SELECT count(*)::int FROM cash_collections x WHERE x.order_id=o.id) cash_count,
  (SELECT count(*)::int FROM cash_confirmation_controls x WHERE x.order_id=o.id AND x.state='CONFIRMED') control_count,
  (SELECT count(*)::int FROM refunds x WHERE x.order_id=o.id) refunds,
  (SELECT count(*)::int FROM order_reference_unit_receipts x WHERE x.order_id=o.id) receipts,
  (SELECT count(*)::int FROM hub_purchase_allocations x WHERE x.order_id=o.id) allocations,
  (SELECT count(*)::int FROM hub_physical_units x WHERE x.order_id=o.id OR x.reference=ANY($2::text[])) physical_units,
  (SELECT count(*)::int FROM hub_supplier_receipt_checks x WHERE x.purchase_order_id=ANY($3::uuid[])) checks
  FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1`,[oid,ids.flatMap(id=>['SUPPLIER_PACKAGE-'+id,'V3-SUPPLIER_PACKAGE-'+id]),ids]);
  const z=rows[0];check(rows.length===1&&z.reference===p.order.reference&&z.user_id===p.actor_scope.user_id&&z.relais_id===p.actor_scope.relais_id&&z.market===p.market&&z.status==='ordered'&&z.payment_status==='paid'&&z.payment_mode==='cash_relais'&&z.simulation_scope==='G6-LOCAL'&&Number(z.reference_v2_unit_count)===basket.reduce((n,b)=>n+b.quantity,0)&&z.cash_count===1&&z.control_count===1&&['refunds','receipts','allocations','physical_units','checks'].every(k=>z[k]===0),'LOCAL_DIAGNOSTIC_PG_ORDER_DRIFT');
  const items=await q('SELECT product_id,sku_id,quantity,fulfillment_source::text FROM order_items WHERE order_id=$1 ORDER BY id',[oid]);
  require('./campaign-import-basket').assertBasketOrder(items,basket);
  const all=await q('SELECT pl.id,pl.purchase_order_id FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE oi.order_id=$1 AND pl.cancelled_at IS NULL ORDER BY pl.id',[oid]);
  check(all.length===pos.flatMap(po=>po.lines).length&&pos.every(po=>equal(sort(all.filter(l=>l.purchase_order_id===po.id).map(l=>l.id)),sort(po.line_ids))),'LOCAL_DIAGNOSTIC_PG_PO_LINEAGE');
  const facts=[];
  for(const po of pos){
   const lines=await q(`SELECT pl.id,pl.purchase_order_id,pl.product_sku_id,pl.order_item_id,pl.quantity,pl.confirmed_quantity,pl.confirmed_unit_price,pl.confirmed_currency,pl.supplier_unit_price,pl.supplier_currency,pl.supplier_id,pl.supplier_unit_ref,oi.product_id,
    o.id order_id,o.simulation_scope,o.payment_status::text,oi.fulfillment_source::text,p.status::text po_status,
    (SELECT COALESCE(sum(v.received_quantity),0)::int FROM v_purchase_line_progress v WHERE v.line_id=pl.id) received,
    (SELECT count(*)::int FROM hub_purchase_allocations a WHERE a.purchase_line_id=pl.id) allocations,
    (SELECT count(*)::int FROM purchase_order_authorizations a WHERE a.purchase_order_id=p.id AND a.authorization_type IN ('purchase_commitment','supplier_payment')) auth_count,
    ((SELECT count(*)::int FROM supplier_execution_orders e WHERE e.purchase_order_id=p.id)+(SELECT count(*)::int FROM supplier_execution_payments e WHERE e.purchase_order_id=p.id)) external_count
    FROM purchase_lines pl JOIN purchase_orders p ON p.id=pl.purchase_order_id JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id WHERE p.id=$1 AND pl.cancelled_at IS NULL ORDER BY pl.id`,[po.id]);
   physical.planReceipt(po,p.order,lines,{authCount:rule.authCount});
   check(lines.every(l=>basket.some(b=>b.sku_id===l.product_sku_id&&b.product_id===l.product_id&&b.supplier_id===l.supplier_id&&b.supplier_unit_ref===l.supplier_unit_ref&&Number(l.supplier_unit_price)===b.supplier_unit_price&&l.supplier_currency===b.supplier_currency)),'LOCAL_DIAGNOSTIC_PG_QUOTE_DRIFT');
   const heads=await q('SELECT id,supplier_id,status::text,trigger_mode,sent_at,sent_channel,sent_note,supplier_order_id FROM purchase_orders WHERE id=$1',[po.id]),hd=heads[0];
   check(heads.length===1&&hd.supplier_id===po.supplier_id&&hd.status==='confirmed'&&hd.trigger_mode==='manual'&&hd.sent_at&&hd.sent_channel==='other'&&hd.supplier_order_id==='SIM-LOCAL-'+po.id&&hd.sent_note?.startsWith('[SIMULATED / LOCAL ONLY]'),'LOCAL_DIAGNOSTIC_PG_VENDOR_DRIFT');
   const auth=await q('SELECT authorization_type,amount,currency,proof_ref,decided_by FROM purchase_order_authorizations WHERE purchase_order_id=$1 ORDER BY authorization_type',[po.id]),money=vendor.quoteFor(po);
   check(auth.length===rule.authCount&&(rule.authCount===1?['purchase_commitment']:['purchase_commitment','supplier_payment']).every(type=>auth.some(a=>a.authorization_type===type&&Number(a.amount)===money.amount&&a.currency===money.currency&&a.proof_ref===(type==='purchase_commitment'?'SIM-LOCAL-COMMIT-':'SIM-LOCAL-PAY-AUTH-')+po.id&&UUID.test(a.decided_by||'')))&&new Set(auth.map(a=>a.decided_by)).size===1,'LOCAL_DIAGNOSTIC_PG_AUTH_DRIFT');
   const exec=await q('SELECT purchase_line_id,quantity,amount,currency,proof_ref,recorded_by FROM manual_purchase_executions WHERE purchase_order_id=$1 ORDER BY purchase_line_id',[po.id]);
   check(exec.length===po.lines.length&&po.lines.every(l=>exec.some(e=>e.purchase_line_id===l.id&&Number(e.quantity)===l.quantity&&Math.abs(Number(e.amount)-l.quantity*l.unit_price)<0.0001&&e.currency===l.currency&&e.proof_ref==='SIM-LOCAL-ACHAT-'+po.id&&e.recorded_by===auth[0].decided_by)),'LOCAL_DIAGNOSTIC_PG_EXECUTION_DRIFT');
   if(rule.authCount===1)await req('./scripts/recette/canonical/negative-scenarios').oracleN12(db,{orderId:oid,poId:po.id,commitmentProof:'SIM-LOCAL-COMMIT-'+po.id});
   facts.push({head:hd,lines,auth,exec});
  }
  return hash(JSON.stringify({order:z,items,all,pos:facts}));
 }finally{await db.end().catch(()=>{});}
}
async function verifyFile(args,file,cells){
 let artifact=args.identity;
 if(args.artifactIdentity&&read(file).sha===args.artifactIdentity.sha){const migration=require('./campaign-revision-migration');check(migration.applies(args.identity)&&args.artifactIdentity.sha===migration.OLD&&args.artifactIdentity.db_fingerprint===args.identity.db_fingerprint,'LOCAL_DIAGNOSTIC_HISTORICAL_SCOPE');artifact=args.artifactIdentity;}
 const f=loadFiles(args.env.KOMERCE_RECIPE_CACHE,artifact,file,cells),pg_sha256=await verifyPg(args,f);
 return {status:'ORDER_QUARANTINED_NOT_PASSED',cell:f.cell.key,run_id:f.p.run_id,order:f.p.order,report:f.report,archive:f.archive,report_sha256:f.report_sha256,lock_sha256:f.lock_sha256,pg_sha256,completed:STAGES,failed_stage:f.p.failure.stage,external_effects:false};
}
async function collect(args,cells){
 const cache=args.env.KOMERCE_RECIPE_CACHE;
 const files=fs.readdirSync(cache,{withFileTypes:true}).filter(x=>x.isDirectory()&&/^g6-local-(?:M01|N[0-9]{2}(?:F[123])?)-[a-f0-9-]{36}$/.test(x.name)).map(x=>path.join(cache,x.name,ARCHIVE)).filter(f=>fs.existsSync(f));
 const out=[];for(const f of files)out.push(await verifyFile(args,f,cells));
 check(new Set(out.map(x=>x.cell)).size===out.length&&new Set(out.map(x=>x.order.id)).size===out.length,'LOCAL_DIAGNOSTIC_DUPLICATE_QUARANTINE');return out;
}
async function isolate(args,cells){
 const cache=args.env.KOMERCE_RECIPE_CACHE,lock=path.join(cache,'g6-local-M02-pending-'+args.identity.db_fingerprint+'.json');
 if(!fs.existsSync(lock))return null;
 const f=loadFiles(cache,args.identity,lock,cells);
 check(!fs.existsSync(f.archive),'LOCAL_DIAGNOSTIC_ARCHIVE_EXISTS');
 const pg=await verifyPg(args,f);
 check(hash(fs.readFileSync(lock))===f.lock_sha256&&hash(fs.readFileSync(f.report))===f.report_sha256,'LOCAL_DIAGNOSTIC_ARTIFACT_CHANGED');
 fs.renameSync(lock,f.archive);
 const proof=await verifyFile(args,f.archive,cells);check(proof.pg_sha256===pg,'LOCAL_DIAGNOSTIC_PG_CHANGED');return proof;
}
module.exports={validatePrefix,collect,isolate,verifyFile};
