'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const workspace = require('../../public/dashboards/canonical/js/sourcing-workspace');
const SUPPLIER = '11111111-1111-4111-8111-111111111111';
class Node {
  constructor(tag) { this.tagName = tag; this.children = []; this.attrs = {}; this.dataset = {}; this.listeners = {}; this.text = ''; this.value = ''; this.isConnected = true; }
  set textContent(value) { this.text = String(value || ''); this.children = []; }
  get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
  appendChild(child) { this.children.push(child); return child; }
  replaceChildren(...children) { this.children = children; }
  setAttribute(key, value) { this.attrs[key] = value; }
  addEventListener(event, listener) { this.listeners[event] = listener; }
  focus() {}
  querySelector() { return null; }
}
const walk = (node, ok) => ok(node) ? node : node.children.reduce((found, child) => found || walk(child, ok), null);

async function setup(role) {
  const root = new Node('root'), calls = [], created = [];
  await workspace.mountIntake({ root, document: { createElement: tag => new Node(tag) }, user: { role }, confirm: () => true,
    ui: { Section: { create: () => { const element = new Node('section'), slot = new Node('div'); element.appendChild(slot); return { element, slot }; } }, MetricStrip: { render: () => {} } },
    createSupplier: role === 'admin' ? async name => { created.push(name); return { id: SUPPLIER, name }; } : null,
    fetch: async (url, options = {}) => { calls.push({ url, options }); return { ok: true, json: async () => url.endsWith('/catalog-suppliers')
      ? [{ id: 'autre-id', name: 'Autre', platform: 'local', system_key: null }] : { scope: { mode: 'global_sourcing' }, candidates: [] } }; } });
  const action = name => walk(root, n => n.attrs['data-workspace-action'] === name);
  await action('manual-import').listeners.click();
  return { root, created, action, posts: () => calls.filter(c => c.options.method === 'POST'),
    attr: key => walk(root, n => key in n.attrs), fill: values => Object.entries(values).forEach(([k, v]) => { walk(root, n => n.name === k).value = v; }) };
}

test('un produit se saisit champ par champ ; une saisie incomplète n’envoie rien', async () => {
  const x = await setup('admin');
  x.attr('data-manual-new-supplier').value = 'Atelier local';
  await x.action('create-import-supplier').listeners.click();
  expect(x.created).toEqual(['Atelier local']);
  x.fill({ product_name: 'Horloge murale', reference: 'HRL-1' });
  await x.action('submit-manual-import').listeners.click();
  expect(x.posts()).toHaveLength(0);
  expect(x.attr('data-manual-feedback').textContent).toBe('Prix d’achat strictement positif requis.');
  x.fill({ purchase_price: '20', stock_available: '5', image_url: 'https://img.test/h.png' });
  await x.action('submit-manual-import').listeners.click();
  expect(x.posts()).toHaveLength(1);
  const body = JSON.parse(x.posts()[0].options.body);
  expect(body).toMatchObject({ supplier_id: SUPPLIER, source_type: 'manual' });
  expect(body.items[0]).toMatchObject({ schema_version: '2', supplier_product_id: 'HRL-1', purchase_price: 20, currency: 'AED',
    sellable_units: [{ supplier_unit_ref: 'HRL-1', supplier_order_identity: { provider: 'local', payload: { supplier_id: SUPPLIER } } }] });
});

test('la création de fournisseur n’est pas proposée au rôle Sourcing', async () => {
  const x = await setup('sourcing');
  expect(x.action('create-import-supplier')).toBeNull();
  expect(x.attr('data-manual-new-supplier')).toBeNull();
});
