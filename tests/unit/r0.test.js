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
      expect(['render', 'kmOpenDomain']).not.toContain(path.node.left.name);
    },
  });
  expect(renders).toEqual([undefined]);
  expect(bridge).toContain('const nativeChangePage = changePage;');
  expect(bridge).toContain('if (!canNavigate(key) || !relayNavigationAllowed(key)) return;');
  expect(bridge).toContain('nativeChangePage(key);');
  expect(bridge).toContain('const nativeNavRender = kmNavRender;');
  expect(bridge).toContain('else nativeNavRender();');
  expect(bridge).toContain('if (destinations.includes(key)) { changePage(key); if(page===key)independentPage(); }');
  expect(bridge).not.toMatch(/km-domains|km-destinations|kmOpenDomain/);
  const buttonSites = bridge.split('\n').filter(line => line.includes("createElement('button')"));
  expect(buttonSites).toHaveLength(5);
  expect(bridge.split(buttonSites[0])[0].trimEnd()).toMatch(/\[data-v44-logout\]'\)\) return;$/);
  expect(buttonSites[1]).toContain("recheck=document.createElement('button'),host=");
  expect(buttonSites[2]).toContain('recheck=');
  // Le cinquième propose un marché dans Expéditions : un choix de périmètre, pas une navigation.
  expect(buttonSites[4]).toContain('const choice');
  // Onglets « Stock local » / « Fournisseurs locaux » : rubriques d'un même écran, pas une navigation du shell.
  expect(bridge.split('button.dataset.geste = geste;')).toHaveLength(2);
  expect(bridge).toContain("caps.sourcingWrite===true && destinations.includes('sourcing')");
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
  expect(bridge).toContain('renderEmbedded: customs ? window.KomerceV44Customs : (state,presentation) => window.KomerceV44Transport(state, reference,presentation,{localInCustoms:caps.role===\'admin\'&&!reference})');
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

test('page Utilisateurs : l’action « Accès global » n’est montée que pour un admin, après le workspace', () => {
 const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
 const replace = src.indexOf('main.replaceChildren(...(heading ? [heading] : []), host);');
 const mount = src.indexOf("page === 'users' && caps.role === 'admin'");
 expect(replace).toBeGreaterThan(-1);
 expect(mount).toBeGreaterThan(replace);
 expect(src).toContain('V44GlobalAccessAdmin.mount(accessHost)');
});

test('espace Fournisseurs : registre unique, confirmation contextuelle, surveillance ensuite ; aucun formulaire permanent', () => {
  const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  const cockpit = src.indexOf('V44SuppliersCockpit.mount(host,{request,actor:user?.actor');
  expect(cockpit).toBeGreaterThan(-1);
  expect(src.indexOf('V44QualifiedOfferContinuity.mount(watch)')).toBeGreaterThan(cockpit);
  expect(src).not.toContain('V44HumanSupplierQualification.mount');
  expect(src).not.toContain('mountSuppliers');
});


test('R-A : achat contextuel admin uniquement, hors des destinations principales', () => {
  const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  expect(src).toContain("caps.role === 'admin' && caps.contextual?.includes('purchase')");
  expect(src).toContain('rights[profile] = [...destinations, ...contextual]');
  expect(src).toContain('kmNavAllowed = key => destinations.includes(key)');
  expect(src).toContain("message.type === 'km-v43-navigate' && canNavigate(message.page)");
  expect(src).toContain('event.source !== workspaceFrame()?.contentWindow');
  expect(src).toContain('!record && canNavigate(page) && Object.hasOwn(workspaces, page)');
});
test('R-A : Hub consultation réutilise le lecteur V43 sans modifier les postes physiques', () => {
  const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  expect(src).toContain("hub: { directory: 'hub', localScope: true, available: () =>");
  expect(src).toContain("['agent_relais','finance','sourcing','support'].includes(caps.role)");
  expect(src).toContain("['admin', 'agent_hub', 'market_operator'].includes(caps.role) ? 'hub' : null");
});
test('R-A : supervision douane limitée aux marchés délégués, jamais au transport', () => {
  const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  expect(src).toContain("['hub.supervise','customs.clear'].some(key => entry.capabilities?.includes(key))");
  expect(src).toContain('customsPost:customs&&clearsCustoms(code)');
  expect(src).toContain("if (delegatedCustoms || caps.role==='admin'&&shippingStation===\'customs\'&&!hubHandover) tab = 'En douane'");
  expect(src).toContain("delegatedCustoms && tab === 'En douane' && customsMarkets.includes(market)");
  expect(src).toContain('(delegatedCustoms && !customsSupervisor)');
  expect(src).toContain("if (control.textContent.trim() !== 'En douane') control.remove()");
});


describe('R-B1 : une seule autorité visible pour le contexte du lecteur', () => {
  const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  let project;
  traverse(parse(src), {
    FunctionDeclaration(path) {
      if (path.node.id.name === 'projectWorkspaceControls') {
        project = require('node:vm').runInNewContext('(' + src.slice(path.node.start, path.node.end) + ')');
      }
    }
  });
  const control = n => ({ hidden: false, options: Array(n).fill({}) });
  const pill = (textContent, interactive = false) => ({
    textContent, querySelector: () => interactive ? {} : null, remove: jest.fn()
  });
  const make = n => ({
    market: control(n), marketLabel: control(0), period: control(0)
  });
  test('local : supprime le contexte figé, préserve les actions et les labels métier', () => {
    const controls = make(3);
    const market = pill('Comores · KMF'), period = pill('Maintenant'),
      other = pill('Dossier ouvert'), action = pill('Comores · KMF', true);
    project({ querySelectorAll: selector => {
      expect(selector).toBe(':scope > span.pill');
      return [market, period, other, action];
    } }, {localScope: true}, controls, 'Comores · KMF', '30 jours');
    expect(controls.market.hidden).toBe(true);
    expect(controls.marketLabel.hidden).toBe(true);
    expect(controls.period.hidden).toBe(true);
    expect(market.remove).toHaveBeenCalledTimes(1);
    expect(period.remove).toHaveBeenCalledTimes(1);
    expect(other.remove).not.toHaveBeenCalled();
    expect(action.remove).not.toHaveBeenCalled();
  });
  test.each([1, 3])('retour au contexte shell : %i marchés, rétablit le contrôle correct', n => {
    const controls = make(n);
    project(null, {localScope: true}, controls, 'Comores · KMF', '30 jours');
    project(null, {context: 'compact', period: true}, controls, 'Comores · KMF', '30 jours');
    expect(controls.market.hidden).toBe(n === 1);
    expect(controls.marketLabel.hidden).toBe(n !== 1);
    expect(controls.period.hidden).toBe(false);
  });
  test('le pont appelle le helper partagé pour tous les lecteurs autorisés', () => {
    expect(src).toContain('projectWorkspaceControls(heading, config, {');
    expect(src).toContain("marketLabel: document.getElementById('market-label')");
    expect(src).toContain("market: module.localScope ? null : selectOptions('market')");
  });
});

describe('arrivée de l’agent Hub', () => {
  const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  const start = src.indexOf("const hubFiles = window.location.hash"); const landing = src.slice(start, src.indexOf('const profile = profiles[caps.role]', start));
  const run = async (role, posts, hash = '') => {
    const window = { location: { hash, replace: jest.fn() } }; const fetch = jest.fn(async () => { if (posts instanceof Error) throw posts; return { ok: Boolean(posts), json: async () => posts }; });
    await new (Object.getPrototypeOf(async () => {}).constructor)('window', 'fetch', 'caps', landing)(window, fetch, { role }); return window.location.replace.mock.calls.map(([url]) => url);
  };
  const stations = [{ code: 'POSTE 01' }];
  test('un agent va à son poste ; le responsable, la Direction et le lien « dossiers » gardent le bureau', async () => {
    expect(await run('agent_hub', { stations, responsible: false })).toEqual(['/admin/hub-poste']);
    expect(await run('agent_hub', { stations, responsible: true })).toEqual([]);
    expect(await run('admin', { stations, responsible: false })).toEqual([]);
    expect(await run('agent_hub', { stations, responsible: false }, '#dossiers-hub')).toEqual([]);
  });
  test('aucun poste ouvert ou service indisponible : l’agent n’est jamais enfermé', async () => {
    expect(await run('agent_hub', { stations: [], responsible: false })).toEqual([]);
    expect(await run('agent_hub', null)).toEqual([]); expect(await run('agent_hub', new Error('réseau'))).toEqual([]);
  });
});

test('Sources : les gestes passent par le transport vérifié, jamais en écriture sans autorité', () => {
  const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  const block = src.slice(src.indexOf('async function sourcingTransport'), src.indexOf('const workspacesByPage'));
  expect(block).toContain("caps.sourcingWrite===true && destinations.includes('sourcing')");
  expect(block).toContain('tools.scopedFetch(');
  expect(src).toContain('canWrite:Boolean(user)');
  expect(src).not.toContain('sourcingReference');
});
test('Atelier économique : aucun profil hors Direction et responsable n’ouvre l’ancien écran', () => {
  const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  expect(src).toContain("const atelierOnly = key => key !== 'eco' || ['admin', 'market_operator'].includes(caps.role);");
  expect(src).toMatch(/\.filter\(atelierOnly\);/);
  expect(src).toContain("eco: { directory: 'eco', localScope: true, pricingAtelier: ['market_operator','admin'].includes(caps.role) }");
});
test('Hub : le script figé, signé par la politique de sécurité, n’est jamais réécrit', () => {
  const src = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  const targets = [...src.matchAll(/decodeModule\(source\)\s*\.replace\('([^']*)'/g)].map(match => match[1]);
  expect(targets).toEqual(['</head>', '</head>']);
});

test('Signalements : un seul panneau au Relais, au Hub et chez les Clients, retiré ailleurs', () => {
  const bridge = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');
  expect(bridge).toContain("['relay','hub','clients'].includes(page) && !record");
  expect(bridge).toContain("loadScript('/dashboards/v44/bridge/order-reports.js')");
  expect(bridge).toContain('reportsHost?.remove()');
  expect(bridge.match(/syncOrderReports\(\);/g)).toHaveLength(1);
});
