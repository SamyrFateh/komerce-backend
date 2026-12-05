/** @komerce-arch-lite
 * @role v44-r1-resume-existing-m01
 * @domain purchasing
 * @layer test
 * @owner backend-core
 * @purpose Continue exact paid staging fixture from authenticated G6 checkpoints, stopping at simulated vendor confirmation.
 * @impact-areas hub, staging-only
 * @db-write none
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const db=require('../../db');
const {createRealBuyerCashAdapters}=require('./canonical/real-buyer-cash-adapters');
const {executeBoundJourney}=require('./canonical/dynamic-runner');
const {confirmTarget}=require('./target-guard');
const env=process.env;
const context=Object.freeze({scenario_id:'M01',market:'KM',order_id:'7051eb1c-1949-497e-85df-ad5e00b5dbc4',
 order_reference:'KZSJS56',staging_sha:'7a942f25e08abcbaa678fee0aa1423a0e5470970',
 db_fingerprint:'8acbf99fef010c23eac7d252',production_permitted:false});
const OUT='test-results/v44-r1-resume/report.json';
const report={schema:'v44-r1-resume/1',...context,verdict:'BLOCKED',source_run_id:'47517625428',source_artifact_id:'15931657448',db_write:false};
const save=()=>{fs.mkdirSync(path.dirname(OUT),{recursive:true});fs.writeFileSync(OUT,JSON.stringify(report,null,2)+'\n');};
const check=(x,c)=>{if(!x)throw Error(c);};
async function main(){
 save();
 check(env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.GITHUB_EVENT_NAME==='issues'&&env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.G6_V44_RESUME_SOURCE_RUN==='47515746093'&&env.E2E_EXPECTED_DEPLOY_SHA===context.staging_sha&&env.G6_CANONICAL_SCENARIO==='M01'&&env.G6_TARGET_MARKET==='KM'&&env.NODE_ENV==='test'&&env.KOMERCE_ENV==='staging'&&env.KOMERCE_TARGET_ENV==='staging'&&env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&env.STAGING_BASE_URL==='https://komerce-backend-production.up.railway.app','V44_R1_RESUME_OWNER_STAGING_GUARD');
 const checkout=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
 execFileSync('git',['merge-base','--is-ancestor',context.staging_sha,checkout]);
 const allowed=new Set(['tests/staging-clicks/g6-p3-kuyiyuk.spec.js','scripts/recette/canonical/real-buyer-cash-adapters.js','scripts/recette/v44-r1-m01-proof.js','scripts/recette/v44-r1-resume-kzsjs56.js','.github/workflows/staging-v44-r1-resume-kzsjs56.yml','scripts/recette/g6-hub-commitment-chromium.js']);
 const diff=execFileSync('git',['diff','--name-only',context.staging_sha,checkout],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
 check(diff.every(x=>allowed.has(x)),'V44_R1_RESUME_NON_TOOLING_DIFF');
 const target=await confirmTarget({db,env});
 check(target.confirmed&&target.fingerprint===context.db_fingerprint,'V44_R1_RESUME_DB_MISMATCH');
 const ro=await db.query('SHOW default_transaction_read_only');
 check(ro.rows[0]?.default_transaction_read_only==='on','V44_R1_RESUME_SQL_NOT_READ_ONLY');
 const adapters=createRealBuyerCashAdapters({db,env});
 await adapters.attestRuntime({context});
 const checkpoints=['BUYER','RELAY_CASH','HUB_PO'].map(s=>JSON.parse(fs.readFileSync('test-results/g6-dynamic-checkpoints/'+s+'.json','utf8')));
 for(const checkpoint of checkpoints)await adapters.importV44R1Checkpoint({checkpoint,context});
 const {rows}=await db.query("SELECT o.id,o.reference,o.user_id,o.status::text status,o.payment_status::text payment_status,o.simulation_scope,m.code market,(SELECT count(*)::int FROM order_items i WHERE i.order_id=o.id) items,(SELECT count(*)::int FROM purchase_lines l JOIN order_items i ON i.id=l.order_item_id WHERE i.order_id=o.id AND l.cancelled_at IS NULL) lines,(SELECT count(*)::int FROM cash_collections c WHERE c.order_id=o.id) cash,(SELECT count(*)::int FROM cash_confirmation_controls c WHERE c.order_id=o.id AND c.state='CONFIRMED') controls,(SELECT count(*)::int FROM hub_purchase_allocations a WHERE a.order_id=o.id) allocations FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1",[context.order_id]);
 const o=rows[0];check(rows.length===1&&o.reference===context.order_reference&&o.user_id==='c8415167-af70-47e0-be3c-85561fba3877'&&o.status==='ordered'&&o.payment_status==='paid'&&o.simulation_scope==='G6-BUYER'&&o.market==='KM'&&o.items===1&&o.lines===1&&o.cash===1&&o.controls===1&&o.allocations===0,'V44_R1_RESUME_STATE_DRIFT_NO_REPLAY');
 report.before=o;report.checkout=checkout;save();
 const {rows:bound}=await db.query("SELECT l.id line_id,l.purchase_order_id,l.supplier_id,l.supplier_unit_price,l.supplier_currency,p.status::text po_status,(SELECT count(*)::int FROM purchase_order_authorizations a WHERE a.purchase_order_id=p.id) authorizations,(SELECT count(*)::int FROM manual_purchase_executions e WHERE e.purchase_order_id=p.id) executions,(SELECT count(*)::int FROM purchase_lines q WHERE q.purchase_order_id=p.id AND q.cancelled_at IS NULL) po_lines FROM purchase_lines l JOIN order_items i ON i.id=l.order_item_id JOIN purchase_orders p ON p.id=l.purchase_order_id WHERE i.order_id=$1 AND l.cancelled_at IS NULL",[context.order_id]);
 const line=bound[0];
 check(bound.length===1&&line.line_id==='d9017034-3702-4c60-8c68-e26306e587c9'&&line.purchase_order_id==='030d87e1-ff8d-499d-9242-1def598a659c'&&line.supplier_id==='542b8514-95a9-426c-a200-e0f63faf0d0a'&&Number(line.supplier_unit_price)===10&&line.supplier_currency==='AED'&&line.po_status==='draft'&&line.authorizations===0&&line.executions===0&&line.po_lines===1,'V44_R1_DRAFT_PO_DRIFT_NO_REPLAY');
 report.bound_po=line;save();
 const result=await executeBoundJourney({fromStage:'HUB_COMMITMENT',toStage:'HUB_VENDOR_SIMULATION',context,checkpoints,adapters});
 const {rows:pos}=await db.query("SELECT DISTINCT p.id,p.status::text status FROM purchase_orders p JOIN purchase_lines l ON l.purchase_order_id=p.id JOIN order_items i ON i.id=l.order_item_id WHERE i.order_id=$1 AND l.cancelled_at IS NULL",[context.order_id]);
 check(pos.length===1&&pos[0].id===line.purchase_order_id&&pos[0].status==='confirmed','V44_R1_RESUME_PO_NOT_CONFIRMED');
 report.stages=result.stages;report.po_id=pos[0].id;report.verdict='V44_R1_EXISTING_M01_VENDOR_SIMULATION_PASS_NOT_RECEIPT_GO';save();
}
main().catch(e=>{report.error=String(e.message||e).slice(0,1000);save();process.exitCode=2;}).finally(async()=>{await db.pool.end();console.log(JSON.stringify(report));});
