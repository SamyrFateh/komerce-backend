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
const fs = require('fs');
const path = require('path');

const HEAVY = /unit tests|Related unit|Boutique fast gates|Feature invariants|certification invariants|Provider proof unit|Recette targeted/i;
// Suites Jest hermétiques, reprises à arbre, base et environnement identiques (même doctrine que F08).
const JEST_RESUMABLE = /^(?:Related unit tests|Catalog \+ sourcing certification invariants|Supplier execution certification invariants)$/;
const LAST = 'Tree unchanged (derived artifacts)';

/** Chemins qui ne peuvent influencer les tests Boutique, sauf s'ils y sont cités. */
const UNRELATED = /^(?:docs\/|migrations\/|\.github\/|[^/]+\.md$)/;

function useUtf8Console() {
  if (process.platform === 'win32') cp.spawnSync('cmd.exe', ['/d', '/c', 'chcp 65001>nul'], { stdio: 'inherit' });
}

function git(root, args) {
  const r = cp.spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args[0]} indisponible`);
  return r.stdout;
}

/** `check:fast` = `check:fast:static && test:unit` : séparé seulement si cette définition est intacte. */
function splitBoutiqueFast(plan, root, visualChain, unitStep) {
  const index = plan.findIndex(step => step.label === 'Boutique fast gates');
  if (index < 0) return plan;
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'public/boutique/package.json'), 'utf8'));
  if (pkg.scripts['check:fast'] !== visualChain['check:fast']) return plan;
  const fast = plan[index];
  const out = [...plan];
  out.splice(index, 1,
    { ...fast, label: 'Boutique static gates', argv: ['--prefix', 'public/boutique', 'run', 'check:fast:static'] },
    { ...unitStep(), label: 'Boutique unit tests' });
  return out;
}

/**
 * Contrôles peu coûteux d'abord ; l'ordre relatif est conservé dans chaque groupe. Les gates
 * reprenables passent après la restauration : leur preuve exige un arbre identique à HEAD.
 */
function orderPlan(plan, restore, resumable = () => false) {
  const body = plan.filter(step => step.label !== LAST);
  const late = step => HEAVY.test(step.label) || resumable(step);
  return [
    ...body.filter(step => !late(step)),
    { label: 'Restore CI projections', file: '(preflight)', argv: [], fn: restore },
    ...body.filter(step => resumable(step) && !HEAVY.test(step.label)),
    ...body.filter(step => HEAVY.test(step.label)),
    ...plan.filter(step => step.label === LAST),
  ];
}

/** Toutes les anomalies peu coûteuses en une passe, sans lancer de suite. */
function runAdmin(plan, { runPlan, restore }) {
  const body = plan.filter(step => step.label !== LAST);
  const cheap = body.filter(step => !HEAVY.test(step.label));
  const failures = [];
  for (const step of cheap) {
    try { runPlan([step]); } catch (error) { failures.push(error.message); }
  }
  try { restore(); } catch (error) { failures.push(error.message); }
  return { ran: cheap.length, skipped: body.length - cheap.length, failures };
}

/** Surface des tests Boutique : tout sauf les chemins sans rapport qu'aucun source Boutique ne cite. */
function boutiqueSurface(root) {
  const { extractRefs } = require('../ci-input-fingerprint');
  const refs = new Set();
  const files = git(root, ['ls-files', '-z', 'public/boutique']).split('\0')
    .filter(f => /\.(?:js|cjs|mjs|json)$/.test(f));
  for (const file of files) for (const ref of extractRefs(fs.readFileSync(path.join(root, file), 'utf8'))) refs.add(ref);
  const list = [...refs];
  return file => !UNRELATED.test(file) || list.some(r => file === r || file.startsWith(r + '/'));
}

function openResumes(root, { derived }) {
  const { openUnitResume } = require('./unit-resume');
  const isValid = report => report?.success === true && report.kind === 'preflight-gate-v1';
  const env = { ...process.env, KOMERCE_PREFLIGHT_RESUME: '1' };
  const scopedEnv = { ...env };
  delete scopedEnv.KOMERCE_PREFLIGHT_RESUME_BASE;
  return {
    tree: openUnitResume(root, { isValid, derived: [...derived], env }),
    boutique: openUnitResume(root, { isValid, derived: [...derived], env: scopedEnv, surface: boutiqueSurface(root) }),
  };
}

function createResume(engines, { baseSha, headSha, gateResumeEligible: eligibleGate, reused }) {
  const gateResumeEligible = step => eligibleGate(step) || JEST_RESUMABLE.test(step.label);
  const pick = step => (step.label === 'Boutique unit tests'
    ? { engine: engines.boutique, key: ['qualify-boutique-unit-v1', step.file, ...step.argv] }
    : { engine: engines.tree, key: ['qualify-gate-v1', baseSha, headSha, step.cwd || '', step.file, ...step.argv] });
  return {
    lookup(step) {
      if (!gateResumeEligible(step)) return false;
      const { engine, key } = pick(step);
      if (!engine || !engine.read(key)) return false;
      reused.push(step);
      return true;
    },
    begin(step) {
      if (!gateResumeEligible(step)) return null;
      const { engine } = pick(step);
      return engine && engine.resync() ? Date.now() : null;
    },
    pass(step, started) {
      if (started === null) return;
      const { engine, key } = pick(step);
      engine.write(key, { success: true, kind: 'preflight-gate-v1' }, Date.now() - started);
    },
  };
}

function writeReport(root, { headSha, baseSha, rows, totalMs }) {
  const dir = path.resolve(root, git(root, ['rev-parse', '--git-path', 'komerce-proof']).trim());
  fs.mkdirSync(dir, { recursive: true });
  const lines = [`# Qualification ${headSha.slice(0, 12)} (base ${baseSha.slice(0, 12)})`, '',
    `Durée totale : ${(totalMs / 1000).toFixed(1)} s`, '', '| Étape | Statut | Durée (s) |', '| --- | --- | --- |',
    ...rows.map(r => `| ${r.label} | ${r.status} | ${(r.ms / 1000).toFixed(1)} |`), ''];
  const file = path.join(dir, `${headSha}-${Date.now()}.md`);
  fs.writeFileSync(file, '\uFEFF' + lines.join('\n'), 'utf8'); // BOM : lisible par PowerShell 5
  return file;
}

