#!/usr/bin/env node
/**
 * @komerce-arch
 * @role          pre-pr-fail-fast-orchestrator
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        git diff versus base branch, existing canonical governance gates, .github/workflows/pr-enforcement.yml (parité)
 * @outputs       fail-fast preflight verdict before opening or updating a PR — rejoue tout gate CI reproductible localement ; tampon pre-push sur HEAD quand vert
 * @depends       scripts/pr-enforcement-scope.js, scripts/lib/preflight-stamp.js, scripts/setup-hooks-runner.js, npm scripts declared in package.json
 * @used-by       AGENTS.md, developers and coding agents before PR creation
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      carte_first, feature_first, debt_zero, green_before_pr, reuse_existing_gates
 * @impact-areas  governance, ci, developer-workflow
 * @version       2026-10-v2
 */
'use strict';

const cp = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { classifyDiff } = require('./pr-enforcement-scope');
const stamp = require('./lib/preflight-stamp');
const qualification = require('./lib/local-qualification');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function argValue(flag, fallback = null) {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}

function has(flag) {
  return args.includes(flag);
}

function git(argsList) {
  const r = cp.spawnSync('git', argsList, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error((r.stderr || r.stdout || `git ${argsList.join(' ')} failed`).trim());
  }
  return String(r.stdout || '').trim();
}

function resolveBase(rawBase = 'origin/main') {
  try {
    return git(['rev-parse', rawBase]);
  } catch {
    throw new Error(
      `Base "${rawBase}" introuvable. Exécuter "git fetch origin main" puis relancer npm run pr:preflight.`
    );
  }
}

function command(label, file, argv, options = {}) {
  return { label, file, argv, ...options };
}

function npmRun(label, script, extra = []) {
  return command(label, npmBin, ['run', script, ...(extra.length ? ['--', ...extra] : [])]);
}

function nodeRun(label, script, extra = []) {
  return command(label, process.execPath, [script, ...extra]);
}

const npxBin = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function inProcess(label, fn) {
  return { label, file: '(preflight)', argv: [], fn };
}

// Projections dérivées que la CI régénère puis RESTAURE avant `git diff
// --exit-code` (jobs changes et governance) : elles ne rendent jamais une PR
// rouge. Le preflight applique exactement la même exclusion. Le test de parité
// vérifie que cette liste reste égale aux `git restore` du workflow.
const CI_RESTORED_PROJECTIONS = Object.freeze([
  'docs/_generated/route-registry.json',
  'docs/komerce-arch-header-graph.json',
  'docs/KOMERCE_ARCH_HEADER_GRAPH.md',
  'docs/BUSINESS_FEATURE_GRAPH.json',
  'docs/BUSINESS_FEATURE_GRAPH.md',
  'docs/O6_INVENTORY.md',
  'docs/FEATURE_360.json',
  'docs/FEATURE_360.md',
  'docs/AGENT_REMEDIATION_INDEX.json',
]);

// Étapes de la CI volontairement non rejouées en local, avec leur raison.
// Toute autre commande de la CI doit être rejouée par le preflight : le test de
// parité (tests/unit/pr-preflight-ci-parity.test.js) échoue sinon.
const CI_ONLY = Object.freeze({
  'pr:preflight': 'Le préflight s’exécute lui-même comme job CI obligatoire sur le SHA exact de la PR : pas de récursion ni de gate omis.',
  'scripts/pr-governance-check.js': 'lit le corps de PR via l’API GitHub : n’existe qu’après ouverture de la PR',
  'scripts/pr-enforcement-scope.js': 'classification du diff : réutilisée en processus par le preflight (classifyDiff)',
  'scripts/ci-unit-repair-scope.js': 'optimisation CI des pushes de réparation de tests (saute les jobs lourds) : aucun gate à rejouer',
  'scripts/ci-verdict-guard.js': 'agrège les résultats de jobs CI du run (fraîcheur de tête, preuves réutilisées) : n’existe que dans le job verdict',
  'scripts/ci-gate-reuse.js': 'réutilise uniquement des preuves de jobs CI verts selon le delta entre HEAD successifs et les métadonnées GitHub Actions',
  'scripts/ci-rebase-no-impact.js': 'preuve CI de synchronisation sans impact : dépend du dernier workflow PR vert, de ses jobs et des SHA avant/après update',
  'test:unit:coverage': 'suite complète + seuil global (~6 min) : en local, tests liés, et suite complète forcée dès qu’une migration change',
  'scripts/ci-db-bootstrap.js': 'exige un PostgreSQL reconstruit (job from-scratch)',
  'scripts/integration-impact-scope.js': 'calcule le rayon integration du job from-scratch ; la preuve s’exécute en CI sur la DB éphémère',
  'scripts/run-integration-tests.js': 'runner des preuves integration sur PostgreSQL éphémère (job from-scratch)',
  'test:integration': 'exige un PostgreSQL reconstruit (job from-scratch)',
  'tests/integration/economic-cost-center-api-postgres.test.js': 'preuve HTTP/PostgreSQL ECO dédiée, exige une base PostgreSQL jetable recréée par le job from-scratch et ECO_DISPOSABLE_PG_PROOF=1 ; jamais sur une base partagée',
  'scripts/e2e-impact-scope.js': 'exige un PostgreSQL reconstruit (job from-scratch)',
  'scripts/run-e2e-feature-tests.js': 'exige un PostgreSQL reconstruit (job from-scratch)',
  'test:e2e:features': 'exige un PostgreSQL reconstruit (job from-scratch)',
  'test:e2e:dashboards': 'exige Chromium (installé dans le job dashboard) ; rejouable en local après `npm run test:e2e:dashboards:install`',
  'test:e2e:dashboards:install': 'installe Chromium dans le runner du job dashboard',
});

