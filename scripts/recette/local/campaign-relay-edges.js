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

// V44 variant: reuse the nominal M02 buyer/cash/receipt/credential/open/scan.
// Only the scenario-specific action changes. All probes remain confined to the
// just-issued session of a marked fixture, and never persist its credential.
async function v2({scenario,db,order,scope,sid,code,relay,client,actor,attest,persistIntent,report,save,BASE,oracles,negative,secondOrder,refs,onForwardProof=null}){
 check(['N21','N22','N23','N24','N29'].includes(scenario)&&BASE==='http://127.0.0.1:3917'&&relay.identity.id===scope.agent_id&&client.identity.id===scope.user_id,'LOCAL_RELAY_EDGE_SCOPE');
 const root='/api/pickup/client-session',url=root+'/'+sid,attempts=[];
 const q=async(s,p)=>(await db.query(s,p)).rows;
 const session=async()=>{const r=await q("SELECT status,attempts,opened_by,user_id,relais_id,(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id) selected FROM pickup_client_sessions s WHERE id=$1",[sid]);check(r.length===1&&r[0].user_id===scope.user_id&&r[0].relais_id===scope.relais_id,'LOCAL_RELAY_EDGE_SESSION_DRIFT');return r[0];};
 const baseline=await snap(db,order.id),initial=await session();
 check(baseline.status==='available'&&baseline.collected_scans===0&&initial.status==='ISSUED'&&initial.selected===0,'LOCAL_RELAY_EDGE_PRECONDITION');
 const clean=async()=>{check(unchanged(baseline,await snap(db,order.id),{allowAttempts:false}),'LOCAL_RELAY_EDGE_ORDER_MUTATED');await oracles.assertNoHubOrTransport(db,order.id,'available');};
 let other=null,failures=null;
 const call=async(a,label,endpoint,body,{prepared=null,expired=false}={})=>{
  check(a&&a.blocked.length===0&&!a.ticket&&[root+'/open',url+'/scan',url+'/confirm',url+'/cancel'].includes(endpoint),'LOCAL_RELAY_EDGE_PROBE_SCOPE');
  await attest();
  if(!prepared){persistIntent('edge-'+label,endpoint);prepared=report.writes.at(-1);}
  if(expired)await a.ctx.clearCookies();
  const response=await a.page.request.post(BASE+endpoint,{headers:{origin:BASE,'content-type':'application/json'},data:body,maxRedirects:0,maxRetries:0,timeout:30000});
  const data=await response.json().catch(()=>({})),http=response.status();
  prepared.state='HTTP_ACK';prepared.http=http;save();
  const safeCode=typeof data.code==='string'&&/^[A-Z0-9_]+$/.test(data.code)?data.code:null;
  attempts.push({label,http,code:safeCode,via:'API_PROBE'});
  return {http,code:safeCode,body:data};
 };
 const refusal=async(a,label,endpoint,body,statuses,opts)=>{
  const r=await call(a,label,endpoint,body,opts);
  check(statuses.includes(r.http)&&!r.body.success&&!r.body.orders&&!r.body.sessionId,'LOCAL_'+scenario+'_REFUSAL_NOT_PROVEN');
  check(leaks(r.body,[order.id,order.reference,scope.user_id,code]).length===0,'LOCAL_'+scenario+'_DATA_DISCLOSED');
  await clean();return r;
 };
 const failureCount=async()=>{const [r]=await q("SELECT count(*)::int n FROM pickup_collect_failures WHERE agent_id=$1 AND relais_id=$2 AND created_at>now()-interval '15 minutes'",[scope.agent_id,scope.relais_id]);return r.n;};
 async function beforeOpen(){
  if(scenario==='N29'){
   // Real credential, wrong role, then the legitimate session with its cookies removed.
   await refusal(client,'wrong-role',root+'/open',{credential:code},[403]);
   await refusal(relay,'session-expired',root+'/open',{credential:code},[401],{expired:true});
   const final=await session();check(final.status==='ISSUED'&&final.selected===0&&final.opened_by===null,'LOCAL_N29_SESSION_MUTATED');
  }else if(scenario==='N23'){
   const {MAX_FAILURES}=require('../../../services/pickup-agent-lockout');
   check(MAX_FAILURES===WRONG_BEFORE_LOCK&&await failureCount()===0,'LOCAL_N23_PREREQ_CLEAN_AGENT');
   // The actual V2 lockout service counts invalid credentials (including missing/last4).
   const invalid=[{}, {credential:code.slice(-4)}, ...Array.from({length:MAX_FAILURES},()=>({credential:'INVALID'}))];
   for(const [i,b] of invalid.entries()){
    if(await failureCount()>=MAX_FAILURES)break;
    await refusal(relay,'invalid-'+i,root+'/open',b,[400,404]);
   }
   failures=await failureCount();check(failures===MAX_FAILURES,'LOCAL_N23_COUNTER_NOT_PROVEN');
   const locked=await refusal(relay,'locked-valid-credential',root+'/open',{credential:code},[429]);
   check(locked.code==='PICKUP_SESSION_AGENT_LOCKED'&&await failureCount()===failures,'LOCAL_N23_LOCKOUT_NOT_PROVEN');
   check((await session()).status==='ISSUED','LOCAL_N23_CREDENTIAL_CONSUMED');
  }else if(['N21','N22'].includes(scenario)){
   other=await actor('foreign');
   check(other.identity.id!==scope.agent_id&&other.identity.relais_id!==scope.relais_id,'LOCAL_N21_FOREIGN_SCOPE');
   await refusal(other,'foreign-valid-credential',root+'/open',{credential:code},[403,404]);
   check((await session()).status==='ISSUED','LOCAL_N21_FOREIGN_OPENED');
  }
  return {attempts,credential_recorded:false};
 }
 async function afterOpen(art){
  check(['N21','N22'].includes(scenario)&&other&&(await session()).status==='OPEN','LOCAL_N21_OPEN_REQUIRED');
  const get=async(a,endpoint)=>{const r=await a.page.request.get(BASE+endpoint,{maxRedirects:0,timeout:20000});return {http:r.status(),body:await r.json().catch(()=>({}))};};
  const positive=await get(relay,url);check(positive.http===200&&positive.body.orders?.length===1&&positive.body.orders[0].id===order.id,'LOCAL_N21_POSITIVE_READ_NOT_PROVEN');
  const denied=await get(other,url);check([403,404].includes(denied.http)&&leaks(denied.body,[order.id,order.reference,scope.user_id,art.article_reference,code]).length===0,'LOCAL_N21_SESSION_READ_DISCLOSED');
  attempts.push({label:'foreign-session-read',http:denied.http,via:'API_GET'});
  const privateMarkers=[order.id,order.reference,scope.user_id,art.article_reference,code];
  // Retain Sonnet's order read probes, but require a real positive control on the exact order endpoint.
  const owner=await get(relay,'/api/orders/'+order.id);
  check(owner.http===200&&leaks(owner.body,[order.id,order.reference]).length>0,'LOCAL_N21_ORDER_POSITIVE_READ_NOT_PROVEN');
  for(const [label,endpoint] of readPlan(order)){
   const r=await get(other,endpoint);check([403,404].includes(r.http)||r.http===200,'LOCAL_N21_READ_STATUS');
   check(leaks(r.body,privateMarkers).length===0,'LOCAL_N21_ORDER_DATA_DISCLOSED');
   attempts.push({label,http:r.http,via:'API_GET'});
  }
  await refusal(other,'foreign-scan',url+'/scan',{code:'ARTICLE:'+art.article_reference},[403,404]);
  await refusal(other,'foreign-confirm',url+'/confirm',{},[403,404]);
  const mid=await session();check(mid.status==='OPEN'&&mid.selected===0&&mid.opened_by===scope.agent_id,'LOCAL_N21_SESSION_MUTATED');
  const cancelled=await call(relay,'cleanup',url+'/cancel',{});check(cancelled.http===200&&cancelled.body.cancelled===true&&(await session()).status==='CANCELLED','LOCAL_N21_CLEANUP_UNPROVEN');
  await clean();
  if(scenario==='N22'){
   if(onForwardProof){const fin=await session(),after=await snap(db,order.id);check(fin.status==='CANCELLED'&&fin.selected===0&&unchanged(baseline,after,{allowAttempts:false}),'LOCAL_INLINE_N21_FORWARD_ORACLE');await onForwardProof({session_id:sid,foreign_agent_id:other.identity.id,foreign_relais_id:other.identity.relais_id,attempts:attempts.map(x=>({...x})),credential_recorded:false,legitimate_session_read:true,legitimate_order_read:true},{order_status:after.status,collected_scans:after.collected_scans,session_status:fin.status,selected:fin.selected,before:baseline,after});}
   check(secondOrder&&other.identity.relais_id===secondOrder.relais_id&&secondOrder.user_id!==scope.user_id,'LOCAL_N22_SECOND_SCOPE');
   const b=secondOrder,baseB=await snap(db,b.id),buyerB=await actor('client2');
   check(buyerB.identity.id===b.user_id&&baseB.status==='available'&&baseB.collected_scans===0,'LOCAL_N22_SECOND_BASELINE');
   const bClean=async()=>{await clean();check(unchanged(baseB,await snap(db,b.id),{allowAttempts:false}),'LOCAL_N22_SECOND_MUTATED');await oracles.assertNoHubOrTransport(db,b.id,'available');};
   const p=async(a,label,endpoint,body)=>{
    check([root+'/credential',root+'/open',...(['scan','confirm','cancel'].map(k=>root+'/'+sessionB+'/'+k))].includes(endpoint)&&!a.ticket&&a.blocked.length===0,'LOCAL_N22_PROBE_SCOPE');
    await attest();persistIntent('edge-b-'+label,endpoint);const w=report.writes.at(-1);
    const r=await a.page.request.post(BASE+endpoint,{headers:{origin:BASE,'content-type':'application/json'},data:body,maxRedirects:0,maxRetries:0,timeout:30000}),data=await r.json().catch(()=>({}));
    w.state='HTTP_ACK';w.http=r.status();save();attempts.push({label:'reverse-'+label,http:r.status(),code:data.code||null,via:'API_PROBE'});return {http:r.status(),body:data};
   };
   let sessionB=null;
   try{
    check((await q("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND status IN ('OPEN','ISSUED')",[b.user_id,b.relais_id])).length===0,'LOCAL_N22_SECOND_ACTIVE_SESSION');
    const issued=await p(buyerB,'credential',root+'/credential',{relais_id:b.relais_id});
    check(issued.http===201&&/^[A-HJ-NP-Z2-9]{8}$/.test(issued.body.code||''),'LOCAL_N22_SECOND_CREDENTIAL');
    const codeB=issued.body.code;
    const matches=await q("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND code_hash=$3 AND status='ISSUED' AND expires_at>now()",[b.user_id,b.relais_id,require('node:crypto').createHash('sha256').update(codeB).digest('hex')]);check(matches.length===1,'LOCAL_N22_SECOND_SESSION');sessionB=matches[0].id;
    const denied=await p(relay,'foreign-open',root+'/open',{credential:codeB});check([403,404].includes(denied.http)&&!denied.body.orders&&!denied.body.sessionId,'LOCAL_N22_REVERSE_OPEN_NOT_DENIED');await bClean();
    const opened=await p(other,'owner-open',root+'/open',{credential:codeB});check(opened.http===200&&opened.body.sessionId===sessionB&&opened.body.orders?.length===1&&opened.body.orders[0].id===b.id&&opened.body.orders[0].available===1,'LOCAL_N22_SECOND_POSITIVE_OPEN');
    const artB=refs.projectUnit(b.reference,Number(b.ordinal));check(opened.body.orders[0].article_references?.length===1&&opened.body.orders[0].article_references[0].article_reference===artB.article_reference,'LOCAL_N22_SECOND_ARTICLE');
    const privateB=[b.id,b.reference,b.user_id,artB.article_reference,codeB];
    const positiveB=await get(other,'/api/orders/'+b.id);check(positiveB.http===200&&leaks(positiveB.body,[b.id,b.reference]).length>0,'LOCAL_N22_REVERSE_CONTROL');
    for(const [label,endpoint] of [...readPlan(b),['session',root+'/'+sessionB]]){
     const r=await get(relay,endpoint);check([403,404,200].includes(r.http)&&leaks(r.body,privateB).length===0&&(label!=='session'||r.http!==200),'LOCAL_N22_REVERSE_READ_DISCLOSED');attempts.push({label:'reverse-'+label,http:r.http,via:'API_GET'});
    }
    for(const [label,body] of [['scan',{code:'ARTICLE:'+artB.article_reference}],['confirm',{}]]){
     const r=await p(relay,label,root+'/'+sessionB+'/'+label,body);check([403,404].includes(r.http)&&leaks(r.body,privateB).length===0,'LOCAL_N22_REVERSE_WRITE_NOT_DENIED');await bClean();
    }
    const mid=await q("SELECT status,opened_by,(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id) selected FROM pickup_client_sessions s WHERE id=$1",[sessionB]);
    check(mid.length===1&&mid[0].status==='OPEN'&&mid[0].opened_by===other.identity.id&&mid[0].selected===0,'LOCAL_N22_SECOND_SESSION_DRIFT');
    const closed=await p(other,'cleanup',root+'/'+sessionB+'/cancel',{});check(closed.http===200&&closed.body.cancelled===true,'LOCAL_N22_SECOND_CLEANUP');await bClean();
   }finally{await buyerB.ctx.close();}
   await other.ctx.close();return {attempts,second_order_id:b.id,second_order_provenance:'EXISTING_MARKED_LOCAL_FIXTURE',bidirectional:true,credential_recorded:false};
  }
  await other.ctx.close();return {attempts,credential_recorded:false,legitimate_session_read:true};
 }
 async function concurrentConfirm(art){
  check(scenario==='N24','LOCAL_N24_SCOPE');
  other=await actor('agent2');check(other.identity.id!==scope.agent_id&&other.identity.relais_id===scope.relais_id,'LOCAL_N24_SECOND_AGENT_SCOPE');
  const mid=await session();check(mid.status==='OPEN'&&mid.selected===1,'LOCAL_N24_SELECTED_UNIT_REQUIRED');
  const writes=[];
  for(let i=0;i<2;i++){persistIntent('edge-confirm-'+i,url+'/confirm');writes.push(report.writes.at(-1));}
  const out=await Promise.allSettled([relay,other].map((a,i)=>call(a,'confirm-'+i,url+'/confirm',{},{prepared:writes[i]})));
  check(out.every(r=>r.status==='fulfilled'),'LOCAL_N24_UNCERTAIN_RESPONSE');
  const results=out.map(x=>x.value),ok=results.filter(r=>r.http===200);
  check(ok.length===1&&results.filter(r=>r.http===409&&r.code==='PICKUP_SESSION_NOT_OPEN').length===1,'LOCAL_N24_SINGLE_CONFIRM_NOT_PROVEN');
  const r=ok[0].body;
  check(r.success===true&&r.orders?.length===1&&r.orders[0].order_id===order.id&&r.orders[0].units===1&&r.orders[0].order_status==='collected'&&r.orders[0].article_references?.length===1&&r.orders[0].article_references[0].article_reference===art.article_reference,'LOCAL_N24_CONFIRM_SCOPE');
  const fin=await session();check(fin.status==='CONSUMED'&&fin.selected===1,'LOCAL_N24_SESSION_NOT_CONSUMED');
  const items=await q("SELECT i.collection_scan_id,s.scanned_by FROM pickup_client_session_items i JOIN scans s ON s.id=i.collection_scan_id WHERE i.session_id=$1 AND i.order_id=$2 AND s.step='collected'",[sid,order.id]);
  const winner=[relay,other][results.findIndex(r=>r.http===200)].identity.id;
  check(items.length===1&&items[0].scanned_by===winner,'LOCAL_N24_ATTESTATION_DRIFT');
  await other.ctx.close();return {attempts,credential_recorded:false,collection_scan_id:items[0].collection_scan_id};
 }
 async function oracle(){
  if(scenario==='N24')return negative.oracleN24(db,{orderId:order.id,assertNoHubOrTransport:oracles.assertNoHubOrTransport});
  await clean();
  if(scenario==='N23')check(failures===WRONG_BEFORE_LOCK&&await failureCount()===failures,'LOCAL_N23_FINAL_COUNTER_DRIFT');
  if(scenario==='N22'){const b=await snap(db,secondOrder.id);check(b.status==='available'&&b.collected_scans===0&&b.qty_collected===0,'LOCAL_N22_SECOND_ORACLE');await oracles.assertNoHubOrTransport(db,secondOrder.id,'available');}
  return {order_status:'available',collected_scans:0,session_status:(await session()).status,security_failures:failures,attempts:attempts.map(a=>({label:a.label,http:a.http,code:a.code||null}))};
 }
 return {beforeOpen,afterOpen,concurrentConfirm,oracle};
}


