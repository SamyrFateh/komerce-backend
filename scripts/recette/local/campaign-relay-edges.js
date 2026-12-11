/** @komerce-arch-lite
 * @role g6-local-relay-edges
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Local relay/pickup security and SAV negatives (N21-N25, N26b, N29, N32): preflight, bounded probes, PG before/after oracles; no declarative PASS.
 * @impact-areas recette, relay, pickup, safety
 */
'use strict';
const check=(v,c)=>{if(!v)throw Error(c)};
const WRONG_BEFORE_LOCK=5,BEYOND_LOCK=2,N23_MAX_WRONG=WRONG_BEFORE_LOCK+BEYOND_LOCK;
const CHECKPOINT=Object.freeze({N21:'LOCAL_RELAY_AVAILABLE',N22:'LOCAL_RELAY_AVAILABLE',N23:'LOCAL_RELAY_AVAILABLE',N24:'LOCAL_RELAY_AVAILABLE',N29:'LOCAL_RELAY_AVAILABLE',N32:'LOCAL_RELAY_AVAILABLE',N25:'LOCAL_CLIENT_PICKUP',N26b:'LOCAL_CLIENT_PICKUP'});
const STAGES=Object.freeze({N21:['N21_CROSS_RELAY_ATTEMPTS','N21_CROSS_RELAY_ORACLE'],N22:['N22_TWO_RELAYS_ATTEMPTS','N22_TWO_RELAYS_ORACLE'],N23:['N23_WITHDRAWAL_ATTEMPTS','N23_SECURITY_ORACLE'],N24:['N24_PARALLEL_HANDOFF','N24_SINGLE_HANDOFF_ORACLE'],N29:['N29_SESSION_ROLE_ATTEMPTS','N29_NO_MUTATION_ORACLE'],N32:['N32_CROSS_MARKET_ROLES','N32_NO_MUTATION_ORACLE'],N25:['N25_SAV_DOUBLE_INTAKE','N25_SINGLE_INTAKE_ORACLE'],N26b:['N26B_SAV_COMPENSATION_DECISION','N26B_SAV_COMPENSATION_ORACLE']});
// Actors required before any writer (identity.role + marker, never invented).
const ACTORS=Object.freeze({N21:['agent','foreign'],N22:['agent','foreign','second_order'],N23:['agent'],N24:['agent','agent2'],N29:['agent','client'],N32:['agent','client','foreign'],N25:['agent','admin','client'],N26b:['agent','admin','client']});
const CELLS=Object.freeze(Object.fromEntries(Object.keys(STAGES).map(s=>[s,Object.freeze({checkpoint:CHECKPOINT[s],stages:STAGES[s],actors:ACTORS[s]})])));
const SCENARIOS=Object.freeze(Object.keys(CELLS));
const MARKETS=Object.freeze(['KM','CM','CG']);
const boundCells=()=>SCENARIOS.flatMap(s=>MARKETS.map(m=>s+'-'+m));
function preflight(scenario,{actors,fixture,identity}){
 check(CELLS[scenario],'LOCAL_RELAY_EDGES_SCENARIO_INVALID');
 check(identity?.loopback===true&&identity.sha&&identity.db_fingerprint,'LOCAL_RELAY_EDGES_ISOLATION_UNATTESTED');
 for(const k of CELLS[scenario].actors){
  const a=actors?.[k];
  check(a?.identity?.id&&a.identity.role&&a.identity.marked_test===true,'LOCAL_RELAY_EDGES_PREREQ_ACTOR_'+k.toUpperCase());
 }
 if(scenario==='N22')check(fixture?.second_order?.id&&fixture.second_order.relais_id&&fixture.second_order.relais_id!==fixture.order?.relais_id,'LOCAL_RELAY_EDGES_PREREQ_SECOND_RELAY_ORDER');
 if(['N21','N22','N32'].includes(scenario))check(actors.foreign.identity.relais_id!==actors.agent.identity.relais_id||scenario==='N32','LOCAL_RELAY_EDGES_PREREQ_FOREIGN_SAME_RELAY');
 if(scenario==='N23')check(actors.agent.identity.test_account===true,'LOCAL_N23_PREREQ_TEST_ACCOUNT_REQUIRED');
 if(['N25','N26b'].includes(scenario))check(fixture?.order?.status==='collected','LOCAL_RELAY_EDGES_PREREQ_COLLECTED_ORDER');
 return true;
}
const refusal=(http,allowed)=>allowed.includes(http);
// Pure: reads must not disclose the order (reference, id, code hash, customer identity).
function leaks(body,markers){const s=JSON.stringify(body??'');return markers.filter(m=>m&&s.includes(String(m)));}
function readPlan(order){
 return [['order_by_id','/api/orders/'+order.id],['order_by_ref','/api/orders/'+order.reference],['parcels','/api/orders/'+order.id+'/parcels'],['relay_list','/api/orders/relais']];
}
function collectPlan(scenario,{realLast4,wrong}){
 if(scenario==='N23'){
  check(Array.isArray(wrong)&&wrong.length>=1&&wrong.length<=N23_MAX_WRONG,'LOCAL_N23_ATTEMPTS_NOT_BOUNDED');
  return [{kind:'NO_CODE',body:{}},{kind:'LAST4_ONLY',body:{pickup_code:realLast4}},...wrong.map((c,i)=>({kind:'WRONG_'+(i+1),body:{pickup_code:c}}))];
 }
 throw Error('LOCAL_RELAY_EDGES_PLAN_UNDEFINED');
}
const snapshotSql=`SELECT o.status::text AS status,(o.pickup_secret_hash IS NOT NULL) AS code_alive,o.pickup_secret_attempts AS attempts,
 (SELECT count(*)::int FROM scans WHERE order_id=o.id AND step='collected') AS collected_scans,
 (SELECT COALESCE(SUM(pi.qty_collected),0)::int FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id WHERE p.order_id=o.id) AS qty_collected,
 (SELECT count(*)::int FROM disputes d WHERE d.order_id=o.id) AS disputes,
 (SELECT count(*)::int FROM refunds f WHERE f.order_id=o.id) AS refunds,
 (SELECT count(*)::int FROM refund_execution_intents i WHERE i.order_id=o.id) AS psp_intents,
 (SELECT count(*)::int FROM wallet_transactions t WHERE t.reference_id=o.id) AS wallet_tx
 FROM orders o WHERE o.id=$1`;
