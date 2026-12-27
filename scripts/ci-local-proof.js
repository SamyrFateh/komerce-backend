#!/usr/bin/env node
/**
 * @komerce-arch
 * @role          local-proof-admission
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        preuve locale signée, governance/proof-signers.json et control-admission.json lus sur la BASE, arbre git du candidat
 * @outputs       décision d'admission par contrôle, preuve de publication, description de PR, certification, transport, commit servi
 * @depends       scripts/ci-input-fingerprint.js, git
 * @used-by       scripts/lib/local-qualification.js, scripts/pr-preflight.js, scripts/hooks/pre-push, .github/workflows/pr-enforcement.yml, .github/workflows/pr-enforcement-dispatch.yml
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      AGENTS.md
 * @impact-areas  governance, developer-workflow
 * @version       2026-12-v1
 *
 * Une preuve locale n'est jamais recevable par défaut. La signature prouve la possession d'une clé
 * autorisée, pas l'exécution des tests. Aucun contrôle n'est omis tant que
 * governance/control-admission.json, lu sur la BASE, ne porte pas le visa du propriétaire.
 */
'use strict';

const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fingerprint = require('./ci-input-fingerprint');

const VERSION = 'komerce-local-proof/2';
const SIGNERS = 'governance/proof-signers.json';
const POLICY = 'governance/control-admission.json';
const DONE = Object.freeze(['PASS', 'REUSED', 'COVERED']);
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
// Seul le job `preflight` rejoue exactement la commande locale : lui seul est candidat.
const ADMISSIBLE = Object.freeze({ preflight: { platform: 'linux', nodeMajor: 20 } });
const NOT_COVERED = Object.freeze({
  backend: 'non rejoué à l’identique en local', unit_coverage: 'couverture globale non jouée en local',
  migrations: 'exige PostgreSQL', from_scratch: 'exige PostgreSQL', dashboard: 'exige Chromium',
  boutique: 'équivalence non démontrée', governance: 'équivalence non démontrée', metadata: 'lit la PR en direct',
});
const BLOCK = /<!--\s*KOMERCE_LOCAL_PROOF ([A-Za-z0-9+/=]+)\s*-->/g;

const keyId = publicKey => crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);
const keyPath = env => env.KOMERCE_PROOF_KEY || path.join(os.homedir(), '.komerce', 'proof-key.pem');

function git(root, args) {
  const r = cp.spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: process.env });
  if (r.status !== 0) throw new Error((r.stderr || `git ${args[0]} failed`).trim());
  return r.stdout.trim();
}

function fingerprintsAt(root, head, base) {
  const previous = process.cwd();
  process.chdir(root);
  try { return fingerprint.fingerprintsFromRef(head, { base }); } finally { process.chdir(previous); }
}

function proofDir(root) {
  return path.resolve(root, git(root, ['rev-parse', '--git-path', 'komerce-proof']));
}

function sign(proof, privatePem) {
  const privateKey = crypto.createPrivateKey(privatePem);
  const body = JSON.stringify(proof);
  return { body, signer: keyId(crypto.createPublicKey(privateKey)), signature: crypto.sign(null, Buffer.from(body), privateKey).toString('base64') };
}

const proofFile = (root, head, level) => path.join(proofDir(root), `${head}${level === 'quick' ? '.quick' : ''}.json`);

/** Écrit la preuve d'une qualification. Sans clé : non signée, donc utile au poste seulement. Prévol rapide : jamais signé. */
function record(root, { head, base, steps, level = 'full', env = process.env, now = new Date() }) {
  const proof = {
    v: VERSION, level, head, base, tree: git(root, ['rev-parse', `${head}^{tree}`]),
    fingerprints: fingerprintsAt(root, head, base),
    env: { platform: process.platform, arch: process.arch, node: process.versions.node },
    steps: steps.map(({ label, status, ms, out }) => ({ label, status, ms, ...(out ? { out } : {}) })), at: now.toISOString(),
  };
  const file = keyPath(env);
  const box = level === 'full' && fs.existsSync(file) ? sign(proof, fs.readFileSync(file)) : { body: JSON.stringify(proof), signer: null, signature: null };
  box.seal = crypto.createHash('sha256').update(box.body).digest('hex');
  const target = proofFile(root, head, level);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(box) + '\n');
  const kind = level === 'quick' ? 'prévol rapide' : box.signer ? 'signée ' + box.signer : 'NON SIGNÉE (npm run gov:keygen)';
  console.log(`  Preuve locale ${kind} : ${target}`);
  return box;
}

