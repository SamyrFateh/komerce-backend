# Matrice des recettes Komerce (B9)

Genere par `orchestrator/orch-cli.cjs matrix`. Aucune recette n'est rejouee ici ; les ACQUIS sont reportes, jamais recalcules.

Familles : 24 | fichiers recenses : 750 | orphelins : 0

| Famille | Fichiers | Cible | Preuve | Integree | Executable | Reprise | Qualifiee | Acquis / reserve / justification |
|---|---|---|---|---|---|---|---|---|
| M06-JOURNEY | 22 | M06 | REAL | OUI_NATIF | oui (Windows) | JOURNAL | ACQUIS | M06 14/14 etapes (technique local, base komerce_m06_test) ; NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| G6-CAMPAIGN-LOCAL | 27 | M06 | REAL | OUI_NATIF | oui (Windows) | JOURNAL | ACQUIS | G6 46/46 scenarios palier A, 311 tests PASS (palier A ; les 149 obligations ne sont pas toutes certifiees) ; RESERVE: 149 obligations G6 non integralement certifiees ; NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| V44-ERGO-AUDIT | 1 | M06 | REAL | OUI_NATIF | oui (Windows) | NON | ACQUIS | Ergonomie V44 40/40 historiques (perimetre historique, pas le candidat final) ; RESERVE: Chromium non requalifie sur le candidat final (lot C); version ZIP locale plus recente non integree (delta embarque) ; NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| V44-PANEL-GUIDE | 1 | M06 | REAL | OUI_NATIF | oui (Windows) | NON | ACQUIS | Panel V44 39/39 vues principales historiques (perimetre historique) ; NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| V44-LINK-CENSUS | 1 | M06 | REAL | OUI_NATIF | oui (Windows) | NON | NOT_EXECUTED | NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| P16-QUALIF | 10 | P16 | REAL | OUI_NATIF | oui (Windows) | CHECKPOINTS_DURABLES | ACQUIS | P16 60/61 controles metier cumules (KM principalement ; 1 reserve rentabilite) ; RESERVE: decision de rentabilite sans observations suffisantes ; consolidation historique incomplete ; NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| ORCHESTRATOR | 22 | M06 | NONE | NON | non | NON | NOT_APPLICABLE | JUSTIF: Outillage de pilotage et tests unitaires ; ne produit aucune preuve metier. Teste par node --test. |
| P13-M06-FINAL | 11 | M06 | REAL | OUI_ADAPTATEUR | oui (Windows) | JOURNAL | ACQUIS | M06 14/14 technique (P13) (local M06) ; NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| P14BIS-MARKET-RO | 6 | M06 | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | ACQUIS | P14bis 78/78 natif lecture seule (navigation et lecture ; aucune ecriture metier certifiee) ; NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| P15-DRYRUN | 13 | M06 | DRY_RUN | OUI_ADAPTATEUR | oui (Windows) | NON | ACQUIS | P15 82/82 en dry-run (78 acquis + 4 GET) (DRY_RUN : zero ecriture ; ne prouve pas les writers) ; RESERVE: writers P15 non qualifies (clone isole requis) ; NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| HANDOVER-DOCS | 6 | M06 | NONE | NON | non | NON | NOT_APPLICABLE | JUSTIF: Archives documentaires ; ne sont pas des programmes a lancer. |
| G6-CANONICAL-LIB | 146 | M06 | NONE | NON | non | NON | NOT_APPLICABLE | JUSTIF: Bibliotheque consommee par les campagnes G6 et M06 ; pas de point d'entree propre. |
| G6-NEGATIVES | 21 | M06 | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | NOT_EXECUTED | NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| G6-CHROMIUM-SCENARIOS | 49 | M06|STAGING | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | NOT_EXECUTED | NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| HUB-V1 | 18 | STAGING|LOCAL_ISOLATED | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | NOT_EXECUTED | NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| G3-G4-G8-G13 | 18 | ISOLATED|STAGING | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | NOT_EXECUTED | NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| P1-CATALOGUE | 27 | STAGING|LOCAL_ISOLATED | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | NOT_EXECUTED | NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| OFFRE-MANUELLE-LOCAL | 17 | LOCAL_ISOLATED | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | NOT_EXECUTED | RESERVE: versions successives : seule la plus recente fait foi ; NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| RCT1-GOLDEN | 24 | STAGING|LOCAL_ISOLATED | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | NOT_EXECUTED | NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| V44-DASHBOARDS-R1-R4-D1 | 27 | LOCAL_ISOLATED|STAGING | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | NOT_EXECUTED | NOT_EXECUTED: NEEDS_WINDOWS_RUNTIME_CHROMIUM_AND_LOCAL_VAULT |
| STAGING-OPS | 44 | M06 | NONE | NON | non | NON | NOT_APPLICABLE | JUSTIF: Staging, Railway et reseau externe interdits dans cet orchestrateur local (mandat B2/B4) ; ces operations restent hors perimetre jusqu'au lot D. ; NOT_EXECUTED: STAGING_FORBIDDEN_IN_LOCAL_ORCHESTRATOR |
| E2E-PLAYWRIGHT | 128 | LOCAL_ISOLATED | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | NOT_EXECUTED | NOT_EXECUTED: NEEDS_PLAYWRIGHT_RUNTIME_AND_ISOLATED_APP |
| E2E-API | 81 | LOCAL_ISOLATED | REAL | OUI_ADAPTATEUR | oui (Windows) | NON | NOT_EXECUTED | NOT_EXECUTED: NEEDS_ISOLATED_APP_AND_POSTGRES |
| STAGING-TESTS | 30 | M06 | NONE | NON | non | NON | NOT_APPLICABLE | JUSTIF: Cible staging : interdite en local (mandat) ; couverts par le lot D. ; NOT_EXECUTED: STAGING_FORBIDDEN_IN_LOCAL_ORCHESTRATOR |
