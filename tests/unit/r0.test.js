/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief The V44 bridge delegates navigation to the frozen engine.
 */
'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;

test('calls the frozen render and does not define or rewrite navigation', () => {
  const bridge = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  const renders = [];
  traverse(parse(bridge), {
    CallExpression(path) {
      if (path.node.callee.name === 'render') renders.push(path.scope.getBinding('render'));
    },
    AssignmentExpression(path) {
      expect(['render', 'kmNavRender', 'kmOpenDomain', 'changePage']).not.toContain(path.node.left.name);
    },
  });
  expect(renders).toEqual([undefined]);
  expect(bridge).not.toMatch(/km-domains|km-destinations|kmNavRender|kmOpenDomain|createElement\('button'\)/);
  expect(bridge).toContain('/api/market-delegation/session/capabilities');
});

test('loads the existing contract views in the live Hub iframe', () => {
  const bridge = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  expect(bridge).toContain("'v42-adapter', 'hub-adapter', 'hub-writer', 'hub-gestures', 'hub-views'");
  expect(bridge).toContain("source === integratedHubHtml && hubMode");
});

test('loads the shipping workstation into the native V44 panel', () => {
  const bridge = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  expect(bridge).toContain("main.querySelector('.tabs + .panel')");
  expect(bridge).toMatch(/V43ShippingBoot\.mount\(\{\s*main: root, market: code, embedded: true, reference,/);
  expect(bridge).toContain('renderEmbedded: customs ? window.KomerceV44Customs : state => window.KomerceV44Transport(state, reference)');
  expect(bridge).not.toContain('shipping-views.js');
});

test('the existing V44 relay frame loads the scoped V35 workstation', () => {
  const bridge = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  expect(bridge).toContain("hubMode === 'relay'");
  expect(bridge).toContain('relay-boot.js" data-v44-embedded="true"');
  expect(bridge).toContain('data-live-relay="true"');
  expect(bridge).toContain('/dashboards/v44/bridge/relay.js');
  expect(bridge).not.toContain('hub-render.js');
  expect(bridge).not.toContain('relay-reference');
});

test('mounts the existing custody controller with its persistent recovery contract', () => {
  const bridge = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  expect(bridge).toContain('KomerceCanonicalFinanceAccountingWorkspace.mountCustodyActions');
  expect(bridge).toContain('recoveryOptions: { storage: window.localStorage, locks: navigator.locks');
});

test('le pont charge les composants canoniques avant leur montage, sans nouvelle navigation',()=>{
 const bridge=readFileSync(join(__dirname,'../../public/dashboards/v44/bridge/r0.js'),'utf8');
 const relay=bridge.slice(bridge.indexOf("source === integratedHubHtml && hubMode === 'relay'"),bridge.indexOf("const live = source === integratedHubHtml"));
 expect(relay.indexOf('/dashboards/canonical/js/primitives.js')).toBeGreaterThan(-1);
 expect(relay.indexOf('/dashboards/canonical/js/operations-workspace.js')).toBeGreaterThan(relay.indexOf('/dashboards/canonical/js/primitives.js'));
 expect(relay.indexOf('/dashboards/v44/bridge/relay.js')).toBeGreaterThan(relay.indexOf('/dashboards/canonical/js/operations-workspace.js'));
 expect(bridge.indexOf('/dashboards/canonical/js/purchasing-workspace.js')).toBeGreaterThan(-1);
 expect(bridge.indexOf('/dashboards/v44/bridge/hub.js')).toBeGreaterThan(bridge.indexOf('/dashboards/canonical/js/purchasing-workspace.js'));
});

test('page Utilisateurs : l’action « Accès Sourcing global » n’est montée que pour un admin, après le workspace', () => {
 const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
 const replace = src.indexOf('main.replaceChildren(...(heading ? [heading] : []), host);');
 const mount = src.indexOf("page === 'users' && caps.role === 'admin'");
 expect(replace).toBeGreaterThan(-1);
 expect(mount).toBeGreaterThan(replace);
 expect(src).toContain('V44SourcingAccessAdmin.mount(accessHost)');
});

test('onglet fournisseurs Sourcing : l’écran « Qualifier un fournisseur humain » est monté après la surveillance, sous autorité d’opération', () => {
 const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
 const continuity = src.indexOf('V44QualifiedOfferContinuity.mount(root)');
 const human = src.indexOf('/dashboards/v44/bridge/human-supplier-qualification.js');
 expect(continuity).toBeGreaterThan(-1);
 expect(human).toBeGreaterThan(continuity);
 expect(src).toContain('V44HumanSupplierQualification.mount(root, { actor: user && user.actor })');
 expect(src).toContain('V44QualifiedOfferApproval.authority');
});
