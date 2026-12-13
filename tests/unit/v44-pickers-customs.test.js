/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V44 : aucune saisie libre d'identifiant (douane), listes de choix lisibles, liste vide / lecture en échec = message et geste désactivé.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const load = file => { const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'), ctx); return ctx.window; };

describe('Expéditions V44 : douane', () => {
  const base = { role: 'admin', market: 'KM', journeys: [{ reference: 'INT-1', stage: 'arrived' }, { reference: 'INT-2', stage: 'in_transit' }],
    transit: { ready: [{ parcel: 'COL-1', order: 'KM-3', units: 2 }], inTransit: [] }, journey: null, customs: { shipments: [{ ref: 'D-1', active: true, status: 'open' }, { ref: 'D-0', active: false }] }, caps: { markets: [] } };
  test('douane (admin) : dossier international en liste ; lier = dossiers de douane actifs seulement', () => {
    const w = load('public/dashboards/v44/bridge/customs.js');
    const arrived = { ...base, journey: { shipment: { reference: 'INT-1', stage: 'arrived', customs_reference: null }, box_journey: { boxes: [] } } };
    const html = w.KomerceV44Customs(arrived);
    expect(html).toContain('<select name="reference" data-pick>');
    expect(html).toContain('value="INT-1" selected');
    expect(html).toContain('<select name="customs_reference" data-pick>');
    expect(html).toContain('D-1 · open');
    expect(html).not.toContain('D-0');
    const none = w.KomerceV44Customs({ ...arrived, customs: { shipments: [] } });
    expect(none).toContain('Aucun dossier de douane actif à lier');
  });
});
