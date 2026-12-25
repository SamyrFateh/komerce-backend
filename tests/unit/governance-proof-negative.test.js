/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const q = require('../../scripts/lib/local-qualification');
const lp = require('../../scripts/ci-local-proof');
const headers = require('../../scripts/gov-headers');

// Sous un hook git, GIT_DIR désignerait le dépôt réel et non la fixture.
for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key)) delete process.env[key];
let root; let env;
const git = (...args) => {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false',
    '-c', 'core.hooksPath=' + path.join(root, '.git', 'none'), ...args], { cwd: root, encoding: 'utf8', env: clean });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
};
const at = (...p) => path.join(root, ...p);
const put = (rel, text) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), text); };
const commit = message => { git('add', '-A'); git('commit', '-qm', message); return git('rev-parse', 'HEAD'); };

jest.setTimeout(30_000);

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kmc-neg-')));
  git('init', '-q');
  env = { KOMERCE_PROOF_KEY: path.join(root, '.git', 'key.pem') };
  put('scripts/a.js', "'use strict';\n");
});
afterEach(() => { jest.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

describe('en-têtes : rien de jugement n’est inventé', () => {
  test('squelette inséré, faits déduits, marqueur refusé tant qu’il reste', () => {
    const base = commit('base');
    put('services/b.js', "'use strict';\nrequire('../scripts/a');\n");
    commit('ajout');
    jest.spyOn(console, 'log').mockImplementation(() => {});
    expect(headers.insertMissing(root, base)).toEqual(['services/b.js']);
    const text = fs.readFileSync(at('services/b.js'), 'utf8');
    expect(text).toMatch(/@depends\s+scripts\/a\.js/);
    expect(text).toMatch(new RegExp('@criticality\\s+' + headers.MARKER));
    expect(() => headers.assertNoPlaceholders(root, base)).toThrow('services/b.js');
    expect(headers.insertMissing(root, base)).toEqual([]);
  });
});

describe('certification et transport', () => {
  let head; let entry;
  const run = () => lp.transport(root, { target: 'HEAD', signersRef: 'HEAD' });
  const qualify = steps => lp.record(root, { head, base: head, steps, env });

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    // lsTree hérite de l'environnement réel du processus (GIT_DIR sous hook) : empreinte simulée.
    jest.spyOn(require('../../scripts/ci-input-fingerprint'), 'fingerprintsFromRef').mockReturnValue({ v: 'c', gates: {} });
    entry = lp.keygen(env).entry;
    put('governance/proof-signers.json', JSON.stringify({ signers: [entry] }));
    head = commit('base');
  });

  test('accepté seulement avec preuve et certification signées de l’arbre exact', () => {
    qualify([{ label: 'x', status: 'PASS' }]);
    expect(run()).toMatchObject({ ok: false, qualified: true, certified: false });
    lp.certify(root, { by: 'u', note: 'ok', env });
    expect(run()).toMatchObject({ ok: true, identical: true });
  });

  test('certification écrite à la main, preuve altérée ou incomplète : refus', () => {
    qualify([{ label: 'x', status: 'PENDING' }]);
    const tree = git('rev-parse', 'HEAD^{tree}');
    put(`.git/komerce-proof/certification-${tree}.json`, JSON.stringify({ tree, by: 'x', note: 'x' }));
    expect(run()).toMatchObject({ ok: false, qualified: false, certified: false });
    qualify([{ label: 'x', status: 'PASS' }]);
    const file = at('.git', 'komerce-proof', `${head}.json`);
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('PASS', 'SKIP'));
    expect(run().qualified).toBe(false);
  });

  test('cible dont l’arbre diffère du candidat : refus', () => {
    qualify([{ label: 'x', status: 'PASS' }]);
    lp.certify(root, { by: 'u', note: 'ok', env });
    put('scripts/a.js', "'use strict';\n// autre\n");
    commit('autre');
    expect(lp.transport(root, { candidate: head, target: 'HEAD', signersRef: head })).toMatchObject({ ok: false, identical: false });
  });
});

describe('invalidation de la reprise des gates', () => {
  let previousCI;
  beforeEach(() => { previousCI = process.env.CI; delete process.env.CI; });
  afterEach(() => { if (previousCI === undefined) delete process.env.CI; else process.env.CI = previousCI; });
  test('reprise interdite en CI', () => {
    process.env.CI = 'true';
    expect(q.openResume(root, { derived: [] })).toBeNull();
  });
  const step = { label: 'Docs history', file: 'node', argv: ['x'] };
  const settle = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2100);
  const lookup = (day = '2026-01-01', baseSha = 'b') => {
    const headSha = git('rev-parse', 'HEAD');
    const resume = q.createResume(q.openResume(root, { derived: ['docs/GEN.md'] }), { baseSha, headSha, reused: [], day });
    return { resume, hit: () => resume.lookup(step) };
  };

  test('reprise à l’identique ; refus après source, fichier ignoré, base ou jour différents', () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    put('.gitignore', '.env\n');
    put('docs/GEN.md', 'v1');
    put('package-lock.json', '{}');
    commit('x');
    settle();
    const first = lookup().resume;
    first.pass(step, first.begin(step));
    expect(lookup().hit()).toBe(true);
    put('docs/GEN.md', 'v2'); // projection régénérée : hors identité
    expect(lookup().hit()).toBe(true);
    expect(lookup('2026-01-02').hit()).toBe(false);
    expect(lookup('2026-01-01', 'c').hit()).toBe(false);
    put('.env', 'A=1');
    settle();
    expect(lookup().hit()).toBe(false);
    fs.rmSync(at('.env'));
    put('scripts/a.js', 'modifié');
    expect(lookup().hit()).toBe(false);
    commit('y');
    settle();
    expect(lookup().hit()).toBe(false);
  });
});