/** Un échec postérieur retire toute preuve de ce candidat. */
function invalidate(root, head) {
  for (const level of ['full', 'quick']) fs.rmSync(proofFile(root, head, level), { force: true });
}

/**
 * Ce commit a-t-il déjà la preuve exigée pour être publié ? Retourne null si oui, sinon la raison.
 * Contrôle de poste : il évite un rejeu, il ne vaut jamais verdict CI.
 */
function publicationRefusal(root, sha, { level = 'full', env = process.env, now = Date.now(), expected = (b, h, o) => require('./pr-preflight').expectedLabels(b, h, o) } = {}) {
  let reason = 'aucune-preuve';
  for (const candidate of level === 'quick' ? ['full', 'quick'] : ['full']) {
    let box;
    try { box = JSON.parse(fs.readFileSync(proofFile(root, sha, candidate), 'utf8')); } catch (error) { if (error.code !== 'ENOENT') reason = 'preuve-corrompue'; continue; }
    reason = (() => {
      if (typeof box.body !== 'string' || box.seal !== crypto.createHash('sha256').update(box.body).digest('hex')) return 'preuve-corrompue';
      if (box.signature) {
        const signers = [...readSigners(root, 'origin/main'), ...readSigners(root, sha)];
        try { signers.push({ publicKey: crypto.createPublicKey(fs.readFileSync(keyPath(env))).export({ type: 'spki', format: 'pem' }) }); } catch { /* clé absente de ce poste */ }
        if (!opened(box, signers)) return 'signature-invalide';
      }
      const proof = JSON.parse(box.body);
      if (proof.v !== VERSION || proof.level !== candidate) return 'contrat-de-preuve-incompatible';
      if (proof.head !== sha || proof.tree !== git(root, ['rev-parse', `${sha}^{tree}`])) return 'autre-candidat';
      const age = now - Date.parse(proof.at);
      if (!(age >= 0 && age <= MAX_AGE_MS)) return 'preuve-obsolete';
      // Accord humain Debt Zero : attendu sur la PR publiée, il n'interdit pas de la publier.
      const done = new Set(proof.steps.filter(s => DONE.includes(s.status) || (s.status === 'PENDING' && s.label === 'Debt Zero')).map(s => s.label));
      const missing = expected(proof.base, sha, { quick: candidate === 'quick' }).filter(label => !done.has(label));
      return missing.length ? 'controles-manquants:' + missing.join(', ') : null;
    })();
    if (reason === null) return null;
  }
  return reason;
}

function parseBlock(text) {
  const found = [...String(text || '').matchAll(BLOCK)].map(m => m[1]);
  if (found.length !== 1) return null; // absente ou ambiguë
  try { return JSON.parse(Buffer.from(found[0], 'base64').toString('utf8')); } catch { return null; }
}

/** Contenu d'une boîte signée par un signataire autorisé, sinon null. */
function opened(box, signers) {
  if (!box || typeof box.body !== 'string') return null;
  for (const s of signers || []) {
    try {
      const key = crypto.createPublicKey(s.publicKey);
      if (keyId(key) === box.signer && crypto.verify(null, Buffer.from(box.body), key, Buffer.from(String(box.signature), 'base64'))) return JSON.parse(box.body);
    } catch { /* clé ou contenu illisible : refus */ }
  }
  return null;
}

/**
 * Vérification pure de l'identité d'une preuve. Tout ce qui est comparé est recalculé par l'appelant.
 * lastFailure : la dernière exécution GitHub sur ces mêmes entrées a échoué.
 */
