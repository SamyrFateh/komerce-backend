#!/usr/bin/env node
/**
 * @komerce-arch-lite
 * @role rm5712-partner-contract-check
 * @domain market-delegation
 * @layer tooling
 * @owner backend-core
 * @purpose Vérifie la couverture statique du contrat partenaire par le registre canonique ; aucun accès réseau ou base.
 * @db-read none
 * @db-write none
 * @impact-areas market-delegation,recette
 */
'use strict';
const { CAPABILITIES } = require('../../config/market-delegation-capabilities');
const manifest = require('../../docs/recette/RM5712_PARTNER_SEED_CONTRACT.json');
const registered = new Map(CAPABILITIES.map(row => [row.capability, row]));
const counts = new Map();
const rows = [];
const errors = [];
for (const workshop of manifest.workshops) {
  for (const name of workshop.capabilities) {
    counts.set(name, (counts.get(name) || 0) + 1);
    const row = registered.get(name);
    if (!row) { errors.push('UNKNOWN_CAPABILITY:' + name); continue; }
    rows.push({workshop:workshop.id, capability:name, effect:row.effect,
      scope:row.authority_scope, mode:row.delegation_mode, registry_status:row.status,
      runtime_verdict:'NOT_RUN'});
  }
}
for (const name of registered.keys()) {
  if (!counts.has(name)) errors.push('UNCOVERED_CAPABILITY:' + name);
  else if (counts.get(name) !== 1) errors.push('DUPLICATE_CAPABILITY:' + name);
}
const expected = Array.from({length:10}, (_,i) => 'RM'+String(i+1).padStart(2,'0'));
if (JSON.stringify(manifest.workshops.map(w=>w.id)) !== JSON.stringify(expected)) errors.push('WORKSHOP_IDS');
if (new Set(manifest.fixtures.map(f=>f.key)).size !== manifest.fixtures.length) errors.push('DUPLICATE_FIXTURE');
for (const j of manifest.journeys) {
  if (j.fixture && !manifest.fixtures.some(f=>f.key===j.fixture)) errors.push('UNKNOWN_FIXTURE:'+j.id);
}
console.log(JSON.stringify({schema:'rm5712-static-contract-check/1', verdict:errors.length?'FAIL':'PASS',
  runtime_verdict:'NOT_RUN', seed_applied:false, registered:registered.size, covered:rows.length,
  errors, rows},null,2));
process.exitCode = errors.length ? 1 : 0;
