/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

/**
 * Parité preflight ↔ CI : toute commande exécutée par .github/workflows/pr-enforcement.yml
 * doit être rejouée par npm run pr:preflight, ou figurer dans CI_ONLY avec sa raison.
 * Ajouter un gate en CI sans l'ajouter au preflight fait échouer ce test : c'est ce
 * qui empêche le retour des rouges CI reproductibles localement.
 */

const fs = require('fs');
const path = require('path');
const { buildPlan, CI_ONLY, CI_RESTORED_PROJECTIONS } = require('../../scripts/pr-preflight');

const ROOT = path.resolve(__dirname, '../..');
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github/workflows/pr-enforcement.yml'), 'utf8');
const ROOT_SCRIPTS = require('../../package.json').scripts;
const BOUTIQUE_SCRIPTS = require('../../public/boutique/package.json').scripts;

function runBlocks(text) {
  const lines = text.split('\n');
  const blocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const m = lines[i].match(/^(\s*)(?:- )?run:\s*(.*)$/);
    if (!m) continue;
    const indent = m[1].length;
    const head = m[2].trim();
    if (head && !['|', '>-', '>', '|-'].includes(head)) {
      blocks.push(head);
      continue;
    }
    const body = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      const line = lines[j];
      if (line.trim() === '') { body.push(''); continue; }
      if (line.match(/^\s*/)[0].length <= indent) break;
      body.push(line.trim());
    }
    blocks.push(body.filter(l => !l.startsWith('#')).join('\n'));
  }
  return blocks;
}

function nodeScripts(text, prefix = '') {
  return [...text.matchAll(/\bnode\s+(?:--check\s+)?(?:\.\/)?([\w./-]+\.(?:js|cjs|mjs))/g)]
    .map(m => prefix + m[1]);
}

function resolveNpm(name, scripts, prefix, seen = new Set()) {
  const key = `${prefix}:${name}`;
  if (seen.has(key)) return [];
  seen.add(key);
  const body = scripts[name];
  const ids = [`npm${prefix ? `[${prefix}]` : ''}:${name}`];
  // Un script déclaré CI_ONLY n'est pas déplié : sa raison couvre tout son contenu.
  if (!body || Object.prototype.hasOwnProperty.call(CI_ONLY, name)) return ids;
  ids.push(...nodeScripts(body, prefix));
  for (const m of body.matchAll(/npm run ([\w:.-]+)/g)) ids.push(...resolveNpm(m[1], scripts, prefix, seen));
  return ids;
}

function identifiers(text) {
  const ids = [...nodeScripts(text)];
  // `npm --prefix public/boutique ci` est une installation, pas un gate : seul `run` compte.
  for (const m of text.matchAll(/npm --prefix public\/boutique run ([\w:.-]+)/g)) {
    ids.push(...resolveNpm(m[1], BOUTIQUE_SCRIPTS, 'public/boutique/'));
  }
  const withoutPrefixed = text.replace(/npm --prefix public\/boutique (?:run )?[\w:.-]+/g, '');
  for (const m of withoutPrefixed.matchAll(/\bnpm run ([\w:.-]+)/g)) ids.push(...resolveNpm(m[1], ROOT_SCRIPTS, ''));
  for (const m of text.matchAll(/\bnpx jest\b([^\n]*(?:\n(?!\S*\s*(?:node|npm|npx)\b)[^\n]*)*)/g)) {
    ids.push(...(m[1].match(/tests\/[\w./-]+\.test\.js/g) || []));
  }
  return ids;
}

const ALL_SCOPES = {
  backend: true, dashboard: true, boutique: true, governance: true, migrations: true,
  schemaDump: true, golden: true, boutiqueCss: true, boutiqueJs: true,
  providerProofOnly: true, cjPilotProofOnly: true,
  backendFiles: ['services/x.js'], migrationFiles: ['migrations/999_x.sql'], changedFiles: ['x'],
};

function preflightIdentifiers() {
  const ids = new Set();
  for (const step of buildPlan(ALL_SCOPES, 'base', 'head')) {
    const text = step.file === process.execPath
      ? `node ${step.argv.join(' ')}`
      : `${path.basename(step.file).replace(/\.cmd$/, '')} ${step.argv.join(' ')}`;
    for (const id of identifiers(text)) ids.add(id);
  }
  return ids;
}

