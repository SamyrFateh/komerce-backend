/**
 * @komerce-arch
 * @role          test-input-recorder
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        fichier de trace désigné par KOMERCE_INPUT_TRACE : { root, files }
 * @outputs       entrées du dépôt réellement consultées par chaque suite Jest, dans ce même fichier
 * @depends       none
 * @used-by       scripts/lib/unit-resume.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      AGENTS.md
 * @impact-areas  governance, developer-workflow
 * @version       2026-12-v1
 *
 * Chargé par `node --require` dans un Jest --runInBand. Ne modifie aucun résultat : il note les chemins.
 * Doute (sous-processus, worker, accès à .git, suite non délimitée) : la suite dépendra de l'arbre entier.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const traceFile = process.env.KOMERCE_INPUT_TRACE;
delete process.env.KOMERCE_INPUT_TRACE; // invisible des tests et des sous-processus

if (traceFile) {
  const readFileSync = fs.readFileSync;
  const existsSync = fs.existsSync;
  const writeFileSync = fs.writeFileSync;
  const { root, files } = JSON.parse(readFileSync(traceFile, 'utf8'));
  const suites = new Set(files);
  const bucket = () => ({ paths: new Set(), lists: new Set(), doubt: null });
  const shared = bucket();
  const absent = new Set();
  const perSuite = new Map();
  let current = null;

  const relative = p => {
    if (typeof p === 'number' || p === null || p === undefined) return null;
    const raw = p instanceof URL ? require('url').fileURLToPath(p) : String(p);
    const rel = path.relative(root, path.resolve(raw)).replace(/\\/g, '/');
    // Hors dépôt : hors contrat. node_modules : déjà dans l'empreinte commune (inventaire complet).
    if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel) || /(?:^|\/)node_modules(?:\/|$)/.test(rel)) return null;
    return rel;
  };

  /** Le module Jest nommé est-il l'appelant direct ? (un test peut lire le source d'un autre test) */
  const calledBy = name => {
    const { prepareStackTrace, stackTraceLimit } = Error;
    try {
      Error.prepareStackTrace = (_, sites) => sites;
      Error.stackTraceLimit = 12;
      const caller = new Error().stack.map(s => s.getFileName() || '').find(f => f && f !== __filename && !f.startsWith('node:') && !/[\\/]graceful-fs[\\/]/.test(f));
      return (caller || '').replace(/\\/g, '/').includes(`/node_modules/${name}/`);
    } finally { Error.prepareStackTrace = prepareStackTrace; Error.stackTraceLimit = stackTraceLimit; }
  };

  const doubt = why => { (current || shared).doubt = (current || shared).doubt || why; };
  const note = (kind, p) => {
    let rel;
    try { rel = relative(p); } catch { doubt('chemin illisible'); return; }
    if (rel === null) return;
    if (rel === '.git' || rel.startsWith('.git/')) { if (current) doubt('.git'); return; }
    // L'inventaire préalable de Jest parcourt tout le dépôt : aucune suite n'en lit le contenu.
    if (!current && calledBy('jest-haste-map')) return;
    if (kind === 'content' && suites.has(rel) && calledBy('jest-runner')) {
      current = perSuite.get(rel) || bucket();
      perSuite.set(rel, current);
    }
    (current || shared)[kind === 'list' ? 'lists' : 'paths'].add(rel);
    // Jest mémorise ses résolutions pour tout le processus : une absence vaut pour chaque suite du lot.
    if (kind === 'stat' && !existsSync(path.join(root, rel))) absent.add(rel);
  };

  const KINDS = { readFile: 'content', open: 'content', copyFile: 'content', cp: 'list', readlink: 'content', createReadStream: 'content',
    openAsBlob: 'content', stat: 'stat', lstat: 'stat', access: 'stat', exists: 'stat', realpath: 'stat', readdir: 'list', opendir: 'list', glob: 'list' };
  const wrap = (owner, name, kind) => {
    const original = owner && owner[name];
    if (typeof original !== 'function') return;
    const wrapped = function (...args) {
      if (/^glob/.test(name)) doubt('glob'); else note(kind, args[0]);
      return Reflect.apply(original, this, args);
    };
    for (const key of Reflect.ownKeys(original)) {
      if (['length', 'name', 'prototype'].includes(key)) continue;
      Object.defineProperty(wrapped, key, Object.getOwnPropertyDescriptor(original, key));
    }
    if (typeof original.native === 'function') {
      wrapped.native = function (...args) { note(kind, args[0]); return Reflect.apply(original.native, this, args); };
    }
    owner[name] = wrapped;
  };
  for (const [name, kind] of Object.entries(KINDS)) {
    wrap(fs, name, kind);
    wrap(fs, name + 'Sync', kind);
    wrap(fs.promises, name, kind);
  }

  // Avant la première suite, Jest inventorie lui-même le dépôt : ce n'est pas une entrée de test.
  const escape = (owner, name) => {
    const original = owner[name];
    owner[name] = new Proxy(original, {
      apply(target, self, args) { if (current) doubt('sous-processus'); return Reflect.apply(target, self, args); },
      construct(target, args, self) { if (current) doubt('worker'); return Reflect.construct(target, args, self); },
    });
  };
  const cp = require('child_process');
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) escape(cp, name);
  escape(require('worker_threads'), 'Worker');

  process.on('exit', () => {
    // Modules chargés par Node lui-même (configuration, environnement de test) : une seule lecture par processus.
    for (const file of Object.keys(require.cache)) { const rel = relative(file); if (rel) shared.paths.add(rel); }
    const plain = b => ({ paths: [...b.paths], lists: [...b.lists], doubt: b.doubt });
    writeFileSync(traceFile, JSON.stringify({ done: true, shared: plain(shared), absent: [...absent],
      suites: Object.fromEntries([...perSuite].map(([file, b]) => [file, plain(b)])) }));
  });
}
