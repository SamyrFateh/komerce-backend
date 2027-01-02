#!/usr/bin/env node
'use strict';

/**
 * Tier 5 local gate: execute uniquement les tests unitaires relies aux fichiers staged.
 *
 * Resolution double :
 *   1. graphe Jest via --findRelatedTests ;
 *   2. fallback exact source <-> test par stem (ex. normalized-product.js -> normalized-product.test.js).
 *
 * Aucune couverture n'est mesuree ici. Les cliquets explicites de couverture restent
 * la responsabilite du gate touched-tests en certification/CI.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);

function argVal(flag) {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : null;
}

function normalize(value) {
  return String(value || '').replace(/\\/g, '/');
}

function stagedFiles() {
  // Suite Boutique complète : même périmètre que `jest tests/unit`.
  if (args.includes('--boutique-unit')) return trackedFiles().filter(file => /^public\/boutique\/tests\/unit\/.+\.test\.js$/.test(file));
  const explicit = argVal('--files');
  if (explicit) return explicit.split(',').map(normalize).map(s => s.trim()).filter(Boolean);

  const result = cp.spawnSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    throw new Error(`git diff staged impossible: ${(result.stderr || '').trim()}`);
  }
  return result.stdout.split(/\r?\n/).map(normalize).map(s => s.trim()).filter(Boolean);
}

function sourceStem(file) {
  return path.basename(file).replace(/\.(js|cjs|mjs|ts)$/i, '').toLowerCase();
}

function testStem(file) {
  return path.basename(file).replace(/\.(test|spec)\.(js|cjs|mjs|ts)$/i, '').toLowerCase();
}

function stemsMatch(sourceFile, testFile) {
  return sourceStem(sourceFile) === testStem(testFile);
}

function isRootSource(file) {
  return /^(server\.js|(?:routes|services|middleware|utils|validators|core|bootstrap|db)\/.+\.(?:js|cjs|mjs|ts))$/i.test(file);
}

// Angle mort n°1 : le graphe require() de Jest ne trace jamais les migrations
// SQL (elles ne sont require()-ees par aucun fichier de test), et pourtant ce
// sont elles qui posent les invariants (NOT NULL, FK...) que des dizaines de
// fixtures a travers tout l'arbre doivent respecter. Impossible de mapper
// "quelle migration casse quelle fixture" finement -> on force la suite
// unitaire backend complete des qu'une migration ou le dump schema bouge,
// plutot que de laisser un faux sentiment de couverture.
function isSchemaOrMigrationChange(file) {
  return /^migrations\/.+\.sql$/i.test(file) || file === 'docs/db/railway-live-schema.sql';
}

// Gardes de schéma : les tests qui énumèrent les migrations ou le dump, seuls à voir une table ou une colonne nouvelle.
const SCHEMA_GUARD = /readdirSync\([^)]*migrations|['"]migrations['"]|railway-live-schema|staging-reset-classification/i;
function schemaGuardTests(tracked, read = file => fs.readFileSync(path.join(ROOT, file), 'utf8')) {
  return tracked.filter(file => isRootUnitTest(file) && SCHEMA_GUARD.test(read(file)));
}

// Pre-commit (`--schema-guards`) : tests liés + gardes. La CI, sans ce drapeau, joue toujours la suite entière.
function runSchemaGuards(workspace, files, tracked) {
  const related = runWorkspace(workspace, files, tracked);
  if (related.failed) return related;
  const guards = schemaGuardTests(tracked);
  console.log(`Gardes de schéma : ${guards.length} fichier(s) de test ; la suite complète reste jouée par la CI.`);
  const result = spawnJest(workspace, ['--config', workspace.config, '--runTestsByPath', ...guards, '--forceExit'], { stdio: 'inherit' });
  if (result.status !== 0) return { ran: true, tests: -1, failed: true, status: result.status || 1 };
  return { ran: true, tests: guards.length, failed: false };
}

function isBoutiqueSource(file) {
  return /^public\/boutique\/(?:js\/.+\.(?:js|cjs|mjs|ts)|css\/(?!dist\/).+\.css)$/i.test(file);
}

function isRootUnitTest(file) {
  return /^(tests\/(?:unit|invariants|contract|notifications)\/.+\.(?:test|spec)\.(?:js|cjs|mjs|ts)|tests\/parcelOptimization\.test\.js)$/i.test(file);
}

function isBoutiqueUnitTest(file) {
  return /^public\/boutique\/tests\/unit\/.+\.(?:test|spec)\.(?:js|cjs|mjs|ts)$/i.test(file);
}

function workspaceSourceFiles(files, isSource) {
  return files.filter(isSource);
}

// Angle mort n°2 : plusieurs tests de "doctrine" ne testent pas un module
// importe mais lisent une source en texte (fs.readFileSync / un helper
// read('routes/xxx.js')) pour asserter sur son contenu litteral. Ce couplage
// est invisible au graphe require() de Jest --findRelatedTests. On rattrape
// ca par une correspondance textuelle : un test est considere lie a un
// fichier stage si son propre code source cite ce chemin litteralement, ou -
// quand le chemin est construit en segments separes (path.join multi-args,
// ex. path.join(CANONICAL_ROOT, 'js', 'app.js')) - si le nom de fichier ET
// tous les segments de dossier non generiques (hors js/ts/src/lib/index)
// apparaissent quelque part dans le fichier.
const GENERIC_PATH_SEGMENTS = new Set(['js', 'ts', 'cjs', 'mjs', 'src', 'lib', 'index']);

function contentReferencesSource(testContent, sourceRelPath) {
  const posix = String(sourceRelPath || '').replace(/\\/g, '/');
  if (!posix) return false;
  if (testContent.includes(posix)) return true;

  const parts = posix.split('/');
  const basename = parts[parts.length - 1];
  if (!basename) return false;
  const escaped = basename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const basenameQuoted = new RegExp(`['"\`]${escaped}['"\`]`).test(testContent);
  if (!basenameQuoted) return false;

  const significantDirs = parts.slice(0, -1).filter(seg => seg && !GENERIC_PATH_SEGMENTS.has(seg.toLowerCase()));
  if (significantDirs.length === 0) return true;
  // Un path.join multi-arguments epelle chaque segment ancetre litteralement
  // (cas ci-dessus) : on exige alors qu'ils apparaissent tous. Mais un
  // parcours relatif a __dirname (path.resolve(__dirname, '../../css')) n'
  // epelle jamais que le dernier segment - exiger tous les ancetres y
  // renverrait toujours false et manquerait ce couplage reel (incident
  // 2026-09, tests de doctrine CSS Boutique). On retient le couplage si tous
  // les segments apparaissent, ou a defaut si le seul segment immediat
  // (dernier avant le nom de fichier) apparait.
  if (significantDirs.every(dir => testContent.includes(dir))) return true;
  const immediateDir = significantDirs[significantDirs.length - 1];
  return testContent.includes(immediateDir);
}

function contentRelatedTests(files, tracked, isUnitTest) {
  if (files.length === 0) return [];
  const candidates = tracked.filter(isUnitTest);
  const matches = [];
  for (const testFile of candidates) {
    const abs = path.resolve(ROOT, testFile);
    let content;
    try {
      content = fs.readFileSync(abs, 'utf8');
    } catch (_e) {
      continue;
    }
    if (files.some(file => contentReferencesSource(content, file))) {
      matches.push(abs);
    }
  }
  return matches;
}

function trackedFiles() {
  const result = cp.spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`git ls-files impossible: ${(result.stderr || '').trim()}`);
  return result.stdout.split(/\r?\n/).map(normalize).filter(Boolean);
}

function jestInvocation(cwd) {
  const script = path.join(cwd, 'node_modules', 'jest', 'bin', 'jest.js');
  if (!fs.existsSync(script)) {
    throw new Error(`Jest absent pour ${cwd}. Installe les dependances du workspace avant de committer.`);
  }
  return { command: process.execPath, prefixArgs: [script] };
}

function spawnJest(workspace, jestArgs, options = {}) {
  const invocation = jestInvocation(workspace.cwd);
  return cp.spawnSync(invocation.command, [...invocation.prefixArgs, ...jestArgs], {
    cwd: workspace.cwd,
    env: { ...process.env, NODE_ENV: 'test' },
    ...options,
  });
}

// Bound Windows command lines and isolate native runner failures without
// treating a failed test or a failed spawn as a successful proof.
function runBatches(files, run, { platform = process.platform, label = 'tests' } = {}) {
  const size = platform === 'win32' ? 16 : Math.max(1, files.length);
  for (let offset = 0; offset < files.length; offset += size) {
    const batch = files.slice(offset, offset + size);
    console.log(`${label}: ${offset + 1}-${offset + batch.length}/${files.length}`);
    const result = run(batch);
    if (result.error || result.signal || result.status !== 0) {
      console.error(`${label}: exit=${result.status}, signal=${result.signal || '-'}, error=${result.error ? result.error.message : '-'}`);
      return result.status || 1;
    }
  }
  return 0;
}

/** Lots Jest avec reprise par suite. Inactif en CI et hors qualification locale. */
function runJestSuites(workspace, tests, jestArgsFor, label) {
  const rel = file => path.relative(ROOT, file).replace(/\\/g, '/');
  const context = `${workspace.name}:${workspace.config || 'jest.config.js'}`;
  const engine = require('./lib/unit-resume').openUnitResume(ROOT, {
    isValid: () => false, derived: require('./pr-preflight').CI_RESTORED_PROJECTIONS, env: { ...process.env, NODE_ENV: 'test' },
  });
  const plain = list => runBatches(list, batch => spawnJest(workspace, jestArgsFor(batch), { stdio: 'inherit' }), { label });
  if (!engine) return plain(tests);
  const proven = tests.filter(file => engine.readSuite(context, rel(file)));
  const todo = tests.filter(file => !proven.includes(file));
  console.log(`  [ACQUIS] ${proven.length} suite(s) dont aucune entrée n'a changé, ${todo.length} à jouer`);
  // Lots bornés : une interruption ne perd que le lot en cours.
  const size = process.platform === 'win32' && workspace.name === 'backend' ? 16 : 48;
  for (let offset = 0; offset < todo.length; offset += size) {
    const batch = todo.slice(offset, offset + size);
    console.log(`${label}: ${offset + 1}-${offset + batch.length}/${todo.length}`);
    const trace = engine.record(batch.map(rel));
    const out = path.join(os.tmpdir(), `kmc-related-${process.pid}-${offset}.json`);
    const invocation = jestInvocation(workspace.cwd);
    const extra = ['--ci', '--json', `--outputFile=${out}`, ...(workspace.name === 'boutique' ? ['--no-cache'] : [])];
    const result = cp.spawnSync(invocation.command, [...trace.nodeArgs, ...invocation.prefixArgs, ...jestArgsFor(batch), ...extra],
      { cwd: workspace.cwd, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'test', ...trace.env } });
    const inputs = trace.read();
    let report = null;
    try { report = JSON.parse(fs.readFileSync(out, 'utf8')); } catch { /* rapport absent : aucune preuve */ }
    fs.rmSync(out, { force: true });
    if (result.error || result.signal || result.status !== 0) {
      engine.dropSuites(context, batch.map(rel), report);
      console.error(`${label}: exit=${result.status}, signal=${result.signal || '-'}, error=${result.error ? result.error.message : '-'}`);
      return result.status || 1;
    }
    if (!report || report.success !== true || report.numTotalTestSuites !== batch.length) { console.error(`${label}: rapport Jest absent ou incomplet`); return 1; }
    engine.writeSuites(context, batch.map(rel), report, inputs);
  }
  if (proven.length && !engine.stillValid()) {
    console.log(`  Reprise invalidée : mutation pendant l'exécution, ${proven.length} suite(s) rejouée(s)`);
    return plain(proven);
  }
  return 0;
}

