'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../services/incident-write-service',()=>({createSupplierShortageIncident:jest.fn()}));
jest.mock('../../utils/alerts',()=>({createAlert:jest.fn()}));
const {openSupplierShortage:run}=require('../../services/supplier-shortage-service');
const {createSupplierShortageIncident:incident}=require('../../services/incident-write-service');
const {createAlert:alert}=require('../../utils/alerts');
beforeEach(()=>jest.clearAllMocks());
test('missing order item never creates incident or alert',async()=>{const db={query:jest.fn().mockResolvedValue({rows:[]})};expect(await run(db,{orderItemId:'i'})).toEqual({incident:null,created:false,alert_created:false});expect(incident).not.toHaveBeenCalled();expect(alert).not.toHaveBeenCalled();});
test('existing open alert is not duplicated',async()=>{const db={query:jest.fn().mockResolvedValueOnce({rows:[{order_id:'o'}]}).mockResolvedValueOnce({rows:[{}]})};incident.mockResolvedValue({incident:{id:'inc'},created:false});expect(await run(db,{orderItemId:'i',purchaseLineId:'p',missingQuantity:1})).toEqual({incident:{id:'inc'},created:false,alert_created:false});expect(alert).not.toHaveBeenCalled();});
