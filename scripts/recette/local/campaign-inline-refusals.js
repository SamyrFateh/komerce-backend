/** @komerce-arch-lite
 * @role g6-local-inline-purchasing-refusals
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Bind actual refusal probes to the exact nominal purchasing and logistics checkpoints, without replay or copied stage proofs.
 * @impact-areas recette, purchasing, safety
 */
'use strict';
const {isDeepStrictEqual:equal}=require('node:util');
const {acceptRefusal}=require('./campaign-import-purchasing-edge');
const {assertSource}=require('./campaign-reused-suffix');
const MODE='INLINE_NOMINAL_CHECKPOINT_V1',SOURCE='M01-C01-KM';
const PROFILES=Object.freeze(['N11','N12','N16','N17','N18','N21','N25','N29','N30','N38','N39F2','N39F3','N40']);
const STAGES=Object.freeze({N11:['N11_PO_NO_COMMITMENT_ATTEMPT','N11_NO_ENGAGEMENT_ORACLE'],N12:['N12_PAYMENT_SINGLE_VALIDATOR','N12_NO_PAYMENT_ORACLE']});
const check=(v,c)=>{if(!v)throw Error(c);};
const UUID=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,HASH=/^[a-f0-9]{64}$/;
const sourceKeys=profile=>profile==='N30'?['N32-KM']:profile==='N25'?['N26-N26b-KM']:profile==='N21'?['N22-KM']:profile==='N29'?['N22-KM','N21-KM']:[SOURCE];
const sourceKey=profile=>sourceKeys(profile)[0];
const targetKey=profile=>['N39F2','N39F3'].includes(profile)?'N39-'+profile+'-KM':profile+'-KM';
function eligible(ledger,source=SOURCE){
 return PROFILES.filter(p=>sourceKeys(p).includes(source)&&ledger.some(x=>x.key===targetKey(p)&&['NOT_RUN','PREREQ','SAFE_RETRY'].includes(x.status)));
}
function holdUncertain(ledger,requested,sourceStatus,source=null){
 if(sourceStatus!=='REVIEW_REQUIRED')return [];
 const held=[];
 for(const profile of requested||[]){
  const x=ledger.find(z=>z.key===targetKey(profile));
  if(!PROFILES.includes(profile)||!x||!['NOT_RUN','PREREQ','SAFE_RETRY'].includes(x.status))continue;
  x.prior_classification={status:x.status,reason:x.reason||null,blockers:x.blockers||[]};
  x.status='REVIEW_REQUIRED';x.reason='LOCAL_INLINE_REFUSAL_SOURCE_UNCERTAIN';x.blockers=[x.reason];x.source_reference={key:source||sourceKey(profile)};held.push(x.key);
 }
 return held;
}
function validateN16(p,b){
 check(b?.profile==='N16'&&b.status==='PASS'&&equal(b.order,p.order)&&UUID.test(b.box_id||'')&&typeof b.box_ref==='string'&&b.box_ref.length>0&&/^EXP-\d{4}-\d{4,}$/.test(b.shipment_ref||''),'LOCAL_INLINE_N16_SCOPE');
 const e=b.early,z=b.late,a=z?.attempts;
 check(e?.before?.box_state==='PACKED'&&e.before.shipment_stage==='hub_ready'&&!e.before.forwarder&&e.before.parcel_shipped===0&&equal(e.before,e.after)&&Array.isArray(e.custody_before)&&e.custody_before.length===0&&equal(e.custody_before,e.custody_after),'LOCAL_INLINE_N16_EARLY_ORACLE');
 check(z?.baseline?.box_state==='DISPATCHED'&&z.baseline.shipment_stage==='handed_over'&&!!z.baseline.forwarder&&equal(z.baseline,z.oracle)&&Array.isArray(z.custody_before)&&z.custody_before.length===1&&z.custody_before[0].event_type==='HUB_HANDOVER'&&equal(z.custody_before,z.custody_after)&&HASH.test(z.screenshot||''),'LOCAL_INLINE_N16_FROZEN_ORACLE');
 const labels=['early-handover','detach','fill','close','advance'],keys=['early','detach','fill','close','advance'];
 check(Array.isArray(a)&&a.length===5&&equal(a[0],e.attempt)&&a.every((x,j)=>x.label===labels[j]&&[400,409,422].includes(x.http)&&x.via==='AUTHENTICATED_API_PROBE'),'LOCAL_INLINE_N16_HTTP');
 const early=b.early_index,late=b.late_start,w=p.writes;
 check(Number.isSafeInteger(early)&&Number.isSafeInteger(late)&&early>=1&&late>early+1&&late+4<w.length&&w[early-1]?.key==='attach-'+b.box_id&&w[early+1]?.key==='dispatch-'+b.box_id&&w[late-1]?.key==='handover-'+b.box_id,'LOCAL_INLINE_N16_WRITE_ORDER');
 const writes=[w[early],...w.slice(late,late+4)],ops='/api/admin/workspaces/operations/market/KM/boxes/'+b.box_id,shipping='/api/admin/workspaces/shipping-customs/market/KM/international/'+b.shipment_ref;
 check(equal(writes,b.writes)&&writes.every((x,j)=>x.key==='n16-'+keys[j]&&x.state==='HTTP_ACK'&&x.http===a[j].http&&x.endpoint===(j===0?shipping+'/transition':ops+'/'+keys[j])),'LOCAL_INLINE_N16_WRITE_SCOPE');
 const shipments=p.steps.find(x=>x.id==='HUB_SHIPMENT')?.proof?.shipments;
 check(shipments?.length===1&&shipments[0].box_id===b.box_id&&shipments[0].box_ref===b.box_ref&&shipments[0].shipment_ref===b.shipment_ref&&shipments[0].stage==='handed_over','LOCAL_INLINE_N16_NOMINAL_LINK');return true;
}
function validateN17(p,b){
 check(b?.profile==='N17'&&b.status==='PASS'&&equal(b.order,p.order)&&[b.shipment_id,b.box_id,b.held_fixture_id].every(x=>UUID.test(x||''))&&/^EXP-\d{4}-\d{4,}$/.test(b.shipment_ref||'')&&/^[A-Za-z0-9_-]+$/.test(b.held_fixture_ref||''),'LOCAL_INLINE_N17_SCOPE');
 const s=p.steps.find(x=>x.id==='HUB_SHIPMENT')?.proof?.shipments;
 check(s?.length===1&&s[0].shipment_id===b.shipment_id&&s[0].shipment_ref===b.shipment_ref&&s[0].box_id===b.box_id&&s[0].stage==='handed_over','LOCAL_INLINE_N17_NOMINAL_LINK');
 const a=b.actors,e=b.evidence,base=b.baseline,o=b.oracle;
 check([a?.carrier,a?.hub,a?.relay].every(x=>UUID.test(x||''))&&new Set([a.carrier,a.hub,a.relay]).size===3&&a.hub===s[0].actor_id&&a.relay===p.actor_scope.agent_id,'LOCAL_INLINE_N17_ACTORS');
 check(e?.positive_read===true&&e.held_fixture_id===b.held_fixture_id&&HASH.test(e.screenshot||'')&&Array.isArray(e.tasks)&&e.tasks.length>0&&e.tasks.every(x=>typeof x==='string'&&!/Mainlevée|Lier le dossier douane|Constater les droits/i.test(x)),'LOCAL_INLINE_N17_UI');
 check(base?.stage==='handed_over'&&!base.customs_shipment_id&&!base.tracking_reference&&base.charges===0&&base.receipts===0&&Number.isSafeInteger(base.events)&&equal(base,b.after)&&o?.stage==='handed_over'&&o.events===base.events&&o.charges===0&&o.customs_linked===false&&o.tracking===false&&Array.isArray(b.holds_before)&&b.holds_before.some(x=>x.status==='held')&&equal(b.holds_before,b.holds_after),'LOCAL_INLINE_N17_ORACLE');
 const prefix='/api/admin/workspaces/shipping-customs/market/',km=prefix+'KM/international/'+b.shipment_ref,other=prefix+'CM/international/'+b.shipment_ref;
 const cases=[['release-hold',prefix+'KM/customs/shipments/'+b.held_fixture_ref+'/release',a.carrier],['release-stage',km+'/transition',a.carrier],['link',km+'/link-customs',a.carrier],['amount',km+'/customs-amount',a.carrier],['cost',km+'/costs',a.carrier],['other-market',other+'/transition',a.carrier],['hub-forwarder',km+'/transition',a.hub],['hub-tracking',km+'/tracking',a.hub],['relay-forwarder',km+'/transition',a.relay]];
 const x=b.write_start,y=b.write_end,w=p.writes;
 check(Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=1&&y-x===cases.length&&y<w.length&&w[y]?.key==='carrier-'+b.shipment_id+'-carrier-accepted'&&(w[x-1]?.key==='handover-'+b.box_id||w[x-1]?.key==='n16-advance'&&p.checkpoint_refusals?.N16?.late_start+4===x||w[x-1]?.key==='cancel-N39F3'&&p.checkpoint_refusals?.N39F3?.write_end===x),'LOCAL_INLINE_N17_WRITE_ORDER');
 const writes=w.slice(x,y);
 check(equal(writes,b.writes)&&Array.isArray(e.attempts)&&e.attempts.length===cases.length&&cases.every(([label,endpoint,actor],j)=>{const z=e.attempts[j],v=writes[j];return z?.label===label&&z.actor_id===actor&&z.via==='AUTHENTICATED_API_PROBE'&&(z.http===403||label==='other-market'&&z.http===404)&&v?.key==='n17-'+label&&v.endpoint===endpoint&&v.state==='HTTP_ACK'&&v.http===z.http;}),'LOCAL_INLINE_N17_WRITE_SCOPE');
 return true;
}
function validateN18(p,b){
 check(b?.profile==='N18'&&b.status==='PASS'&&equal(b.order,p.order)&&[b.shipment_id,b.customs_id,b.admin_id].every(x=>UUID.test(x||''))&&/^EXP-\d{4}-\d{4,}$/.test(b.shipment_ref||'')&&/^[A-Za-z0-9_-]+$/.test(b.customs_reference||'')&&b.reason==='SIM-LOCAL-N18-HOLD-'+b.shipment_ref,'LOCAL_INLINE_N18_SCOPE');
 const s=p.steps.find(x=>x.id==='CUSTOMS')?.proof?.shipments;
 check(s?.length===1&&s[0].shipment_id===b.shipment_id&&s[0].shipment_ref===b.shipment_ref&&s[0].customs_id===b.customs_id&&s[0].customs_reference===b.customs_reference&&s[0].customs_actor_id===b.admin_id&&s[0].stage==='local_delivery','LOCAL_INLINE_N18_NOMINAL_LINK');
 const z=b.released_proof,h=z?.held,r=z?.released,o=b.oracle;
 check(h?.length===1&&h[0].status==='held'&&h[0].held_by===b.admin_id&&h[0].released_by==null&&h[0].reason===b.reason&&r?.length===1&&r[0].status==='released'&&r[0].held_by===b.admin_id&&r[0].released_by===b.admin_id&&r[0].reason===b.reason,'LOCAL_INLINE_N18_HOLD_ACTORS');
 check(z.baseline?.stage==='arrived'&&z.baseline.customs_shipment_id===b.customs_id&&z.baseline.receipts===0&&equal(z.baseline,z.after)&&z.before?.stage==='arrived'&&z.before.record?.id===b.customs_id&&z.before.record.status==='pending'&&z.before.record.holds===0&&z.before.record.customs_paid_kmf===null&&equal(z.before,z.restored)&&HASH.test(z.screenshot||'')&&o?.held_by_role==='admin'&&o.events_during_hold===0&&o.stage==='customs_released'&&o.customs_paid_kmf===0,'LOCAL_INLINE_N18_ORACLE');
 const prefix='/api/admin/workspaces/shipping-customs/market/KM',customs=prefix+'/customs/shipments/'+b.customs_reference,journey=prefix+'/international/'+b.shipment_ref;
 const cases=[['hold',customs+'/hold'],['customs-amount',journey+'/customs-amount'],['transition',journey+'/transition'],['release-hold',customs+'/release']];
 const x=b.write_start,y=b.write_end,w=p.writes,key='customs-'+b.shipment_id+'-';
 check(Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=1&&y-x===4&&y+2<w.length&&w[x-1]?.key===key+'customs-link'&&w[y]?.key===key+'customs-amount'&&w[y+1]?.key===key+'customs-release'&&w[y+2]?.key===key+'local-delivery','LOCAL_INLINE_N18_WRITE_ORDER');
 const writes=w.slice(x,y);
 check(equal(writes,b.writes)&&cases.every(([label,endpoint],j)=>{const v=writes[j];return v?.key==='n18-'+label&&v.endpoint===endpoint&&v.state==='HTTP_ACK'&&(j===0||j===3?[200,201].includes(v.http):v.http===409);})&&z.attempts?.length===2&&z.attempts.every((a,j)=>a.label===cases[j+1][0]&&a.http===409&&a.via==='AUTHENTICATED_API_PROBE'),'LOCAL_INLINE_N18_WRITE_SCOPE');
 return true;
}
function validateN29(p,b){
 check(b?.profile==='N29'&&b.status==='PASS'&&equal(b.order,p.order)&&UUID.test(b.session_id||'')&&b.agent_id===p.actor_scope?.agent_id&&b.client_id===p.actor_scope?.user_id&&UUID.test(b.agent_id||'')&&UUID.test(b.client_id||'')&&b.agent_id!==b.client_id,'LOCAL_INLINE_N29_SCOPE');
 const e=b.evidence,o=b.oracle,labels=['wrong-role','session-expired'],codes=[403,401];
 check(e?.credential_recorded===false&&HASH.test(b.screenshot||'')&&e.attempts?.length===2&&e.attempts.every((z,j)=>z.label===labels[j]&&z.http===codes[j]&&z.via==='API_PROBE')&&o?.order_status==='available'&&o.collected_scans===0&&o.session_status==='ISSUED'&&equal(o.attempts,e.attempts.map(z=>({label:z.label,http:z.http,code:z.code||null}))),'LOCAL_INLINE_N29_ORACLE');
 const x=b.write_start,y=b.write_end,w=p.writes,root='/api/pickup/client-session';
 check(Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=1&&y-x===2&&y<w.length&&w[x-1]?.key==='credential'&&w[y]?.key==='edge-foreign-valid-credential','LOCAL_INLINE_N29_WRITE_ORDER');
 const writes=w.slice(x,y);
 check(equal(writes,b.writes)&&writes.every((z,j)=>z.key==='edge-'+labels[j]&&z.endpoint===root+'/open'&&z.state==='HTTP_ACK'&&z.http===codes[j])&&w.some(z=>z.key==='edge-cleanup'&&z.endpoint===root+'/'+b.session_id+'/cancel'&&z.state==='HTTP_ACK'&&z.http===200),'LOCAL_INLINE_N29_WRITE_SCOPE');
 return true;
}
function assertRelaySource(source,identity){
 const p=source.proof,profile=source.key==='N22-KM'?'N22':'N21',stages=require('../canonical/stage-registry')[profile+'_STAGE_IDS'];
 check(source.key===profile+'-KM'&&HASH.test(source.sha256||'')&&p?.schema==='G6_LOCAL_STOCK_V1'&&p.scenario_id===profile&&p.market==='KM'&&p.sha===identity.sha&&p.db_fingerprint===identity.db_fingerprint&&p.external_effects===false&&p.full_chain_certified===false&&p.verdict==='LOCAL_'+profile+'_V2_TECHNICAL_ONLY'&&p.execution_mode!==MODE,'LOCAL_INLINE_N29_SOURCE');
 check(UUID.test(p.order?.id||'')&&p.order.reference?.startsWith('KM-')&&p.steps?.length===stages.length&&p.steps.every((z,j)=>z.id===stages[j]&&z.state==='PASS'&&HASH.test(z.evidence_sha256||''))&&p.steps[0].proof?.order?.id===p.order.id&&p.steps[0].proof?.order?.reference===p.order.reference&&p.writes?.length>0&&p.writes.every(z=>z.state==='HTTP_ACK'),'LOCAL_INLINE_N29_SOURCE_PROOF');
 const o=p.steps.at(-1).proof;
 check(o?.order_status==='available'&&o.collected_scans===0&&o.session_status==='CANCELLED','LOCAL_INLINE_N29_SOURCE_ORACLE');
 return p;
}
function validateN21(p,b){
 check(b?.profile==='N21'&&b.status==='PASS'&&p.scenario_id==='N22'&&equal(b.order,p.order)&&[b.session_id,b.agent_id,b.foreign_agent_id,b.foreign_relais_id].every(x=>UUID.test(x||''))&&b.agent_id===p.actor_scope?.agent_id&&b.foreign_agent_id!==b.agent_id&&b.foreign_relais_id!==p.actor_scope?.relais_id,'LOCAL_INLINE_N21_SCOPE');
 const e=b.evidence,o=b.oracle,labels=['foreign-valid-credential','foreign-session-read','order_by_id','order_by_ref','parcels','relay_list','foreign-scan','foreign-confirm','cleanup'];
 check(e?.credential_recorded===false&&e.legitimate_session_read===true&&e.legitimate_order_read===true&&e.session_id===b.session_id&&e.foreign_agent_id===b.foreign_agent_id&&e.foreign_relais_id===b.foreign_relais_id&&e.attempts?.length===labels.length&&e.attempts.every((z,j)=>z.label===labels[j]&&z.via===(j>=1&&j<=5?'API_GET':'API_PROBE')&&(j===8?z.http===200:j>=2&&j<=5?[200,403,404].includes(z.http):[403,404].includes(z.http)))&&HASH.test(b.screenshot||''),'LOCAL_INLINE_N21_ATTEMPTS');
 check(o?.order_status==='available'&&o.collected_scans===0&&o.session_status==='CANCELLED'&&o.selected===0&&equal(o.before,o.after)&&o.before?.status==='available'&&o.before.collected_scans===0&&o.before.qty_collected===0,'LOCAL_INLINE_N21_ORACLE');
 const x=b.write_start,y=b.write_end,w=p.writes,root='/api/pickup/client-session',url=root+'/'+b.session_id;
 const cases=[['edge-foreign-valid-credential',root+'/open',e.attempts[0].http],['open',root+'/open',200],['edge-foreign-scan',url+'/scan',e.attempts[6].http],['edge-foreign-confirm',url+'/confirm',e.attempts[7].http],['edge-cleanup',url+'/cancel',200]];
 check(Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=1&&y-x===5&&y<w.length&&w[y]?.key==='edge-b-credential'&&(w[x-1]?.key==='credential'||w[x-1]?.key==='edge-session-expired'&&p.checkpoint_refusals?.N29?.write_end===x),'LOCAL_INLINE_N21_WRITE_ORDER');
 const writes=w.slice(x,y);
 check(equal(writes,b.writes)&&cases.every(([key,endpoint,http],j)=>writes[j]?.key===key&&writes[j].endpoint===endpoint&&writes[j].http===http&&writes[j].state==='HTTP_ACK'),'LOCAL_INLINE_N21_WRITE_SCOPE');
 const final=p.steps.find(z=>z.id==='N22_TWO_RELAYS_ATTEMPTS')?.proof;
 check(final?.bidirectional===true&&UUID.test(final.second_order_id||'')&&final.second_order_id!==p.order.id&&equal(final.attempts?.slice(0,labels.length),e.attempts),'LOCAL_INLINE_N21_N22_LINK');
 return true;
}
function assertSavSource(source,identity){
 const p=source.proof,stages=require('../canonical/stage-registry').N26B_STAGE_IDS;
 check(source.key==='N26-N26b-KM'&&HASH.test(source.sha256||'')&&p?.schema==='G6_LOCAL_STOCK_V1'&&p.scenario_id==='N26b'&&p.market==='KM'&&p.sha===identity.sha&&p.db_fingerprint===identity.db_fingerprint&&p.external_effects===false&&p.full_chain_certified===false&&p.certified===false&&p.verdict==='LOCAL_N26b_SAV_TECHNICAL_ONLY'&&p.execution_mode!==MODE,'LOCAL_INLINE_N25_SOURCE');
 check(UUID.test(p.order?.id||'')&&p.order.reference?.startsWith('KM-')&&p.steps?.length===stages.length&&p.steps.every((z,j)=>z.id===stages[j]&&z.state==='PASS'&&HASH.test(z.evidence_sha256||''))&&equal(p.steps[0].proof?.order,p.order)&&p.writes?.length>0&&p.writes.every(z=>z.state==='HTTP_ACK'),'LOCAL_INLINE_N25_SOURCE_PROOF');
 return p;
}
function validateN25(p,b){
 check(b?.profile==='N25'&&b.status==='PASS'&&p.scenario_id==='N26b'&&equal(b.order,p.order)&&[b.request_id,b.item_id,b.relay_id].every(x=>UUID.test(x||''))&&b.relay_id===p.actor_scope?.relais_id&&Number.isSafeInteger(b.stock_before)&&b.stock_before>=0&&HASH.test(b.screenshot||''),'LOCAL_INLINE_N25_SCOPE');
 const o=b.oracle,a=b.attempts,r=b.receipt;
 check(o?.dossiers===1&&o.physical_receipts===1&&o.compensations===0&&o.wallet_credits===0&&o.refunds===0&&o.stock_unchanged===true&&['open','processing'].includes(o.dossier_status)&&b.finance&&typeof b.finance==='object'&&r?.request_id===b.request_id&&r.relay_id===b.relay_id&&Number(r.quantity)===1,'LOCAL_INLINE_N25_ORACLE');
 check(a?.length===3&&a[0].label==='sav-duplicate-dossier'&&[400,409,422].includes(a[0].http)&&a[1].label==='sav-replay-intake'&&a[1].http===200&&a[1].replayed===true&&a[2].label==='sav-altered-intake'&&[400,409,422].includes(a[2].http),'LOCAL_INLINE_N25_ATTEMPTS');
 const x=b.write_start,y=b.write_end,w=p.writes,cases=[['sav-create','/api/relay/returns',[200,201]],['sav-intake','/api/relay/returns/intake',[201]],...a.map((z,j)=>[z.label,j===0?'/api/relay/returns':'/api/relay/returns/intake',[z.http]])];
 check(Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=1&&y-x===5&&y<w.length&&w[x-1]?.key==='confirm'&&w[y]?.key==='sav-wallet'&&w[y].endpoint==='/api/relay/returns/'+b.request_id+'/compensation'&&[200,201].includes(w[y].http),'LOCAL_INLINE_N25_WRITE_ORDER');
 const writes=w.slice(x,y);
 check(equal(writes,b.writes)&&cases.every(([key,endpoint,statuses],j)=>writes[j]?.key===key&&writes[j].endpoint===endpoint&&writes[j].state==='HTTP_ACK'&&statuses.includes(writes[j].http)),'LOCAL_INLINE_N25_WRITE_SCOPE');
 const action=p.steps.find(z=>z.id==='N26B_SAV_COMPENSATION_DECISION')?.proof,final=p.steps.find(z=>z.id==='N26B_SAV_COMPENSATION_ORACLE')?.proof?.oracle;
 check(action?.request_id===b.request_id&&action.stock_before===b.stock_before&&equal(action.attempts,a)&&action.decision?.request_id===b.request_id&&action.decision.movement==='wallet_credit'&&action.decision.currency==='KMF'&&UUID.test(action.decision.wallet_transaction_id||'')&&final?.wallet_transaction_id===action.decision.wallet_transaction_id&&final.dossiers===1&&final.physical_receipts===1&&final.wallet_receipts===1&&final.payer_matches_order===true&&final.refunds===0&&final.psp_intents===0&&final.stock_unchanged===true,'LOCAL_INLINE_N25_N26B_LINK');
 return true;
}
function assertDashboardSource(source,identity){
 const p=source.proof,stages=require('../canonical/stage-registry').N32_STAGE_IDS;
 check(source.key==='N32-KM'&&HASH.test(source.sha256||'')&&p?.schema==='G6_LOCAL_STOCK_V1'&&p.scenario_id==='N32'&&p.market==='KM'&&p.sha===identity.sha&&p.db_fingerprint===identity.db_fingerprint&&p.external_effects===false&&p.certified===false&&p.full_chain_certified===false&&p.verdict==='LOCAL_N32_CROSS_MARKET_TECHNICAL_ONLY'&&p.execution_mode!==MODE,'LOCAL_INLINE_N30_SOURCE');
 check(UUID.test(p.order?.id||'')&&p.order.reference?.startsWith('KM-')&&p.steps?.length===stages.length&&p.steps.every((z,j)=>z.id===stages[j]&&z.state==='PASS'&&HASH.test(z.evidence_sha256||''))&&equal(p.steps[0].proof?.order,p.order)&&p.writes?.length>0&&p.writes.every(z=>z.state==='HTTP_ACK'),'LOCAL_INLINE_N30_SOURCE_PROOF');
 const end=p.steps.at(-1).proof;
 check(end?.oracle?.status==='available'&&end.oracle.collected_scans===0&&end.oracle.qty_collected===0&&equal(end.before,end.after),'LOCAL_INLINE_N30_SOURCE_ORACLE');
 return p;
}
function validateN30(p,b){
 const z=b?.before,a=b?.reads,o=b?.oracle;
 check(b?.profile==='N30'&&b.status==='PASS'&&p.scenario_id==='N32'&&equal(b.order,p.order)&&UUID.test(b.admin_id||'')&&b.admin_id!==p.actor_scope?.agent_id&&b.admin_id!==p.actor_scope?.user_id&&z?.id===p.order.id&&z.reference===p.order.reference&&z.user_id===p.actor_scope?.user_id&&z.relais_id===p.actor_scope?.relais_id&&z.market==='KM'&&z.status==='available'&&z.payment_status==='paid'&&z.fulfillment_source==='LOCAL_STOCK'&&Number(z.quantity)===1&&typeof z.simulation_scope==='string'&&z.simulation_scope.length>0&&equal(z,b.after),'LOCAL_INLINE_N30_SCOPE');
 check(a?.via==='AUTHENTICATED_CHROMIUM_CONTEXT_GET_NOT_UI'&&a.order360?.http===200&&a.order360.status===z.status&&a.order360.payment_status===z.payment_status&&Number(a.order360.total_kmf)===Number(z.total_kmf)&&a.order360.simulation_scope===z.simulation_scope&&a.order360.items===1&&a.order360.quantity===1&&Number.isSafeInteger(a.order360.parcels)&&a.order360.parcels>=0&&a.commerce?.http===200&&Number(a.commerce.ca_value)>=0&&Date.parse(a.commerce.from)<Date.parse(a.commerce.to),'LOCAL_INLINE_N30_READS');
 check(o?.order_360_matches_pg===true&&o.order_in_window===true&&o.order_simulation_scope===z.simulation_scope&&Number(o.scoped_fixtures_excluded_kmf)>0&&Number(o.kpi_ca_pg)===Number(o.kpi_ca_api)&&Number(o.kpi_ca_api)===Number(a.commerce.ca_value),'LOCAL_INLINE_N30_ORACLE');
 const x=b.write_start,w=p.writes;
 check(Number.isSafeInteger(x)&&x>=1&&x<w.length&&b.write_end===x&&Array.isArray(b.writes)&&b.writes.length===0&&w[x-1]?.key==='local-receipt'&&w[x-1].endpoint==='/api/orders/'+p.order.id+'/local-relay-receipt'&&w[x]?.key==='n32-client-role','LOCAL_INLINE_N30_WRITE_ORDER');
 return true;
}
function validIsolatedN38(p,identity,market='KM'){
 return p?.scope==='DEDICATED_LOCAL_POSTGRES_INTEGRATION_FIXTURE'&&p.profile==='N38'&&p.market===market&&p.sha===identity.sha&&p.database==='komerce_n38_test'&&p.passed_tests===1&&HASH.test(p.source_sha256||'')&&HASH.test(p.report_sha256||'')&&p.failure_leg==='PDF_WRITE_FAILURE_AFTER_COMMIT_RECOVERED_IDEMPOTENTLY'&&p.same_campaign_order===false&&p.external_effects===false;
}
function validateN38(p,b){
 const d=b?.dry_run,o=b?.oracle,x=b?.write_start,w=p.writes;
 check(b?.profile==='N38'&&b.status==='PASS'&&p.scenario_id==='M01'&&equal(b.order,p.order)&&b.collection_scan_id===p.pickup?.collection_scan_id&&UUID.test(b.collection_scan_id||'')&&UUID.test(b.admin_id||'')&&b.admin_id!==p.actor_scope?.agent_id&&b.admin_id!==p.actor_scope?.user_id&&validIsolatedN38(b.isolated_failure_and_recovery,p)&&b.same_campaign_order===false&&b.full_postcommit_failure_certification===false,'LOCAL_INLINE_N38_SCOPE');
 check(d?.via==='API_PROBE_NO_SCREEN_GESTURE'&&d.http===200&&d.dry_run===true&&d.issued===0&&d.failed===0&&d.families&&typeof d.families==='object'&&Object.keys(d.families).length>0,'LOCAL_INLINE_N38_DRY_RUN');
 check(o?.handoffs===1&&o.invoices<=1&&o.duplicate_documents===0&&o.pickup_proof_duplicates===0&&o.real_sends===0&&o.failure_leg==='NOT_PROVEN_NO_FAULT_INJECTION_ON_STAGING'&&o.missing_for_order?.invoice===(o.invoices===1&&o.invoice_pdf===1?0:1)&&o.missing_for_order?.pickup_proof===o.handoffs-o.pickup_proofs&&o.resume_detects_missing===(o.missing_for_order.invoice+o.missing_for_order.pickup_proof>0)&&equal(o.dry_run_global_missing,Object.fromEntries(Object.entries(d.families).map(([k,v])=>[k,v.missing])))&&(!o.missing_for_order.invoice||d.families.invoice?.missing>=1)&&(!o.missing_for_order.pickup_proof||d.families.pickup_proof?.missing>=1)&&b.finance&&typeof b.finance==='object','LOCAL_INLINE_N38_ORACLE');
 check(Number.isSafeInteger(x)&&x>=1&&b.write_end===x+1&&b.write_end===w.length&&equal(b.writes,w.slice(x))&&w[x].key==='n38-reconcile-dry-run'&&w[x].endpoint==='/api/admin/documents/reconcile'&&w[x].state==='HTTP_ACK'&&w[x].http===200,'LOCAL_INLINE_N38_WRITE_SCOPE');
 return true;
}
function validateCancellation(profile,p,b){
 const a=b?.steps?.[0]?.proof,o=b?.steps?.[1]?.proof,x=b?.write_start,y=b?.write_end,w=p.writes;
 check(b?.profile===profile&&b.status==='PASS'&&equal(b.order,p.order)&&b.client_id===p.actor_scope?.user_id&&UUID.test(b.client_id||'')&&b.steps?.length===2&&b.steps.every((z,j)=>z.state==='PASS'&&z.id===profile+(j?'_CANCEL_EFFECTS_ORACLE':'_CLIENT_CANCEL_ATTEMPT'))&&b.pending===null,'LOCAL_INLINE_N39_SCOPE');
 check(a?.attempt?.button_visible===true&&a.attempt.request_sent===true&&a.attempt.message_visible===true&&[403,422].includes(a.attempt.http)&&HASH.test(a.screenshot||'')&&a.before?.commitments>=1&&a.before.active_lines>=1&&a.before.credits===0&&a.before.refunds===0&&a.before.psp_intents===0&&equal(a.before,a.after)&&o?.oracle?.status===a.before.status&&o.oracle.status!=='cancelled'&&o.oracle.wallet_credits===0&&o.oracle.refunds===0&&o.oracle.client_http===a.attempt.http&&o.fx_snapshot_unchanged===true&&o.finance&&typeof o.finance==='object','LOCAL_INLINE_N39_ORACLE');
 check(Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=1&&y===x+1&&y<w.length&&equal(b.writes,w.slice(x,y))&&w[x].key==='cancel-'+profile&&w[x].endpoint==='/api/orders/'+p.order.id+'/cancel'&&w[x].state==='HTTP_ACK'&&w[x].http===a.attempt.http,'LOCAL_INLINE_N39_WRITE_SCOPE');
 if(profile==='N39F2'){
  check(w[x-1]?.key==='internal-submit'&&w[y]?.key==='sim-local-sent'&&o.oracle.commitments===a.before.commitments&&p.steps.find(z=>z.id==='HUB_COMMITMENT')?.proof?.pos?.length===1,'LOCAL_INLINE_N39_F2_BOUNDARY');
 }else{
  const sh=p.steps.find(z=>z.id==='HUB_SHIPMENT')?.proof?.shipments;
  check(sh?.length===1&&sh[0].stage==='handed_over'&&b.shipment_id===sh[0].shipment_id&&b.shipment_ref===sh[0].shipment_ref&&b.shipment_before?.stage==='handed_over'&&equal(b.shipment_before,b.shipment_after)&&(w[x-1]?.key==='handover-'+sh[0].box_id||w[x-1]?.key==='n16-advance'&&p.checkpoint_refusals?.N16?.late_start+4===x)&&(w[y]?.key==='carrier-'+b.shipment_id+'-carrier-accepted'||w[y]?.key==='n17-release-hold'&&p.checkpoint_refusals?.N17?.write_start===y),'LOCAL_INLINE_N39_F3_BOUNDARY');
 }
 return true;
}
function validateN40(p,b){
 const a=b?.before,z=b?.oracle,x=b?.write_start,y=b?.write_end,w=p.writes,po=p.steps.find(s=>s.id==='HUB_PO')?.proof?.pos;
 check(b?.profile==='N40'&&b.status==='PASS'&&equal(b.order,p.order)&&UUID.test(b.po_id||'')&&po?.length===1&&po[0].id===b.po_id&&po[0].lines?.length===1&&b.line_id===po[0].lines[0].id&&b.quoted===po[0].lines[0].unit_price&&b.typed_quantity===po[0].lines[0].quantity&&b.typed_price===Math.round(b.quoted*1.1*100)/100+0.01&&b.typed_price!==b.quoted,'LOCAL_INLINE_N40_SCOPE');
 check([400,409,422].includes(b.confirm?.http)&&b.via==='AUTHENTICATED_API_PROBE'&&HASH.test(b.screenshot||'')&&a?.header?.status==='notified'&&a.lines?.length===1&&a.lines[0].id===b.line_id&&a.lines[0].confirmed_quantity===null&&a.lines[0].confirmed_unit_price===null&&a.commitments===1&&a.payment_authorizations===0&&a.manual_executions===0&&a.external_orders===0&&a.external_payments===0&&a.hub_units===0&&a.hub_allocations===0&&equal(a,b.after)&&z?.po_status==='notified'&&z.quoted===b.quoted&&z.confirmed_price===null&&z.client_http===b.confirm.http&&z.payments===0&&b.finance,'LOCAL_INLINE_N40_ORACLE');
 check(Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&x>=1&&y===x+1&&y<w.length&&equal(b.writes,w.slice(x,y))&&w[x-1]?.key==='sim-local-sent'&&w[y]?.key==='sim-local-confirm'&&w[x]?.key==='negative-N40-confirm'&&w[x].endpoint==='/api/purchasing/po/'+b.po_id+'/confirm'&&w[x].state==='HTTP_ACK'&&w[x].http===b.confirm.http,'LOCAL_INLINE_N40_WRITE_SCOPE');
 return true;
}
function validateCheckpoint(profile,p,b){
 if(['N39F2','N39F3'].includes(profile))return validateCancellation(profile,p,b);
 if(profile==='N40')return validateN40(p,b);
 if(profile==='N38')return validateN38(p,b);
 if(profile==='N30')return validateN30(p,b);
 if(profile==='N25')return validateN25(p,b);
 if(profile==='N21')return validateN21(p,b);
 if(profile==='N29')return validateN29(p,b);
 if(profile==='N18')return validateN18(p,b);
 if(profile==='N16')return validateN16(p,b);
 if(profile==='N17')return validateN17(p,b);
 check(PROFILES.includes(profile)&&b?.status==='PASS'&&b.profile===profile&&UUID.test(b.po_id||'')&&equal(b.order,p.order),'LOCAL_INLINE_REFUSAL_SCOPE');
 const stages=STAGES[profile];check(b.pending===null&&b.steps?.length===2&&b.steps.every((x,i)=>x.id===stages[i]&&x.state==='PASS'),'LOCAL_INLINE_REFUSAL_STAGES');
 const a=b.steps[0].proof,o=b.steps[1].proof;
 check(HASH.test(a?.screenshot||'')&&Array.isArray(a.screen)&&Array.isArray(a.attempts)&&o?.finance&&o.external_supplier_orders===0,'LOCAL_INLINE_REFUSAL_EVIDENCE');
 const tails=profile==='N11'?['submit','sent','confirm']:['authorize-payment'];
 check(a.attempts.length===tails.length&&tails.every(t=>a.attempts.filter(x=>x.tail===t).length===1)&&a.attempts.every(x=>acceptRefusal(x.tail,x.http,x.code)),'LOCAL_INLINE_REFUSAL_HTTP');
 const facts=o.oracle;
 check(facts?.payment_authorizations===0&&facts.supplier_payments===0&&(profile==='N11'?facts.po_status==='draft'&&facts.commitments===0&&facts.manual_executions===0&&facts.hub_units===0:facts.po_status==='confirmed'&&facts.commitments===1&&facts.commitment_proof==='SIM-LOCAL-COMMIT-'+b.po_id&&a.directorCheck?.commitment_grant===true&&a.directorCheck.payment_grant===true),'LOCAL_INLINE_REFUSAL_ORACLE');
 check(Number.isSafeInteger(b.write_start)&&Number.isSafeInteger(b.write_end)&&b.write_start>=1&&b.write_end-b.write_start===tails.length&&b.write_end<p.writes.length,'LOCAL_INLINE_REFUSAL_WRITE_RANGE');
 const writes=p.writes.slice(b.write_start,b.write_end);
 check(equal(writes,b.writes)&&writes.every((x,i)=>x.state==='HTTP_ACK'&&x.http===a.attempts[i].http&&x.endpoint==='/api/purchasing/po/'+b.po_id+'/'+a.attempts[i].tail),'LOCAL_INLINE_REFUSAL_WRITE_SCOPE');
 const prior=profile==='N11'?'prepare-po':'sim-local-confirm',next=profile==='N11'?'commitment':'internal-payment-auth';
 check(p.writes[b.write_start-1]?.key===prior&&p.writes[b.write_end]?.key===next&&p.steps.find(x=>x.id==='HUB_PO')?.proof?.pos?.length===1&&p.steps.find(x=>x.id==='HUB_PO').proof.pos[0].id===b.po_id,'LOCAL_INLINE_REFUSAL_CHECKPOINT_ORDER');
 return true;
}
function makeResult(profile,source,identity){
 const p=profile==='N30'?assertDashboardSource(source,identity):profile==='N25'?assertSavSource(source,identity):['N21','N29'].includes(profile)?assertRelaySource(source,identity):assertSource(source,identity,'KM');check(sourceKeys(profile).includes(source.key),'LOCAL_INLINE_REFUSAL_SOURCE');
 const b=p.checkpoint_refusals?.[profile];validateCheckpoint(profile,p,b);
 return {schema:'G6_LOCAL_INLINE_REFUSAL_V1',execution_mode:MODE,scenario_id:profile,market:'KM',sha:identity.sha,db_fingerprint:identity.db_fingerprint,order:p.order,source:{key:source.key,proof_sha256:source.sha256},checkpoint:b,refusal_posts:profile==='N38'?0:['N18','N25'].includes(profile)?2:profile==='N21'?3:b.writes.length,committed_business_effects:['N18','N25'].includes(profile)?2:0,...(profile==='N18'?{authorized_hold_and_release_posts:2,refusal_business_effects:0}:profile==='N21'?{authorized_session_open_and_cancel_posts:2}:profile==='N25'?{authorized_dossier_and_intake_posts:2,idempotent_replays:1,automatic_compensations:0}:profile==='N38'?{authorized_dry_run_posts:1,isolated_failure_and_recovery:true,same_campaign_order:false}:{}),external_effects:false,certified:false,full_chain_certified:false,verdict:'LOCAL_'+profile+(['N39F2','N39F3'].includes(profile)?'_CANCEL_TECHNICAL_ONLY':profile==='N38'?'_SUFFIX_TECHNICAL_ONLY':profile==='N30'?'_DASHBOARD_TRUTH_TECHNICAL_ONLY':profile==='N25'?'_SAV_TECHNICAL_ONLY':['N21','N29'].includes(profile)?'_V2_TECHNICAL_ONLY':['N16','N17','N18'].includes(profile)?'_LOGISTICS_TECHNICAL_ONLY':'_PURCHASING_REFUSAL_TECHNICAL_ONLY'),limits:[profile==='N38'?'Independent verified isolated PDF fault/recovery plus real nominal-order reconciliation dry-run and PG oracle; no same-order fault injection':profile==='N30'?'Authenticated dashboard GET and independent PG oracle; no business writes or dashboard UI certification':profile==='N25'?'Actual dossier and physical intake, two refusals and one idempotent replay; independent oracle before any administrative compensation':profile==='N18'?'Two intentional hold/release writes and two refused writes; canonical PG oracle before local delivery':'Actual refusal probes and independent PG oracles at the nominal checkpoint; later nominal operations are not part of this refusal verdict','No replay of the nominal order; technical qualification only']};
}
function assertResult(c,p){
 return PROFILES.includes(c.profile)&&c.market==='KM'&&p?.schema==='G6_LOCAL_INLINE_REFUSAL_V1'&&p.execution_mode===MODE&&sourceKeys(c.profile).includes(p.source?.key)&&HASH.test(p.source.proof_sha256||'')&&p.checkpoint?.profile===c.profile&&p.checkpoint.status==='PASS'&&equal(p.order,p.checkpoint.order)&&p.refusal_posts===(['N30','N38'].includes(c.profile)?0:c.profile==='N11'?3:c.profile==='N16'?5:c.profile==='N17'?9:c.profile==='N21'?3:['N18','N25','N29'].includes(c.profile)?2:1)&&p.committed_business_effects===(['N18','N25'].includes(c.profile)?2:0)&&(c.profile!=='N18'||p.authorized_hold_and_release_posts===2&&p.refusal_business_effects===0)&&(c.profile!=='N21'||p.authorized_session_open_and_cancel_posts===2)&&(c.profile!=='N25'||p.authorized_dossier_and_intake_posts===2&&p.idempotent_replays===1&&p.automatic_compensations===0)&&(c.profile!=='N38'||p.authorized_dry_run_posts===1&&p.isolated_failure_and_recovery===true&&p.same_campaign_order===false)&&p.external_effects===false&&p.certified===false&&p.full_chain_certified===false;
}
function assertLink(c,result,source,identity){
 check(assertResult(c,result)&&equal(result,makeResult(c.profile,source,identity)),'LOCAL_INLINE_REFUSAL_LINK_DRIFT');return true;
}
module.exports={MODE,SOURCE,PROFILES,STAGES,sourceKey,sourceKeys,targetKey,eligible,holdUncertain,validIsolatedN38,validateCheckpoint,makeResult,assertResult,assertLink};
