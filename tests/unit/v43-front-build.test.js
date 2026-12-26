/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V43 R1 (back-office = maquette) : référence HTML gelée (empreinte), build déterministe, fichiers commités à jour, ordre de cascade
 * des 7 feuilles, shell unique (6 domaines, 20 destinations), garde anti-résidus de prototype, adaptateur de session sans autorité front.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const crypto = require('crypto');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const REF = path.join(ROOT, 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const V43 = path.join(ROOT, 'public', 'dashboards', 'v43');
// B5 : artefacts inclus dans les deux builds.
const B5_GENERATED = ['b5-adapter.js','b5-boot.js','b5-legacy-frame.js', ...['docs','settings','providers','users','markets','communications'].flatMap(id=>['index.html','b5-reference.js','provenance.json'].map(f=>id+'/'+f))];
const GENERATED = ['kpi-money.js', ...B5_GENERATED, ...['index.html','tools.html','sourcing-tools.js','sourcing-reference.js','sourcing-read.js','sourcing-legacy-panel.js','sourcing-legacy-panel.css','provenance.json'].map(f=>'sourcing/'+f), 'purchase/index.html', 'purchase/purchase-boot.js', 'v43-compact.js', 'v43-compact.css', 'action/action-reference.js', 'action/provenance.json', 'action/index.html', 'action/action-adapter.js', 'action/action-reader.js', 'action/action-views.js', 'action/action-boot.js', 'pilot/pilot-reference.js', 'pilot/provenance.json', 'pilot/index.html', 'pilot/pilot-adapter.js', 'pilot/pilot-reader.js', 'pilot/pilot-views.js', 'pilot/pilot-boot.js', 'commerce/commerce-reference.js', 'commerce/provenance.json', 'commerce/index.html', 'commerce/commerce-adapter.js', 'commerce/commerce-reader.js', 'commerce/commerce-views.js', 'commerce/commerce-boot.js', 'shipping/shipping-reference.js', 'shipping/provenance.json', 'shipping/index.html', 'shipping/shipping-adapter.js', 'shipping/shipping-reader.js', 'shipping/shipping-views.js', 'shipping/shipping-boot.js', 'ops/ops-reference.js', 'ops/provenance.json', 'ops/index.html', 'ops/ops-adapter.js', 'ops/ops-reader.js', 'ops/ops-views.js', 'ops/ops-boot.js', 'eco/eco-reference.js', 'eco/provenance.json', 'relay/provenance.json', 'finance/finance-reference.js', 'finance/provenance.json', 'v43-tokens.css', 'v43.css', 'v43-render.js', 'v43-components.js', 'index.html', 'hub/index.html', 'hub/hub.css', 'hub/hub-render.js', 'hub/v42-adapter.js', 'hub/hub-adapter.js', 'hub/hub-boot.js', 'relay/index.html', 'relay/relay-adapter.js', 'relay/relay-views.js', 'relay/relay-boot.js', 'finance/index.html', 'finance/finance-adapter.js', 'finance/finance-views.js', 'finance/finance-boot.js'];
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
function build() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'v43-'));
  cp.execFileSync('node', [path.join(ROOT, 'scripts', 'v43-front-build.js')], { env: { ...process.env, V43_OUT: out }, stdio: 'pipe' });
  return out;
}
// Motifs interdits dans le front généré : seed et données de démonstration, acteur fictif, reset, stockage métier local, succès simulé.
const RESIDUALS_DEMO = /d[ée]mo/i; // « démo », « démonstration », « demo », « (démo) », identifiants et classes compris
const RESIDUALS = /localStorage|sessionStorage|indexedDB|resetPanel|id="role"|id="actor"|#actor|roleContext|seed\(|\bseed\b|Seed\(|simAction|aucune mutation|Profil simulé|MAQUETTE|launchDemoRole|données fictives|démonstration|sample\(|PROTOTYPE|komerce-hub-[a-z0-9-]*-local|\sonclick=/;

describe('référence V43 R1 gelée', () => {
  test('empreinte SHA-256 inchangée', () => {
    expect(crypto.createHash('sha256').update(fs.readFileSync(REF)).digest('hex')).toBe('0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98');
  });
  test('structure : 1 script principal et 7 blocs style dont komerce-design-tokens', () => {
    const html = read(REF), head = html.slice(0, html.indexOf('</style><script>') + 8);
    const styles = [...head.matchAll(/<style([^>]*)>/g)];
    expect(styles).toHaveLength(7); expect(styles[0][1]).toContain('komerce-design-tokens');
  });
});

