'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({withTransaction:jest.fn()}));
const db=require('../../db'),s=require('../../services/hub-box-shipment-service');
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
test('missing shipment reference never writes',async()=>{await expect(s.attachBoxToShipment({unitId:id})).rejects.toMatchObject({status:400});expect(db.withTransaction).not.toHaveBeenCalled();});
test('database cross-market refusal stays a conflict',()=>expect(s.translate(Error('hub_box_shipment_market_mismatch'))).toMatchObject({status:409,code:'HUB_BOX_SHIPMENT_MARKET_MISMATCH'}));
test('un scan de poste charge et décharge dans sa propre transaction, sans en ouvrir une seconde',async()=>{
  const database={withTransaction:jest.fn(async()=>'joint')};db.withTransaction.mockClear();
  await expect(s.attachBoxToShipment({unitId:id,shipmentReference:'EXP-1',database})).resolves.toBe('joint');
  await expect(s.detachBoxFromShipment({unitId:id,database})).resolves.toBe('joint');
  expect(database.withTransaction).toHaveBeenCalledTimes(2);expect(db.withTransaction).not.toHaveBeenCalled();
});