function verify(box, { head, base, tree, fingerprints, signers, now = Date.now(), lastFailure = false }) {
  const no = reason => ({ ok: false, reason });
  if (!box || typeof box.body !== 'string') return no('preuve-absente-ou-ambigue');
  const signer = (signers || []).find(s => {
    try { return keyId(crypto.createPublicKey(s.publicKey)) === box.signer; } catch { return false; }
  });
  if (!signer) return no('signataire-non-autorise');
  let proof;
  try {
    if (!crypto.verify(null, Buffer.from(box.body), crypto.createPublicKey(signer.publicKey), Buffer.from(String(box.signature), 'base64'))) return no('signature-invalide');
    proof = JSON.parse(box.body);
  } catch { return no('preuve-corrompue'); }
  if (proof.v !== VERSION || proof.level !== 'full') return no('contrat-de-preuve-incompatible');
  if (proof.head !== head || proof.tree !== tree) return no('autre-candidat');
  if (proof.base !== base) return no('autre-base');
  const age = now - Date.parse(proof.at);
  if (!(age >= 0 && age <= MAX_AGE_MS)) return no('preuve-obsolete');
  const cmp = fingerprint.compareGate(proof.fingerprints, fingerprints, 'preflight');
  if (!cmp.equal) return no(cmp.reason);
  if (!Array.isArray(proof.steps) || !proof.steps.length || proof.steps.some(s => !DONE.includes(s.status))) return no('qualification-incomplete');
  if (lastFailure) return no('echec-github-plus-recent');
  return { ok: true, reason: 'identite-verifiee', proof };
}

const sameEnvironment = env => env?.platform === ADMISSIBLE.preflight.platform && Number(String(env?.node).split('.')[0]) === ADMISSIBLE.preflight.nodeMajor;

/** Admission du préflight entier : seulement depuis un environnement identique à celui de GitHub. */
function admit(box, context) {
  const { ok, reason, proof } = verify(box, context);
  if (!ok) return { admissible: false, reason, platformOnly: false };
  const major = Number(String(proof.env?.node).split('.')[0]);
  if (proof.env?.platform !== ADMISSIBLE.preflight.platform) return { admissible: false, reason: `plateforme-incompatible:${proof.env?.platform}`, platformOnly: major === ADMISSIBLE.preflight.nodeMajor };
  if (major !== ADMISSIBLE.preflight.nodeMajor) return { admissible: false, reason: `node-incompatible:${proof.env?.node}`, platformOnly: false };
  return { admissible: true, reason: 'preuve-admissible', platformOnly: false };
}

/** Jamais admis depuis un poste : sécurité, migrations, métadonnées, réseau, accord humain. */
const INDEPENDENT = /^(?:Security 360|Migration|Schema|Touched tests|Npm audit|Debt Zero|Boutique static: audit:gate|Sanitization|Tree unchanged)/;

/**
 * Contrôles du préflight joués à l'identique par un autre job du même run, dont le verdict exige le succès.
 * `out` : sorties du job « Detect PR scope ». Condition non remplie ou inconnue : le préflight les joue.
 * tests/unit/control-admission.test.js vérifie chaque ligne contre le workflow réel.
 */
function siblingJobs(out, { files = [] } = {}) {
  const on = name => out?.[name] === 'true';
  if (!out || on('rebase_no_impact') || on('unit_repair_only')) return {};
  const jobs = {};
  const add = (job, labels) => { for (const label of labels) jobs[label] = job; };
  add('changes', ['Feature card schema', 'Docs history', 'Impact suppression hygiene', 'Test execution headers', 'Feature audit']);
  if (on('backend')) add('metadata', ['Touched tests / completion-at-contact']);
  if (on('backend') && !on('reuse_backend')) {
    add('backend', ['Npm audit gate', 'Backend code quality', 'Catalog + sourcing certification invariants',
      'Supplier execution certification invariants', 'Supplier execution certification manifest',
      'Feature invariants — preuve unitaire', 'Contract consumer check', 'Security 360 freshness and ratchet']);
  }
  // Tests liés : même liste de fichiers, sauf migration ou dépendances (le préflight élargit alors).
  if (on('backend') && !on('migrations') && !files.some(f => /^(?:migrations\/|package(?:-lock)?\.json$)/.test(f))) {
    if (on('backend_source') && !on('reuse_coverage')) add('unit_coverage', ['Related unit tests']);
    else if (!on('reuse_backend')) add('backend', ['Related unit tests']);
  }
  if (on('governance') && !on('reuse_governance')) {
    add('governance', ['Debt Zero', 'Audit logique statique', 'Feature invariants — runner officiel et cliquet',
      'Architecture header hygiene', 'Headers ↔ SQL', 'Hub authority gate', 'Backend feature guard', 'Feature slice guard',
      'Business graph semantic check', 'Business graph ratchet', 'Business graph dependency disposition',
      'Feature 360 projection check', 'Agent remediation contract', 'Agent remediation index check']);
  }
  if (on('dashboard') && !on('reuse_dashboard')) add('dashboard', ['Dashboard 360 structural ratchet']);
  if (on('migrations') && !on('reuse_migrations')) {
    add('migrations', ['Migration immutability', 'Schema freshness', 'Schema intent documentation', ...(on('schema_dump') ? ['Schema anti-resurrection'] : [])]);
  }
  if (on('boutique') && !on('reuse_boutique')) {
    add('boutique', ['Boutique global ownership', 'Boutique selector ownership', 'Boutique runtime CSS var ownership',
      ...(on('boutique_css') ? ['Boutique CSS vars', 'Boutique z-index contract', 'Boutique sticky integrity'] : []),
      ...(on('boutique_js') || on('boutique_html') ? ['Boutique 360 baseline'] : []),
      ...(on('boutique_js') ? ['Sanitization on added front lines'] : [])]);
  }
  return jobs;
}

