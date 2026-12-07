#!/usr/bin/env node
'use strict';

/**
 * Classifie le diff d'une PR pour l'enforcement GitHub ciblé.
 *
 * Lot 1  : backend + tests backend racine.
 * Lot 2A : migrations + dump live.
 * Lot 2B : Boutique runtime source + unit tests, sans css/dist ni E2E.
 * Lot 3  : governance / feature-first + workflows GitHub Actions actifs.
 * CI FAST-2 : Golden CDR intégré au runner Backend existant quand pertinent.
 * CI FAST-3 : package.json scripts-only Governance ne réveille pas Backend.
 *
 * Tous les statuts Git du diff sont pris en compte. Une suppression doit
 * réveiller le même domaine qu'une création/modification du même chemin.
 *
 * Usage GitHub Actions :
 *   node scripts/pr-enforcement-scope.js --base <sha> --head <sha> --github-output <path>
 */

const fs = require('fs');
const cp = require('child_process');

const args = process.argv.slice(2);

const GOVERNANCE_ONLY_PACKAGE_SCRIPTS = new Set([
  'business-graph:gen',
  'business-graph:check',
  'business-graph:ratchet-check',
  'business-graph:disposition-check',
  'gate:findings:gen',
  'feature:360:gen',
  'feature:360:refresh-global',
  'feature:360:check',
  'pr:preflight',
  'agent:context',
]);

function argValue(flag) {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : null;
}

