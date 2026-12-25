#!/usr/bin/env node
/**
 * @komerce-arch
 * @role          local-proof-admission
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        preuve locale signée, governance/proof-signers.json lu sur la BASE, arbre git du candidat
 * @outputs       verdict d'admission consultatif, description de PR, certification et contrôle de transport
 * @depends       scripts/ci-input-fingerprint.js, git
 * @used-by       scripts/lib/local-qualification.js, .github/workflows/pr-enforcement-dispatch.yml
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      AGENTS.md
 * @impact-areas  governance, developer-workflow
 * @version       2026-12-v1
 *
 * Une preuve locale n'est jamais recevable par défaut. La signature prouve la possession d'une clé
 * autorisée, pas l'exécution des tests : tant que l'admission reste parallèle, aucun gate n'est sauté.
 */
'use strict';

const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const fingerprint = require('./ci-input-fingerprint');

const VERSION = 'komerce-local-proof/1';
const SIGNERS = 'governance/proof-signers.json';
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

/** Écrit la preuve d'une qualification complète. Sans clé : preuve non signée, donc non admissible. */
function record(root, { head, base, steps, env = process.env, now = new Date() }) {
  const proof = {
    v: VERSION, head, base, tree: git(root, ['rev-parse', `${head}^{tree}`]),
    fingerprints: fingerprintsAt(root, head, base),
    env: { platform: process.platform, arch: process.arch, node: process.versions.node },
    steps: steps.map(({ label, status, ms }) => ({ label, status, ms })), at: now.toISOString(),
  };
  const file = keyPath(env);
  const box = fs.existsSync(file) ? sign(proof, fs.readFileSync(file)) : { body: JSON.stringify(proof), signer: null, signature: null };
  const dir = proofDir(root);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${head}.json`), JSON.stringify(box) + '\n');
  console.log(`  Preuve locale ${box.signer ? 'signée ' + box.signer : 'NON SIGNÉE (npm run gov:keygen)'} : ${path.join(dir, `${head}.json`)}`);
  return box;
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
 * Vérification pure. Tout ce qui est comparé est recalculé par l'appelant, jamais repris de la preuve.
 * Retourne { admissible, reason, platformOnly } pour le gate preflight.
 */
function admit(box, { head, base, tree, fingerprints, signers, now = Date.now() }) {
  const no = reason => ({ admissible: false, reason, platformOnly: false });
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
  if (proof.v !== VERSION) return no('contrat-de-preuve-incompatible');
  if (proof.head !== head || proof.tree !== tree) return no('autre-candidat');
  if (proof.base !== base) return no('autre-base');
  const age = now - Date.parse(proof.at);
  if (!(age >= 0 && age <= MAX_AGE_MS)) return no('preuve-obsolete');
  const cmp = fingerprint.compareGate(proof.fingerprints, fingerprints, 'preflight');
  if (!cmp.equal) return no(cmp.reason);
  if (!Array.isArray(proof.steps) || !proof.steps.length || proof.steps.some(s => !['PASS', 'REUSED', 'COVERED'].includes(s.status))) return no('qualification-incomplete');
  const need = ADMISSIBLE.preflight;
  if (Number(String(proof.env?.node).split('.')[0]) !== need.nodeMajor) return no(`node-incompatible:${proof.env?.node}`);
  if (proof.env?.platform !== need.platform) return { admissible: false, reason: `plateforme-incompatible:${proof.env?.platform}`, platformOnly: true };
  return { admissible: true, reason: 'preuve-admissible', platformOnly: false };
}

function readSigners(root, ref) {
  try { return JSON.parse(git(root, ['show', `${ref}:${SIGNERS}`])).signers || []; } catch { return []; }
}

function latest(root, head) {
  return JSON.parse(fs.readFileSync(path.join(proofDir(root), `${head}.json`), 'utf8'));
}

/** Ne rédige que des faits : « Pourquoi » reste à écrire par l'auteur, et le gate PR l'exige. */
function prBody(root, base) {
  const head = git(root, ['rev-parse', 'HEAD']);
  const log = git(root, ['log', '--reverse', '--format=- %s', `${base}..${head}`]);
  const files = git(root, ['diff', '--name-status', `${base}...${head}`]).split('\n').filter(Boolean);
  let box = null;
  try { box = latest(root, head); } catch { /* pas encore qualifié */ }
  const proof = box && JSON.parse(box.body);
  return [
    `<!-- Titre proposé : ${log.split('\n').pop()?.slice(2) || ''} -->`,
    '<!-- À rédiger par l’auteur : section « Pourquoi » (titre de niveau 2), cause et besoin. -->', '',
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

/** Ce qui part en staging est-il l'arbre certifié et qualifié ? Lecture seule, aucun déploiement. */
function transport(root, { candidate = 'HEAD', target, signersRef = 'origin/main' }) {
  if (!target) throw new Error('usage : gov:transport -- --target <ref ou SHA à déployer> [--candidate <SHA qualifié>]');
  const head = git(root, ['rev-parse', candidate]);
  const tree = git(root, ['rev-parse', `${head}^{tree}`]);
  const targetSha = git(root, ['rev-parse', `${target}^{commit}`]);
  const signers = readSigners(root, signersRef);
  const read = file => { try { return JSON.parse(fs.readFileSync(path.join(proofDir(root), file), 'utf8')); } catch { return null; } };
  const proof = opened(read(`${head}.json`), signers);
  const qualified = proof?.v === VERSION && proof.head === head && proof.tree === tree
    && Array.isArray(proof.steps) && proof.steps.length > 0 && proof.steps.every(s => ['PASS', 'REUSED', 'COVERED'].includes(s.status));
  const certified = opened(read(`certification-${tree}.json`), signers)?.tree === tree;
  const identical = git(root, ['rev-parse', `${targetSha}^{tree}`]) === tree;
  return { ok: qualified && certified && identical, qualified, certified, identical, authorizedSigners: signers.length, tree, target: targetSha,
    rollback: `git revert --no-edit ${targetSha}   # ou -m 1 si commit de merge ; les migrations ne sont pas annulées` };
}

function arg(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : '';
}

function main(argv = process.argv.slice(2)) {
  const [command] = argv;
  const root = arg(argv, '--root') || path.resolve(__dirname, '..');
  if (command === 'keygen') {
    const { file, entry } = keygen();
    console.log(`Clé privée : ${file}\nÀ ajouter (PR séparée, mergée par vous) dans ${SIGNERS} :\n${JSON.stringify(entry)}`);
  } else if (command === 'pr-body') {
    const text = prBody(root, arg(argv, '--base') || 'origin/main');
    const file = path.join(proofDir(root), 'PR_BODY.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
    console.log(file);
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
    throw new Error('commandes : keygen | pr-body | admit | certify | transport');
  }
}

if (require.main === module) {
  try { main(); } catch (error) { console.error('✖ ' + error.message); process.exitCode = 1; }
}

module.exports = { VERSION, ADMISSIBLE, NOT_COVERED, sign, opened, record, parseBlock, admit, readSigners, prBody, keygen, certify, transport, keyId };
