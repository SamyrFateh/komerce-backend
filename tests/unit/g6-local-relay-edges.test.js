/** @komerce-arch-lite
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @role g6-local-relay-edges-contract-tests
 * @domain recette
 * @layer test
 * @owner backend-core
 * @purpose Contract and refusal tests for relay edge module.
 * @impact-areas recette, relay, safety
 */
'use strict';
const e=require('../../scripts/recette/local/campaign-relay-edges');
const canonical=require('../../scripts/recette/canonical/stage-registry');
const ident={loopback:true,sha:'s',db_fingerprint:'f'};
const act=(id,extra={})=>({identity:{id,role:'agent_relais',marked_test:true,relais_id:'r'+id,...extra}});
test('24 cells, stages match canonical registry',()=>{
 expect(e.boundCells()).toHaveLength(24);
 const map={};
 for(const s of e.SCENARIOS){const ids=canonical.SCENARIO_STAGE_IDS[map[s]||s];expect(ids).toEqual(expect.arrayContaining(e.CELLS[s].stages));expect(ids).toContain(e.CELLS[s].checkpoint);}
});
test('preflight refuses missing/unmarked actors and unattested isolation',()=>{
 const fixture={order:{relais_id:'ra',status:'available'}};
 expect(()=>e.preflight('N21',{actors:{agent:act('a')},fixture,identity:ident})).toThrow('LOCAL_RELAY_EDGES_PREREQ_ACTOR_FOREIGN');
 expect(()=>e.preflight('N21',{actors:{agent:act('a'),foreign:{identity:{id:'f',role:'x'}}},fixture,identity:ident})).toThrow('PREREQ_ACTOR_FOREIGN');
 expect(()=>e.preflight('N21',{actors:{agent:act('a'),foreign:act('f')},fixture,identity:{}})).toThrow('ISOLATION_UNATTESTED');
 expect(e.preflight('N21',{actors:{agent:act('a'),foreign:act('f')},fixture,identity:ident})).toBe(true);
 expect(()=>e.preflight('N23',{actors:{agent:act('a')},fixture,identity:ident})).toThrow('N23_PREREQ_TEST_ACCOUNT_REQUIRED');
 expect(()=>e.preflight('N22',{actors:{agent:act('a'),foreign:act('f'),second_order:act('s')},fixture,identity:ident})).toThrow('SECOND_RELAY_ORDER');
 expect(()=>e.preflight('N25',{actors:{agent:act('a'),admin:act('b'),client:act('c')},fixture,identity:ident})).toThrow('COLLECTED_ORDER');
 expect(()=>e.preflight('N99',{})).toThrow('SCENARIO_INVALID');
});
test('N23 attempts are bounded',()=>{
 const wrong=Array.from({length:7},(_,i)=>'C'+i);
 expect(e.collectPlan('N23',{realLast4:'1234',wrong})).toHaveLength(9);
 expect(()=>e.collectPlan('N23',{realLast4:'1234',wrong:[...wrong,'x']})).toThrow('NOT_BOUNDED');
 expect(()=>e.collectPlan('N23',{realLast4:'1',wrong:[]})).toThrow('NOT_BOUNDED');
});
test('leak detector and state comparator',()=>{
 expect(e.leaks({a:'KM-1'},['KM-1','x'])).toEqual(['KM-1']);
 expect(e.leaks({error:'forbidden'},['KM-1'])).toEqual([]);
 const a={status:'available',attempts:1,collected_scans:0},b={...a,attempts:3};
 expect(e.unchanged(a,b)).toBe(true);
 expect(e.unchanged(a,b,{allowAttempts:false})).toBe(false);
 expect(e.unchanged(a,{...a,collected_scans:1})).toBe(false);
});
test('run fails closed on missing prerequisites before any writer',async()=>{
 const stage=jest.fn(),probe=jest.fn();
 await expect(e.run({scenario:'N21',actors:{},fixture:{},identity:ident,stage,probe})).rejects.toThrow('PREREQ_ACTOR');
 expect(stage).not.toHaveBeenCalled();expect(probe).not.toHaveBeenCalled();
});
test('N21 does not PASS when a foreign read discloses the order',async()=>{
 const order={id:'o1',reference:'KM-R1',relais_id:'ra'},snapRow={status:'available',code_alive:true,attempts:0,collected_scans:0,qty_collected:0,disputes:0,refunds:0,psp_intents:0,wallet_tx:0};
 const db={query:async()=>({rows:[snapRow]})},pass=jest.fn();
 const read=async(a,l)=>a.identity.id==='f'?{http:200,scoped_empty:true,body:{ref:'KM-R1'}}:{http:200,body:{}};
 await expect(e.run({scenario:'N21',db,order,actors:{agent:act('a'),foreign:act('f')},fixture:{order},identity:ident,stage:()=>{},pass,probe:async()=>({http:403}),read,attest:async()=>{},shot:async()=>'s',oracles:{},negative:{},syntheticCode:()=>'ZZZZZZZZ'})).rejects.toThrow('DATA_DISCLOSED');
 expect(pass).not.toHaveBeenCalled();
});
test('N21 passes only with refusals, clean reads and unchanged PG, via canonical oracle',async()=>{
 const order={id:'o1',reference:'KM-R1',relais_id:'ra'},row={status:'available',code_alive:true,attempts:0,collected_scans:0,qty_collected:0,disputes:0,refunds:0,psp_intents:0,wallet_tx:0};
 const db={query:async()=>({rows:[row]})},pass=jest.fn(),negative={oracleCrossRelay:jest.fn(async()=>({status:'available'}))};
 const r=await e.run({scenario:'N21',db,order,actors:{agent:act('a'),foreign:act('f')},fixture:{order},identity:ident,stage:()=>{},pass,probe:async()=>({http:403}),read:async(a)=>a.identity.id==='f'?{http:404,body:{}}:{http:200,body:{}},attest:async()=>{},shot:async()=>'s',oracles:{assertNoHubOrTransport:()=>{}},negative,syntheticCode:()=>'ZZZZZZZZ'});
 expect(negative.oracleCrossRelay).toHaveBeenCalled();expect(pass).toHaveBeenCalledTimes(2);expect(r.verdict).toBe('NOT_PROVEN_UNTIL_RUNTIME');
});
test('N29 refuses wrong status codes',async()=>{
 const row={status:'available',code_alive:true,attempts:0,collected_scans:0,qty_collected:0,disputes:0,refunds:0,psp_intents:0,wallet_tx:0};
 const base={scenario:'N29',db:{query:async()=>({rows:[row]})},order:{id:'o',reference:'R'},actors:{agent:act('a'),client:act('c')},fixture:{},identity:ident,stage:()=>{},pass:()=>{},attest:async()=>{},shot:async()=>'s',oracles:{},negative:{},syntheticCode:()=>'Z'};
 await expect(e.run({...base,probe:async()=>({http:403})})).rejects.toThrow('401_NOT_PROVEN');
});

test('native SAV suffix rejects non-loopback and a non-collected order before any writer',async()=>{
 const stage=jest.fn(),post=jest.fn(),db={query:jest.fn(async()=>({rows:[{reference:'R',user_id:'u',relais_id:'r',status:'available',payment_status:'paid'}]}))};
 const base={scenario:'N25',db,order:{id:'o',reference:'R'},scope:{user_id:'u',relais_id:'r',agent_id:'a'},relay:{identity:{id:'a'}},stage,post};
 await expect(e.sav({...base,BASE:'https://example.invalid'})).rejects.toThrow('LOCAL_SAV_SCOPE');
 await expect(e.sav({...base,BASE:'http://127.0.0.1:3917'})).rejects.toThrow('LOCAL_SAV_ORDER_SCOPE');
 expect(stage).not.toHaveBeenCalled();expect(post).not.toHaveBeenCalled();
});
test('N25/N26b share the post-collection canonical checkpoint',()=>{
 for(const id of ['N25','N26b']){
  const stages=canonical.SCENARIO_STAGE_IDS[id];
  expect(stages.slice(-3)).toEqual(['LOCAL_CLIENT_PICKUP',...e.CELLS[id].stages]);
 }
});
