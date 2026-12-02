/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Démarrage du Hub V43 (hub-boot.js) : refus et échec de lecture = message neutre, rien de simulé.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const HUB = path.join(ROOT, 'public', 'dashboards', 'v43', 'hub');
describe('démarrage du Hub V43', () => {
  afterEach(() => { delete global.window; delete global.document; delete global.fetch; delete global.location; jest.restoreAllMocks(); });
  async function boot(load) {
    const app = { innerHTML: '' };
    global.document = { getElementById: () => app };
    global.location = { origin: 'http://x' };
    const render = jest.fn();
    global.window = { V43HubAdapter: { load }, V43HubRender: render, addEventListener: jest.fn(), parent: { postMessage: jest.fn() } };
    global.fetch = jest.fn();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    new Function('window', 'document', 'fetch', 'location', 'console', fs.readFileSync(path.join(HUB, 'hub-boot.js'), 'utf8'))(global.window, global.document, global.fetch, global.location, console);
    await new Promise(r => setImmediate(r));
    return { app, render };
  }
  test('refus : message neutre, aucun rendu', async () => {
    const { app, render } = await boot(async () => ({ denied: true }));
    expect(app.innerHTML).toContain('Poste non disponible'); expect(render).not.toHaveBeenCalled();
  });
  test('lecture en échec : message neutre, rien de simulé', async () => {
    const { app, render } = await boot(async () => { throw new Error('boom'); });
    expect(app.innerHTML).toContain('Lecture impossible'); expect(render).not.toHaveBeenCalled();
  });
  test('403 serveur : refus', async () => {
    const { app } = await boot(async () => { throw Object.assign(new Error('x'), { status: 403 }); });
    expect(app.innerHTML).toContain('Poste non disponible');
  });
});
