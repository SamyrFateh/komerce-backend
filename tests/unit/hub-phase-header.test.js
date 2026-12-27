/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const header = require('../../public/dashboards/canonical/js/hub-phase-header');

function fakeDoc() {
  const make = (tag) => ({
    tagName: tag, className: '', textContent: '', children: [], attrs: {}, parentNode: null,
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    insertBefore(c, b) { const i = this.children.indexOf(b); c.parentNode = this; this.children.splice(i < 0 ? this.children.length : i, 0, c); return c; },
    removeChild(c) { this.children.splice(this.children.indexOf(c), 1); },
    get firstChild() { return this.children[0] || null; },
    querySelector(sel) { return this.children.find((c) => sel === '[data-hub-phase-header]' && c.attrs['data-hub-phase-header'] !== undefined) || null; },
  });
  return { createElement: make };
}

test('V42 : les six étapes sont dans l\'ordre canonique', () => {
  expect(header.PHASES.map((p) => p.label)).toEqual(['Commandes clients', 'Achats', 'Réception Hub', 'Emballage', 'Expédition', 'Réception relais']);
});

test('l\'étape active est marquée, les précédentes terminées, les suivantes à venir', () => {
  const nav = header.render(fakeDoc(), { active: 'packing' });
  const steps = nav.children[0].children;
  expect(steps.map((s) => s.attrs['data-state'])).toEqual(['done', 'done', 'done', 'current', 'upcoming', 'upcoming']);
  expect(steps[3].attrs['aria-current']).toBe('step');
});

test('sans phase connue : tout est à venir ; le montage remplace l\'en-tête existant (un seul)', () => {
  const doc = fakeDoc();
  expect(header.render(doc, {}).children[0].children.every((s) => s.attrs['data-state'] === 'upcoming')).toBe(true);
  const root = doc.createElement('div');
  header.mount(root, doc, { active: 'purchasing' });
  header.mount(root, doc, { active: 'shipping' });
  expect(root.children).toHaveLength(1);
  expect(root.children[0].children[0].children[4].attrs['data-state']).toBe('current');
});

