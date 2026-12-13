/** @komerce-arch-lite
 * @role g6-local-import-transport-customs-contract-tests
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Test exact local transport and customs payload and event history.
 * @impact-areas recette, logistics, customs, safety
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const t=require('../../scripts/recette/local/campaign-import-forwarder');
const d=require('../../scripts/recette/local/campaign-import-customs');
const sea={shipment_ref:'EXP-2026-0010',transport_mode:'sea',actor_id:'hub',hub_proof:'handover',handoff_proof:'handoff'};
const air={...sea,transport_mode:'air'};
test('seven carrier gestures, four custody scans, distinct hub and carrier actors',()=>{
 const full=t.expectedHistory(sea,'carrier',7);
 expect(full.stage).toBe('arrived');
 expect(full.scans.map(x=>[x.event_type,x.actor_id])).toEqual([['HUB_HANDOVER','hub'],['CARRIER_ACCEPTED','carrier'],['CARRIER_LOADED','carrier'],['CARRIER_DEPARTED','carrier']]);
 expect(full.events.map(x=>x.to_stage)).toEqual(['handed_over','forwarder_received','forwarder_received','in_transit','arrived']);
 expect(()=>t.expectedHistory(sea,'hub',7)).toThrow('LOCAL_FORWARDER_HISTORY_SCOPE');
 expect(()=>t.expectedHistory(sea,'carrier',8)).toThrow('LOCAL_FORWARDER_HISTORY_SCOPE');
});
test('maritime seal and container do not leak into air payload',()=>{
 expect(t.bodyFor(sea,t.STEPS[4],'ABCDEFGH')).toMatchObject({container_sealed:true,event_type:'CARRIER_DEPARTED'});
 expect(t.bodyFor(air,t.STEPS[4],'ABCDEFGH')).not.toHaveProperty('container_sealed');
 expect(t.bodyFor(sea,t.STEPS[2],'ABCDEFGH')).toHaveProperty('container_reference','SIM-LOCAL-CONT-EXP-2026-0010');
 expect(t.bodyFor(air,t.STEPS[2],'ABCDEFGH')).not.toHaveProperty('container_reference');
 expect(()=>t.bodyFor(sea,t.STEPS[4],'bad')).toThrow('LOCAL_FORWARDER_ALIAS_INVALID');
});
test('server-generated customs reference, explicit amount and separated roles',()=>{
 const c={...sea,forwarder_actor_id:'carrier',events:t.expectedHistory(sea,'carrier',7).events};
 const ref='CUS-20261211-ABCDEF',date='2026-12-11';
 expect(d.bodyFor(c,d.STEPS[0],date,null)).toEqual({shipment_date:date,cif_value_kmf:1000,parcel_refs:[]});
 expect(d.bodyFor(c,d.STEPS[1],date,ref)).toMatchObject({customs_reference:ref});
 expect(d.bodyFor(c,d.STEPS[2],date,ref)).toMatchObject({amount_kmf:'0'});
 expect(()=>d.bodyFor(c,d.STEPS[1],date,'SIM-LOCAL-FAKE')).toThrow('LOCAL_CUSTOMS_GENERATED_REFERENCE_REQUIRED');
 const history=d.expectedEvents(c,'admin','hub',5);
 expect(history.slice(0,c.events.length)).toEqual(c.events);
 expect(history.slice(-4).map(x=>[x.event_type,x.actor_id])).toEqual([['customs_linked','admin'],['customs_amount_confirmed','admin'],['stage_changed','admin'],['stage_changed','hub']]);
 expect(()=>d.expectedEvents(c,'carrier','hub',5)).toThrow('LOCAL_CUSTOMS_ACTOR_SCOPE');
});
