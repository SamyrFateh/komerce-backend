/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V44 : aucune saisie libre d'identifiant (Hub, Relais, garde d'expédition), listes de choix lisibles filtrées par PO / expédition / marché.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const HubViews = require('../../scripts/v43-front/hub-views.js');
const RelayViews = require('../../scripts/v43-front/relay-views.js');
const HubAdapter = require('../../scripts/v43-front/hub-adapter.js');

const hub = (over = {}) => ({ canWrite: true, boxes: [{ market: 'KM', id: 'b1', reference: 'KB-1', state: 'closed' }],
  pos: [{ id: 'po1', reference: 'PO-1', market: 'KM', lines: [{ sku: 'sku-1', product: 'Robe', order: 'KM-9' }] }, { id: 'po2', reference: 'PO-2', market: 'KM', lines: [] }],
  fillable: [{ market: 'KM', allocation_id: 'a1', from_unit_id: 'u1', from_ref: 'RCP-1', order: 'KM-9', product: 'Robe', quantity: 1, purchase_order_id: 'po1', product_sku_id: 'sku-1', relais_id: 'r1', relay: 'REL-A' }], ...over });

describe('Hub : listes de choix à la place des identifiants saisis', () => {
  test('réception, variante et relais : listes lisibles, plus aucun champ identifiant', () => {
    const html = HubViews.gestures(hub());
    expect(html).toContain('<select name="unit_id" data-pick>');
    expect(html).toContain('value="u1" data-scope="KM|po1">KM · RCP-1 · Robe');
    expect(html).toContain('<select name="product_sku_id" data-pick>');
    expect(html).toContain('value="sku-1" data-scope="po1">Robe · commande KM-9');
    expect(html).toContain('<select name="relais_id" data-pick data-optional>');
    expect(html).toContain('KM · REL-A');
    expect(html).not.toMatch(/<input name="(unit_id|product_sku_id|relais_id|to_state)"/);
    expect(html).toContain('<select name="to_state">');
  });
  test('listes vides : message clair, jamais de saisie libre', () => {
    const html = HubViews.gestures(hub({ fillable: [], pos: [{ id: 'po1', reference: 'PO-1', market: 'KM' }] }));
    expect(html).toContain('Aucune réception lue pour cette PO');
    expect(html).toContain('Aucune variante lue pour cette PO');
    expect(html).toContain('Aucun relais lu pour ce marché');
    expect(html).not.toMatch(/<input name="(unit_id|product_sku_id|relais_id)"/);
  });
  test('adaptateur : les lignes de PO portent la variante', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../scripts/v43-front/hub-adapter.js'), 'utf8');
    expect(src).toContain("lines: ($p.lines || []).filter($l => $l.product_sku_id).map($l => ({ sku: $l.product_sku_id");
    expect(typeof HubAdapter).toBe('object');
  });
  function fakeForm(parentValue, picks) {
    return { querySelector: () => ({ value: parentValue }), querySelectorAll: () => picks };
  }
  const option = (value, scope) => ({ value, dataset: scope === undefined ? {} : { scope }, hidden: false, disabled: false });
  const pick = (opts, optional, selected) => { const p = { options: opts, selectedIndex: selected, value: opts[selected].value, hasAttribute: n => n === 'data-optional' && optional,
    querySelector: () => null, insertBefore: () => {}, ownerDocument: { createElement: () => ({ setAttribute() {} }) } }; return p; };
  test('filtrage par PO : seules les options de la PO choisie restent actives ; hors liste refusé', () => {
    const p = pick([option('u1', 'KM|po1'), option('u2', 'KM|po2')], false, 0);
    HubViews.syncPicks(fakeForm('KM|po2', [p]));
    expect(p.options.map(o => o.disabled)).toEqual([true, false]);
    expect(p.value).toBe('u2');
    p.value = 'u1';
    expect(HubViews.picksValid({ querySelectorAll: () => [p] })).toBe(false);
    p.value = 'u2';
    expect(HubViews.picksValid({ querySelectorAll: () => [p] })).toBe(true);
    expect(HubViews.picksValid({ querySelectorAll: () => [{ value: '', options: [], hasAttribute: () => false }] })).toBe(false);
    expect(HubViews.picksValid({ querySelectorAll: () => [{ value: '', options: [], hasAttribute: () => true }] })).toBe(true);
  });
});

describe('Relais : expédition et KOMBOX en listes', () => {
  const R = { canScan: true, exec: { receive: [], collect: [] }, orders: [], marketCodes: ['KM'], workspace: { markets: {} },
    kombox: { markets: { KM: { shipments: [{ reference: 'EXP-1', stage: 'arrived', receivable: true, boxes: [{ ref: 'KB-7', state: 'sealed' }] }] } } } };
  test('réception : KOMBOX en liste facultative filtrée par expédition, plus de champ libre', () => {
    const html = RelayViews.gestures('tri', R);
    expect(html).toContain('<select name="box_reference" data-pick data-optional>');
    expect(html).toContain('value="KB-7" data-scope="KM|EXP-1">KB-7 · sealed');
    expect(html).not.toContain('<input name="box_reference"');
  });
  test('consultation d\'un sac : expédition en liste par marché, code scanné conservé', () => {
    const html = RelayViews.other('tri', R);
    expect(html).toContain('<select id="v43LookupShip"');
    expect(html).toContain('data-market="KM">KM · EXP-1 · arrived');
    expect(html).toContain('id="v43LookupCode"');
    expect(html).not.toContain('<input id="v43LookupShip"');
  });
  test('picksValid : valeur hors liste ou désactivée refusée', () => {
    const p = { value: 'KB-9', options: [{ value: 'KB-7', disabled: false }] };
    expect(RelayViews.picksValid({ querySelectorAll: () => [p] })).toBe(false);
    p.value = 'KB-7';
    expect(RelayViews.picksValid({ querySelectorAll: () => [p] })).toBe(true);
    p.value = '';
    expect(RelayViews.picksValid({ querySelectorAll: () => [p] })).toBe(true);
  });
});

describe('Expéditions : garde avant envoi dans le front source', () => {
  test('shipping-boot refuse une liste vide ou une valeur hors options avant tout envoi', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../scripts/v43-front/shipping-boot.js'), 'utf8');
    expect(src).toContain("select[data-pick]");
    expect(src).toContain('Choisissez un élément dans la liste (aucune saisie libre).');
  });
});
