'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

const cp = require('child_process');
const {
  norm,
  isBackendFile,
  isMigrationFile,
  isLiveSchemaFile,
  isDbRebuildFile,
  isDirectApiRuntimeFile,
  headerTouchesDb,
  headerFeedsApi,
  classifyRuntimeProof,
  isBoutiqueCssSource,
  isBoutiqueJsSource,
  isBoutiqueHtml,
  isBoutiqueUnitTest,
  isBoutiquePackageFile,
  isBoutiqueRelevant,
  isBusinessManifestSource,
  isGovernanceFile,
  classify,
  diffFiles,
} = require('../../scripts/pr-enforcement-scope');

describe('PR enforcement scope — backend + migrations + Boutique + governance', () => {
  test('normalise les chemins Windows', () => {
    expect(norm('services\\orders.js')).toBe('services/orders.js');
  });

  test.each([
    'server.js',
    'services/orders.js',
    'routes/payments.js',
    'middleware/auth.js',
    'utils/rules.js',
    'validators/order.js',
    'core/domain.js',
    'bootstrap/api-routes.js',
    'db/query.js',
    'tests/unit/wallet.test.js',
    'tests/invariants/money.spec.js',
    'tests/contract/orders.test.js',
    'tests/notifications/send.test.js',
    'tests/integration/orders.test.js',
    'tests/e2e-api/wallet.e2e.test.js',
    'tests/e2e/smoke.js',
    'tests/fixtures/catalog/golden.js',
    'tests/helpers/e2eDbKit.js',
    'tests/governance/map.test.js',
    'tests/e2e.sh',
    'tests/parcelOptimization.test.js',
    'package.json',
    'package-lock.json',
    'jest.config.js',
    'jest.unit.config.js',
  ])('classe %s dans le backend', file => {
    expect(isBackendFile(file)).toBe(true);
  });

  test.each([
    'docs/README.md',
    'docs/doctrine/QUALITY_PYRAMID_DOCTRINE.md',
    '.github/workflows/pr-enforcement.yml',
    'features/infrastructure.feature.js',
    'scripts/pr-enforcement-scope.js',
    'migrations/144_future.sql',
    'public/boutique/css/layout.css',
  ])('ne classe pas %s dans le backend', file => {
    expect(isBackendFile(file)).toBe(false);
  });

  test.each([
    'migrations/144_future.sql',
    'migrations/014c_wallet_foundation.sql',
    'migrations/_superseded/099_old.sql',
  ])('classe %s comme migration SQL', file => {
    expect(isMigrationFile(file)).toBe(true);
  });

  test('reconnaît uniquement le dump live canonique', () => {
    expect(isLiveSchemaFile('docs/db/railway-live-schema.sql')).toBe(true);
    expect(isLiveSchemaFile('docs/db/other-schema.sql')).toBe(false);
  });

  test.each([
    ['public/boutique/css/layout.css', isBoutiqueCssSource],
    ['public/boutique/js/b-cart.js', isBoutiqueJsSource],
    ['public/boutique/index.html', isBoutiqueHtml],
    ['public/boutique/tests/unit/b-cart.test.js', isBoutiqueUnitTest],
    ['public/boutique/package.json', isBoutiquePackageFile],
    ['public/boutique/package-lock.json', isBoutiquePackageFile],
  ])('reconnaît %s comme source Boutique pertinente', (file, predicate) => {
    expect(predicate(file)).toBe(true);
    expect(isBoutiqueRelevant(file)).toBe(true);
  });

  test.each([
    'public/boutique/css/dist/base.css',
    'public/boutique/tests/e2e/authenticated/wallet-payment.spec.js',
    'public/boutique/playwright.config.js',
    'public/boutique/categories/mode-v2.webp',
    'public/boutique/scripts/check-sticky-integrity.js',
  ])('exclut %s du domaine runtime Boutique du Lot 2B', file => {
    expect(isBoutiqueRelevant(file)).toBe(false);
  });

  test('un changement doc-only ne déclenche aucun domaine actif', () => {
    const result = classify([
      'docs/README.md',
      'docs/doctrine/QUALITY_PYRAMID_DOCTRINE.md',
    ]);
    expect(result.backend).toBe(false);
    expect(result.migrations).toBe(false);
    expect(result.boutique).toBe(false);
    expect(result.governance).toBe(false);
    expect(result.schemaDump).toBe(false);
  });

  test('un changement backend déclenche backend ET gouvernance', () => {
    const result = classify([
      'docs/README.md',
      'services/orders.js',
      'tests/unit/orders.test.js',
    ]);
    expect(result.backend).toBe(true);
    expect(result.governance).toBe(true);
    expect(result.migrations).toBe(false);
    expect(result.boutique).toBe(false);
    expect(result.backendFiles).toEqual([
      'services/orders.js',
      'tests/unit/orders.test.js',
    ]);
    expect(result.governanceFiles).toEqual([
      'services/orders.js',
      'tests/unit/orders.test.js',
    ]);
  });

  test('régression AUTH-8a : utils/auth-cookie.js réveille toujours la gouvernance', () => {
    const result = classify(['utils/auth-cookie.js']);
    expect(result.backend).toBe(true);
    expect(result.governance).toBe(true);
    expect(result.backendFiles).toEqual(['utils/auth-cookie.js']);
    expect(result.governanceFiles).toEqual(['utils/auth-cookie.js']);
  });

  test.each([
    'routes/auth.js',
    'services/webauthn-service.js',
    'middleware/auth.js',
    'utils/auth-cookie.js',
    'validators/order.js',
    'core/domain.js',
    'bootstrap/api-routes.js',
    'db/query.js',
    'tests/unit/auth.test.js',
    'package.json',
    'package-lock.json',
    'server.js',
  ])('tout fichier backend %s est aussi governance-relevant', file => {
    expect(isBackendFile(file)).toBe(true);
    expect(isGovernanceFile(file)).toBe(true);
  });

  test.each([
    'features/auth-passkey.feature.js',
    'public/boutique/features/auth-passkey.feature.js',
    'public/dashboards/features/admin-dashboard.feature.js',
    'public/features/platform.feature.js',
    'docs/doctrine/FEATURE_DOCTRINE.md',
    'docs/doctrine/APP_FEATURE_REGISTRY.md',
  ])('source Business Graph %s réveille toujours la gouvernance', file => {
    expect(isBusinessManifestSource(file)).toBe(true);
    expect(isGovernanceFile(file)).toBe(true);
    const result = classify([file]);
    expect(result.governance).toBe(true);
    expect(result.governanceFiles).toEqual([file]);
  });

  test('régression AUTH-3 : un manifest Boutique ne peut plus passer avec Governance skipped', () => {
    const result = classify(['public/boutique/features/auth-passkey.feature.js']);
    expect(result.backend).toBe(false);
    expect(result.boutique).toBe(false);
    expect(result.governance).toBe(true);
    expect(result.governanceFiles).toEqual(['public/boutique/features/auth-passkey.feature.js']);
  });

  test('une modification de test integration/e2e backend réveille backend et gouvernance', () => {
    const result = classify([
      'tests/integration/orders.test.js',
      'tests/e2e-api/wallet.e2e.test.js',
      'tests/fixtures/catalog/golden.js',
    ]);
    expect(result.backend).toBe(true);
    expect(result.governance).toBe(true);
    expect(result.backendFiles).toEqual([
      'tests/e2e-api/wallet.e2e.test.js',
      'tests/fixtures/catalog/golden.js',
      'tests/integration/orders.test.js',
    ]);
  });

  test('diffFiles ne filtre aucun statut Git — les suppressions restent visibles', () => {
    const spawn = jest.spyOn(cp, 'spawnSync').mockReturnValue({
      status: 0,
      stdout: 'services/deleted.js\ntests/integration/deleted.test.js\n',
      stderr: '',
    });

    try {
      expect(diffFiles('base-sha', 'head-sha')).toEqual([
        'services/deleted.js',
        'tests/integration/deleted.test.js',
      ]);
      expect(spawn).toHaveBeenCalledWith(
        'git',
        ['diff', '--no-renames', '--name-only', 'base-sha', 'head-sha'],
        { encoding: 'utf8' }
      );
    } finally {
      spawn.mockRestore();
    }
  });

  test('une nouvelle migration déclenche migrations sans prétendre que le dump a changé', () => {
    const result = classify(['migrations/144_future.sql']);
    expect(result.backend).toBe(false);
    expect(result.migrations).toBe(true);
    expect(result.boutique).toBe(false);
    expect(result.schemaDump).toBe(false);
    expect(result.migrationFiles).toEqual(['migrations/144_future.sql']);
  });

  test('un changement du dump déclenche migrations et le sous-gate resurrection', () => {
    const result = classify(['docs/db/railway-live-schema.sql']);
    expect(result.migrations).toBe(true);
    expect(result.schemaDump).toBe(true);
    expect(result.migrationFiles).toEqual([]);
  });

  test('scope lourd: une PR gouvernance/test unitaire ne déclenche ni DB, ni intégration, ni E2E API', () => {
    const result = classifyRuntimeProof([
      'AGENTS.md',
      '.github/workflows/pr-enforcement.yml',
      'scripts/pr-preflight.js',
      'tests/unit/pr-preflight.test.js',
    ], { readSource: () => null });

    expect(result).toEqual({
      dbRebuildRequired: false,
      integrationRequired: false,
      e2eApiRequired: false,
    });
  });

  test('scope lourd: une migration reconstruit la DB et rejoue les intégrations, sans inventer un E2E API', () => {
    const result = classifyRuntimeProof(['migrations/999_test.sql'], { readSource: () => null });
    expect(result.dbRebuildRequired).toBe(true);
    expect(result.integrationRequired).toBe(true);
    expect(result.e2eApiRequired).toBe(false);
    expect(isDbRebuildFile('migrations/999_test.sql')).toBe(true);
  });

  test('scope lourd: les headers DB déclenchent uniquement la preuve intégration nécessaire', () => {
    const source = `/**
 * @komerce-arch
 * @layer service
 * @db-read products
 * @db-write none
 * @used-by services/other.js
 */`;
    expect(headerTouchesDb(source)).toBe(true);
    expect(headerFeedsApi(source)).toBe(false);

    const result = classifyRuntimeProof(['services/catalog-reader.js'], {
      readSource: () => source,
    });
    expect(result.dbRebuildRequired).toBe(false);
    expect(result.integrationRequired).toBe(true);
    expect(result.e2eApiRequired).toBe(false);
  });

  test('scope lourd: une route ou un service utilisé par une route déclenche la preuve E2E API', () => {
    expect(isDirectApiRuntimeFile('routes/orders.js')).toBe(true);

    const source = `/**
 * @komerce-arch
 * @layer service
 * @db-read none
 * @db-write none
 * @used-by routes/orders.js
 */`;
    expect(headerFeedsApi(source)).toBe(true);

    const result = classifyRuntimeProof(['services/order-read-model.js'], {
      readSource: () => source,
    });
    expect(result.dbRebuildRequired).toBe(false);
    expect(result.integrationRequired).toBe(false);
    expect(result.e2eApiRequired).toBe(true);
  });

  test('scope lourd sémantique: orchestration interne sans changement SQL ni surface HTTP reste légère', () => {
    const before = {
      'services/catalog-workspace.js': `/**
 * @komerce-arch
 * @layer service
 * @db-read products
 * @db-write none
 * @used-by routes/admin-catalog-workspace.js
 */
async function read() {
  return db.query(\`SELECT id, name FROM products WHERE id = $1\`, [id]);
}
async function prepare() { return catalogEnrichment.enrichAndApply(id); }`,
      'routes/admin-catalog-workspace.js': `
router.post('/approval/:productRef/prepare-fr', guard, async (req, res) => {
  res.status(200).json({ result: await workspace.prepareCandidateFrench(req.params.productRef, req.user) });
});`,
    };
    const after = {
      'services/catalog-workspace.js': `/**
 * @komerce-arch
 * @layer service
 * @db-read products
 * @db-write none
 * @used-by routes/admin-catalog-workspace.js
 */
async function read() {
  return db.query(\`SELECT id, name FROM products WHERE id = $1\`, [id]);
}
async function prepare() { return catalogOverrides.upsertOverrides(db, id, payload); }`,
      'routes/admin-catalog-workspace.js': `
router.post('/approval/:productRef/prepare-fr', guard, async (req, res) => {
  res.status(200).json({ result: await workspace.prepareCandidateFrench(req.params.productRef, req.body || {}, req.user) });
});`,
    };

    const result = classifyRuntimeProof(Object.keys(after), {
      readBefore: file => before[file] || null,
      readAfter: file => after[file] || null,
    });

    expect(result).toEqual({
      dbRebuildRequired: false,
      integrationRequired: false,
      e2eApiRequired: false,
    });
  });

  test('scope lourd sémantique: une requête de lecture modifiée dans un service en lecture seule reste légère', () => {
    const before = `/**
 * @komerce-arch
 * @layer service
 * @db-read products
 * @db-write none
 */
return db.query(\`SELECT id FROM products WHERE id = $1\`, [id]);`;
    const after = `/**
 * @komerce-arch
 * @layer service
 * @db-read products
 * @db-write none
 */
return db.query(\`SELECT id, lifecycle FROM products WHERE id = $1\`, [id]);`;

    const result = classifyRuntimeProof(['services/catalog-reader.js'], {
      readBefore: () => before,
      readAfter: () => after,
    });
    expect(result.integrationRequired).toBe(false);
    expect(result.e2eApiRequired).toBe(false);
  });

  test('scope lourd sémantique: un service écrivain exige toujours la preuve intégration', () => {
    const source = `/**
 * @komerce-arch
 * @layer service
 * @db-read products
 * @db-write products
 */
return db.query(\`UPDATE products SET name = $2 WHERE id = $1\`, [id, name]);`;

    const result = classifyRuntimeProof(['services/catalog-writer.js'], {
      readBefore: () => source,
      readAfter: () => source.replace('name = $2', 'name = $2, updated_at = now()'),
    });
    expect(result.integrationRequired).toBe(true);
  });

  test('scope lourd sémantique: un service qui devient écrivain exige la preuve intégration', () => {
    const before = `/**
 * @komerce-arch
 * @db-read products
 * @db-write none
 */`;
    const after = `/**
 * @komerce-arch
 * @db-read products
 * @db-write products
 */`;
    const result = classifyRuntimeProof(['services/catalog-reader.js'], {
      readBefore: () => before,
      readAfter: () => after,
    });
    expect(result.integrationRequired).toBe(true);
  });

  test('scope lourd sémantique: toucher un test d intégration force la preuve', () => {
    const result = classifyRuntimeProof(['tests/integration/catalog-reader.test.js'], {
      readBefore: () => null,
      readAfter: () => null,
    });
    expect(result.integrationRequired).toBe(true);
  });

  test('scope lourd sémantique: une surface de route modifiée exige E2E API', () => {
    const before = `router.post('/approval/:productRef/prepare-fr', guard, handler);`;
    const after = `router.patch('/approval/:productRef/prepare-fr', guard, handler);`;

    const result = classifyRuntimeProof(['routes/admin-catalog-workspace.js'], {
      readBefore: () => before,
      readAfter: () => after,
    });
    expect(result.integrationRequired).toBe(false);
    expect(result.e2eApiRequired).toBe(true);
  });

  test('un CSS Boutique source déclenche la branche CSS et alimente désormais related-tests (incident 2026-09)', () => {
    const result = classify(['public/boutique/css/layout.css']);
    expect(result.boutique).toBe(true);
    expect(result.boutiqueCss).toBe(true);
    expect(result.boutiqueJs).toBe(false);
    expect(result.boutiqueHtml).toBe(false);
    expect(result.boutiqueUnit).toBe(false);
    expect(result.backend).toBe(false);
    expect(result.governance).toBe(false);
    // Avant fix : boutiqueTestFiles excluait le CSS, donc le --files transmis
    // à run-staged-related-tests.js en CI restait vide sur une PR CSS-only —
    // l'étape "Related Boutique unit tests" tournait pour rien, même une fois
    // le script lui-même capable de reconnaître le CSS comme source.
    expect(result.boutiqueTestFiles).toEqual(['public/boutique/css/layout.css']);
  });

  test('un JS + test Boutique déclenchent related-tests sans embarquer css/dist', () => {
    const result = classify([
      'public/boutique/js/b-cart.js',
      'public/boutique/tests/unit/b-cart.test.js',
      'public/boutique/css/dist/components.css',
    ]);
    expect(result.boutique).toBe(true);
    expect(result.boutiqueJs).toBe(true);
    expect(result.boutiqueUnit).toBe(true);
    expect(result.boutiqueTestFiles).toEqual([
      'public/boutique/js/b-cart.js',
      'public/boutique/tests/unit/b-cart.test.js',
    ]);
    expect(result.boutiqueFiles).not.toContain('public/boutique/css/dist/components.css');
  });

  test('déduplique et trie le diff avant classification', () => {
    const result = classify(['services/z.js', 'services/a.js', 'services/z.js']);
    expect(result.changedFiles).toEqual(['services/a.js', 'services/z.js']);
    expect(result.backendFiles).toEqual(['services/a.js', 'services/z.js']);
    expect(result.governanceFiles).toEqual(['services/a.js', 'services/z.js']);
  });
});

