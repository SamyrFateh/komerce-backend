/**
 * @komerce-arch-lite
 * @role recipe-data
 * @domain sourcing
 * @layer util
 * @owner backend-core
 * @purpose Reconnaître une source ou un fournisseur créé par une recette, d'après son préfixe réservé. Lecture seule : sert à masquer, jamais à supprimer.
 * @db-read none
 * @db-write none
 * @db-txn none
 */
'use strict';

// Préfixes réservés par les runners : hub-v1-certification-runner, c04-guided, rm5712-qualify-p02.
const NAME = /^(?:E2E-|RECETTE[ -]FICTIVE\b|RM5712\b)/i;
const SOURCE = /^[a-z]+:(?:[a-z_]+:)?(?:E2E-|RECETTE-FICTIVE-|RM5712-)/i;

const isRecipeSupplierName = name => NAME.test(String(name || '').trim());
const isRecipeSourceRef = ref => SOURCE.test(String(ref || ''));

module.exports = { isRecipeSupplierName, isRecipeSourceRef };
