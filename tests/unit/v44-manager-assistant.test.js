'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const a = require('../../public/dashboards/v44/bridge/manager-assistant.js');
const { mockMenu } = require('../../public/dashboards/v44/bridge/post-navigation');
const { readFileSync } = require('fs');
const { join } = require('path');
const read = (p) => readFileSync(join(__dirname, '../..', p), 'utf8');

test('chaque étape cite un droit déclaré et un menu réel', () => {
  const registry = read('config/market-delegation-capabilities.js');
  const labels = read('public/dashboards/v44/bridge/post-navigation.js') + read('public/dashboards/v44/bridge/r0.js') + read('docs/recette/v44/Komerce_V44_maquette.html');
  expect(new Set(a.STEPS.map(s => s.id)).size).toBe(a.STEPS.length);
  for (const s of a.STEPS) { expect(registry).toContain(s.right); expect(labels).toContain(s.menu); }
  expect(typeof mockMenu).toBe('function');
});
test('un problème ou une impossibilité exige un commentaire', () => {
  expect([a.canSave('ok', ''), a.canSave('ko', ''), a.canSave('na', ' x '), a.canSave('ko', 'bouton absent'), a.canSave('', 'texte')]).toEqual([true, false, false, true, false]);
});
test('une sauvegarde altérée est ignorée, sans réponse inventée', () => {
  expect(a.cleanState({ at: 99, answers: { pilotage: { verdict: 'PASS', note: 'x' }, inconnu: { verdict: 'ok', note: '' } } })).toEqual({ at: 0, answers: {} });
  expect(a.cleanState({ at: 2, answers: { pilotage: { verdict: 'ok', note: '' } } }).answers.pilotage.verdict).toBe('ok');
});
test('le bilan distingue non joué, droit absent et problème', () => {
  const text = a.report('CM', a.cleanState({ at: 0, answers: { pilotage: { verdict: 'ko', note: 'montant vide' } } }), ['dashboard.market.read'], '22/12/2026');
  expect(text).toContain('0 réussie(s) · 1 problème(s)');
  expect(text).toContain('1. Lire la situation de mon marché : Problème\n   montant vide');
  expect(text).toContain('Traiter une alerte : Droit non attribué');
  expect(text).toContain('Suivre une commande : Non jouée');
  expect(text).toContain('sans valeur de certification');
});
test('aucune écriture serveur depuis l’assistant', () => {
  const src = read('public/dashboards/v44/bridge/manager-assistant.js');
  expect(src.match(/fetch\(/g)).toHaveLength(1);
  expect(src).not.toMatch(/method:\s*'(POST|PUT|PATCH|DELETE)'/);
});
