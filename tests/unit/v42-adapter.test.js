/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Adaptateur V42 : la table d'acteurs est paramétrable (opts.actors) sans changer le comportement par défaut ; refus hors table.
 * @komerce-arch v43-front
 */
'use strict';
const adapter = require('../../public/dashboards/v42/v42-adapter.js');
test('table d\'acteurs par défaut : admin et agent Hub seulement', () => {
  expect(adapter.build({ session: { role: 'market_operator' }, board: {}, dossiers: {} })).toEqual({ denied: true, role: 'market_operator' });
});
test('opts.actors étend la table sans toucher au défaut', () => {
  const s = adapter.build({ session: { role: 'market_operator' }, board: { purchase_orders: [] }, dossiers: {} }, { actors: { market_operator: 'amina' } });
  expect(s.denied).toBeUndefined(); expect(s.actor).toBe('amina');
  expect(adapter.build({ session: { role: 'market_operator' }, board: {}, dossiers: {} })).toEqual({ denied: true, role: 'market_operator' });
});
