'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'../..',p),'utf8');

async function fenceFixture(source,assert){
 const U='11111111-1111-4111-8111-111111111111',A='22222222-2222-4222-8222-222222222222',M='33333333-3333-4333-8333-333333333333',K='44444444-4444-4444-8444-444444444444',T='55555555-5555-4555-8555-555555555555';
 const audits=[],held=new Map(),events=[];
 let permitted=true,positive=null,readerArgs=null;
 const error=(code,msg,status)=>Object.assign(Error(msg),{code,status});
 const reads={ './market-delegation-network-service':['readRelayInvitationRecovery','invitation_recovery'], './market-provisioning-service':['readOperatingLeadRecovery','lead_recovery'], './market-delegation-team-service':['readTeamOperation','team_recovery'], './market-delegation-network-operation-service':['readNetworkOperation','network_recovery'], './central-user-operation-service':['readCentralUserOperation','user_recovery'], './central-market-operation-service':['readCentralMarketOperation','market_recovery']};
 const mod={exports:{}};
 Function('require','module',source)(name=>{
  if(name==='./market-delegation-service')return {delegationError:error,audit:async(db,a)=>{db.pending.push(a);events.push('audit:'+a.action);}};
  const [method,field]=reads[name];return {[method]:async(db,a)=>{readerArgs=a;if(!permitted)throw error('DENIED','refus',403);return {[field]:positive};}};
 },mod);
 const {guardPreparedWrite,cancelPreparation}=mod.exports;
 const tx=()=>{
  const keys=[],pending=[];
  const db={pending,query:async(sql,params)=>{
   if(sql.includes('pg_advisory_xact_lock')){
    const key=params[0];while(held.has(key))await held.get(key).promise;
    let release;const promise=new Promise(r=>release=r);held.set(key,{promise,release});keys.push(key);events.push('lock:'+key);return {rows:[]};
   }
   if(sql.startsWith('SELECT payload_after'))return {rows:audits.filter(a=>a.action===params[0]&&a.actorUserId===params[1]&&a.correlationId===params[2]).map(a=>({payload_after:a.after}))};
   if(sql.startsWith('SELECT action'))return {rows:audits.filter(a=>a.actorUserId===params[0]&&a.correlationId===params[1]&&params[2].includes(a.action))};
   if(sql.includes('FROM markets WHERE'))return {rows:[{id:M}]};
   if(sql.includes('FROM market_operating_assignments'))return {rows:params[0]===A&&params[1]===M?[{id:A}]:[]};
   throw Error('SQL unexpected '+sql);
  },end(commit=true){if(commit)audits.push(...pending);for(const key of keys){const h=held.get(key);held.delete(key);h.release();}events.push(commit?'commit':'rollback');}};
  return db;
 };
 const reject=async(fn,code)=>{try{await fn();return false;}catch(e){return e.code===code;}};
 const req={user:{id:U},headers:{'x-delegation-actor':U,'x-correlation-id':K}};
 const input={protocol:'v43-fence-1',family:'team',correlationId:K,spec:{marketCode:'KM',expectedAssignment:A,operation:'revoke_member',targetId:T}};
 const args={actorUserId:U,actorRole:'market_operator',expectedActor:U,input};
 // Cancellation first. The writer must wait until the audit commits.
 let c=tx(),w=tx();
 const fact=await cancelPreparation(c,args);
 assert(fact.state==='NOT_EXECUTED'&&c.pending.length===1&&audits.length===0,'proof staged until transaction commit');
 let finished=false;const late=reject(()=>guardPreparedWrite(w,req),'MANAGEMENT_PREPARATION_CANCELED').then(x=>{finished=true;return x;});
 await Promise.resolve();assert(!finished,'late writer waits for cancellation commit');
 c.end();assert(await late,'late writer refused after commit');w.end(false);
 assert(audits.length===1&&audits[0].marketId===M&&audits[0].assignmentId===A,'durable scoped audit');
 assert(readerArgs.actorUserId===U&&readerArgs.expectedAssignment===A,'canonical authority read');
 c=tx();assert((await cancelPreparation(c,args)).state==='NOT_EXECUTED'&&c.pending.length===0,'idempotent exact repeat');c.end();
 c=tx();assert(await reject(()=>cancelPreparation(c,{...args,input:{...input,spec:{...input.spec,targetId:U}}}),'MANAGEMENT_PREPARATION_CONFLICT'),'different target denied');c.end(false);
 audits.length=0;
 // Writer first: the cancellation waits, then sees the committed fact.
 w=tx();await guardPreparedWrite(w,req);c=tx();
 finished=false;const raced=reject(()=>cancelPreparation(c,args),'MANAGEMENT_PREPARATION_EXECUTED').then(x=>{finished=true;return x;});
 await Promise.resolve();assert(!finished,'cancellation waits for writer');
 w.pending.push({action:'TEAM_OPERATION_COMMITTED',actorUserId:U,correlationId:K});w.end();
 assert(await raced&&c.pending.length===0,'committed writer wins');c.end(false);
 // Refuse even a different canonical family using the same actor/correlation.
 c=tx();assert(await reject(()=>cancelPreparation(c,args),'MANAGEMENT_PREPARATION_EXECUTED'),'cross-family positive fence');c.end(false);
 audits.length=0;
 w=tx();await guardPreparedWrite(w,req);c=tx();
 const afterRollback=cancelPreparation(c,args);w.end(false);
 assert((await afterRollback).state==='NOT_EXECUTED','rolled back writer can be canceled');c.end();
 audits.length=0;
 permitted=false;c=tx();assert(await reject(()=>cancelPreparation(c,args),'DENIED')&&c.pending.length===0,'no authority no cancellation');c.end(false);permitted=true;
 positive={state:'COMMITTED'};c=tx();assert(await reject(()=>cancelPreparation(c,args),'MANAGEMENT_PREPARATION_EXECUTED'),'canonical positive refuses');c.end(false);positive=null;
 c=tx();assert(await reject(()=>cancelPreparation(c,{...args,expectedActor:T}),'MANAGEMENT_ACTOR_CHANGED'),'actor mismatch refused');c.end(false);
 c=tx();assert(await reject(()=>cancelPreparation(c,{...args,input:{...input,spec:{...input.spec,email:'PRIVATE'}}}),'MANAGEMENT_PREPARATION_INVALID'),'extra body rejected');c.end(false);
 c=tx();assert(await reject(()=>cancelPreparation(c,{...args,input:{...input,protocol:'old'}}),'MANAGEMENT_PREPARATION_INVALID'),'old protocol refused');c.end(false);
 const cases=[
 ['relay_invite',{marketCode:'KM',expectedAssignment:A,relaisId:T}],
 ['lead',{marketCode:'KM',expectedAssignment:A,fromMembershipId:U,toMembershipId:T}],
 ['team',input.spec],
 ['network',{marketCode:'KM',expectedAssignment:A,operation:'relay_assign',targetId:T,agentId:U}],
 ['user',{operation:'grant',targetId:T,marketCodes:['KM'],scopeRole:'viewer'}],
 ['user',{operation:'role',targetId:T,marketCodes:[],scopeRole:null,targetRole:'finance'}],
 ['user',{operation:'password',targetId:T,marketCodes:[],scopeRole:null}],
 ['user',{operation:'anonymize',targetId:T,marketCodes:[],scopeRole:null}],
 ['market',{marketCode:'KM',operation:'assignment',selection:'ENDED',marketId:M,assignmentId:A,marketStatus:'ACTIVE',assignmentStatus:'ACTIVE'}]
 ];
 for(const [family,spec] of cases){
  audits.length=0;c=tx();const f=await cancelPreparation(c,{...args,input:{...input,family,spec}});
  assert(f.family===family&&f.state==='NOT_EXECUTED'&&c.pending.length===1,'canonical reader '+family);c.end();
  w=tx();assert(await reject(()=>guardPreparedWrite(w,req),'MANAGEMENT_PREPARATION_CANCELED'),'family fenced '+family);w.end(false);
 }
 w=tx();await guardPreparedWrite(w,{user:{id:U},headers:{}});assert(w.pending.length===0,'legacy no prepared correlation');w.end();
}
test('A3 : clôture transactionnelle, concurrence et six familles de preuves',async()=>{
 await fenceFixture(read('services/management-preparation-fence.js'),(ok,msg)=>{if(!ok)throw Error(msg);});
});
test('A3 : les gestes préparés passent par la même barrière dans leur transaction',()=>{
 const routes={'routes/market-delegation-team.js':4,'routes/market-delegation-network.js':6,'routes/market-delegation-provider.js':4,'routes/admin/users.js':6,'routes/admin-market-control-plane.js':8};
 for(const [file,count] of Object.entries(routes)){
  const s=read(file);
  expect((s.match(/,req\);/g)||[]).length).toBe(count);
  expect(s.indexOf('if(preparedRequest)await guardPreparedWrite(client,preparedRequest);')<s.indexOf('const result = await work(client);')).toBe(true);
 }
 expect(read('routes/admin/users.js')).toContain('},marked?req:undefined);');
 const route=read('routes/market-delegation-management-recovery.js');
 expect(route.includes("router.post('/management/recovery/cancel',authenticate")).toBe(true);
 expect(route.indexOf("await client.query('COMMIT');")<route.indexOf('res.json({recovery:fact})')).toBe(true);
});

