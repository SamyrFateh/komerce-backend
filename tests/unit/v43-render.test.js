/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V43 R1 : le rendu extrait (v43-render.js) expose V43Render ; aucune table de droits n'est embarquée dans le front (le serveur est l'autorité).
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');

describe('v43-render.js', () => {
  beforeAll(() => { global.window = {}; require('../../public/dashboards/v43/v43-render.js'); });
  afterAll(() => { delete global.window; });
  test('V43Render est exposé (le rendu démarre depuis une session, jamais depuis des données embarquées)', () => {
    expect(typeof global.window.V43Render).toBe('function');
    expect(global.window.V43Render.length).toBe(1);
  });
  test('aucune table de droits de la maquette dans le front', () => {
    const dir = path.join(__dirname, '../../public/dashboards/v43');
    expect(fs.existsSync(path.join(dir, 'v43-destinations.js'))).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'index.html'), 'utf8')).not.toContain('v43-destinations');
    expect(fs.readFileSync(path.join(dir, 'v43-render.js'), 'utf8')).not.toMatch(/KomerceV43Destinations|const rights=\{/);
  });
});