function list(value) {
  return Array.isArray(value) ? value : [];
}

function trackedChanges() {
  // Même périmètre que `git diff --exit-code` en CI : fichiers suivis seulement.
  const names = git(['diff', '--name-only', 'HEAD']).split('\n').filter(Boolean);
  const state = new Map();
  for (const name of names) {
    let digest = 'deleted';
    try {
      digest = git(['hash-object', '--', name]);
    } catch {
      digest = 'deleted';
    }
    state.set(name, digest);
  }
  return state;
}

function assertTreeUnchanged(before) {
  const after = trackedChanges();
  const mutated = [];
  const restored = [];
  for (const [name, digest] of after) {
    if (before.get(name) === digest) continue;
    if (CI_RESTORED_PROJECTIONS.includes(name)) {
      if (!before.has(name)) {
        git(['checkout', '--', name]);
        restored.push(name);
      }
      continue;
    }
    mutated.push(name);
  }
  for (const name of before.keys()) {
    if (!after.has(name) && !CI_RESTORED_PROJECTIONS.includes(name)) mutated.push(name);
  }
  if (restored.length) {
    console.log(`  projections CI régénérées puis restaurées : ${restored.join(', ')}`);
  }
  if (mutated.length) {
    throw new Error(
      `un gate a modifié des fichiers suivis (la CI échouerait sur "git diff --exit-code") : ${mutated.join(', ')}. ` +
      'Régénérer et committer ces artefacts dérivés, puis relancer.'
    );
  }
}

function assertFullHistory() {
  if (git(['rev-parse', '--is-shallow-repository']) === 'true') {
    throw new Error(
      'historique git superficiel : les gates de migration exigent l’historique complet, comme la CI. ' +
      'Exécuter "git fetch --unshallow origin" puis relancer.'
    );
  }
}