/** Décision contrôle par contrôle. En observation, tout est joué et la décision est seulement affichée. */
function decide({ identity, policy, outputs, files }) {
  const { isStatic } = require('./lib/local-qualification');
  const siblings = siblingJobs(outputs, { files });
  const portable = new Set(policy?.localProof?.portable || []);
  const controls = {};
  for (const [label, job] of Object.entries(siblings)) controls[label] = { by: 'job', job, effective: policy?.siblingJobs?.mode === 'effective' };
  for (const step of identity.ok ? identity.proof.steps : []) {
    if (controls[step.label]?.effective || INDEPENDENT.test(step.label) || !isStatic(step)) continue;
    const same = sameEnvironment(identity.proof.env);
    if (!same && !portable.has(step.label)) continue;
    const effective = policy?.localProof?.mode === 'effective';
    if (effective || !controls[step.label]) controls[step.label] = { by: 'preuve', why: same ? 'environnement identique' : 'portabilité visée par le propriétaire', effective };
  }
  return { identity: { ok: identity.ok, reason: identity.reason, env: identity.proof?.env || null }, controls };
}

function loadPlan(file) {
  let plan;
  try { plan = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  return { ...plan, skip(label) {
    const c = plan.controls?.[label];
    if (c?.effective !== true) return null;
    return c.by === 'job' ? `ADMIS — joué par le job « ${c.job} » de ce run, exigé par le verdict` : `ADMIS — preuve locale signée (${c.why})`;
  } };
}

/** Compare, contrôle par contrôle, ce que le poste et GitHub ont constaté sur le même candidat. N'influe sur aucun verdict. */
function reportPortability({ root, head, base, rows, admission, body = process.env.PR_BODY, summary = process.env.GITHUB_STEP_SUMMARY }) {
  const box = parseBlock(body);
  const proof = opened(box, readSigners(root, base));
  const local = new Map((proof?.head === head ? proof.steps : []).map(s => [s.label, s]));
  const { isStatic } = require('./lib/local-qualification');
  const same = [], lines = ['### Préflight : contrôles et portabilité', '',
    `- preuve locale : ${admission ? admission.identity.reason : 'plan d’admission absent'}${proof ? ` (${proof.env.platform}, Node ${proof.env.node})` : ''}`,
    `- comparaison : ${local.size ? 'poste ↔ GitHub sur le même commit' : 'aucune preuve signée pour ce commit dans la description de PR'}`, '',
    '| Contrôle | GitHub | s | Poste | Même constat | Décision possible |', '| --- | --- | --- | --- | --- | --- |'];
  for (const row of rows) {
    const l = local.get(row.label);
    const equal = Boolean(row.status === 'PASS' && row.out && l?.out === row.out);
    if (equal && isStatic(row) && !INDEPENDENT.test(row.label)) same.push(row.label);
    const c = admission?.controls?.[row.label];
    lines.push(`| ${row.label} | ${row.status} | ${(row.ms / 1000).toFixed(1)} | ${l?.status || '—'} | ${row.out && l?.out ? (equal ? 'oui' : 'NON') : '—'} | ${c ? (c.by === 'job' ? 'job ' + c.job : 'preuve') + (c.effective ? ' (effective)' : ' (observation)') : 'joué'} |`);
  }
  if (same.length) lines.push('', `Contrôles au constat identique sur les deux systèmes, candidats à \`localProof.portable\` : \`${JSON.stringify(same)}\``);
  const text = lines.join('\n') + '\n';
  if (summary) fs.appendFileSync(summary, text); else if (local.size) console.log(text);
  return { same, text };
}

const readPolicy = (root, ref) => { try { return JSON.parse(git(root, ['show', `${ref}:${POLICY}`])); } catch { return {}; } };

function readSigners(root, ref) {
  try { return JSON.parse(git(root, ['show', `${ref}:${SIGNERS}`])).signers || []; } catch { return []; }
}

function latest(root, head) {
  return JSON.parse(fs.readFileSync(path.join(proofDir(root), `${head}.json`), 'utf8'));
}

/** Ne rédige que des faits : « Pourquoi » reste à écrire par l'auteur, et le gate PR l'exige. */
function prBody(root, base, why = '') {
  const head = git(root, ['rev-parse', 'HEAD']);
  const log = git(root, ['log', '--reverse', '--format=- %s', `${base}..${head}`]);
  const files = git(root, ['diff', '--name-status', `${base}...${head}`]).split('\n').filter(Boolean);
  let box = null;
  try { box = latest(root, head); } catch { /* pas encore qualifié */ }
  const proof = box && JSON.parse(box.body);
  return [
    `<!-- Titre proposé : ${log.split('\n').pop()?.slice(2) || ''} -->`,
    ...(why ? ['## Pourquoi', '', why, ''] : ['<!-- À rédiger par l’auteur : section « Pourquoi » (titre de niveau 2), cause et besoin. -->', '']),
    '## Quoi', '', log, '', `${files.length} fichier(s) :`, '', ...files.map(f => '- `' + f.replace('\t', ' ') + '`'), '',
    '## Tests', '',
    proof
      ? `Qualification locale de \`${head.slice(0, 12)}\` sur ${proof.env.platform}, Node ${proof.env.node} : `
        + `${proof.steps.filter(s => s.status === 'PASS').length} étape(s) jouée(s), ${proof.steps.filter(s => s.status !== 'PASS').length} reprise(s) ou couverte(s).`
      : 'Aucune qualification locale enregistrée pour ce HEAD.',
    '', ...(box?.signature ? [`<!-- KOMERCE_LOCAL_PROOF ${Buffer.from(JSON.stringify(box)).toString('base64')} -->`, ''] : []),
  ].join('\n');
}

function keygen(env = process.env) {
  const file = keyPath(env);
  if (fs.existsSync(file)) throw new Error(`clé déjà présente : ${file}`);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  return { file, entry: { id: keyId(publicKey), publicKey: publicKey.export({ type: 'spki', format: 'pem' }) } };
}

/** Certification fonctionnelle : déclarée par une personne, signée, liée à l'arbre exact testé sur Permanent. */
function certify(root, { by, note, env = process.env }) {
  if (!by || !note) throw new Error('usage : gov:certify -- --by <nom> --note "<ce qui a été vérifié sur Permanent>"');
  if (git(root, ['status', '--porcelain'])) throw new Error('arbre non propre : la certification porte sur un arbre exact');
  const file = keyPath(env);
  if (!fs.existsSync(file)) throw new Error('clé de signature absente : npm run gov:keygen');
  const tree = git(root, ['rev-parse', 'HEAD^{tree}']);
  const dir = proofDir(root);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `certification-${tree}.json`),
    JSON.stringify(sign({ tree, by, note, at: new Date().toISOString() }, fs.readFileSync(file))) + '\n');
  return tree;
}

