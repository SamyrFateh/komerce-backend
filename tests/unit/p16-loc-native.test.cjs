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
 const before={orders:{count:'0',hash:'a'},order_items:{count:'0',hash:'a'},order_reference_units:{count:'0',hash:'a'},order_checkout_idempotency:{count:'0',hash:'a'},order_cost_entry_events:{count:'0',hash:'a'},order_item_cost_imputations:{count:'0',hash:'a'},local_stock_allocations:{count:'0',hash:'a'},purchase_orders:{count:'0',hash:'a'}};
 const after={...before,orders:{count:'1',hash:'b'},order_items:{count:'1',hash:'b'},order_reference_units:{count:'1',hash:'b'},order_checkout_idempotency:{count:'1',hash:'b'},order_cost_entry_events:{count:'1',hash:'b'},order_item_cost_imputations:{count:'1',hash:'b'},local_stock_allocations:{count:'1',hash:'b'}};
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

test('native storefront checkout follows visible side cart or drawer without closing the accessible cart',async()=>{
 const {openStorefrontCheckout,CART}=require('../../scripts/recette/local/orchestrator/native-storefront.cjs');
 function simulate(start,effect){const visible=new Set(start),clicks=[];const page={locator:s=>({s,count:async()=>visible.has(s)?1:0,isVisible:async()=>visible.has(s),isEnabled:async()=>visible.has(s),evaluate:async()=>visible.has(s),waitFor:async()=>assert.ok(visible.has(s),s)})};return {clicks,options:{page,click:async(_,x)=>{clicks.push(x.s);effect(x.s,visible);},sleep:async()=>{}}};}
 const done=(s,v)=>{if(s===CART.side||s===CART.drawer)v.add(CART.checkout);};
 const side=simulate([CART.side,CART.close],done);assert.equal(await openStorefrontCheckout(side.options),'side');assert.deepEqual(side.clicks,[CART.side]);
 const drawer=simulate([CART.drawer,CART.side],done);assert.equal(await openStorefrontCheckout(drawer.options),'drawer');assert.deepEqual(drawer.clicks,[CART.drawer]);
 const fallback=simulate([CART.close,CART.header],(s,v)=>{if(s===CART.close)v.delete(CART.close);if(s===CART.header)v.add(CART.drawer);done(s,v);});assert.equal(await openStorefrontCheckout(fallback.options),'drawer');assert.deepEqual(fallback.clicks,[CART.close,CART.header,CART.drawer]);
 const direct=simulate([CART.header],(s,v)=>{if(s===CART.header)v.add(CART.checkout);});assert.equal(await openStorefrontCheckout(direct.options),'header');assert.deepEqual(direct.clicks,[CART.header]);
 const absent=simulate([],done);await assert.rejects(openStorefrontCheckout(absent.options),/CART_ACCESS_UNAVAILABLE/);assert.deepEqual(absent.clicks,[]);
});

test('relay display suffix is projected only for the unique exact public UUID and market',()=>{
 const {relayDisplayName,verifiedRelayLabel}=require('../../scripts/recette/local/orchestrator/native-storefront.cjs');
 const relay={id:'c75ab380-23c4-46a1-9104-8d22456580e6',name:'IT Hub Relais 1785147404083-cxpu23',market_code:'KM'},scope={id:relay.id,name:relay.name,market:'KM'};
 assert.equal(relayDisplayName(relay.name),'IT Hub Relais');assert.equal(verifiedRelayLabel([relay],scope),'IT Hub Relais');
 assert.equal(verifiedRelayLabel([{...relay,id:'wrong'}],scope),null);assert.equal(verifiedRelayLabel([{...relay,market_code:'CM'}],scope),null);assert.equal(verifiedRelayLabel([relay,{...relay,id:'other',name:'IT Hub Relais 1785147404088-z1'}],scope),null);assert.equal(verifiedRelayLabel([{...relay,name:'IT Hub Relais'}],scope),null);
});
test('relay evidence accepts only native same-origin KM GET, never another market or writer',()=>{
 const {isNativeRelayRead}=require('../../scripts/recette/local/orchestrator/loc-native.cjs');
 const req=(u,m='GET')=>({url:()=>u,method:()=>m}),base='http://127.0.0.1:3918/api/relais';
 assert.equal(isNativeRelayRead(req(base)),true);
 assert.equal(isNativeRelayRead(req(base+'?market=KM')),true);
 for(const u of [base+'?market=CM',base+'?market=KM&market=CM',base+'/other',base.replace('3918','3917')])assert.equal(isNativeRelayRead(req(u)),false);
 assert.equal(isNativeRelayRead(req(base,'POST')),false);
});


