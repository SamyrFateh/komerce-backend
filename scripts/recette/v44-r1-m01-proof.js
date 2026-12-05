/** @komerce-arch-lite
 * @role v44-r1-m01-native-proof
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Read-only fixture qualification, then owner-pinned native M01 Hub continuation only.
 * @db-write none
 * @impact-areas hub, staging-only
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const {spawnSync,execFileSync}=require('node:child_process');
const db=require('../../db'),{confirmTarget}=require('./target-guard');
const {attestHealthVersion}=require('./canonical/health-read-only-retry');
const {effectiveRail}=require('../../services/hub-combox-destination-guard');
const env=process.env,BASE='https://komerce-backend-production.up.railway.app';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,SHA=/^[a-f0-9]{40}$/;
const OUT=path.resolve('test-results/v44-r1-proof');
const report={schema:'komerce-v44-r1-proof/1',verdict:'BLOCKED',stages:[],production_permitted:false,db_write:false,external_effects:false};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n');};
const check=(x,c)=>{if(!x)throw Error(c);};
const allowed=new Set([
 '.github/workflows/staging-v44-r1-proof.yml','docs/recette/v44/STATUS.md',
 'scripts/recette/v44-r1-m01-proof.js','scripts/recette/g6-hub-receiving-chromium.js',
 'scripts/recette/v44-r1-browser-controls.js','scripts/recette/v44-r1-isolated-preflight.js',
 'scripts/recette/g6-hub-kombox-direct-chromium.js','scripts/recette/g6-hub-shipment-chromium.js',
 'scripts/recette/canonical/real-buyer-cash-adapters.js',
 'tests/staging-clicks/g6-p3-kuyiyuk.spec.js',
 'scripts/recette/v44-r1-resume-kzsjs56.js',
 '.github/workflows/staging-v44-r1-resume-kzsjs56.yml',
 'scripts/recette/g6-hub-commitment-chromium.js'
]);
// One immutable receipt proof, actually acquired by native Chromium in run 47526454187.
// No new receipt can be issued in this continuation mode.
const RECEIVED=Object.freeze({
 run:47526454187,artifact:15934968560,sha:'006d24ec6653ac16edaf65821dee3456c849964f',
 db:'8acbf99fef010c23eac7d252',order:'7051eb1c-1949-497e-85df-ad5e00b5dbc4',
 po:'030d87e1-ff8d-499d-9242-1def598a659c',line:'d9017034-3702-4c60-8c68-e26306e587c9',
 sku:'58fad274-8c09-4055-8a04-1e4eebd389ec',ref:'KZSJS56',
 unit:'81f6a8e7-34f5-4897-8cc6-b252f596e2f9',allocation:'71d47f7e-96a8-4d3a-9b6a-a9e6e1111aae',
 parcel:'6fcc6121-5f36-4604-afcb-26c31264e372',
 files:{
  'g6-hub-receiving/report.json':'27260b084dfb5c0a9991ab44c5e2d9e2023979a3336bdefaf33d60a2725063bc',
  'g6-hub-receiving-readback/report.json':'0181f68d0932ba275e96396ad36b647474471bebb5e7a0269e222bdd141dcb09',
  'g6-hub-kombox-direct/report.json':'157c3d1cade5abf01f12e8d444c6f7690abf611ff8895e981189bdf65a664b70',
 },
});
const CREATED=Object.freeze({run:47543273753,artifact:15942542358,sha:'0916fed29670894b79348263ea776a11cf0396fe',
 checkout:'1090a776d5f9bc1d7e50c912fc6972e02b323106',id:'9056224a-b533-4246-8cb6-20cf9a5274b2',ref:'KOM-BOX-F3CC53A186D8D7573E',
 files:{'g6-hub-kombox-direct/report.json':'ebec179188e0ca6b3b3e5ecbfc2d2bc3b2b9b9037d16d9668d32dc1648a11de2',
 'v44-r1-proof/report.json':'85fde11012491a28f9ac6ad5dfa5aa2db3ef76c67f6fca6bb6e927ceb2d3d5d9'}});
function importCreation(){
 const p=CREATED,r=RECEIVED;
 const read=name=>{
  const bytes=fs.readFileSync(path.resolve('test-results/v44-r1-created-import',name));
  check(createHash('sha256').update(bytes).digest('hex')===p.files[name],'V44_R1_CREATED_BYTES_CHANGED');
  const data=JSON.parse(bytes);
  check(data.sha===p.sha&&data.db_fingerprint===r.db&&data.production_permitted===false&&data.verdict==='BLOCKED','V44_R1_CREATED_PROVENANCE');
  return data;
 };
 const b=read('g6-hub-kombox-direct/report.json'),parent=read('v44-r1-proof/report.json');
 check(b.order_id===r.order&&b.po_id===r.po&&b.reference===r.ref&&b.box_id===p.id&&b.box_ref===p.ref&&b.allocation_id===r.allocation&&b.parcel_id===r.parcel&&
  b.ui_generation==='v44-r0'&&b.workshop?.relay==='IT01'&&b.workshop?.rail==='SEA_STANDARD'&&b.events?.length===1&&b.events[0].key==='create-combox'&&b.events[0].http===201&&
  b.external_supplier_calls===0&&b.external_payment_executed===false&&b.error?.includes('at printLabels')&&
  parent.checkout===p.checkout&&parent.mode==='resume-received'&&parent.fixture?.order_id===r.order&&parent.fixture?.po_id===r.po&&
  parent.imported_receipt?.artifact_id===r.artifact&&parent.relay_repair?.state==='VERIFIED'&&parent.relay_repair.code==='IT01'&&
  parent.workshop_readback?.receipt_unit_id===r.unit&&parent.workshop_readback?.effective_transport_rail==='SEA_STANDARD'&&
  parent.error==='V44_R1_STAGE_BLOCKED_HUB_KOMBOX_DIRECT','V44_R1_CREATED_CHECKPOINT_INVALID');
 return {source_run:p.run,artifact_id:p.artifact,source_sha:p.sha,box_id:p.id,box_ref:p.ref,files:p.files};
}
const LABELLED=Object.freeze({run:47558103265,artifact:15948821146,sha:'c990826fcfc0036d94cc56f92a68c823e5ac903b',alias:'ZTLE32R2',
 files:{'g6-hub-kombox-direct/report.json':'90ca433650d93f3ad20fa20bae686b1567aa08b21d2b6e20595af468d40cc909',
 'v44-r1-proof/report.json':'f148d9986f1eef74b3504d467c158d9ca9d370785c382c6bab4c9e357c651c50'}});
function importLabel(){
 const p=LABELLED,r=RECEIVED,c=CREATED;
 const read=name=>{
  const bytes=fs.readFileSync(path.resolve('test-results/v44-r1-labelled-import',name));
  check(createHash('sha256').update(bytes).digest('hex')===p.files[name],'V44_R1_LABELLED_BYTES_CHANGED');
  const data=JSON.parse(bytes);
  check(data.sha===p.sha&&data.db_fingerprint===r.db&&data.production_permitted===false&&data.verdict==='BLOCKED','V44_R1_LABELLED_PROVENANCE');
  return data;
 };
 const b=read('g6-hub-kombox-direct/report.json'),parent=read('v44-r1-proof/report.json');
 check(b.order_id===r.order&&b.po_id===r.po&&b.reference===r.ref&&b.box_id===c.id&&b.box_ref===c.ref&&b.allocation_id===r.allocation&&b.parcel_id===r.parcel&&
  b.ui_generation==='v44-r0'&&b.workshop?.relay==='IT01'&&b.workshop?.rail==='SEA_STANDARD'&&b.events?.length===3&&
  b.events[0].key==='print-combox-at-creation'&&b.events[0].http===200&&b.events[0].ticket_count===1&&
  b.events[1].key==='issue-article-labels-71d47f7e'&&b.events[1].http===201&&
  b.events[2].key==='print-article-labels-71d47f7e'&&b.events[2].http===200&&b.events[2].ticket_count===1&&
  b.imported_creation?.api_pg_reconciled===true&&b.external_supplier_calls===0&&b.external_payment_executed===false&&
  b.error?.includes('hub-review-tab')&&b.error?.includes('at async nativePack')&&
  parent.checkout===p.sha&&parent.mode==='resume-created'&&parent.fixture?.order_id===r.order&&parent.fixture?.po_id===r.po&&
  parent.imported_receipt?.artifact_id===r.artifact&&parent.imported_creation?.artifact_id===c.artifact&&
  parent.error==='V44_R1_STAGE_BLOCKED_HUB_KOMBOX_DIRECT','V44_R1_LABELLED_CHECKPOINT_INVALID');
 return {source_run:p.run,artifact_id:p.artifact,source_sha:p.sha,box_id:c.id,allocation_id:r.allocation,files:p.files};
}
function importReceipt(orderId,poId,fingerprint){
 const p=RECEIVED;
 check(orderId===p.order&&poId===p.po&&fingerprint===p.db,'V44_R1_RECEIVED_SCOPE');
 const read=name=>{
  const bytes=fs.readFileSync(path.resolve('test-results/v44-r1-import',name));
  check(createHash('sha256').update(bytes).digest('hex')===p.files[name],'V44_R1_RECEIVED_BYTES_CHANGED');
  const data=JSON.parse(bytes);
  check(data.order_id===p.order&&data.po_id===p.po&&data.reference===p.ref&&data.sha===p.sha&&
    data.db_fingerprint===p.db&&data.external_supplier_calls===0&&data.external_payment_executed===false,'V44_R1_RECEIVED_PROVENANCE');
  return data;
 };
 const receipt=read('g6-hub-receiving/report.json');
 const previous=read('g6-hub-receiving-readback/report.json');
 const stopped=read('g6-hub-kombox-direct/report.json');
 check(receipt.verdict==='G6_HUB_RECEIPT_SIMULATED_CHROMIUM_PASS_NOT_KOM_BOX_GO'&&receipt.ui_generation==='v44-r0'&&
  receipt.physical_receipt_certified===true&&receipt.receipt?.http===201&&receipt.receipt.unit_id===p.unit&&
  receipt.api_readback?.remaining===0&&receipt.pg_readback?.purchase_line_id===p.line&&receipt.pg_readback?.unit_id===p.unit&&
  previous.verdict==='G6_HUB_RECEIPT_SIMULATED_CHROMIUM_HISTORICAL_UI_PG_READBACK_PASS'&&previous.readback?.placements?.[0]?.id===p.unit&&
  stopped.verdict==='BLOCKED'&&stopped.error?.includes('G6_KOMBOX_V44_WORKSHOP_NOT_PROJECTED')&&stopped.box_id===null&&
  stopped.allocation_id===p.allocation&&stopped.parcel_id===p.parcel&&stopped.events?.length===0,'V44_R1_RECEIVED_CHECKPOINT_INVALID');
 return receipt;
}
async function reconcileReceived(labelled=false){
 const p=RECEIVED;
 // Exact active receipt, no previous packing or labels, same parcel and line.
 const {rows}=await db.query(`SELECT a.id allocation_id,u.id receipt_id,pl.id line_id,oi.id order_item_id,
  o.relais_id,rl.short_code relais_code,rl.is_active relay_active,oi.requested_transport_rail,
  (SELECT count(*)::int FROM hub_purchase_allocations a2 WHERE a2.order_id=o.id) allocation_count,
  (SELECT count(*)::int FROM hub_physical_unit_placements pp WHERE pp.allocation_id=a.id AND pp.removed_at IS NULL) active_placements,
  (SELECT count(*)::int FROM hub_scan_labels l WHERE l.allocation_id=a.id) labels,
  (SELECT count(*)::int FROM hub_box_effective_placements e WHERE e.allocation_id=a.id) boxed,
  (SELECT count(*)::int FROM parcels x WHERE x.order_id=o.id AND x.status<>'cancelled') parcel_count,
  (SELECT count(*)::int FROM parcels x JOIN parcel_items pi ON pi.parcel_id=x.id WHERE x.id=$5 AND x.order_id=o.id AND pi.order_item_id=oi.id AND x.status='preparation') target_parcel,
  (SELECT count(*)::int FROM hub_physical_units b WHERE b.order_id=o.id AND b.unit_type='HANDLING_UNIT') bags
  FROM hub_purchase_allocations a JOIN orders o ON o.id=a.order_id
  JOIN markets m ON m.id=o.market_id JOIN order_items oi ON oi.id=a.order_item_id
  JOIN purchase_lines pl ON pl.id=a.purchase_line_id JOIN purchase_orders po ON po.id=a.purchase_order_id
  JOIN hub_physical_unit_placements h ON h.allocation_id=a.id AND h.removed_at IS NULL
  JOIN hub_physical_units u ON u.id=h.physical_unit_id
  LEFT JOIN relais rl ON rl.id=o.relais_id AND rl.market_id=o.market_id
  WHERE o.id=$1 AND po.id=$2 AND a.id=$3 AND u.id=$4 AND m.code='KM' AND a.market_id=o.market_id
  AND oi.order_id=o.id AND pl.order_item_id=oi.id AND pl.purchase_order_id=po.id AND pl.cancelled_at IS NULL
  AND o.reference='KZSJS56' AND o.simulation_scope='G6-BUYER' AND o.payment_status='paid'
  AND o.status='preparation' AND po.status='hub_received' AND pl.quantity=1 AND pl.confirmed_quantity=1
  AND oi.quantity=1 AND oi.fulfillment_source='IMPORT' AND pl.product_sku_id=$6
  AND a.quantity=1 AND h.quantity=1 AND h.operation_type='RECEIVE' AND h.evidence_method='MANUAL'
  AND h.evidence_ref='[SIMULATED / STAGING ONLY] G6-M01-RECEPTION-KZSJS56'
  AND u.state='RECEIVED' AND u.unit_type='SUPPLIER_PACKAGE' AND u.reference='SUPPLIER_PACKAGE-'||po.id::text`,
  [p.order,p.po,p.allocation,p.unit,p.parcel,p.sku]);
 check(rows.length===1&&rows[0].line_id===p.line&&rows[0].allocation_count===1&&rows[0].active_placements===1&&
  rows[0].labels===(labelled?1:0)&&rows[0].boxed===0&&rows[0].parcel_count===1&&rows[0].target_parcel===1&&rows[0].bags===0,
  'V44_R1_RECEIVED_ALREADY_ADVANCED_OR_AMBIGUOUS');
 if(labelled){
  const labels=(await db.query("SELECT short_alias,qr_value,target_type FROM hub_scan_labels WHERE allocation_id=$1",[p.allocation])).rows;
  check(labels.length===1&&labels[0].target_type==='ARTICLE'&&labels[0].short_alias===LABELLED.alias&&/^KQ1_[A-F0-9]{32}$/.test(labels[0].qr_value||''),'V44_R1_LABELLED_PG_IDENTITY');
 }
 report.workshop_readback={relais_id:rows[0].relais_id,relais_code:rows[0].relais_code,
  relay_active:rows[0].relay_active,requested_transport_rail:rows[0].requested_transport_rail,
  effective_transport_rail:effectiveRail(rows[0].requested_transport_rail),
  allocation_id:p.allocation,receipt_unit_id:p.unit,parcel_id:p.parcel};
 save();
 return rows[0];
}
// One explicitly authorized recovery command on the relay already bound to M01.
// The SQL connection remains read-only. Authentication and the prepared writer are canonical.
async function repairReceivedRelay(workshop,sha){
 const relay='c75ab380-23c4-46a1-9104-8d22456580e6';
 check(field('repair_relay_id')===relay&&workshop.relais_id===relay&&workshop.relay_active===true&&
  ['SEA_STANDARD','AIR_EXPRESS'].includes(report.workshop_readback.effective_transport_rail),'V44_R1_RELAY_REPAIR_SCOPE');
 if(workshop.relais_code){
  check(/^[A-Z0-9_-]+$/i.test(workshop.relais_code),'V44_R1_RELAY_CODE_INVALID');
  report.relay_repair={state:'ALREADY_PRESENT',relay_id:relay,code:workshop.relais_code};save();return workshop;
 }
 check(workshop.relais_code===null,'V44_R1_RELAY_REPAIR_NOT_NULL');
 check(env.E2E_MARKET_OPERATOR_KM_EMAIL&&env.E2E_MARKET_OPERATOR_KM_PASSWORD,'V44_R1_KM_OPERATOR_REQUIRED');
 await attestHealthVersion({fetchImpl:fetch,url:BASE+'/health/version',expectedSha:sha});
 const api=await require('playwright').request.newContext({baseURL:BASE,extraHTTPHeaders:{origin:BASE},maxRedirects:0});
 const root='/api/market-delegation/markets/KM/network/relais';
 const correlation=require('node:crypto').randomUUID();
 try{
  const login=await api.post('/api/auth/login',{data:{email:env.E2E_MARKET_OPERATOR_KM_EMAIL,password:env.E2E_MARKET_OPERATOR_KM_PASSWORD}});
  check(login.status()===200,'V44_R1_KM_OPERATOR_LOGIN');
  const meRes=await api.get('/api/auth/me');
  check(meRes.status()===200,'V44_R1_KM_OPERATOR_ME');
  const me=await meRes.json();
  check(me.role==='market_operator'&&UUID.test(me.id),'V44_R1_KM_OPERATOR_ROLE');
  const read=await api.get(root,{headers:{'x-delegation-actor':me.id}});
  check(read.status()===200,'V44_R1_KM_NETWORK_READ');
  const network=await read.json(),matches=(network.relais||[]).filter(r=>r.id===relay);
  check(network.market?.code==='KM'&&UUID.test(network.assignment_id)&&
   ['network.read','network.update'].every(c=>network.actor_capabilities?.includes(c))&&matches.length===1&&
   matches[0].is_active===true&&matches[0].short_code===null,'V44_R1_KM_NETWORK_SCOPE');
  const fresh=await reconcileReceived();
  check(fresh.relais_id===relay&&fresh.relais_code===null&&fresh.relay_active===true,'V44_R1_RELAY_REPAIR_RACE');
  const headers={'x-delegation-actor':me.id,'x-delegation-assignment':network.assignment_id,'x-correlation-id':correlation};
  report.relay_repair={state:'PREPARED',relay_id:relay,correlation_id:correlation,actor_id:me.id,assignment_id:network.assignment_id};save();
  // Never suspend or recreate the relay. A single prepared activate repairs its missing code.
  const mutation=await api.post(root+'/'+relay+'/activate',{headers,data:{}});
  report.relay_repair.http=mutation.status();save();
  check(mutation.status()===200,'V44_R1_RELAY_REPAIR_HTTP');
  const result=await mutation.json(),code=result.relais?.short_code;
  check(result.success===true&&result.relais?.id===relay&&result.relais.is_active===true&&/^[A-Z0-9_-]+$/i.test(code||''),'V44_R1_RELAY_REPAIR_RESPONSE');
  const recovery=await api.get(root,{headers:{...headers,'x-recovery-network-operation':'relay_activate','x-recovery-network-target':relay}});
  check(recovery.status()===200,'V44_R1_RELAY_RECOVERY_HTTP');
  const fact=(await recovery.json()).network_recovery;
  check(fact?.state==='COMMITTED'&&fact.actor_id===me.id&&fact.assignment_id===network.assignment_id&&fact.correlation_id===correlation&&
   fact.operation==='relay_activate'&&fact.target_id===relay&&fact.object_id===relay,'V44_R1_RELAY_RECOVERY_FACT');
  const reread=await api.get(root,{headers:{'x-delegation-actor':me.id}});
  check(reread.status()===200,'V44_R1_RELAY_READBACK_HTTP');
  const afterNetwork=await reread.json(),afterRows=(afterNetwork.relais||[]).filter(r=>r.id===relay);
  check(afterNetwork.market?.code==='KM'&&afterNetwork.assignment_id===network.assignment_id&&afterRows.length===1&&afterRows[0].short_code===code&&afterRows[0].is_active===true,'V44_R1_RELAY_API_READBACK');
  const after=await reconcileReceived();
  check(after.relais_id===relay&&after.relais_code===code&&after.relay_active===true&&
    after.requested_transport_rail===workshop.requested_transport_rail,'V44_R1_RELAY_PG_READBACK');
  report.relay_repair={...report.relay_repair,state:'VERIFIED',code,api_readback:true,pg_readback:true,recovery:true};save();
  await attestHealthVersion({fetchImpl:fetch,url:BASE+'/health/version',expectedSha:sha});
  return after;
 }finally{await api.dispose();}
}
function field(name){
 const re=new RegExp('^'+name+':[ \\t]*([^\\r\\n]+)[ \\t]*$','gm'),matches=[...String(env.G6_V44_ISSUE_BODY||'').matchAll(re)];
 check(matches.length===1,'V44_R1_ISSUE_FIELD_'+name);
 return matches[0][1].trim();
}
async function qualify(){
 const {rows}=await db.query(
 "SELECT o.id order_id,o.reference,po.id po_id,pl.id line_id,pl.product_sku_id "+
 "FROM orders o JOIN markets m ON m.id=o.market_id JOIN order_items oi ON oi.order_id=o.id "+
 "JOIN purchase_lines pl ON pl.order_item_id=oi.id AND pl.cancelled_at IS NULL "+
 "JOIN purchase_orders po ON po.id=pl.purchase_order_id JOIN v_purchase_line_progress v ON v.line_id=pl.id "+
 "WHERE m.code='KM' AND po.market_id=o.market_id AND o.simulation_scope='G6-BUYER' AND o.payment_status='paid' "+
 "AND oi.fulfillment_source='IMPORT' AND oi.quantity=1 AND pl.quantity=1 AND pl.confirmed_quantity=1 "+
 "AND po.status='confirmed' AND po.sent_note LIKE '[SIMULATED / STAGING ONLY]%' AND po.supplier_order_id='SIM-STAGING-'||po.id::text "+
 "AND NOT v.cancelled AND v.effective_quantity=1 AND v.received_quantity=0 AND pl.product_sku_id IS NOT NULL "+
 "AND (SELECT count(*) FROM order_items i WHERE i.order_id=o.id)=1 "+
 "AND (SELECT count(*) FROM purchase_lines l WHERE l.purchase_order_id=po.id AND l.cancelled_at IS NULL)=1 "+
 "AND (SELECT count(*) FROM purchase_lines l WHERE l.order_item_id=oi.id AND l.cancelled_at IS NULL)=1 "+
 "AND (SELECT count(*) FROM manual_purchase_executions e WHERE e.purchase_order_id=po.id)=1 "+
 "AND (SELECT count(*) FROM purchase_order_authorizations a WHERE a.purchase_order_id=po.id AND a.authorization_type='purchase_commitment')=1 "+
 "AND NOT EXISTS (SELECT 1 FROM purchase_order_authorizations a WHERE a.purchase_order_id=po.id AND a.authorization_type='supplier_payment') "+
 "AND NOT EXISTS (SELECT 1 FROM hub_purchase_allocations a WHERE a.order_id=o.id) "+
 "AND NOT EXISTS (SELECT 1 FROM hub_physical_units u WHERE u.reference='SUPPLIER_PACKAGE-'||po.id::text) "+
 "ORDER BY o.id LIMIT 101");
 return rows.filter(x=>UUID.test(x.order_id)&&UUID.test(x.po_id)&&UUID.test(x.line_id)&&UUID.test(x.product_sku_id)&&/^[A-Z0-9][A-Z0-9-]{5,63}$/.test(x.reference));
}
function execute(script,phase,dir,child,expected){
 const filename=path.resolve('test-results',dir,'report.json');
 check(!fs.existsSync(filename),'V44_R1_REPORT_ALREADY_PRESENT_'+phase);
 const r=spawnSync(process.execPath,[path.join(__dirname,script)],{env:{...env,...child,G6_CANONICAL_PHASE:phase},stdio:'inherit',timeout:10*60*1000});
 let proof;try{proof=JSON.parse(fs.readFileSync(filename,'utf8'));}catch(_){}
 report.stages.push({phase,report:dir+'/report.json',verdict:proof?.verdict||'BLOCKED',exit_code:r.status});save();
 check(!r.error&&r.status===0&&proof?.verdict===expected&&proof.sha===child.E2E_EXPECTED_DEPLOY_SHA&&proof.db_fingerprint===child.G6_CANONICAL_DB_FINGERPRINT&&proof.po_id===child.G6_CANONICAL_PO_ID&&proof.order_id===child.G6_CANONICAL_ORDER_ID,'V44_R1_STAGE_BLOCKED_'+phase);
 return proof;
}
async function main(){
 save();
 check(env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.NODE_ENV==='test'&&env.KOMERCE_ENV==='staging'&&env.KOMERCE_TARGET_ENV==='staging'&&env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&env.STAGING_BASE_URL===BASE&&String(env.PGOPTIONS).includes('default_transaction_read_only=on'),'V44_R1_OWNER_STAGING_GUARD');
 const mode=field('mode'),sha=field('runtime_sha');
 check(['census','execute','resume-received','resume-created','resume-labelled'].includes(mode)&&SHA.test(sha),'V44_R1_INPUT_INVALID');
 const labelled=mode==='resume-labelled',created=mode==='resume-created'||labelled;
 const resume=mode==='resume-received'||created;
 const checkout=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 execFileSync('git',['merge-base','--is-ancestor',sha,checkout]);
 const changes=execFileSync('git',['diff','--name-only',sha,checkout],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
 check(changes.every(x=>allowed.has(x)),'V44_R1_RUNTIME_DIFF_NOT_PROOF_ONLY');
 await attestHealthVersion({fetchImpl:fetch,url:BASE+'/health/version',expectedSha:sha});
 const target=await confirmTarget({db,env});
 check(target.confirmed&&!!target.fingerprint,'V44_R1_DB_TARGET');
 const readOnly=await db.query('SHOW default_transaction_read_only');
 check(readOnly.rows[0]?.default_transaction_read_only==='on','V44_R1_SQL_NOT_READ_ONLY');
 report.sha=sha;report.checkout=checkout;report.db_fingerprint=target.fingerprint;report.mode=mode;save();
 let candidates;
 if(!resume){
  candidates=await qualify();
  check(candidates.length<=100,'V44_R1_CENSUS_TOO_BROAD');
  if(mode==='census'){report.candidates=candidates;report.verdict='V44_R1_CENSUS_READ_ONLY';save();return;}
 }
 const orderId=field('order_id'),poId=field('po_id');
 check(UUID.test(orderId)&&UUID.test(poId),'V44_R1_FIXTURE_ID_INVALID');
 let receipt,workshop,fixture;
 if(resume){
  receipt=importReceipt(orderId,poId,target.fingerprint);
  fixture={order_id:RECEIVED.order,po_id:RECEIVED.po,reference:RECEIVED.ref,line_id:RECEIVED.line,product_sku_id:RECEIVED.sku};
  report.imported_receipt={source_run:RECEIVED.run,artifact_id:RECEIVED.artifact,source_sha:RECEIVED.sha,
    files:RECEIVED.files,unit_id:RECEIVED.unit,verdict:receipt.verdict};
  workshop=await reconcileReceived(labelled);
  if(created){
   check(field('box_id')===CREATED.id&&field('box_ref')===CREATED.ref&&workshop.relais_code==='IT01'&&
    workshop.relais_id==='c75ab380-23c4-46a1-9104-8d22456580e6'&&workshop.relay_active===true&&
    report.workshop_readback.effective_transport_rail==='SEA_STANDARD','V44_R1_CREATED_SCOPE');
   report.imported_creation=importCreation();
   if(labelled)report.imported_label=importLabel();save();
  }else if(!workshop.relais_code)workshop=await repairReceivedRelay(workshop,sha);
 }else{
  const matches=candidates.filter(x=>x.order_id===orderId&&x.po_id===poId);
  check(matches.length===1,'V44_R1_FIXTURE_NOT_QUALIFIED_OR_ALREADY_ADVANCED');
  fixture=matches[0];
 }
 report.fixture=fixture;save();
 const child={G6_V44_R1_ONLY:'1',G6_DYNAMIC_FRESH_ORDER:'1',G6_CANONICAL_SCENARIO:'M01',G6_TARGET_MARKET:'KM',
  G6_CANONICAL_ORDER_ID:orderId,G6_CANONICAL_PO_ID:poId,G6_CANONICAL_ORDER_REFERENCE:fixture.reference,
  G6_CANONICAL_DB_FINGERPRINT:target.fingerprint,E2E_EXPECTED_DEPLOY_SHA:sha,
  G6_V44_RESUME_CREATED:created?'1':'0',G6_V44_RESUME_LABELLED:labelled?'1':'0',...(created?{G6_CANONICAL_BOX_ID:CREATED.id,G6_CANONICAL_BOX_REF:CREATED.ref}:{})};
 if(!resume)receipt=execute('g6-hub-receiving-chromium.js','HUB_RECEIVING','g6-hub-receiving',child,'G6_HUB_RECEIPT_SIMULATED_CHROMIUM_PASS_NOT_KOM_BOX_GO');
 check(receipt.ui_generation==='v44-r0'&&receipt.pg_readback?.purchase_line_id===fixture.line_id&&receipt.api_readback?.purchase_order_id===poId,'V44_R1_RECEIPT_NOT_NATIVE');
 const independent=execute('g6-hub-receiving-readback.js','HUB_RECEIVING_READBACK','g6-hub-receiving-readback',{...child,G6_CANONICAL_RECEIPT_REFERENCE:receipt.receipt.reference},'G6_HUB_RECEIPT_SIMULATED_CHROMIUM_HISTORICAL_UI_PG_READBACK_PASS');
 check(independent.readback?.placements?.[0]?.id===receipt.pg_readback.unit_id,'V44_R1_RECEIPT_READBACK_UUID');
 if(resume){
  // Use the same canonical packing rule as the server; never change the client's request.
  check(workshop.relay_active===true&&/^[A-Z0-9_-]+$/i.test(workshop.relais_code||'')&&
    ['SEA_STANDARD','AIR_EXPRESS'].includes(report.workshop_readback.effective_transport_rail),'V44_R1_RECEIVED_WORKSHOP_DATA_MISSING');
 }
 const box=execute('g6-hub-kombox-direct-chromium.js','HUB_KOMBOX_DIRECT','g6-hub-kombox-direct',child,'G6_HUB_KOMBOX_DIRECT_CHROMIUM_PG_PASS');
 check(box.ui_generation==='v44-r0'&&UUID.test(box.box_id)&&UUID.test(box.parcel_id)&&UUID.test(box.allocation_id)&&box.api_readback?.box_id===box.box_id,'V44_R1_KOMBOX_NOT_NATIVE');
 if(created)check(box.box_id===CREATED.id&&box.box_ref===CREATED.ref&&box.imported_creation?.api_pg_reconciled===true&&!box.events?.some(e=>e.key==='create-combox'),'V44_R1_CREATED_REPLAY');
 if(labelled)check(box.imported_label?.api_pg_reconciled===true&&!box.events?.some(e=>e.key.startsWith('issue-article-labels')),'V44_R1_LABELLED_REPLAY');
 const shipment=execute('g6-hub-shipment-chromium.js','HUB_SHIPMENT','g6-hub-shipment',{...child,G6_CANONICAL_BOX_ID:box.box_id,G6_CANONICAL_BOX_REF:box.box_ref,G6_CANONICAL_PARCEL_ID:box.parcel_id,G6_CANONICAL_ALLOCATION_ID:box.allocation_id},'G6_V44_R1_HUB_DEPARTURE_CHROMIUM_PG_PASS_NOT_HANDED_OVER');
 check(shipment.ui_generation==='v44-r0'&&shipment.api_readback?.box_id===box.box_id&&shipment.api_readback?.shipment_id===shipment.shipment_id,'V44_R1_DEPARTURE_NOT_NATIVE');
 await attestHealthVersion({fetchImpl:fetch,url:BASE+'/health/version',expectedSha:sha});
 report.checkpoint={order_id:orderId,po_id:poId,box_id:box.box_id,box_ref:box.box_ref,parcel_id:box.parcel_id,allocation_id:box.allocation_id,shipment_id:shipment.shipment_id,shipment_ref:shipment.shipment_ref,stage:'hub_ready',box_state:'DISPATCHED'};
 report.verdict='V44_R1_M01_HUB_CHROMIUM_API_PG_PASS_NOT_R4';save();
}
main().catch(e=>{report.error=String(e.message||e).slice(0,1000);save();process.exitCode=2;}).finally(async()=>{await db.pool.end();console.log(JSON.stringify(report));});
