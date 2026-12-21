'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {allowedTransition,checkoutMatches,canResume,journalProof}=require('../../scripts/recette/local/orchestrator/loc-native.cjs');
const wl=require('../../scripts/recette/local/orchestrator/write-allowlist.cjs');
const p='P16.4-LOC.KM.',id='58120000-0001-4000-8000-000000000001';
test('each writer bound to exact actor and transition',()=>{
 for(const [kind,role,path] of [['LOC_BUY','client','/api/orders'],['LOC_CASH','agent_relais','/api/admin/workspaces/operations/market/KM/orders/KM-IT01-ABCD100/confirm-cash'],['LOC_DELIVER','agent_relais','/api/orders/'+id+'/local-relay-receipt'],['LOC_CREDENTIAL','client','/api/pickup/client-session/credential'],['LOC_OPEN','agent_relais','/api/pickup/client-session/open'],['LOC_SCAN','agent_relais','/api/pickup/client-session/'+id+'/scan'],['LOC_HANDOFF','agent_relais','/api/pickup/client-session/'+id+'/confirm'],['LOC_RETURN','agent_relais','/api/relay/returns'],['LOC_INTAKE','agent_relais','/api/relay/returns/intake'],['LOC_WALLET','admin','/api/relay/returns/'+id+'/compensation']]){
  assert.equal(allowedTransition(p+kind,role,'POST',path),true);
  assert.equal(allowedTransition(p+kind,'market_operator','POST',path),false);
  assert.equal(allowedTransition('P16.4-LOC.CM.'+kind,role,'POST',path),false);
  assert.equal(allowedTransition(p+kind,role,'PUT',path),false);
  assert.equal(allowedTransition(p+kind,role,'POST',path+'?other=1'),false);
 }
});
test('checkout rejects other SKU, product, relay, quantity, wallet, price, modes',()=>{
 const f={product_id:id,sku_id:'sku',variant_combo:{Color:'Red'},relais_id:'r'};
 const b={items:[{product_id:id,sku_id:'sku',quantity:1,variant_combo:{Color:'Red'}}],relais_id:'r',payment_mode:'cash_relais',expected_total_kmf:10000};
 assert.equal(checkoutMatches(b,f,10000),true);
 for(const x of [{relais_id:'other'},{expected_total_kmf:1},{use_wallet:true},{payment_mode:'stripe'},{items:[{...b.items[0],sku_id:'other'}]},{items:[{...b.items[0],quantity:2}]},{items:[{...b.items[0],variant_combo:{Color:'Blue'}}]},{items:[b.items[0],b.items[0]]}])assert.equal(checkoutMatches({...b,...x},f,10000),false);
});
test('uncertain writes read only; missing journal does not imply a successful write',()=>{assert.equal(canResume(null,true),'RECONCILE_ONLY');assert.equal(canResume({},false),'READBACK');assert.equal(canResume(null,false),'WRITE');assert.equal(journalProof({}),false);assert.equal(journalProof({p16Native:true,kind:'LOC_BUY',evidence:{id}}),true);});
test('PG allowlist refuses foreign role, market, missing mandatory tables and PO creation',()=>{
 const before={orders:{count:'0',hash:'a'},order_items:{count:'0',hash:'a'},order_reference_units:{count:'0',hash:'a'},order_checkout_idempotency:{count:'0',hash:'a'},purchase_orders:{count:'0',hash:'a'}};
 const after={...before,orders:{count:'1',hash:'b'},order_items:{count:'1',hash:'b'},order_reference_units:{count:'1',hash:'b'},order_checkout_idempotency:{count:'1',hash:'b'}};
 const args={id:p+'LOC_BUY',perim:'KM',actorRole:'client',objectRef:'P16_KM_LOC_BUY',before,after};
 assert.equal(wl.evaluateStep(args).ok,true);assert.equal(wl.evaluateStep({...args,actorRole:'admin'}).ok,false);assert.equal(wl.evaluateStep({...args,perim:'CM'}).ok,false);
 assert.equal(wl.evaluateStep({...args,after:{...after,purchase_orders:{count:'1',hash:'b'}}}).ok,false);
 const {order_items,...rest}=after;assert.equal(wl.evaluateStep({...args,after:rest}).ok,false);
});
test('shared checkpoint engine writes once, then reconciles successful readback without another click',async()=>{
 const {runNativeStep}=require('../../scripts/recette/local/orchestrator/native-checkpoint.cjs');
 const store={entries:{}},pending=new Set();let intent=null,writes=0,readback=null;
 const H={store:()=>store,pendingOf:i=>pending.has(i),cpTargetOk:()=>true,sha:JSON.stringify,check:(x,m)=>{if(!x)throw Error(m)},Blocked:Error,log:()=>{},sleep:async()=>{},cur:{},mkCp:(id,ref,path,fields,hash)=>({proof:{fields,hash}}),locNativeWrite:async()=>{writes++;readback={id};return {json:async()=>({})}}};
 H.G={begin:async i=>{pending.add(i);H.G.cur={before:{orders:{count:'0'}}}},end:async(i,save)=>{save();pending.delete(i)}};
 const a={H,id:p+'LOC_BUY',kind:'LOC_BUY',role:'client',perim:'KM',ref:'P16_KM_LOC_BUY',prepare:async()=>({path:'/api/orders',match:()=>true,gesture:async()=>{}}),read:async()=>readback,switchTo:async()=>({}),allowedTransition,getIntent:()=>intent,saveIntent:j=>intent=j,validateTarget:async()=>{}};
 assert.equal((await runNativeStep(a)).id,id);assert.equal(writes,1);
 assert.equal((await runNativeStep(a)).id,id);assert.equal(writes,1);
 delete store.entries[a.id];pending.add(a.id);assert.equal((await runNativeStep(a)).id,id);assert.equal(writes,1);
 delete store.entries[a.id];pending.add(a.id);readback=null;
 await assert.rejects(runNativeStep(a),/PENDING_RECONCILIATION_REQUIRED/);assert.equal(writes,1);
});