async function snap(db,id){const {rows}=await db.query(snapshotSql,[id]);check(rows.length===1,'LOCAL_RELAY_EDGES_SNAPSHOT_MISSING');return rows[0];}
// Attempts counter may rise on N21/22/23/29/32 (journalised refusal); every other field must be unchanged.
function unchanged(a,b,{allowAttempts=true}={}){
 return Object.keys(a).every(k=>(k==='attempts'&&allowAttempts)?Number(b[k])>=Number(a[k]):a[k]===b[k]);
}
async function run(d){
 const {scenario,db,order,actors,fixture,identity,stage,pass,probe,read,attest,shot,oracles,negative}=d;
 preflight(scenario,{actors,fixture,identity});
 const [attemptId,oracleId]=STAGES[scenario],reports={scenario,attempts:[],reads:[]};
 const before=await snap(db,order.id);await attest();
 stage(attemptId);
 const markers=[order.reference,order.id,order.customer_email,order.customer_phone];
 const refused=async(actor,label,url,body,allowed)=>{
  const r=await probe(actor,label,url,body);
  check(refusal(r.http,allowed),'LOCAL_'+scenario+'_REFUSAL_NOT_PROVEN_'+label);
  reports.attempts.push({label,http:r.http,code:r.code||null});
  check(!(await snap(db,order.id)).collected_scans,'LOCAL_'+scenario+'_HANDOFF_DESPITE_REFUSAL');
 };
 if(['N21','N22','N32'].includes(scenario)){
  // Positive control: legitimate agent sees the order; foreign actor reads nothing and writes nothing.
  const ok=await read(actors.agent,'control',readPlan(order)[0][1]);check(ok.http===200,'LOCAL_'+scenario+'_POSITIVE_CONTROL_FAILED');
  const targets=scenario==='N22'?[[actors.foreign,order],[actors.agent,fixture.second_order]]:[[actors.foreign,order]];
  if(scenario==='N32')targets.push([actors.client,order]);
  for(const [a,o] of targets){
   for(const [l,u] of readPlan(o)){const r=await read(a,l,u);check([401,403,404].includes(r.http)||(r.http===200&&r.scoped_empty===true),'LOCAL_'+scenario+'_READ_NOT_REFUSED_'+l);
    check(leaks(r.body,[o.reference,o.id,o.customer_email,o.customer_phone]).length===0,'LOCAL_'+scenario+'_DATA_DISCLOSED_'+l);reports.reads.push({l,http:r.http});}
   await refused(a,'collect-'+o.id.slice(0,8),'/api/scans/collect',{pickup_code:d.syntheticCode(o)},[400,401,403,404,409,423]);
  }
  if(scenario==='N22'){
   const b=await snap(db,fixture.second_order.id);
   check(b.status==='available'&&b.collected_scans===0,'LOCAL_N22_SECOND_ORDER_NOT_AVAILABLE');
  }
 }else if(scenario==='N23'){
  for(const p of collectPlan('N23',{realLast4:d.last4(),wrong:d.wrongCodes(N23_MAX_WRONG)}))await refused(actors.agent,p.kind,'/api/scans/collect',p.body,[400,401,403,404,409,423,429]);
 }else if(scenario==='N24'){
  const intents=[0,1].map(i=>({i,actor:actors['agent'+(i?'2':'')]||actors.agent}));
  check(typeof d.persistIntents==='function','LOCAL_N24_PREREQ_INTENT_PERSISTENCE');await d.persistIntents(intents);
  const res=await Promise.all(intents.map(x=>probe(x.actor,'handoff-'+x.i,'/api/scans/collect',{pickup_code:d.realCode()})));
  check(res.filter(r=>r.http>=200&&r.http<300).length===1,'LOCAL_N24_NOT_EXACTLY_ONE_HANDOFF');
  reports.attempts=res.map(r=>({http:r.http,code:r.code||null}));
 }else if(scenario==='N29'){
  const expired=await probe({...actors.agent,expired:true},'expired','/api/scans/collect',{pickup_code:d.syntheticCode(order)});
  check(expired.http===401,'LOCAL_N29_401_NOT_PROVEN');
  const role=await probe(actors.client,'role','/api/scans/collect',{pickup_code:d.syntheticCode(order)});
  check(role.http===403,'LOCAL_N29_403_NOT_PROVEN');
  reports.attempts=[{label:'expired',http:401},{label:'role',http:403}];
 }else{
  // N25 / N26b: SAV on the collected order; no automatic compensation without admin decision.
  check(d.sav,'LOCAL_'+scenario+'_PREREQ_SAV_DRIVER');
  const stockBefore=await d.stock(order);
  if(scenario==='N25'){reports.sav=await d.sav.doubleIntake(actors.agent,order);}
  else{
   reports.sav=await d.sav.decideCompensation(actors.admin,order);
   check(reports.sav.currency===fixture.market_currency&&reports.sav.movement==='wallet_credit','LOCAL_N26B_WALLET_OR_CURRENCY_NOT_PROVEN');
  }
  d._stockBefore=stockBefore;
 }
 pass(attemptId,{attempts:reports.attempts,reads:reports.reads,screenshot:await shot(actors.agent,'relay-edges-'+scenario)});
 stage(oracleId);
 const after=await snap(db,order.id);
 let oracle;
 if(scenario==='N21'||scenario==='N22')oracle=await negative.oracleCrossRelay(db,{orderId:order.id,scenario,assertNoHubOrTransport:oracles.assertNoHubOrTransport});
 else if(scenario==='N23')oracle=await negative.oracleN23(db,{orderId:order.id,agentId:actors.agent.identity.id,minFailures:Math.min(WRONG_BEFORE_LOCK,reports.attempts.length-2),assertNoHubOrTransport:oracles.assertNoHubOrTransport});
 else if(scenario==='N24')oracle=await negative.oracleN24(db,{orderId:order.id,assertNoHubOrTransport:oracles.assertNoHubOrTransport});
 else if(scenario==='N29'){check(unchanged(before,after),'LOCAL_N29_STATE_CHANGED');oracle={before,after};}
 else if(scenario==='N32'){const s={unchanged:unchanged(before,after),before:{codes:before.code_alive},after:{codes:after.code_alive}};oracle=await negative.oracleN32(db,{orderId:order.id,snapshot:s,assertNoHubOrTransport:oracles.assertNoHubOrTransport});}
 else if(scenario==='N25')oracle=await negative.oracleN25(db,{orderId:order.id,stockBefore:d._stockBefore});
 else oracle=await negative.oracleN26b(db,{orderId:order.id,stockBefore:d._stockBefore});
 if(['N21','N22','N32','N29'].includes(scenario))check(unchanged(before,after),'LOCAL_'+scenario+'_STATE_CHANGED');
 pass(oracleId,{oracle,before,after});
 return {scenario,verdict:'NOT_PROVEN_UNTIL_RUNTIME',attempts:reports.attempts,oracle};
}
module.exports={CELLS,SCENARIOS,MARKETS,WRONG_BEFORE_LOCK,BEYOND_LOCK,N23_MAX_WRONG,boundCells,preflight,leaks,readPlan,collectPlan,snap,unchanged,run};
