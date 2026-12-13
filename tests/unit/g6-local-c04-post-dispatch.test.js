'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const {verify}=require('../../scripts/recette/local/campaign-c04-resume');
const hash=value=>createHash('sha256').update(value).digest('hex');
const api='/api/admin/workspaces/operations/market/KM';
function fixture(dir){
 const identity={sha:'runtime',db_fingerprint:'local'},marker={run_id:'run'},context={contract:'local'},stage='M06_SHIPMENT_HANDOVER';
 const order={id:'order-id',reference:'KM-TEST'},boxId='11111111-1111-4111-8111-111111111111';
 const pos=[1,2,3].map(i=>({id:'po-'+i})),purchases=pos.map(p=>({po_id:p.id}));
 const allocations=pos.map((p,i)=>({allocation_id:'alloc-'+i,po_id:p.id,receipt_contract:'QUALITY_V3'}));
 const allocation_ids=allocations.map(a=>a.allocation_id),key='KM|R1|SEA',box={id:boxId,market:'KM',relay:'R1',rail:'SEA_STANDARD',units:3,allocations:allocation_ids};
 const physical={boxes:[box],allocations,units:3,ordinals:[1,2,3]};
 const stages=['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION','M06_RECEIVING','M06_DIRECT_COMBOX'];
 const proofs=[{oracle:{basket_exact:true}},{oracle:{paid:true,cash_count:1,control_count:1}},{pos},{pos:purchases},{pos:purchases},{pos:purchases},{units:3,physical_event_simulated:true,allocations,allocation_ids,workshops:[{key}]},{units:3,boxes:[box]}];
 const shots=['01-buyer.png','02-cash.png','03-po.png','04-commitment.png','06-c04-purchases.png','06-c04-payment-authorizations.png','07-receipts.png','09-packed.png'];
 fs.mkdirSync(path.join(dir,'evidence'));
 const steps=stages.map((id,i)=>{
  const photo='test-shot-'+i;fs.writeFileSync(path.join(dir,shots[i]),photo);
  const proof={...proofs[i],screenshot:hash(photo)},bytes=JSON.stringify({context,order,proof});
  fs.writeFileSync(path.join(dir,'evidence',id+'.json'),bytes);
  return {id,state:'PASS',proof,evidence_sha256:hash(bytes)};
 });
 const writes=[],ack=(key,endpoint,http)=>writes.push({key,endpoint,http,state:'HTTP_ACK'});
 ack('checkout','/api/orders',201);ack('cash',api+'/orders/'+order.reference+'/confirm-cash',200);
 pos.forEach(()=>ack('prepare-po','/api/purchasing/po/prepare',201));
 const po=(p,key,suffix,http)=>ack(key,'/api/purchasing/po/'+p.id+'/'+suffix,http);
 pos.forEach(p=>{po(p,'commitment','authorize-commitment',201);po(p,'internal-submit','submit',200);});
 pos.forEach(p=>{po(p,'sim-local-sent','sent',200);po(p,'sim-local-confirm','confirm',200);});
 pos.forEach(p=>po(p,'internal-payment-auth','authorize-payment',201));
 allocations.forEach(a=>ack('receive-'+a.po_id,api+'/supply/receipt-checks',201));
 allocations.forEach(a=>ack('issue-label-'+a.allocation_id,api+'/labels/articles/'+a.allocation_id+'/issue',201));
 ack('create-box-'+key,api+'/boxes',201);
 [1,2,3].forEach(i=>ack('fill-22222222-2222-4222-8222-22222222222'+i,api+'/boxes/'+boxId+'/fill',200));
 ack('close-'+boxId,api+'/boxes/'+boxId+'/close',200);
 ack('open-shipment-'+boxId,api+'/boxes/shipment',201);
 ack('attach-'+boxId,api+'/boxes/'+boxId+'/shipment',201);
 const dispatch={key:'dispatch-'+boxId,endpoint:api+'/boxes/'+boxId+'/advance',http:200,state:'HTTP_ACK'};
 const report={schema:'G6_LOCAL_STOCK_V1',scenario_id:'M06',market:'KM',configuration:'C04',run_id:marker.run_id,...identity,verdict:'BLOCKED',failure:{stage},certified:false,external_effects:false,environment:'LOCAL_TECHNICAL_ONLY',order,steps,physical,writes};
 const journal={inspect:()=>({pending:{stage_id:stage},completed:steps.map(s=>({stage_id:s.id,evidence_sha256:s.evidence_sha256})),order:{order_id:order.id,order_reference:order.reference}})};
 const run=(log=writes)=>{fs.writeFileSync(path.join(dir,'writes.jsonl'),log.map(w=>JSON.stringify({key:w.key,endpoint:w.endpoint,time:'2026-12-13T01:00:00Z'})).join('\n'));return verify({report,marker,context,journal,dir,identity});};
 return {dispatch,writes,run};
}
function withFixture(fn){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'m06-post-dispatch-'));try{fn(fixture(dir));}finally{fs.rmSync(dir,{recursive:true,force:true});}}
test('retains the original pre-dispatch prefix',()=>withFixture(f=>expect(f.run().shipment.dispatched).toBe(false)));
test('accepts only the exact HTTP 200 acknowledged dispatch on the original carton',()=>withFixture(f=>{f.writes.push(f.dispatch);expect(f.run().shipment.dispatched).toBe(true);}));
test('rejects uncertain or altered dispatch writes',()=>withFixture(f=>{
 for(const change of [{state:'SENT'},{http:201},{http:500},{key:'dispatch-other'},{endpoint:api+'/boxes/other/advance'}]){
  f.writes.push({...f.dispatch,...change});expect(()=>f.run()).toThrow('LOCAL_C04_RESUME_UNCERTAIN_WRITE');f.writes.pop();
 }
}));
test('rejects a duplicated dispatch and an inconsistent write journal',()=>withFixture(f=>{
 f.writes.push(f.dispatch,f.dispatch);expect(()=>f.run()).toThrow('LOCAL_C04_RESUME_UNCERTAIN_WRITE');f.writes.pop();
 expect(()=>f.run(f.writes.slice(0,-1))).toThrow('LOCAL_C04_RESUME_UNCERTAIN_WRITE');
}));
