/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Pilote « maquette = front » : le front publié est exactement la sortie du script de découpage (aucune édition manuelle),
 * sans prototype résiduel ; le démarrage lit la session via l'adaptateur et refuse les rôles non autorisés.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const V42 = path.join(ROOT, 'public', 'dashboards', 'v42');

describe('front V42 généré depuis la maquette', () => {
  test('les fichiers publiés sont identiques à la sortie de scripts/v42-front-build.js', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'v42-'));
    cp.execFileSync('node', [path.join(ROOT, 'scripts', 'v42-front-build.js')], { env: { ...process.env, V42_OUT: out } });
    for (const f of ['v42.css', 'v42-render.js', 'index.html']) expect(fs.readFileSync(path.join(V42, f), 'utf8')).toBe(fs.readFileSync(path.join(out, f), 'utf8'));
  });
  test('aucun prototype résiduel : bandeau, acteur, réinitialisation, sauvegarde locale, seed', () => {
    const js = fs.readFileSync(path.join(V42, 'v42-render.js'), 'utf8'), html = fs.readFileSync(path.join(V42, 'index.html'), 'utf8');
    expect(js).not.toMatch(/localStorage|#actor|resetPanel|roleContext|seed\(\)|PROTOTYPE/);
    expect(html).not.toMatch(/<header|id="actor"|resetPanel|PROTOTYPE/);
  });
  test('garde « jamais simulé » : geste hors navigation = « Bientôt disponible »', () => {
    const js = fs.readFileSync(path.join(V42, 'v42-render.js'), 'utf8');
    expect(js).toContain('Bientôt disponible');
    expect(js).toContain('processPhoneScan=function(){tell(');
  });
});

describe('démarrage du front V42 (v42-boot.js)', () => {
  const BOOT = path.join(V42, 'v42-boot.js');
  async function boot({ state, fail }) {
    const app = { innerHTML: '' };
    const render = jest.fn();
    global.document = { getElementById: () => app };
    global.window = { V42Adapter: { load: jest.fn(async fetchJson => { await fetchJson('/x'); if (fail) throw new Error('boom'); return state; }) }, V42Render: render };
    global.fetch = jest.fn(async () => ({ ok: !fail, status: fail ? 500 : 200, json: async () => ({}) }));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.isolateModules(() => require(BOOT));
    await new Promise(r => setImmediate(r));
    return { app, render };
  }
  afterEach(() => { delete global.document; delete global.window; delete global.fetch; jest.restoreAllMocks(); });
  test('état construit : lance le rendu avec cet état', async () => {
    const state = { actor: 'direction' };
    const { render } = await boot({ state });
    expect(render).toHaveBeenCalledWith(state);
    expect(global.fetch).toHaveBeenCalledWith('/x', expect.objectContaining({ credentials: 'same-origin' }));
  });
  test('rôle refusé : message, pas de rendu', async () => {
    const { app, render } = await boot({ state: { denied: true } });
    expect(render).not.toHaveBeenCalled(); expect(app.innerHTML).toContain('Poste non disponible');
  });
  test('lecture en échec : message neutre, pas de rendu', async () => {
    const { app, render } = await boot({ fail: true });
    expect(render).not.toHaveBeenCalled(); expect(app.innerHTML).toContain('Lecture impossible');
  });
});
