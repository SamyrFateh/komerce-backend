'use strict';
/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration hub-v1-runner-market-stop-postgres.test.js
 * @brief Runner Hub V1 : --market CM/YT reste isolé ; --stop-after ne prononce jamais 13/13.
 */
const db = require('../../db');
const runner = require('../../scripts/recette/hub-v1-certification-runner');

jest.setTimeout(240000);
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;
const argv = (...a) => [process.argv[0], 'runner', ...a];

describeDb('runner Hub V1 — marché et arrêt à l’étape N', () => {
  afterAll(async () => { await db.pool.end().catch(() => {}); });

  test('--stop-after=2 : fixture prête, verdict partiel, jamais 13/13', async () => {
    const run = runner.newRun8();
    const report = await runner.runCertification({ db, run, argv: argv('--stop-after=2') });
    expect(report.verdict).toBe('PARTIAL_STOP_AFTER_STEP_PASS');
    expect(report.steps.map((s) => s.status)).toEqual(['PASS', 'PASS']);
    expect(report.checks.all_13_steps_pass).toBe(false);
    const approved = await db.query(`SELECT a.supplier_id, a.product_sku_id, o.normalized, o.principal_ref
      FROM supplier_offer_continuity_approvals a JOIN sourcing_observations o ON o.observation_id=a.observation_id
      WHERE a.product_sku_id=ANY($1::uuid[])`, [[report.fixture.skus.A, report.fixture.skus.B]]);
    expect(approved.rows).toHaveLength(2);
    for (const row of approved.rows) {
      expect(row.normalized.supplier_order_identity.payload.supplier_id).toBe(row.supplier_id);
      expect(row.principal_ref).toContain(run);
    }
    const { rows } = await db.query('SELECT count(*)::int AS n FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id WHERE o.reference LIKE $1', [`E2E-HUB-V1-${run}-%`]);
    expect(rows[0].n).toBe(0); // aucune préparation PO : réservée à l'UI
  });

  test.each(['CM', 'YT'])('--market=%s : marché correctement cloisonné, 13 étapes jouées', async (code) => {
    const run = runner.newRun8();
    const report = await runner.runCertification({ db, run, argv: argv(`--market=${code}`) });
    expect(report.market).toBe(code);
    expect(report.steps.map((s) => [s.status, s.error || null])).toEqual(Array(13).fill(['PASS', null]));
    expect(report.verdict).toBe('PASS_EPHEMERAL_13_STEPS');
    expect(report.staging_go).toBe(false);
    const { rows } = await db.query("SELECT DISTINCT o.market_id, m.code FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.reference LIKE $1", [`E2E-HUB-V1-${run}-%`]);
    expect(rows.map((r) => r.code)).toEqual([code]);
  });

  test('options invalides refusées', () => {
    expect(() => runner.parseRunOptions(argv('--market=XYZ'))).toThrow('HUB_V1_RUNNER_MARKET_INVALID');
    expect(() => runner.parseRunOptions(argv('--stop-after=13'))).toThrow('HUB_V1_RUNNER_STOP_AFTER_INVALID');
    expect(runner.parseRunOptions(argv())).toEqual({ market: 'KM', stopAfter: null });
  });
});
