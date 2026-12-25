/**
 * @komerce-arch
 * @role          preflight-final-state-guard
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   medium
 * @inputs        SHA attendu, SHA courant, nombre de fichiers suivis modifiés
 * @outputs       erreur si HEAD ou l'arbre suivi a changé pendant la qualification
 * @depends       none
 * @used-by       scripts/pr-preflight.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      AGENTS.md
 * @impact-areas  governance, developer-workflow
 * @version       2026-10-v1
 */
'use strict';

/** Une preuve ne porte que sur le commit qui était HEAD, arbre suivi propre, au début et à la fin. */
function assertFinalState({ expectedSha, actualSha, trackedDirtyCount }) {
  if (actualSha !== expectedSha) {
    throw new Error('HEAD modifié pendant le preflight : validation du commit final requise.');
  }
  if (trackedDirtyCount > 0) {
    throw new Error(`Arbre suivi modifié pendant le preflight (${trackedDirtyCount} fichier(s)) : committer puis relancer.`);
  }
}

module.exports = { assertFinalState };
