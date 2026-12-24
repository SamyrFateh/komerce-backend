'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const mockScopeSql=jest.fn();
jest.mock('../../services/g6-local-recipe-scope-guard',()=>({returnScopeSql:(...a)=>mockScopeSql(...a)}));
jest.mock('../../services/market-delegation-service',()=>({resolveAuthorization:jest.fn().mockResolvedValue(true)}));
const leases=require('../../services/relay-order-task-leases');
const TOKEN='11111111-1111-4111-8111-111111111111',ORDER='22222222-2222-4222-8222-222222222222',MARKET='33333333-3333-4333-8333-333333333333';
const actor={id:'44444444-4444-4444-8444-444444444444',role:'agent_relais'};
const db=(order,admitted)=>({query:jest.fn(async sql=>{
 if(/FROM orders o JOIN users u/.test(sql))return {rows:[order]};
 if(/SELECT 1 FROM orders o WHERE o\.id=\$1 AND/.test(sql))return {rows:admitted?[{}]:[]};
 if(/FROM hub_task_leases/.test(sql))return {rows:[]};
 throw new Error('unexpected '+sql.slice(0,60));})});
const input={kind:'relay_sav',reference:'KM-IT01-ABCD100',actor,token:TOKEN};
const base={id:ORDER,market_id:MARKET,payment_mode:'cash_relais',payment_status:'paid',code:'KM'};
beforeEach(()=>{mockScopeSql.mockReset();mockScopeSql.mockResolvedValue('o.simulation_scope IS NULL');});
test('commande reelle : reservation SAV lisible sans consulter la garde de recette',async()=>{
 await expect(leases.read(db({...base,simulation_scope:null}),input)).resolves.toBeDefined();expect(mockScopeSql).not.toHaveBeenCalled();
});
test('commande de recette admise par la garde (staging ou P16 atteste) : lisible',async()=>{
 const q=db({...base,simulation_scope:'G6-LOCAL'},true);await expect(leases.read(q,input)).resolves.toBeDefined();
 expect(mockScopeSql).toHaveBeenCalledWith(q);expect(q.query.mock.calls.some(([s])=>/AND o\.simulation_scope IS NULL/.test(s))).toBe(true);
});
test('commande de recette non admise : dossier hors perimetre (fail-closed)',async()=>{
 await expect(leases.read(db({...base,simulation_scope:'G6-LOCAL'},false),input)).rejects.toMatchObject({status:404,code:'HUB_TASK_NOT_FOUND'});
});
