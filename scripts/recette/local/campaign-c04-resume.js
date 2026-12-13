/** @komerce-arch-lite
 * @role g6-local-c04-resume
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Reconcile only the C04 HUB_PO intent after acknowledged writes, retaining the original journal.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const check=(v,c)=>{if(!v)throw Error(c);};
const hash=b=>createHash('sha256').update(b).digest('hex');
function verify({report:r,marker,context,journal,dir,identity,finished=false}){
 check(r.schema==='G6_LOCAL_STOCK_V1'&&r.scenario_id==='M06'&&r.market==='KM'&&r.configuration==='C04'&&r.run_id===marker.run_id&&r.sha===identity.sha&&r.db_fingerprint===identity.db_fingerprint&&(finished?r.verdict==='LOCAL_M06_C04_THREE_PO_SINGLE_BOX_TECHNICAL_ONLY'&&r.next_stage===null&&r.full_chain_certified===false&&!r.failure:r.verdict==='BLOCKED'&&['HUB_PO','HUB_COMMITMENT','M06_RECEIVING','M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER','M06_FORWARDER','M06_CUSTOMS','M06_SAV_ORACLE'].includes(r.failure?.stage))&&r.certified===false&&r.external_effects===false&&r.environment==='LOCAL_TECHNICAL_ONLY','LOCAL_C04_RESUME_REPORT');
 const state=journal.inspect(path.join(dir,'journal'),context);
 const stage=finished?'M06_SAV_ORACLE':r.failure.stage,sav=stage==='M06_SAV_ORACLE',customs=sav||stage==='M06_CUSTOMS',forwarding=customs||stage==='M06_FORWARDER',shipping=forwarding||stage==='M06_SHIPMENT_HANDOVER',packing=shipping||stage==='M06_DIRECT_COMBOX',purchased=packing||stage==='M06_RECEIVING',completed=['BUYER','RELAY_CASH',...(stage==='HUB_PO'?[]:['HUB_PO']),...(purchased?['HUB_COMMITMENT','M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION']:[]),...(packing?['M06_RECEIVING']:[]),...(shipping?['M06_DIRECT_COMBOX']:[]),...(forwarding?['M06_SHIPMENT_HANDOVER']:[]),...(customs?['M06_FORWARDER']:[]),...(sav?['M06_CUSTOMS','M06_RELAY_RECEIPT','M06_CLIENT_PICKUP']:[]),...(finished?['M06_SAV_ORACLE']:[])];
 check((finished?!state.pending&&state.next_stage===null:state.pending?.stage_id===stage)&&equal(state.completed.map(x=>x.stage_id),completed)&&equal(state.order,{order_id:r.order.id,order_reference:r.order.reference})&&r.steps?.length===completed.length,'LOCAL_C04_RESUME_JOURNAL');
 for(let i=0;i<completed.length;i++){const s=r.steps[i],c=state.completed[i],bytes=fs.readFileSync(path.join(dir,'evidence',c.stage_id+'.json')),e=JSON.parse(bytes);check(s.id===c.stage_id&&s.state==='PASS'&&s.evidence_sha256===c.evidence_sha256&&hash(bytes)===c.evidence_sha256&&equal(e.context,context)&&equal(e.order,r.order)&&equal(e.proof,s.proof)&&(c.stage_id==='M06_CLIENT_PICKUP'?s.proof.credential_recorded===false&&s.proof.independent_pg_readback===true:hash(fs.readFileSync(path.join(dir,['01-buyer.png','02-cash.png','03-po.png','04-commitment.png','06-c04-purchases.png','06-c04-payment-authorizations.png','07-receipts.png','09-packed.png','10-handover.png','11-arrived.png','12-local-delivery.png','13-relay-receipt.png',null,'15-c04-sav.png'][i])))===s.proof.screenshot),'LOCAL_C04_RESUME_EVIDENCE');}
 check(r.steps[0].proof.oracle?.basket_exact===true&&equal(r.steps[1].proof.oracle,{paid:true,cash_count:1,control_count:1}),'LOCAL_C04_RESUME_PREFIX');
 const w=r.writes,log=fs.readFileSync(path.join(dir,'writes.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse);
 const prefix=[{key:'checkout',endpoint:'/api/orders',http:[201]},{key:'cash',endpoint:'/api/admin/workspaces/operations/market/KM/orders/'+r.order.reference+'/confirm-cash',http:[200,201]}];
 const prepared=stage==='HUB_PO'?w.length-2:3;
 check(prepared>=0&&prepared<=3,'LOCAL_C04_RESUME_PREPARE_COUNT');
 for(let i=0;i<prepared;i++)prefix.push({key:'prepare-po',endpoint:'/api/purchasing/po/prepare',http:[201]});
 if(stage!=='HUB_PO')check(r.steps[2].proof?.pos?.length===3&&new Set(r.steps[2].proof.pos.map(p=>p.id)).size===3,'LOCAL_C04_RESUME_PO_PREFIX');
 if(purchased){
  const pos=r.steps[2].proof.pos;
  const ids=x=>x.map(p=>p.po_id).sort();
  check([3,4,5].every(i=>r.steps[i].proof?.pos?.length===3&&equal(ids(r.steps[i].proof.pos),pos.map(p=>p.id).sort())),'LOCAL_C04_RESUME_PURCHASE_PREFIX');
  const step=(p,key,suffix,http)=>prefix.push({key,endpoint:'/api/purchasing/po/'+p.po_id+'/'+suffix,http});
  for(const p of r.steps[3].proof.pos){step(p,'commitment','authorize-commitment',[201]);step(p,'internal-submit','submit',[200,201]);}
  for(const p of r.steps[4].proof.pos){step(p,'sim-local-sent','sent',[200]);step(p,'sim-local-confirm','confirm',[200]);}
  for(const p of r.steps[5].proof.pos)step(p,'internal-payment-auth','authorize-payment',[201]);
  if(packing){
   const receipt=r.steps[6].proof,alloc=receipt.allocations;
   check(receipt.units===3&&receipt.physical_event_simulated===true&&Array.isArray(alloc)&&alloc.length===3&&new Set(alloc.map(a=>a.allocation_id)).size===3&&equal(alloc.map(a=>a.po_id).sort(),pos.map(p=>p.id).sort())&&equal([...receipt.allocation_ids].sort(),alloc.map(a=>a.allocation_id).sort()),'LOCAL_C04_RESUME_RECEIPT_EVIDENCE');
   for(const a of alloc){check(['LEGACY','QUALITY_V3'].includes(a.receipt_contract),'LOCAL_C04_RESUME_RECEIPT_CONTRACT');prefix.push({key:'receive-'+a.po_id,endpoint:a.receipt_contract==='LEGACY'?'/api/scans/hub/receive':'/api/admin/workspaces/operations/market/KM/supply/receipt-checks',http:[201]});}
  }
 }
 let shipment=null;
 if(shipping){
  const packed=r.steps[7].proof,physical=r.physical,receipt=r.steps[6].proof,box=packed.boxes?.[0],api='/api/admin/workspaces/operations/market/KM';
  check(packed.units===3&&packed.boxes?.length===1&&box?.units===3&&box.market==='KM'&&equal([...box.allocations].sort(),receipt.allocations.map(a=>a.allocation_id).sort())&&equal(physical?.boxes,packed.boxes)&&equal(physical?.allocations,receipt.allocations)&&physical.units===3&&equal(physical.ordinals,[1,2,3]),'LOCAL_C04_RESUME_PACK_EVIDENCE');
  for(const a of receipt.allocations)prefix.push({key:'issue-label-'+a.allocation_id,endpoint:api+'/labels/articles/'+a.allocation_id+'/issue',http:[201]});
  const key='KM|'+box.relay+'|'+({SEA_STANDARD:'SEA',AIR_EXPRESS:'AIR'}[box.rail]);
  check(receipt.workshops?.length===1&&receipt.workshops[0].key===key,'LOCAL_C04_RESUME_PACK_WORKSHOP');
  prefix.push({key:'create-box-'+key,endpoint:api+'/boxes',http:[201]});
  const labelIds=[];
  for(let i=0;i<3;i++){const x=w[prefix.length]?.key;check(/^fill-[a-f0-9-]{36}$/i.test(x||''),'LOCAL_C04_RESUME_PACK_FILL_KEY');labelIds.push(x.slice(5));prefix.push({key:x,endpoint:api+'/boxes/'+box.id+'/fill',http:[200,201]});}
  check(new Set(labelIds).size===3,'LOCAL_C04_RESUME_PACK_FILL_DUPLICATE');
  prefix.push({key:'close-'+box.id,endpoint:api+'/boxes/'+box.id+'/close',http:[200,201]},{key:'open-shipment-'+box.id,endpoint:api+'/boxes/shipment',http:[201]},{key:'attach-'+box.id,endpoint:api+'/boxes/'+box.id+'/shipment',http:[200,201]});
  // The only extra admissible write is the exact acknowledged dispatch.
  // The generic prefix check below still rejects SENT, failed or extra writes.
  const dispatched=forwarding||w.length===prefix.length+1;
  if(dispatched)prefix.push({key:'dispatch-'+box.id,endpoint:api+'/boxes/'+box.id+'/advance',http:[200]});
  shipment={physical,box_id:box.id,label_ids:labelIds,dispatched};
  if(forwarding){
   const proof=r.steps[8].proof,departure=r.departure,sh=departure?.shipments?.[0];
   check((finished|| (sav?['G6_N35_PRODUCT_GAP_NO_REAL_COST_ALLOCATIONS','LOCAL_STOCK_UI_TIMEOUT','LOCAL_STOCK_EXECUTION_FAILURE'].includes(r.failure.reason):customs?r.failure.reason==='LOCAL_CUSTOMS_BINDING_DRIFT':['LOCAL_STOCK_UI_TIMEOUT','LOCAL_STOCK_EXECUTION_FAILURE','LOCAL_FORWARDER_NATIVE_FORM_FAILURE'].includes(r.failure.reason)))&&departure.shipments.length===1&&proof.shipments?.length===1&&equal(proof.shipments,departure.shipments)&&sh.box_id===box.id&&sh.box_ref===box.reference&&sh.stage==='handed_over'&&sh.units===3&&/^EXP-\d{4}-\d{4,}$/.test(sh.shipment_ref)&&Boolean(r.transport)===customs&&Boolean(r.customs)===sav&&Boolean(r.pickup)===sav,'LOCAL_C04_RESUME_FORWARDER_EVIDENCE');
   check(departure.parcel_items?.length===3&&departure.parcel_items.every(x=>x.parcel_status==='shipped'&&Number(x.qty_shipped)===1&&Number(x.quantity)===1)&&equal([...new Set(departure.parcel_items.map(x=>x.parcel_id))],proof.parcel_ids),'LOCAL_C04_RESUME_FORWARDER_PARCEL_EVIDENCE');
   const r4='/api/admin/workspaces/shipping-customs/market/KM/international/'+sh.shipment_ref;
   prefix.push({key:'handover-scan-'+box.id,endpoint:r4+'/box-scan',http:[201]},{key:'handover-'+box.id,endpoint:r4+'/transition',http:[200]});
   if(customs){
    const t=r.transport,proof10=r.steps[9].proof,arr=t?.shipments?.[0],{STEPS,trackingFor,expectedHistory}=require('./campaign-import-forwarder');
    check(t?.shipments?.length===1&&equal(t.shipments,proof10.shipments)&&equal(t.parcel_items,departure.parcel_items)&&proof10.physical_event_simulated===true&&arr.stage==='arrived'&&arr.forwarder_actor_id!==sh.actor_id&&/^[a-f0-9-]{36}$/i.test(arr.forwarder_actor_id)&&Object.entries(sh).every(([k,v])=>k==='stage'||equal(arr[k],v))&&equal(arr.tracking,trackingFor(sh)),'LOCAL_C04_RESUME_TRANSPORT_EVIDENCE');
    const history=expectedHistory(sh,arr.forwarder_actor_id,STEPS.length);
    check(equal(arr.events,history.events)&&arr.custody?.length===history.scans.length&&arr.custody.every((x,i)=>Object.entries(history.scans[i]).every(([k,v])=>x[k]===v)&&x.box_unit_id===box.id&&x.physical_unit_id===box.id&&x.target_type==='COMBOX'&&x.short_alias===arr.custody[0].short_alias),'LOCAL_C04_RESUME_TRANSPORT_HISTORY');
    for(const step of STEPS)prefix.push({key:'carrier-'+sh.shipment_id+'-'+step.key,endpoint:r4+'/'+step.verb,http:[step.verb==='box-scan'?201:200]});
    if(sav){
     const u=r.customs?.shipments?.[0],cp=r.steps[10].proof,rr=r.steps[11].proof,pp=r.steps[12].proof,cs=require('./campaign-import-customs');
     check(r.customs.shipments.length===1&&equal(r.customs.shipments,cp.shipments)&&equal(r.customs.parcel_items,t.parcel_items)&&u.stage==='local_delivery'&&u.shipment_id===sh.shipment_id&&u.box_id===box.id&&u.customs_id&&u.customs_reference&&u.customs_actor_id&&u.customs_paid_kmf===0&&equal(u.events,cs.expectedEvents(arr,u.customs_actor_id,sh.actor_id,cs.STEPS.length))&&equal(u.custody,arr.custody),'LOCAL_C04_RESUME_CUSTOMS_EVIDENCE');
     for(const step of cs.STEPS)prefix.push({key:'customs-'+sh.shipment_id+'-'+step.key,endpoint:step.verb==='create'?'/api/admin/workspaces/shipping-customs/market/KM/customs/shipments':r4+'/'+step.verb,http:[step.verb==='create'?201:200]});
     check(rr.shipments?.length===1&&rr.shipments[0].shipment_id===sh.shipment_id&&rr.shipments[0].box_id===box.id&&rr.shipments[0].units===3&&rr.shipments[0].receipt_ids?.length>0&&equal(rr.ordinals,[1,2,3])&&equal(pp,r.pickup)&&pp.order_status==='collected'&&pp.units===3&&equal(pp.ordinals,[1,2,3])&&pp.collection_scan_id&&pp.supplier_execution_rows===0,'LOCAL_C04_RESUME_PICKUP_EVIDENCE');
     prefix.push({key:'relay-receipt-'+sh.shipment_id,endpoint:api+'/relay-shipments/'+sh.shipment_ref+'/receive',http:[201]});
     const pickup='/api/pickup/client-session';
     prefix.push({key:'credential',endpoint:pickup+'/credential',http:[201]},{key:'open',endpoint:pickup+'/open',http:[200]});
     const first=w[prefix.length]?.endpoint||'',m=/^\/api\/pickup\/client-session\/([a-f0-9-]{36})\/scan$/i.exec(first);
     check(m,'LOCAL_C04_RESUME_PICKUP_SESSION');
     for(let i=1;i<=3;i++)prefix.push({key:'scan-'+i,endpoint:pickup+'/'+m[1]+'/scan',http:[200]});
     prefix.push({key:'confirm',endpoint:pickup+'/'+m[1]+'/confirm',http:[200]});
     shipment.pickup_session_id=m[1];
     if(finished){const last=r.steps[13].proof;check(last.no_dossier_created===true&&last.independent_pg_readback===true&&last.eligible_items?.length===3&&new Set(last.eligible_items.map(x=>x.id)).size===3&&last.eligible_items.every(x=>x.remaining===1)&&equal(last.final_oracles,r.final_oracles)&&r.final_oracles?.finance&&r.final_oracles.documents?.length===3&&r.final_oracles.eco?.n35_pass===false&&r.final_oracles.eco.financial_closure_certified===false&&r.unproven?.some(x=>x.includes('O-ECO / N35')),'LOCAL_C04_FINISHED_SAV_EVIDENCE');}
    }
   }
  }
 }
 check(Array.isArray(w)&&w.length===prefix.length&&log.length===w.length&&w.every((x,i)=>x.state==='HTTP_ACK'&&x.key===prefix[i].key&&x.endpoint===prefix[i].endpoint&&prefix[i].http.includes(x.http)&&log[i].key===x.key&&log[i].endpoint===x.endpoint&&Number.isFinite(Date.parse(log[i].time))),'LOCAL_C04_RESUME_UNCERTAIN_WRITE');
 return {pending:state.pending,prepareCount:prepared,stage,receipt:packing?r.steps[6].proof:null,shipment,departure:forwarding?r.departure:null,transport:customs?r.transport:null,customs:sav?r.customs:null,pickup:sav?r.pickup:null};
}
async function assertNoDownstream(q,id,stage){
 const [z]=await q(`SELECT
 (SELECT count(*)::int FROM refunds WHERE order_id=$1) refunds,
 (SELECT count(*)::int FROM hub_purchase_allocations WHERE order_id=$1) allocations,
 (SELECT count(*)::int FROM order_reference_unit_receipts WHERE order_id=$1) receipts,
 (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id IN (SELECT pl.purchase_order_id FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE oi.order_id=$1)) authorizations,
 (SELECT count(*)::int FROM manual_purchase_executions WHERE purchase_order_id IN (SELECT pl.purchase_order_id FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE oi.order_id=$1)) executions,
 (SELECT count(*)::int FROM supplier_execution_orders WHERE purchase_order_id IN (SELECT pl.purchase_order_id FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE oi.order_id=$1)) external_orders,
 (SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id IN (SELECT pl.purchase_order_id FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id WHERE oi.order_id=$1)) external_payments`,[id]);
 const shipping=['M06_SHIPMENT_HANDOVER','M06_FORWARDER','M06_CUSTOMS','M06_SAV_ORACLE'].includes(stage),packing=shipping||stage==='M06_DIRECT_COMBOX',purchased=packing||stage==='M06_RECEIVING';
 check(z&&Object.entries(z).every(([k,n])=>k==='receipts'&&packing?[0,3].includes(n):n===(purchased?(k==='authorizations'?6:k==='executions'?3:k==='allocations'&&packing?3:0):0)),'LOCAL_C04_RESUME_DOWNSTREAM_EFFECT');
 if(packing&&!shipping){
  const [down]=await q(`SELECT (SELECT count(*)::int FROM hub_scan_labels l JOIN hub_purchase_allocations a ON a.id=l.allocation_id WHERE a.order_id=$1) labels,(SELECT count(*)::int FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id WHERE a.order_id=$1 AND p.operation_type<>'RECEIVE') placements`,[id]);
  check(down&&down.labels===0&&down.placements===0,'LOCAL_C04_RESUME_PACK_ALREADY_WRITTEN');
 }
}
// PG numeric may be decoded as a string by the isolated runner and a number
// by the runtime. Compare the exact decimal value, not its JS representation.
// Reject invalid values; do not round or modify archived evidence.
function canonicalAmount(value){
 if(typeof value!=='string'&&typeof value!=='number')return null;
 if(typeof value==='number'&&!Number.isFinite(value))return null;
 const match=/^(\d+)(?:\.(\d{1,4}))?$/.exec(String(value));
 if(!match)return null;
 const whole=match[1].replace(/^0+(?=\d)/,'');
 const fraction=(match[2]||'').replace(/0+$/,'');
 return whole+(fraction?'.'+fraction:'');
}
function equalExecutionEvidence(archived,current){
 if(!Array.isArray(archived)||!Array.isArray(current)||archived.length!==current.length)return false;
 return archived.every((a,i)=>{
  const b=current[i];
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)||Array.isArray(b))return false;
  const {amount:oldAmount,...oldFields}=a,{amount:newAmount,...newFields}=b;
  const x=canonicalAmount(oldAmount),y=canonicalAmount(newAmount);
  return x!==null&&y!==null&&x===y&&equal(oldFields,newFields);
 });
}
async function verifyPurchased(q,pos,report,actorId,{received=false}={}){
 const quoteFor=require('./campaign-import-vendor').quoteFor;
 for(const po of pos){
  const quote=quoteFor(po);
  const [p]=await q('SELECT status::text,supplier_id,trigger_mode,sent_at,sent_channel,sent_note,supplier_order_id FROM purchase_orders WHERE id=$1',[po.id]);
  check(p?.status===(received?'hub_received':'confirmed')&&p.supplier_id===po.supplier_id&&p.trigger_mode==='manual'&&p.sent_at&&p.sent_channel==='other'&&p.sent_note?.startsWith('[SIMULATED / LOCAL ONLY]')&&p.supplier_order_id==='SIM-LOCAL-'+po.id,'LOCAL_C04_RESUME_SENT_DRIFT');
  const auth=await q('SELECT authorization_type,amount,currency,proof_ref,decided_by FROM purchase_order_authorizations WHERE purchase_order_id=$1',[po.id]);
  check(auth.length===2&&[['purchase_commitment','SIM-LOCAL-COMMIT-'],['supplier_payment','SIM-LOCAL-PAY-AUTH-']].every(([type,prefix])=>auth.filter(a=>a.authorization_type===type&&Number(a.amount)===quote.amount&&a.currency===quote.currency&&a.proof_ref===prefix+po.id&&a.decided_by===actorId).length===1),'LOCAL_C04_RESUME_AUTH_DRIFT');
  const lines=await q('SELECT id,confirmed_quantity,confirmed_unit_price,confirmed_currency,supplier_unit_price,supplier_currency FROM purchase_lines WHERE purchase_order_id=$1 AND cancelled_at IS NULL',[po.id]);
  check(lines.length===po.lines.length&&po.lines.every(l=>lines.some(x=>x.id===l.id&&Number(x.confirmed_quantity)===l.quantity&&Number(x.confirmed_unit_price??x.supplier_unit_price)===l.unit_price&&(x.confirmed_currency||x.supplier_currency)===l.currency)),'LOCAL_C04_RESUME_CONFIRM_DRIFT');
  const executions=await q('SELECT purchase_line_id,seller_supplier_id,quantity,amount,currency,proof_ref,recorded_by FROM manual_purchase_executions WHERE purchase_order_id=$1 ORDER BY purchase_line_id',[po.id]);
  check(executions.length===po.lines.length&&po.lines.every(l=>executions.some(x=>x.purchase_line_id===l.id&&x.seller_supplier_id===po.supplier_id&&Number(x.quantity)===l.quantity&&Math.abs(Number(x.amount)-l.quantity*l.unit_price)<0.0001&&x.currency===l.currency&&x.proof_ref==='SIM-LOCAL-ACHAT-'+po.id&&x.recorded_by===actorId)),'LOCAL_C04_RESUME_EXECUTION_DRIFT');
  const c=report.steps[3].proof.pos.find(x=>x.po_id===po.id),m=report.steps[4].proof.pos.find(x=>x.po_id===po.id),a=report.steps[5].proof.pos.find(x=>x.po_id===po.id);
  const comparisons=[
   ['commitment.internal_only',c.internal_only,true],['commitment.amount',c.amount,quote.amount],['commitment.currency',c.currency,quote.currency],
   ['purchase.simulated',m.simulated,true],['purchase.seller_supplier_id',m.seller_supplier_id,po.supplier_id],['purchase.external_orders',m.external_orders,0],['purchase.external_payments',m.external_payments,0],
   ['purchase.money',m.money,quote],['purchase.executions',m.executions,executions],
   ['authorization.internal_only',a.internal_only,true],['authorization.external_payments',a.external_payments,0],['authorization.seller_supplier_id',a.seller_supplier_id,po.supplier_id],['authorization.money',a.money,quote]
  ];
  const differences=comparisons.filter(([field,archived,current])=>!(field==='purchase.executions'?equalExecutionEvidence(archived,current):equal(archived,current)));
  if(differences.length){
   // Emit the exact failing fields; never rewrite evidence or relax the guard.
   // These fields contain only synthetic PO facts, not credentials.
   console.error('[DIAG C04] '+JSON.stringify({po_id:po.id,differences:differences.map(([field,archived,current])=>({field,archived:archived===undefined?'[undefined]':archived,current:current===undefined?'[undefined]':current}))}));
   check(false,'LOCAL_C04_RESUME_PURCHASE_EVIDENCE_DRIFT');
  }
 }
 const expected=report.steps[4].proof.pos.map(x=>({...x,payment_authorization:report.steps[5].proof.pos.find(y=>y.po_id===x.po_id)}));
 check(equal(report.vendor,expected),'LOCAL_C04_RESUME_VENDOR_DRIFT');return expected;
}
module.exports={verify,assertNoDownstream,verifyPurchased,equalExecutionEvidence};
