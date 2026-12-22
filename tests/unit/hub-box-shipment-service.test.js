'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({withTransaction:jest.fn()}));
const db=require('../../db'),s=require('../../services/hub-box-shipment-service');
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
test('missing shipment reference never writes',async()=>{await expect(s.attachBoxToShipment({unitId:id})).rejects.toMatchObject({status:400});expect(db.withTransaction).not.toHaveBeenCalled();});
test('database cross-market refusal stays a conflict',()=>expect(s.translate(Error('hub_box_shipment_market_mismatch'))).toMatchObject({status:409,code:'HUB_BOX_SHIPMENT_MARKET_MISMATCH'}));
