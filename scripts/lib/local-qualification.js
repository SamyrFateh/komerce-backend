/**
 * @komerce-arch
 * @role          local-qualification-runner
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        plan du preflight canonique, arbre git, dépendances installées
 * @outputs       preuve locale signable et rapport des durées dans <git-dir>/komerce-proof/
 * @depends       scripts/lib/unit-resume.js, scripts/ci-local-proof.js, git
 * @used-by       scripts/pr-preflight.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      AGENTS.md
 * @impact-areas  governance, developer-workflow
 * @version       2026-12-v1
 *
 * Ordonne le plan canonique (contrôles peu coûteux d'abord, suites en dernier) et reprend les gates
 * éligibles. N'ajoute ni ne retire aucun gate : ce n'est pas un second moteur.
 */
'use strict';

const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const HEAVY = /unit tests|Related unit|Boutique fast gates|Feature invariants|certification invariants|Provider proof unit|Recette targeted/i;
// Liste fermée : gates et suites dont le verdict ne dépend que de l'arbre, de la base, de
// l'environnement, des dépendances et du jour. Tout libellé absent est réellement joué.
const RESUMABLE = Object.freeze(new Set([
  'Touched tests / completion-at-contact', 'Architecture header hygiene', 'Headers ↔ SQL', 'Audit logique statique',
  'Hub authority gate', 'Feature invariants — runner officiel et cliquet', 'Business graph semantic check',
  'Business graph ratchet', 'Business graph dependency disposition', 'Feature 360 projection check',
  'Agent remediation contract', 'Agent remediation index check', 'Feature registry', 'Feature card schema',
  'Touched files ownership', 'Docs history', 'Impact suppression hygiene', 'Test execution headers', 'Feature audit',
  'Backend code quality', 'Supplier execution certification manifest', 'Backend feature guard',
  'Contract consumer check', 'Security 360 freshness and ratchet', 'Dashboard 360 structural ratchet',
  'Boutique 360 baseline', 'Boutique CSS vars', 'Boutique z-index contract', 'Boutique sticky integrity',
  'Golden CDR parity', 'Migration immutability', 'Schema freshness', 'Schema intent documentation',
  'Schema anti-resurrection', 'Related unit tests', 'Catalog + sourcing certification invariants',
  'Supplier execution certification invariants', 'Feature invariants — preuve unitaire', 'Boutique unit tests',
  'Boutique global ownership', 'Boutique selector ownership', 'Boutique runtime CSS var ownership', 'Changed unit tests',
]));
// Interrogent le registre npm : le verdict change sans que le dépôt change.
const NETWORK_SCRIPTS = new Set(['audit:gate']);
const STATIC_PREFIX = 'Boutique static: ';
const LAST = 'Tree unchanged (derived artifacts)';

function useUtf8Console() {
  if (process.platform === 'win32') cp.spawnSync('cmd.exe', ['/d', '/c', 'chcp 65001>nul'], { stdio: 'inherit' });
}

function git(root, args) {
  const r = cp.spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: process.env });
  if (r.status !== 0) throw new Error(`git ${args[0]} indisponible`);
  return r.stdout;
}

/**
 * `check:fast` = `check:fast:static && test:unit`, et `check:fast:static` = une suite de `npm run X` :
 * mêmes commandes, même ordre, une preuve par commande. Séparé seulement si les définitions sont intactes.
 */
function splitBoutiqueFast(plan, root, chain, unitIntact) {
  const index = plan.findIndex(step => ['Boutique fast gates', 'Boutique static gates'].includes(step.label));
  if (index < 0) return plan;
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'public/boutique/package.json'), 'utf8'));
  if (['check:fast', 'check:fast:static'].some(name => pkg.scripts[name] !== chain[name])) return plan;
  const parts = chain['check:fast:static'].split(' && ');
  const fast = plan[index];
  const complete = fast.label === 'Boutique fast gates';
  if (!parts.every(part => /^npm run [\w:-]+$/.test(part)) || (complete && !unitIntact())) return plan;
  const out = [...plan];
  out.splice(index, 1,
    ...parts.map(part => {
      const script = part.slice('npm run '.length);
      return { ...fast, label: STATIC_PREFIX + script, argv: ['--prefix', 'public/boutique', 'run', script] };
    }),
    // Même périmètre que `test:unit`, joué avec une preuve par suite.
    ...(complete ? [{ ...suiteStep(process.execPath, ['--boutique-unit']), label: 'Boutique unit tests' }] : []));
  return out;
}

