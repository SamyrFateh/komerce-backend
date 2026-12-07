/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../db',()=>({withTransaction:jest.fn()}));
jest.mock('../../services/hub-box-custody-scans',()=>({confirmBoxScan:jest.fn()}));
jest.mock('../../services/international-shipment-journey',()=>({transition:jest.fn()}));
const { validateAction, configuredActor, ACTIONS }=require('../../services/e2e-recette-session');
const id='00000000-0000-4000-8000-000000000001';
const scan={grant_id:id,action:'HUB_HANDOVER',proof_ref:'RCT proof',confirmed:true,code:'BOX-1'};
test('typed allowlist, no generic proxy or status force',()=>{
  expect(validateAction(scan)).toEqual({scan:true,role:'agent_hub'});
  expect(validateAction({...scan,action:'CARRIER_ACCEPTED'}).role).toBe('agent_transitaire');
  for(const action of ['collected','relay_received','customs_released','local_delivery','__proto__','toString']){
    expect(()=>validateAction({...scan,action})).toThrow('E2E_ACTION_INVALID');
  }
  expect(()=>validateAction({...scan,actor_id:id})).toThrow();
  expect(()=>validateAction({...scan,market:'KM'})).toThrow();
  expect(()=>validateAction({...scan,confirmed:false})).toThrow();
  expect(Object.keys(ACTIONS)).toHaveLength(8);
});
test('only server-configured market and actor mapping is accepted',()=>{
  const env={E2E_RECETTE_FIXTURE_ACTORS:JSON.stringify({KM:{agent_hub:id}})};
  expect(configuredActor(env,'KM','agent_hub')).toBe(id);
  expect(configuredActor(env,'CM','agent_hub')).toBeNull();
  expect(configuredActor(env,'KM','agent_transitaire')).toBeNull();
  expect(configuredActor({},'KM','agent_hub')).toBeNull();
  expect(configuredActor({E2E_RECETTE_FIXTURE_ACTORS:'invalid'},'KM','agent_hub')).toBeNull();
});
test('explicit handover and departure fields',()=>{
  expect(validateAction({grant_id:id,action:'handed_over',proof_ref:'proof',confirmed:true,forwarder_name:'Test',transport_mode:'air'})).toEqual({scan:false,role:'agent_hub'});
  expect(()=>validateAction({grant_id:id,action:'in_transit',proof_ref:'proof',confirmed:true})).toThrow();
});