describe('build V43 déterministe', () => {
  let a, b;
  beforeAll(() => { a = build(); b = build(); });
  test('deux exécutions : sorties identiques octet pour octet', () => {
    for (const f of GENERATED) expect(fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f)))).toBe(true);
  });
  test('les fichiers commités sont exactement la sortie du builder', () => {
    const divergent = GENERATED.filter(f => !fs.readFileSync(path.join(V43, f)).equals(fs.readFileSync(path.join(a, f))));
    expect(divergent).toEqual([]); // liste exacte pour régénération, jamais de tolérance d'écart
  });
  test('Sourcing : pages natives identiques, panneau fermé, aucun asset historique statique', () => {
    const {assertNoCanonicalAssets}=require('../../scripts/lib/v43-sourcing-legacy-layout');
    for (const root of [a,V43]) {
      const page=read(root,'sourcing/index.html');
      const alias=read(root,'sourcing/tools.html');
      expect(alias).toBe(page);
      expect(page).not.toMatch(/sourcing-legacy-panel|tools-legacy\.html/);
      expect(page).not.toContain('<iframe');
      expect(page).toContain('sourcing-reference.js');
      for(const html of [page,alias,read(root,'finance/index.html')]) expect(()=>assertNoCanonicalAssets('test',html)).not.toThrow();
    }
    expect(()=>assertNoCanonicalAssets('test','<script src="/dashboards/canonical/js/a.js"></script>')).toThrow();
  });
  test('le repli des partenaires a une ponctuation unique dans les postes Hub et Relais', () => {
    for (const root of [a, V43]) {
      for (const page of ['hub/index.html', 'relay/index.html']) {
        const html = read(root, page);
        expect(html).toContain('Partenaires de transport : Non disponible.');
        expect(html).not.toContain('Non disponible..');
      }
    }
  });
  test('composants Finance générés : onglets de référence, flux exact et garde des raccourcis', () => {
    const c = require('../../public/dashboards/v43/v43-components');
    expect(c.FINANCE_TABS).toEqual(['Synthèse','À valider','Garde cash','PSP','Rapprochements','Factures internes Hub','Clôtures & exports']);
    expect(c.tabs(c.FINANCE_TABS, 'PSP')).toContain('class="on" data-tab="PSP"');
    expect(c.tabs(c.FINANCE_TABS, 'Journal & pièces')).not.toContain('class="on"');
    expect(c.financeFlux(true)).toContain('data-tab="PSP"');
    expect(c.financeFlux(false)).not.toContain('data-tab="PSP"');
    expect(c.financeFlux(false)).not.toContain('data-tab="Factures internes Hub"');
    expect(c.financeFlux(true)).not.toMatch(/\sonclick=/);
  });
  test('registre de migration : toutes les destinations serveur sont suivies, aucun hybride déclaré extrait', () => {
    const coverage = require('../../scripts/v43-front/reference-coverage.json');
    const { DESTINATION_ORDER } = require('../../services/session-capabilities-service');
    expect(Object.keys(coverage).sort()).toEqual([...DESTINATION_ORDER].sort());
    expect(coverage.hub.render).toBe('extracted');
    expect(coverage.relay.render).toBe('extracted'); // sur preuve générée : tests/unit/v43-provenance.test.js
    expect(coverage.eco.render).toBe('extracted'); // sur preuve générée : tests/unit/v43-provenance.test.js
    expect(coverage.shipping.render).toBe('extracted'); expect(coverage.ops.render).toBe('extracted'); expect(coverage.action.render).toBe('extracted'); // sur preuve générée : tests/unit/v43-provenance.test.js
    expect(coverage.pilot.render).toBe('extracted'); expect(coverage.commerce.render).toBe('extracted');
    expect(coverage.cash.render).toBe('extracted'); // sur preuve générée : tests/unit/v43-provenance.test.js
    // B5 : le nombre de travaux parallèles restants évolue ; la couverture reste exhaustive.
    expect(Object.values(coverage).filter(x=>['B3','B4','B5'].includes(x.lot))).toHaveLength(16);
    for(const [id,row] of Object.entries(coverage)) if(row.render==='extracted'&&id!=='hub') expect(row.provenance).toBe(id==='cash'?'finance/provenance.json':id+'/provenance.json');
    for (const id of ['docs','settings','providers','users','communications']) expect(coverage[id]).toMatchObject({render:'extracted',provenance:id+'/provenance.json'});
    expect(Object.values(coverage).filter(row=>row.render==='pending')).toHaveLength(0);
  });
  test('le shell et les 20 destinations chargent le même standard compact une seule fois', () => {
    const coverage = require('../../scripts/v43-front/reference-coverage.json');
    const pages = ['index.html', ...Object.keys(coverage).map(id => (id === 'cash' ? 'finance' : id) + '/index.html')];
    for (const file of pages) {
      const first = read(a, file);
      expect(read(b, file)).toBe(first);
      expect(read(V43, file)).toBe(first);
      expect(first.match(/v43-compact\.css/g)).toHaveLength(1);
      expect(first.match(/v43-compact\.js/g)).toHaveLength(1);
      expect(first.match(/v43-tokens\.css/g)).toHaveLength(1);
    }
  });
  test('cascade : tokens séparés puis les 6 autres feuilles dans l\'ordre d\'origine', () => {
    const html = read(REF), head = html.slice(0, html.indexOf('</style><script>') + 8);
    const blocks = [...head.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]);
    expect(read(V43, 'v43-tokens.css')).toBe(blocks[0] + read(ROOT, 'scripts', 'v43-front', 'compact-tokens.css'));
    expect(read(V43, 'v43.css')).toBe(blocks.slice(1).join('\n').replaceAll('var(--km-shell-height,134px)', 'var(--km-shell-stack-height,92px)'));
  });
  test('Hub : feuille et rendu issus du module embarqué de la référence ; adaptateur V42 repris à l\'identique', () => {
    const mod = Buffer.from(/const integratedHubHtml="([^"]+)"/.exec(read(REF))[1], 'base64').toString('utf8');
    expect(read(V43, 'hub', 'hub.css')).toBe([...mod.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]).join('\n').split('v6-demo').join('v6-note').split('.demo{').join('.sim-off{'));
    expect(fs.readFileSync(path.join(V43, 'hub', 'v42-adapter.js')).equals(fs.readFileSync(path.join(ROOT, 'public', 'dashboards', 'v42', 'v42-adapter.js')))).toBe(true);
    expect(read(V43, 'hub', 'hub-render.js')).toContain('window.V43HubRender=function(INIT)');
  });
});

