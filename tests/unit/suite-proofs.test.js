/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const { openUnitResume } = require('../../scripts/lib/unit-resume');

// Sous un hook git, GIT_DIR désigne le dépôt réel. Jest isole process.env : les sous-processus doivent le recevoir explicitement.
for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key)) delete process.env[key];

const A = 'tests/unit/a.test.js';
const B = 'tests/unit/b.test.js';
let root;
const at = rel => path.join(root, rel);
const put = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
const git = (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + at('.git/none'), ...args], { cwd: root, encoding: 'utf8', env: process.env });
  if (r.status !== 0) throw new Error(r.stderr);
};
const settle = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2100);
const open = (env = {}) => openUnitResume(root, { isValid: () => false, env: { KOMERCE_PREFLIGHT_RESUME: '1', ...env }, log: () => {} });
const report = (files, success = true) => ({ success, testResults: files.map(f => ({ name: at(f), status: 'passed', startTime: 0, endTime: 5, assertionResults: [{ status: 'passed' }] })) });
const proven = (env, context = 'ctx') => { const e = open(env); return [A, B].filter(f => e?.readSuite(context, f)); };

/** Processus réel sous l'enregistreur ; le « lanceur » est dans node_modules/jest-runner comme dans Jest. */
function run(engine, bodies) {
  const trace = engine.record([A, B]);
  const runner = at('node_modules/jest-runner/run.js');
  const r = spawnSync(process.execPath, [...trace.nodeArgs, runner], { cwd: root, encoding: 'utf8',
    env: { ...process.env, ...trace.env, BODY_A: bodies[A], BODY_B: bodies[B] } });
  if (r.status !== 0) throw new Error(r.stderr);
  return trace.read();
}

jest.setTimeout(60_000);
// Une fixture par test, vieillies ensemble : le module refuse les écritures trop récentes.
const fixtures = [];
const fixture = () => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kmc-suites-')));
  git('init', '-q');
  put('.gitignore', 'node_modules/\n');
  put('package.json', '{}');
  for (const f of [A, B, 'services/a.js', 'services/b.js', 'services/commun.js', 'css/x.css', 'autre.md']) put(f, f);
  put('node_modules/jest-runner/run.js', `const fs = require('fs');
for (const [f, body] of [['${A}', process.env.BODY_A], ['${B}', process.env.BODY_B]]) { fs.readFileSync(f, 'utf8'); require('../test-body')(body); }`);
  put('node_modules/test-body.js', 'module.exports = body => new Function("require", body)(require);');
  git('add', '.'); git('commit', '-qm', 'x');
  return root;
};
beforeAll(() => { for (let i = 0; i < 6; i++) fixtures.push(fixture()); settle(); });
beforeEach(() => { root = fixtures.pop(); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const read = (...files) => files.map(f => `require('fs').readFileSync('${f}');`).join('');
const prove = bodies => { const e = open(); const trace = run(e, bodies); e.writeSuites('ctx', [A, B], report([A, B]), trace); return trace; };
const change = (rel, text = 'modifié') => { put(rel, text); git('add', '-A'); git('commit', '-qm', rel); };

test('modification ciblée, commune, neutre : seules les suites concernées sont invalidées', () => {
  prove({ [A]: read('services/a.js', 'services/commun.js', 'css/x.css'), [B]: read('services/b.js', 'services/commun.js') });
  expect(proven()).toEqual([A, B]);
  change('autre.md'); expect(proven()).toEqual([A, B]);
  change('css/x.css'); expect(proven()).toEqual([B]);
  change('services/commun.js'); expect(proven()).toEqual([]);
});

test('configuration ou lanceur modifié : tout est invalidé', () => {
  prove({ [A]: '', [B]: '' });
  change('package.json', '{"a":1}');
  expect(proven()).toEqual([]);
});

test('fichier absent créé, dossier listé enrichi : invalidation', () => {
  prove({ [A]: "require('fs').existsSync('services/nouveau.js')", [B]: "require('fs').readdirSync('css')" });
  change('css/y.css'); expect(proven()).toEqual([A]);
  change('services/nouveau.js'); expect(proven()).toEqual([]);
});

test('sous-processus ou lecture de .git : dépend de l’arbre entier', () => {
  const trace = prove({ [A]: "require('child_process').execFileSync('git', ['status'])", [B]: "require('fs').readFileSync('.git/HEAD')" });
  expect(trace.suites[A].doubt).toBe('sous-processus');
  expect(trace.suites[B].doubt).toBe('.git');
  expect(proven()).toEqual([A, B]);
  change('autre.md'); expect(proven()).toEqual([]);
});

test('un test qui lit le source d’un autre test ne déplace pas l’attribution', () => {
  const trace = prove({ [A]: read(B, 'services/a.js'), [B]: '' });
  expect(trace.suites[A].paths).toEqual(expect.arrayContaining([B, 'services/a.js']));
  expect(trace.suites[B].paths).not.toContain('services/a.js');
});

test('échec, trace absente, preuve altérée, autre configuration, environnement ou dépendances : refus', () => {
  const e = open(); const trace = run(e, { [A]: '', [B]: '' });
  e.writeSuites('ctx', [A, B], report([A, B], false), trace); expect(proven()).toEqual([]);
  e.writeSuites('ctx', [A, B], report([A, B]), null); expect(proven()).toEqual([]);
  e.writeSuites('ctx', [A, B], report([A, B]), trace); expect(proven()).toEqual([A, B]);
  expect(proven({}, 'autre')).toEqual([]);
  expect(proven({ FEATURE_X: '1' })).toEqual([]);
  const base = at('.git/komerce-unit-resume-v2');
  const files = fs.readdirSync(base).flatMap(d => fs.readdirSync(path.join(base, d)).filter(f => f.startsWith('suite-')).map(f => path.join(base, d, f)));
  const good = files.map(f => fs.readFileSync(f));
  files.forEach(f => fs.writeFileSync(f, zlib.gzipSync(zlib.gunzipSync(fs.readFileSync(f)).toString().replace('"passed"', '"todo"'))));
  expect(proven()).toEqual([]);
  files.forEach(f => fs.writeFileSync(f, 'tronqué'));
  expect(proven()).toEqual([]);
  files.forEach((f, i) => fs.writeFileSync(f, good[i]));
  expect(proven()).toEqual([A, B]);
  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 24 * 3600 * 1000);
  expect(proven()).toEqual([]);
  jest.restoreAllMocks();
  put('node_modules/dep.js', 'x'); settle();
  expect(proven()).toEqual([]);
});
