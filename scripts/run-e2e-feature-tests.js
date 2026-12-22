#!/usr/bin/env node
'use strict';

/**
 * Runner canonique des E2E fonctionnels Feature First (tests/e2e-api/**).
 *
 * Même doctrine que scripts/run-integration-tests.js : un processus Jest par
 * fichier, pour qu'un pool PostgreSQL ou un handle ouvert ne contamine jamais
 * la suite suivante ; toutes les suites sont exécutées même après un échec,
 * puis un bilan exhaustif est affiché et le process sort en erreur si au moins
 * une suite est rouge.
 *
 * Convention de nommage — c'est elle qui porte l'ownership :
 *
 *     tests/e2e-api/<feature>.<scenario>.e2e.test.js
 *
 * Le segment avant le premier point EST la feature propriétaire déclarée dans
 * features/<feature>.feature.js (champ files.tests). Un fichier appartient à
 * exactement une feature ; les features traversées sont documentées dans
 * l'en-tête du scénario, jamais par une seconde déclaration d'ownership.
 *
 * Usage :
 *   node scripts/run-e2e-feature-tests.js                  # tout
 *   node scripts/run-e2e-feature-tests.js --feature=orders          # une feature
 *   node scripts/run-e2e-feature-tests.js --features=catalog,sourcing # plusieurs features
 *   node scripts/run-e2e-feature-tests.js --lot=1                   # un lot
 *
 * Précondition : DATABASE_URL pointe une base de test construite depuis
 * docs/db/railway-live-schema.sql puis réconciliée par scripts/ci-migrate.js.
 * Le prévol PostgreSQL bloque la campagne si la base est absente.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { checkPostgresPreflight } = require('./lib/pg-preflight');

const ROOT = path.resolve(__dirname, '..');
const E2E_DIR = path.join(ROOT, 'tests', 'e2e-api');
const JEST_BIN = require.resolve('jest/bin/jest');

// Lots du chantier E2E Feature First — ordre = criticité fonctionnelle.
const LOTS = {
  1: ['auth', 'auth-identity', 'catalog', 'shared-cart', 'orders', 'payments'],
  2: ['purchasing', 'logistics', 'inventory', 'customs', 'refunds', 'wallet',
      'loyalty', 'unsold-resolution'],
  3: ['business-rules', 'economic-engine', 'notifications', 'documents',
      'recommendations', 'incident-management', 'decision-signals', 'dashboard',
      'platform-ops', 'infrastructure', 'sourcing'],
  4: ['market-delegation'],
};

function parseArgs(argv) {
  const out = { feature: null, features: null, lot: null };
  for (const arg of argv.slice(2)) {
    const feature = /^--feature=(.+)$/.exec(arg);
    if (feature) { out.feature = feature[1]; continue; }
    const features = /^--features=(.+)$/.exec(arg);
    if (features) {
      out.features = [...new Set(features[1].split(',').map(v => v.trim()).filter(Boolean))].sort();
      continue;
    }
    const lot = /^--lot=(.+)$/.exec(arg);
    if (lot) { out.lot = lot[1]; continue; }
    throw new Error(`Argument inconnu : ${arg}`);
  }
  const selectors = [out.feature, out.features && out.features.length, out.lot].filter(Boolean);
  if (selectors.length > 1) {
    throw new Error('Utiliser un seul sélecteur : --feature, --features ou --lot');
  }
  return out;
}

/** @returns {{file: string, feature: string}[]} */
function listSuites() {
  if (!fs.existsSync(E2E_DIR)) return [];
  return fs.readdirSync(E2E_DIR)
    .filter((name) => name.endsWith('.e2e.test.js'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
    .map((name) => ({
      file: path.join('tests', 'e2e-api', name).replace(/\\/g, '/'),
      feature: name.split('.')[0],
    }));
}

function selectSuites(suites, { feature, features, lot }) {
  if (feature) {
    const kept = suites.filter((s) => s.feature === feature);
    if (!kept.length) {
      const known = [...new Set(suites.map((s) => s.feature))].sort().join(', ') || '(aucune)';
      throw new Error(`Aucun E2E pour la feature « ${feature} ». Features couvertes : ${known}`);
    }
    return kept;
  }
  if (features && features.length) {
    const knownSet = new Set(suites.map((s) => s.feature));
    const missing = features.filter(name => !knownSet.has(name));
    if (missing.length) {
      const known = [...knownSet].sort().join(', ') || '(aucune)';
      throw new Error(`Aucun E2E pour : ${missing.join(', ')}. Features couvertes : ${known}`);
    }
    const requested = new Set(features);
    return suites.filter((s) => requested.has(s.feature));
  }
  if (lot) {
    const members = LOTS[lot];
    if (!members) throw new Error(`Lot inconnu : ${lot} (valeurs : ${Object.keys(LOTS).join(', ')})`);
    return suites.filter((s) => members.includes(s.feature));
  }
  return suites;
}

async function runDisposableEco(suite) {
  const {Client}=require('pg');
  const {randomBytes}=require('crypto');
  const {assertTestDatabase}=require('../tests/helpers/e2eDbKit');
  const source=new URL(process.env.DATABASE_URL);
  assertTestDatabase(source.href);
  if(!['localhost','127.0.0.1'].includes(source.hostname)||source.search||source.hash)
    throw new Error('ECO_DISPOSABLE_LOOPBACK_REQUIRED');
  const name='test_eco_'+randomBytes(12).toString('hex');
  const target=new URL(source.href);
  target.pathname='/'+name;
  const maintenance=new URL(source.href);
  maintenance.pathname='/postgres';
  const client=new Client({connectionString:maintenance.href});
  let created=false;
  try {
    await client.connect();
    await client.query('CREATE DATABASE "'+name+'"');
    created=true;
    const env={...process.env,DATABASE_URL:target.href,NODE_ENV:'test',KOMERCE_DISABLE_CRONS:'true',ECO_DISPOSABLE_DB_NAME:name};
    const schemaClient=new Client({connectionString:target.href});
    await schemaClient.connect();
    try {
      const sql=fs.readFileSync(path.join(ROOT,'docs/db/railway-live-schema.sql'),'utf8');
      await schemaClient.query(sql);
    } finally {await schemaClient.end();}
    const bootstrap=spawnSync(process.execPath,['scripts/ci-db-bootstrap.js'],{cwd:ROOT,env,stdio:'inherit'});
    if(bootstrap.error||bootstrap.status!==0)throw new Error('ECO_BOOTSTRAP_FAILED');
    const result=spawnSync(process.execPath,[JEST_BIN,'--runTestsByPath',suite.file,'--ci','--runInBand','--forceExit'],{cwd:ROOT,env,stdio:'inherit'});
    return !result.error&&result.status===0;
  } finally {
    try {
      if(created)await client.query('DROP DATABASE "'+name+'" WITH (FORCE)');
    } finally {await client.end();}
  }
}

async function runSuite(suite) {
  if(suite.file==='tests/e2e-api/market-control-plane.provision-to-first-order.e2e.test.js'){
    try{return await runDisposableEco(suite);}
    catch(err){console.error('ECO disposable proof failed:',err.message);return false;}
  }
  console.log(`\n── ${suite.file}  [feature: ${suite.feature}] ──`);
  const result = spawnSync(
    process.execPath,
    [JEST_BIN, suite.file, '--ci', '--runInBand'],
    { cwd: ROOT, env: process.env, stdio: 'inherit' }
  );

  if (result.error) {
    console.error(`FAIL ${suite.file}: ${result.error.message}`);
    return false;
  }
  const passed = result.status === 0;
  console.log(`${passed ? 'PASS' : 'FAIL'} ${suite.file}`);
  return passed;
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
    return;
  }

  // Campagne E2E-API explicitement demandée : même doctrine que
  // run-integration-tests.js — PostgreSQL absent/mal configuré est une
  // ENVIRONMENT FAILURE, jamais une liste de suites FAIL (mission §5).
  const preflight = await checkPostgresPreflight();
  if (!preflight.ready) {
    console.error('ENVIRONMENT NOT READY: PostgreSQL unavailable');
    console.error('0 tests executed');
    console.error(`Reason (${preflight.stage}): ${preflight.reason}`);
    process.exitCode = 1;
    return;
  }
  console.log(`POSTGRES: available — ${preflight.reason}`);

  const all = listSuites();
  let suites;
  try {
    suites = selectSuites(all, args);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
    return;
  }

  if (!suites.length) {
    console.log('Aucune suite E2E sélectionnée.');
    return;
  }

  const failures = [];
  for (const suite of suites) {
    if (!(await runSuite(suite))) failures.push(suite.file);
  }

  const scope = args.feature ? `feature ${args.feature}`
    : args.features ? `features ${args.features.join(',')}`
      : args.lot ? `lot ${args.lot}`
        : 'tous lots';

  console.log('\n════════════════════════════════════════════════════════════');
  console.log(
    `E2E Feature First (${scope}) : ${suites.length} suite(s), ` +
    `${suites.length - failures.length} passée(s), ${failures.length} en échec.`
  );

  if (failures.length) {
    console.error('\nSuites en échec :');
    for (const file of failures) console.error(`- ${file}`);
    process.exitCode = 1;
    return;
  }
  console.log('Toutes les suites E2E sélectionnées sont vertes.');
}

if (require.main === module) main();

module.exports = { LOTS, parseArgs, listSuites, selectSuites };