describe('garde anti-résidus de prototype', () => {
  test.each(['v43-render.js', 'index.html', 'v43-data.js', 'v43-boot.js'])('%s : aucun résidu', f => {
    expect(read(V43, f)).not.toMatch(RESIDUALS);
  });
  test.each(GENERATED.filter(f => f !== 'hub/v42-adapter.js'))('%s : aucun libellé « démo / démonstration »', f => {
    expect(read(V43, f)).not.toMatch(RESIDUALS_DEMO);
  });
  test('le garde « démo » détecte bien ses variantes', () => {
    for (const bad of ['démo', 'Démonstration', 'demo', 'FIN-DEMO-1', 'hubTeamDemo', '(démo)', 'pickup-demo']) expect(bad).toMatch(RESIDUALS_DEMO);
  });
  test('le garde détecte bien chaque motif (preuve que le test peut échouer)', () => {
    for (const bad of ['localStorage.getItem(1)', 'sessionStorage', 'function seed(){}', '<select id="role">', '#actor', 'resetPanel', 'simAction("x")', 'simulation, aucune mutation', 'Profil simulé', '<b onclick="x()">']) expect(bad).toMatch(RESIDUALS);
  });
  test('le shell ne contient aucun sélecteur d\'acteur ; les pages sans lecture affichent « Non disponible »', () => {
    expect(read(V43, 'index.html')).toContain('id="session-label"');
    expect(read(V43, 'v43-render.js')).toContain('Non disponible');
  });
});

describe('shell unique : 6 domaines, 20 destinations', () => {
  const js = read(V43, 'v43-render.js');
  const domains = (() => { const m = /const kmDomains=(\[\[[\s\S]*?\]\]);\n[\s\S]*?(kmDomains\.find\(d=>d\[0\]==='records'\)\[2\]\.push\('communications'\);)/.exec(js); return vm.runInNewContext('(function(){const kmDomains=' + m[1] + ';' + m[2] + 'return kmDomains})()'); })();
  const { DESTINATION_ORDER } = require('../../services/session-capabilities-service');
  test('6 domaines et 20 destinations, sans doublon ni navigation redondante', () => {
    expect(domains).toHaveLength(6);
    const all = domains.flatMap(d => d[2]);
    expect(all).toHaveLength(20); expect(new Set(all).size).toBe(20);
    expect([...all].sort()).toEqual([...DESTINATION_ORDER].sort());
  });
  test('une seule barre de navigation horizontale, aucun menu latéral', () => {
    const html = read(V43, 'index.html');
    expect((html.match(/id="nav"/g) || []).length).toBe(1);
    expect(js).toContain('km-domains'); expect(js).toContain('km-destinations');
  });
  test('aucun gestionnaire inline (CSP script-src-attr none) : relais par data-km-click', () => {
    expect(js).toContain('data-km-click'); expect(read(V43, 'index.html')).not.toMatch(/\sonclick=/);
  });
});

