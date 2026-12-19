# Lot B — Orchestrateur permanent (usage, reprise, rollback)

Point d'entree unique : `scripts/recette/local/komerce.ps1` (commandes historiques inchangees, M06 uniquement).
Logique testable en Node : `scripts/recette/local/orchestrator/*.cjs`. P16 : `scripts/recette/local/p16/`.
Aucune execution sous Windows n'a eu lieu pour produire ce lot : aucun PASS metier runtime n'est revendique.

## Installation (une commande, idempotente)
Extraire le ZIP du package puis lancer la ligne `cls;` fournie. Le lanceur `Apply-LotB.ps1` : verifie les preconditions et `manifest.sha256`,
refuse toute derive des sources (aucune ecriture si un fichier local differe de la base attendue), sauvegarde, applique, verifie les empreintes
post-copie (rollback automatique), execute les tests Node cibles (pas les 188 acquis), le registre de cibles, la matrice et le bilan consolide.
Un second lancement ne fait rien (`SKIP_ALREADY_APPLIED`).

## Contrat de commandes (`komerce.ps1 <Command> ...`)
| Besoin | Commande |
|---|---|
| Planification | `plan <M01..N40|all>` (historique) |
| Statut global cibles | `targets` (hors ligne : registre M06/P16 + refus de substitution globale) |
| Statut P16 (relecture) | `status -Target P16` |
| Diagnostic / preparation / test M06 | `diagnose|prepare|test M06 -ExpectedSha .. -ExpectedFingerprint ..` (historique, M06) |
| Execution P16 ciblee | `p16 -Target P16 -Scope P16.3,P16.4 -Market KM|CM|CG|all` |
| Reprise sans rejeu | `p16 -Target P16 -Mode resume` ou `resume -Target P16` |
| Relecture sans ecriture | `p16 -Target P16 -Mode readback` |
| Rejeu cible volontaire | `p16 -Target P16 -Mode replay -Only <KIND|id|lot>` (nouveau run-id, suffixe `_R<n>`) |
| Nouvelle execution complete | `p16 -Target P16 -Mode new` (nouveau run-id, jeu de fixtures `_R<n>`) |
| Reprendre un jeu rejoue | `-Mode resume -ReplaySeq <n>` |
| Chromium visible pas a pas | `-StepByStep` (explication metier, role, marche, objet, Entree/q) |
| Audit Chromium M06 | `audit-v44 all -Target M06 [-Visible]`, `audit-guide all` |
| Preuves | `evidence [-Recipe P16] [-Only <id>]` (hors ligne) |
| Consolidation | `report` (multi-executions, ACQUIS/PASS/FAIL/BLOCKED/RESERVE/NOT_EXECUTED/NOT_APPLICABLE) |
| Reserves | `reserves` |
| Matrice des recettes (B9) | `matrix [-Out dossier]` |
Un adaptateur M06 avec `-Target P16` est refuse (`LOCAL_ADAPTER_M06_ONLY`) ; `p16` avec `-Target M06` aussi (`LOCAL_P16_TARGET_REQUIRED`).
Nouvelle instance PostgreSQL apres redemarrage : refus `P16_INSTANCE_CHANGED_REQUALIFY_REQUIRED` ; requalifier avec `-AcceptInstance <empreinte 24 hex observee>` (identite durable inchangee exigee, preuves relues avant reprise).

## Reprise
Etat durable : `cache\p16-checkpoints-98a8c5e2275eac33e0bf4874\P16.json` (v2 : `identity`, `runs`, `pending`, `entries`). Les checkpoints historiques v1 restent valides.
Une reprise relit PG, compare la preuve au checkpoint, rapproche sans reecrire un objet present, refuse un checkpoint sans objet, et ne
joue que les etapes non acquises. Une etape marquee `pending` (interrompue apres ecriture) dont l'objet existe est rapprochee, jamais rejouee.
Les preuves de run sont dans `cache\p16-<horodatage>-<id>\report.json` + captures. `report` fusionne tous les runs.

## Rollback
`Apply-LotB.ps1 -Rollback -BackupDir "D:\Komerce\Exports\LotB-<ts>\backup"` restaure les fichiers sauvegardes et supprime les fichiers crees
par le package s'ils n'ont pas ete modifies depuis. Aucun rollback de base de donnees : ce lot n'ecrit ni M06 ni PG.
Git : `git revert` du commit de la PR ; le package ne touche que `scripts/recette/local`, `tests/recette`, `docs/recette/handovers/2026-12-19/lot-b`.
