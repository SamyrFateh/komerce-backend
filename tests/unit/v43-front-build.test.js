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
const GENERATED = ['v43-tokens.css', 'v43.css', 'v43-render.js', 'v43-destinations.js', 'index.html', 'hub/index.html', 'hub/v42.css', 'hub/v42-render.js', 'hub/v42-adapter.js', 'hub/v42-boot.js'];
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
function build() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'v43-'));
  cp.execFileSync('node', [path.join(ROOT, 'scripts', 'v43-front-build.js')], { env: { ...process.env, V43_OUT: out }, stdio: 'pipe' });
  return out;
}
// Motifs interdits dans le front généré : seed et données de démonstration, acteur fictif, reset, stockage métier local, succès simulé.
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
    for (const f of GENERATED) expect(fs.readFileSync(path.join(V43, f)).equals(fs.readFileSync(path.join(a, f)))).toBe(true);
  });
  test('cascade : tokens séparés puis les 6 autres feuilles dans l\'ordre d\'origine', () => {
    const html = read(REF), head = html.slice(0, html.indexOf('</style><script>') + 8);
    const blocks = [...head.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1]);
    expect(read(V43, 'v43-tokens.css')).toBe(blocks[0]);
    expect(read(V43, 'v43.css')).toBe(blocks.slice(1).join('\n'));
  });
  test('le Hub est la copie octet pour octet du front V42 (aucune copie divergente)', () => {
    for (const f of ['v42.css', 'v42-render.js', 'v42-adapter.js', 'v42-boot.js']) expect(fs.readFileSync(path.join(V43, 'hub', f)).equals(fs.readFileSync(path.join(ROOT, 'public', 'dashboards', 'v42', f)))).toBe(true);
  });
});

describe('garde anti-résidus de prototype', () => {
  test.each(['v43-render.js', 'index.html', 'v43-destinations.js', 'v43-data.js', 'v43-boot.js'])('%s : aucun résidu', f => {
    expect(read(V43, f)).not.toMatch(RESIDUALS);
  });
  test('le garde détecte bien chaque motif (preuve que le test peut échouer)', () => {
    for (const bad of ['localStorage.getItem(1)', 'sessionStorage', 'function seed(){}', '<select id="role">', '#actor', 'resetPanel', 'simAction("x")', 'simulation, aucune mutation', 'Profil simulé', '<b onclick="x()">']) expect(bad).toMatch(RESIDUALS);
  });
  test('le shell ne contient aucun sélecteur d\'acteur ; les pages sans lecture affichent « Non projeté »', () => {
    expect(read(V43, 'index.html')).toContain('id="session-label"');
    expect(read(V43, 'v43-render.js')).toContain('Non projeté');
  });
});

describe('shell unique : 6 domaines, 20 destinations', () => {
  const js = read(V43, 'v43-render.js');
  const domains = (() => { const m = /const kmDomains=(\[\[[\s\S]*?\]\]);\n[\s\S]*?(kmDomains\.find\(d=>d\[0\]==='records'\)\[2\]\.push\('communications'\);)/.exec(js); return vm.runInNewContext('(function(){const kmDomains=' + m[1] + ';' + m[2] + 'return kmDomains})()'); })();
  const hint = vm.runInNewContext('(function(){var window={};' + read(V43, 'v43-destinations.js') + ';return window.KomerceV43Destinations})()');
  test('6 domaines et 20 destinations, sans doublon ni navigation redondante', () => {
    expect(domains).toHaveLength(6);
    const all = domains.flatMap(d => d[2]);
    expect(all).toHaveLength(20); expect(new Set(all).size).toBe(20);
    expect([...all].sort()).toEqual([...hint.destinations].sort());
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
  const hint = vm.runInNewContext('(function(){var window={};' + read(V43, 'v43-destinations.js') + ';return window.KomerceV43Destinations})()');
  const b = (role, authorized) => data.build({ me: { id: 'u', role, full_name: 'Test' }, authorized, hint });
  test('rôle non habilité : refusé, sans état', () => {
    expect(b('client')).toEqual({ denied: true, role: 'client' });
    expect(data.build({ me: null, hint })).toEqual({ denied: true, role: null });
  });
  test('admin : 20 destinations, marchés = affectations serveur', () => {
    const s = b('admin', { market_codes: ['CM', 'KM', 'CM'] });
    expect(s.denied).toBe(false); expect(s.destinations).toHaveLength(20); expect(s.marketCodes).toEqual(['CM', 'KM']); expect(s.market).toBe('ALL');
  });
  test('agent Hub : seulement ses destinations ; marchés indisponibles = périmètre non projeté, jamais inventé', () => {
    const s = b('agent_hub', null);
    expect(s.destinations).toEqual(['action', 'hub', 'docs']); expect(s.page).toBe('hub');
    expect(s.marketCodes).toEqual([]); expect(s.marketsAvailable).toBe(false);
  });
  test('load : session puis marchés ; marchés en échec n\'empêche pas la session', async () => {
    const calls = [];
    const fj = async u => { calls.push(u); if (u.includes('authorized-markets')) throw new Error('503'); return { role: 'agent_relais', full_name: 'A' }; };
    globalThis.KomerceV43Destinations = hint;
    const s = await data.load(fj);
    delete globalThis.KomerceV43Destinations;
    expect(calls).toEqual(['/api/auth/me', '/api/market-delegation/catalog/authorized-markets']);
    expect(s.role).toBe('relay'); expect(s.marketsAvailable).toBe(false);
  });
  test('champs lus : présents dans les routes serveur', () => {
    expect(read(ROOT, 'routes', 'auth.js')).toMatch(/router\.get\('\/me'[\s\S]*?u\.id, u\.full_name[\s\S]*?u\.role/);
    expect(read(ROOT, 'routes', 'market-delegation-catalog.js')).toMatch(/router\.get\('\/catalog\/authorized-markets'[\s\S]*?market_codes/);
  });
});

describe('démarrage (v43-boot.js)', () => {
  async function boot({ state, fail }) {
    const main = { innerHTML: '' };
    const render = jest.fn();
    global.document = { getElementById: () => main };
    global.window = { KomerceV43Data: { load: jest.fn(async fj => { await fj('/x'); if (fail) throw new Error('boom'); return state; }) }, V43Render: render };
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.isolateModules(() => require('../../public/dashboards/v43/v43-boot.js'));
    await new Promise(r => setImmediate(r));
    return { main, render };
  }
  afterEach(() => { delete global.document; delete global.window; delete global.fetch; jest.restoreAllMocks(); });
  test('état valide : rendu lancé avec cet état', async () => { const state = { denied: false }; const { render } = await boot({ state }); expect(render).toHaveBeenCalledWith(state); });
  test('rôle refusé : message, pas de rendu', async () => { const { main, render } = await boot({ state: { denied: true } }); expect(render).not.toHaveBeenCalled(); expect(main.innerHTML).toContain('Accès refusé'); });
  test('lecture en échec : message neutre, aucune donnée', async () => { const { main, render } = await boot({ fail: true }); expect(render).not.toHaveBeenCalled(); expect(main.innerHTML).toContain('Lecture impossible'); });
});