describe('scope dashboard — gate Playwright officiel', () => {
  const { classify } = require('../../scripts/pr-enforcement-scope');
  test.each([
    'playwright.config.js',
    'tests/e2e/live-ops-shell.spec.js',
    'tests/e2e/purchasing-workspace.spec.js',
    'tests/e2e/import-runtime-source-registry.spec.js',
  ])('%s déclenche le job dashboard', file => {
    expect(classify([file]).dashboard).toBe(true);
  });

  test('les specs boutique historiques ne déclenchent pas le job dashboard', () => {
    expect(classify(['tests/e2e/search.spec.js']).dashboard).toBe(false);
  });
});

describe('HTTP read-only RCT1 — conservative DB-cost boundary', () => {
  const files = [
    'routes/admin-dashboard-market.js',
    'services/dashboard-rct1-orders.js',
    'tests/unit/admin-dashboard-market.test.js',
    'tests/unit/dashboard-rct1-orders.test.js',
  ];
  const previous = '/**\n * @db-write none\n */\nrouter.get("/orders", auth, handler);\n';
  const inserted = '\n// Consultation fictive protégée.\nrouter.get(\n  \'/orders/rct1\',\n  auth,\n  async (req, res) => { res.json({ orders: [] }); }\n);\n';
  const current = previous + inserted;
  const service = '/**\n * @db-read orders\n * @db-write none\n */\nmodule.exports = {}';
  const classifyWith = (changed, after = current, before = previous, serviceAfter = service) =>
    classifyRuntimeProof(changed, {
      readBefore: file => file === 'routes/admin-dashboard-market.js' ? before : null,
      readAfter: file => file === 'routes/admin-dashboard-market.js' ? after : file === 'services/dashboard-rct1-orders.js' ? serviceAfter : null,
    });

  test('isolated additive GET with two unit proofs avoids DB E2E', () => {
    const result = classifyWith(files);
    expect(result).toMatchObject({ dbRebuildRequired: false, integrationRequired: false, e2eApiRequired: false });
  });

  test('missing HTTP proof stays E2E required', () => {
    expect(classifyWith(files.filter(x => x !== 'tests/unit/admin-dashboard-market.test.js')).e2eApiRequired).toBe(true);
  });

  test('other route edits remain E2E required even with proof', () => {
    expect(classifyWith(files, current.replace('auth, handler', 'changedGuard, handler')).e2eApiRequired).toBe(true);
  });

  test('a writing service cannot use read-only shortcut', () => {
    expect(classifyWith(files, current, previous, '/** @db-write orders */').e2eApiRequired).toBe(true);
  });

  test('a separate mutation route remains E2E required', () => {
    expect(classifyWith(files, current + '\nrouter.post("/orders/mutate", action);').e2eApiRequired).toBe(true);
  });
});

