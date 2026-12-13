/** @komerce-arch-lite
 * @role g6-local-m06-stage-checkpoint
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Enforce pre-mutation intents and independent readback for each existing M06 adapter.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const journal=require('./recipe-journal');
const {graphFor}=require('../canonical/stage-registry');
const check=(v,code)=>{if(!v)throw Error(code)};
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const ids=graphFor('M06').order;
function assertLocalDbIdentity(target,fp,expected){
 check(typeof expected==='string'&&/^[a-f0-9]{24}$/.test(expected)&&
  target?.name==='komerce_m06_test'&&target.host==='127.0.0.1'&&Number(target.port)===5433&&target.ro==='on'&&
  fp?.database==='komerce_m06_test'&&fp.fingerprint===expected,'LOCAL_DB_IDENTITY_MISMATCH');
}
function safeFailure(e){const m=String(e?.message||'');return /^[A-Z0-9_-]+$/.test(m)?m:(e?.name==='TimeoutError'?'LOCAL_UI_TIMEOUT':'LOCAL_UI_OR_READ_FAILURE');}
function childEnv(env=process.env){
 const keep=['systemroot','windir','temp','tmp','userprofile','appdata','localappdata','path','comspec','pathext','systemdrive','username','homedrive','homepath','programdata','node_path'];
 return {...Object.fromEntries(Object.entries(env).filter(([k])=>keep.includes(k.toLowerCase()))),NODE_ENV:'test',KOMERCE_ENV:'test',NO_PROXY:'*'};
}
function evidenceFile(cache,runId,stage){
 check(ids.includes(stage)&&/^[a-f0-9-]{36}$/i.test(runId),'LOCAL_EVIDENCE_COORDINATES_INVALID');
 return path.join(cache,stage==='BUYER'?'m06-buyer-proof-'+runId+'.json':'m06-stage-proof-'+runId+'-'+stage+'.json');
}
function verifiedEvidence(cache,state){
 const out={};
 for(const c of state.completed){
  const file=evidenceFile(cache,state.context.run_id,c.stage_id),bytes=fs.readFileSync(file);
  check(hash(bytes)===c.evidence_sha256,'LOCAL_EVIDENCE_HASH_DRIFT_'+c.stage_id);
  const proof=JSON.parse(bytes.toString('utf8'));
  check(proof.sha===state.context.sha&&proof.db_fingerprint===state.context.db_fingerprint&&proof.run_id===state.context.run_id&&proof.stage_id===c.stage_id&&proof.order?.id===state.order.order_id&&proof.order?.reference===state.order.order_reference,'LOCAL_EVIDENCE_SCOPE_DRIFT_'+c.stage_id);
  out[c.stage_id]=proof;
 }
 return out;
}
function validatePurchaseSentResume({out,state,reference,poId,orderId}){
 const stage='M06_MANUAL_PURCHASE';
 check(state.completed.length===4&&state.completed.every((c,i)=>c.stage_id===ids[i])&&state.pending?.stage_id===stage&&state.next_stage===stage&&state.order?.order_reference===reference&&state.order.order_id===orderId,'LOCAL_PURCHASE_RESUME_NOT_APPLICABLE');
 const bytes=fs.readFileSync(path.join(out,'progress.json')),p=JSON.parse(bytes.toString('utf8')),steps=p.steps||[];
 const expected=['BUYER:PASS','RELAY_CASH:RUNNING','RELAY_CASH:PASS','HUB_PO:RUNNING','HUB_PO:PASS','HUB_COMMITMENT:RUNNING','HUB_COMMITMENT:PASS',stage+':RUNNING',stage+':FAIL'];
 check(p.reference===reference&&p.order_id===orderId&&p.po_id===poId&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.certified===false&&steps.map(x=>x.id+':'+x.state).join('|')===expected.join('|')&&steps.at(-1).reason==='LOCAL_UI_TIMEOUT','LOCAL_PURCHASE_RESUME_PROGRESS_DRIFT');
 const endpoints=['/api/purchasing/po/prepare','/api/purchasing/po/'+poId+'/submit','/api/purchasing/po/'+poId+'/confirm'];
 check(p.role_refusals?.length===3&&p.role_refusals.every((x,i)=>x.endpoint===endpoints[i]&&x.status===403&&x.code==='HUB_PURCHASE_OWNER_REQUIRED'),'LOCAL_PURCHASE_RESUME_ROLE_PROOF_DRIFT');
 check(!fs.existsSync(path.join(out,'scope.json')),'LOCAL_PURCHASE_RESUME_ALREADY_COMPLETED');
 return {intent_id:state.pending.intent_id,progress_sha256:hash(bytes),po_id:poId};
}
function validateSavReadResume({out,state,reference}){
 const stage='M06_SAV_ORACLE',code='LOCAL_SAV_ELIGIBILITY_HTTP_404_RETURN_ORDER_NOT_FOUND';
 check(state.completed.length===13&&state.completed.every((x,i)=>x.stage_id===ids[i])&&state.pending?.stage_id===stage&&state.next_stage===stage&&state.order?.order_reference===reference,'LOCAL_SAV_RESUME_SCOPE');
 const pb=fs.readFileSync(path.join(out,'progress.json')),rb=fs.readFileSync(path.join(out,'report.json')),p=JSON.parse(pb),r=JSON.parse(rb),steps=p.steps||[];
 check(p.reference===reference&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.certified===false&&steps.length===15&&steps.slice(0,13).every((x,i)=>x.id===ids[i]&&x.state==='PASS')&&steps[13].id===stage&&steps[13].state==='RUNNING'&&steps[14].id===stage&&steps[14].state==='FAIL'&&steps[14].reason===code+' / eligibility-get','LOCAL_SAV_RESUME_PROGRESS_DRIFT');
 check(r.reference===reference&&r.environment==='LOCAL_TECHNICAL_ONLY'&&r.certified===false&&r.external_payment_executed===false&&r.verdict==='BLOCKED'&&Array.isArray(r.events)&&r.events.length===0&&r.pickup?.status==='collected'&&r.pickup.qty_collected===3&&r.pickup.session_status==='CONSUMED'&&r.pickup.collection_scans===1&&r.pickup.external_payments===0&&r.eligibility_http?.http===404&&r.eligibility_http.code==='RETURN_ORDER_NOT_FOUND'&&r.failure?.phase==='eligibility-get'&&r.failure.code===code&&!r.screen&&!r.form,'LOCAL_SAV_RESUME_REPORT_DRIFT');
 return {intent_id:state.pending.intent_id,progress_sha256:hash(pb),report_sha256:hash(rb)};
}
function onStatus(input,id,state,progress,{reconciliation=false}={}){
 if(state==='FAIL')return;
 check(input.journal?.context&&input.journal?.dir&&input.journal?.cache&&input.journal?.group?.length,'LOCAL_CHILD_JOURNAL_REQUIRED');
 const j=input.journal,st=journal.inspect(j.dir,j.context);
 check(st.order?.order_id===input.buyerProof.order.id&&st.order.order_reference===input.buyerProof.order.reference&&progress.reference===st.order.order_reference&&progress.environment==='LOCAL_TECHNICAL_ONLY'&&progress.certified===false,'LOCAL_CHILD_JOURNAL_SCOPE_DRIFT');
 if(state==='PASS'&&st.completed.some(c=>c.stage_id===id))return; // verified predecessor, never new evidence
 check(j.group.includes(id),'LOCAL_CHILD_STAGE_NOT_BOUND_'+id);
 if(state==='RUNNING'){
  if(id==='M06_SAV_ORACLE'&&input.savResume){
   const old=validateSavReadResume({out:input.savResume.archived,state:st,reference:st.order.order_reference});
   check(['intent_id','progress_sha256','report_sha256'].every(k=>old[k]===input.savResume[k]),'LOCAL_SAV_RESUME_INTENT_DRIFT');
   return;
  }
  if(id==='M06_SHIPMENT_HANDOVER'&&input.departureResume){
   const previous=validateAttachedDeparture({out:input.departureResume.archived,state:st,reference:st.order.order_reference,markerPath:departureMarker(input)});
   check(['dispatched','intent_id','progress_sha256','report_sha256','marker_sha256','shipment_id','shipment_ref','box_id','box_ref'].every(k=>previous[k]===input.departureResume[k]),'LOCAL_DEPARTURE_ATTACH_INTENT_DRIFT');
   return;
  }
  if(id==='M06_MANUAL_PURCHASE'&&input.purchaseResume){
   const previous=validatePurchaseSentResume({out:input.purchaseResume.archived,state:st,reference:st.order.order_reference,orderId:st.order.order_id,poId:input.purchaseResume.po_id});
   check(previous.intent_id===input.purchaseResume.intent_id&&previous.progress_sha256===input.purchaseResume.progress_sha256&&progress.po_id===previous.po_id,'LOCAL_PURCHASE_RESUME_INTENT_DRIFT');
   return;
  }
  if(id==='M06_FORWARDER'&&input.forwarderResume){
   check(st.completed.length===9&&st.pending?.stage_id===id&&st.pending.intent_id===input.forwarderResume.intent_id&&st.next_stage===id,'LOCAL_FORWARDER_RESUME_INTENT_DRIFT');
   const previous=validateForwarderNoWrite({out:input.forwarderResume.archived,runRoot:path.dirname(input.out),reference:st.order.order_reference,state:st});
   check(previous.progress_sha256===input.forwarderResume.progress_sha256,'LOCAL_FORWARDER_RESUME_PROOF_DRIFT');
   return; // Reuse the same durable intent; adapter independently checks PG before this point.
  }
  if(id==='M06_CUSTOMS'&&input.customsResume){
   check(st.completed.length===10&&st.pending?.stage_id===id&&st.pending.intent_id===input.customsResume.intent_id&&st.next_stage===id,'LOCAL_CUSTOMS_RESUME_INTENT_DRIFT');
   const previous=validateCustomsNoWrite({out:input.customsResume.archived,runRoot:path.dirname(input.out),reference:st.order.order_reference,state:st});
   check(previous.progress_sha256===input.customsResume.progress_sha256&&previous.report_sha256===input.customsResume.report_sha256,'LOCAL_CUSTOMS_RESUME_PROOF_DRIFT');
   return;
  }
  if(id==='M06_CLIENT_PICKUP'&&input.pickupResume){
   check(st.completed.length===12&&st.pending?.stage_id===id&&st.pending.intent_id===input.pickupResume.intent_id&&st.next_stage===id,'LOCAL_PICKUP_RESUME_INTENT_DRIFT');
   const previous=validatePickupResume({out:input.pickupResume.archived,runRoot:path.dirname(input.out),reference:st.order.order_reference,state:st});
   check(previous.progress_sha256===input.pickupResume.progress_sha256&&previous.report_sha256===input.pickupResume.report_sha256&&previous.marker_sha256===input.pickupResume.marker_sha256,'LOCAL_PICKUP_RESUME_PROOF_DRIFT');
   return;
  }
  journal.prepare(j.dir,j.context,id);
  return;
 }
 check(state==='PASS'&&st.pending?.stage_id===id&&st.next_stage===id,'LOCAL_CHILD_PASS_WITHOUT_INTENT');
 const progressBytes=fs.readFileSync(path.join(input.out,'progress.json'));
 const reportPath=path.join(input.out,'report.json');
 const reportBytes=fs.existsSync(reportPath)?fs.readFileSync(reportPath):null;
 const report=reportBytes?JSON.parse(reportBytes.toString('utf8')):null;
 const p=JSON.parse(progressBytes.toString('utf8'));
 if(reconciliation)validateDepartureArtifacts(input,p,report);
 else check(p.steps.at(-1)?.id===id&&p.steps.at(-1).state==='PASS','LOCAL_CHILD_PROGRESS_DRIFT');
 const worker=spawnSync(process.execPath,['--require',path.join(__dirname,'runner-network-guard.cjs'),path.join(__dirname,'m06-stage-oracle.js')],{
  input:JSON.stringify({root:input.root,pg:input.pg,sha:input.sha,fp:input.fingerprint,stage:id,order:input.buyerProof.order,simulationScope:input.simulationScope,fixture:input.buyerProof.fixture,report,po_id:input.po_id||progress.po_id||null,director_email:'e2e-hub-director@komerce.test'}),
  encoding:'utf8',env:childEnv(),windowsHide:true,timeout:60000,maxBuffer:1024*1024});
 if(worker.status!==0||worker.error){
  const reason=String(worker.stderr||'').trim();
  const safe=/^(?:LOCAL|G6|V44)_[A-Z0-9_]+$/.test(reason)?reason:'LOCAL_ORACLE_UNKNOWN';
  console.error('[ROUGE] ORACLE '+id+' / '+safe);
  throw Error('LOCAL_STAGE_ORACLE_FAILED_'+id);
 }
 let oracle;try{oracle=JSON.parse(worker.stdout.trim());}catch{throw Error('LOCAL_STAGE_ORACLE_BAD_OUTPUT');}
 check(oracle.stage_id===id&&oracle.order_id===st.order.order_id&&oracle.order_reference===st.order.order_reference&&oracle.independent_pg_readback===true,'LOCAL_STAGE_ORACLE_SCOPE_DRIFT');
 const proof={stage_id:id,sha:input.sha,db_fingerprint:input.fingerprint,run_id:j.context.run_id,order:input.buyerProof.order,
  verdict:'LOCAL_STAGE_READBACK_ONLY',environment:'LOCAL_TECHNICAL_ONLY',certified:false,
  progress:p,progress_sha256:hash(progressBytes),report_sha256:reportBytes?hash(reportBytes):null,oracle,
  group:j.name,artifacts_dir:input.out,...(reconciliation?{reconciliation:'EXISTING_HANDOVER_READ_ONLY',write_marker_sha256:hash(fs.readFileSync(departureMarker(input))),capture_sha256:hash(fs.readFileSync(path.join(input.out,'09-after.png')))}:{})};
 const bytes=Buffer.from(JSON.stringify(proof,null,2));
 const file=evidenceFile(j.cache,j.context.run_id,id);
 const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
 const done=journal.recordReadback(j.dir,j.context,{stage_id:id,intent_id:st.pending.intent_id,order:st.order,evidence_sha256:hash(bytes)});
 console.log('[VERT] '+done.completed.length+'/14 '+id);
}
function isShipmentReference(ref){return typeof ref==='string'&&/^EXP-\d{4}-\d{4,}$/.test(ref);}
function assertShipmentBinding(checkpoint,binding){
 check(isShipmentReference(checkpoint?.shipment_ref)&&checkpoint.shipment_ref===binding?.shipment_ref&&checkpoint.shipment_id===binding.shipment_id&&
 checkpoint.box_id===binding.box_id&&checkpoint.allocation_id===binding.allocation_id&&checkpoint.parcel_id===binding.parcel_id,'LOCAL_SHIPMENT_BINDING_DRIFT');
}
function departureMarker(input){return path.join(path.dirname(input.out),'m06-local-departure-'+input.buyerProof.order.reference+'.write-journal.json');}
function validateAttachedDeparture({out,state,reference,markerPath=path.join(path.dirname(out),'m06-local-departure-'+reference+'.write-journal.json')}){
 const id='M06_SHIPMENT_HANDOVER',keys=['open-shipment','attach-combox'];
 check(state.completed.length===8&&state.completed.every((x,i)=>x.stage_id===ids[i])&&state.pending?.stage_id===id&&state.next_stage===id&&state.order?.order_reference===reference,'LOCAL_DEPARTURE_ATTACH_RESUME_SCOPE');
 const pb=fs.readFileSync(path.join(out,'progress.json')),rb=fs.readFileSync(path.join(out,'report.json')),mb=fs.readFileSync(markerPath);
 const p=JSON.parse(pb),r=JSON.parse(rb),m=JSON.parse(mb),steps=p.steps||[];
 const dispatched=r.events?.length===3;
 if(dispatched)keys.push('dispatch-box');
 check(p.reference===reference&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.certified===false&&steps.length===10&&steps.slice(0,8).every((x,i)=>x.id===ids[i]&&x.state==='PASS')&&steps[8].id===id&&steps[8].state==='RUNNING'&&steps[9].id===id&&steps[9].state==='FAIL'&&steps[9].reason==='LOCAL_UI_TIMEOUT','LOCAL_DEPARTURE_ATTACH_PROGRESS_DRIFT');
 check(r.reference===reference&&r.environment==='LOCAL_TECHNICAL_ONLY'&&r.certified===false&&r.external_payment_executed===false&&r.events?.length===keys.length&&r.events.every((e,i)=>e.key===keys[i]&&e.http===(i===2?200:201))&&Boolean(r.after_dispatch)===dispatched&&!r.scan&&!r.handoff,'LOCAL_DEPARTURE_ATTACH_HTTP_DRIFT');
 check(m.length===keys.length&&m.every((x,i)=>x.key===keys[i]&&path.resolve(x.evidence)===path.resolve(path.dirname(markerPath),'departure')&&Number.isFinite(Date.parse(x.time))),'LOCAL_DEPARTURE_ATTACH_MARKER_DRIFT');
 const a=r.after_attach,b=a?.box?.[0],s=a?.shipments?.[0];
 check(a?.box?.length===1&&b.state==='PACKED'&&a.shipments.length===1&&s.id===r.shipment_id&&isShipmentReference(s.reference)&&s.stage==='hub_ready'&&s.hub_draft===true&&!s.forwarder_name&&!s.transport_mode&&a.shipmentLinks?.length===1&&a.shipmentLinks[0].shipment_id===s.id&&a.shipmentLinks[0].physical_unit_id===b.id&&a.parcelEvents?.length===0&&a.parcelItems?.every(x=>Number(x.qty_shipped)===0),'LOCAL_DEPARTURE_ATTACH_REPORT_DRIFT');
 if(dispatched){
  const z=r.after_dispatch;
  check(z?.box?.length===1&&z.box[0].id===b.id&&z.box[0].state==='DISPATCHED'&&z.shipments?.length===1&&z.shipments[0].id===s.id&&z.shipments[0].reference===s.reference&&z.shipments[0].stage==='hub_ready'&&z.shipmentLinks?.length===1&&z.shipmentLinks[0].physical_unit_id===b.id&&z.shipmentLinks[0].shipment_id===s.id&&z.parcelEvents?.length===0&&z.parcelItems?.every(x=>Number(x.qty_shipped)===0)&&z.custody?.some(e=>e.event_type==='STATE_TRANSITION'&&e.from_state==='PACKED'&&e.to_state==='DISPATCHED'&&e.actor_id)&&r.api_readback?.state==='DISPATCHED'&&r.api_readback.box_id===b.id&&r.api_readback.shipment_id===s.id&&r.api_readback.shipment_ref===s.reference&&r.api_readback.stage==='hub_ready','LOCAL_DEPARTURE_DISPATCH_REPORT_DRIFT');
 }
 for(const k of keys){const bytes=fs.readFileSync(path.join(out,k+'.png'));check(bytes.length>8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'LOCAL_DEPARTURE_ATTACH_CAPTURE_DRIFT');}
 return {dispatched,intent_id:state.pending.intent_id,progress_sha256:hash(pb),report_sha256:hash(rb),marker_sha256:hash(mb),shipment_id:s.id,shipment_ref:s.reference,box_id:b.id,box_ref:b.reference};
}
function validateDepartureArtifacts(input,p,report){
 const ref=input.buyerProof.order.reference, id='M06_SHIPMENT_HANDOVER';
 const steps=p?.steps||[],last=steps.at(-1),prior=steps.at(-2);
 check(p.reference===ref&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.certified===false&&
  steps.filter(x=>x.state==='PASS').map(x=>x.id).join(',')===ids.slice(0,9).join(',')&&
  steps.filter(x=>x.state==='RUNNING').length===1&&steps.some(x=>x.id===id&&x.state==='RUNNING')&&
  prior?.id===id&&prior.state==='PASS'&&last?.id===id&&last.state==='FAIL'&&last.reason==='LOCAL_STAGE_ORACLE_FAILED_'+id,'LOCAL_DEPARTURE_PROGRESS_NOT_RECONCILABLE');
 const keys=['open-shipment','attach-combox','dispatch-box','scan-handover','transition-handover'],http=[201,201,200,201,200];
 check(report?.verdict==='LOCAL_M06_SHIPMENT_HANDOVER_PASS'&&report.reference===ref&&report.environment==='LOCAL_TECHNICAL_ONLY'&&report.certified===false&&report.external_payment_executed===false&&
  report.events?.length===5&&report.events.every((e,i)=>e.key===keys[i]&&e.http===http[i]),'LOCAL_DEPARTURE_HTTP_PROOF_INCOMPLETE');
 const marker=read(departureMarker(input));
 check(Array.isArray(marker)&&marker.length===5&&marker.every((e,i)=>e.key===keys[i]&&path.resolve(e.evidence)===path.resolve(input.out)&&Number.isFinite(Date.parse(e.time))),'LOCAL_DEPARTURE_WRITE_MARKER_DRIFT');
 for(const name of [...keys,'09-after']){
  const b=fs.readFileSync(path.join(input.out,name+'.png'));
  check(b.length>8&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'LOCAL_DEPARTURE_CAPTURE_INVALID');
 }
}
function reconcileDeparture(input){
 const j=input.journal,st=journal.inspect(j.dir,j.context);
 check(st.completed.length===8&&st.pending?.stage_id==='M06_SHIPMENT_HANDOVER'&&st.next_stage==='M06_SHIPMENT_HANDOVER','LOCAL_DEPARTURE_RECONCILIATION_NOT_APPLICABLE');
 const p=read(path.join(input.out,'progress.json'));
 onStatus(input,'M06_SHIPMENT_HANDOVER','PASS',p,{reconciliation:true});
 console.log('[VERT] DEPART RAPPROCHE EN LECTURE SEULE — AUCUN POST REJOUE');
 return journal.inspect(j.dir,j.context);
}
function validateForwarderNoWrite({out,runRoot=path.dirname(out),reference,state}){
 check(state.completed.length===9&&state.pending?.stage_id==='M06_FORWARDER'&&state.next_stage==='M06_FORWARDER'&&state.order?.order_reference===reference,'LOCAL_FORWARDER_RESUME_NOT_APPLICABLE');
 check(!fs.existsSync(path.join(runRoot,'m06-local-forwarder-'+reference+'.write-journal.json')),'LOCAL_FORWARDER_WRITE_JOURNAL_EXISTS_RECONCILE_BEFORE_RETRY');
 const bytes=fs.readFileSync(path.join(out,'progress.json')),p=JSON.parse(bytes.toString('utf8')),steps=p.steps||[];
 check(p.reference===reference&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.certified===false&&steps.length===11&&steps.slice(0,9).every((x,i)=>x.id===ids[i]&&x.state==='PASS')&&steps[9].id==='M06_FORWARDER'&&steps[9].state==='RUNNING'&&steps[10].id==='M06_FORWARDER'&&steps[10].state==='FAIL','LOCAL_FORWARDER_NO_WRITE_PROGRESS_DRIFT');
 const reportPath=path.join(out,'report.json');
 if(fs.existsSync(reportPath)){
  const r=read(reportPath);
  check(r.reference===reference&&r.environment==='LOCAL_TECHNICAL_ONLY'&&r.certified===false&&Array.isArray(r.events)&&r.events.length===0&&!r.accepted&&!r.verdict,'LOCAL_FORWARDER_REPORT_HAS_WRITES');
 }
 return {intent_id:state.pending.intent_id,progress_sha256:hash(bytes)};
}
function validatePickupResume(args){
 const {out,runRoot=path.dirname(out),reference,state}=args;
 const bytes=fs.readFileSync(path.join(runRoot,'m06-local-pickup-'+reference+'.write-journal.json')),marker=JSON.parse(bytes.toString('utf8'));
 if(marker.length===1)return validatePickupCredentialOnly(args);
 check(state.completed.length===12&&state.pending?.stage_id==='M06_CLIENT_PICKUP'&&state.next_stage==='M06_CLIENT_PICKUP'&&state.order?.order_reference===reference,'LOCAL_PICKUP_RESUME_NOT_APPLICABLE');
 const keys=['credential','credential-renewed','open','scan-1','scan-2','scan-3'],n=marker.length-3;
 check((n===2||n===3)&&marker.every((e,i)=>e.key===keys[i]&&path.resolve(e.evidence)===path.resolve(runRoot,'pickup')&&Number.isFinite(Date.parse(e.time))),'LOCAL_PICKUP_PARTIAL_MARKER_DRIFT');
 const progressBytes=fs.readFileSync(path.join(out,'progress.json')),p=JSON.parse(progressBytes.toString('utf8')),steps=p.steps||[];
 check(p.reference===reference&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.certified===false&&steps.length===14&&steps.slice(0,12).every((x,i)=>x.id===ids[i]&&x.state==='PASS')&&steps[12].id==='M06_CLIENT_PICKUP'&&steps[12].state==='RUNNING'&&steps[13].id==='M06_CLIENT_PICKUP'&&steps[13].state==='FAIL','LOCAL_PICKUP_PARTIAL_PROGRESS_DRIFT');
 const reportBytes=fs.readFileSync(path.join(out,'report.json')),r=JSON.parse(reportBytes.toString('utf8'));
 check(r.reference===reference&&r.environment==='LOCAL_TECHNICAL_ONLY'&&r.certified===false&&r.events?.length===n+2&&r.events.every((e,i)=>e.key===keys[i+1]&&e.http===(i===0?201:200))&&!r.pickup&&!r.verdict,'LOCAL_PICKUP_PARTIAL_HTTP_DRIFT');
 return {kind:'OPEN_PARTIAL',scanned:n,intent_id:state.pending.intent_id,progress_sha256:hash(progressBytes),report_sha256:hash(reportBytes),marker_sha256:hash(bytes),issued_after:marker[1].time,failed_at:steps[13].time,events:r.events};
}
async function inspectOpenPickup(db,{orderId,reference,actorEmail,resume}){
 const {rows}=await db.query("SELECT s.id,s.user_id,s.relais_id,s.opened_by,s.expires_at>now() AS valid,s.attempts,s.opened_at IS NOT NULL AS opened,s.closed_at IS NULL AS not_closed,s.status,o.status AS order_status,o.payment_status,(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id) AS item_count,(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id AND i.order_id=o.id AND i.scanned_by=s.opened_by AND i.collection_scan_id IS NULL) AS scoped_count FROM pickup_client_sessions s JOIN orders o ON o.user_id=s.user_id AND o.relais_id=s.relais_id JOIN users a ON a.id=s.opened_by AND a.email=$3 AND a.role='agent_relais' JOIN e2e_test_accounts t ON t.user_id=a.id JOIN e2e_test_accounts b ON b.user_id=o.user_id WHERE o.id=$1 AND o.reference=$2 AND s.status='OPEN' AND s.created_at >= $4::timestamptz AND s.created_at <= $5::timestamptz",[orderId,reference,actorEmail,resume.issued_after,resume.failed_at]);
 check(rows.length===1&&rows[0].valid&&rows[0].opened&&rows[0].not_closed&&rows[0].attempts===0&&rows[0].order_status==='available'&&rows[0].payment_status==='paid'&&rows[0].item_count===resume.scanned&&rows[0].scoped_count===resume.scanned,'LOCAL_PICKUP_OPEN_SESSION_EXPIRED_OR_DRIFT');
 const row=rows[0],items=(await db.query("SELECT i.label_id,i.order_item_id,i.reference_ordinal FROM pickup_client_session_items i JOIN order_reference_unit_labels l ON l.order_id=i.order_id AND l.order_item_id=i.order_item_id AND l.ordinal=i.reference_ordinal AND l.label_id=i.label_id WHERE i.session_id=$1 AND i.order_id=$2 AND i.collection_scan_id IS NULL ORDER BY i.reference_ordinal",[row.id,orderId])).rows;
 check(items.length===resume.scanned&&new Set(items.map(i=>i.label_id)).size===resume.scanned&&new Set(items.map(i=>i.order_item_id)).size===1,'LOCAL_PICKUP_PARTIAL_LABEL_DRIFT');
 return {...row,labelIds:items.map(i=>i.label_id)};
}
function validatePickupCredentialOnly({out,runRoot=path.dirname(out),reference,state}){
 check(state.completed.length===12&&state.pending?.stage_id==='M06_CLIENT_PICKUP'&&state.next_stage==='M06_CLIENT_PICKUP'&&state.order?.order_reference===reference,'LOCAL_PICKUP_RESUME_NOT_APPLICABLE');
 const markerBytes=fs.readFileSync(path.join(runRoot,'m06-local-pickup-'+reference+'.write-journal.json')),marker=JSON.parse(markerBytes.toString('utf8'));
 check(Array.isArray(marker)&&marker.length===1&&marker[0].key==='credential'&&path.resolve(marker[0].evidence)===path.resolve(runRoot,'pickup')&&Number.isFinite(Date.parse(marker[0].time)),'LOCAL_PICKUP_NON_CREDENTIAL_WRITE_RECONCILE');
 const bytes=fs.readFileSync(path.join(out,'progress.json')),p=JSON.parse(bytes.toString('utf8')),steps=p.steps||[];
 check(p.reference===reference&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.certified===false&&steps.length===14&&steps.slice(0,12).every((x,i)=>x.id===ids[i]&&x.state==='PASS')&&steps[12].id==='M06_CLIENT_PICKUP'&&steps[12].state==='RUNNING'&&steps[13].id==='M06_CLIENT_PICKUP'&&steps[13].state==='FAIL'&&steps[13].reason==='V44_R4_PICKUP_ORDER_CARD_AMBIGUOUS','LOCAL_PICKUP_CREDENTIAL_PROGRESS_DRIFT');
 const reportBytes=fs.readFileSync(path.join(out,'report.json')),r=JSON.parse(reportBytes.toString('utf8'));
 check(r.reference===reference&&r.environment==='LOCAL_TECHNICAL_ONLY'&&r.certified===false&&r.events?.length===1&&r.events[0].key==='credential'&&r.events[0].http===201&&!r.pickup&&!r.verdict,'LOCAL_PICKUP_REPORT_HAS_OTHER_WRITES');
 return {intent_id:state.pending.intent_id,progress_sha256:hash(bytes),report_sha256:hash(reportBytes),marker_sha256:hash(markerBytes),issued_after:marker[0].time,failed_at:steps[13].time};
}
async function waitPickupOrderCard(page,app,frame,reference,humanClick){
 const tab=app.locator('[data-do="v43-tab"][data-id="pickup"]');
 await tab.waitFor({state:'visible',timeout:25000});check(await tab.count()===1,'LOCAL_PICKUP_TAB_AMBIGUOUS');
 await humanClick(page,tab);
 const card=app.locator('.relay-order-card').filter({has:frame.getByRole('heading',{name:reference,exact:true})}).filter({has:frame.locator('[data-do="pickup-open"]')});
 await card.waitFor({state:'visible',timeout:30000});
 check(await card.count()===1&&await card.locator('[data-do="pickup-open"]').count()===1,'LOCAL_PICKUP_ORDER_CARD_AMBIGUOUS');
 return card;
}
function exactPickupV2Orders(orders,c,scanned,referenceV2){
 const qty=Number(c.quantity),ref=c.order_reference;
 if(!referenceV2.isOrderReference(ref))return require('node:util').isDeepStrictEqual(orders,[{id:c.order_id,reference:ref,available:qty,scanned}]);
 if(!Array.isArray(orders)||orders.length!==1)return false;
 const o=orders[0],articles=o.article_references;
 if(o.id!==c.order_id||o.reference!==ref||o.available!==qty||o.scanned!==scanned||o.reference_version!==2||o.short_reference!==referenceV2.orderProjection(ref).short_reference||!Array.isArray(articles)||articles.length!==qty)return false;
 const expected=Array.from({length:qty},(_,i)=>referenceV2.projectUnit(ref,i+1));
 return articles.every((x,i)=>x.article_reference===expected[i].article_reference&&x.article_short_reference===expected[i].article_short_reference&&x.local_unit===false&&typeof x.selected==='boolean')&&articles.filter(x=>x.selected).length===scanned;
}
function exactPickupV2Result(orders,c,referenceV2){
 const qty=Number(c.quantity),ref=c.order_reference;
 const expected={order_id:c.order_id,reference:ref,units:qty,order_status:'collected',partial:false};
 if(referenceV2.isOrderReference(ref))expected.article_references=Array.from({length:qty},(_,i)=>referenceV2.projectUnit(ref,i+1));
 return require('node:util').isDeepStrictEqual(orders,[expected]);
}
function validateCustomsNoWrite({out,runRoot=path.dirname(out),reference,state}){
 check(state.completed.length===10&&state.pending?.stage_id==='M06_CUSTOMS'&&state.next_stage==='M06_CUSTOMS'&&state.order?.order_reference===reference,'LOCAL_CUSTOMS_RESUME_NOT_APPLICABLE');
 check(!fs.existsSync(path.join(runRoot,'m06-local-customs-'+reference+'.write-journal.json')),'LOCAL_CUSTOMS_WRITE_JOURNAL_EXISTS_RECONCILE_BEFORE_RETRY');
 const bytes=fs.readFileSync(path.join(out,'progress.json')),p=JSON.parse(bytes.toString('utf8')),steps=p.steps||[];
 check(p.reference===reference&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.certified===false&&steps.length===12&&steps.slice(0,10).every((x,i)=>x.id===ids[i]&&x.state==='PASS')&&steps[10].id==='M06_CUSTOMS'&&steps[10].state==='RUNNING'&&steps[11].id==='M06_CUSTOMS'&&steps[11].state==='FAIL','LOCAL_CUSTOMS_NO_WRITE_PROGRESS_DRIFT');
 const reportBytes=fs.readFileSync(path.join(out,'report.json')),r=JSON.parse(reportBytes.toString('utf8'));
 check(r.reference===reference&&r.environment==='LOCAL_TECHNICAL_ONLY'&&r.certified===false&&Array.isArray(r.events)&&r.events.length===0&&Array.isArray(r.customs)&&r.customs.length===0&&!r.verdict&&!r.customs_reference,'LOCAL_CUSTOMS_REPORT_HAS_WRITES');
 return {intent_id:state.pending.intent_id,progress_sha256:hash(bytes),report_sha256:hash(reportBytes)};
}
function isCustomsReference(ref){return typeof ref==='string'&&/^CUS-\d{8}-[A-HJ-NP-Z2-9]{6}$/.test(ref);}
function adaptCustomsR4(source){
 const replacements=[
 ["const customsReference = reference => 'SIM-LOCAL-DOU-' + reference;","const customsReference = () => readCustomsReference();"],
 ["return { reference: customsReference(reference), shipment_date: date, cif_value_kmf: 1000, parcel_refs: [] };","return { shipment_date: date, cif_value_kmf: 1000, parcel_refs: [] };"],
 ["{customs_reference:body.reference,shipment_date:date,cif_value_kmf:String(body.cif_value_kmf)}","{shipment_date:date,cif_value_kmf:String(body.cif_value_kmf)}"],
 ["else if (field === 'to_stage') await humanSelect(page,control,value);","else if (field === 'to_stage' || field === 'customs_reference') await humanSelect(page,control,value);"],
 ["response.result?.shipment?.reference === body.reference","isCustomsReference(response.result?.shipment?.reference)"],
 ["  const after = await customsSnapshot({...context,completed:completed+1});","  if(step.verb === 'create') bindCustomsReference(response.result.shipment.reference);\n  const after = await customsSnapshot({...context,completed:completed+1});"]
 ];
 for(const [old,next] of replacements){check(source.includes(old),'LOCAL_R4_CUSTOMS_SOURCE_DRIFT');source=source.replace(old,next);}
 return source;
}
async function chooseExistingReference(page,control,value,{humanSelect,humanFill}){
 check(isShipmentReference(value),'LOCAL_SHIPMENT_REFERENCE_INVALID');
 await control.waitFor({state:'visible',timeout:25000});
 check(await control.count()===1,'LOCAL_SHIPMENT_CONTROL_AMBIGUOUS');
 const kind=await control.evaluate((e,ref)=>({tag:e.tagName,readOnly:e.readOnly===true,matches:e.tagName==='SELECT'?Array.from(e.options).filter(o=>o.value===ref&&!o.disabled).length:0}),value);
 if(kind.tag==='SELECT'){
  check(kind.matches===1,'LOCAL_SHIPMENT_OPTION_NOT_UNIQUE_OR_MISSING');
  await humanSelect(page,control,value);
 }else if(kind.tag==='INPUT'&&kind.readOnly){
  check(await control.inputValue()===value,'LOCAL_SHIPMENT_READONLY_REFERENCE_DRIFT');
 }else if(kind.tag==='INPUT'){
  await humanFill(page,control,value);
 }else throw Error('LOCAL_SHIPMENT_CONTROL_UNSUPPORTED');
 check(await control.inputValue()===value,'LOCAL_SHIPMENT_SELECTED_REFERENCE_DRIFT');
}
function actorDiagnostic(e,phase){
 const safePhase=/^[A-Z0-9_]+$/.test(phase)?phase:'UNKNOWN';
 const code=safeFailure(e);
 if(code!=='LOCAL_UI_OR_READ_FAILURE')return code;
 const name=['TypeError','ReferenceError','SyntaxError','RangeError','GestureBlockedError'].includes(e?.name)?e.name.toUpperCase():'ERROR';
 const m=String(e?.message||'');
 const detail=/ERR_ABORTED/.test(m)?'ERR_ABORTED':/ERR_CONNECTION_REFUSED/.test(m)?'ERR_CONNECTION_REFUSED':/Target page, context or browser has been closed/.test(m)?'TARGET_CLOSED':/strict mode violation/.test(m)?'STRICT_MODE':/is not defined/.test(m)?'UNDEFINED_SYMBOL':name;
 return 'LOCAL_FORWARDER_'+safePhase+'_'+detail;
}
async function holdFailure(browser,page,out,stage){
 if(!browser?.isConnected())return;
 // Freeze all future HTTP activity, even if a legacy UI had an armed gesture.
 for(const ctx of browser.contexts())await ctx.route('**/*',r=>r.abort()).catch(()=>{});
 if(page&&!page.isClosed()&&stage!=='M06_CLIENT_PICKUP'){
  try{const u=new URL(page.url());if(u.origin==='http://127.0.0.1:3917'&&u.pathname!=='/login.html'&&!u.pathname.includes('login')){
   await page.screenshot({path:path.join(out,'failure.png'),animations:'disabled',timeout:8000});console.log('CAPTURE '+path.join(out,'failure.png'));
  }}catch{console.log('[ROUGE] CAPTURE_KO_UNAVAILABLE');}
 }
 console.log('RAPPORT '+path.join(out,'progress.json')+' — navigateur fige. Fermez toutes les fenetres pour rendre la main.');
 await new Promise(resolve=>{if(!browser.isConnected()||browser.contexts().every(c=>c.pages().length===0))return resolve();browser.once('disconnected',resolve);for(const c of browser.contexts())for(const p of c.pages())p.on('close',()=>{if(browser.contexts().every(c=>c.pages().length===0))resolve();});});
}

