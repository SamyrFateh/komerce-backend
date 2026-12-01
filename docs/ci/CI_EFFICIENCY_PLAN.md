# AUDIT CI/CD — efficacité et certification incrémentale (2026-12-01)

Nom adapté : le gate `docs-history-lint` rejette les préfixes `AUDIT_` et les dates dans les noms hors `docs/_archive/` (le nom du mandat a échoué le préflight).
Mandat : « Audit et refonte de l'efficacité CI/CD » (propriétaire). Responsable unique : Sonnet. Contre-expertise : Opus, puis GPT.
Statut : **AUDIT + PLAN — aucune implémentation avant GO d'Opus.** Base : main `88400cea`, absorbe #5384 (`abe61603`, 1 commit, intégré dans cette branche).
Principe : on optimise la production des preuves, jamais les exigences. Toute incertitude => contrôle rejoué.

## 1. Cartographie (ce qui tourne réellement par push de PR)

| Famille | Fichier | Déclencheur | Coût mesuré (run 46637918569, SHA 1fb290f0c) |
|---|---|---|---|
| Dispatcher | `pr-enforcement-dispatch.yml:3-10` | `pull_request_target` opened/edited/synchronize/reopened (+ ready_for_review avant #5384) | ~10 s, statut `pending` |
| PR enforcement | `pr-enforcement.yml` (workflow_dispatch) | un run par dispatch | 653 s runner cumulés, 6 jobs |
| — Detect PR scope (+ body governance, reuse, rebase, unit-repair) | `:39-312` | toujours | 26 s |
| — Backend gates | `:313` | backend ou golden, sauf reuse | 321 s (couverture unitaire intégrale 242 s) |
| — Dashboard canonical gates | `:658` | dashboard, sauf reuse | 215 s (Playwright 171 s, Chromium 26 s) |
| — Governance | `:760` | gouvernance, sauf reuse | 18 s |
| — Préflight canonique | `:833` | **toujours** (aucune réutilisation) | 69 s (35 étapes) |
| — migrations / from_scratch / boutique / provider | `:467-757` | selon scope | skipped sur ce run |
| — Required verdict | `:865` | `if: always()` | 4 s, publie le statut `Required verdict` |
| ~12 workflows `pull_request` à filtre `paths` | `hub-domain-chromium`, `g6-ergonomie-ux1/2/3`, `g6-cleanup-hub/po-offline`, `g2-hub-po`, `catalog-*`, `international-journey`, `boutique-greeting-cart` | filtre de chemins évalué sur **tout le diff de la PR** | voir C3/C4 ; **non requis** (seul `Required verdict` l'est : ruleset `rules/branches/main`) |
| Préflight local | `scripts/pr-preflight.js` `--quick`, tampon `scripts/hooks/pre-push` | avant push | quick omet les suites larges (`:238`, `:309-316`) |
| Staging-op / certifs | ~150 workflows `staging-*`, `g13-*`, `cj-*`, `hub-v1-*`… | issue / dispatch | hors périmètre PR ; non mesurés ici |

Protections de branche : inchangées et non touchées (ruleset : un seul contexte requis, `Required verdict`).

## 2. Constats chiffrés (preuves : runs/SHA/durées issus de l'API REST)

Mesure : durées de jobs `completed_at - started_at`, jobs `skipped` exclus. PR #5371 (branche `feat/5239-v35-hub-integrated`), #5375 (`ui/v42-fidelite`), #5379 (`ui/v42-fidelite-interieurs`).

**C1 — Annulations puis redémarrage intégral (le plus coûteux).**
- #5371 : 23 dispatchs pour 13 SHA ; 19 `cancelled`. Runner cumulé 226,8 min dont **118,9 min (52 %) annulées** (7131 s) ; 9 SHA dispatchés 2 à 3 fois (ex. `725a5710a` ×3 : runs 46481033536, 46481110147, 46481332714, 140 s + 62 s inutiles).
- #5379 : 10 dispatchs, 6 SHA, 54,5 min runner dont 20,6 min annulées ; `f0c9ad58d` ×3, `8b102c9c9` ×2, `1fb290f0c` ×2.
- Cause racine : `pr-enforcement.yml:34-36` (`cancel-in-progress: true`, groupe = n° de PR seul) + `pr-enforcement-dispatch.yml:17-19`. Tout événement (edited, ready_for_review, reopened) sur le même SHA tue le run en cours.

**C2 — Cas #5379 SHA `1fb290f0c`.** `ready_for_review` à 11:35:25 (events API) a dispatché le run 46637918569 (11:35:35) qui a annulé 46637055151 : Backend gates annulé après **307 s** (11:30:47→11:35:54), Dashboard (241 s, **success**) et préflight (72 s, success) perdus ; redémarrage complet : Backend 321 s, Dashboard 215 s, préflight 69 s. Gaspillage : 665 s runner, 5 min 40 de délai jusqu'au verdict (11:30:18→11:42:03).
- Aggravant — **verdict périmé** : statuts du SHA : pending 11:30:16 → pending 11:35:33 → **failure 11:35:57** (publié par le run annulé, `pr-enforcement.yml:865-955`, `if: always()`, Required verdict en `failure`) → success 11:42:00. Pendant ~2 min 20 s le candidat courant affiche un rouge produit par un ancien run (violation §7 « pas d'écrasement d'un verdict récent par une ancienne exécution »). Aucun contournement de merge possible (fail-closed), mais bruit et risque de décision erronée.

**C3 — Workflows hors verdict relancés à chaque push sur tout le diff PR.** #5371 : 13 exécutions × 12 workflows = 319 min de temps mural hors PR-enforcement (118 min). Dont `g6-cleanup-hub-offline.yml` : **13 runs, 141 min, ~706 s/run** : l'étape `Mandatory preflight` (`:37-38`, `npm run pr:preflight` intégral, 648–682 s dont ~9,5 min de « Related unit tests » = suite unitaire complète, log run 46459848439) rejoue ce que le préflight canonique + la couverture de PR enforcement prouvent déjà. #5368 avait supprimé le double prévol G6 mais celui-là reste ; autres occurrences de `pr:preflight` : `g2-hub-po-chromium-isolated.yml:60`, `p0-central-hub-supplier-postgres.yml:156`, `order-wave-branch-preflight.yml:39`, `eco-v13-branch-context.yml:75`.
- Filtre `paths` = diff complet depuis l'origine de la PR, pas le delta : un commit doc relance Chromium si la PR a touché `catalog-workspace.js` plus tôt. `g6-ergonomie-ux1-chromium.yml:8` se déclenche sur `docs/chantier/STATUS.md` (fichier modifié par toute tâche, registre obligatoire) : `--repeat-each=20` rejoué pour une ligne de registre.
- Sans `concurrency` : tous sauf `hub-domain-chromium` et `g2-hub-po` => un push rapide laisse l'ancien run finir.

**C4 — Chromium non mis en cache.** 58 `playwright install` dans les workflows, 1 seul `actions/cache` de `ms-playwright` (`staging-p1-twenty-real-products.yml:74`). Par push de PR Hub : 26 (dashboard) + 25-74 (g6-hub, g2, ux1/2/3, hub-domain, g6-po, boutique) ≈ 350 s runner d'installation répétée par push (runs #5371/#5379, steps API). Ne touche aucune exigence.

**C5 — Couverture unitaire intégrale rejouée.** 242 s (run 46637918569), 166–191 s sur d'autres. `reuse_coverage` n'existe que si le job Backend précédent est vert (`reasons.backend: previous-job-not-green`, log du scope du run 46637918569) : un Backend annulé ou échoué ailleurs que dans la couverture perd la preuve de couverture ; et le job est monolithique (statique + couverture) : aucune preuve par étape.

**C6 — Doublons préflight ↔ gates (vrais doublons, coût faible mais certain).** Mêmes commandes dans Backend et préflight (`pr-enforcement.yml:346-395` vs `scripts/pr-preflight.js:221-240`) : touched-tests, audit npm, quality, invariants de certification, `feature-invariant-check --run=unit` (32 s vs 22 s), contract-check, security:360. Gouvernance : 13 contrôles du job `:760-832` identiques à `pr-preflight.js:246-263` (18 s vs ~5 s). Total doublon ≈ 70-90 s runner + 2 setups (checkout `fetch-depth: 0`, Node, npm ci ≈ 20 s) par run. Le préflight CI est l'unique job **jamais réutilisable** (`:836`).

**C7 — Métadonnées => technique.** `edited` (titre/corps) redispatche tout. #5375 : SHA `dd7b553a8` dispatché 2× (runs 46533461277 en échec 14 s sur le corps de PR, puis 46534143904 : 585 s rejoués après correction du corps). Légitime ici (aucune preuve produite), mais sur un SHA avec preuves, #5384 force `metadataSensitive` : Backend entier (321 s) rejoué pour un simple corps alors que seule l'étape `touched-tests` (4 s, `:350-361`) lit le corps ; `pr-governance-check` et le préflight (`PR_BODY`, `:853-863`) aussi.

**C8 — Dashboard E2E (171 s Playwright + 26 s Chromium) et Hub Chromium.** `npm run test:e2e:dashboards` = `playwright test` sur la config par défaut ; `hub-domain-chromium.yml:42` rejoue le sous-ensemble `tests/e2e/(hub-|…)` avec la même config, mais sur PostgreSQL (services), `g6-ux*` ajoutent `--repeat-each=20`. À classer **complémentaires (conditions différentes) sauf démonstration contraire** : aucun retrait proposé sans preuve d'identité spec par spec.

**C9 — Reconstructions DB.** `from_scratch` (35 min max) skipped sur #5379 ; non mesuré (pas de run actif dans l'échantillon). `scripts/ci-gate-reuse.js` retire déjà la preuve si migrations/outils DB changent. À mesurer sur un run migration avant toute action.

**C10 — Installations.** `npm ci` ≈ 2-5 s (cache npm OK) ; `git fetch --unshallow` 20 s (Backend, requis par G-01/G-02) ; Boutique `npm ci` conditionnel. **Pas un levier** (< 40 s/run) : on ne le touchera pas.

## 3. Audit de #5384 (`abe61603`)

Correct et fail-closed : retire `ready_for_review` (`pr-enforcement-dispatch.yml:7-10`), autorise la preuve même-HEAD si le job scope atteste la base (`ci-gate-reuse.js:157-158,276-290`), backend/gouvernance toujours rejoués sur même HEAD (`:178`), 2 jeux de tests ajoutés. Limites (à absorber, pas à contredire) :
1. Ne règle pas `edited`/`reopened`/synchronize concurrents : `cancel-in-progress` reste (C1) ; 9 SHA sur 13 de #5371 dupliqués sans `ready_for_review`.
2. Ne corrige pas le verdict `failure` périmé publié par un run annulé (C2).
3. `metadataSensitive` trop grossier (C7) : rejoue Backend (321 s) pour un corps.
4. Préflight toujours rejoué (`:836`), y compris sur un `edited` sans effet technique.
5. Historique plafonné à 20 runs (`:273`), un seul candidat par gate : un job vert d'un run annulé/échoué n'est réutilisable que si c'est le candidat le plus récent à avoir ce job concluant (OK) — mais le Backend annulé n'a pas de preuve par étape (C5).
6. Aucun test de non-régression §11 sur le dispatcher (`pr-enforcement-dispatch.test.js` +8 lignes).

## 4. Matrice des redondances

| Contrôle | Producteurs actuels | Verdict | Producteur canonique proposé |
|---|---|---|---|
| Touched-tests (strict) | Backend `:350`, préflight, local | doublon exact | job `metadata-gates` (corps) + préflight consomme |
| Audit npm / quality / invariants certif / contract / security360 | Backend, préflight, local quick | doublon exact | une seule exécution CI (préflight) ; Backend consomme la preuve du même SHA |
| Feature invariants `--run=unit` | Backend 32 s, préflight 22 s | doublon exact | idem |
| 13 contrôles gouvernance | job Governance, préflight | doublon exact | job Governance (reuse) ; préflight les omet quand le job tourne |
| Suite unitaire intégrale | Backend couverture 242 s, `g6-cleanup-hub` (~580 s), préflight « Related » (10 s ciblé) | doublon exact (même suite jest unit) | couverture Backend ; G6 consomme |
| Dashboard Playwright | Dashboard gate, hub-domain (PG), ux1/2/3 (repeat) | complémentaires (PG, répétition) | conservés ; filtre delta |
| Install Chromium | ~9 workflows | doublon d'installation | cache `ms-playwright` clé version |
| Préflight local quick vs CI | local `--quick`, CI intégral | complémentaires (tampon de publication ≠ preuve CI) | conservés |

## 5. Matrice dépendances → contrôles → invalidation (contrat de preuve)

Chaque preuve = `{gate, contract_version, head, base, input_hash, runner_env, run_id, job_id, conclusion=success}` ; `input_hash` = hash des fichiers de la surface de dépendance du gate (calcul via `classifyDiff` + liste `proofContract` de `ci-gate-reuse.js:158-176`).

| Gate | Surface de dépendance | Invalidée par | Jamais invalidée par |
|---|---|---|---|
| backend (statique) | `services routes middleware utils scripts/ tests/unit config governance/ package*.json jest*` | tout fichier de la surface, `contract_version`, outils CI | CSS/HTML boutique, docs, corps/titre |
| unit-coverage | sources instrumentées + tests + `jest.unit.config.js` + `governance/coverage-thresholds.json` | source/test/seuil, helper de test | docs, CSS, workflows non-test |
| migrations / from_scratch | `migrations/**`, `docs/db/*`, `scripts/ci-migrate.js ci-db-bootstrap.js`, fixtures | migration, outil DB, dump | JS front |
| dashboard | `public/dashboards/**`, `tests/e2e/**`, `playwright.config.js`, routes/services appelés (carte consommateurs) | idem + composant partagé (propage à ses consommateurs) | backend sans lien, docs |
| boutique | `public/boutique/**` | idem | dashboards |
| governance | registres/projections/headers (`docs/*GRAPH*`, `governance/`, headers sources) | tout fichier source (headers) ou projection, contrat | CSS pur sans header modifié (à prouver par le test) |
| metadata (corps/titre/base) | corps PR, titre, base_ref | `edited` avec `changes.body/title/base` | tout commit |
| préflight canonique | union des gates ci-dessus + corps | delta touchant une surface, ou corps | ready_for_review, même HEAD+base+corps |
| Même HEAD + base + contrat | — | contrat, base ou HEAD différent => rejoue ; sinon réutilisation totale | statut Draft/Ready |

Règle absolue conservée : preuve absente, ambiguë, `cancelled`, `skipped`, d'un HEAD non ancêtre, ou d'une base non prouvée => rejouée.

## 6. Plan de correctifs (lots regroupés, une seule PR)

- **L1 — Idempotence dispatch/concurrence.** Dispatcher: planificateur pur `scripts/ci-dispatch-plan.js` (REST uniquement) : coordonnées `(pr, head, base, contrat)` ; run actif ou terminé identique => **pas de dispatch** (pas de `pending` redondant) ; autre HEAD => annule seulement les runs d'anciens HEAD ; `edited` sans `changes.body/title/base` pertinent => rien. `pr-enforcement.yml` : groupe `pr-enforcement-${pr}-${head_sha}`, `cancel-in-progress: false`.
- **L2 — Verdict non écrasable.** Dans `Publish trusted Required verdict` : si un `needs.*.result` vaut `cancelled`, ne rien publier (le `pending` reste, fail-closed) ; publier seulement si `head_sha` == tête courante de la PR (REST) ; jamais `success` hors agrégat vert.
- **L3 — Métadonnées isolées.** Extraire `touched-tests` body-dependant + `pr-governance-check` dans un job léger `metadata-gates` toujours exécuté ; retirer `metadataSensitive` pour Backend/gouvernance sur même HEAD (Backend ne lit plus le corps). Le préflight CI reste rejoué seulement si corps/titre changé ou delta impactant (preuve de préflight ajoutée à `ci-gate-reuse`).
- **L4 — Preuve de couverture par étape.** Séparer `backend-static` et `unit-coverage` en jobs distincts (parallèles : délai ↓) pour que `reuse_coverage` ne dépende plus de la conclusion globale du job ; mêmes seuils, même commande.
- **L5 — Doublons préflight↔gates.** Le préflight CI omet (`--skip-proven=<liste>`) les gates dont le job dédié tourne ou dont la preuve est réutilisée sur le même SHA, via un manifeste de preuves ; le préflight local `--quick` et le tampon du hook ne changent pas.
- **L6 — Workflows hors verdict.** Supprimer `pr:preflight` intégral des `g6-cleanup-*`/`g2-hub-po` (consomme la preuve du run PR enforcement du même SHA via REST, sinon exécute) ; ajouter `concurrency` (cancel-in-progress) aux ~10 sans ; retirer `docs/chantier/STATUS.md` des `paths` ; filtrage par delta du dernier SHA vert via un petit garde de job (`ci-gate-reuse` partagé). Le `Required verdict` n'étant pas le consommateur, ces runs restent informatifs ; on ne les retire pas.
- **L7 — Cache Chromium.** `actions/cache` `~/.cache/ms-playwright` clé = version `@playwright/test` + OS ; `install-deps` conservé.
- **L8 — Mesures** (§10) sur runs réels `workflow_dispatch` de cette PR (scénarios : même HEAD/ready_for_review, edited corps, CSS local, JS local, test seul, doc seule, migration, rebase main) + dossier de certification (§12).

Tests de non-régression §11 (positifs/négatifs, Jest unitaires sur `ci-gate-reuse`, `ci-dispatch-plan`, verdict) : CSS ne relance pas Backend ; changement Backend invalide ; migration invalide les preuves DB ; `contract_version` changé invalide tout ; composant partagé => consommateurs ; preuve absente/périmée/annulée jamais réutilisée ; ready_for_review sans dispatch ; ancien run ne publie pas sur le candidat courant.

Coûts résiduels attendus (à justifier au dossier) : couverture intégrale sur tout changement de source instrumentée ; Dashboard Playwright dès que dashboard/E2E/composant partagé change ; `from_scratch` sur migration ; un préflight par HEAD distinct.

## 7. Décisions demandées à Opus (GO/NO-GO)

1. L1 : accepter la déduplication côté dispatcher (REST) en plus du changement de groupe de concurrence ?
2. L2 : cancelled => ne rien publier (laisse `pending`) acceptable fail-closed ?
3. L3/L4 : jobs additionnels (`metadata-gates`, `unit-coverage`) — acceptable pour le contexte `Required verdict` (agrégat, aucun nouveau contexte requis) ?
4. L6 : périmètre des 5 workflows `pr:preflight` hors PR enforcement (dont `p0-central-hub-supplier-postgres`, `order-wave-branch-preflight` temporaire, `eco-v13-branch-context` : toucher ou laisser à leur chantier ?) — ECO/Hub non touchés par défaut.
5. Mesure C9 (from_scratch) et C8 (overlap Playwright) : mesurer sur un run migration/dashboard réel avant toute décision.

Limites de l'audit : chiffres de runs d'un échantillon de 3 PR ; les causes de doublons `edited` sont inférées (le payload de l'événement n'est pas exposé par l'API, seul `ready_for_review` est confirmé par `issues/5379/events`) ; ~150 workflows `staging-*` non analysés.

## 8. Mesures avant/après (runs réels de #5385)

Run de référence 46645370566 (SHA 525a2bd0, CI seule) : 118 s mural, 220 s runner, 6 jobs exécutés, verdict unique `success` à 12:23:43.

Sonde rafale (sera revert).
