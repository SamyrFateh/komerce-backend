/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const cp = require('child_process');

// Isolation : sous un hook git, GIT_INDEX_FILE/GIT_DIR pointent le dépôt hôte (corruption d'index).
function cleanEnv() { return Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))); }
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const runner = require('../../scripts/setup-hooks-runner');
const lp = require('../../scripts/ci-local-proof');

function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'komerce-hooks-'));
  const git = (...args) => cp.execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: cleanEnv() }).trim();
  git('init', '-q');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  // Le hook appelle le vérificateur du dépôt poussé.
  fs.symlinkSync(path.join(ROOT, 'scripts'), path.join(dir, 'scripts'), 'junction');
  const head = git('rev-parse', 'HEAD');
  return { dir, git, head };
}

function prePush(dir, stdin) {
  return cp.spawnSync('sh', [path.join(ROOT, 'scripts/hooks/pre-push')], { cwd: dir, input: stdin, encoding: 'utf8', env: cleanEnv() });
}

/** Preuve sans changement à valider (base = tête) : la liste exigée est vide, l'identité reste vérifiée. */
function prove(dir, head, level = 'full') {
  const body = JSON.stringify({ v: lp.VERSION, level, head, base: head, steps: [], at: new Date().toISOString(),
    tree: cp.execFileSync('git', ['rev-parse', `${head}^{tree}`], { cwd: dir, encoding: 'utf8', env: cleanEnv() }).trim() });
  const file = path.join(dir, '.git/komerce-proof', `${head}${level === 'quick' ? '.quick' : ''}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ body, signer: null, signature: null, seal: require('crypto').createHash('sha256').update(body).digest('hex') }));
  return file;
}

describe('hook pre-push : qualification déjà acquise', () => {
  test('refuse sans preuve, accepte le commit prouvé, ignore les suppressions, refuse une preuve altérée', () => {
    const { dir, head } = tempRepo();
    const line = `refs/heads/b ${head} refs/heads/b ${'0'.repeat(40)}\n`;
    const refused = prePush(dir, line);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toContain('npm run pr:preflight');
    expect(refused.stdout).toContain('aucune-preuve');

    const file = prove(dir, head);
    expect(prePush(dir, line)).toMatchObject({ status: 0, stdout: '' });
    expect(prePush(dir, `(delete) ${'0'.repeat(40)} refs/heads/b ${head}\n`).status).toBe(0);
    expect(prePush(dir, '').status).toBe(0);

    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('full', 'fuII'));
    expect(prePush(dir, line).stdout).toContain('preuve-corrompue');
  });

  test('marqueur géré : réinstallable par setup-hooks, distinct d’un hook personnel', () => {
    expect(fs.readFileSync(path.join(ROOT, 'scripts/hooks/pre-push'), 'utf8')).toMatch(/KOMERCE-HOOK/);
  });
});

describe('setup-hooks.sh : installation du pre-push léger', () => {
  function withInstaller() {
    const repo = tempRepo();
    fs.rmSync(path.join(repo.dir, 'scripts'));
    fs.mkdirSync(path.join(repo.dir, 'scripts/hooks'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'scripts/hooks/pre-push'), path.join(repo.dir, 'scripts/hooks/pre-push'));
    const run = () => cp.execFileSync('bash', [path.join(ROOT, 'scripts/setup-hooks.sh')], { cwd: repo.dir, encoding: 'utf8', env: cleanEnv() });
    return { ...repo, run, hook: path.join(repo.dir, '.git/hooks/pre-push') };
  }

  test('installe le pre-push géré et remplace une ancienne version gérée', () => {
    const { run, hook } = withInstaller();
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\n# KOMERCE-HOOK ancien\nexit 1\n');
    expect(run()).toContain('tampon pr:preflight vert');
    expect(fs.readFileSync(hook, 'utf8')).toContain('pre-push-proof v4');
    if (process.platform !== 'win32') {
      expect(fs.statSync(hook).mode & 0o111).toBeTruthy();
    }
  });

  test('conserve un pre-push personnel', () => {
    const { run, hook } = withInstaller();
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\nexit 0\n');
    expect(run()).toContain('Hook pre-push personnel conserve');
    expect(fs.readFileSync(hook, 'utf8')).toBe('#!/bin/sh\nexit 0\n');
  });
});

describe('setup-hooks-runner', () => {
  test('commande par plateforme', () => {
    expect(runner.installerCommand('linux')).toEqual(['bash', ['scripts/setup-hooks.sh']]);
    expect(runner.installerCommand('win32')[0]).toBe('powershell.exe');
    expect(runner.installerCommand('win32')[1]).toContain('scripts/setup-hooks.ps1');
  });

  test('ensureInstalled : jamais en CI ni hors dépôt ; hook géré à jour ou hook personnel conservés', () => {
    const exec = jest.fn();
    expect(runner.ensureInstalled({ env: { CI: 'true' }, exec, exists: () => false })).toBe(false);
    expect(runner.ensureInstalled({ env: {}, exec, exists: () => false })).toBe(false);
    expect(runner.ensureInstalled({ env: {}, exec, exists: () => true, read: () => '# KOMERCE-HOOK v2' })).toBe(false);
    expect(runner.ensureInstalled({ env: {}, exec, exists: () => true, read: () => '#!/bin/sh\nexit 0' })).toBe(false);
    expect(exec).not.toHaveBeenCalled();
  });

  test('ensureInstalled : un hook géré périmé est réinstallé (mise à jour propagée)', () => {
    const exec = jest.fn();
    const read = file => (file.includes(path.join('scripts', 'hooks')) ? '# KOMERCE-HOOK v2' : '# KOMERCE-HOOK v1');
    expect(runner.ensureInstalled({ env: {}, exec, exists: () => true, read, platform: 'linux' })).toBe(true);
    expect(exec).toHaveBeenCalledTimes(1);
  });

  test('ensureInstalled : installe silencieusement si le pre-push manque, sans jamais faire échouer l’appelant', () => {
    const exists = file => !file.endsWith('pre-push');
    const exec = jest.fn();
    expect(runner.ensureInstalled({ env: {}, exec, exists, platform: 'linux' })).toBe(true);
    expect(exec).toHaveBeenCalledWith('bash', ['scripts/setup-hooks.sh'], expect.objectContaining({ stdio: 'ignore' }));
    const failing = jest.fn(() => { throw new Error('bash absent'); });
    expect(runner.ensureInstalled({ env: {}, exec: failing, exists })).toBe(false);
  });

  test('install délègue à l’installateur avec la sortie visible par défaut', () => {
    const exec = jest.fn();
    runner.install({ exec, platform: 'linux' });
    expect(exec).toHaveBeenCalledWith('bash', ['scripts/setup-hooks.sh'], expect.objectContaining({ stdio: 'inherit' }));
  });
});

test('le prévol rapide autorise le commit exact sur une branche de PR, jamais main ni un tag', () => {
  const { dir, head } = tempRepo();
  const line = remote => `refs/heads/b ${head} ${remote} ${'0'.repeat(40)}\n`;
  prove(dir, head, 'quick');
  expect(prePush(dir, line('refs/heads/feat/b')).status).toBe(0);
  expect(prePush(dir, line('refs/heads/main')).status).toBe(1);
  expect(prePush(dir, line('refs/tags/v1')).status).toBe(1);
});