/** Verdict publié par GitHub pour ce commit : true, false, ou null s'il ne peut être lu. */
function githubVerdict(root, sha) {
  const r = cp.spawnSync('gh', ['api', `repos/{owner}/{repo}/commits/${sha}/status`], { cwd: root, encoding: 'utf8', shell: false });
  if (r.error || r.status !== 0) return null;
  try { return (JSON.parse(r.stdout).statuses || []).find(s => s.context === 'Required verdict')?.state === 'success'; } catch { return null; }
}

/** Rapport de contenu entre le candidat qualifié et le commit réellement présent sur la cible (merge, squash). */
function relation(root, candidate, target, base) {
  const tree = ref => git(root, ['rev-parse', `${ref}^{tree}`]);
  if (tree(target) === tree(candidate)) return 'identique';
  let parent;
  try { parent = git(root, ['rev-parse', `${target}^1`]); } catch { return 'different'; }
  if (parent === base) return 'different';
  // Base avancée : ce que donnerait la fusion exacte du candidat sur le parent réel.
  const merged = cp.spawnSync('git', ['merge-tree', '--write-tree', parent, candidate], { cwd: root, encoding: 'utf8', env: process.env });
  return merged.status === 0 && merged.stdout.trim().split('\n')[0] === tree(target) ? 'fusion-fidele-sur-autre-base' : 'different';
}