test('markup() : même en-tête en balisage pour les postes en HTML (Relais), étape active marquée', () => {
  const html = header.markup({ active: 'relay_receipt' });
  expect((html.match(/data-hub-phase="/g) || [])).toHaveLength(6);
  expect(html).toContain('data-hub-phase="relay_receipt" data-state="current" aria-current="step"');
  expect(html).toContain('data-hub-phase="shipping" data-state="done"');
  expect(header.markup({})).not.toContain('aria-current');
});

test('variante compacte : même composant, pastille par étape, aucun bloc plein', () => {
  const html = header.markup({ active: 'shipping', compact: true });
  expect(html).toContain('kmc-hub-phase-header is-compact');
  expect((html.match(/kmc-hub-journey-dot/g) || [])).toHaveLength(6);
  expect(header.markup({ active: 'shipping' })).not.toContain('is-compact');
  const nav = header.render(fakeDoc(), { active: 'shipping', compact: true });
  expect(nav.className).toContain('is-compact');
  expect(nav.children[0].children[0].children[0].className).toBe('kmc-hub-journey-dot');
});


test('V42 atelier : les phases précédentes non disponible ne sont pas déclarées terminées',()=>{
  const nav=header.render(fakeDoc(),{active:'packing',compact:true,previousDone:false});
  expect(nav.children[0].children.map(s=>s.attrs['data-state'])).toEqual(['unknown','unknown','unknown','current','upcoming','upcoming']);
  expect(nav.children[0].children[0].attrs['aria-label']).toBe('Commandes clients · Non disponible');
  const html=header.markup({active:'shipping',compact:true,previousDone:false});
  expect(html).toContain('data-hub-phase="purchasing" data-state="unknown" aria-label="Achats · Non disponible"');
  expect(html).not.toContain('data-state="done"');
});


test('PO soldée physiquement, sans emballage attesté : aucune fausse clôture aval',()=>{
  const states=header.projectPurchaseOrder({order_count:1,purchase_step:'received',physical_settled:true,received:2,boxed_quantity:0,dispatched_quantity:0,handed_quantity:0});
  expect(states).toEqual({orders:'done',purchasing:'done',hub_receipt:'done',packing:'unknown',shipping:'upcoming',relay_receipt:'upcoming'});
  const nav=header.render(fakeDoc(),{states,compact:true});
  expect(nav.children[0].children.map(s=>s.attrs['data-state'])).toEqual(Object.values(states));
  expect(nav.children[0].children[0].children[0].textContent).toBe('✓');
  expect(header.markup({states,compact:true})).not.toContain('aria-current');
});
test('PO partielle : réception et emballage simultanés, aucune clôture implicite',()=>{
  const states=header.projectPurchaseOrder({order_count:2,purchase_stage:'confirmed',received:1,boxed_quantity:1,dispatched_quantity:0,handed_quantity:0});
  expect(states.hub_receipt).toBe('current');
  expect(states.packing).toBe('current');
  expect(states.shipping).toBe('unknown');
  const steps=header.render(fakeDoc(),{states,compact:true}).children[0].children;
  expect(steps.filter(s=>s.attrs['aria-current']==='step')).toHaveLength(1);
  expect(steps[3].children[0].textContent).toBe('4');
});
test('départ attesté ne signifie pas réception relais attestée',()=>{
  const states=header.projectPurchaseOrder({order_count:1,purchase_step:'received',physical_settled:true,received:3,boxed_quantity:3,dispatched_quantity:3,handed_quantity:3});
  expect(states.packing).toBe('done');expect(states.shipping).toBe('done');expect(states.relay_receipt).toBe('current');
});
test('projection absente ou annulée : aucun achèvement inventé',()=>{
  expect(Object.values(header.projectPurchaseOrder({cancelled:true}))).toEqual(Array(6).fill('unknown'));
  expect(Object.values(header.projectPurchaseOrder({}))).not.toContain('done');
});

test('V42 : une KOMBOX fermée ouvre le travail du départ sans affirmer sa remise',()=>{
 const states=header.projectPurchaseOrder({order_count:1,purchase_step:'received',physical_settled:true,received:2,boxed_quantity:2,closed_box_quantity:2,dispatched_quantity:0,handed_quantity:0});
 expect(states.packing).toBe('done');expect(states.shipping).toBe('current');expect(states.relay_receipt).toBe('upcoming');
});
test('V42 : transitaire vide ou indisponible ne fabrique aucune phase achevée',()=>{
 expect(Object.values(header.projectShipmentList([]))).toEqual(Array(6).fill('upcoming'));
 expect(Object.values(header.projectShipmentList(null))).toEqual(Array(6).fill('unknown'));
 const states=header.projectShipmentList([{stage:'relay_received'}]);
 expect(states.shipping).toBe('done');expect(states.relay_receipt).toBe('current');
});
test('V42 : réception relais par KOMBOX, état partiel puis attesté, jamais depuis le seul statut expédition',()=>{
 const box=(received,gap,stage='local_delivery')=>({stage,receivable:true,box:{orders:[{items:[{expected:2,received,received_gap:gap}]}]}});
 expect(header.projectRelayBoxes([box(null,null,'relay_received')]).relay_receipt).toBe('current');
 expect(header.projectRelayBoxes([box(2,0),box(null,null)]).relay_receipt).toBe('current');
 expect(header.projectRelayBoxes([box(1,1)]).relay_receipt).toBe('warning');
 expect(header.projectRelayBoxes([box(2,0),box(2,0)]).relay_receipt).toBe('done');
 expect(Object.values(header.projectRelayBoxes([]))).toEqual(Array(6).fill('upcoming'));
});