function buildPlan(scope, baseSha, headSha = 'HEAD', options = {}) {
  const before = options.treeSnapshot || null;
  const quick = options.quick === true;
  const plan = [
    npmRun('Feature registry', 'feature:registry'),
    npmRun('Feature card schema', 'gate:schema'),
    npmRun('Touched files ownership', 'gate:touched-files', ['--base', baseSha]),
    npmRun('Docs history', 'gate:docs-lint'),
    nodeRun('Impact suppression hygiene', 'scripts/impact-suppression-check.js'),
    nodeRun('Test execution headers', 'scripts/test-header-check.js', ['--strict']),
    // Parité CI (job changes) : registre de routes hydraté avant l'audit.
    nodeRun('Route registry hydration', 'scripts/gen-route-registry.js'),
    npmRun('Feature audit', 'gate:feature-audit'),
    // Accord humain Debt Zero : il ne peut porter que sur un SHA publié (PR). En local,
    // exit 3 = « vert sauf accord » : le reste du plan continue, la CI reste bloquante.
    { ...nodeRun('Debt Zero', 'scripts/debt-zero-gate.js', ['--base', baseSha, '--head', headSha, '--local']), pendingExit: 3 },
  ];

  // This exact proof-only scope has no runtime changes. The same targeted
  // contract runs both before publication and inside the mandatory CI preflight.
  // Never execute the staging recipe itself during PR validation.
  if (scope.recetteProofOnly) {
    const tests=list(scope.recetteProofTests);
    if (!tests.length || scope.backend || scope.dashboard || scope.boutique || scope.migrations || !scope.governance) throw new Error('invalid_recette_proof_scope');
    for (const file of list(scope.changedFiles).filter(f=>f.startsWith('scripts/recette/') && f.endsWith('.js'))) {
      plan.push(command('Recette syntax: '+file, process.execPath, ['--check',file]));
    }
    plan.push(command('Recette targeted contract', npxBin, ['jest','--runTestsByPath',...tests,'--runInBand','--silent']));
  }

  if (scope.cjPilotProofOnly) {
    plan.push(command('CJ pilot report syntax', process.execPath, ['--check', 'scripts/cj-three-real-staging-pilot.js']));
  }

  if (scope.providerProofOnly) {
    plan.push(
      command('Provider proof syntax', process.execPath, ['--check', 'scripts/external-provider-batch-proof.js']),
      command('Provider proof unit contract', npxBin, ['jest', 'tests/unit/external-provider-batch-proof.test.js', '--runInBand', '--silent']),
      nodeRun('Provider offline inventory', 'scripts/external-provider-batch-proof.js', [
        '--mode=inventory', '--providers=all', '--out=artifacts/provider-contract-batch/report.json',
      ])
    );
  }


  // Check le moins coûteux et le plus souvent oublié : avant les audits,
  // reconstructions de graphes et suites unitaires. Aucun nouveau gate.
  if (scope.backend || scope.dashboard || scope.boutique) {
    plan.unshift(nodeRun('Touched tests / completion-at-contact', 'scripts/touched-tests-gate.js', [
      '--base', baseSha, '--strict',
    ]));
  }

  if (scope.backend) {
    // Les migrations rejoignent les fichiers backend : run-staged-related-tests
    // force alors la suite unitaire complète (angle mort n°1), ce qui rejoue en
    // local ce que la couverture CI attrape (ex. collision de numéro).
    const relatedFiles = [...list(scope.backendFiles), ...list(scope.migrationFiles)];
    plan.push(
      npmRun('Npm audit gate', 'audit:gate'),
      npmRun('Backend code quality', 'quality:gate'),
      command('Catalog + sourcing certification invariants', npxBin, [
        'jest',
        'tests/unit/certification-accounting.test.js',
        'tests/unit/catalog-certification.test.js',
        'tests/unit/sourcing-certification.test.js',
        '--runInBand', '--silent',
      ]),
      command('Supplier execution certification invariants', npxBin, [
        'jest',
        'tests/unit/supplier-execution-certification.test.js',
        '--runInBand', '--silent',
      ]),
      nodeRun('Supplier execution certification manifest', 'scripts/check-supplier-execution-certification-manifest.js'),
      nodeRun('Feature invariants — preuve unitaire', 'scripts/feature-invariant-check.js', ['--strict', '--run=unit']),
      npmRun('Backend feature guard', 'feature:check'),
      nodeRun('Contract consumer check', 'scripts/contract-check.js'),
      npmRun('Security 360 freshness and ratchet', 'security:360:check'),
      ...(quick ? [] : [nodeRun('Related unit tests', 'scripts/run-staged-related-tests.js', ['--files', relatedFiles.join(',')])])
    );
  }

  if (scope.golden) {
    plan.push(nodeRun('Golden CDR parity', 'tools/golden-cdr/golden-cdr.js', ['verify']));
  }

  if (scope.migrations) {
    plan.push(
      inProcess('Migration history depth', assertFullHistory),
      nodeRun('Migration immutability', 'scripts/check-migration-immutability.js', ['--base', baseSha, '--head', headSha]),
      nodeRun('Schema freshness', 'scripts/check-schema-freshness.js'),
      nodeRun('Schema intent documentation', 'scripts/check-schema-intent-doc.js', ['--base', baseSha, '--head', headSha])
    );
    if (scope.schemaDump) {
      plan.push(nodeRun('Schema anti-resurrection', 'scripts/check-schema-resurrection.js'));
    }
  }

  // In the narrow recipe lane, the official full preflight and governance job
  // retain all structural graph gates; quick publication need not duplicate them.
  if (scope.governance && !(quick && scope.recetteProofOnly)) {
    plan.push(
      npmRun('Architecture graph refresh', 'arch:gen'),
      nodeRun('Governance projections hydration', 'scripts/ci-refresh-governance-projections.js'),
      nodeRun('Architecture header hygiene', 'scripts/arch-db-check.js'),
      nodeRun('Headers ↔ SQL', 'scripts/arch-header-sql-check.js'),
      nodeRun('Audit logique statique', 'scripts/audit-logic.js', ['--static-only', '--strict', '--base', baseSha]),
      nodeRun('Hub authority gate', 'scripts/hub-authority-gate.js'),
      nodeRun('Feature invariants — runner officiel et cliquet', 'scripts/feature-invariant-check.js', ['--strict']),
      // Déjà exécuté par « Backend feature guard » (npm run feature:check) si backend.
      ...(scope.backend ? [] : [nodeRun('Feature slice guard', 'scripts/feature-guard.js', ['--strict'])]),
      nodeRun('Business graph semantic check', 'scripts/business-graph-gen.js', [
        '--check', '--dash-root', 'public', '--boutique-root', 'public/boutique',
      ]),
      npmRun('Business graph ratchet', 'business-graph:ratchet-check'),
      npmRun('Business graph dependency disposition', 'business-graph:disposition-check'),
      nodeRun('Feature 360 projection check', 'scripts/feature-360-check.js'),
      nodeRun('Agent remediation contract', 'scripts/check-agent-remediation-contract.js'),
      nodeRun('Agent remediation index check', 'scripts/gen-agent-remediation-index.js', ['--check'])
    );
  }

  if (scope.dashboard) {
    plan.push(npmRun('Dashboard 360 structural ratchet', 'dashboards:360:check'));
  }

  if (scope.boutique) {
    plan.push(
      command(quick ? 'Boutique static gates' : 'Boutique fast gates', npmBin, ['--prefix', 'public/boutique', 'run', quick ? 'check:fast:static' : 'check:fast']),
      nodeRun('Boutique global ownership', 'scripts/boutique-ownership-full-check.js', ['--strict']),
      nodeRun('Boutique selector ownership', 'public/boutique/scripts/check-selector-ownership.js'),
      nodeRun('Boutique runtime CSS var ownership', 'public/boutique/scripts/check-runtime-css-var-ownership.js'),
      // Baseline hand-saved (non hydratee par la CI) : sans ce gate, une derive (ex. consommateur
      // d'evenement non declare) restait invisible jusqu'au prochain boutique:360:check manuel.
      nodeRun('Boutique 360 baseline', 'scripts/gen-boutique-360.js', ['--check'])
    );
    if (scope.boutiqueCss) {
      plan.push(
        nodeRun('Boutique CSS vars', 'public/boutique/scripts/check-css-vars.js', ['--strict']),
        nodeRun('Boutique z-index contract', 'public/boutique/scripts/check-zindex-contract.js', ['--strict']),
        nodeRun('Boutique sticky integrity', 'public/boutique/scripts/check-sticky-integrity.js', ['--strict'])
      );
    }
    if (scope.boutiqueJs) {
      plan.push(nodeRun('Sanitization on added front lines', 'scripts/arch-doctrine-sanitize-check.js', [`--diff=${baseSha}`]));
    }
  }

  // Le prévol de publication conserve tous les gates structurels et les tests
  // ciblés ajoutés/modifiés. Les suites larges (y compris migration -> suite
  // complète) restent au preflight intégral officiel sur le SHA publié.
  if (quick && !scope.recetteProofOnly) {
    const directTests = list(scope.changedFiles).filter(f => /^(?:tests\/(?:unit|invariants|contract|notifications)\/|public\/boutique\/tests\/unit\/).+\.(?:test|spec)\.(?:js|cjs|mjs|ts)$/i.test(f));
    if (directTests.length) plan.push(nodeRun('Changed unit tests', 'scripts/run-staged-related-tests.js', ['--files', directTests.join(',')]));
  }

  // Fail-fast inter-scope : en présence de code backend ET gouvernance, les
  // contrôles structurels gouvernance doivent précéder les suites backend.
  // Déplacement du même bloc existant : aucune nouvelle commande ni doublon.
  if (scope.governance && scope.backend) {
    const start = plan.findIndex(step => step.label === 'Architecture graph refresh');
    const end = plan.findIndex(step => step.label === 'Agent remediation index check');
    if (start < 0 || end < start) throw new Error('preflight_governance_plan_incomplete');
    const governanceSteps = plan.splice(start, end - start + 1);
    const afterTouched = plan.findIndex(step => step.label === 'Touched tests / completion-at-contact');
    plan.splice(afterTouched >= 0 ? afterTouched + 1 : 0, 0, ...governanceSteps);
  }

  // Parité CI : chaque job finit par `git diff --exit-code`. Un gate qui
  // réécrit un fichier suivi signale un artefact dérivé non committé.
  plan.push(inProcess('Tree unchanged (derived artifacts)', () => assertTreeUnchanged(before || new Map())));

  return plan;
}

