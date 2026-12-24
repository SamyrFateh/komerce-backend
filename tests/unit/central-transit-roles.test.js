'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const { CENTRAL_TRANSIT_ROLES } = require('../../config/central-transit-roles');
test('central transit roles are exact and immutable', () => {
  expect(CENTRAL_TRANSIT_ROLES).toEqual(['agent_hub', 'agent_transitaire']);
  expect(Object.isFrozen(CENTRAL_TRANSIT_ROLES)).toBe(true);
  expect(() => CENTRAL_TRANSIT_ROLES.push('admin')).toThrow(TypeError);
});
