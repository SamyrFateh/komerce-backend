/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Anti-triche des fixtures du harnais pixel V42 : les clés de chaque fixture ⊆ les clés du sérialiseur serveur.
 * @komerce-arch hub-v42-pixel
 */
'use strict';
const { serverKeys, extra } = require('../e2e/pixel-v42/contract');
const { seedToBoard } = require('../e2e/pixel-v42/app');
const { ETATS, applyEtat } = require('../e2e/pixel-v42/etats-avances');
const seed = require('../e2e/pixel-v42/fixtures/maquette-seed.json');

const BOARD_FNS = ['summarizePurchaseOrders', 'summarizeLogisticsWork', 'summarizeCustomerNeeds', 'summarizeRelayReception', 'getGlobalBoard'];

describe('contrat des fixtures pixel V42', () => {
  const board = serverKeys('services/hub-global-board.js', BOARD_FNS);
  test('l\'analyse du sérialiseur trouve les clés attendues', () => {
    for (const k of ['purchase_orders', 'order_lines', 'reception_complete', 'logistics_work', 'relay_reception']) expect(board.has(k)).toBe(true);
  });
  test.each([null, ...Object.keys(ETATS)])('/api/hub/board (état %s) ne contient aucune clé inconnue du serveur', etat => {
    expect(extra(seedToBoard(applyEtat(seed, etat)), board)).toEqual([]);
  });
});
