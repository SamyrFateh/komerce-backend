/**
 * @komerce-arch
 * @role          unit-batch-resume
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        arbre git (HEAD, statut), fichiers ignorés, node_modules installé, environnement
 * @outputs       <git-dir>/komerce-unit-resume-v2/<empreinte>/*.json (preuves locales de lots Jest)
 * @depends       git
 * @used-by       scripts/feature-invariant-check.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      AGENTS.md
 * @impact-areas  governance, developer-workflow
 * @version       2026-12-v2
 *
 * Reprise LOCALE des lots Jest unitaires. Jamais une preuve CI (désactivée si CI).
 *
 * - Sources suivies : arbre git propre => contenu identique à HEAD^{tree}. Seules les projections
 *   régénérées puis restaurées par le preflight peuvent différer ; leur contenu entre dans l'empreinte.
 * - Fichiers ignorés hors node_modules : empreinte de contenu.
 * - Dépendances installées : inventaire (chemin, taille, mtime, ctime, inode), sans lire les octets.
 *   Le ctime change à toute écriture et ne se restaure pas par utimes : deux inventaires égaux
 *   prouvent l'absence de mutation ENTRE les deux, donc un contrôle par exécution suffit au lieu
 *   d'un par lot. Le lockfile n'est jamais pris pour preuve de l'installation.
 *   Cette propriété est vérifiée sur le volume réel (probeChangeTime) ; sinon, pas de reprise.
 * - Pendant l'exécution, les sources sont recontrôlées avant l'écriture de chaque preuve : un lot
 *   pendant lequel un fichier suivi est réécrit, même à l'identique, n'est jamais conservé.
 * Limite : protège des mutations accidentelles, pas d'un acteur qui falsifie le ctime du volume.
 * Tout doute => pas de reprise, les tests s'exécutent.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const VERSION = 'komerce-unit-resume-v2';
const RACY_MS = 2000;
const MAX_CONTENT_BYTES = 64 * 1024 * 1024;
const KEEP = 5;
// Identifiants de fenêtre/terminal : changent à chaque session, lus par aucun code du dépôt.
const VOLATILE_ENV = new Set(['WT_SESSION', 'WT_PROFILE_ID', 'TERM_SESSION_ID', 'WINDOWID', 'SHLVL', 'OLDPWD', '_']);

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function gitRun(root, args) {
  const r = spawnSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.trustctime=true', '-c', 'core.checkStat=default', ...args],
    { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))) });
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]} indisponible`);
  return r.stdout;
}

function statLine(rel, st) {
  return [rel, st.mode, st.size, st.mtimeNs, st.ctimeNs, st.ino, st.dev].join('\0') + '\n';
}

/** Le volume met-il à jour le ctime quand contenu et mtime semblent inchangés ? */
function probeChangeTime(dir) {
  const file = path.join(dir, `.${VERSION}.${process.pid}.${crypto.randomBytes(6).toString('hex')}`);
  try {
    fs.writeFileSync(file, 'a', { flag: 'wx' });
    const before = fs.lstatSync(file, { bigint: true });
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
    fs.writeFileSync(file, 'b');
    fs.utimesSync(file, Number(before.atimeMs) / 1000, Number(before.mtimeMs) / 1000);
    const after = fs.lstatSync(file, { bigint: true });
    return after.size === before.size && after.ctimeNs > before.ctimeNs ? before.dev : null;
  } finally { fs.rmSync(file, { force: true }); }
}

/** Inventaire d'une arborescence, sans lecture des fichiers. */
function inventory(root, start, acc) {
  for (const entry of fs.readdirSync(start, { withFileTypes: true }).sort(byName)) {
    const file = path.join(start, entry.name);
    const rel = path.relative(root, file).replace(/\\/g, '/');
    if (entry.isDirectory()) { acc.hash.update(rel + '/\n'); inventory(root, file, acc); continue; }
    const st = fs.lstatSync(file, { bigint: true });
    if (entry.isSymbolicLink()) {
      const target = path.relative(root, fs.realpathSync(file));
      if (!target || target.startsWith('..') || path.isAbsolute(target)) throw new Error(`lien hors du dépôt : ${rel}`);
      acc.hash.update('-> ' + target.replace(/\\/g, '/') + '\n');
    } else if (!entry.isFile()) throw new Error(`type de fichier non couvert : ${rel}`);
    if (st.dev !== acc.dev) throw new Error(`autre volume, ctime non vérifié : ${rel}`);
    const ms = Number(st.ctimeNs / 1000000n);
    if (ms > acc.newest) acc.newest = ms;
    acc.hash.update(statLine(rel, st));
    acc.files += 1;
  }
}