// F09: local, opt-in, same-run only. Never reuse historical PASS records.
const VISUAL_CHAIN = Object.freeze({"check:fast": "npm run check:fast:static && npm run test:unit", "check:fast:static": "npm run quality:gate && npm run check:group-wording && npm run check:html && npm run check:imports && npm run check:body-classes && npm run check:no-injection && npm run check:assets && npm run check:important && npm run check:css-guard && npm run check:css-specificity-guard && npm run check:css-dist-only && npm run check:cache && npm run check:breakpoints && npm run check:visual-lock && npm run audit:arch && npm run audit:arch:live && npm run audit:ownership && npm run audit:modal-ownership && npm run audit:modal-layout && npm run audit:registry && npm run audit:gate && npm run feature:guard:strict", "check:visual-lock": "npm run check:css-vars && npm run check:zindex && npm run check:keyframes && npm run check:sticky && npm run check:inline-scripts", "check:css-vars": "node scripts/check-css-vars.js --strict", "check:zindex": "node scripts/check-zindex-contract.js --strict", "check:sticky": "node scripts/check-sticky-integrity.js --strict"});
const VISUAL_HASHES = Object.freeze({"check-css-vars.js": "41e32a189f4f75922f5acf831d656f2acaf89f219c4ce64c8b24f79084f1ba44", "check-zindex-contract.js": "e6850b11a2c691041341b322bf6b4d0b53afa620b129339598d8976efa8f10f7", "check-sticky-integrity.js": "032e68e0ac4f491b58d6cba9395b176ea980d38a7afcf41288a83cf2843ab4ac"});
function visualSnapshot(root = ROOT) {
  try {
    const boutique = path.join(root, 'public/boutique');
    const pkg = JSON.parse(fs.readFileSync(path.join(boutique, 'package.json'), 'utf8'));
    if (!Object.entries(VISUAL_CHAIN).every(([k,v]) => pkg.scripts[k] === v)) return null;
    // Lifecycle hooks can change inputs or replace the meaning of a command.
    if (Object.keys(pkg.scripts).some(k => /^(pre|post)/.test(k) && k !== 'precommit')) return null;
    const hash = crypto.createHash('sha256');
    function add(file) {
      const st = fs.lstatSync(file);
      if (st.isSymbolicLink()) throw new Error('symlink');
      if (st.isDirectory()) {
        for (const n of fs.readdirSync(file).sort()) add(path.join(file,n));
      } else if (st.isFile()) {
        const bytes = fs.readFileSync(file);
        hash.update(JSON.stringify([path.relative(root,file), bytes.length, crypto.createHash('sha256').update(bytes).digest('hex')]));
      } else throw new Error('unsupported input');
    }
    for (const [name, expected] of Object.entries(VISUAL_HASHES)) {
      const file = path.join(boutique,'scripts',name);
      if (crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== expected) return null;
      add(file);
    }
    for (const name of ['package.json','css','js','governance']) add(path.join(boutique,name));
    return hash.digest('hex');
  } catch { return null; }
}
function visualComposite(step) {
  return step.file === npmBin && ['check:fast','check:fast:static'].some(name =>
    JSON.stringify(step.argv) === JSON.stringify(['--prefix','public/boutique','run',name]));
}
function visualDuplicate(step) {
  return step.file === process.execPath && Object.keys(VISUAL_HASHES).some(name =>
    JSON.stringify(step.argv) === JSON.stringify(['public/boutique/scripts/'+name,'--strict']));
}