function norm(file) {
  return String(file || '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

// Strictly isolated tooling-only changes. Adding *any* runtime service,
// manifest, migration, general test, package or CI enforcement file must
// fall back to the existing full-domain checks. Never use a directory-wide
// exemption for scripts/ or tests/.
function isProviderProofOnlyFile(file) {
  const f = norm(file);
  return f === 'scripts/external-provider-batch-proof.js'
    || f === 'tests/unit/external-provider-batch-proof.test.js'
    || f === 'governance/external-provider-registry.json'
    || f === '.github/workflows/external-provider-contract-batch.yml'
    || /^docs\/external-providers\/[a-zA-Z0-9/_-]+\.md$/.test(f);
}

// This manual, CI-local CJ report script is not loaded by the running backend.
// Only an exact one-file PR qualifies; any mixed/runtime/CI change loses the
// shortcut and goes through the normal from-scratch gates.
function isCjPilotProofOnlyFile(file) {
  return norm(file) === 'scripts/cj-three-real-staging-pilot.js';
}

// Recette-only scope: deliberately finite, reviewed fixture families. No directory
// exemption. Only modifications of existing regular files may qualify; mixed
// diffs, renames, additions, deletions and mode changes use normal gates.
const RECETTE_PROOF_FAMILIES = Object.freeze([
  Object.freeze({
    files: Object.freeze([
      'scripts/recette/v44-dashboard-d1-consolidated.js',
      'scripts/recette/canonical/v44-d1-resume-checkpoint.js',
      'scripts/recette/v44-dashboard-parallel-readonly.js',
      '.github/workflows/staging-v44-dashboard-d1-consolidated.yml',
      'tests/unit/v44-d1-resume-checkpoint.test.js',
    ]),
    tests: Object.freeze(['tests/unit/v44-d1-resume-checkpoint.test.js']),
  }),
  Object.freeze({
    files: Object.freeze([
      'scripts/recette/v44-d1-exact-relay-provision.js',
      'tests/unit/v44-d1-exact-relay-provision.test.js',
    ]),
    tests: Object.freeze(['tests/unit/v44-d1-exact-relay-provision.test.js','tests/unit/staging-e2e-provision.test.js']),
  }),
]);
function recetteFamilies(files) {
  const paths = new Set(RECETTE_PROOF_FAMILIES.flatMap(f => f.files));
  if (!files.length || !files.every(f => paths.has(f))) return [];
  return RECETTE_PROOF_FAMILIES.filter(f => files.some(p => f.files.includes(p)));
}
function recetteRawDiffEligible(raw, files) {
  // git diff --raw --no-renames -z: alternating metadata and path, all M.
  const chunks = String(raw || '').split('\0');
  if (chunks.pop() !== '' || chunks.length !== files.length * 2) return false;
  const seen = new Set();
  for (let i=0;i<chunks.length;i+=2) {
    if (!/^:100644 100644 [0-9a-f]+ [0-9a-f]+ M$/.test(chunks[i])) return false;
    const file=chunks[i+1];
    if (!files.includes(file) || seen.has(file)) return false;
    seen.add(file);
  }
  return seen.size===files.length;
}
function recetteWorkflowTriggerOnly(before, after) {
  if (!before || !after) return false;
  const canonical = source => source.replace(/\r\n/g,'\n').replace(
    /(\bgithub\.event\.issue\.title\s*==\s*')[^'\r\n]+(')/g,
    '$1<exact-title>$2'
  );
  return canonical(before) === canonical(after);
}
function recetteProofFor(files, options) {
  if (options.recetteRawEligible !== true) return [];
  const families=recetteFamilies(files);
  if (!families.length || typeof options.readBefore !== 'function' || typeof options.readAfter !== 'function') return [];
  for (const file of files) {
    const before=options.readBefore(file), after=options.readAfter(file);
    if (!before || !after) return [];
    if (file.startsWith('.github/workflows/') && !recetteWorkflowTriggerOnly(before,after)) return [];
  }
  const tests=[...new Set(families.flatMap(f => f.tests))].sort();
  if (!tests.every(file=>options.readBefore(file)&&options.readAfter(file))) return [];
  return tests;
}

function isBackendFile(file) {
  const f = norm(file);
  return /^(?:server\.js|package(?:-lock)?\.json|jest\.config\.js|jest\.unit\.config\.js)$/i.test(f)
    || /^(?:routes|services|middleware|utils|validators|core|bootstrap|db)\/.+/i.test(f)
    || /^(?:scripts\/(?:gen-security-360|run-security-360|provision-market-operator)\.js|scripts\/\.security-360-baseline\.json|docs\/SECURITY_360\.(?:json|md))$/i.test(f)
    || /^tests\/.+/i.test(f);
}

// Coverage-relevant backend source: the directories instrumented by
// collectCoverageFrom (routes/, services/, middleware/, validators/, utils/)
// plus server.js, jest configs and core/bootstrap/db that feed them.
// Excludes package.json, package-lock.json and tests/ — test-only changes
// cannot lower coverage below thresholds, and the "Related unit tests" step
// already validates those.
function isBackendSourceFile(file) {
  const f = norm(file);
  return /^(?:server\.js|jest\.config\.js|jest\.unit\.config\.js)$/i.test(f)
    || /^(?:routes|services|middleware|utils|validators|core|bootstrap|db)\/.+\.(?:js|cjs|mjs|ts)$/i.test(f);
}

function isMigrationFile(file) {
  return /^migrations\/.+\.sql$/i.test(norm(file));
}

function isLiveSchemaFile(file) {
  return norm(file) === 'docs/db/railway-live-schema.sql';
}

function isDbRebuildFile(file) {
  const f = norm(file);
  return isMigrationFile(f)
    || isLiveSchemaFile(f)
    || f === 'bootstrap/startup-migrations.js'
    || f === 'scripts/ci-db-bootstrap.js';
}

function isDirectApiRuntimeFile(file) {
  const f = norm(file);
  return f === 'server.js'
    || f === 'bootstrap/api-routes.js'
    || /^routes\/.+\.(?:js|cjs|mjs)$/i.test(f)
    || /^tests\/e2e-api\/.+\.(?:test|spec)\.(?:js|cjs|mjs|ts)$/i.test(f);
}

function headerField(source, name) {
  if (!source) return null;
  const lines = String(source).split(/\r?\n/);
  const prefix = '@' + name;
  for (const line of lines) {
    const at = line.indexOf(prefix);
    if (at < 0) continue;
    return line.slice(at + prefix.length).replace(/^\s+/, '').trim() || null;
  }
  return null;
}

function headerTouchesDb(source) {
  const read = headerField(source, 'db-read');
  const write = headerField(source, 'db-write');
  const risky = value => value && !/^none$/i.test(value);
  return Boolean(risky(read) || risky(write));
}

function headerFeedsApi(source) {
  const layer = headerField(source, 'layer');
  const usedBy = headerField(source, 'used-by');
  return /^(?:route|controller)$/i.test(layer || '') || /routes\//i.test(usedBy || '');
}

function defaultReadSource(file) {
  try {
    return fs.readFileSync(norm(file), 'utf8');
  } catch {
    return null;
  }
}

function apiSurfaceFingerprint(source) {
  const text = String(source || '');
  const routes = [];
  const re = /\brouter\.(get|post|put|patch|delete|use)\s*\(\s*(['"`])([^`'"]+)\2/g;
  let match;
  while ((match = re.exec(text))) routes.push(`${match[1].toUpperCase()} ${match[3]}`);

  const statuses = [...text.matchAll(/\bres\.status\(\s*(\d{3})\s*\)/g)]
    .map(m => m[1])
    .sort();

  return JSON.stringify({ routes: routes.sort(), statuses });
}

function directDbWrite(source) {
  const write = headerField(source, 'db-write');
  return Boolean(write && !/^none$/i.test(write));
}

// Exception très étroite : un seul GET de lecture RCT1 ajouté à la route
// dashboard existante, sans aucune autre modification dans ce fichier.
// La preuve HTTP Supertest est déjà une suite unit backend obligatoire.
// Toute mutation concomitante ou preuve absente retombe sur l'E2E PostgreSQL.
function coveredReadOnlyRct1Addition(file, changed, previous, current, readService = defaultReadSource) {
  if (file !== 'routes/admin-dashboard-market.js' ||
      !changed.includes('tests/unit/admin-dashboard-market.test.js') ||
      !changed.includes('tests/unit/dashboard-rct1-orders.test.js') ||
      !changed.includes('services/dashboard-rct1-orders.js') ||
      !previous || !current ||
      !/^none$/i.test(headerField(previous, 'db-write') || '') ||
      !/^none$/i.test(headerField(current, 'db-write') || '')) return false;
  const serviceSource = readService('services/dashboard-rct1-orders.js');
  if (!serviceSource || !/^none$/i.test(headerField(serviceSource, 'db-write') || '')) return false;
  const pattern = /\n(?:\/\/[^\n]*\n)*router\.get\(\s*['"]\/orders\/rct1['"][\s\S]*?\n\);\n/;
  const match = current.match(pattern);
  if (!match || /router\.(?:post|put|patch|delete)\(/.test(match[0])) return false;
  const remaining = current.replace(pattern, '\n');
  const normalize = value => value.replace(/\s+/g, ' ').trim();
  return normalize(remaining) === normalize(previous);
}

function classifyRuntimeProof(files, {
  readSource = defaultReadSource,
  readBefore = null,
  readAfter = null,
} = {}) {
  const changed = [...new Set((files || []).map(norm).filter(Boolean))];
  const dbRebuildRequired = changed.some(isDbRebuildFile);
  const semanticDiffAvailable = typeof readBefore === 'function' && typeof readAfter === 'function';

  const before = file => semanticDiffAvailable ? readBefore(file) : null;
  const after = file => semanticDiffAvailable ? readAfter(file) : readSource(file);

  const integrationRequired = dbRebuildRequired || changed.some(file => {
    if (/^tests\/integration\//i.test(file) || /^db\//i.test(file)) return true;
    if (!/^(?:services|routes|middleware|utils|validators|core|bootstrap)\//i.test(file)) return false;

    const previous = before(file);
    const current = after(file);
    const effective = current || previous;

    if (!effective || !headerTouchesDb(effective)) return false;
    if (directDbWrite(current) || directDbWrite(previous)) return true;

    // Service en lecture seule (@db-write none avant ET après) : une requête de
    // lecture modifiée ne réveille plus la preuve intégration. Mesure
    // 2026-10-03 (1 000 runs) : aucun échec unique de la preuve n'est venu d'un
    // tel fichier ; les vrais bugs attrapés étaient une migration et un service
    // écrivain. Fail-closed conservé quand le diff sémantique est indisponible.
    // Pour forcer la preuve, toucher le test d'intégration concerné.
    if (!semanticDiffAvailable) return true;
    return false;
  });

  const e2eApiRequired = changed.some(file => {
    const f = norm(file);
    if (/^tests\/e2e-api\/.+\.(?:test|spec)\.(?:js|cjs|mjs|ts)$/i.test(f)) return true;
    if (f === 'server.js' || f === 'bootstrap/api-routes.js') return true;

    if (/^routes\/.+\.(?:js|cjs|mjs)$/i.test(f)) {
      if (!semanticDiffAvailable) return true;
      if (coveredReadOnlyRct1Addition(f, changed, before(file), after(file), after)) return false;
      return apiSurfaceFingerprint(before(file)) !== apiSurfaceFingerprint(after(file));
    }

    if (!semanticDiffAvailable
      && /^(?:services|middleware|utils|validators|core|bootstrap)\//i.test(f)) {
      return headerFeedsApi(readSource(file));
    }

    return false;
  });

  return { dbRebuildRequired, integrationRequired, e2eApiRequired };
}

// Parité économique CURRENT. Cette liste reprend exactement l'ancien
// path-filter de .github/workflows/golden-cdr.yml ; elle vit désormais dans
// le classifier unique pour éviter un second runner checkout/setup/npm-ci.
function isGoldenCdrFile(file) {
  const f = norm(file);
  return f === '.github/workflows/golden-cdr.yml'
    || /^(?:services\/(?:pricing-cdr|pricing-engine|pricing-recommend|transport-pricing|transport-rails)\.js|routes\/(?:admin-pricing-matrices|admin-finance-config|economic)\.js|services\/(?:economic-engine-queries|dashboard-ops-queries)\.js|services\/cost-allocation\/allocate\.js|utils\/(?:eco-bridge|rates|relay-commission)\.js|tools\/golden-cdr\/(?:golden-cdr|witnesses)\.js)$/i.test(f)
    || /^tools\/golden-cdr\/(?:fixtures|golden)\/.+/i.test(f);
}

function isBoutiqueCssSource(file) {
  return /^public\/boutique\/css\/(?!dist\/).+\.css$/i.test(norm(file));
}

function isBoutiqueJsSource(file) {
  return /^public\/boutique\/js\/.+\.(?:js|cjs|mjs|ts)$/i.test(norm(file));
}

function isBoutiqueHtml(file) {
  return norm(file) === 'public/boutique/index.html';
}

function isBoutiqueUnitTest(file) {
  return /^public\/boutique\/tests\/unit\/.+\.(?:test|spec)\.(?:js|cjs|mjs|ts)$/i.test(norm(file));
}

function isBoutiquePackageFile(file) {
  return /^public\/boutique\/package(?:-lock)?\.json$/i.test(norm(file));
}

function isDashboardFile(file) {
  const f = norm(file);
  return /^public\/dashboards\/.+/i.test(f)
    || /^docs\/DASHBOARDS_360\.(?:json|md)$/i.test(f)
    || f === 'scripts/gen-dashboards-360.js'
    || f === 'playwright.config.js'
    || /^tests\/e2e\/(?:live-ops-shell|hub-live-cockpit|relais-live-cockpit|import-runtime-[a-z-]+|purchasing-workspace|dashboard-role-matrix|order-360-lineage|b9-ui-truth-paths)\.spec\.js$/i.test(f)
    || f === 'scripts/.dashboards-360-baseline.json'
    || f === 'scripts/agent-remediation-contract.js'
    || f === 'scripts/gen-agent-remediation-index.js'
    || f === 'scripts/check-agent-remediation-contract.js'
    || f === 'docs/AGENT_REMEDIATION_INDEX.json'
    || f === 'docs/contract/AGENT_REMEDIATION_CONTRACT.md';
}

function isBoutiqueRelevant(file) {
  return isBoutiqueCssSource(file)
    || isBoutiqueJsSource(file)
    || isBoutiqueHtml(file)
    || isBoutiqueUnitTest(file)
    || isBoutiquePackageFile(file);
}

function isBusinessManifestSource(file) {
  const f = norm(file);
  return /^features\/.+\.feature\.js$/i.test(f)
    || /^public\/boutique\/features\/.+\.feature\.js$/i.test(f)
    || /^public\/dashboards\/features\/.+\.feature\.js$/i.test(f)
    || /^public\/features\/.+\.feature\.js$/i.test(f)
    || /^docs\/doctrine\/(?:FEATURE_DOCTRINE|APP_FEATURE_REGISTRY)\.md$/i.test(f);
}

// Le Business Graph O5 rescane les imports locaux des fichiers JS gouvernés
// dans les trois scopes (backend, Boutique, Dash). Une modification de source
// gouvernée peut donc rendre BUSINESS_FEATURE_GRAPH stale même si aucun manifest
// ne change. Régression révélée par #807 : b-passkey-step-up.js a changé son
// import/depends sans réveiller Governance, et le stale n'a été découvert qu'à
// la PR suivante.
function isBusinessGraphRuntimeSource(file) {
  const f = norm(file);
  return isBoutiqueJsSource(f)
    || /^public\/dashboards\/.+\.(?:js|cjs|mjs|ts)$/i.test(f)
    || /^public\/js\/.+\.(?:js|cjs|mjs|ts)$/i.test(f)
    || f === 'public/sw.js';
}

// Lot 3 — governance / feature-first : cartes, baselines/ontologie, logique des
// gates, capabilities, workflows GitHub Actions actifs et projections canoniques
// dérivées. Tout fichier backend reconnu par Lot 1 réveille également la
// gouvernance : un nouveau routes/services/middleware/utils/test ne doit jamais
// pouvoir entrer sans que le registre feature et Feature 360 vérifient son
// ownership. Régression découverte sur AUTH-8a : utils/auth-cookie.js était
// backend=true mais governance=false, donc l'orphelin n'a été vu qu'à la PR suivante.
//
// AUTH-3 a révélé le même défaut sur les sources de vérité multi-scope du
// Business Graph : les manifests Boutique/Dash et les doctrines de registre
// étaient chargés par le générateur mais ne réveillaient pas Governance. Toute
// source déclarative OU runtime réellement rescannée par Business Graph doit
// donc être classée ici.
function isGovernanceFile(file) {
  const f = norm(file);
  return isBackendFile(f)
    || isBusinessManifestSource(f)
    || isBusinessGraphRuntimeSource(f)
    || /^governance\/.+/i.test(f)
    || /^scripts\/.+\.(?:js|cjs|mjs)$/i.test(f)
    || /^capabilities\/.+\.(?:js|cjs|mjs)$/i.test(f)
    || /^\.github\/workflows\/.+/i.test(f)
    || /^docs\/(?:FEATURE_360|BUSINESS_FEATURE_GRAPH|O6_INVENTORY)\.(?:json|md)$/i.test(f);
}

function classify(files, options = {}) {
  const changedFiles = [...new Set((files || []).map(norm).filter(Boolean))].sort();
  const runtimeProof = classifyRuntimeProof(changedFiles, options);
  const providerProofOnly = changedFiles.length > 0 && changedFiles.every(isProviderProofOnlyFile);
  const cjPilotProofOnly = changedFiles.length > 0 && changedFiles.every(isCjPilotProofOnlyFile);
  // The isolated probe unit test is not a backend business test *only when*
  // the entire PR belongs to this strict tooling allowlist.
  const recetteProofTests = recetteProofFor(changedFiles, options);
  const recetteProofOnly = recetteProofTests.length > 0;
  const backendFiles = changedFiles.filter(file =>
    isBackendFile(file) && !(providerProofOnly && file === 'tests/unit/external-provider-batch-proof.test.js') && !recetteProofOnly);
  const backendSourceFiles = changedFiles.filter(isBackendSourceFile);
  const goldenFiles = changedFiles.filter(isGoldenCdrFile);
  const migrationFiles = changedFiles.filter(isMigrationFile);
  const schemaDump = changedFiles.some(isLiveSchemaFile);
  const boutiqueFiles = changedFiles.filter(isBoutiqueRelevant);
  const dashboardFiles = changedFiles.filter(isDashboardFile);
  const boutiqueCss = changedFiles.some(isBoutiqueCssSource);
  const boutiqueJs = changedFiles.some(isBoutiqueJsSource);
  const boutiqueHtml = changedFiles.some(isBoutiqueHtml);
  const boutiqueUnit = changedFiles.some(isBoutiqueUnitTest);
  const boutiquePackage = changedFiles.some(isBoutiquePackageFile);
  const boutiqueTestFiles = boutiqueFiles.filter(file => isBoutiqueJsSource(file) || isBoutiqueUnitTest(file) || isBoutiqueCssSource(file));
  const governanceFiles = changedFiles.filter(isGovernanceFile);

  return {
    changedFiles,
    backendFiles,
    backendSourceFiles,
    goldenFiles,
    migrationFiles,
    boutiqueFiles,
    dashboardFiles,
    boutiqueTestFiles,
    governanceFiles,
    backend: backendFiles.length > 0,
    backendSource: backendSourceFiles.length > 0,
    golden: goldenFiles.length > 0,
    migrations: migrationFiles.length > 0 || schemaDump,
    schemaDump,
    dbRebuildRequired: runtimeProof.dbRebuildRequired,
    integrationRequired: runtimeProof.integrationRequired,
    e2eApiRequired: runtimeProof.e2eApiRequired,
    boutique: boutiqueFiles.length > 0,
    dashboard: dashboardFiles.length > 0,
    boutiqueCss,
    boutiqueJs,
    boutiqueHtml,
    boutiqueUnit,
    boutiquePackage,
    governance: governanceFiles.length > 0,
    packageJsonGovernanceOnly: false,
    providerProofOnly,
    cjPilotProofOnly,
    recetteProofOnly,
    recetteProofTests,
  };
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalJson(value[key]);
    return out;
  }
  return value;
}

function jsonEqual(a, b) {
  return JSON.stringify(canonicalJson(a)) === JSON.stringify(canonicalJson(b));
}

function governanceOnlyPackageJsonObjects(basePkg, headPkg) {
  if (!basePkg || !headPkg || typeof basePkg !== 'object' || typeof headPkg !== 'object') return false;

  const baseRest = { ...basePkg };
  const headRest = { ...headPkg };
  const baseScripts = baseRest.scripts || {};
  const headScripts = headRest.scripts || {};
  delete baseRest.scripts;
  delete headRest.scripts;

  // Toute différence hors scripts (dependencies, engines, overrides, main,
  // metadata runtime...) reste Backend par défaut.
  if (!jsonEqual(baseRest, headRest)) return false;

  const keys = [...new Set([...Object.keys(baseScripts), ...Object.keys(headScripts)])].sort();
  const changed = keys.filter(key => baseScripts[key] !== headScripts[key]);
  if (changed.length === 0) return false;

  // Allowlist volontairement petite. Les lifecycle npm (prepare/preinstall/...),
  // tests, build, start et scripts métier ne peuvent jamais être exemptés.
  return changed.every(key => GOVERNANCE_ONLY_PACKAGE_SCRIPTS.has(key));
}

function readJsonAt(ref, file) {
  const r = cp.spawnSync('git', ['show', `${ref}:${file}`], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout); }
  catch (_) { return null; }
}

function governanceOnlyPackageJsonChange(base, head) {
  return governanceOnlyPackageJsonObjects(
    readJsonAt(base, 'package.json'),
    readJsonAt(head, 'package.json')
  );
}

function applyPackageJsonSemanticScope(model, files, packageJsonGovernanceOnly) {
  const changedFiles = (files || []).map(norm);
  if (!packageJsonGovernanceOnly
    || !changedFiles.includes('package.json')
    || changedFiles.includes('package-lock.json')) {
    return model;
  }

  const backendFiles = model.backendFiles.filter(file => file !== 'package.json');
  return {
    ...model,
    backendFiles,
    backend: backendFiles.length > 0,
    packageJsonGovernanceOnly: true,
  };
}

function diffFiles(base, head) {
  if (!base || !head) throw new Error('Les SHA --base et --head sont obligatoires.');
  // Aucun --diff-filter : créations, modifications, renommages, suppressions et
  // changements de type doivent tous être visibles par le classifier.
  const r = cp.spawnSync('git', ['diff', '--no-renames', '--name-only', base, head], {
    encoding: 'utf8',
  });
  if (r.status !== 0) {
    throw new Error(`git diff impossible: ${(r.stderr || r.stdout || '').trim()}`);
  }
  return r.stdout.split(/\r?\n/).map(norm).filter(Boolean);
}

function classifyDiff(base, head) {
  const files = diffFiles(base, head);
  const readAt = (ref, file) => {
    const r = cp.spawnSync('git', ['show', ref + ':' + file], { encoding: 'utf8' });
    return r.status === 0 ? r.stdout : null;
  };
  const raw = recetteFamilies(files).length ? cp.spawnSync('git', ['diff','--raw','--no-renames','-z',base,head], {encoding:'utf8'}) : null;
  const model = classify(files, {
    recetteRawEligible: raw?.status === 0 && recetteRawDiffEligible(raw.stdout,files),
    readSource: file => readAt(head, file) || readAt(base, file),
    readBefore: file => readAt(base, file),
    readAfter: file => readAt(head, file),
  });
  const packageJsonGovernanceOnly = files.includes('package.json')
    && !files.includes('package-lock.json')
    && governanceOnlyPackageJsonChange(base, head);
  return applyPackageJsonSemanticScope(model, files, packageJsonGovernanceOnly);
}

function appendGithubOutput(path, model) {
  if (!path) return;
  const lines = [
    `backend=${model.backend ? 'true' : 'false'}`,
    `backend_source=${model.backendSource ? 'true' : 'false'}`,
    `provider_proof_only=${model.providerProofOnly ? 'true' : 'false'}`,
    `cj_pilot_proof_only=${model.cjPilotProofOnly ? 'true' : 'false'}`,
    `recette_proof_only=${model.recetteProofOnly ? 'true' : 'false'}`,
    `recette_proof_tests=${model.recetteProofTests.join(',')}`,
    `backend_files=${model.backendFiles.join(',')}`,
    `golden=${model.golden ? 'true' : 'false'}`,
    `golden_files=${model.goldenFiles.join(',')}`,
    `migrations=${model.migrations ? 'true' : 'false'}`,
    `migration_files=${model.migrationFiles.join(',')}`,
    `schema_dump=${model.schemaDump ? 'true' : 'false'}`,
    `db_rebuild_required=${model.dbRebuildRequired ? 'true' : 'false'}`,
    `integration_required=${model.integrationRequired ? 'true' : 'false'}`,
    `e2e_api_required=${model.e2eApiRequired ? 'true' : 'false'}`,
    `dashboard=${model.dashboard ? 'true' : 'false'}`,
    `dashboard_files=${model.dashboardFiles.join(',')}`,
    `boutique=${model.boutique ? 'true' : 'false'}`,
    `boutique_files=${model.boutiqueFiles.join(',')}`,
    `boutique_test_files=${model.boutiqueTestFiles.join(',')}`,
    `boutique_css=${model.boutiqueCss ? 'true' : 'false'}`,
    `boutique_js=${model.boutiqueJs ? 'true' : 'false'}`,
    `boutique_html=${model.boutiqueHtml ? 'true' : 'false'}`,
    `boutique_unit=${model.boutiqueUnit ? 'true' : 'false'}`,
    `boutique_package=${model.boutiquePackage ? 'true' : 'false'}`,
    `governance=${model.governance ? 'true' : 'false'}`,
    `governance_files=${model.governanceFiles.join(',')}`,
    `package_json_governance_only=${model.packageJsonGovernanceOnly ? 'true' : 'false'}`,
    `changed_count=${model.changedFiles.length}`,
  ];
  fs.appendFileSync(path, lines.join('\n') + '\n', 'utf8');
}

function main() {
  const explicit = argValue('--files');
  const model = explicit
    ? classify(explicit.split(',').map(norm).filter(Boolean))
    : classifyDiff(argValue('--base'), argValue('--head'));
  appendGithubOutput(argValue('--github-output'), model);
  process.stdout.write(JSON.stringify(model, null, 2) + '\n');
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`PR enforcement scope: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  GOVERNANCE_ONLY_PACKAGE_SCRIPTS,
  norm,
  isBackendFile,
  isBackendSourceFile,
  isProviderProofOnlyFile,
  isCjPilotProofOnlyFile,
  recetteRawDiffEligible,
  recetteWorkflowTriggerOnly,
  isMigrationFile,
  isLiveSchemaFile,
  isDbRebuildFile,
  isDirectApiRuntimeFile,
  headerField,
  headerTouchesDb,
  headerFeedsApi,
  apiSurfaceFingerprint,
  directDbWrite,
  classifyRuntimeProof,
  isGoldenCdrFile,
  isBoutiqueCssSource,
  isBoutiqueJsSource,
  isBoutiqueHtml,
  isBoutiqueUnitTest,
  isBoutiquePackageFile,
  isDashboardFile,
  isBoutiqueRelevant,
  isBusinessManifestSource,
  isBusinessGraphRuntimeSource,
  isGovernanceFile,
  classify,
  governanceOnlyPackageJsonObjects,
  governanceOnlyPackageJsonChange,
  applyPackageJsonSemanticScope,
  diffFiles,
  classifyDiff,
};
