/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Alertes & exceptions V43 : démarrage (action-boot.js : refus neutre, échec « Lecture impossible », succès, gestes serveur), vues (action-views.js : refus de lecture par marché,
 * sélecteur de marché, onglet) et module extrait (action-reference.js) consommé par les vues sur des lecteurs E.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot, actionCfg } = require('./v43-boot-harness');
require('../../public/dashboards/v43/action/action-reference.js');
const views = require('../../scripts/v43-front/action-views.js');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');
const file = 'action/action-boot.js';

describe('démarrage d\'Alertes & exceptions V43', () => {
  test('accès refusé : message neutre, aucun rendu ni écouteur', async () => {
    const v = { render: jest.fn() };
    const r = await boot(file, actionCfg(async () => ({ denied: true }), v));
    expect(r.main.innerHTML).toContain('data-v43-denied');
    expect(v.render).not.toHaveBeenCalled(); expect(r.document.addEventListener).not.toHaveBeenCalled(); expect(r.parent.postMessage).not.toHaveBeenCalled();
  });
  test('403 du serveur : même refus ; autre échec : « Lecture impossible », aucune valeur', async () => {
    const forbidden = await boot(file, actionCfg(async () => { const e = new Error('403'); e.status = 403; throw e; }));
    expect(forbidden.main.innerHTML).toContain('data-v43-denied');
    const down = await boot(file, actionCfg(async () => { throw new Error('503'); }));
    expect(down.main.innerHTML).toContain('Lecture impossible'); expect(down.main.innerHTML).not.toContain('data-v43-denied');
  });
  test('succès : rendu depuis l\'état de l\'adaptateur, prêt signalé au shell same-origin', async () => {
    const v = { render: jest.fn() };
    const r = await boot(file, actionCfg(async () => ({ denied: false, market: 'KM', scopes: ['KM'] }), v));
    expect(v.render).toHaveBeenCalled(); expect(r.parent.postMessage).toHaveBeenCalledWith({ type: 'km-v43-action-ready' }, 'http://x');
  });
  test('lecture et gestes sur le centre d’actions marché, avec trace persistante non secrète', () => {
    const t = read(file);
    expect(t).toMatch(/credentials: 'same-origin'/);
    expect(t).toContain("method: 'POST'");
    expect(t).toContain("'/api/admin/action-center/market/' + encodeURIComponent(market)");
    expect(t).toContain("!row.actions.includes(action)");
    expect(t).toContain('window.localStorage');
    expect(t).toContain('window.navigator.locks.request');
  });
});

describe('vues d\'Alertes & exceptions V43 : rendu par le module extrait', () => {
  const rows = [{ ref: 'KSG-000001', severity: 'critical', title: 'Retard', owner: 'customs', status: 'open' }];
  const base = { denied: false, role: 'admin', market: 'KM', scopes: ['KM', 'CM'], scope: { name: 'Comores', currency: 'KMF' }, active: { total: 1, rows }, history: { total: 0, rows: [] } };
  // This string-rendering double has no parsed DOM; browser tests exercise table enhancement.
  const out = () => ({ innerHTML: '', querySelector: jest.fn(() => null) });
  test('marché lisible : signaux du serveur, sélecteur de marché (plusieurs périmètres), onglet retourné', () => {
    const el = out(); const tab = views.render(el, base, '');
    expect(el.innerHTML).toContain('data-v43-signal="KSG-000001"'); expect(el.innerHTML).toContain('id="signal-severity" aria-label="Priorité"'); expect(el.innerHTML).toContain('<select id="market">'); expect(el.innerHTML).toContain('1 exception(s) · En cours'); expect(tab).toBe('En cours');
    const one = out(); views.render(one, { ...base, scopes: ['KM'] }, 'Historique'); expect(one.innerHTML).toContain('Comores · KMF'); expect(one.innerHTML).toContain('0 exception(s) · Historique');
  });
  test('marché refusé par le serveur : « Non disponible », jamais un compteur ; un seul périmètre : pas de sélecteur', () => {
    const el = out(); views.render(el, { ...base, scopes: ['KM'], active: null, history: null }, '');
    expect(el.innerHTML).toContain('data-projection="non-projete"'); expect(el.innerHTML).not.toContain('<select'); expect(el.innerHTML).not.toContain('exception(s)');
  });
});

test('un accusé POST et une relecture restent deux étapes distinctes', () => {
 const bootSource=read(file);
 expect(bootSource).toContain('Accusé de réception reçu.');
 expect(bootSource).toMatch(/await window\.V43ActionAdapter\.verifySignal[\s\S]*confirmed: 'État relu/);
 expect(bootSource).toContain('Relecture refusée. État incertain.');
 expect(bootSource).toContain('storage().getItem(attemptKey) === acknowledged');
});

test('le report compare l’échéance de l’accusé et l’incertitude conserve son libellé causal', () => {
 const source=read(file);
 expect(source).toContain('snoozedUntil: result.snoozed_until');
 expect(source).toContain('receiptVersion: result.updated_at');
 expect(source).toContain('L’état observé ne permet pas d’attribuer le changement');
});

test('les gestes terrain passent par le writer agent sans résolution manuelle', () => {
 const source=read(file);
 expect(source).toContain("state.agent ? '/api/agent/action-center/'");
 expect(source).toContain("state.agent && action === 'resolve'");
});
