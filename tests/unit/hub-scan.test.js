'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Hub Scan First : fidélité à la maquette V6 versionnée et séparation des trois écrans. Le comportement métier est prouvé sur PostgreSQL réel (hub-station-postgres.test.js).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const read = (file) => fs.readFileSync(path.resolve(__dirname, '../..', file), 'utf8');
const mock = read('docs/recette/hub-scan-first/komerce-hub-visa-v6.html');
const html = read('public/hub/scan-first/index.html');
const css = read('public/hub/scan-first/hub-scan.css');
const js = read('public/hub/scan-first/hub-scan.js');
const service = read('services/hub-station-service.js');

test('la maquette de référence est figée', () => {
  expect(crypto.createHash('sha256').update(mock).digest('hex')).toBe('a8821e763bd85af1757c5bac8e280397dfe183c123ce9b735e5e4582bec762b2');
});
test('le Hub porte l’habillage et le menu du back-office, sans l’ancien bandeau sombre', () => {
  for (const old of ['#142d49', '#0b1c2e', '#1d4ed8', '#2563eb', '#edf2f7', 'color-scheme:dark']) expect(css).not.toContain(old);
  expect(html).toContain('/dashboards/v43/komerce-palette.css'); expect(html).toContain('/dashboards/v44/bridge/post-navigation.js');
  expect(html).toContain('/images/Logo_Komerce.svg'); expect(html).not.toContain('HUB OPERATIONS');
  // Même composant de menu ; un simple agent n'y voit que ses écrans.
  expect(js).toContain('N.mountShell('); expect(js).toContain("[data-v44-sidebar-role=agent_hub] :is([data-v44-mock-entry],[data-km-click])");
});
test('mêmes zones et mêmes intitulés que la maquette', () => {
  for (const id of ['agent', 'statok', 'statex', 'statleft', 'context', 'product', 'instruction', 'detail', 'feedback', 'progress', 'scan', 'wall', 'metrics', 'tiles', 'alerts', 'boss', 'direct', 'ways', 'printer', 'containers']) {
    expect(mock).toContain(`id="${id}"`); expect(html).toContain(`id="${id}"`);
  }
  for (const text of ['Attendus', 'Reçus attendus', 'Reste attendu', 'Photos à compléter', 'Inconnus / excédents', 'Aucun blocage signalé']) { expect(mock).toContain(text); expect(js).toContain(text); }
  for (const text of ['Contrôler le produit et la variante, puis scanner la destination', 'Attendre une destination', 'Déjà compté · isoler', 'Scan refusé · conserver la pièce et suivre la destination', 'Scanner ANNULER pour confirmer']) { expect(mock).toContain(text); expect(service).toContain(text); }
});
test('trois signaux sonores distincts, fréquences de la maquette', () => {
  for (const source of [mock, js]) expect(source.replace(/\s/g, '')).toContain("kind==='good'?880:kind==='warn'?440:180");
});
test('le mural est passif et le poste n’a que trois boutons', () => {
  const section = (id, next) => html.slice(html.indexOf(`<div id="${id}"`), html.indexOf(`<div id="${next}"`));
  expect(section('wall', 'boss')).not.toMatch(/<(button|input|a|select)\b/);
  // Trois commandes seulement : ouvrir la KomBox qui manque, balance en panne, quitter le poste.
  expect([...section('agent', 'wall').matchAll(/<button[^>]*id="([^"]+)"/g)].map((m) => m[1])).toEqual(['open-box', 'weigh-open', 'leave']);
  expect(section('agent', 'wall').match(/<button/g)).toHaveLength(3);
  expect(js.slice(js.indexOf('function startWall'), js.indexOf('// ── Entrepôt'))).not.toMatch(/method:/);
});
test('les photos de contrôle défilent seules, sautent une image illisible et s’arrêtent avec la pièce', () => {
  jest.useFakeTimers();
  const source = js.slice(js.indexOf('const PHOTO_MS'), js.indexOf('  function renderStation'));
  let frame = { src: 'a' };
  class FakeImage { set src(url) { if (url !== 'illisible') this.onload(); } }
  const show = new Function('document', 'Image', `${source}; return showPhotos;`)({ querySelector: () => frame }, FakeImage);
  show(['a', 'illisible', 'c']);
  jest.advanceTimersByTime(3000); expect(frame.src).toBe('c');
  jest.advanceTimersByTime(3000); expect(frame.src).toBe('a');
  show([]); jest.advanceTimersByTime(9000); expect(frame.src).toBe('a');
  frame = null; expect(() => show(['a', 'c'])).not.toThrow();
  jest.useRealTimers();
});
test('aucun état métier simulé dans l’écran réel', () => {
  expect(js).not.toMatch(/ARTICLE 01|KOMBOX 00|Réinitialiser|records\.push/);
});
