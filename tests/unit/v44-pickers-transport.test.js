/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V44 : aucune saisie libre d'identifiant (transport), listes de choix lisibles, liste vide / lecture en échec = message et geste désactivé.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const load = file => { const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'), ctx); return ctx.window; };

describe('Expéditions V44 : transport', () => {
  const base = { role: 'admin', market: 'KM', journeys: [{ reference: 'INT-1', stage: 'arrived' }, { reference: 'INT-2', stage: 'in_transit' }],
    transit: { ready: [{ parcel: 'COL-1', order: 'KM-3', units: 2 }], inTransit: [] }, journey: null, customs: { shipments: [{ ref: 'D-1', active: true, status: 'open' }, { ref: 'D-0', active: false }] }, caps: { markets: [] } };
  test('transport : dossier et colis en listes lisibles, plus de datalist ni de saisie libre', () => {
    const html = load('public/dashboards/v44/bridge/transport.js').KomerceV44Transport(base, null);
    expect(html).toContain('<select name="reference" data-pick>');
    expect(html).toContain('INT-1 · arrived');
    expect(html).toContain('COL-1 · commande KM-3 · 2 article(s)');
    expect(html).not.toMatch(/datalist|<input name="reference"/);
  });
  test('transport : liste vide ou illisible = message et gestes désactivés', () => {
    const w = load('public/dashboards/v44/bridge/transport.js');
    const empty = w.KomerceV44Transport({ ...base, journeys: [], transit: { ready: [], inTransit: [] } }, null);
    expect(empty).toContain('Aucun dossier international ouvert');
    expect(empty).toContain('Aucun colis à confirmer sur ce marché');
    expect((empty.match(/data-w="[A-Za-z]+" disabled|data-w="[A-Za-z]+"[^>]* disabled/g) || []).length).toBeGreaterThanOrEqual(4);
    const failed = w.KomerceV44Transport({ ...base, journeys: null }, null);
    expect(failed).toContain('Liste des dossiers indisponible');
    expect(failed).toContain('Lecture des dossiers impossible');
  });
  test('transport : dossier relu une fois, les gestes portent sa référence exacte sans sélecteur redondant', () => {
    const w = load('public/dashboards/v44/bridge/transport.js');
    const active = { ...base, role: 'agent_transitaire', journey: { shipment: { reference: 'INT-2', stage: 'in_transit' }, box_journey: { boxes: [] } } };
    const html = w.KomerceV44Transport(active, null);
    expect(html.match(/<select name="reference" data-pick>/g)).toHaveLength(2); // dossier + colis indépendant
    expect(html.match(/<input type="hidden" name="reference" value="INT-2">/g)).toHaveLength(3);
    expect(html).toContain('value="INT-2" selected');
    expect(html).toContain('class="v44-logistics-context"');
    expect(w.KomerceV44Transport({ ...active, journeys: null }, null)).toContain('data-w="boxScan" disabled');
  });
  test('transport : dossier imposé par le contexte = lecture seule, pas une saisie', () => {
    const html = load('public/dashboards/v44/bridge/transport.js').KomerceV44Transport(base, 'INT-2');
    expect(html).toContain('readonly value="INT-2"');
  });
});
