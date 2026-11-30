/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const scanner = require('../../public/dashboards/canonical/js/hub-phone-scanner.js');

function fakeHost(markup) {
  const listeners = {};
  const nodes = {
    status: { textContent: '' }, count: { textContent: '' },
  };
  const box = { classList: { toggle: jest.fn() }, querySelector: s => (s.includes('status') ? nodes.status : nodes.count) };
  const input = { value: 'CODE-1', focus: jest.fn(), matches: s => s === '.kmc-hub-scanner-input' };
  const state = { textContent: '' };
  const host = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    querySelectorAll: s => (s === '[data-hub-scanner-state]' ? [state] : []),
    querySelector: s => (s === '.kmc-hub-scanner-last' ? box : s === '.kmc-hub-scanner-input' ? input : null),
  };
  return { host, listeners, input, nodes, state, markup };
}

describe('hub-phone-scanner', () => {
  test('balisage : désactivé par défaut, jamais de mutation, texte échappé', () => {
    const html = scanner.html({ caption: '<b>x</b>' });
    expect(html).toContain('Scanner désactivé — aucun scan reçu.');
    expect(html).toContain('0 scan(s) accepté(s)');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).toContain('data-when="on" hidden');
    expect(scanner.html({ enabled: true })).toContain('data-when="off" hidden');
    expect(scanner.html({ last: { ok: false, message: 'refus' } })).toContain('✕ refus');
  });
  test('scan accepté puis code vide refusé, compteur mis à jour', () => {
    const t = fakeHost();
    const onScan = jest.fn(code => (code ? { ok: true, message: 'ouvert' } : null));
    const handle = scanner.attach(t.host, { onScan });
    t.listeners.keydown({ key: 'Enter', target: t.input, preventDefault: jest.fn() });
    expect(onScan).toHaveBeenCalledWith('CODE-1');
    expect(handle.accepted()).toBe(1);
    expect(t.nodes.count.textContent).toBe('1 scan(s) accepté(s)');
    t.input.value = '';
    onScan.mockReturnValueOnce(null);
    t.listeners.keydown({ key: 'Enter', target: t.input, preventDefault: jest.fn() });
    expect(handle.accepted()).toBe(1);
    expect(t.nodes.status.textContent).toContain('Aucun code reçu');
  });
  test('bascule du scanner', () => {
    const t = fakeHost();
    const onToggle = jest.fn();
    const handle = scanner.attach(t.host, { onToggle });
    const target = { closest: s => (s === '[data-hub-scanner-toggle]' ? {} : null) };
    t.listeners.click({ target });
    expect(handle.isOn()).toBe(true);
    expect(onToggle).toHaveBeenCalledWith(true);
    expect(t.state.textContent).toBe('Prêt à recevoir un scan');
  });
});
