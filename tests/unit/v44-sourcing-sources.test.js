'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { actionsFor, visibleSources, CONFIRM } = require('../../public/dashboards/v44/bridge/sourcing-sources.js');
const { isRecipeSourceRef, isRecipeSupplierName } = require('../../utils/recipe-data');
const base = { source_ref: 'api:cj', connector_ready: true, credential_status: 'valid', autopilot_enabled: false, autopilot_ready: true, production_runtime_certified: true, state: 'ready', archived: false };

test('source prête : ON possible et import ponctuel ; jamais certifiée implicitement', () => {
  expect(actionsFor(base)).toEqual({ toggle: { on: false, enabled: true, reason: null }, buttons: ['test-connection', 'import-now'] });
  expect(actionsFor({ ...base, state: 'to_certify', autopilot_ready: false, production_runtime_certified: false }))
    .toEqual({ toggle: { on: false, enabled: false, reason: 'Certifiez d’abord la source' }, buttons: ['test-connection', 'prepare'] });
});
test('source en automatique : arrêt toujours possible, même devenue bloquée ; archivée : restauration seule', () => {
  expect(actionsFor({ ...base, autopilot_enabled: true, autopilot_ready: false, state: 'blocked' }).toggle).toMatchObject({ on: true, enabled: true });
  expect(actionsFor({ ...base, archived: true })).toEqual({ toggle: null, buttons: ['restore'] });
});
test('la confirmation de ON annonce le passage réel immédiat', () => expect(CONFIRM.activate('CJ')).toMatch(/passage fournisseur part immédiatement/));
test('recettes et archives masquées par défaut, sans être supprimées', () => {
  const rows = [base, { ...base, source_ref: 'api:noon:E2E-HUB-V1-1', recipe: true }, { ...base, source_ref: 'api:x', archived: true }];
  expect(visibleSources(rows)).toHaveLength(1);
  expect(visibleSources(rows, { recipe: true, archived: true })).toHaveLength(3);
});
test('seuls les préfixes réservés des recettes sont reconnus', () => {
  for (const ref of ['api:noon:E2E-HUB-V1-4F2A', 'api:whatsapp:E2E-HUB-V1-1', 'manual:recette-fictive-c04-km-1:x']) expect(isRecipeSourceRef(ref)).toBe(true);
  for (const ref of ['api:cj', 'api:aliexpress', 'manual:maison-e2e', null]) expect(isRecipeSourceRef(ref)).toBe(false);
  for (const name of ['E2E-HUB-V1-1-SUP-A', 'RECETTE FICTIVE C04 KM', 'RM5712 Fournisseur WhatsApp']) expect(isRecipeSupplierName(name)).toBe(true);
  for (const name of ['Recettes du Monde', 'Fournisseur central Hub', 'CJdropshipping']) expect(isRecipeSupplierName(name)).toBe(false);
});
test('liste collée : lignes lisibles converties, une ligne incomplète bloque tout l’envoi', () => {
  const { parseLines, categoryPairs } = require('../../public/dashboards/v44/bridge/suppliers-cockpit.js');
  expect(parseLines('S1 ; Sac ; 4 000\nS2;Pagne;12,5;eur', 'XAF')).toEqual([{ reference: 'S1', name: 'Sac', price: 4000, currency: 'XAF' }, { reference: 'S2', name: 'Pagne', price: 12.5, currency: 'EUR' }]);
  expect(() => parseLines('S1;Sac;4\nS2;Pagne', 'XAF')).toThrow('Ligne 2');
  expect(() => parseLines(' ', 'XAF')).toThrow('au moins une ligne');
  expect(categoryPairs([{ key: 'mode', label: 'Mode', subcategories: [{ key: 'robes', label: 'Robes' }] }, { key: 'promo', filter_type: 'promo', subcategories: [{ key: 'x' }] }])).toEqual([['mode|robes', 'Mode › Robes']]);
});
