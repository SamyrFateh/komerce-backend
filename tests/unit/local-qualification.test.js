/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const crypto = require('crypto');
const q = require('../../scripts/lib/local-qualification');
const lp = require('../../scripts/ci-local-proof');

const step = label => ({ label, file: 'node', argv: [] });

test('les suites passent après les contrôles peu coûteux, sans gate perdu', () => {
  const plan = [step('Backend code quality'), step('Related unit tests'), step('Docs history'), step('Tree unchanged (derived artifacts)')];
  expect(q.orderPlan(plan).map(s => s.label)).toEqual(
    ['Backend code quality', 'Docs history', 'Related unit tests', 'Tree unchanged (derived artifacts)']);
});

test('réseau, accord humain, générateurs et libellés inconnus ne sont jamais repris', () => {
  for (const label of ['Npm audit gate', 'Boutique static: audit:gate', 'Architecture graph refresh',
    'Governance projections hydration', 'Route registry hydration', 'Nouveau gate']) {
    expect(q.isResumable(step(label))).toBe(false);
  }
  expect(q.isResumable({ ...step('Docs history'), pendingExit: 3 })).toBe(false);
  expect(q.isResumable(step('Docs history'))).toBe(true);
  expect(q.isResumable(step('Boutique static: check:assets'))).toBe(true);
});

test('le mode admin collecte toutes les anomalies et ne lance aucune suite', () => {
  const ran = [];
  const runPlan = ([s]) => { ran.push(s.label); throw new Error(s.label); };
  const report = q.runAdmin([step('A'), step('Related unit tests'), step('B')], { runPlan, restore: () => {} });
  expect(ran).toEqual(['A', 'B']);
  expect(report).toEqual({ ran: 2, skipped: 1, failures: ['A', 'B'] });
});

describe('admission d’une preuve locale', () => {
  const pair = crypto.generateKeyPairSync('ed25519');
  const pem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const signers = [{ publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }) }];
  const fingerprints = { v: 'c', gates: { preflight: 'f' } };
  const proof = (over = {}) => ({ v: lp.VERSION, level: 'full', head: 'h', base: 'b', tree: 't', fingerprints,
    env: { platform: 'linux', node: '20.1.0' }, steps: [{ label: 'x', status: 'PASS' }], at: new Date().toISOString(), ...over });
  const ctx = { head: 'h', base: 'b', tree: 't', fingerprints, signers };
  const verdict = (over, c = ctx) => lp.admit(lp.sign(proof(over), pem), c);

  test('preuve exacte admissible', () => expect(verdict({}).admissible).toBe(true));

  test.each([
    ['autre-candidat', { head: 'z' }],
    ['autre-candidat', { tree: 'z' }],
    ['autre-base', { base: 'z' }],
    ['contrat-de-preuve-incompatible', { level: 'quick' }],
    ['preuve-obsolete', { at: '2000-01-01T00:00:00Z' }],
    ['input-fingerprint-changed', { fingerprints: { v: 'c', gates: { preflight: 'z' } } }],
    ['qualification-incomplete', { steps: [{ label: 'x', status: 'PENDING' }] }],
    ['node-incompatible:22.0.0', { env: { platform: 'linux', node: '22.0.0' } }],
    ['plateforme-incompatible:win32', { env: { platform: 'win32', node: '20.1.0' } }],
  ])('refus %s', (reason, over) => expect(verdict(over)).toMatchObject({ admissible: false, reason }));

  test('corrompue, signataire inconnu, absente ou dupliquée : refus', () => {
    const box = lp.sign(proof(), pem);
    expect(lp.admit({ ...box, body: box.body.replace('PASS', 'FAIL') }, ctx).reason).toBe('signature-invalide');
    expect(lp.admit(box, { ...ctx, signers: [] }).reason).toBe('signataire-non-autorise');
    const block = `<!-- KOMERCE_LOCAL_PROOF ${Buffer.from(JSON.stringify(box)).toString('base64')} -->`;
    expect(lp.parseBlock(block)).toEqual(box);
    expect(lp.parseBlock(block + block)).toBeNull();
    expect(lp.admit(null, ctx).admissible).toBe(false);
    expect(lp.admit(box, { ...ctx, lastFailure: true }).reason).toBe('echec-github-plus-recent');
  });
});
