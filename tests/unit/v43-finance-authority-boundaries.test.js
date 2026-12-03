'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('fs'),path=require('path');
const read=name=>fs.readFileSync(path.join(__dirname,'../..',name),'utf8');
// Execute actual registered route stacks against instrumented dependencies.
function loadRoute(source,grant){
 const routes=[],router={get:(p,...h)=>routes.push({method:'GET',p,h}),post:(p,...h)=>routes.push({method:'POST',p,h}),use:()=>{}};
 const capability=(cap,opts={})=>Object.assign((_req,_res,next)=>next(),{cap,audit:opts.audit!==false});
 const module={exports:{}};
 const deps={
  express:{Router:()=>router},
  '../db':{},
  '../middleware/auth':{authenticate:(_q,_s,n)=>n(),requireRole:roles=>(q,s,n)=>roles.includes(q.user.role)?n():s.status(403).json({code:'ROLE_DENIED'})},
  '../middleware/require-dashboard-global-authority':{hasDashboardGlobalAuthority:grant},
  '../middleware/require-market-delegated-capability':{requireMarketDelegatedCapability:capability},
  '../utils/logger':{child:()=>({})}
 };
 new Function('require','module','exports',source)(p=>deps[p]||{},module,module.exports);
 return routes;
}
async function runGuards(route,role){
 const res={code:200,body:null,status(c){this.code=c;return this;},json(b){this.body=b;return this;}};
 const req={user:{id:'actor',role},method:route.method};let advanced=false;
 const guards=route.h.slice(0,-1);
 async function step(i){if(i===guards.length){advanced=true;return;}return guards[i](req,res,err=>{if(err)throw err;return step(i+1);});}
 await step(0);return {advanced,code:res.code,body:res.body};
}
test('all seven central routes deny Finance without a current grant; keep administrator and reject delegated role',async()=>{
 let allowed=false,calls=0;
 const routes=loadRoute(read('routes/admin-market-settlement.js'),async id=>{expect(id).toBe('actor');calls++;return allowed;});
 expect(routes.length).toBe(7);
 for(const route of routes){
  const denied=await runGuards(route,'finance');expect(denied.advanced).toBe(false);expect(denied.code).toBe(403);
  expect(denied.body.code).toBe('FINANCE_CENTRAL_AUTHORITY_REQUIRED');
  expect((await runGuards(route,'market_operator')).advanced).toBe(false);
  expect((await runGuards(route,'admin')).advanced).toBe(true);
 }
 expect(calls).toBe(7);
 allowed=true;for(const route of routes)expect((await runGuards(route,'finance')).advanced).toBe(true);
 allowed=false;expect((await runGuards(routes[0],'finance')).advanced).toBe(false);
});
test('proof GET has same capability and does not use a mutation audit guard',()=>{
 const routes=loadRoute(read('routes/admin-finance-accounting-workspace.js'),async()=>true);
 for(const [suffix,verb,cap] of [['custody/receipt/operation/:operationKey','custody/:depositRef/receipt','cash.custody.receive'],['custody/control/operation/:operationKey','custody/:depositRef/control','finance.act'],['deposits/review/operation/:operationKey','deposits/:depositRef/verify','finance.act']]){
  const get=routes.find(r=>r.method==='GET'&&r.p.endsWith(suffix)),post=routes.find(r=>r.method==='POST'&&r.p.endsWith(verb));
  expect(get.h.find(h=>h.cap===cap).audit).toBe(false);
  expect(post.h.find(h=>h.cap===cap).audit).toBe(true);
 }
 const get=routes.find(r=>r.method==='GET'&&r.p.endsWith('deposits/operation/:operationKey'));
 const post=routes.find(r=>r.method==='POST'&&r.p.endsWith('/deposits'));
 expect(get.h.some(h=>h.name==='requireDepositProofMarketAccess')).toBe(true);
 expect(post.h.some(h=>h.name==='requireDepositMarketAccess')).toBe(true);
 const source=read('routes/admin-finance-accounting-workspace.js');
 expect(source.includes('return requireCustodyReceiveRead(req,res,next)')).toBe(true);
});