function covers(ciId, pre) {
  if (pre.has(ciId)) return true;
  if (Object.prototype.hasOwnProperty.call(CI_ONLY, ciId)) return true;
  // npm:<script> est couvert si le preflight exécute le même script node.
  if (ciId.startsWith('npm')) {
    const name = ciId.split(':').slice(1).join(':');
    if (Object.prototype.hasOwnProperty.call(CI_ONLY, name)) return true;
  }
  return false;
}

describe('parité preflight ↔ CI', () => {
  const ciIds = new Set(runBlocks(WORKFLOW).flatMap(identifiers));
  const pre = preflightIdentifiers();

  test('la CI exécute bien des gates détectables (garde-fou du parseur)', () => {
    expect(ciIds.has('scripts/check-migration-immutability.js')).toBe(true);
    expect(ciIds.has('npm:security:360:check')).toBe(true);
    expect(ciIds.has('scripts/run-staged-related-tests.js')).toBe(true);
    expect(ciIds.has('tests/unit/catalog-certification.test.js')).toBe(true);
    expect(ciIds.has('public/boutique/scripts/check-zindex-contract.js')).toBe(true);
  });

  test('chaque commande CI est rejouée par le preflight ou déclarée CI_ONLY', () => {
    const missing = [...ciIds].filter(id => !covers(id, pre)).sort();
    expect(missing).toEqual([]);
  });

  test('CI_ONLY ne contient aucune exemption morte et chaque raison est écrite', () => {
    for (const [id, reason] of Object.entries(CI_ONLY)) {
      expect(typeof reason).toBe('string');
      expect(reason.length).toBeGreaterThan(20);
      const present = ciIds.has(id) || [...ciIds].some(ci => ci.endsWith(`:${id}`));
      expect({ id, present }).toEqual({ id, present: true });
    }
  });

  test('les projections exclues du contrôle d’arbre sont exactement celles restaurées par la CI', () => {
    const restored = [...WORKFLOW.matchAll(/git restore --source=HEAD --([\s\S]*?)(?:\n\s*-|\n\s*\n|$)/g)]
      .flatMap(m => m[1].match(/docs\/[\w./-]+/g) || []);
    expect([...new Set(restored)].sort()).toEqual([...CI_RESTORED_PROJECTIONS].sort());
  });
});


test('coverage reuse remains a CI-only proof and does not remove the local full-coverage safety net', () => {
  const fs = require('fs');
  const path = require('path');
  const workflow = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'pr-enforcement.yml'), 'utf8');
  expect(workflow).toMatch(/reuse_coverage/);
  expect(workflow).toMatch(/Unit coverage gates/);
  expect(workflow).toMatch(/test:unit:coverage/);
});


test('full unit coverage subsumes the targeted related-tests run', () => {
  const fs = require('fs');
  const path = require('path');
  const workflow = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'pr-enforcement.yml'), 'utf8');
  expect(workflow).toMatch(/Related unit tests subsumed by full coverage/);
  expect(workflow).toMatch(/backend_source == 'true'/);
  expect(workflow).toMatch(/reuse_coverage != 'true'/);
  expect(workflow).toMatch(/npm run test:unit:coverage/);
});

describe('orchestration fail-fast sans doublons', () => {
  const minimalScope = {
    backend: true, dashboard: true, boutique: false, governance: true,
    migrations: false, schemaDump: false, golden: false,
    boutiqueCss: false, boutiqueJs: false,
    providerProofOnly: false, cjPilotProofOnly: false,
    backendFiles: ['routes/admin-dashboard-market.js'],
    migrationFiles: [], changedFiles: ['routes/admin-dashboard-market.js'],
  };

  test('touched-tests --strict passe avant tous les gates coûteux et une seule fois', () => {
    const plan = buildPlan(minimalScope, 'base', 'head');
    const touched = plan.filter(step => step.argv && step.argv.some(arg => String(arg).includes('touched-tests-gate.js')));
    expect(touched).toHaveLength(1);
    expect(plan[0].label).toBe('Touched tests / completion-at-contact');
    expect(plan[0].argv).toContain('--strict');
    expect(plan[0].argv).toContain('base');
  });

  test('un changement documentaire seul ne lance pas touched-tests', () => {
    const plan = buildPlan({
      ...minimalScope, backend: false, dashboard: false, governance: false,
      backendFiles: [], changedFiles: ['docs/note.md'],
    }, 'base', 'head');
    expect(plan.some(step => step.argv && step.argv.some(arg => String(arg).includes('touched-tests-gate.js')))).toBe(false);
  });
});