function relatedTests(workspace, sourceFiles) {
  if (sourceFiles.length === 0) return [];

  const localSources = sourceFiles.map(file => workspace.prefix ? file.slice(workspace.prefix.length) : file);
  const jestArgs = [];
  if (workspace.config) jestArgs.push('--config', workspace.config);
  jestArgs.push('--listTests', '--findRelatedTests', ...localSources, '--passWithNoTests');

  const result = spawnJest(workspace, jestArgs, { encoding: 'utf8' });
  if (result.error || result.signal || result.status !== 0) {
    throw new Error(`Resolution Jest impossible pour ${workspace.name}:\n${result.error?.message || result.stderr || result.stdout || result.signal || ''}`);
  }

  return result.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(test => path.resolve(test));
}

function fallbackTests(workspace, sourceFiles, tracked) {
  if (sourceFiles.length === 0) return [];
  const candidates = tracked.filter(workspace.isUnitTest);
  const matches = candidates.filter(test => sourceFiles.some(source => stemsMatch(source, test)));
  return matches.map(file => path.resolve(ROOT, file));
}

function directStagedTests(workspace, files) {
  return files
    .filter(workspace.isUnitTest)
    .map(file => path.resolve(ROOT, file))
    .filter(file => fs.existsSync(file));
}

function runWorkspace(workspace, files, tracked) {
  const sources = workspaceSourceFiles(files, workspace.isSource);
  const directTests = directStagedTests(workspace, files);
  // Le fallback textuel doit rester dans la frontière du workspace : les
  // candidats sont filtrés par workspace.isUnitTest (isRootUnitTest côté
  // backend, isBoutiqueUnitTest côté Boutique), donc un fichier Boutique ne
  // peut plus faire sélectionner un test racine et exiger le Jest backend
  // dans un job qui n'installe que le workspace Boutique.
  const contentMatches = workspace.contentAware ? contentRelatedTests(sources, tracked, workspace.isUnitTest) : [];
  if (sources.length === 0 && directTests.length === 0 && contentMatches.length === 0) return { ran: false, tests: 0 };

  jestInvocation(workspace.cwd);

  const tests = Array.from(new Set([
    ...relatedTests(workspace, sources),
    ...fallbackTests(workspace, sources, tracked),
    ...directTests,
    ...contentMatches,
  ].map(test => path.resolve(test))));

  if (tests.length === 0) {
    console.log(`WARN Tests cibles ${workspace.name}: aucun test unitaire relie a ${sources.length} source(s) staged.`);
    return { ran: false, tests: 0, warned: true };
  }

  // Les suites .test.cjs sont des suites node:test (hors testMatch Jest) : runner natif, jamais ignorées.
  const nodeTests = tests.filter(test => /\.test\.cjs$/i.test(test));
  const jestTests = tests.filter(test => !/\.test\.cjs$/i.test(test));
  console.log(`Tests cibles ${workspace.name}: ${tests.length} suite(s) pour ${sources.length} source(s) staged.`);
  const nativeStatus = runBatches(nodeTests, batch => cp.spawnSync(process.execPath,
    ['--test', ...batch], { cwd: workspace.cwd, stdio: 'inherit' }), { label: `${workspace.name} node:test` });
  if (nativeStatus !== 0) return { ran: true, tests: tests.length, failed: true, status: nativeStatus };
  const jestStatus = runJestSuites(workspace, jestTests, batch =>
    [...(workspace.config ? ['--config', workspace.config] : []), '--runTestsByPath', ...batch, '--runInBand'], `${workspace.name} Jest`);
  if (jestStatus !== 0) return { ran: true, tests: tests.length, failed: true, status: jestStatus };
  return { ran: true, tests: tests.length, failed: false };
}

