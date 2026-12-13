'use strict';

const { readFileSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const triage = require('../../docs/recette/G6_TRIAGE_149.json');
const matrix = require('../../docs/recette/G6_PRE_STRESS_BUSINESS_SCENARIOS.json');
const root = path.resolve(__dirname, '../..');
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const args = process.argv.slice(2);
if (args.length % 2 || (args.length && git('status', '--porcelain', '--untracked-files=no'))) {
  throw new Error('Utiliser des paires rapport.json SHA et un checkout propre.');
}
const reports = [];
for (let index = 0; index < args.length; index += 2) {
  const sha = args[index + 1];
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('SHA exécuté complet requis.');
  git('merge-base', '--is-ancestor', sha, 'HEAD');
  const changed = git('diff', '--name-only', sha, 'HEAD').split('\n').filter(Boolean);
  if (changed.some(file => !/^(?:docs\/recette\/G6_|tests\/|scripts\/recette\/g6-pilotage\.cjs$)/.test(file))) {
    throw new Error(`Code ou configuration modifiés depuis ${sha}. Un nouveau rapport est requis.`);
  }
  const report = read(args[index]);
  if (!Array.isArray(report.testResults)) throw new Error('Rapport Jest invalide.');
  reports.push({ sha, changed: new Set(changed), suites: report.testResults });
}
function findResult({ file, title }) {
  for (const { sha, changed, suites } of reports) {
    if (changed.has(file)) continue;
    const suite = suites.find(s => path.resolve(s.name) === path.join(root, file));
    const exact = suite?.assertionResults?.filter(a => a.title === title && ['passed', 'failed'].includes(a.status)) ?? [];
    if (exact.length === 1 && (exact[0].status === 'failed' || suite.status !== 'failed')) {
      return { status: exact[0].status, sha };
    }
  }
  return null;
}
const markdown = value => String(value ?? '—').replaceAll('|', '\\|').replaceAll('\n', ' ');
const scenarios = new Map(matrix.scenarios.map(s => [s.id, []]));
const cells = new Map();
for (const cell of triage.cells) {
  const id = cell.key.split('-')[0];
  if (!scenarios.has(id) || cells.has(cell.key)) throw new Error(`Cellule invalide : ${cell.key}`);
  const profile = ['N26', 'N39'].includes(id) ? cell.key.split('-')[1] : id;
  const candidates = triage.test_candidates_by_profile[profile] ?? [];
  const reviewed = cell.assertions ?? [];
  const results = reviewed.map(findResult);
  const status = results.length && results.every(r => r?.status === 'passed') ? 'CERTIFIÉ'
    : cell.defaut && results.some(r => r?.status === 'failed') ? 'DÉFAUT' : cell.statut;
  // A partial test can be reported green without certifying the entire cell.
  const partial = cell.partial_assertions ?? [];
  const evidence = [...(reviewed.length ? reviewed : candidates), ...partial];
  const seen = new Set();
  const proof = evidence.filter(assertion => {
    const key = assertion.file + '\u0000' + assertion.title;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(assertion => {
    const result = findResult(assertion);
    const label = result ? `${result.status === 'passed' ? 'vert' : 'rouge'} sur ${result.sha.slice(0, 8)}` : 'candidat';
    const qualifier = partial.some(a => a.file === assertion.file && a.title === assertion.title) ? ' — partiel' : '';
    return `${assertion.file} · ${assertion.title} (${label}${qualifier})`;
  }).join(' / ');
  const row = { ...cell, status, proof };
  cells.set(cell.key, row);
  scenarios.get(id).push(row);
}
if (cells.size !== 149 || scenarios.size !== 46 || [...scenarios.values()].some(rows => !rows.length)) {
  throw new Error('Périmètre attendu : 46 scénarios et 149 cellules.');
}
for (const row of cells.values()) {
  const refs = row.mutualisation?.references;
  if (!refs?.length || !row.mutualisation.chemins?.length || row.status === 'CERTIFIÉ' || row.status === 'DÉFAUT') continue;
  if (!refs.every(key => cells.get(key)?.status === 'CERTIFIÉ')) continue;
  row.status = 'MUTUALISÉ';
  row.proof = `${refs.join(', ')} · ${row.mutualisation.chemins.join(', ')} · ${row.mutualisation.justification}`;
}
const green = row => ['CERTIFIÉ', 'MUTUALISÉ'].includes(row.status);
const counts = ['CERTIFIÉ', 'MUTUALISÉ', 'HISTORIQUE', 'À ÉCRIRE', 'DÉFAUT']
  .map(status => `${status} ${[...cells.values()].filter(row => row.status === status).length}`);
const output = [
  '# G6 — Pilotage des preuves',
  '',
  `**${[...cells.values()].filter(green).length}/149 CERTIFIÉ + MUTUALISÉ** · ${counts.join(' · ')}`,
  '',
  reports.length ? `Rapports techniques locaux. SHA testés ${[...new Set(reports.map(r => r.sha))].join(', ')}.`
    : 'Rapport Jest courant absent. Les références ci-dessous signalent les preuves à rapprocher.',
  'La qualification technique locale et la certification opérationnelle staging ont chacune leur verdict.',
  '',
  '| Scénario | Verdict technique | Preuve | Reste à faire |',
  '|---|---|---|---|',
  ...[...scenarios].map(([id, rows]) => {
    const statuses = [...new Set(rows.map(r => r.status))].join(' / ');
    const proof = [...new Set(rows.map(r => r.proof || r.historique).filter(Boolean))].join(' / ');
    const remaining = [...new Set(rows.filter(r => !green(r)).map(r => r.reste))].join(' / ');
    return `| ${[id, `${rows.filter(green).length}/${rows.length} · ${statuses}`, proof, remaining].map(markdown).join(' | ')} |`;
  }),
  '',
  '| Cellule | Verdict | Preuve ou candidat | Reste à faire |',
  '|---|---|---|---|',
  ...[...cells.values()].map(row => `| ${[row.key, row.status, [row.proof, row.historique].filter(Boolean).join(' / '),
    green(row) ? '' : row.reste].map(markdown).join(' | ')} |`),
];
process.stdout.write(output.join('\n') + '\n');
