'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const adapter=require('../../scripts/v43-front/finance-adapter');
const views=require('../../scripts/v43-front/finance-views');
const caps={role:'admin',markets:[{market_code:'CM'}],destinations:['cash']};
const base={scope:{mode:'market',market:{code:'CM',currency:'XAF'}},data_quality:{scope_enforced:true},period_definition:{days:30,from:'2026-11-04T00:00:00Z',to:'2026-12-03T23:59:59Z',timezone:'Africa/Douala'},refunds:{count:21,total_kmf:250000,recent:[{order_reference:'K000001',amount_kmf:1200,refund_method:'stripe',completed_at:'2026-12-02T10:00:00Z',display_amounts:{currency:'XAF',values:{amount_kmf:'1600'}}}]}};
const state=(finance=base,role='admin')=>{
 const c={...caps,role,markets:[{market_code:'CM',capabilities:['finance.read']}],relay:{market_code:'CM'}};
 return {...adapter.build({caps:c,market:'CM',data:{finance}}),caps:c};
};
test('projection finalisée : aucune conversion, liste bornée, scope exact',()=>{
 const s=state();expect(s.refunds.total).toEqual({amount:'250000',currency:'KMF'});
 expect(s.refunds.rows[0].amount).toEqual({amount:'1200',currency:'KMF'});
 const html=views.refundHistory(s);expect(html).toContain('1 sur 21');expect(html).toContain('K000001');expect(html).toContain('pas des montants natifs');
 expect(adapter.refundRead(base,'KM')).toBe(null);
 expect(adapter.refundRead({...base,data_quality:{scope_enforced:false}},'CM')).toBe(null);
 expect(adapter.refundRead({...base,refunds:{...base.refunds,total_kmf:null}},'CM')).toBe(null);
});
test('refus distinct de zéro ; relais ne reçoit aucune projection ni accès opérateur',()=>{
 expect(state(null).refunds).toBe(null);expect(views.refundHistory(state(null))).toContain('Non disponible');
 const empty=state({...base,refunds:{count:0,total_kmf:0,recent:[]}});
 expect(empty.refunds.count).toBe(0);expect(views.refundHistory(empty)).toContain('0 sur 0');
 const relay=state(base,'agent_relais');expect(relay.refunds).toBe(null);expect(views.refundHistory(relay)).toBe('');
 expect(views.refundActions(relay)).toBe('');
});
test('accès contextuel au parcours canonique seulement admin ; pas de formulaire monétaire dupliqué',()=>{
 const html=views.refundActions(state());expect(html).toContain('data-tab="Gérer les remboursements"');expect(html).toContain('tous marchés');
 expect(html.includes('<form')).toBe(false);expect(html.includes('/g8-remboursements.html')).toBe(false);expect(views.refundWorkspace(state())).toContain('id="g8-list"');expect(views.refundActions(state(base,'market_operator'))).toBe('');
 expect(views.refundActions({...state(),caps:{role:'finance',destinations:['cash']}})).toBe('');
});

test('marché CFA : le rapport affiche la projection serveur en XAF, sans conversion ni base KMF dans le front',()=>{
 const shown=(values)=>({currency:'XAF',values});
 const finance={...base,refunds:{count:1,total_kmf:750,display_amounts:shown({total_kmf:'1000'}),recent:[{order_reference:'K1',amount_kmf:750,refund_method:'stripe',completed_at:'2026-12-01T10:00:00Z',display_amounts:shown({amount_kmf:'1000'})}]}};
 const s=state(finance);expect(s.refunds.total).toEqual({amount:'1000',currency:'XAF'});expect(s.refunds.rows[0].amount).toEqual({amount:'1000',currency:'XAF'});
 const html=views.refundHistory(s);expect(html).toContain('XAF');expect(html).not.toContain('KMF');
 const missing=state({...finance,refunds:{...finance.refunds,display_amounts:shown({total_kmf:null})}});expect(missing.refunds.currency).toBe('KMF');
});
