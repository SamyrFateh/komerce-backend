'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({}));
jest.mock('../../services/documents/refund-receipt',()=>({issue:jest.fn()}));
const {authorizeCashRefund: run}=require('../../services/local-cash-refund-handoff');
const id='11111111-1111-4111-8111-111111111111';
const holder='22222222-2222-4222-8222-222222222222';
const input={orderId:id,orderItemId:id,reservationId:id,holderId:holder,actor:{id,role:'admin'},originalPayerProofRef:'payer-proof',identityCheckProofRef:'identity-proof'};
test('rejects same evidence before DB access',async()=>{const db={getClient:jest.fn()};await expect(run({...input,identityCheckProofRef:'payer-proof',db})).rejects.toMatchObject({code:'LOCAL_CASH_REFUND_DISTINCT_EVIDENCE_REQUIRED'});expect(db.getClient).not.toHaveBeenCalled();});
test('« En équipe » : refuse que la même personne autorise et remette, sans rien écrire',async()=>{
  const query=jest.fn(async sql=>/market_solo/.test(sql)?{rows:[{solo:false}]}:/SELECT r\.\*/.test(sql)?{rows:[{market_id:holder,payment_mode:'cash_relais',currency:'KMF',minor_unit:0,market_currency:'KMF',market_minor_unit:0,status:'reserved',payment_status:'paid'}]}:{rows:[{order_id:id}]});
  await expect(run({...input,holderId:id,db:{getClient:async()=>({query,release(){}})}})).rejects.toMatchObject({code:'LOCAL_CASH_REFUND_DUAL_ACTOR_REQUIRED'});
  expect(query.mock.calls.some(([sql])=>/INSERT|UPDATE (?!.*SKIP)/.test(sql)&&!/FOR UPDATE/.test(sql))).toBe(false);expect(query).toHaveBeenCalledWith('ROLLBACK');
});
