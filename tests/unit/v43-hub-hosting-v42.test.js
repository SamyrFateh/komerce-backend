/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V43 R1 lot A : le Hub hébergé par V43 (/dashboards/v43/hub/) est le front V42 repris à l'identique, chemins réécrits ; l'adaptateur V42
 * y refuse un rôle non autorisé et le démarrage ne simule rien. Le module Hub propre à V43 reste à porter (lot B, voir HANDOFF).
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const HUB = path.join(__dirname, '..', '..', 'public', 'dashboards', 'v43', 'hub');

describe('Hub hébergé par V43', () => {
  test('page : chemins /dashboards/v43/hub/, aucune référence V42', () => {
    const html = fs.readFileSync(path.join(HUB, 'index.html'), 'utf8');
    expect(html).toContain('/dashboards/v43/hub/v42-adapter.js'); expect(html).not.toContain('/dashboards/v42/');
  });
  test('adaptateur V42 : rôle non autorisé refusé, session = autorité', () => {
    const adapter = require('../../public/dashboards/v43/hub/v42-adapter.js');
    expect(adapter.build({ session: { role: 'agent_relais' }, board: {}, dossiers: {} })).toEqual({ denied: true, role: 'agent_relais' });
  });
  test('rendu : V42Render exposé ; démarrage : lecture en échec = message neutre, rien de simulé', async () => {
    global.window = {};
    require('../../public/dashboards/v43/hub/v42-render.js');
    expect(typeof global.window.V42Render).toBe('function');
    const app = { innerHTML: '' };
    global.document = { getElementById: () => app };
    global.window = { V42Adapter: { load: async () => { throw new Error('boom'); } }, V42Render: jest.fn() };
    global.fetch = jest.fn();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    require('../../public/dashboards/v43/hub/v42-boot.js');
    await new Promise(r => setImmediate(r));
    expect(app.innerHTML).toContain('Lecture impossible'); expect(global.window.V42Render).not.toHaveBeenCalled();
    delete global.window; delete global.document; delete global.fetch; jest.restoreAllMocks();
  });
  test('la feuille du Hub est celle de V42 (octet pour octet) : v42.css', () => {
    expect(fs.readFileSync(path.join(HUB, 'v42.css')).equals(fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'dashboards', 'v42', 'v42.css')))).toBe(true);
  });
});