// N25/N26b: only a SAV suffix after M02. Reuse the canonical returns and finance
// screens and their exact request contracts; no synthetic SQL state or PSP.
async function sav({scenario,db,order,scope,relay,actor,market,BASE,stage,pass,post,attest,persistIntent,report,save,shot,humanGoto,humanFill,humanClick,humanSelect,negative,oracles,onN25=null}){
 check(!onN25||scenario==='N26b'&&market==='KM','LOCAL_INLINE_N25_SCOPE');
 check(['N25','N26b'].includes(scenario)&&BASE==='http://127.0.0.1:3917'&&relay.identity.id===scope.agent_id,'LOCAL_SAV_SCOPE');
 const q=async(s,p)=>(await db.query(s,p)).rows;
 const rows=await q("SELECT o.id,o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.simulation_scope,i.id item_id FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.id=$1",[order.id]);
 check(rows.length===1&&rows[0].reference===order.reference&&rows[0].user_id===scope.user_id&&rows[0].relais_id===scope.relais_id&&rows[0].status==='collected'&&rows[0].payment_status==='paid','LOCAL_SAV_ORDER_SCOPE');
 const o=rows[0],stock=async()=>(await q("SELECT COALESCE(SUM(ls.qty_physical),0)::int n FROM local_stock ls JOIN orders o ON o.market_id=ls.market_id JOIN order_items i ON i.order_id=o.id AND i.product_id=ls.product_id WHERE o.id=$1",[order.id]))[0].n;
 const before=await stock(),baseline=await snap(db,order.id);
 check(baseline.disputes===0&&baseline.refunds===0&&baseline.psp_intents===0,'LOCAL_SAV_BASELINE');
 const [action,oracleId]=CELLS[scenario].stages;stage(action);
 const page=relay.page,attempts=[];
 const open=async()=>{await humanGoto(page,BASE+'/admin/relais-live?view=execute&market='+market+'&focus=returns',{waitUntil:'domcontentloaded'});const root=page.locator('[data-relay-return-requests]');await root.waitFor({state:'visible',timeout:30000});return root;};
 const lookup=async section=>{const f=section.locator('form[data-relay-return-lookup]');await humanFill(null,f.locator('[data-relay-return-reference]'),order.reference);await humanClick(null,f.locator('button[type="submit"]'));};
 let section=await open();await lookup(section);
 const create=section.locator('form[data-relay-return-create]');await create.waitFor({state:'visible',timeout:20000});
 check(await create.locator('[data-relay-return-product]').inputValue()===o.item_id,'LOCAL_SAV_ITEM_SCOPE');
 const body={order_reference:order.reference,order_item_id:o.item_id,quantity:1,reason:'defective',note:''};
 const matchCreate=b=>b?.order_reference===body.order_reference&&b.order_item_id===body.order_item_id&&b.quantity===1&&b.reason===body.reason&&(!b.note||b.note==='')&&Object.keys(b).every(k=>Object.hasOwn(body,k));
 await post(relay,'sav-create','/api/relay/returns',matchCreate,()=>humanClick(null,create.locator('[data-relay-return-submit]')),[200,201]);
 const d=await q("SELECT id,return_quantity FROM disputes WHERE order_id=$1 AND type='product_return'",[order.id]);
 check(d.length===1&&Number(d[0].return_quantity)===1,'LOCAL_SAV_DOSSIER_DRIFT');
 const requestId=d[0].id,intake=section.locator('form[data-relay-return-intake]');
 await intake.waitFor({state:'visible',timeout:20000});
 check(await intake.locator('[data-relay-intake-request]').inputValue()===requestId,'LOCAL_SAV_INTAKE_SCOPE');
 const want={request_id:requestId,condition_code:'opened',storage_zone:'A',observation:'SIMULATED-LOCAL-SAV '+order.reference};
 await humanSelect(null,intake.locator('select[aria-label="État physique constaté"]'),want.condition_code);
 await humanFill(null,intake.locator('input[aria-label="Lettre de zone facultative"]'),want.storage_zone);
 await humanFill(null,intake.locator('textarea[aria-label="Constat physique de reprise"]'),want.observation);
 const equal=(a,b)=>a&&Object.keys(a).length===Object.keys(b).length&&Object.keys(b).every(k=>a[k]===b[k]);
 await post(relay,'sav-intake','/api/relay/returns/intake',b=>equal(b,want),()=>humanClick(null,intake.locator('[data-relay-intake-submit]')),[201]);
 const single=()=>negative.oracleN25(db,{orderId:order.id,stockBefore:before});
 await single();
 section=await open();check(!await section.locator('form[data-relay-return-intake]').isVisible(),'LOCAL_SAV_SECOND_INTAKE_OFFERED');
 await lookup(section);
 // Wait for the canonical lookup feedback instead of relying on an empty frame.
 await section.locator('[data-relay-return-feedback]').filter({hasText:/\S/}).waitFor({state:'visible',timeout:20000});
 check(!await section.locator('form[data-relay-return-create]').isVisible(),'LOCAL_SAV_SECOND_DOSSIER_OFFERED');
 const probe=async(label,endpoint,b)=>{
  check(['/api/relay/returns','/api/relay/returns/intake'].includes(endpoint)&&relay.blocked.length===0&&!relay.ticket,'LOCAL_SAV_PROBE_SCOPE');
  await attest();persistIntent(label,endpoint);const w=report.writes.at(-1);
  const r=await page.request.post(BASE+endpoint,{headers:{origin:BASE,'content-type':'application/json'},data:b,maxRedirects:0,maxRetries:0,timeout:30000});
  const data=await r.json();w.state='HTTP_ACK';w.http=r.status();save();
  const v={label,http:r.status(),code:data.code||null,replayed:data.replayed===true};attempts.push(v);return v;
 };
 const duplicate=await probe('sav-duplicate-dossier','/api/relay/returns',body);check([400,409,422].includes(duplicate.http),'LOCAL_SAV_DUPLICATE_DOSSIER_ACCEPTED');await single();
 const replay=await probe('sav-replay-intake','/api/relay/returns/intake',want);check(replay.http===200&&replay.replayed,'LOCAL_SAV_INTAKE_REPLAY_DRIFT');await single();
 const altered=await probe('sav-altered-intake','/api/relay/returns/intake',{...want,observation:want.observation+' seconde reprise'});check([400,409,422].includes(altered.http),'LOCAL_SAV_DOUBLE_INTAKE_ACCEPTED');await single();
 if(onN25){
  await attest();check(relay.blocked.length===0&&!relay.ticket,'LOCAL_INLINE_N25_UNEXPECTED_WRITE');
  const oracle=await single(),finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
  const receipts=await q('SELECT request_id,relay_id,quantity FROM relay_product_return_receipts WHERE request_id=$1',[requestId]);
  check(receipts.length===1&&receipts[0].relay_id===scope.relais_id&&Number(receipts[0].quantity)===1,'LOCAL_INLINE_N25_RECEIPT_SCOPE');
  onN25({request_id:requestId,item_id:o.item_id,receipt:receipts[0],stock_before:before,attempts:attempts.map(x=>({...x})),oracle,finance,screenshot:await shot(relay,'n25-before-compensation')});
 }
 let decision=null;
 if(scenario==='N26b'){
  const admin=await actor('admin'),p=admin.page;
  try{
   await humanGoto(p,BASE+'/g8-remboursements.html',{waitUntil:'domcontentloaded'});
   const entry=p.locator('[data-g6-sav-compensation-entry]');await entry.waitFor({state:'visible',timeout:20000});await humanClick(null,entry);
   await p.locator('#sav-lookup').waitFor({state:'visible',timeout:15000});await humanFill(null,p.locator('#sav-id'),requestId);
   const endpoint='/api/relay/returns/'+requestId+'/compensation-proposal',wait=p.waitForResponse(r=>r.url()===BASE+endpoint&&r.request().method()==='GET',{timeout:20000});
   await humanClick(null,p.locator('#sav-lookup button[type="submit"]'));const response=await wait,proposal=await response.json();
   const amount=Number(proposal.suggested_amount),currency=market==='KM'?'KMF':'XAF',reason='Défaut constaté après reprise physique locale G6';
   check(response.ok()&&proposal.request_id===requestId&&proposal.currency===currency&&Number.isSafeInteger(amount)&&amount>0,'LOCAL_N26B_PROPOSAL_SCOPE');
   await p.locator('#sav-proposal').waitFor({state:'visible',timeout:20000});
   check(Number(await p.locator('#sav-amount').inputValue())===amount,'LOCAL_N26B_AMOUNT_DRIFT');
   await humanFill(null,p.locator('#sav-reason'),reason);p.once('dialog',dialog=>dialog.accept());
   await post(admin,'sav-wallet','/api/relay/returns/'+requestId+'/compensation',b=>b?.movement==='wallet_credit'&&b.amount===amount&&b.reason===reason&&typeof b.scale_code==='string'&&Object.keys(b).every(k=>['movement','amount','reason','scale_code'].includes(k)),()=>humanClick(null,p.locator('#sav-submit')),[200,201]);
   const c=await q("SELECT request_id,order_id,payer_user_id,movement,amount,currency,reason,wallet_transaction_id FROM relay_return_compensations WHERE request_id=$1",[requestId]);
   check(c.length===1&&c[0].order_id===order.id&&c[0].payer_user_id===scope.user_id&&c[0].movement==='wallet_credit'&&c[0].currency===currency&&Number(c[0].amount)===amount&&c[0].reason===reason&&c[0].wallet_transaction_id,'LOCAL_N26B_DECISION_DRIFT');
   let docs=[];for(let i=0;i<30;i++){docs=await q("SELECT status FROM transaction_documents WHERE document_type='wallet_receipt' AND subject_type='wallet_tx' AND subject_id=$1",[c[0].wallet_transaction_id]);if(docs.length===1&&docs[0].status==='available')break;await new Promise(r=>setTimeout(r,500));}
   check(docs.length===1&&docs[0].status==='available','LOCAL_N26B_WALLET_RECEIPT_MISSING');
   decision={request_id:requestId,amount,currency,movement:'wallet_credit',wallet_transaction_id:c[0].wallet_transaction_id};
  }finally{await admin.ctx.close();}
 }
 await attest();check(relay.blocked.length===0,'LOCAL_SAV_UNEXPECTED_WRITE');
 pass(action,{request_id:requestId,attempts,decision,stock_before:before,screenshot:await shot(relay,'sav-return')});
 stage(oracleId);
 const oracle=scenario==='N25'?await single():await negative.oracleN26b(db,{orderId:order.id,stockBefore:before});
 const finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
 pass(oracleId,{oracle,finance});return {request_id:requestId,attempts,decision,oracle};
}