// F07 pilot: exact commands only, no hydration, network, human or DB gates.
function boutiqueUnitPilotStep() {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/boutique/package.json'), 'utf8'));
  if (pkg.scripts['test:unit'] !== 'jest tests/unit --runInBand' ||
      ['pretest:unit', 'posttest:unit'].some(name => Object.hasOwn(pkg.scripts, name))) {
    throw new Error('F07: Boutique unit command or lifecycle changed');
  }
  return { ...nodeRun('Boutique unit tests (experimental, no cache)',
    'node_modules/jest/bin/jest.js',
    ['--config', 'jest.config.js', 'tests/unit', '--runInBand', '--no-cache', '--ci']), cwd: path.join(ROOT, 'public/boutique') };
}
function gateResumeEligible(step) {
  if (step.fn || step.pendingExit !== undefined) return false;
  return (step.file === process.execPath && JSON.stringify(step.argv) === JSON.stringify(['node_modules/jest/bin/jest.js', '--config', 'jest.config.js', 'tests/unit', '--runInBand', '--no-cache', '--ci']) && step.cwd === path.join(ROOT, 'public/boutique')) || visualDuplicate(step) || (step.file === process.execPath && [
    ['scripts/boutique-ownership-full-check.js', '--strict'],
    ['public/boutique/scripts/check-selector-ownership.js'],
    ['public/boutique/scripts/check-runtime-css-var-ownership.js'],
  ].some(argv => JSON.stringify(argv) === JSON.stringify(step.argv)));
}

function createGateResume(engine, context) {
  const key = step => ['preflight-gate-v2', ...context, step.cwd || ROOT, step.file, ...step.argv];
  return {
    lookup(step) { return gateResumeEligible(step) && !!engine.read(key(step)); },
    begin(step) { return gateResumeEligible(step) ? Date.now() : null; },
    pass(step, started) {
      if (started !== null && gateResumeEligible(step)) {
        engine.write(key(step), { success: true, kind: 'preflight-gate-v1' }, Date.now() - started);
      }
    },
    stillValid() { return engine.stillValid(); },
  };
}

