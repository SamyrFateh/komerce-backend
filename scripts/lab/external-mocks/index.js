/**
 * @komerce-arch
 * @role          lab-external-mocks-preload
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   high
 * @inputs        node -r ./scripts/lab/external-mocks server.js ; DATABASE_URL, NODE_ENV, LAB_SCENARIO_<PRESTATAIRE>
 * @outputs       interception transport active, ou process.exit(1) si l'environnement n'est pas un poste local
 * @depends       scripts/lab/external-mocks/core.js
 * @used-by       scripts/lab/README.md, tests/unit/lab-external-mocks.test.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      no_real_external_traffic_in_lab, default_deny
 * @impact-areas  developer-workflow, testing
 * @version       2026-12-v1
 */
'use strict';

try {
  require('./core').install();
} catch (err) {
  process.stderr.write(`[lab-external-mocks] ${err.message}\nRefus de démarrer : ce préchargement ne s'exécute que sur un poste local (DATABASE_URL locale, hors production).\n`);
  process.exit(1);
}