// N32 reuses the established canonical rights-table checks, with a pre-existing
// marked foreign PO and a real restricted Hub grant rather than SQL provisioning.
async function crossMarket({db,order,foreign:f,scope,market,BASE,relay,customer,hub,stage,pass,attest,persistIntent,report,save,humanGoto,negative,oracles}){
 check(BASE==='http://127.0.0.1:3917'&&relay.identity.id===scope.agent_id&&customer.identity.id===scope.user_id&&hub.identity.role==='agent_hub'&&f.market_code!==market&&f.user_id!==scope.user_id,'LOCAL_N32_ACTOR_SCOPE');
 const q=async(s,p)=>(await db.query(s,p)).rows;
 const snapshot=async()=>{const [r]=await q("SELECT (SELECT count(*)::int FROM product_sku_physical_codes) codes,(SELECT md5(status::text||payment_status::text||COALESCE(display_total_amount::text,'')) FROM orders WHERE id=$1) own,(SELECT md5(status::text||payment_status::text||COALESCE(display_total_amount::text,'')) FROM orders WHERE id=$2) foreign_order,(SELECT count(*)::int FROM scans WHERE order_id IN ($1,$2)) scans,(SELECT count(*)::int FROM purchase_lines WHERE purchase_order_id=$3 AND cancelled_at IS NULL) po_lines,(SELECT status::text FROM purchase_orders WHERE id=$3) po_status,(SELECT md5(COALESCE(string_agg(concat_ws('|',id::text,trust::text,printed_on_pack::text,confirmed_by::text,confirmed_at::text,confirmation_proof_ref),',' ORDER BY id),'')) FROM product_sku_physical_codes WHERE product_sku_id=$4) foreign_sku_codes_hash",[order.id,f.id,f.po_id,f.sku_id]);check(r?.own&&r.foreign_order&&r.po_status&&r.po_lines>0,'LOCAL_N32_SNAPSHOT_SCOPE');return r;};
 const before=await snapshot(),attempts=[];
 const stable=async()=>check(JSON.stringify(await snapshot())===JSON.stringify(before),'LOCAL_N32_MUTATION_DURING_PROBE');
 const [action,oracleId]=CELLS.N32.stages;stage(action);
 for(const a of [customer,relay]){
  const own=await a.page.request.get(BASE+'/api/orders/'+encodeURIComponent(order.reference),{maxRedirects:0,timeout:20000}),ownBody=await own.json().catch(()=>({}));
  check(own.status()===200&&leaks(ownBody,[order.reference]).length===1,'LOCAL_N32_POSITIVE_CONTROL');
  for(const [label,endpoint] of [...readPlan(f).filter(([l])=>l!=='relay_list'),['history','/api/orders/'+f.id+'/history'],['order360','/api/admin/entities/orders/'+encodeURIComponent(f.reference)]]){
   const r=await a.page.request.get(BASE+endpoint,{maxRedirects:0,timeout:20000}),body=await r.json().catch(()=>({}));
   check([403,404].includes(r.status())&&leaks(body,[f.reference,f.id,f.user_id]).length===0,'LOCAL_N32_FOREIGN_READ_NOT_DENIED');
   attempts.push({role:a.identity.role,label,http:r.status(),via:'API_GET'});await stable();
  }
 }
 const endpoint='/api/hub/physical-codes/confirm';
 const body={purchase_order_id:f.po_id,product_sku_id:f.sku_id,code:'N32PROBE',code_type:'EAN_GTIN',proof_ref:'SIM-LOCAL-N32-'+order.reference};
 const probe=async(a,label,expected)=>{
  await attest();check(!a.ticket&&a.blocked.length===0,'LOCAL_N32_PROBE_SCOPE');persistIntent(label,endpoint);const w=report.writes.at(-1);
  const r=await a.page.request.post(BASE+endpoint,{headers:{origin:BASE,'content-type':'application/json'},data:body,maxRedirects:0,maxRetries:0,timeout:30000}),b=await r.json().catch(()=>({}));
  w.state='HTTP_ACK';w.http=r.status();save();
  check(r.status()===403&&(expected?b.code===expected:b.your_role===a.identity.role),'LOCAL_N32_WRONG_REFUSAL');
  check(leaks(b,[f.id,f.reference,f.user_id]).length===0,'LOCAL_N32_FOREIGN_WRITE_DISCLOSED');
  attempts.push({role:a.identity.role,label,http:r.status(),code:b.code||null,via:'API_PROBE'});await stable();
 };
 await probe(customer,'n32-client-role',null);await probe(relay,'n32-relay-role',null);
 const nav=await humanGoto(hub.page,BASE+'/admin/workspaces/operations?market='+market,{waitUntil:'domcontentloaded'});
 check(nav?.status()===200,'LOCAL_N32_HUB_CONTROL');await hub.page.locator('[data-workspace-mode="execution"]').waitFor({state:'visible',timeout:25000});
 await probe(hub,'n32-hub-foreign-po','HUB_PHYSICAL_MARKET_SCOPE_MISMATCH');
 pass(action,{attempts,foreign_market:f.market_code,foreign_po:f.po_id,marked_fixture:true});
 stage(oracleId);const after=await snapshot(),facts=await negative.oracleN32(db,{orderId:order.id,snapshot:{before,after,unchanged:JSON.stringify(before)===JSON.stringify(after)},assertNoHubOrTransport:oracles.assertNoHubOrTransport});
 pass(oracleId,{oracle:facts,before,after});return {attempts,oracle:facts};
}

module.exports={CELLS,SCENARIOS,MARKETS,WRONG_BEFORE_LOCK,BEYOND_LOCK,N23_MAX_WRONG,boundCells,preflight,leaks,readPlan,collectPlan,snap,unchanged,run,v2,sav,crossMarket};