const suiteStep = (node, argv) => ({ file: node, argv: ['scripts/run-staged-related-tests.js', ...argv] });

/**
 * Certifications : mêmes fichiers de test, jest.unit.config.js (mêmes environnement, délais et mocks que
 * jest.config.js, seuls roots/testMatch diffèrent). Une suite déjà prouvée n'est pas rejouée.
 */
function shareCertifications(plan) {
  return plan.map(step => {
    const [tool, ...rest] = step.argv || [];
    const tests = rest.slice(0, -2);
    return / certification invariants$/.test(step.label) && tool === 'jest' && rest.slice(-2).join(' ') === '--runInBand --silent'
      && tests.length && tests.every(t => /^tests\/unit\/.+\.test\.js$/.test(t))
      ? { label: step.label, ...suiteStep(process.execPath, ['--files', tests.join(',')]) } : step;
  });
}

/** Contrôles peu coûteux d'abord ; l'ordre relatif est conservé dans chaque groupe. */
function orderPlan(plan) {
  const body = plan.filter(step => step.label !== LAST);
  return [
    ...body.filter(step => !HEAVY.test(step.label)),
    ...body.filter(step => HEAVY.test(step.label)),
    ...plan.filter(step => step.label === LAST),
  ];
}

const canonicalPlan = (plan, { root, chain, unitIntact }) => orderPlan(shareCertifications(splitBoutiqueFast(plan, root, chain, unitIntact)));

function isResumable(step) {
  if (step.fn || step.pendingExit !== undefined) return false;
  if (step.label.startsWith(STATIC_PREFIX)) return !NETWORK_SCRIPTS.has(step.label.slice(STATIC_PREFIX.length));
  return RESUMABLE.has(step.label);
}

/** Contrôle statique reprenable : ni suite de tests, ni réseau, ni générateur. */
const isStatic = step => isResumable(step) && !HEAVY.test(step.label) && step.label !== 'Changed unit tests';

/** Empreinte de ce qu'un contrôle a dit, indépendante du système : couleurs, chemins, durées et dates neutralisés. */
function outputDigest(root, ...streams) {
  const base = root.replace(/\\/g, '/');
  const text = streams.map(s => String(s || '')).join('\n').replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '').replace(/\\/g, '/')
    .replaceAll(base, '.')
    .replace(/\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+Z?)?/g, '<date>')
    .replace(/\b\d+(?:[.,]\d+)?\s?(?:ms|s)\b/g, '<durée>')
    .split('\n').map(line => line.trimEnd()).filter(Boolean).join('\n');
  return crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/** Toutes les anomalies peu coûteuses en une passe, sans lancer de suite. */
function runAdmin(plan, { runPlan, restore, extra = () => {} }) {
  const body = plan.filter(step => step.label !== LAST);
  const cheap = body.filter(step => !HEAVY.test(step.label));
  const failures = [];
  try { extra(); } catch (error) { failures.push(error.message); }
  for (const step of cheap) {
    try { runPlan([step]); } catch (error) { failures.push(error.message); }
  }
  try { restore(); } catch (error) { failures.push(error.message); }
  return { ran: cheap.length, skipped: body.length - cheap.length, failures };
}

function openResume(root, { derived }) {
  return require('./unit-resume').openUnitResume(root, {
    isValid: report => report?.success === true && report.kind === 'preflight-gate-v1',
    derived: [...derived], regenerated: true, env: { ...process.env, KOMERCE_PREFLIGHT_RESUME: '1' },
  });
}

function createResume(engine, { baseSha, headSha, reused, prepared = new Set(), day = new Date().toISOString().slice(0, 10) }) {
  const key = step => ['qualify-gate-v4', day, baseSha, headSha, step.label, step.cwd || '', step.file, ...step.argv];
  return {
    covered: step => prepared.has(step.label),
    lookup(step) {
      const report = isResumable(step) ? engine?.read(key(step)) : null;
      if (report) reused.push(step);
      return report || null;
    },
    begin(step) { return isResumable(step) && engine?.resync() ? Date.now() : null; },
    pass(step, started, out) {
      if (started !== null) engine.write(key(step), { success: true, kind: 'preflight-gate-v1', out }, Date.now() - started);
    },
    // Un échec plus récent retire l'acquis antérieur du même contrôle.
    fail(step) { engine?.forget(key(step)); },
  };
}