describe('preflight fail-fast multi-scopes', () => {
  test('gouvernance précède les suites backend sans dupliquer un gate', () => {
    const plan = buildPlan({
      backend: true, dashboard: true, boutique: false, governance: true,
      migrations: false, golden: false, schemaDump: false,
      boutiqueCss: false, boutiqueJs: false,
      providerProofOnly: false, cjPilotProofOnly: false,
      backendFiles: ['services/dashboard-rct1-orders.js'],
      migrationFiles: [], changedFiles: ['services/dashboard-rct1-orders.js'],
    }, 'base', 'head');
    const names = plan.map(step => step.label);
    expect(names[0]).toBe('Touched tests / completion-at-contact');
    expect(names.indexOf('Architecture header hygiene')).toBeLessThan(names.indexOf('Related unit tests'));
    expect(names.filter(n => n === 'Architecture header hygiene')).toHaveLength(1);
    expect(names.filter(n => n === 'Related unit tests')).toHaveLength(1);
  });
});

test('quick publication mode preserves structural gates and delegates broad suites to mandatory full CI', () => {
  const scope = {...ALL_SCOPES, changedFiles:['migrations/999_x.sql','tests/unit/example.test.js','public/boutique/tests/unit/example.test.js']};
  const full = buildPlan(scope,'base','head');
  const quick = buildPlan(scope,'base','head',{quick:true});
  const names = plan => plan.map(x=>x.label);
  expect(names(full)).toContain('Related unit tests');
  expect(names(full)).toContain('Boutique fast gates');
  expect(names(quick)).not.toContain('Related unit tests');
  expect(names(quick)).not.toContain('Boutique fast gates');
  expect(names(quick)).toContain('Boutique static gates');
  expect(names(quick)).toContain('Migration immutability');
  expect(names(quick)).toContain('Touched tests / completion-at-contact');
  expect(names(quick)).toContain('Tree unchanged (derived artifacts)');
  expect(quick.find(x=>x.label==='Changed unit tests').argv.at(-1)).toBe('tests/unit/example.test.js,public/boutique/tests/unit/example.test.js');
  const delegated = ['Related unit tests','Boutique fast gates'];
  expect(names(full).filter(n=>!names(quick).includes(n))).toEqual(delegated);
  expect(BOUTIQUE_SCRIPTS['check:fast']).toBe('npm run check:fast:static && npm run test:unit');
  expect(BOUTIQUE_SCRIPTS['check:fast:static']).not.toMatch(/npm run test:unit/);
  expect(WORKFLOW).toMatch(/npm run pr:preflight -- --base "\$PREFLIGHT_BASE"/);
  expect(WORKFLOW).toMatch(/ci-verdict-guard\.js/);
});

test('dashboard CI uses the matching preinstalled browser without repeated apt installation', () => {
  const job = WORKFLOW.slice(WORKFLOW.indexOf('  dashboard:\n    name: Dashboard canonical gates'), WORKFLOW.indexOf('\n  boutique:\n'));
  const version = require('../../package.json').devDependencies['@playwright/test'];
  expect(job).toContain('image: mcr.microsoft.com/playwright:v' + version + '-noble');
  expect(job).toContain('options: --ipc=host');
  expect(job).toContain('cache: npm');
  expect(job).toContain('timeout-minutes: 30');
  expect(job).not.toContain('test:e2e:dashboards:install');
  expect(job).not.toMatch(/playwright install|apt-get/);
  expect(job).toContain('npm run dashboards:360:check');
  expect(job).toContain('npm run test:e2e:dashboards\n');
  expect(job).toContain('git diff --exit-code');
});
