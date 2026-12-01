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


test('V42 atelier : les phases précédentes non projetées ne sont pas déclarées terminées',()=>{
  const nav=header.render(fakeDoc(),{active:'packing',compact:true,previousDone:false});
  expect(nav.children[0].children.map(s=>s.attrs['data-state'])).toEqual(['unknown','unknown','unknown','current','upcoming','upcoming']);
  expect(nav.children[0].children[0].attrs['aria-label']).toBe('Commandes clients · Non projeté');
  const html=header.markup({active:'shipping',compact:true,previousDone:false});
  expect(html).toContain('data-hub-phase="purchasing" data-state="unknown" aria-label="Achats · Non projeté"');
  expect(html).not.toContain('data-state="done"');
});
