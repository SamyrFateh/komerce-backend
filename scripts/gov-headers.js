/**
 * @komerce-arch
 * @role          arch-header-preparation
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   medium
 * @inputs        fichiers JS ajoutés depuis la base, cartes features/*.feature.js, require() relatifs
 * @outputs       squelettes @komerce-arch dont les champs de jugement restent à renseigner
 * @depends       git
 * @used-by       scripts/pr-preflight.js, scripts/lib/local-qualification.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      AGENTS.md
 * @impact-areas  governance, developer-workflow
 * @version       2026-12-v1
 *
 * Ne remplit que ce qui se déduit du dépôt. Rôle, couche, criticité, accès base et doctrine ne sont
 * jamais devinés : ils portent un marqueur que la qualification refuse.
 */
'use strict';

const cp = require('child_process');
const fs = require('fs');
const path = require('path');

const MARKER = 'A_RENSEIGNER';
const SCOPE = /^(?:bootstrap|middleware|routes|services|scripts|utils|validators|db|config)\/.+\.js$/;

function git(root, args) {
  const r = cp.spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: process.env });
  if (r.status !== 0) throw new Error(`git ${args[0]} indisponible`);
  return r.stdout.split('\0').filter(Boolean);
}

const added = (root, base) => git(root, ['diff', '-z', '--name-only', '--diff-filter=A', base, '--']).filter(f => SCOPE.test(f));
const header = text => (text.match(/\/\*\*[\s\S]*?@komerce-arch[\s\S]*?\*\//) || [''])[0];

function localRequires(root, file, text) {
  return [...text.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)].map(m => {
    const target = path.posix.join(path.posix.dirname(file), m[1]);
    return [target, `${target}.js`, `${target}/index.js`].find(c => fs.existsSync(path.join(root, c)) && fs.statSync(path.join(root, c)).isFile());
  }).filter(Boolean);
}

function domainOf(root, file) {
  const dir = path.join(root, 'features');
  const owners = fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.feature.js')
    && fs.readFileSync(path.join(dir, n), 'utf8').includes(`'${file}'`)) : [];
  return owners.length === 1 ? owners[0].replace('.feature.js', '') : MARKER;
}

function skeleton(root, file, text) {
  const uses = localRequires(root, file, text);
  const usedBy = git(root, ['ls-files', '-z', '*.js']).filter(f => f !== file && fs.existsSync(path.join(root, f))
    && localRequires(root, f, fs.readFileSync(path.join(root, f), 'utf8')).includes(file));
  const fields = [['role', MARKER], ['domain', domainOf(root, file)], ['layer', MARKER], ['criticality', MARKER],
    ['inputs', MARKER], ['outputs', MARKER], ['depends', uses.join(', ') || 'none'], ['used-by', usedBy.join(', ') || MARKER],
    ['db-read', MARKER], ['db-write', MARKER], ['db-txn', MARKER], ['doctrine', MARKER], ['impact-areas', MARKER],
    ['version', new Date().toISOString().slice(0, 7)]];
  return ['/**', ' * @komerce-arch', ...fields.map(([k, v]) => ` * @${k.padEnd(13)} ${v}`), ' */', ''].join('\n');
}

function insertMissing(root, base) {
  const done = [];
  for (const file of added(root, base)) {
    const full = path.join(root, file);
    const text = fs.readFileSync(full, 'utf8');
    if (header(text)) continue;
    const shebang = (text.match(/^#!.*\r?\n/) || [''])[0];
    fs.writeFileSync(full, shebang + skeleton(root, file, text) + text.slice(shebang.length));
    done.push(file);
  }
  if (done.length) console.log('En-têtes insérés, champs à renseigner puis committer : ' + done.join(', '));
  return done;
}

function assertNoPlaceholders(root, base) {
  const open = added(root, base).filter(f => fs.existsSync(path.join(root, f))
    && header(fs.readFileSync(path.join(root, f), 'utf8')).includes(MARKER));
  if (open.length) throw new Error(`En-têtes architecturaux incomplets (${MARKER}) : ${open.join(', ')}`);
}

module.exports = { MARKER, skeleton, insertMissing, assertNoPlaceholders };
