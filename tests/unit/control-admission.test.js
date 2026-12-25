/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const lp = require('../../scripts/ci-local-proof');
const preflight = require('../../scripts/pr-preflight');
const { decideVerdict } = require('../../scripts/ci-verdict-guard');

const ROOT = path.resolve(__dirname, '../..');
const WORKFLOW = fs.readFileSync(path.join(ROOT, '.github/workflows/pr-enforcement.yml'), 'utf8');
const job = name => new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z_]+:\\n|$)`).exec(WORKFLOW)[1];
const ALL = { backend: true, dashboard: true, boutique: true, governance: true, migrations: true, schemaDump: true, golden: false,
  boutiqueCss: true, boutiqueJs: true, backendFiles: ['services/x.js'], migrationFiles: ['migrations/999_x.sql'], changedFiles: ['x'] };
const plan = preflight.canonicalPlan(ALL, 'base', 'head');
const on = (...names) => Object.fromEntries(names.map(n => [n, 'true']));
const SCOPE = on('backend', 'backend_source', 'governance', 'dashboard', 'migrations', 'schema_dump', 'boutique', 'boutique_css', 'boutique_js', 'boutique_html');

describe('contrôles laissés à un job voisin', () => {
  const scripts = require('../../package.json').scripts;
  /** Cible réelle d'une commande : script node, suites Jest ou script npm déplié. */
  const targets = step => {
    if (/certification invariants$/.test(step.label)) return step.argv[2].split(',');
    const text = step.argv.join(' ');
    const npm = /^run ([\w:.-]+)/.exec(text);
    return npm ? [`npm run ${npm[1]}`, ...(scripts[npm[1]].match(/scripts\/[\w./-]+\.js/g) || [])] : [step.argv[0]];
  };

  test.each([
    ['tout', SCOPE, []],
    ['tests liés dans Backend', { ...on('backend', 'reuse_coverage', 'backend_source') }, []],
    ['tests liés dans la couverture', on('backend', 'backend_source'), []],
    ['tranche fonctionnelle sans backend', on('governance'), []],
  ])('%s : chaque contrôle délégué existe réellement dans le job cité', (_name, outputs, files) => {
    const delegated = lp.siblingJobs(outputs, { files });
    expect(Object.keys(delegated).length).toBeGreaterThan(5);
    const slices = preflight.canonicalPlan({ ...ALL, backend: false }, 'base', 'head');
    for (const [label, name] of Object.entries(delegated)) {
      const step = plan.find(s => s.label === label) || slices.find(s => s.label === label);
      expect({ label, connu: Boolean(step) }).toEqual({ label, connu: true });
      const block = job(name);
      const found = name === 'unit_coverage' ? block.includes('npm run test:unit:coverage') : targets(step).some(t => block.includes(t));
      expect({ label, name, found }).toEqual({ label, name, found: true });
    }
  });

  test('job hors périmètre, réutilisé, réparation ciblée, rebase ou périmètre inconnu : le préflight joue', () => {
    expect(lp.siblingJobs(null)).toEqual({});
    expect(lp.siblingJobs({ ...SCOPE, unit_repair_only: 'true' })).toEqual({});
    expect(lp.siblingJobs({ ...SCOPE, rebase_no_impact: 'true' })).toEqual({});
    expect(lp.siblingJobs({ ...SCOPE, reuse_governance: 'true' })).not.toHaveProperty('Debt Zero');
    expect(lp.siblingJobs({ ...SCOPE, reuse_backend: 'true' })).not.toHaveProperty('Contract consumer check');
    expect(lp.siblingJobs(on('boutique'))).not.toHaveProperty('Boutique CSS vars');
    expect(lp.siblingJobs(on('backend', 'backend_source'), { files: ['package.json'] })).not.toHaveProperty('Related unit tests');
    // Jamais délégués : aucune équivalence dans un autre job.
    for (const label of ['Boutique unit tests', 'Feature registry', 'Touched files ownership', 'Tree unchanged (derived artifacts)']) {
      expect(lp.siblingJobs(SCOPE)).not.toHaveProperty([label]);
    }
  });

  test('le verdict échoue si un job délégué n’a pas réellement réussi', () => {
    const { GATES } = require('../../scripts/ci-verdict-guard');
    const results = { ...Object.fromEntries([...GATES, 'changes', 'preflight'].map(g => [g, 'success'])), backend: 'skipped' };
    const d = o => decideVerdict({ runHead: 'h', currentHead: 'h', results, scope: {}, reuse: {}, ...o });
    expect(d({ delegated: ['governance'] }).state).toBe('success');
    expect(d({ delegated: ['backend'] })).toMatchObject({ state: 'failure', reason: 'delegated-control-not-proven:backend' });
    expect(d({ delegated: ['inconnu'] }).state).toBe('failure');
  });
});

describe('décision par contrôle', () => {
  const steps = ['Docs history', 'Boutique 360 baseline', 'Security 360 freshness and ratchet', 'Migration immutability', 'Related unit tests', 'Boutique unit tests']
    .map(label => ({ label, status: 'PASS' }));
  const identity = env => ({ ok: true, reason: 'identite-verifiee', proof: { env, steps } });
  const WINDOWS = { platform: 'win32', node: '24.1.0' };
  const effective = p => Object.entries(p.controls).filter(([, c]) => c.effective).map(([l]) => l);
  const visa = (portable = []) => ({ localProof: { mode: 'effective', portable } });

  test('Windows Node 24 : seulement les contrôles statiques visés ; sécurité, migrations et suites toujours jouées', () => {
    expect(effective(lp.decide({ identity: identity(WINDOWS), policy: visa() }))).toEqual([]);
    expect(effective(lp.decide({ identity: identity(WINDOWS), policy: visa(steps.map(s => s.label)) }))).toEqual(['Docs history', 'Boutique 360 baseline']);
  });

  test('environnement identique : contrôles statiques non réservés, jamais les suites', () => {
    expect(effective(lp.decide({ identity: identity({ platform: 'linux', node: '20.9.0' }), policy: visa() }))).toEqual(['Docs history', 'Boutique 360 baseline']);
  });

  test('sans visa ou identité refusée : rien d’effectif ; politique livrée en observation', () => {
    expect(effective(lp.decide({ identity: identity(WINDOWS), policy: {}, outputs: SCOPE }))).toEqual([]);
    expect(lp.decide({ identity: { ok: false, reason: 'x' }, policy: visa(['Docs history']) }).controls).toEqual({});
    const shipped = JSON.parse(fs.readFileSync(path.join(ROOT, 'governance/control-admission.json'), 'utf8'));
    expect(shipped).toMatchObject({ siblingJobs: { mode: expect.stringMatching(/^(?:observation|effective)$/) }, localProof: { portable: expect.any(Array) } });
  });

  test('plan absent ou illisible : rien n’est omis', () => {
    expect(lp.loadPlan(undefined)).toBeNull();
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kmc-plan-')), 'p.json');
    fs.writeFileSync(file, JSON.stringify({ controls: { a: { by: 'job', job: 'backend', effective: true }, b: { by: 'job', job: 'backend', effective: 'true' } } }));
    const loaded = lp.loadPlan(file);
    expect(loaded.skip('a')).toContain('backend');
    expect(loaded.skip('b')).toBeNull();
    expect(loaded.skip('c')).toBeNull();
  });
});

describe('preuve de publication', () => {
  let root; let head;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  const git = (...args) => cp.execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: root, encoding: 'utf8', env }).trim();
  const expected = () => ['A', 'B', 'Debt Zero'];
  const proof = (over = {}, box = {}) => {
    const body = JSON.stringify({ v: lp.VERSION, level: 'full', head, base: 'b', tree: git('rev-parse', 'HEAD^{tree}'), at: new Date().toISOString(),
      steps: [{ label: 'A', status: 'PASS' }, { label: 'B', status: 'REUSED' }, { label: 'Debt Zero', status: 'PENDING' }], ...over });
    const level = over.level === 'quick' ? '.quick' : '';
    fs.mkdirSync(path.join(root, '.git/komerce-proof'), { recursive: true });
    fs.writeFileSync(path.join(root, '.git/komerce-proof', head + level + '.json'), JSON.stringify({ body, signer: null, signature: null, seal: crypto.createHash('sha256').update(body).digest('hex'), ...box }));
  };
  const refusal = (level = 'full') => lp.publicationRefusal(root, head, { level, expected, env: { KOMERCE_PROOF_KEY: path.join(root, 'absente') } });

  beforeAll(() => { for (const k of Object.keys(process.env)) if (/^GIT_/i.test(k)) delete process.env[k]; });
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kmc-pub-')));
    git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'x'); head = git('rev-parse', 'HEAD');
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  test('qualification acquise reconnue sans rejeu ; un échec plus récent la retire', () => {
    expect(refusal()).toBe('aucune-preuve');
    proof();
    expect(refusal()).toBeNull();
    expect(refusal('quick')).toBeNull();
    lp.invalidate(root, head);
    expect(refusal('quick')).toBe('aucune-preuve');
  });

  test('le prévol rapide ne vaut jamais qualification complète', () => {
    proof({ level: 'quick' });
    expect(refusal('quick')).toBeNull();
    expect(refusal('full')).toBe('aucune-preuve');
  });

  test.each([
    ['controles-manquants:B', { steps: [{ label: 'A', status: 'PASS' }, { label: 'Debt Zero', status: 'PASS' }] }, {}],
    ['controles-manquants:A', { steps: [{ label: 'A', status: 'PENDING' }, { label: 'B', status: 'PASS' }, { label: 'Debt Zero', status: 'PASS' }] }, {}],
    ['autre-candidat', { tree: 'z' }, {}],
    ['preuve-obsolete', { at: '2000-01-01T00:00:00Z' }, {}],
    ['contrat-de-preuve-incompatible', { v: 'komerce-local-proof/1' }, {}],
    ['preuve-corrompue', {}, { seal: 'z' }],
    ['signature-invalide', {}, { signature: 'AAAA', signer: 'z' }],
  ])('refus %s', (reason, over, box) => { proof(over, box); expect(refusal()).toBe(reason); });
});

test('constats comparés contrôle par contrôle ; divergence et contrôle réservé jamais candidats', () => {
  const pair = crypto.generateKeyPairSync('ed25519');
  const signers = JSON.stringify({ signers: [{ publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }) }] });
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kmc-port-')));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  const git = (...a) => cp.execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: root, encoding: 'utf8', env }).trim();
  git('init', '-q');
  fs.mkdirSync(path.join(root, 'governance'));
  fs.writeFileSync(path.join(root, 'governance/proof-signers.json'), signers);
  git('add', '.'); git('commit', '-qm', 'x');
  const head = git('rev-parse', 'HEAD');
  const step = (label, out) => ({ label, status: 'PASS', out, ms: 1 });
  const box = lp.sign({ head, env: { platform: 'win32', node: '24.0.0' }, steps: [step('Docs history', 'a'), step('Feature audit', 'b'), step('Security 360 freshness and ratchet', 'c')] },
    pair.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const body = `<!-- KOMERCE_LOCAL_PROOF ${Buffer.from(JSON.stringify(box)).toString('base64')} -->`;
  const r = lp.reportPortability({ root, head, base: head, body, summary: path.join(root, 's.md'),
    rows: [step('Docs history', 'a'), step('Feature audit', 'z'), step('Security 360 freshness and ratchet', 'c')], admission: null });
  expect(r.same).toEqual(['Docs history']);
  expect(r.text).toContain('| Feature audit | PASS | 0.0 | PASS | NON |');
  fs.rmSync(root, { recursive: true, force: true });
});

test('empreinte de sortie : système, chemins, couleurs et durées neutralisés ; le constat ne l’est pas', () => {
  const { outputDigest } = require('../../scripts/lib/local-qualification');
  const linux = outputDigest('/repo', '\x1b[32m✔ 3 fichiers\x1b[0m\n/repo/scripts/a.js en 12 ms\n', '');
  expect(outputDigest('D:\\K\\repo', '✔ 3 fichiers\r\nD:\\K\\repo\\scripts\\a.js en 340 ms\r\n', '')).toBe(linux);
  expect(outputDigest('/repo', '✔ 4 fichiers\n/repo/scripts/a.js en 12 ms\n', '')).not.toBe(linux);
});