describe('adaptateur de session (window.KomerceV43Data)', () => {
  const data = require('../../public/dashboards/v43/v43-data.js');
  const caps = (role, destinations, markets = [{ market_code: 'CM', capabilities: [] }, { market_code: 'KM', capabilities: [] }], relay = null) =>
    ({ role, central: role === 'admin', relay, markets, destinations });
  test('rôle non habilité ou sans destination : refusé, sans état', () => {
    expect(data.build({ me: null, caps: caps('client', []) })).toEqual({ denied: true, role: 'client' });
    expect(data.build({ me: null, caps: null })).toEqual({ denied: true, role: null });
    expect(data.build({ me: null, caps: caps('agent_hub', []) }).denied).toBe(true);
  });
  test('les destinations affichées sont exactement celles du serveur (aucune table de droits côté front)', () => {
    const s = data.build({ me: { full_name: 'T' }, caps: caps('agent_hub', ['hub']) });
    expect(s.destinations).toEqual(['hub']); expect(s.rights).toEqual({ agent: ['hub'] }); expect(s.page).toBe('hub');
    expect(data.build({ me: null, caps: caps('admin', ['pilot', 'hub']) }).destinations).toEqual(['pilot', 'hub']);
  });
  test('marchés, capacités et affectation relais viennent de la projection', () => {
    const s = data.build({ me: null, caps: caps('agent_relais', ['relay', 'cash'], [{ market_code: 'CM', capabilities: ['operations.read'] }], { relais_id: 'r1', name: 'A' }) });
    expect(s.marketCodes).toEqual(['CM']); expect(s.market).toBe('CM'); expect(s.capabilities).toEqual({ CM: ['operations.read'] });
    expect(s.relay).toEqual({ relais_id: 'r1', name: 'A' });
  });
  test('load : 401/403 = refus ; autre erreur remontée ; /api/auth/me en échec n\'empêche pas la session', async () => {
    const e403 = Object.assign(new Error('x'), { status: 403 });
    expect(await data.load(async () => { throw e403; })).toEqual({ denied: true, role: null });
    await expect(data.load(async () => { throw Object.assign(new Error('y'), { status: 503 }); })).rejects.toThrow('y');
    const calls = [];
    const s = await data.load(async u => { calls.push(u); if (u.includes('auth/me')) throw new Error('503'); return caps('admin', ['pilot']); });
    expect(calls).toEqual(['/api/market-delegation/session/capabilities', '/api/auth/me']); expect(s.role).toBe('admin');
  });
  test('champs lus : présents dans la route et le service serveur', () => {
    expect(read(ROOT, 'routes', 'auth.js')).toMatch(/router\.get\('\/me'[\s\S]*?u\.id, u\.full_name[\s\S]*?u\.role/);
    const svc = read(ROOT, 'services', 'session-capabilities-service.js');
    expect(read(ROOT, 'routes', 'market-delegation-session.js')).toMatch(/router\.get\('\/session\/capabilities'/);
    for (const k of ['role', 'central', 'relay', 'markets', 'destinations', 'market_code', 'capabilities', 'relais_id', 'name']) expect(svc).toContain(k);
  });
});

test('les Achats administratifs se montent dans leur cadre V43, en dehors du menu', () => {
  const html=read(V43,'purchase','index.html');
  expect(html).not.toContain('b5-legacy-frame.js');
  for (const id of ['markets','users','providers','purchase','docs']) {
    expect(read(V43,id,'index.html')).not.toMatch(/<(?:script|link)[^>]+\/dashboards\/canonical\//);
  }
  const render=read(V43,'v43-render.js');
  expect(render).toContain("MODULES.purchase=['Achats administratifs','/dashboards/v43/purchase/index.html']");
  expect(render.split('\n').find(line=>line.startsWith('const kmDomains='))).not.toContain("'purchase'");
  expect(render).toContain("function kmNavAllowed(k){if(!rights[role].includes(k))return false;");
});
