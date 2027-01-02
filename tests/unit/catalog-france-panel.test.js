/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const { attach } = require('../../public/dashboards/canonical/js/catalog-france');

const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const reply = (body, ok = true) => ({ ok, json: async () => body });
const state = { enabled: false, excluded_sku_ids: [], skus: [{ id: 'a', label: 'Noir' }, { id: 'b', label: 'Bleu' }] };

function node(tag) {
  const listeners = {};
  return {
    tag, children: [], attributes: {}, textContent: '', disabled: false, checked: false,
    appendChild(child) { this.children.push(child); return child; },
    insertBefore(child) { this.children.unshift(child); return child; },
    replaceChildren(...next) { this.children = next; },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, fn) { listeners[name] = fn; },
    click() { if (this.type === 'checkbox') this.checked = !this.checked; (listeners.change || listeners.click)(); },
    all() { return this.children.flatMap(child => [child, ...child.all()]); },
    querySelector() { return null; },
    querySelectorAll() { return this.all().filter(child => child.tag === 'input' || child.tag === 'button'); },
  };
}

async function mount(fetchFn) {
  const doc = { createElement: node };
  const panel = node('div');
  await attach({ doc, panel, productRef: 'KPR-1', fetchFn });
  const section = panel.children[0];
  return {
    box: () => section.all().find(child => child.tag === 'input'),
    chips: () => section.all().filter(child => child.tag === 'button'),
    text: () => section.all().map(child => child.textContent).join(' '),
  };
}

test('éteint par défaut, puis autorise et exclut une variante', async () => {
  const fetchFn = jest.fn(async (url, options) => reply(options.method
    ? JSON.parse(options.body) : state));
  const section = await mount(fetchFn);
  expect(section.box().checked).toBe(false);
  expect(section.chips()).toHaveLength(0);

  section.box().click();
  await flush();
  expect(section.chips()).toHaveLength(2);

  section.chips()[1].click();
  await flush();
  expect(JSON.parse(fetchFn.mock.calls.at(-1)[1].body)).toEqual({ enabled: true, excluded_sku_ids: ['b'] });
});

test('un refus serveur laisse l’état confirmé et affiche le motif', async () => {
  const section = await mount(jest.fn(async (url, options) => options.method
    ? reply({ error: 'Refusé' }, false) : reply(state)));
  section.box().click();
  await flush();
  expect(section.box().checked).toBe(false);
  expect(section.text()).toContain('Refusé');
});
