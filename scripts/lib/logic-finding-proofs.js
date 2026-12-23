'use strict';

/**
 * @komerce-arch
 * @role          logic-finding-proofs
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        suspicion statique + sources réelles du dépôt
 * @outputs       motif prouvé par le code, ou null (la suspicion reste ouverte)
 * @depends       none
 * @used-by       scripts/audit-logic.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      invariant_executable_non_speculatif
 *
 * Un faux positif n'est jamais accepté sur parole : chaque preuve relit la
 * garde dans le code à chaque exécution. Si la garde disparaît, la preuve
 * échoue et la suspicion redevient visible.
 */

/** Position de la garde avant celle de l'écriture dans la même source. */
function guardedBefore(source, guard, write) {
  const g = source.search(guard);
  const w = source.search(write);
  return g >= 0 && w >= 0 && g < w;
}

const PROOFS = Object.freeze([
  {
    rule: 'LS-01', file: 'services/payment-service.js',
    reason: 'propriétaire canonique de payment_status ; chaque UPDATE porte la garde de transition',
    holds: ({ source }) => {
      const updates = source.match(/UPDATE orders SET payment_status[^`]*`/g) || [];
      return updates.length > 0 && updates.every(sql => sql.includes('AND ${guard}'));
    },
  },
  {
    rule: 'LS-06', file: 'services/payment-paypal.js',
    reason: 'capture à clé stable (identifiant de commande PayPal), relue chez PayPal si la réponse est perdue',
    holds: ({ read }) => {
      const client = read('services/paypal-client.js');
      const capture = client.slice(client.indexOf('async function captureOrder('), client.indexOf('async function getOrder('));
      return /'PayPal-Request-Id': `capture-\$\{paypalOrderId\}`/.test(capture)
        && /catch \(err\)[\s\S]*await getOrder\(paypalOrderId\)/.test(capture);
    },
  },
  {
    rule: 'LS-04', file: 'routes/admin/system.js',
    reason: 'générateur de jeux d’essai, refusé en production avant toute écriture',
    holds: ({ source }) => guardedBefore(source, /if \(env==='production'\) return res\.status\(403\)/, /INSERT\s+INTO\s+parcel_items/),
  },
  ...['services/simulator/cleanup.js', 'services/simulator/state-advancer.js'].map(file => ({
    rule: 'LS-04', file,
    reason: 'simulateur : toutes ses routes exigent un administrateur hors production',
    holds: ({ read }) => {
      const routes = read('routes/simulator.js');
      const handlers = routes.match(/^router\.\w+\([^\n]*/gm) || [];
      return /const adminAuth = \[[^\n]*requireNonProduction\(\)\]/.test(routes)
        && handlers.length > 0 && handlers.every(line => line.includes('...adminAuth'));
    },
  })),
  {
    rule: 'LS-05', file: 'services/parcel-item-mutation-service.js',
    reason: 'service propriétaire : le conflit est lu par l’appelant, qui refuse l’opération (409)',
    holds: ({ read, source }) => {
      const auto = read('services/auto-parcel.js');
      const calls = auto.match(/await assignParcelItem\(/g) || [];
      const checks = auto.match(/if \(rowCount !== 1\)/g) || [];
      const add = source.slice(source.indexOf('async function addParcelItemTraced('));
      return calls.length > 0 && calls.length === checks.length && /const row = await addParcelItem\([\s\S]{0,260}if \(!row\) throw/.test(add);
    },
  },
  {
    rule: 'LS-04', file: 'scripts/seed-a8-staging-two-orders.js',
    reason: 'jeu d’essai manuel, refusé hors staging et sans --apply',
    holds: ({ source }) => guardedBefore(source, /indexOf\('--apply'\) === -1\) throw/, /INSERT\s+INTO\s+parcel_items/)
      && guardedBefore(source, /RAILWAY_ENVIRONMENT !== 'staging'\) \{\s*throw/, /INSERT\s+INTO\s+parcel_items/),
  },
]);

/** @returns {string|null} motif si la preuve tient dans le code actuel. */
function proveFalsePositive(finding, read) {
  const proof = PROOFS.find(p => p.rule === finding.rule && p.file === finding.file);
  if (!proof) return null;
  try { return proof.holds({ source: read(finding.file), read }) ? proof.reason : null; }
  catch { return null; }
}

module.exports = { PROOFS, proveFalsePositive };
