/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const fs = require('fs');
const path = require('path');

const SERVED = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/hub/hub-render.js'), 'utf8');

test('la CSP bloque les attributs on* : hub-render.js n’en porte aucun et délègue l’événement', () => {
  expect(SERVED).not.toMatch(/\son[a-z]+="/);
  expect(SERVED).toContain("document.addEventListener('change'");
});

test.each([
  ['terms', 'deferred', false, { v15DueWrap: false }],
  ['terms', 'immediate', false, { v15DueWrap: true }],
  ['mismatch', '', true, { v23MismatchNote: false }],
  ['method', 'direct', false, { v24Remote: true, v24Direct: false }],
])('délégation %s (%s)', (kind, value, checked, expected) => {
  const source = /document\.addEventListener\('change', e => \{\n {2}const el = e\.target, kind[\s\S]*?\n\}\);/.exec(SERVED)[0];
  let listener;
  const nodes = {};
  const document = {
    addEventListener: (_type, fn) => { listener = fn; },
    getElementById: id => (nodes[id] = nodes[id] || { hidden: null, value: 'x' }),
  };
  new Function('document', source)(document);
  listener({ target: { dataset: { v43Change: kind }, value, checked } });
  for (const [id, hidden] of Object.entries(expected)) expect(nodes[id].hidden).toBe(hidden);
});