/** Fichiers ignorés hors node_modules : contenu ; au-delà du plafond, inventaire (plus strict). */
function ignoredContent(root, start, acc) {
  const st = fs.lstatSync(start);
  const rel = path.relative(root, start).replace(/\\/g, '/');
  if (st.isDirectory()) {
    if (path.basename(start) === 'node_modules') { inventory(root, start, acc); return; }
    for (const entry of fs.readdirSync(start, { withFileTypes: true }).sort(byName)) ignoredContent(root, path.join(start, entry.name), acc);
  } else if (st.isFile()) {
    acc.bytes += st.size;
    acc.hash.update(acc.bytes > MAX_CONTENT_BYTES
      ? statLine(rel, fs.lstatSync(start, { bigint: true }))
      : `${rel}\0${sha(fs.readFileSync(start))}\n`);
    acc.files += 1;
  } else throw new Error(`type de fichier non couvert : ${rel}`);
}

function environmentKey(root, env = process.env) {
  return sha(JSON.stringify([process.version, process.platform, process.arch, process.execPath, root,
    Object.keys(env).filter(k => !VOLATILE_ENV.has(k)).sort().map(k => [k, env[k]])]));
}

/**
 * État des fichiers suivis par rapport à HEAD. Seules les projections que le preflight régénère puis
 * restaure (derived) peuvent différer : leur contenu exact entre alors dans l'empreinte.
 */
function treeState(root, derived, regenerated = false) {
  const out = gitRun(root, ['status', '--porcelain', '-z', '--untracked-files=all']);
  return JSON.stringify(out.split('\0').filter(Boolean).sort().map(line => {
    const rel = line.slice(3);
    if (line.slice(0, 3) !== ' M ' || !derived.includes(rel)) throw new Error('arbre de travail non propre : ' + rel);
    // regenerated : projection reconstruite depuis les sources suivies, donc hors identité.
    return regenerated ? null : [rel, sha(fs.readFileSync(path.join(root, rel)))];
  }).filter(Boolean));
}

