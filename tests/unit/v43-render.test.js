/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V43 R1 : le rendu extrait (v43-render.js) expose V43Render, les droits d'affichage (v43-destinations.js) couvrent les 20 destinations
 * et chaque rôle serveur mappé a un jeu de destinations cohérent avec la maquette ; le rôle serveur reste l'autorité de refus.
 * @komerce-arch v43-front
 */
'use strict';

describe('v43-render.js et v43-destinations.js', () => {
  let hint;
  beforeAll(() => {
    global.window = {};
    require('../../public/dashboards/v43/v43-destinations.js');
    require('../../public/dashboards/v43/v43-render.js');
    hint = global.window.KomerceV43Destinations;
  });
  afterAll(() => { delete global.window; });
  test('V43Render est exposé (le rendu démarre depuis une session, jamais depuis des données embarquées)', () => {
    expect(typeof global.window.V43Render).toBe('function');
    expect(global.window.V43Render.length).toBe(1);
  });
  test('les droits d\'affichage sont gelés et couvrent 20 destinations pour l\'admin', () => {
    expect(Object.isFrozen(hint)).toBe(true);
    expect(hint.destinations).toHaveLength(20);
    for (const d of hint.destinations) expect(hint.rights.admin).toContain(d);
  });
  test('chaque rôle mappé a des droits ; agent Hub et relais restreints, jamais admin', () => {
    const { ROLE_MAP } = require('../../public/dashboards/v43/v43-data.js');
    for (const [, [key]] of Object.entries(ROLE_MAP)) expect(hint.rights[key]).toBeDefined();
    expect(hint.rights.agent).toEqual(expect.arrayContaining(['hub']));
    expect(hint.rights.agent).not.toContain('users'); expect(hint.rights.relay).not.toContain('eco');
  });
});
