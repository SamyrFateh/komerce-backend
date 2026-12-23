# Supplier Execution Certification — Proof Matrix

Contract: `komerce-supplier-execution-certification-v1`  
Gate: `SUPPLIER_EXECUTION_CERTIFIED`  
Scope: supplier execution only. **Supplier payment and financial reconciliation are explicitly out of scope and remain UNPROVEN.**

| Scenario | Proof | Status |
|---|---|---|
| `single_create_persisted` | `tests/unit/supplier-execution-persistence.test.js` — new provider order is persisted with canonical identity | REAL |
| `single_duplicate_replay` | `tests/unit/supplier-execution-persistence.test.js` + `tests/unit/cj-fulfillment-adapter.test.js` — duplicate provider create is recovered and persistence reuses the same native identity | REAL |
| `provider_timeout_after_create` | `tests/unit/purchasing-trigger-service.test.js` — ambiguous provider execution remains pending for replay with the same PO execution key | REAL |
| `crash_after_provider_response` | `tests/unit/purchasing-trigger-service.test.js` — provider mutation occurs only after PO commit; unexpected post-provider failure leaves PO replayable | REAL |
| `crash_after_execution_persist` | `tests/unit/purchasing-trigger-service.test.js` — supplier execution persistence occurs before local PO confirmation in one transaction | REAL |
| `same_order_resume` | `tests/unit/supplier-execution-persistence.test.js` — same provider + supplier_order_id reloads the existing execution order | REAL |
| `cross_po_rebind_refused` | `tests/unit/supplier-execution-persistence.test.js` + migration 279 DB unique/guard semantics | REAL |
| `exact_purchase_line_membership` | `tests/integration/supplier-execution-persistence-postgres.test.js` — execution order is linked to exact purchase_line with quantity | REAL |
| `grouped_two_children_parent` | `tests/integration/supplier-execution-persistence-postgres.test.js` + `tests/unit/cj-p2-grouped-parent-sandbox-proof.test.js` | REAL |
| `grouped_parent_member_mismatch` | `tests/integration/supplier-execution-persistence-postgres.test.js` — DB guard rejects parent/member from different PO | REAL |
| `grouped_parent_materialized_resume` | `tests/integration/supplier-execution-persistence-postgres.test.js` — persisted parent + members can be re-read as the resume state | REAL |
| `provider_native_field_isolation` | migration 279 + `services/supplier-execution-persistence.js` — no CJ-native column exists in canonical persistence | REAL |
| `alternate_provider_semantic_mapping` | `tests/unit/supplier-execution-persistence.test.js` — arbitrary provider namespace uses the same canonical fields | REAL |
| `unknown_provider_fact_fail_closed` | `tests/unit/supplier-execution-certification.test.js` — unknown scenarios/facts cannot silently widen certification | REAL |

## Explicitly not certified

The following capabilities are deliberately excluded from this gate:

- supplier production payment;
- payment reconciliation;
- expected amount vs debited amount reconciliation;
- replay after an ambiguous real debit / double-debit prevention;
- B2B accounting reconciliation.

A green `SUPPLIER_EXECUTION_CERTIFIED` verdict must never be interpreted as a financial certification.

## Preuves financières — simulation locale contre preuve externe (D9, 2026-12-23)

Preuve : `tests/integration/supplier-payment-chain-certification-postgres.test.js`, sur PostgreSQL reconstruit depuis zéro,
fournisseur simulé par un registre local, aucun réseau, aucun débit. Cette section ne modifie pas le verdict du gate ci-dessus.

| Preuve | Logique Komerce (PostgreSQL réel, fournisseur simulé) | Production fournisseur |
|---|---|---|
| `supplier_payment_production` | Le débit réel reste refusé tant que la capacité n'est pas certifiée | NON PROUVÉ |
| `supplier_payment_reconciliation` | PROUVÉ — une ligne de relevé, promue une seule fois | NON PROUVÉ |
| `expected_vs_debited_amount_reconciliation` | PROUVÉ — écart de débit : jamais vérifié, règlement refusé | NON PROUVÉ |
| `payment_replay_without_double_debit` | PROUVÉ — rejeux, concurrence et processus tué juste après le débit : un seul débit | NON PROUVÉ |
| `b2b_accounting_reconciliation` | PROUVÉ — conversion, frais, remboursement et journal rapprochés fait par fait | NON PROUVÉ |

Conditions exactes pour lever les cinq réserves externes :

1. autorisation écrite d'un débit réel borné (plafond du runtime : 20 USD) et portefeuille CJ approvisionné ;
2. capacité `purchasing.real_debit` certifiée P4 / LIVE dans le registre des certifications ;
3. une seule exécution, puis la ligne correspondante du relevé `billingHistory` de CJ ;
4. le même débit retrouvé sur le relevé bancaire ou le portefeuille Komerce, dans sa devise réelle ;
5. un rejeu contrôlé après coup, sans deuxième ligne au relevé.

CJ n'offre pas de clé d'idempotence sur `payBalanceV2` : c'est l'intention `requested`, validée avant l'appel, qui interdit le
second débit. Un paiement resté `requested` ou `ambiguous` se résout par relecture fournisseur, jamais par une relance.
