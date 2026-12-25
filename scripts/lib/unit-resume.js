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
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const VERSION = 'komerce-unit-resume-v2';
const RACY_MS = 2000;
const MAX_CONTENT_BYTES = 64 * 1024 * 1024;
const KEEP = 8;
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;
// Entrées de toute suite : lanceur, configuration, mocks automatiques (résolus sans lecture explicite).
const ALWAYS = /^(?:public\/boutique\/)?(?:package\.json|jest[^/]*\.js|babel[^/]*|\.babelrc[^/]*)$|(?:^|\/)__mocks__\/|^scripts\/lib\/(?:unit-resume|input-recorder)\.js$|^scripts\/(?:run-staged-related-tests|feature-invariant-check)\.js$/;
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
function attest(root, dev, env = process.env, derived = [], regenerated = false) {
  const tree = treeState(root, derived, regenerated);
  const hidden = gitRun(root, ['ls-files', '-v']).split('\n').find(line => /^[a-zS]/.test(line));
  if (hidden) throw new Error(`fichier masqué à git : ${hidden.slice(2)}`);
  const acc = { hash: crypto.createHash('sha256'), dev, newest: 0, files: 0, bytes: 0 };
  const ignored = gitRun(root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']);
  for (const rel of ignored.split('\0').filter(Boolean).sort()) ignoredContent(root, path.join(root, rel), acc);
  // Écriture trop récente (ou horloge reculée) : une seconde écriture au même instant serait invisible.
  if (acc.newest > Date.now() - RACY_MS) throw new Error('dépendances modifiées à l’instant');
  const head = gitRun(root, ['rev-parse', 'HEAD', 'HEAD^{tree}']).trim();
  const outside = acc.hash.digest('hex');
  // suiteKey : tout sauf le contenu suivi, qui est vérifié entrée par entrée pour chaque suite.
  const suiteEnv = { ...env, NODE_ENV: env.NODE_ENV || 'test' }; // valeur que Jest pose lui-même
  delete suiteEnv.KOMERCE_PREFLIGHT_RESUME_BASE;
  return { key: sha(JSON.stringify([VERSION, head, tree, environmentKey(root, env), outside])),
    suiteKey: sha(JSON.stringify([VERSION, 'suites', tree, environmentKey(root, suiteEnv), outside])), files: acc.files };
}

/** Témoin des sources suivies pendant une exécution : toute écriture, même annulée, le change. */
function sourceWitness(root, tracked) {
  return tracked.map(rel => statLine(rel, fs.lstatSync(path.join(root, rel), { bigint: true })));
}

/** Vue du contenu suivi : blobs de HEAD, plus le contenu réel des projections modifiées. */
function trackedView(root, base) {
  const blobs = new Map();
  const dirs = new Set(['']);
  for (const line of gitRun(root, ['ls-tree', '-r', '-z', 'HEAD']).split('\0').filter(Boolean)) {
    const tab = line.indexOf('\t');
    const rel = line.slice(tab + 1);
    blobs.set(rel, line.slice(0, tab));
    for (let d = rel; d.includes('/');) { d = d.slice(0, d.lastIndexOf('/')); dirs.add(d); }
  }
  for (const line of gitRun(root, ['status', '--porcelain', '-z']).split('\0').filter(Boolean)) {
    const rel = line.slice(3);
    blobs.set(rel, sha(fs.readFileSync(path.join(root, rel))));
  }
  const all = [...blobs.keys()].sort();
  const always = all.filter(rel => ALWAYS.test(rel));
  const whole = sha(JSON.stringify([gitRun(root, ['rev-parse', 'HEAD', 'HEAD^{tree}']), base]));
  // Volume insensible à la casse : une seule graphie, donc jamais un « absent » à tort.
  const folded = process.platform === 'win32' || process.platform === 'darwin' ? new Map(all.map(rel => [rel.toLowerCase(), rel])) : null;
  const names = new Map();
  const list = dir => {
    if (!names.has(dir)) names.set(dir, sha(all.filter(rel => !dir || rel.startsWith(dir + '/')).join('\n')));
    return names.get(dir);
  };
  return ({ paths, lists, absent, doubt }) => {
    if (doubt) return whole;
    const state = rel => blobs.get(folded ? folded.get(rel.toLowerCase()) || rel : rel) || (dirs.has(rel) ? 'dossier' : 'absent');
    return sha(JSON.stringify([[...new Set([...always, ...paths, ...absent])].sort().map(rel => [rel, state(rel)]), [...lists].sort().map(dir => [dir, list(dir)])]));
  };
}

/** Entrées d'une suite depuis la trace du processus. Suite non délimitée ou trace incomplète : null. */
function suiteInputs(trace, file) {
  const own = trace?.done && trace.suites[file];
  if (!own) return null;
  const { shared } = trace;
  const doubt = own.doubt || shared.doubt;
  return doubt ? { paths: [], lists: [], absent: [], doubt }
    : { paths: [...new Set([...shared.paths, ...own.paths])], lists: [...new Set([...shared.lists, ...own.lists])], absent: trace.absent, doubt: null };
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
function openUnitResume(root, { isValid, derived = [], regenerated = false, env = process.env, log = console.log } = {}) {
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
    const { key, suiteKey, files } = attest(root, dev, env, derived, regenerated);
    const dir = path.join(base, key);
    const suiteDir = path.join(base, suiteKey);
    for (const d of [dir, suiteDir]) { fs.mkdirSync(d, { recursive: true }); fs.utimesSync(d, new Date(), new Date()); }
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
    let digest = null;
    const digestOf = inputs => { digest = digest || trackedView(root, env.KOMERCE_PREFLIGHT_RESUME_BASE || ''); return digest(inputs); };
    const suiteFile = (context, file) => path.join(suiteDir, `suite-${sha(JSON.stringify([context, file]))}.gz`);
    return {
      stats,
      /** Résultat Jest prouvé d'une suite dont aucune entrée consultée n'a changé, sinon null. */
      readSuite(context, file) {
        try {
          const box = JSON.parse(zlib.gunzipSync(fs.readFileSync(suiteFile(context, file))));
          const age = Date.now() - box.at;
          if (box.v !== VERSION || box.key !== suiteKey || !(age >= 0 && age <= MAX_AGE_MS)) return null;
          if (box.seal !== sha(JSON.stringify([context, file, box.at, box.inputs, box.digest, box.result]))) return null;
          if (digestOf(box.inputs) !== box.digest) return null;
          stats.reused += 1;
          stats.savedMs += Number(box.result.ms) || 0;
          return box.result;
        } catch { return null; }
      },
      /** Prépare l'enregistrement des entrées d'un Jest --runInBand. */
      record(suites) {
        const file = path.join(suiteDir, `.trace-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
        fs.writeFileSync(file, JSON.stringify({ root, files: suites }));
        return { nodeArgs: ['--require', path.join(__dirname, 'input-recorder.js')], env: { KOMERCE_INPUT_TRACE: file },
          read() { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } finally { fs.rmSync(file, { force: true }); } } };
      },
      /** Retire l'acquis des suites dont une exécution plus récente a échoué ; sans rapport lisible, de tout le lot. */
      dropSuites(context, suites, report) {
        const passed = new Set((report?.testResults || []).filter(r => r.status === 'passed').map(r => path.relative(root, r.name || r.testFilePath || '').replace(/\\/g, '/')));
        for (const file of suites) if (!passed.has(file)) fs.rmSync(suiteFile(context, file), { force: true });
      },
      /** Une preuve par suite réussie. Lot ayant réécrit une source : aucune preuve. */
      writeSuites(context, suites, report, trace) {
        try {
          if (!report || report.success !== true || !sourcesUntouched()) return;
          const byFile = new Map((report.testResults || []).map(r => [path.relative(root, r.name || r.testFilePath || '').replace(/\\/g, '/'), r]));
          for (const file of suites) {
            const r = byFile.get(file);
            const inputs = suiteInputs(trace, file);
            if (!r || r.status !== 'passed' || !inputs) continue;
            const result = { status: r.status, ms: (r.endTime - r.startTime) || 0, assertionResults: (r.assertionResults || []).map(a => ({ status: a.status })) };
            const at = Date.now();
            const body = { v: VERSION, key: suiteKey, at, inputs, digest: digestOf(inputs), result };
            const target = suiteFile(context, file);
            const tmp = `${target}.${crypto.randomBytes(6).toString('hex')}.tmp`;
            fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify({ ...body, seal: sha(JSON.stringify([context, file, at, inputs, body.digest, result])) })));
            fs.renameSync(tmp, target);
            stats.written += 1;
          }
        } catch (error) { log('  Preuves par suite non conservées : ' + error.message); }
      },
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
      forget(batch) { fs.rmSync(fileFor('report', batch), { force: true }); },
      // Une subdivision n'est pas un succès : elle évite seulement de rejouer un crash natif connu.
      readSplit(batch) {
        const at = load('split', batch)?.at;
        return Number.isInteger(at) && at > 0 && at < batch.length ? at : 0;
      },
      writeSplit(batch, at) { save('split', batch, { at }); },
      stillValid() {
        try { return attest(root, dev, env, derived, regenerated).key === key; } catch { return false; }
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