/** Peut-on transporter ? Cinq constats distincts, aucun déploiement. */
function transport(root, { candidate = 'HEAD', target, signersRef = 'origin/main', verdict = githubVerdict }) {
  if (!target) throw new Error('usage : gov:transport -- --target <ref ou SHA à déployer> --candidate <SHA qualifié>');
  const head = git(root, ['rev-parse', `${candidate}^{commit}`]);
  const tree = git(root, ['rev-parse', `${head}^{tree}`]);
  const targetSha = git(root, ['rev-parse', `${target}^{commit}`]);
  const signers = readSigners(root, signersRef);
  const read = file => { try { return JSON.parse(fs.readFileSync(path.join(proofDir(root), file), 'utf8')); } catch { return null; } };
  const proof = opened(read(`${head}.json`), signers);
  const qualified = proof?.v === VERSION && proof.level === 'full' && proof.head === head && proof.tree === tree
    && Array.isArray(proof.steps) && proof.steps.length > 0 && proof.steps.every(s => DONE.includes(s.status));
  const certified = opened(read(`certification-${tree}.json`), signers)?.tree === tree;
  const content = relation(root, head, targetSha, proof?.base);
  const admitted = verdict(root, head);
  const refusals = [
    ...(certified ? [] : ['certification fonctionnelle signée absente pour cet arbre : gov:certify']),
    ...(qualified ? [] : ['qualification complète signée absente pour ce candidat : gov:qualify']),
    ...(admitted === true ? [] : [admitted === null ? 'verdict GitHub illisible : gh auth login, puis relancer' : 'Required verdict GitHub non vert sur ce candidat']),
    ...(content === 'identique' ? [] : [content === 'different' ? 'le contenu de la cible n’est pas celui du candidat'
      : `base avancée depuis la qualification : contenu fidèle mais jamais qualifié ensemble. git switch --detach ${targetSha.slice(0, 12)} puis gov:qualify -- --base ${proof ? proof.base.slice(0, 12) : '<ancienne base>'}, certifier cet arbre, relancer avec --candidate ${targetSha.slice(0, 12)}`]),
  ];
  return { ok: refusals.length === 0, certified, qualified, admitted, content, refusals, candidate: head, target: targetSha, tree,
    rollback: `git revert --no-edit ${targetSha}   # ou -m 1 si commit de merge ; les migrations ne sont pas annulées` };
}

/** Commit réellement servi par la cible déployée (lecture de /health/version). */
async function deployed(url, get = globalThis.fetch) {
  const response = await get(new URL('/health/version', url), { signal: AbortSignal.timeout(15_000), redirect: 'error' });
  if (!response.ok) throw new Error(`cible illisible : HTTP ${response.status}`);
  const { commit } = await response.json();
  if (!/^[0-9a-f]{40}$/.test(commit || '')) throw new Error(`la cible n’annonce pas de commit exact (${commit || 'absent'})`);
  return commit;
}

function arg(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : '';
}