function writeReport(root, { headSha, baseSha, rows, totalMs, phases }) {
  const dir = path.resolve(root, git(root, ['rev-parse', '--git-path', 'komerce-proof']).trim());
  fs.mkdirSync(dir, { recursive: true });
  const lines = [`# Qualification ${headSha.slice(0, 12)} (base ${baseSha.slice(0, 12)})`, '',
    `Durée totale : ${(totalMs / 1000).toFixed(1)} s`, '',
    ...Object.entries(phases).map(([name, ms]) => `- ${name} : ${(ms / 1000).toFixed(1)} s`), '', '| Étape | Statut | Durée (s) |', '| --- | --- | --- |',
    ...rows.map(r => `| ${r.label} | ${r.status} | ${(r.ms / 1000).toFixed(1)} |`), ''];
  const file = path.join(dir, `${headSha}-${Date.now()}.md`);
  fs.writeFileSync(file, '\uFEFF' + lines.join('\n'), 'utf8'); // BOM : lisible par PowerShell 5
  return file;
}

function runQualification(plan, o) {
  require('../gov-headers').assertNoPlaceholders(o.root, o.baseSha);
  const started = Date.now();
  const previous = { resume: process.env.KOMERCE_PREFLIGHT_RESUME, base: process.env.KOMERCE_PREFLIGHT_RESUME_BASE };
  process.env.KOMERCE_PREFLIGHT_RESUME = '1';
  process.env.KOMERCE_PREFLIGHT_RESUME_BASE = o.baseSha;
  const rows = [];
  const journal = (step, index, status, ms, out) => {
    rows.push({ label: step.label, status, ms, out });
    o.journal(step, index, status, ms);
  };
  const phases = { preparation: 0, impact: 0, execution: 0, verification: 0 };
  let mark = Date.now();
  const lap = name => { phases[name] += Date.now() - mark; mark = Date.now(); };
  try {
    // PREPARE. L'empreinte n'est ouverte que sur un arbre stabilisé.
    let engine = openResume(o.root, o);
    lap('impact');
    const prepareKey = ['prepare-v1', o.headSha];
    if (engine?.read(prepareKey)) console.log('PREPARATION — déjà prouvée pour ce candidat.');
    else {
      const since = Date.now();
      o.prepare();
      engine?.write(prepareKey, { success: true, kind: 'preflight-gate-v1' }, Date.now() - since);
    }
    lap('preparation');
    // IMPACT puis QUALIFY.
    const reused = [];
    const resume = createResume(engine, { ...o, reused });
    lap('impact');
    const pending = o.runPlan(plan, false, journal, { resume });
    lap('execution');
    // Les reprises ne valent que si rien n'a bougé ; sinon les étapes reprises sont réellement jouées.
    if (reused.length && !engine.stillValid()) {
      console.log(`\n  Reprise invalidée pour ${reused.length} gate(s) : exécution réelle.`);
      o.runPlan([...reused, ...plan.filter(step => step.label === LAST)], false, journal);
    }
    lap('verification');
    o.verifyFinal();
    // SEAL puis SIGN. Une étape rejouée après invalidation remplace sa première ligne.
    const steps = [...new Map(rows.map(row => [row.label, row])).values()];
    require('../ci-local-proof').record(o.root, { head: o.headSha, base: o.baseSha, steps, level: o.level });
    lap('verification');
    const report = writeReport(o.root, { ...o, rows, phases, totalMs: Date.now() - started });
    console.log(`\n  Durées : ${Object.entries(phases).map(([n, ms]) => `${n} ${(ms / 1000).toFixed(1)} s`).join(', ')}\n  Rapport : ${report}`);
    return pending;
  } catch (error) {
    require('../ci-local-proof').invalidate(o.root, o.headSha);
    throw error;
  } finally {
    for (const [name, value] of [['KOMERCE_PREFLIGHT_RESUME', previous.resume], ['KOMERCE_PREFLIGHT_RESUME_BASE', previous.base]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

module.exports = { HEAVY, RESUMABLE, NETWORK_SCRIPTS, isResumable, isStatic, outputDigest, useUtf8Console, splitBoutiqueFast, shareCertifications, orderPlan, canonicalPlan, runAdmin, openResume, createResume, runQualification };
