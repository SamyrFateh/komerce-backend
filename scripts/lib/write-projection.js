/**
 * @komerce-arch
 * @role          projection-idempotent-writer
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   medium
 * @inputs        couples [fichier, contenu] d'une même projection
 * @outputs       fichiers écrits seulement si leur contenu utile change
 * @depends       none
 * @used-by       scripts/lib/projections.js et les générateurs qu'il ordonne
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      AGENTS.md
 * @impact-areas  governance
 * @version       2026-12-v1
 *
 * Seule la date de génération est ignorée dans la comparaison : une projection identique n'est pas
 * réécrite, son horodatage ne bouge pas.
 */
'use strict';

const fs = require('fs');

const useful = text => text.split('\n')
  .map(line => (/g[ée]n[ée]r/i.test(line) ? line.replace(/\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?: ?UTC|Z)?)?/g, '<date>') : line)).join('\n');

function writeProjection(...pairs) {
  const state = pairs.map(([file, content]) => {
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    return { file, content, current, same: current !== null && useful(current) === useful(content) };
  });
  if (state.every(s => s.same)) return false;
  for (const s of state) if (s.current !== s.content) fs.writeFileSync(s.file, s.content, 'utf8');
  return true;
}

module.exports = { writeProjection };