function runQualification(plan, o) {
  const started = Date.now();
  const previous = { resume: process.env.KOMERCE_PREFLIGHT_RESUME, base: process.env.KOMERCE_PREFLIGHT_RESUME_BASE };
  process.env.KOMERCE_PREFLIGHT_RESUME = '1';
  process.env.KOMERCE_PREFLIGHT_RESUME_BASE = o.baseSha;
  const rows = [];
  const journal = (step, index, status, ms) => {
    rows.push({ label: step.label, status, ms });
    o.journal(step, index, status, ms);
  };
  try {
    const ordered = orderPlan(splitBoutiqueFast(plan, o.root, o.visualChain, o.boutiqueUnitStep), o.restore, o.gateResumeEligible);
    const engines = openResumes(o.root, o);
    const reused = [];
    const resume = createResume(engines, { ...o, reused });
    const pending = o.runPlan(ordered, false, journal, { resume, deduplicate: true });
    // Les reprises ne valent que si rien n'a bougé ; sinon les étapes reprises sont réellement jouées.
    const stale = reused.filter(step => !(step.label === 'Boutique unit tests' ? engines.boutique : engines.tree).stillValid());
    if (stale.length) {
      console.log(`\n  Reprise invalidée pour ${stale.length} gate(s) : exécution réelle.`);
      o.runPlan(stale, false, journal);
      o.restore();
    }
    const report = writeReport(o.root, { ...o, rows, totalMs: Date.now() - started });
    console.log(`\n  Rapport des durées : ${report}`);
    if (!pending.length) require('../ci-local-proof').record(o.root, { head: o.headSha, base: o.baseSha, steps: rows });
    return pending;
  } finally {
    for (const [name, value] of [['KOMERCE_PREFLIGHT_RESUME', previous.resume], ['KOMERCE_PREFLIGHT_RESUME_BASE', previous.base]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
}

module.exports = { HEAVY, JEST_RESUMABLE, UNRELATED, useUtf8Console, splitBoutiqueFast, orderPlan, runAdmin, boutiqueSurface, createResume, runQualification };