function runFullBackendSuite(workspace, reason) {
  console.log(`Tests cibles ${workspace.name}: ${reason} — suite unitaire backend complete forcee (pas de mapping fin fiable).`);
  const jestArgs = [];
  if (workspace.config) jestArgs.push('--config', workspace.config);
  // The forced full suite contains historical tests that keep open handles.
  // --forceExit matches test:unit:coverage and preserves every Jest assertion
  // and the nonzero exit code on failure; it prevents a hung preflight.
  jestArgs.push('--runInBand', '--forceExit');
  const result = spawnJest(workspace, jestArgs, { stdio: 'inherit' });
  if (result.status !== 0) return { ran: true, tests: -1, failed: true, status: result.status || 1 };
  return { ran: true, tests: -1, failed: false };
}

function workspaceDefinitions() {
  return [
    {
      name: 'backend',
      cwd: ROOT,
      prefix: '',
      config: 'jest.unit.config.js',
      isSource: isRootSource,
      isUnitTest: isRootUnitTest,
      contentAware: true,
    },
    {
      name: 'boutique',
      cwd: path.join(ROOT, 'public', 'boutique'),
      prefix: 'public/boutique/',
      config: null,
      isSource: isBoutiqueSource,
      isUnitTest: isBoutiqueUnitTest,
      contentAware: true,
    },
  ];
}

