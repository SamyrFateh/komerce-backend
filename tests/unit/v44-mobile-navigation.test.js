/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Mobile navigation must project, never extend, the authorized V44 destinations.
 */
'use strict';
const { model, workspacePath, componentCss, scannerAllowed, physicalFrameAllowed } = require('../../public/dashboards/v44/bridge/mobile');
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

test('mobile components attach only to canonical consultation workspace paths', () => {
  expect(workspacePath('orders','/dashboards/v43/orders/index.html')).toBe(true);
  expect(workspacePath('cash','/dashboards/v43/finance/index.html')).toBe(true);
  expect(workspacePath('orders','/dashboards/v43/clients/index.html')).toBe(false);
  expect(workspacePath('relay','/dashboards/v43/relay/index.html')).toBe(false);
  expect(workspacePath('hub','/dashboards/v43/hub/index.html')).toBe(false);
  expect(workspacePath('shipping','/dashboards/v43/shipping/index.html')).toBe(false);
});
test('component rules are both mobile and opt-in scoped', () => {
  expect(componentCss).toContain('@media (max-width:767px)');
  expect(componentCss).toContain('html.km-mobile-components');
  expect(componentCss).toContain('overflow-x:auto');
  expect(componentCss).not.toContain('display:none');
});

test('scanner shortcut mirrors eligible terminal actor roles without granting credentials', () => {
  expect(scannerAllowed('agent_hub',['hub'])).toBe(true);
  expect(scannerAllowed('agent_relais',['relay'])).toBe(true);
  expect(scannerAllowed('agent_transitaire',['shipping'])).toBe(true);
  expect(scannerAllowed('admin',['hub','relay','shipping'])).toBe(true);
  expect(scannerAllowed('admin',['docs'])).toBe(false);
  expect(scannerAllowed('market_operator',['hub','relay','shipping'])).toBe(false);
  expect(scannerAllowed('agent_hub',['docs'])).toBe(false);
});
test('physical srcdoc projection requires active page and authorized actor', () => {
  expect(physicalFrameAllowed('hub','hub','agent_hub',['hub'])).toBe(true);
  expect(physicalFrameAllowed('relay','relay','agent_relais',['relay'])).toBe(true);
  expect(physicalFrameAllowed('hub','relay','agent_hub',['hub','relay'])).toBe(false);
  expect(physicalFrameAllowed('hub','hub','agent_relais',['hub'])).toBe(false);
  expect(physicalFrameAllowed('hub','hub','admin',[])).toBe(false);
});
