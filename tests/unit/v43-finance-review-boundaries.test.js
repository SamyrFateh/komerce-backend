'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const adapter=require('../../scripts/v43-front/finance-adapter');
const views=require('../../scripts/v43-front/finance-views');
const caps={role:'agent_relais',destinations:['cash'],relay:{market_code:'KM'}};
const raw={scope:{code:'KM',name:'Relais A',relay_scoped:true},summary:{held_kmf:50,closed_kmf:null},custody:{holders:[{role:'agent_relais',balance_kmf:50}],transfers:[]}};
test('périmètre exact et non-projeté : garde personnelle, autres détenteurs et clôture inconnus',()=>{
 const state=adapter.build({caps,market:'KM',data:{workspace:raw}});
 expect(state.denied).toBe(false);expect(state.workspace.relayScoped).toBe(true);
 expect(views.env(state,'Garde cash','2026-12').cashSnapshot().balances).toEqual({relay:{amount:'50',currency:'KMF'},collector:null,final:null,controlled:null});
 for(const scope of [{code:'CM',relay_scoped:true},{code:'KM'},{code:'KM',relay_scoped:false}]){
  const s=adapter.build({caps,market:'KM',data:{workspace:{...raw,scope}}});expect(s.denied).toBe(true);expect(s.workspace).toBe(undefined);
 }
 const admin={role:'admin',markets:[{market_code:'KM'}],destinations:['cash']};
 expect(adapter.build({caps:admin,market:'KM',data:{workspace:raw}}).denied).toBe(true);
 const market=adapter.build({caps:admin,market:'KM',data:{workspace:{...raw,scope:{code:'KM'},summary:{held_kmf:50}}}});
 expect(views.env(market,'Garde cash','2026-12').cashSnapshot().balances.final).toBe(null);
});