function runPlan(plan, dryRun = false, journal = null, options = {}) {
  let visualProof = null;
  const pending = [];
  for (let i = 0; i < plan.length; i += 1) {
    const step = plan[i];
    const started = Date.now();
    const record = status => { if (!dryRun && journal) journal(step, i, status, Date.now() - started); };
    process.stdout.write(`\n[${i + 1}/${plan.length}] ${step.label}\n`);
    if (!dryRun && options.deduplicate && visualProof && visualDuplicate(step) && visualSnapshot() === visualProof) {
      console.log('  COVERED — same-run Boutique composite, unchanged inputs');
      record('COVERED');
      continue;
    }
    if (step.fn) {
      if (!dryRun) {
        try {
          step.fn();
          record('PASS');
        } catch (error) {
          record('FAIL');
          throw new Error(`${step.label} : ${error.message}`);
        }
      }
      continue;
    }
    if (!dryRun && options.resume?.covered?.(step)) {
      console.log('  COVERED — projection déjà régénérée par la préparation de ce passage');
      record('COVERED');
      continue;
    }
    process.stdout.write(`  $ ${step.file} ${step.argv.join(' ')}\n`);
    if (dryRun) continue;
    const isWindowsCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(step.file);
    const npmCli = require('path').join(require('path').dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    const npxCli = require('path').join(require('path').dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
    const isNpm = isWindowsCmd && /^npm\.cmd$/i.test(step.file);
    const isNpx = isWindowsCmd && /^npx\.cmd$/i.test(step.file);
    const executable = isNpm || isNpx ? process.execPath : step.file;
    const argv = isNpm ? [npmCli, ...step.argv]
      : isNpx ? [npxCli, ...step.argv]
      : step.argv;
    if (options.resume && options.resume.lookup(step)) {
      console.log('  REUSED — experimental local PASS');
      record('REUSED');
      continue;
    }
    const resumeBefore = options.resume ? options.resume.begin(step) : null;
    const visualBefore = options.deduplicate && visualComposite(step) ? visualSnapshot() : null;
    const r = cp.spawnSync(executable, argv, {
      cwd: step.cwd || ROOT,
      stdio: 'inherit',
      env: process.env,
    });
    if (r.error) { record('FAIL'); throw r.error; }
    if (step.pendingExit !== undefined && r.status === step.pendingExit) {
      record('PENDING');
      pending.push(step.label);
      continue;
    }
    if (r.status !== 0) {
      record('FAIL');
      throw new Error(`${step.label} a échoué (exit ${r.status}). Corriger avant d'ouvrir/mettre à jour la PR.`);
    }
    if (options.resume) options.resume.pass(step, resumeBefore);
    record('PASS');
    if (visualComposite(step)) visualProof = visualBefore && visualSnapshot() === visualBefore ? visualBefore : null;
  }
  return pending;
}

// Projections que la CI ne restaure pas : le preflight simple exige leur fraîcheur.
const COMMITTED_DERIVED = Object.freeze(['boutique-architecture-live', 'boutique-ownership-live', 'security-360']);

/** Régénère les projections dans l'ordre de leurs dépendances et retourne celles qui diffèrent du commit. */
function prepareProjections({ ids = null, changes = trackedChanges, execute = runPlan } = {}) {
  const { orderProjections } = require('./lib/projections');
  const list = orderProjections().filter(p => !ids || ids.includes(p.id));
  const outputs = new Set(list.flatMap(p => p.outputs));
  const before = changes();
  execute(list.map(p => nodeRun('Prepare ' + p.id, p.argv[0], p.argv.slice(1))));
  const after = changes();
  const unexpected = [...new Set([...before.keys(), ...after.keys()])]
    .filter(name => !outputs.has(name) && before.get(name) !== after.get(name));
  if (unexpected.length) throw new Error('Mutation inattendue pendant la préparation : ' + unexpected.join(', '));
  return [...after.keys()].filter(name => outputs.has(name));
}

// Historical execution journal only. Never used to skip gates or issue stamps.
function createJournal({ baseSha, headSha, quick }) {
  const dir = path.resolve(ROOT, git(['rev-parse', '--git-path', 'komerce-preflight-history']));
  fs.mkdirSync(dir, { recursive: true });
  const run = crypto.randomUUID();
  const fingerprints = require('./ci-input-fingerprint').fingerprintsFromRef(headSha, { base: baseSha });
  return (step, index, status, durationMs) => {
    const record = { version: 1, purpose: 'historical-only', run, baseSha, headSha, quick,
      platform: process.platform, node: process.version, fingerprints, index, label: step.label,
      command: { file: step.file, argv: step.argv },
      status, durationMs, at: new Date().toISOString() };
    const target = path.join(dir, `${run}-${index}.json`);
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(record) + '\n', { flag: 'wx' });
    fs.renameSync(tmp, target);
  };
}

function configureWindowsBash() {
  if (process.platform !== "win32") return;
  const fs = require("fs");
  const candidates = [process.env.ProgramFiles, process.env.ProgramW6432, process.env["ProgramFiles(x86)"]].filter(Boolean).map(p => path.join(p, "Git", "bin", "bash.exe"));
  const bash = candidates.find(p => fs.existsSync(p));
  if (!bash) throw new Error("Git Bash introuvable");
  const result = cp.spawnSync(bash, ["--version"], { encoding: "utf8" });
  if (result.error || result.status !== 0 || !/^GNU bash/m.test(result.stdout || "")) throw new Error("Git Bash invalide");
  const bin = path.dirname(bash);
  const parts = (process.env.PATH || "").split(path.delimiter).filter(p => p.toLowerCase() !== bin.toLowerCase());
  process.env.PATH = [bin, ...parts].join(path.delimiter);
}

function main() {
  if (!has("--dry-run") && !has('--prepare')) configureWindowsBash();
  const baseRef = argValue('--base', process.env.PREFLIGHT_BASE || 'origin/main');
  const headRef = argValue('--head', 'HEAD');
  const baseSha = resolveBase(baseRef);
  const headSha = git(['rev-parse', headRef]);
  const scope = classifyDiff(baseSha, headSha);
  const treeSnapshot = trackedChanges();
  const quick = has('--quick');
  const dryRun = has('--dry-run');
  if (has('--resume-visual-local') && (process.env.CI || headRef !== 'HEAD' || has('--prepare') || dryRun || has('--resume'))) throw new Error('Experimental visual resume requires local HEAD, without other resume or dry-run');
  const heavyOnly = has('--pilot-boutique-unit-only');
  const gateOnly = has('--pilot-gates-only') || heavyOnly;
  if (heavyOnly && (has('--pilot-gates-only') || quick || !scope.boutique)) throw new Error('F07: incompatible Boutique unit pilot scope');
  const gatePilot = has('--resume-gates-local');
  if (gateOnly && !gatePilot) throw new Error('--pilot-gates-only requires --resume-gates-local');
  if (gatePilot && (process.env.CI || headRef !== 'HEAD' || dryRun || has('--prepare') || has('--resume-visual-local') || has('--deduplicate-local'))) throw new Error('F07 requires local HEAD and no conflicting mode');
  const experimental = has('--deduplicate-local') || has('--resume-visual-local') || gatePilot;
  if (has('--deduplicate-local') && (process.env.CI || headRef !== 'HEAD' || has('--prepare'))) throw new Error('Experimental deduplication requires local HEAD qualification');
  if (has('--prepare') && (dryRun || process.env.CI || headRef !== 'HEAD')) throw new Error('--prepare réservé au HEAD local, hors dry-run');
  const qualify = has('--qualify');
  const admin = has('--admin');
  if ((qualify || admin) && (process.env.CI || headRef !== 'HEAD' || dryRun || quick || experimental || has('--prepare') || has('--resume') || (qualify && admin))) {
    throw new Error('--qualify et --admin : HEAD local seulement, sans autre mode');
  }
  if (qualify) qualification.useUtf8Console();
  const prepare = ids => {
    const derived = prepareProjections({ ids });
    if (!derived.length) return;
    console.log('\nPREPARATION — projections régénérées, à relire et committer :\n  - ' + derived.join('\n  - '));
    if (!has('--prepare')) throw new Error('Projections à committer avant qualification ; aucune suite coûteuse exécutée.');
  };
  // --qualify prépare lui-même : il sait reprendre une préparation déjà prouvée.
  if (!dryRun && !process.env.CI && headRef === 'HEAD' && !qualify && (scope.boutique || scope.backend || admin || has('--prepare'))) {
    if (has('--prepare')) require('./gov-headers').insertMissing(ROOT, baseSha);
    prepare(admin || has('--prepare') ? null : COMMITTED_DERIVED);
  }
  if (has('--prepare')) {
    console.log('PREPARATION TERMINÉE — aucune certification.');
    return;
  }
  if (!dryRun && !process.env.CI && headRef === 'HEAD' && trackedChanges().size) {
    throw new Error('Candidat suivi non propre : committer les sources et projections avant qualification.');
  }
  const fullPlan = buildPlan(scope, baseSha, headSha, { treeSnapshot, quick });
  const plan = heavyOnly ? [boutiqueUnitPilotStep()] : gateOnly ? fullPlan.filter(gateResumeEligible) : fullPlan;
  if (gateOnly && !heavyOnly && plan.length !== 6) throw new Error(`F07: expected six eligible gates, found ${plan.length}`);
  if (!dryRun && !gateOnly && !admin) require('./setup-hooks-runner').ensureInstalled();
  const markGreen = () => {
    if (experimental) { console.log('Experimental deduplication: no certification stamp.'); return; }
    const reason = stamp.refusal({ dryRun, headRef, dirtyFiles: treeSnapshot.size });
    if (reason) {
      console.log(`(tampon pre-push non posé : ${reason})`);
      return;
    }
    stamp.assertFinalState({
      expectedSha: headSha,
      actualSha: git(['rev-parse', 'HEAD']),
      trackedDirtyCount: trackedChanges().size,
    });
    (quick ? stamp.writeReady : stamp.writeGreen)({ sha: headSha, gitPath: name => git(['rev-parse', '--git-path', name]) });
  };

  console.log(quick ? '\nKOMERCE — PREVOL RAPIDE AVANT PR (CI COMPLETE REQUISE)' : '\nKOMERCE — PREFLIGHT INTEGRAL');
  console.log(`base: ${baseRef} (${baseSha.slice(0, 8)})`);
  console.log(`head: ${headSha.slice(0, 8)}`);
  console.log(`changed: ${scope.changedFiles.length}`);
  console.log(`scope: backend=${scope.backend} dashboard=${scope.dashboard} boutique=${scope.boutique} migrations=${scope.migrations} governance=${scope.governance}`);

  if (!scope.changedFiles.length) {
    if (experimental) { console.log('EXPERIMENTAL — no certification.'); return; }
    console.log('\n✔ Aucun changement à valider.');
    if (!dryRun) markGreen();
    else console.log('DRY-RUN — plan uniquement, aucune preuve.');
    return;
  }

  if (admin) {
    const report = qualification.runAdmin(plan, { runPlan, restore: () => assertTreeUnchanged(treeSnapshot),
      extra: () => require('./gov-headers').assertNoPlaceholders(ROOT, baseSha) });
    console.log(report.failures.length
      ? `\n✖ ${report.failures.length} anomalie(s) avant tests coûteux :\n  - ${report.failures.join('\n  - ')}`
      : `\n✔ Aucune anomalie administrative (${report.ran} contrôles, ${report.skipped} suite(s) coûteuse(s) non lancée(s)). Aucune certification.`);
    if (report.failures.length) process.exitCode = 1;
    return;
  }
  if (qualify) {
    const pending = qualification.runQualification(plan, {
      root: ROOT, baseSha, headSha, runPlan, gateResumeEligible, boutiqueUnitStep: boutiqueUnitPilotStep,
      visualChain: VISUAL_CHAIN, journal: createJournal({ baseSha, headSha, quick }),
      derived: CI_RESTORED_PROJECTIONS, prepare: () => prepare(null), prepared: require('./lib/projections').PREPARED_STEPS,
    });
    markGreen();
    console.log(pending.length
      ? `\n⚠ QUALIFICATION VERTE SAUF ACCORD HUMAIN — ${pending.join(', ')}.`
      : '\n✔ QUALIFICATION COMPLÈTE VERTE sur le SHA exact.');
    return;
  }

  const previousResume = process.env.KOMERCE_PREFLIGHT_RESUME;
  const previousBase = process.env.KOMERCE_PREFLIGHT_RESUME_BASE;
  let pending;
  try {
    delete process.env.KOMERCE_PREFLIGHT_RESUME;
    if ((has('--resume') || gatePilot) && !dryRun && !process.env.CI && headRef === 'HEAD' && treeSnapshot.size === 0) {
      process.env.KOMERCE_PREFLIGHT_RESUME = '1';
      process.env.KOMERCE_PREFLIGHT_RESUME_BASE = baseSha;
    }
    const journal = !dryRun && !process.env.CI && headRef === 'HEAD' && treeSnapshot.size === 0 ? createJournal({ baseSha, headSha, quick }) : null;
    const gateEngine = gatePilot ? require('./lib/unit-resume').openUnitResume(ROOT, {
      isValid: report => report?.success === true && report.kind === 'preflight-gate-v1',
    }) : null;
    if (gatePilot && !gateEngine) throw new Error('F07: input attestation refused; no qualification gates executed');
    const resume = gateEngine ? createGateResume(gateEngine, [baseSha, headSha, quick]) : has('--resume-visual-local') ? require('./lib-local-visual-resume').createResume({
      dir: path.resolve(ROOT, git(['rev-parse', '--git-path', 'komerce-visual-resume-v1'])),
      context: [baseSha, headSha, quick, ROOT, process.platform, process.arch, process.version,
        require('./lib-local-visual-resume').digest(fs.readFileSync(process.execPath)),
        require('./lib-local-visual-resume').digest(JSON.stringify(Object.entries(process.env).sort()))],
      snapshot: visualSnapshot, eligible: visualDuplicate,
    }) : null;
    pending = runPlan(plan, dryRun, journal, { resume, deduplicate: !resume && has('--deduplicate-local') && !process.env.CI && headRef === 'HEAD' }) || [];
    if (gateEngine && !gateEngine.stillValid()) throw new Error('F07: final input attestation changed; experimental result rejected');
    if (gateEngine) console.log('F07: ' + JSON.stringify(gateEngine.stats));
  } finally {
    if (previousResume === undefined) delete process.env.KOMERCE_PREFLIGHT_RESUME;
    else process.env.KOMERCE_PREFLIGHT_RESUME = previousResume;
    if (previousBase === undefined) delete process.env.KOMERCE_PREFLIGHT_RESUME_BASE;
    else process.env.KOMERCE_PREFLIGHT_RESUME_BASE = previousBase;
  }
  if (dryRun) {
    console.log('DRY-RUN — plan uniquement, aucune preuve.');
    return;
  }
  if (experimental) {
    console.log('EXPERIMENTAL — no certification; pending=' + pending.length);
    return;
  }
  markGreen();
  if (pending.length) {
    console.log(`\n⚠ ${quick ? 'PREVOL RAPIDE' : 'PRE-FLIGHT'} VERT SAUF ACCORD HUMAIN — ${pending.join(', ')}.`);
    console.log('  Publier ce SHA (push + PR) pour examen ; la CI reste bloquée tant que l’accord sur ce SHA exact manque.');
    return;
  }
  console.log(quick ? '\n✔ PREVOL RAPIDE VERT — publication autorisee, CI complete encore obligatoire.' : '\n✔ PRE-FLIGHT VERT — preuve integrale sur le SHA exact.');
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`\n✖ PRE-FLIGHT BLOQUÉ — ${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  CI_ONLY,
  CI_RESTORED_PROJECTIONS,
  assertFullHistory,
  assertTreeUnchanged,
  buildPlan,
  resolveBase,
  runPlan,
  prepareProjections,
  trackedChanges,
  visualSnapshot, visualComposite, visualDuplicate, gateResumeEligible, createGateResume,
};
