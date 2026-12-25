/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../../scripts/lib/projections');
const { writeProjection } = require('../../scripts/lib/write-projection');
const preflight = require('../../scripts/pr-preflight');

const ROOT = path.resolve(__dirname, '../..');

test('ordre topologique : chaque projection suit celles qu’elle lit ; cycle ou inconnue refusés', () => {
  const ids = P.orderProjections().map(p => p.id);
  for (const p of P.PROJECTIONS) for (const dep of p.reads) expect(ids.indexOf(dep)).toBeLessThan(ids.indexOf(p.id));
  expect(() => P.orderProjections([{ id: 'a', reads: ['b'] }, { id: 'b', reads: ['a'] }])).toThrow('circulaire');
  expect(() => P.orderProjections([{ id: 'a', reads: ['z'] }])).toThrow('inconnue');
});

test('les projections restaurées par la CI sont toutes préparées ; jamais de --save ; générateurs classés', () => {
  expect(P.OUTPUTS).toEqual(expect.arrayContaining([...preflight.CI_RESTORED_PROJECTIONS]));
  expect(P.PROJECTIONS.flatMap(p => p.argv)).not.toContain('--save');
  expect(P.OUTPUTS.filter(f => /baseline/i.test(f))).toEqual([]);
  const known = new Set([...P.PROJECTIONS.map(p => p.argv[0].replace('run-security-360', 'gen-security-360')), ...Object.keys(P.EXCLUDED)]);
  const generators = fs.readdirSync(path.join(ROOT, 'scripts')).filter(f => /^(?:gen|generate)-.*\.js$|-gen\.js$/.test(f)).map(f => 'scripts/' + f);
  expect(generators.filter(f => !known.has(f))).toEqual([]); // un nouveau générateur doit être classé
});

test('écriture idempotente : seule la date change, rien n’est réécrit ; contenu utile, tout est écrit', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kmc-proj-')), 'x.json');
  const text = (date, v) => `{\n  "generatedAt": "${date}",\n  "v": ${v}\n}`;
  expect(writeProjection([file, text('2026-01-01T00:00:00.000Z', 1)])).toBe(true);
  const before = fs.statSync(file, { bigint: true });
  expect(writeProjection([file, text('2026-02-02T00:00:00.000Z', 1)])).toBe(false);
  expect(fs.statSync(file, { bigint: true }).ctimeNs).toBe(before.ctimeNs);
  expect(writeProjection([file, text('2026-02-02T00:00:00.000Z', 2)])).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toContain('2026-02-02');
  fs.rmSync(path.dirname(file), { recursive: true });
});

test('projection obsolète signalée ; mutation hors projections refusée', () => {
  const states = after => { const s = [new Map(), new Map(after)]; return () => s.shift(); };
  const ran = [];
  expect(preflight.prepareProjections({ changes: states([['docs/FEATURE_360.json', 'x']]), execute: plan => ran.push(...plan) })).toEqual(['docs/FEATURE_360.json']);
  expect(ran).toHaveLength(P.PROJECTIONS.length);
  expect(() => preflight.prepareProjections({ changes: states([['services/a.js', 'x']]), execute: () => {} })).toThrow('services/a.js');
});

test('certifications : la configuration partagée ne diffère que par la recherche des fichiers', () => {
  const strip = ({ roots, testMatch, ...rest }) => rest;
  expect(strip(require('../../jest.unit.config'))).toEqual(strip(require('../../jest.config')));
});