function historicalRetestSha(context,identity){
 check(context?.scenario_id==='M06'&&context.market==='KM'&&!context.contract&&!context.cell_key&&context.environment==='LOCAL_TEST_ONLY'&&context.production_permitted===false&&context.db_fingerprint===identity.db_fingerprint&&/^[a-f0-9]{40}$/.test(context.sha||'')&&/^[a-f0-9]{40}$/.test(identity.sha||''),'LOCAL_RETEST_HISTORY_TARGET_DRIFT');
 return context.sha;
}
function completedCampaign(cache,dir,identity,{historicalRetest=false}={}){
 const context=read(path.join(dir,'000000.json')).event.context;
 check(context.sha===(historicalRetest?historicalRetestSha(context,identity):identity.sha)&&context.db_fingerprint===identity.db_fingerprint,'LOCAL_RETEST_HISTORY_TARGET_DRIFT');
 const state=journal.inspect(dir,context);
 check(state.completed.length===ids.length&&!state.pending&&state.next_stage===null&&state.order,'LOCAL_RETEST_PREVIOUS_CAMPAIGN_INCOMPLETE');
 const proofs=verifiedEvidence(cache,state),buyer=proofs.BUYER,root=path.join(cache,'m06-permanent-run-'+context.run_id);
 const summary=read(path.join(root,'journey.json'));
 check(summary.run_id===context.run_id&&summary.sha===context.sha&&summary.db_fingerprint===context.db_fingerprint&&summary.order?.id===state.order.order_id&&summary.order?.reference===state.order.order_reference&&summary.verdict==='LOCAL_M06_TECHNICAL_14_OF_14'&&summary.next_stage===null&&summary.full_chain_certified===false&&summary.external_effects===false&&summary.steps?.length===ids.length&&summary.steps.every((x,i)=>x.id===ids[i]&&x.state==='PASS'),'LOCAL_RETEST_PREVIOUS_SUMMARY_DRIFT');
 for(const [name,id] of [['early',ids[4]],['receipt',ids[6]],...['kombox','departure','forwarder','customs','relay','pickup','sav'].map((name,i)=>[name,ids[i+7]])]){
  const p=proofs[id],out=path.join(root,name);
  check(p.group===name&&path.resolve(p.artifacts_dir)===path.resolve(out)&&hash(fs.readFileSync(path.join(out,'progress.json')))===p.progress_sha256,'LOCAL_RETEST_PREVIOUS_PROGRESS_DRIFT_'+name.toUpperCase());
  if(p.report_sha256)check(hash(fs.readFileSync(path.join(out,'report.json')))===p.report_sha256,'LOCAL_RETEST_PREVIOUS_REPORT_DRIFT_'+name.toUpperCase());
 }
 check(buyer.fixture?.product_id&&buyer.fixture?.sku_id&&buyer.fixture?.supplier_id&&buyer.fixture?.quantity===3&&proofs.M06_CLIENT_PICKUP?.oracle?.order_status==='collected'&&proofs.M06_SAV_ORACLE?.oracle?.independent_pg_readback===true,'LOCAL_RETEST_PREVIOUS_PROOF_DRIFT');
 return {context,state,proofs,buyer,root};
}
function retestHistory(cache,identity){
 const root=path.join(cache,'m06-permanent-history-'+identity.db_fingerprint);
 if(!fs.existsSync(root))return [];
 return fs.readdirSync(root,{withFileTypes:true}).map(d=>{
  check(d.isDirectory()&&/^[a-f0-9-]{36}$/i.test(d.name),'LOCAL_RETEST_HISTORY_ENTRY_INVALID');
  const previous=completedCampaign(cache,path.join(root,d.name),identity,{historicalRetest:true});
  check(previous.context.run_id===d.name,'LOCAL_RETEST_HISTORY_RUN_DRIFT');
  return previous;
 });
}
function assertRetestOrders(rows,campaigns,fixture,account){
 const ids=new Set(campaigns.map(c=>c.state.order.order_id));
 check(ids.size===campaigns.length&&rows.length===campaigns.length&&rows.every(r=>ids.has(r.id))&&new Set(rows.map(r=>r.id)).size===rows.length,'LOCAL_RETEST_UNPROVEN_EXISTING_V2_ORDER');
 for(const c of campaigns){
  const r=rows.find(r=>r.id===c.state.order.order_id);
  check(c.buyer.fixture.product_id===fixture.product_id&&c.buyer.fixture.sku_id===fixture.sku_id&&c.buyer.fixture.supplier_id===fixture.supplier_id&&r.reference===c.state.order.order_reference&&r.user_id===account.user_id&&r.relais_id===account.relais_id&&r.status==='collected'&&r.payment_status==='paid'&&Number(r.reference_v2_unit_count)===3&&r.collected_units===3&&r.collection_proofs===3,'LOCAL_RETEST_PREVIOUS_ORDER_NOT_CLOSED');
 }
}
module.exports={validateSavReadResume,validateAttachedDeparture,validatePurchaseSentResume,historicalRetestSha,completedCampaign,retestHistory,assertRetestOrders,hash,childEnv,evidenceFile,verifiedEvidence,onStatus,holdFailure,safeFailure,assertLocalDbIdentity,validateDepartureArtifacts,reconcileDeparture,isShipmentReference,assertShipmentBinding,validateForwarderNoWrite,actorDiagnostic,chooseExistingReference,validateCustomsNoWrite,isCustomsReference,adaptCustomsR4,validatePickupCredentialOnly,waitPickupOrderCard,exactPickupV2Orders,exactPickupV2Result,validatePickupResume,inspectOpenPickup};
