/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Mobile navigation must project, never extend, the authorized V44 destinations.
 */
'use strict';
const { model } = require('../../public/dashboards/v44/bridge/mobile');
const groups = [
  { id: 'decision', label: 'Pilotage', keys: ['pilot'] },
  { id: 'operations', label: 'Opérations', keys: ['action','hub','shipping','relay'] },
  { id: 'records', label: 'Dossiers', keys: ['orders','clients','relay'] },
];
test('does not expose unauthorized or duplicate destinations', () => {
  const result = model(groups,['relay','action'],'agent_relais','relay');
  expect(result.landing).toBe('relay');
  expect(result.quick).toEqual(['action']);
  expect(result.menu.flatMap(group => group.keys)).toEqual(['action','relay']);
});
test('uses at most two permitted non-home shortcuts', () => {
  const result = model(groups,['pilot','orders','clients','hub'],'admin','pilot');
  expect(result.quick).toEqual(['orders','hub']);
  expect(result.landing).toBe('pilot');
  expect(result.menu.flatMap(group => group.keys)).toEqual(['pilot','hub','orders','clients']);
});
test('fails closed without allowed destinations', () => {
  expect(model(groups,[],'admin','pilot')).toEqual({ menu:[], landing:undefined, quick:[] });
});
test('fallback landing is an authorized visible destination', () => {
  expect(model(groups,['orders'],'unknown','pilot').landing).toBe('orders');
});