test('A3 : transaction réelle de route, refus avant writer et rollback',async()=>{
 for(const file of ['routes/market-delegation-team.js','routes/market-delegation-network.js','routes/market-delegation-provider.js','routes/admin/users.js','routes/admin-market-control-plane.js']){
  const src=read(file),start=src.indexOf('async function withTransaction(work,preparedRequest)'),end=src.indexOf('\n}',start)+2;
  const events=[],client={query:async s=>events.push(s),release:()=>events.push('release')};
  let denied=false;
  const run=Function('db','guardPreparedWrite',src.slice(start,end)+'\nreturn withTransaction;')({getClient:async()=>client},async()=>{events.push('fence');if(denied)throw Error('canceled');});
  const writer=async()=>{events.push('writer');return 42;};
  expect(await run(writer,{})).toBe(42);expect(events.join(',')).toBe('BEGIN,fence,writer,COMMIT,release');
  events.length=0;denied=true;let refused=false;
  try{await run(writer,{});}catch(e){refused=e.message==='canceled';}
  expect(refused).toBe(true);expect(events.join(',')).toBe('BEGIN,fence,ROLLBACK,release');
 }
 expect(read('routes/admin/users.js').includes("err.code==='MANAGEMENT_PREPARATION_CANCELED'")).toBe(true);
});

test('les preuves de gestion refusent un contexte sans acteur avant une lecture SQL', async () => {
 const db={query:jest.fn()};
 const market=require('../../services/central-market-operation-service');
 const user=require('../../services/central-user-operation-service');
 const network=require('../../services/market-delegation-network-operation-service');
 const team=require('../../services/market-delegation-team-service');
 const fence=require('../../services/management-preparation-fence');
 await expect(market.readCentralMarketOperation(db,{})).rejects.toMatchObject({status:403});
 await expect(user.readCentralUserOperation(db,{})).rejects.toHaveProperty('code');
 await expect(network.readNetworkOperation(db,{})).rejects.toHaveProperty('code');
 await expect(team.readTeamOperation(db,{})).rejects.toHaveProperty('code');
 await expect(fence.cancelPreparation(db,{})).rejects.toMatchObject({status:403});
 expect(db.query).not.toHaveBeenCalled();
});