test('P16 local recipe attestation requires exact server and PG target, fingerprint, marked cash buyer',async()=>{
 const guard=require('../../services/g6-local-recipe-scope-guard');
 const {createHash}=require('node:crypto');
 const buyer='11111111-1111-4111-8111-111111111111',hub='22222222-2222-4222-8222-222222222222';
 const fp=name=>createHash('sha256').update([name,'1','2','3'].join('|')).digest('hex').slice(0,24);
 const name='komerce_p16_test',socket={name,host:'127.0.0.1',port:5433};
 const e={NODE_ENV:'test',KOMERCE_ENV:'test',PORT:'3918',FRONTEND_URL:'http://127.0.0.1:3918',DATABASE_URL:'postgres://test@127.0.0.1:5433/'+name,KOMERCE_LOCAL_RECIPE_ENABLED:'1',KOMERCE_LOCAL_RECIPE_DB_FINGERPRINT:fp(name),KOMERCE_LOCAL_RECIPE_BUYER_IDS:buyer,KOMERCE_LOCAL_RECIPE_HUB_IDS:hub};
 const db=(sock=socket,marked=true)=>({query:async sql=>({rows:sql.includes('inet_server_addr')?[sock]:sql.includes('pg_database')?[{name:sock.name,oid:'1',started:'2'}]:sql.includes('pg_control_system')?[{sysid:'3'}]:sql.includes('e2e_test_accounts')?(marked?[{id:buyer}]:[]):[]})});
 const user={id:buyer,role:'client'},body={payment_mode:'cash_relais',items:[{quantity:1}]};
 assert.equal(await guard.checkout(db(),user,body,e),true);
 for(const d of [{PORT:'3917'},{FRONTEND_URL:'http://127.0.0.1:3917'},{DATABASE_URL:'postgres://test@127.0.0.1:5433/komerce_m06_test'}])await assert.rejects(guard.checkout(db(),user,body,{...e,...d}),/LOCAL_RECIPE_DB_FORBIDDEN/);
 for(const d of [{name:'komerce_m06_test'},{name:'komerce_other_test'},{host:'10.0.0.1'},{port:5432}])await assert.rejects(guard.checkout(db({...socket,...d}),user,body,e),/LOCAL_RECIPE_DB_FORBIDDEN/);
 await assert.rejects(guard.checkout(db(),user,body,{...e,KOMERCE_LOCAL_RECIPE_DB_FINGERPRINT:fp('wrong')}),/FINGERPRINT_DRIFT/);
 await assert.rejects(guard.checkout(db(socket,false),user,body,e),/ACTOR_NOT_MARKED/);
 await assert.rejects(guard.checkout(db(),{...user,id:hub},body,e),/ACTOR_NOT_ALLOWED/);
 for(const d of [{payment_mode:'stripe_eur'},{use_wallet:true}])await assert.rejects(guard.checkout(db(),user,{...body,...d},e),/CHECKOUT_CASH_ONLY/);
 for(const d of [{KOMERCE_ENV:'staging'},{NODE_ENV:'production'},{RAILWAY_PROJECT_ID:'x'}])await assert.rejects(guard.checkout(db(),user,body,{...e,...d}),/ENV_FORBIDDEN/);
 const m06={...socket,name:'komerce_m06_test'};
 assert.equal(await guard.checkout(db(m06),user,body,{...e,PORT:'3917',FRONTEND_URL:'http://127.0.0.1:3917',DATABASE_URL:'postgres://test@127.0.0.1:5433/komerce_m06_test',KOMERCE_LOCAL_RECIPE_DB_FINGERPRINT:fp(m06.name)}),true);
});