/** Empreinte complète. Lève une erreur explicite si une garantie manque. */
function attest(root, dev, env = process.env, derived = [], surface = null, regenerated = false) {
  const tree = treeState(root, derived, regenerated);
  const hidden = gitRun(root, ['ls-files', '-v']).split('\n').find(line => /^[a-zS]/.test(line));
  if (hidden) throw new Error(`fichier masqué à git : ${hidden.slice(2)}`);
  const acc = { hash: crypto.createHash('sha256'), dev, newest: 0, files: 0, bytes: 0 };
  const ignored = gitRun(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']);
  for (const rel of ignored.split('\0').filter(Boolean).sort()) ignoredContent(root, path.join(root, rel), acc);
  // Écriture trop récente (ou horloge reculée) : une seconde écriture au même instant serait invisible.
  if (acc.newest > Date.now() - RACY_MS) throw new Error('dépendances modifiées à l’instant');
  // surface : seuls les blobs qu'il retient entrent dans l'identité (invalidation sélective).
  const head = surface
    ? sha(gitRun(root, ['ls-tree', '-r', '-z', 'HEAD']).split('\0').filter(l => l && surface(l.slice(l.indexOf('\t') + 1))).join('\n'))
    : gitRun(root, ['rev-parse', 'HEAD', 'HEAD^{tree}']).trim();
  return { key: sha(JSON.stringify([VERSION, head, tree, environmentKey(root, env), acc.hash.digest('hex')])), files: acc.files };
}

/** Témoin des sources suivies pendant une exécution : toute écriture, même annulée, le change. */
function sourceWitness(root, tracked) {
  return tracked.map(rel => statLine(rel, fs.lstatSync(path.join(root, rel), { bigint: true })));
}

function prune(base, keep) {
  const dirs = fs.readdirSync(base, { withFileTypes: true }).filter(e => e.isDirectory())
    .map(e => ({ dir: path.join(base, e.name), t: fs.statSync(path.join(base, e.name)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  for (const old of dirs.slice(keep)) fs.rmSync(old.dir, { recursive: true, force: true });
}

/**
 * isValid(report, batch) : validation stricte du rapport Jest, fournie par l'appelant.
 * Retourne null (reprise inactive, motif affiché) ou { read, write, readSplit, writeSplit, stillValid, stats }.
 */
function openUnitResume(root, { isValid, derived = [], surface = null, regenerated = false, env = process.env, log = console.log } = {}) {
  if (env.CI || env.KOMERCE_PREFLIGHT_RESUME !== '1') return null;
  try {
    const started = Date.now();
    const base = path.join(gitRun(root, ['rev-parse', '--absolute-git-dir']).trim(), VERSION);
    fs.mkdirSync(base, { recursive: true });
    const dev = probeChangeTime(base);
    if (dev === null) throw new Error('ce volume ne garantit pas le ctime');
    const tracked = gitRun(root, ['ls-files', '-z']).split('\0').filter(Boolean);
    let witness = sourceWitness(root, tracked);
    const tree = treeState(root, derived, regenerated);
    const { key, files } = attest(root, dev, env, derived, surface, regenerated);
    const dir = path.join(base, key);
    fs.mkdirSync(dir, { recursive: true });
    fs.utimesSync(dir, new Date(), new Date());
    prune(base, KEEP);
    const stats = { attestMs: Date.now() - started, files, reused: 0, savedMs: 0, written: 0 };
    log(`  Reprise active : empreinte ${key.slice(0, 12)}, ${files} fichier(s) hors git, ${stats.attestMs} ms`);

    const fileFor = (kind, batch) => path.join(dir, `${kind}-${sha(JSON.stringify(batch))}.json`);
    const load = (kind, batch) => {
      try {
        const box = JSON.parse(fs.readFileSync(fileFor(kind, batch), 'utf8'));
        return box.v === VERSION && box.key === key && box.kind === kind && box.digest === sha(JSON.stringify([batch, box.body])) ? box.body : null;
      } catch { return null; }
    };
    const save = (kind, batch, body) => {
      let tmp;
      try {
        const file = fileFor(kind, batch);
        tmp = `${file}.${crypto.randomBytes(8).toString('hex')}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ v: VERSION, key, kind, body, digest: sha(JSON.stringify([batch, body])) }), { flag: 'wx' });
        fs.renameSync(tmp, file);
        return true;
      } catch { return false; } finally { if (tmp) fs.rmSync(tmp, { force: true }); }
    };
    // Un fichier suivi réécrit pendant le lot, même à l'identique : contenu lu incertain, lot non conservé.
    // Le témoin repart de l'état courant seulement si le contenu est resté celui de l'ouverture.
    const sourcesUntouched = () => {
      const now = sourceWitness(root, tracked);
      const touched = tracked.filter((_, i) => now[i] !== witness[i]);
      if (!touched.length) return true;
      log(`  Lot non conservé : ${touched.slice(0, 3).join(', ')} réécrit pendant l'exécution`);
      if (treeState(root, derived, regenerated) === tree) witness = now;
      return false;
    };
    return {
      stats,
      read(batch) {
        const body = load('report', batch);
        if (!body || !isValid(body.report, batch)) return null;
        stats.reused += 1;
        stats.savedMs += Number(body.ms) || 0;
        return body.report;
      },
      write(batch, report, ms) {
        try {
          if (isValid(report, batch) && sourcesUntouched() && save('report', batch, { report, ms })) stats.written += 1;
        } catch { /* contrôle impossible : aucune preuve conservée */ }
      },
      // Une subdivision n'est pas un succès : elle évite seulement de rejouer un crash natif connu.
      readSplit(batch) {
        const at = load('split', batch)?.at;
        return Number.isInteger(at) && at > 0 && at < batch.length ? at : 0;
      },
      writeSplit(batch, at) { save('split', batch, { at }); },
      stillValid() {
        try { return attest(root, dev, env, derived, surface, regenerated).key === key; } catch { return false; }
      },
      // Entre deux étapes seulement : une projection régénérée puis restaurée change le ctime sans
      // changer le contenu. Le témoin n'est repris que si l'arbre est redevenu celui de l'ouverture.
      resync() {
        try { if (treeState(root, derived, regenerated) !== tree) return false; witness = sourceWitness(root, tracked); return true; } catch { return false; }
      },
    };
  } catch (error) {
    log('  Reprise inactive : ' + error.message);
    return null;
  }
}

module.exports = { VERSION, probeChangeTime, openUnitResume };
