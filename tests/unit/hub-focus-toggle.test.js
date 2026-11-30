/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const focus = require('../../public/dashboards/canonical/js/hub-focus-toggle.js');

function fakeDoc() {
  const classes = new Set();
  return { body: { classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)) } } };
}

describe('hub-focus-toggle', () => {
  test('bouton : navigation récupérable quand le plein poste est actif', () => {
    const doc = fakeDoc();
    expect(focus.html(doc)).toContain('⤢ Plein poste');
    doc.body.classList.add(focus.CLASS);
    expect(focus.html(doc)).toContain('↙ Réafficher la navigation');
    expect(focus.html(doc)).toContain('aria-pressed="true"');
  });
  test('plein poste actif au premier montage, bascule déléguée, un seul écouteur par hôte', () => {
    const doc = fakeDoc();
    let click; const button = { setAttribute: jest.fn(), textContent: '' };
    const host = { addEventListener: jest.fn((t, fn) => { click = fn; }), querySelectorAll: () => [button] };
    focus.attach(host, doc); focus.attach(host, doc);
    expect(host.addEventListener).toHaveBeenCalledTimes(1);
    expect(doc.body.classList.contains(focus.CLASS)).toBe(true);
    click({ target: { closest: () => button } });
    expect(doc.body.classList.contains(focus.CLASS)).toBe(false);
    expect(button.textContent).toBe('⤢ Plein poste');
    click({ target: { closest: () => null } });
    expect(doc.body.classList.contains(focus.CLASS)).toBe(false);
  });
});
