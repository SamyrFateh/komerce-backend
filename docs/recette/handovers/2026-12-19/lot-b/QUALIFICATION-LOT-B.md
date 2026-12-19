# Rapport de qualification — Lot B (orchestrateur permanent)

Statut : **code livre, tests Node cibles verts, aucune execution runtime**. Aucun PASS metier n'est revendique ; M06 14/14, P14bis 78/78, P15 82/82 dry-run,
P16 60/61, G6 46/46 (palier A), 188/188 P17, ergonomie 40/40 et panel 39/39 sont reportes comme ACQUIS historiques, non rejoues, avec leur perimetre.

## Rapprochement des versions (ZIP P17 vs GitHub #5847)
| Fichier | GitHub 38b28bd | ZIP | Decision |
|---|---|---|---|
| Run-P16.cjs | ad180476... | 403668fa... (plus recent : centre en contexte, switchActor, tables financieres) | ZIP retenu comme base, puis lot B |
| Lots-P16.cjs | cbe1ae4b... | 453844db... (V7.6/V7.7 : montants normalises, periodStart, activation prestataire, capacites, navigation fraiche) | ZIP retenu comme base, puis lot B |
| Guard-P16.cjs | 04b880b5... | 04b880b5... | identique ; reecrit pour deriver ses ports du registre |
| Komerce-P16.ps1 | 093cabb8... | b9d752d1... | non conserve : integre comme commande `p16` de komerce.ps1 (pas d'orchestrateur concurrent) |
| komerce.ps1, recipe-cli.js, recipe-journal.js, m06-*, adapters (hors early/sav) | = ZIP | = GitHub | inchanges (commandes historiques conservees) |
| v44-ux-audit.js, adapters/early.cjs, adapters/sav.cjs | differents | plus recents (delta UI du candidat) | NON integres : dependent du candidat non installe (R10) |

Regressions evitees : les correctifs du ZIP sont conserves (centre dans le contexte, navigation fraiche, normalisation des montants, `periodStart`, activation native des prestataires, droits via parcours V44, relecture PG exacte) ; les filtres `KM`-seul du ZIP deviennent le defaut de `-Market` (KM) mais CM/CG sont selectionnables.

## Ce qui est livre (B1..B9)
- B1 `komerce.ps1` etendu (`targets`, `p16`, `report`, `evidence`, `reserves`, `matrix`, options `-Target -Mode -Market -Scope -Only -StepByStep -AcceptInstance -ReplaySeq`).
- B2 `target-registry.cjs` : port, base, hote/port PG, SHA, empreintes, env test, Railway, garde reseau, superviseur, activation V44, runtime ; refus croise ; scan statique anti-substitution globale (test).
- B3 `identity.cjs` : identite durable (nom, oid, sysid) / instance (empreinte) / code (SHA) / preuve (hash) ; nouvelle instance refusee sans requalification explicite.
- B4 `resume.cjs` + moteur d'etapes : resume, readback, replay cible, new ; run-id distinct, suffixe `_R<n>` ; aucune reinitialisation M06.
- B5 `ref-resolver.cjs` : plus aucun UUID en dur (test statique), resolution par email/marche/nom avec unicite ; prestataire cree `pending` puis active ; capacites en deux etapes reprenables.
- B6 `write-allowlist.cjs` : par etape x marche x acteur x objet, deltas avant/apres, lecture/refus = zero mutation (audit inclus), journal `pending` pour reprise apres ecriture, M06 : compteur cluster + condensat du journal permanent.
- B7 `consolidate.cjs` : 7 etats, dedoublonnage par (recette, etape, cible, marche, acteur), regressions, preuves d'autre base exclues, reel vs dry-run/simulation.
- B8 `interactive.cjs` : banniere metier (role, marche, objet), `-StepByStep`, erreurs JS/HTTP 5xx, uniformite de la generation d'interface `x-admin-generation`. Chromium reste visible (`headless:false`).
- B9 `recipes-registry.cjs` : 24 familles / 750 fichiers de recette (git ls-files), zero orphelin, hors-orchestrateur justifie ; `RECIPE_MATRIX.json|md`.

## Tests (Node, `node --test tests/recette/orch-*.test.js`)
33 tests verts : refus croise, identite/requalification, reprise (moteur reel `step()` avec checkpoints simules : relu, interrompu apres ecriture, checkpoint sans objet, readback, rejeu cible, idempotence), allow-list, M06 intact, consolidation multi-runs, resolution de references, matrice exhaustive, application du package (derive, CRLF, rollback). Les 188 acquis n'ont pas ete rejoues.

## Reserves restantes (liste exacte : `komerce.ps1 reserves`)
R01 rentabilite sans observations (60/61) ; R02 consolidation historique P16 incomplete ; R03 mutations capacites/prestataires : allow-list non confrontee au reel ; R04 superviseur P16 non persistant ;
R05 projection economique non qualifiee en PG reel ; R06 Chromium non qualifie sur le candidat final ; R07 provenance des centres complementaires staging ; R08 inventaire depuis le dernier deploiement staging ;
R09 aucune execution Windows (pwsh absent : `komerce.ps1`/`Apply-LotB.ps1` non executes, syntaxe verifiee par equilibrage seulement) ; R10 deltas locaux du ZIP non integres ; R11 CM/CG non rejoues ;
R12 marqueur d'activation V44 non prouve avant connexion ; R13 empreinte runtime non epinglee (premiere epingle enregistree puis refus de derive) ; R14 recettes historiques hors M06/P16 : adaptateurs legers seulement.

## Points incertains
- Tables reellement ecrites par chaque etape P16 : l'allow-list est deduite du code et des anciens controles ; un premier run peut remonter `TABLE_NOT_ALLOWED_FOR_STEP` (donnee a corriger, pas a contourner).
- Comptes operateurs `e2e.market.operator.<mk>` et `p16.viewer.<mk>` pour CM/CG : supposes par symetrie avec KM.
- Le premier run P16 epingle l'identite durable si l'empreinte observee egale celle du registre (98a8c5e2...).
- Les worktrees Windows peuvent contenir des correctifs locaux : le lanceur refuse la derive plutot que d'ecraser.


# Addendum lot B2
Base : f3390b6 installe (25/25), readback P16 : 86 controles (41 PASS, 29 ACQUIS, 2 RESERVE, 14 NOT_EXECUTED, 0 FAIL, 0 BLOCKED), M06 993->993.
Les 12 NOT_EXECUTED de P16.2 etaient `READBACK_NO_WRITE` ou `P16_PREREQ_FAMILY` : ils sont executes par le lanceur B2 (mode resume, Chromium V44). Droits KM : NOT_EXECUTED -> reconciliation historique.
Tests : `node --test tests/recette/orch-*.test.js` (codes de sortie, rentabilite, reconciliation, consolidation resolue, selection, V44, lecteurs, 24 familles, package). Aucune execution Windows ici : ni les 12 etapes metier, ni le superviseur, ni la navigation V44 du cockpit ne sont prouves.
Rentabilite : l'evaluateur ne fabrique rien ; sans observations sources suffisantes la reserve reste, avec sa cloture (R01). Reserves a jour : R01, R04, R12, R13, R15, R16 modifiees/ajoutees (voir `komerce.ps1 reserves`).
Points incertains B2 : chemin V44 vers le cockpit (entree `data-v44-mock-entry=economy`) ; creation des centres Groupe/CM/CG navigables (sinon `-FallbackCenter STR`, reserve) ; table d'audit des capacites ; relance du serveur P16 par le superviseur (ligne de commande capturee, environnement minimal).
