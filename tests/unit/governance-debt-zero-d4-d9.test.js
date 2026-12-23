'use strict';
/** @test-kind unit @test-runner jest @test-requires none */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { proveFalsePositive, PROOFS } = require('../../scripts/lib/logic-finding-proofs');
const { scanSource } = require('../../scripts/lib/logic-detectors');

const ROOT = path.resolve(__dirname, '../..');
const read = name => fs.readFileSync(path.join(ROOT, name), 'utf8');
const json = name => JSON.parse(read(name));

describe('D4a — autorité d’écriture', () => {
  test('plus aucune écriture hors propriétaire, plafond à zéro', () => {
    expect(json('governance/writer-not-owner-debt.json').entries).toEqual([]);
    expect(JSON.stringify(json('governance/business-graph-drift-baseline.json')))
      .toMatch(/"WRITER-NOT-OWNER::KNOWN_DEBT":0/);
  });

  test.each([
    ['services/scan-engine.js', 'order_items'],
    ['services/hub-operations.js', 'products'],
    ['services/customs-shipment-service.js', 'order_item_real_cost_allocations'],
    ['services/suppliers/catalog-import-json.js', 'sourcing_candidates'],
    ['services/cost-allocation/canonical-margin-writer.js', 'orders'],
    ['services/simulation-scope-service.js', 'orders'],
    ['services/order-financial-closure-signal.js', 'signals'],
  ])('%s n’écrit plus %s directement', (file, table) => {
    expect(read(file)).not.toMatch(new RegExp(`(?:UPDATE|INSERT INTO|DELETE FROM)\\s+${table}\\b`, 'i'));
  });
});

describe('D4b — un faux positif doit être prouvé par le code', () => {
  test.each(PROOFS.map(p => [p.rule, p.file, p]))('%s %s : la garde existe', (rule, file, proof) => {
    expect(proveFalsePositive({ rule, file }, read)).toBe(proof.reason);
  });

  test.each([
    ['LS-01', 'services/payment-service.js', 'services/payment-service.js', / AND \$\{guard\}/],
    ['LS-06', 'services/payment-paypal.js', 'services/paypal-client.js', /order = await getOrder\(paypalOrderId\)/],
    ['LS-04', 'routes/admin/system.js', 'routes/admin/system.js', /if \(env==='production'\)/],
    ['LS-04', 'services/simulator/cleanup.js', 'routes/simulator.js', /, requireNonProduction\(\)/],
    ['LS-05', 'services/parcel-item-mutation-service.js', 'services/auto-parcel.js', /if \(rowCount !== 1\)/],
    ['LS-04', 'scripts/seed-a8-staging-two-orders.js', 'scripts/seed-a8-staging-two-orders.js', /RAILWAY_ENVIRONMENT !== 'staging'/],
  ])('%s %s : garde retirée, la suspicion réapparaît', (rule, file, guardFile, guard) => {
    const broken = name => (name === guardFile ? read(name).replace(guard, '') : read(name));
    expect(broken(guardFile)).not.toBe(read(guardFile));
    expect(proveFalsePositive({ rule, file }, broken)).toBeNull();
  });

  test('un fichier inconnu ou illisible n’est jamais disculpé', () => {
    expect(proveFalsePositive({ rule: 'LS-04', file: 'routes/nouveau.js' }, read)).toBeNull();
    expect(proveFalsePositive(PROOFS[0], () => { throw new Error('illisible'); })).toBeNull();
  });

  test('réserve FA-08 : le remboursement Stripe reste signalé, sans disculpation', () => {
    const open = scanSource(read('services/refund-service.js'), 'services/refund-service.js');
    expect(open.map(f => f.rule)).toEqual(['LS-06']);
    expect(proveFalsePositive(open[0], read)).toBeNull();
  });
});

describe('D5 — code mort et orphelins', () => {
  const { RULES } = require('../../scripts/code-quality-gate');
  const dead = RULES.find(r => r.id === 'N2-DEAD-CODE');
  const hits = src => dead.check(src, src.split('\n'));

  test('condition sur plusieurs lignes : la garde n’est pas du code mort', () => {
    expect(hits("if (a\n  && b(c)) \n  return 1;\nconst x = 2;")).toEqual([]);
    expect(hits("} else if (\n  a || (b && c)\n)\n  throw new Error('x');\nrun();")).toEqual([]);
    expect(hits('else\n  return 1;\nrun();')).toEqual([]);
  });

  test('un vrai code mort reste détecté', () => {
    expect(hits('return 1;\nrun();')).toHaveLength(1);
    expect(hits("call(a,\n  b);\nthrow new Error('x');\nrun();")).toHaveLength(1);
  });

  test('aucun fichier orphelin dans le registre', () => {
    const out = execFileSync(process.execPath, ['scripts/feature-registry-check.js', '--json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 5e7 });
    expect(JSON.parse(out).warnings.filter(w => w.type === 'ORPHAN')).toEqual([]);
  });
});

describe('D6 — graphe structurel', () => {
  test('zéro lien mort, et chaque cible résolue existe réellement', () => {
    const graph = json('docs/komerce-arch-header-graph.json');
    expect(graph.unresolvedCodeEdges).toEqual([]);
    const missing = graph.nodes.filter(n => n.type === 'repo-file' && !fs.existsSync(path.join(ROOT, n.file)));
    expect(missing).toEqual([]);
  });
});