// Liste (sans les exécuter) les tests unitaires liés à des fichiers : même
// résolution que runWorkspace. Utilisé par agent:context --impact.
function listRelatedTests(files, { tracked = trackedFiles(), workspaces = workspaceDefinitions() } = {}) {
  const out = [];
  for (const workspace of workspaces) {
    const sources = workspaceSourceFiles(files, workspace.isSource);
    const direct = directStagedTests(workspace, files);
    const content = workspace.contentAware ? contentRelatedTests(sources, tracked, workspace.isUnitTest) : [];
    if (sources.length === 0 && direct.length === 0 && content.length === 0) continue;
    let viaJest = [];
    try {
      viaJest = relatedTests(workspace, sources);
    } catch (_error) {
      viaJest = []; // Jest absent du workspace : on garde les résolutions statiques.
    }
    out.push(...viaJest, ...fallbackTests(workspace, sources, tracked), ...direct, ...content);
  }
  return Array.from(new Set(out.map(test => path.relative(ROOT, path.resolve(test)).replace(/\\/g, '/')))).sort();
}

function main() {
  const files = stagedFiles();
  const tracked = trackedFiles();
  const schemaChanged = files.some(isSchemaOrMigrationChange);
  const workspaces = workspaceDefinitions();

  let ran = 0;
  let warnings = 0;
  for (const workspace of workspaces) {
    const result = (workspace.name === 'backend' && schemaChanged)
      ? (args.includes('--schema-guards')
        ? runSchemaGuards(workspace, files, tracked)
        : runFullBackendSuite(workspace, 'migration(s)/schema staged'))
      : runWorkspace(workspace, files, tracked);
    if (result.ran) ran += result.tests;
    if (result.warned) warnings++;
    if (result.failed) return result.status || 1;
  }

  if (ran === 0 && warnings === 0) console.log('Tests cibles staged: aucun perimetre unitaire concerne.');
  return 0;
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`ECHEC Tests cibles staged: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  sourceStem,
  testStem,
  stemsMatch,
  isRootSource,
  isBoutiqueSource,
  isRootUnitTest,
  isBoutiqueUnitTest,
  isSchemaOrMigrationChange,
  schemaGuardTests,
  workspaceSourceFiles,
  contentReferencesSource,
  listRelatedTests,
  runBatches,
};
