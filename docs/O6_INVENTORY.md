# O6 — Dependency Debt Inventory

> Projection déterministe générée par `scripts/business-graph-gen.js`. Ne pas éditer à la main.
> Chaque paire ci-dessous est une dépendance O5 `OBSERVED_UNDECLARED` classée dans exactement une famille O6, dérivée de ses preuves réelles.
> O6 classifie et gouverne ; **O6 ne remédie pas** encore les coutures.

## Summary by family

| Family | N |
|---|---|
| PROJECTION | 0 |
| COMPOSITION_ROOT_WIRING | 15 |
| NON_RUNTIME_TEST | 22 |
| TECHNICAL_PRIMITIVE | 0 |
| BUSINESS_TRANSVERSAL_SERVICE | 0 |
| CROSS_FEATURE_DIRECT_IMPORT | 3 |
| BUSINESS_FEATURE_INTERFACE | 0 |
| PILOTING_CAPABILITY | 0 |
| UNCLASSIFIED | 0 |
| **TOTAL** | **40** |

## The 94 pairs (from → to)

| from → to | family | evidence role | consumer kind | provider kind | channels | coupling | policy | exception | top evidence |
|---|---|---|---|---|---|---|---|---|---|
| dashboard → loyalty | NON_RUNTIME_TEST | TEST_ONLY | business-transversal | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| dashboard → platform | NON_RUNTIME_TEST | TEST_ONLY | business-transversal | frontend-transversal | static-code | business-file-import | non-runtime-evidence | — | `` |
| dashboard → settlement | NON_RUNTIME_TEST | TEST_ONLY | business-transversal | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| infrastructure → auth-passkey | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-foundation | business-feature | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| infrastructure → business-rules | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-foundation | business-transversal | static-code | import-mixed | application-wiring-not-consumption | — | `` |
| infrastructure → decision-signals | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-foundation | piloting-capability | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| infrastructure → documents | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-foundation | business-transversal | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| infrastructure → incident-management | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-foundation | business-transversal | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| infrastructure → local-stock | COMPOSITION_ROOT_WIRING | RUNTIME_AND_TEST | technical-foundation | business-feature | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| infrastructure → loyalty | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-foundation | business-feature | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| infrastructure → market-control-plane | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-foundation | business-feature | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| infrastructure → providers-services | COMPOSITION_ROOT_WIRING | RUNTIME_AND_TEST | technical-foundation | business-feature | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| infrastructure → unsold-resolution | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-foundation | business-feature | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| inventory → payments | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| logistics → market-control-plane | CROSS_FEATURE_DIRECT_IMPORT | RUNTIME_ONLY | business-feature | business-feature | static-code | business-file-import | boundary-remediation-required | direct-import | `` |
| loyalty → logistics | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| market → customs | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| market → dashboard | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-transversal | static-code | business-file-import | non-runtime-evidence | — | `` |
| market → market-delegation | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| market → orders | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| market-autonomy → market-control-plane | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| market-control-plane → refunds | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-transversal | static-code | business-file-import | non-runtime-evidence | — | `` |
| market-delegation → market-operator-dashboard | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-transversal | static-code | business-file-import | non-runtime-evidence | — | `` |
| payments → dashboard | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-transversal | static-code | business-file-import | non-runtime-evidence | — | `` |
| payments → market-control-plane | CROSS_FEATURE_DIRECT_IMPORT | RUNTIME_ONLY | business-feature | business-feature | static-code | business-file-import | boundary-remediation-required | direct-import | `` |
| platform-ops → auth-passkey | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-transversal | business-feature | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| platform-ops → notifications | COMPOSITION_ROOT_WIRING | RUNTIME_AND_TEST | technical-transversal | business-transversal | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| platform-ops → payments | NON_RUNTIME_TEST | TEST_ONLY | technical-transversal | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| platform-ops → providers-services | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-transversal | business-feature | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| platform-ops → recommendations | COMPOSITION_ROOT_WIRING | RUNTIME_ONLY | technical-transversal | business-feature | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| platform-ops → shared-cart | COMPOSITION_ROOT_WIRING | RUNTIME_AND_TEST | technical-transversal | business-feature | static-code | business-file-import | application-wiring-not-consumption | — | `` |
| purchasing → decision-signals | NON_RUNTIME_TEST | TEST_ONLY | business-feature | piloting-capability | static-code | business-file-import | non-runtime-evidence | — | `` |
| purchasing → refunds | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-transversal | static-code | business-file-import | non-runtime-evidence | — | `` |
| refunds → auth | NON_RUNTIME_TEST | TEST_ONLY | business-transversal | technical-transversal | static-code | technical-primitive | non-runtime-evidence | — | `` |
| refunds → market-control-plane | CROSS_FEATURE_DIRECT_IMPORT | RUNTIME_ONLY | business-transversal | business-feature | static-code | business-file-import | boundary-remediation-required | direct-import | `` |
| sourcing → decision-signals | NON_RUNTIME_TEST | TEST_ONLY | business-feature | piloting-capability | static-code | technical-primitive | non-runtime-evidence | — | `` |
| sourcing → market-delegation | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| sourcing → orders | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| supplier-connectivity → purchasing | NON_RUNTIME_TEST | TEST_ONLY | integration-adapter | business-feature | static-code | business-file-import | non-runtime-evidence | — | `` |
| wallet → notifications | NON_RUNTIME_TEST | TEST_ONLY | business-feature | business-transversal | static-code | technical-primitive | non-runtime-evidence | — | `` |

## Exceptions ledger (measured, not fixed)

Total exceptions : **0**.

| from → to | decision | rationale |
|---|---|---|

## Runtime cycles

- _none_

## Ontology gap coverage (separate flux)

- _none_

