/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Contrat du pilote « maquette = front » : chaque champ serveur lu par l'adaptateur V42 existe dans le sérialiseur serveur
 * correspondant, et la fixture API ne contient aucune clé inconnue du serveur. Convention : les lectures serveur passent par des variables `$x`.
 * @komerce-arch hub-v42-pixel
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const { serverKeys, extra } = require('../e2e/pixel-v42/contract');
const { seedToApi } = require('../e2e/pixel-v42/api-fixture');
const adapter = require('../../public/dashboards/v42/v42-adapter.js');
const seed = require('../e2e/pixel-v42/fixtures/maquette-seed.json');

const BOARD_VARS = ['$board', '$po', '$l', '$o', '$i'];
const DOSSIER_VARS = ['$d', '$dp', '$p', '$dl', '$x', '$b', '$first', '$c', '$f', '$row'];
const ME_VARS = ['$me'];
function readsByVariable() {
  const ast = parse(fs.readFileSync(path.join(__dirname, '../../public/dashboards/v42/v42-adapter.js'), 'utf8'), { sourceType: 'script', errorRecovery: true });
  const reads = {};
  const walk = n => {
    if (!n || typeof n.type !== 'string') return;
    if ((n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') && !n.computed && n.object.type === 'Identifier' && n.object.name.startsWith('$')) {
      (reads[n.object.name] = reads[n.object.name] || new Set()).add(n.property.name);
    }
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
  };
  walk(ast.program);
  return reads;
}
const board = serverKeys('services/hub-global-board.js', ['summarizePurchaseOrders', 'summarizeLogisticsWork', 'summarizeCustomerNeeds', 'summarizeRelayReception', 'getGlobalBoard']);
const dossier = serverKeys('services/hub-procurement-dossier.js', ['getDossier']);
const authMe = fs.readFileSync(path.join(__dirname, '../../routes/auth.js'), 'utf8').match(/router\.get\('\/me'[\s\S]*?SELECT([\s\S]*?)FROM users/)[1];

describe('contrat de l\'adaptateur V42', () => {
  const reads = readsByVariable();
  test('toutes les variables `$` sont classées (aucune lecture hors contrat)', () => {
    expect(Object.keys(reads).filter(v => ![...BOARD_VARS, ...DOSSIER_VARS, ...ME_VARS].includes(v))).toEqual([]);
  });
  test('champs lus sur le tableau : présents dans le sérialiseur du tableau', () => {
    const missing = BOARD_VARS.flatMap(v => [...(reads[v] || [])].filter(k => !board.has(k)));
    expect(missing).toEqual([]);
  });
  test('champs lus sur le dossier : présents dans getDossier', () => {
    const missing = DOSSIER_VARS.flatMap(v => [...(reads[v] || [])].filter(k => !dossier.has(k)));
    expect(missing).toEqual([]);
  });
  test('session : champs lus présents dans la lecture /api/auth/me', () => {
    for (const k of reads.$me) expect(authMe).toMatch(new RegExp('\\b(u\\.)?' + k + '\\b'));
  });
  test('la fixture API ne contient aucune clé inconnue du serveur', () => {
    const { board: b, dossiers } = seedToApi(seed);
    expect(extra(b, board)).toEqual([]);
    expect(extra(dossiers, dossier)).toEqual([...new Set(extra(dossiers, dossier))].filter(k => ['KM', 'CM', 'CG'].includes(k)));
  });
});

describe('adaptateur V42 : session = autorité, aucune donnée inventée', () => {
  const { board: b, dossiers } = seedToApi(seed);
  test('rôle non autorisé : refusé, sans état', () => {
    expect(adapter.build({ session: { role: 'agent_relais' }, board: b, dossiers })).toEqual({ denied: true, role: 'agent_relais' });
  });
  test('acteur dérivé de la session, pas du front', () => {
    expect(adapter.build({ session: { role: 'admin' }, board: b, dossiers }).actor).toBe('direction');
    expect(adapter.build({ session: { role: 'agent_hub' }, board: b, dossiers }).actor).toBe('amina');
  });
  test('champs sans source : vides ou « Non disponible »', () => {
    const s = adapter.build({ session: { role: 'admin' }, board: b, dossiers });
    const p = s.pos.find(x => x.id === 'KM-PO-0142');
    expect(p.notes).toEqual([]); expect(p.history).toEqual([]); expect(p.due).toBeNull(); expect(p.proof.tracking).toBeUndefined();
    expect(Object.values(s._product)[0][1]).toBe('Non disponible');
  });
  test('étape : engagée = achat attendu, confirmée = arrivage', () => {
    expect(adapter.stageOf({ purchase_step: 'engaged' })).toBe('buy');
    expect(adapter.stageOf({ purchase_step: 'sent', confirmed_at: null })).toBe('buy');
    expect(adapter.stageOf({ purchase_step: 'sent', confirmed_at: 'x' })).toBe('arrival');
    expect(adapter.stageOf({ purchase_step: 'draft' })).toBe('commitment');
  });
});

test('tableau d’un responsable de marché : un achat reçu n’est jamais « à transmettre »', () => {
  const { stageOf } = require('../../public/dashboards/v42/v42-adapter');
  const scoped = purchase_stage => stageOf({ purchase_stage });
  expect(['draft', 'issued_not_sent', 'sent', 'confirmed', 'partially_received', 'received'].map(scoped)).toEqual(['commitment', 'commitment', 'buy', 'arrival', 'arrival', 'arrival']);
  expect(stageOf({})).toBe('commitment');
});
