/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { VERSION, probeChangeTime, openUnitResume } = require('../../scripts/lib/unit-resume');

const BATCH = ['a.test.js', 'b.test.js'];
const REPORT = { success: true, n: 2 };
const ON = { KOMERCE_PREFLIGHT_RESUME: '1' };
let root; let logs;

const git = (...args) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + path.join(root, '.git', 'hooks-disabled-fixture'), ...args], { cwd: root, encoding: 'utf8', env });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
};
const at = (...p) => path.join(root, ...p);
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Les écritures de la fixture doivent être assez anciennes : le module refuse les ctime trop récents. */
const settle = () => sleep(2100);
const open = (env = ON) => openUnitResume(root, { isValid: r => r?.success === true, env, log: m => logs.push(m) });
const proofs = () => {
  const base = at('.git', VERSION);
  return fs.readdirSync(base).flatMap(k => fs.readdirSync(path.join(base, k)).map(f => path.join(base, k, f)));
};

jest.setTimeout(30_000);

beforeEach(() => {
  logs = [];
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kmc-resume-')));
  git('init', '-q');
  fs.writeFileSync(at('.gitignore'), 'node_modules/\n.env\n');
  fs.writeFileSync(at('src.js'), 'one');
  fs.mkdirSync(at('node_modules', 'dep'), { recursive: true });
  fs.writeFileSync(at('node_modules', 'dep', 'index.js'), 'AAAA');
  fs.writeFileSync(at('package-lock.json'), '{}');
  git('add', '.');
  git('commit', '-qm', 'x');
  settle();
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test('preuve persistée puis réutilisée, dans un ordre de lot exact', () => {
  open().write(BATCH, REPORT, 1500);
  const next = open();
  expect(next.read(BATCH)).toEqual(REPORT);
  expect(next.read([...BATCH].reverse())).toBeNull();
  expect(next.stats).toMatchObject({ reused: 1, savedMs: 1500 });
  expect(next.stillValid()).toBe(true);
});

test('dépendance modifiée à taille et mtime identiques, lockfile inchangé : preuve refusée', () => {
  open().write(BATCH, REPORT, 1);
  const file = at('node_modules', 'dep', 'index.js');
  const st = fs.statSync(file);
  fs.writeFileSync(file, 'BBBB');
  fs.utimesSync(file, st.atime, st.mtime);
  expect(fs.statSync(file).size).toBe(st.size);
  settle();
  expect(open().read(BATCH)).toBeNull();
});

test('dépendance modifiée puis restaurée pendant l’exécution : preuve refusée', () => {
  const run = open();
  const file = at('node_modules', 'dep', 'index.js');
  fs.writeFileSync(file, 'BBBB');
  run.write(BATCH, REPORT, 1);
  fs.writeFileSync(file, 'AAAA');
  settle();
  expect(run.stillValid()).toBe(false);
  expect(open().read(BATCH)).toBeNull();
});

test('fichier suivi réécrit à l’identique : ce lot n’est pas conservé, le suivant oui', () => {
  const run = open();
  fs.writeFileSync(at('src.js'), 'one');
  run.write(BATCH, REPORT, 1);
  expect(logs.join('\n')).toMatch(/Lot non conservé : src\.js/);
  run.write(['c.test.js'], REPORT, 1);
  const next = open();
  expect(next.read(BATCH)).toBeNull();
  expect(next.read(['c.test.js'])).toEqual(REPORT);
});

test('nouveau commit, environnement ou fichier ignoré différent : preuve refusée', () => {
  open().write(BATCH, REPORT, 1);
  expect(open({ ...ON, FEATURE_X: '1' }).read(BATCH)).toBeNull();
  fs.writeFileSync(at('.env'), 'A=1');
  expect(open().read(BATCH)).toBeNull();
  fs.rmSync(at('.env'));
  expect(open().read(BATCH)).toEqual(REPORT);
  git('commit', '-q', '--allow-empty', '-m', 'y');
  expect(open().read(BATCH)).toBeNull();
});

test('nouvelle fenêtre de terminal : preuve conservée', () => {
  open({ ...ON, WT_SESSION: 'a' }).write(BATCH, REPORT, 1);
  expect(open({ ...ON, WT_SESSION: 'b' }).read(BATCH)).toEqual(REPORT);
});

test('projection dérivée régénérée : contenu inclus dans l’empreinte, toute autre modification bloque', () => {
  const derived = () => openUnitResume(root, { isValid: r => r?.success === true, derived: ['src.js'], env: ON, log: m => logs.push(m) });
  fs.writeFileSync(at('src.js'), 'gen-1');
  derived().write(BATCH, REPORT, 1);
  fs.writeFileSync(at('src.js'), 'gen-1');
  expect(derived().read(BATCH)).toEqual(REPORT);
  fs.writeFileSync(at('src.js'), 'gen-2');
  expect(derived().read(BATCH)).toBeNull();
  fs.writeFileSync(at('autre.js'), 'x');
  expect(derived()).toBeNull();
  expect(logs.at(-1)).toMatch(/non propre : autre\.js/);
});

test('preuve corrompue, falsifiée ou étrangère : refusée', () => {
  open().write(BATCH, REPORT, 1);
  const [file] = proofs();
  const good = fs.readFileSync(file, 'utf8');
  for (const bad of ['{', good.replace('"n":2', '"n":3'), good.replace(/"key":"[^"]+"/, '"key":"autre"')]) {
    fs.writeFileSync(file, bad);
    expect(open().read(BATCH)).toBeNull();
  }
  fs.writeFileSync(file, good);
  expect(open().read(BATCH)).toEqual(REPORT);
});

test('rapport invalide jamais écrit ; subdivision mémorisée sans valoir succès', () => {
  const run = open();
  run.write(BATCH, { success: false }, 1);
  run.writeSplit(BATCH, 1);
  const next = open();
  expect(next.read(BATCH)).toBeNull();
  expect(next.readSplit(BATCH)).toBe(1);
  expect(next.readSplit(['autre.test.js'])).toBe(0);
});

test('reprise inactive : CI, sans option, arbre modifié, fichier masqué, écriture trop récente, lien externe', () => {
  expect(open({ ...ON, CI: 'true' })).toBeNull();
  expect(open({})).toBeNull();
  fs.writeFileSync(at('src.js'), 'two');
  expect(open()).toBeNull();
  git('update-index', '--assume-unchanged', 'src.js');
  expect(open()).toBeNull();
  git('update-index', '--no-assume-unchanged', 'src.js');
  git('checkout', '--', 'src.js');
  expect(open()).not.toBeNull();
  fs.writeFileSync(at('node_modules', 'dep', 'new.js'), 'x');
  expect(open()).toBeNull();
  if (process.platform !== 'win32') {
    fs.symlinkSync(os.tmpdir(), at('node_modules', 'ext'));
    settle();
    expect(open()).toBeNull();
    expect(logs.at(-1)).toMatch(/lien hors du dépôt/);
  }
  expect(logs.join('\n')).toMatch(/arbre de travail non propre[\s\S]*fichier masqué à git[\s\S]*modifiées à l’instant/);
});

test('le volume courant actualise bien le ctime, et la sonde ne laisse pas de fichier', () => {
  const dir = at('node_modules');
  const before = fs.readdirSync(dir);
  expect(probeChangeTime(dir)).not.toBeNull();
  expect(fs.readdirSync(dir)).toEqual(before);
});