async function main(argv = process.argv.slice(2)) {
  const [command] = argv;
  const root = arg(argv, '--root') || path.resolve(__dirname, '..');
  if (command === 'keygen') {
    const { file, entry } = keygen();
    console.log(`Clé privée : ${file}\nÀ ajouter (PR séparée, mergée par vous) dans ${SIGNERS} :\n${JSON.stringify(entry)}`);
  } else if (command === 'pr-body') {
    const text = prBody(root, arg(argv, '--base') || 'origin/main', arg(argv, '--why'));
    const file = path.join(proofDir(root), 'PR_BODY.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
    console.log(file);
  } else if (command === 'publishable') {
    const sha = arg(argv, '--sha');
    const reason = publicationRefusal(root, sha, { level: arg(argv, '--level') || 'full' });
    if (reason) { console.log(reason); process.exitCode = 1; }
  } else if (command === 'plan') {
    // Vérificateur exécuté depuis la BASE. Toute erreur : plan vide, tout est joué.
    const head = arg(argv, '--head'), base = arg(argv, '--base');
    let plan;
    try {
      const outputs = JSON.parse(process.env.KOMERCE_CI_SCOPE || 'null');
      const identity = verify(parseBlock(process.env.PR_BODY), { head, base, tree: git(root, ['rev-parse', `${head}^{tree}`]),
        fingerprints: fingerprintsAt(root, head, base), signers: readSigners(root, base), lastFailure: outputs?.reuse_preflight_reason === 'previous-job-not-green' });
      plan = decide({ identity, policy: readPolicy(root, base), outputs, files: git(root, ['diff', '--name-only', base, head]).split('\n') });
    } catch (error) { plan = { identity: { ok: false, reason: 'verification-impossible:' + error.message }, controls: {} }; }
    fs.writeFileSync(arg(argv, '--out'), JSON.stringify(plan));
    const jobs = [...new Set(Object.values(plan.controls).filter(c => c.effective && c.by === 'job').map(c => c.job))];
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `delegated=${jobs.join(',')}\n`);
    console.log(`Admission : ${plan.identity.reason} ; ${Object.values(plan.controls).filter(c => c.effective).length} contrôle(s) effectivement admis sur ${Object.keys(plan.controls).length} admissible(s)`);
  } else if (command === 'verify') {
    const commit = await deployed(arg(argv, '--url'));
    const target = arg(argv, '--target');
    if (!target) { console.log(`Commit servi : ${commit}   (à noter avant déploiement : c’est le point de retour)`); return; }
    const wanted = git(root, ['rev-parse', `${target}^{commit}`]);
    console.log(JSON.stringify({ ok: commit === wanted, servi: commit, attendu: wanted }, null, 2));
    if (commit !== wanted) process.exitCode = 1;
  } else if (command === 'certify') {
    console.log('Certifié : arbre ' + certify(root, { by: arg(argv, '--by'), note: arg(argv, '--note') }));
  } else if (command === 'transport') {
    const result = transport(root, { candidate: arg(argv, '--candidate') || 'HEAD', target: arg(argv, '--target'), signersRef: arg(argv, '--signers-ref') || 'origin/main' });
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } else if (command === 'admit') {
    // Consultatif : sort toujours en 0, ne publie aucun statut.
    const head = arg(argv, '--head'), base = arg(argv, '--base');
    let result;
    try {
      result = admit(parseBlock(process.env.PR_BODY), { head, base, tree: git(root, ['rev-parse', `${head}^{tree}`]),
        fingerprints: fingerprintsAt(root, head, base), signers: readSigners(root, base) });
    } catch (error) { result = { admissible: false, reason: 'verification-impossible:' + error.message, platformOnly: false }; }
    const lines = ['### Admission parallèle des preuves locales (consultative, aucun gate sauté)', '',
      `- preflight : ${result.admissible ? 'ADMISSIBLE' : 'REFUSÉ'} (${result.reason})`,
      '- à comparer avec le résultat réel du job preflight de cette PR',
      ...Object.entries(NOT_COVERED).map(([gate, why]) => `- ${gate} : hors preuve locale (${why})`), ''];
    console.log(lines.join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
  } else {
    throw new Error('commandes : keygen | pr-body | publishable | admit | plan | certify | transport | verify');
  }
}

if (require.main === module) {
  main().catch(error => { console.error('✖ ' + error.message); process.exitCode = 1; });
}

module.exports = { VERSION, ADMISSIBLE, NOT_COVERED, INDEPENDENT, sign, opened, record, invalidate, publicationRefusal, parseBlock, verify, admit, siblingJobs, decide,
  loadPlan, reportPortability, readSigners, prBody, keygen, certify, relation, transport, deployed, keyId };
