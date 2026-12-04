'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('fs'),path=require('path');
const read=p=>fs.readFileSync(path.join(__dirname,'../..',p),'utf8');
test('les huit gestes transmettent les deux headers seulement lorsqu’ils existent',async()=>{
 const source=read('routes/admin-finance-accounting-workspace.js');
 const routes=[];
 const router={use(){},get(){},post:(p,...h)=>routes.push({p,h})};
 const noop=(q,s,n)=>n();
 const calls=[];
 const workspace=Object.fromEntries(['createDeposit','verifyDeposit','disputeDeposit','receiveTransfer','controlFinal','reverseReceipt','decideLoss','reverseLoss'].map(name=>[name,async(...args)=>{calls.push({name,args});return {};}]));
 const m={exports:{}};
 const deps={express:{Router:()=>router},'../db':{},'../middleware/auth':{authenticate:noop,requireRole:()=>noop},'../middleware/require-market-delegated-capability':{requireMarketDelegatedCapability:()=>noop},'../services/finance-accounting-workspace':workspace,'../utils/logger':{child:()=>({})}};
 new Function('require','module','exports',source)(p=>deps[p]||{},m,m.exports);
 expect(routes.filter(r=>!r.p.endsWith('/close')).length).toBe(8);expect(routes.filter(r=>r.p.endsWith('/close')).length).toBe(8);
 const res={status(){return this;},json(){}};
 for(const route of routes.filter(r=>!r.p.endsWith('/close'))){
  const req={params:{depositRef:'D1',lossId:'L1'},body:{},workspaceMarket:{id:'m'},user:{id:'actor',role:'admin'},get:()=>undefined};
  await route.h.at(-1)(req,res,e=>{throw e});
  const base=calls.at(-1);
  expect(base.args.at(-1).id).toBe('actor');
  await route.h.at(-1)({...req,get:k=>k==='Idempotency-Key'?'key':'actor'},res,e=>{throw e});
  expect(calls.at(-1).args).toEqual([...base.args,{key:'key',actor:'actor'}]);
  await route.h.at(-1)({...req,get:k=>k==='X-Custody-Actor'?'other':undefined},res,e=>{throw e});
  expect(calls.at(-1).args.at(-1)).toEqual({key:undefined,actor:'other'});
 }
});
test('les six writers de garde gardent la signature historique mais transmettent la reprise à clé',async()=>{
 const calls=[],db={};
 const custody=Object.fromEntries(['recordReceipt','recordControl','reverseReceipt','decideLoss','reverseLoss'].map(name=>[name,async(_db,args)=>{calls.push(args);return {}; }]));
 const deposits={createDeposit:async args=>{calls.push(args);return {deposit_ref:'D1'};},withTransaction:async(_db,work)=>work({query:async()=>({rows:[]})})};
 const m={exports:{}};
 new Function('require','module','exports',read('services/finance-accounting-workspace.js'))(p=>p.endsWith('/db')?db:p.includes('cash-custody')?custody:p.includes('cash-deposit')?deposits:{},m,m.exports);
 const svc=m.exports,market={id:'m',code:'KM'},actor={id:'a',role:'admin'};
 for(const [name,args] of [['createDeposit',[{},market,actor]],['receiveTransfer',['D1',{},market,actor]],['controlFinal',['D1',{},market,actor]],['reverseReceipt',['D1',{},market,actor]],['decideLoss',[{},market,actor]],['reverseLoss',['L1',{},market,actor]]]){
  await svc[name](...args);const base=calls.at(-1);
  expect(Object.hasOwn(base,'operationKey')).toBe(false);expect(Object.hasOwn(base,'expectedActor')).toBe(false);
  await svc[name](...args,{key:'key',actor:'a'});
  expect(calls.at(-1)).toEqual({...base,operationKey:'key',expectedActor:'a'});
 }
});