describe('CI unit coverage blast radius — executable backend sources only', () => {
  test.each([
    'routes/README.md',
    'services/docs/contract.json',
    'middleware/fixtures/response.txt',
    'db/README.md',
    'bootstrap/diagrams/flow.svg',
  ])('non-executable %s does not trigger 13k global unit coverage', file => {
    const result = classify([file]);
    expect(result.backendSource).toBe(false);
  });

  test.each([
    'routes/admin-dashboard-market.js',
    'services/dashboard-rct1-orders.js',
    'middleware/auth.cjs',
    'validators/schema.mjs',
    'utils/math.ts',
    'core/loader.js',
    'bootstrap/api-routes.js',
    'db/connection.js',
    'jest.unit.config.js',
  ])('executable %s continues to require global coverage unless prior proof reusable', file => {
    expect(classify([file]).backendSource).toBe(true);
  });
});


describe('narrow D1 recette scope — no runtime or general test exemption',()=>{
 const {recetteRawDiffEligible,recetteWorkflowTriggerOnly}=require('../../scripts/pr-enforcement-scope');
 const script='scripts/recette/v44-dashboard-d1-consolidated.js';
 const test='tests/unit/v44-d1-resume-checkpoint.test.js';
 const workflow='.github/workflows/staging-v44-dashboard-d1-consolidated.yml';
 const proof={recetteRawEligible:true,readBefore:()=> 'old',readAfter:()=> 'new'};
 it('keeps governance but targets the exact existing recipe contract',()=>{
  const scope=classify([script,test],proof);
  expect(scope.recetteProofOnly).toBe(true);
  expect(scope.recetteProofTests).toEqual([test]);
  expect(scope.backend).toBe(false);expect(scope.governance).toBe(true);
  expect(scope.dbRebuildRequired).toBe(false);
  expect(classify([script],proof).recetteProofTests).toEqual([test]);
 });
 it.each(['services/orders.js','routes/auth.js','migrations/999_x.sql','tests/unit/orders.test.js','package.json','scripts/recette/unknown.js','.github/workflows/pr-enforcement.yml','.github/workflows/staging-v44-d1-exact-relay-provision.yml'])('rejects mixed or unreviewed path %s',(file)=>{
  const scope=classify([script,test,file],proof);
  expect(scope.recetteProofOnly).toBe(false);
  expect(scope.backend).toBe(true);
 });
 it('requires actual git proof and intact test at both trees',()=>{
  expect(classify([script,test]).recetteProofOnly).toBe(false);
  expect(classify([script],{...proof,readAfter:f=>f===test?null:'new'}).recetteProofOnly).toBe(false);
  const raw=':100644 100644 abc def M\0'+script+'\0';
  expect(recetteRawDiffEligible(raw,[script])).toBe(true);
  for(const record of [
    ':100644 100644 abc def R100',':100644 000000 abc 000 D',
    ':000000 100644 000 def A',':100644 100755 abc def M',':100644 120000 abc def T'
  ])expect(recetteRawDiffEligible(record+'\0'+script+'\0',[script])).toBe(false);
  expect(recetteRawDiffEligible(raw,[script,test])).toBe(false);
 });
 it('workflow only permits exact title changes, not jobs, secrets, guard or permission changes',()=>{
  const before="if: github.actor == github.repository_owner && github.event.issue.title == '[staging-op] old'\npermissions:\n  contents: read\n";
  const after=before.replace('old','new');
  expect(recetteWorkflowTriggerOnly(before,after)).toBe(true);
  expect(recetteWorkflowTriggerOnly(before,after.replace('read','write'))).toBe(false);
  expect(recetteWorkflowTriggerOnly(before,after.replace('github.actor == github.repository_owner && ',''))).toBe(false);
  expect(classify([script,test,workflow],{...proof,readBefore:f=>f===workflow?before:'old',readAfter:f=>f===workflow?after:'new'}).recetteProofOnly).toBe(true);
  expect(classify([script,test,workflow],{...proof,readBefore:f=>f===workflow?before:'old',readAfter:f=>f===workflow?after.replace('read','write'):'new'}).recetteProofOnly).toBe(false);
 });
});
