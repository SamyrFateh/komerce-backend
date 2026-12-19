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

## Lot B2 (cloture operationnelle) — ajouts
- Lanceur : `Apply-LotB2.ps1` (cumulatif sur les 25 fichiers du lot B). Ordre : preconditions, manifest, derive, sauvegarde/application, tests Node, **lecture seule** (`targets`, `families`, readback P16), puis seulement les etapes metier : reconciliation des droits KM (sans reattribution) et P16.2 Groupe/CM/CG par Chromium V44 avec reprise. `-ReadOnlyOnly` s'arrete avant le metier ; `-InstallSupervisor` enregistre la tache P16 ; `-Rollback -BackupDir ..` restaure.
- Selection des marches explicite : `-Market GROUPE,CM,CG | KM | all` (defaut KM). P16.2 parcourt exactement les perimetres choisis, P16.3-P16.5 les marches choisis, P16.6 reste KM/CM/CG (refus croises). Le bandeau et `report.selection` l'indiquent.
- Codes de sortie de `p16` : 0 certifie, 10 runner OK mais NOT_PROVEN, 20 FAIL, 30 BLOCKED, 1 erreur runner. Une gate de promotion ne doit accepter que 0.
- `-PinRuntime` : epingle l'empreinte du runtime apres un run ulterieur identique ; une seule reserve `P16_RUNTIME_DIGEST_PIN_UNVERIFIED` tant que non epingle.
- Uniformite V44 : le cockpit est ouvert par le shell V44 ; page principale non V44 = FAIL, `-AllowCanonical` (explicite, journalise en reserve) autorise l'acces direct canonique.
- Droits KM : le rapport historique (V7.6/V7.7, `-HistoryReport` ou le plus recent du cache) est rapproche de l'etat PostgreSQL final (HTTP 200/200, membership par reference, ligne revoquee, audit si lisible) ; suffisant => checkpoints ACQUIS, aucun geste.
- Consolidation : un FAIL/BLOCKED ancien resolu par une preuve posterieure (ou par les etapes qui remplacent `CAPABILITY_GRANT_REVOKE`) est liste dans `resolved` avec son historique et n'est plus actif ; les lignes remplacees ne sont pas recomptees.
- Patrimoine : `komerce.ps1 families` et `matrix` verifient pour les 24 familles runner, dependances, preuves historiques, reprise, rejeu explicite et consolidation ; une famille qui exige Windows reste NOT_EXECUTED avec sa raison et la commande exacte de qualification.
- Superviseur : `p16\Install-P16-Supervisor.ps1 -Action Install|Status|Run|Uninstall` (tache planifiee a l'ouverture de session, reservee P16).

## Lot B2.3 (cumulatif B2.2 + atelier admin V44)
- Arbitrage proprietaire : l'admin a l'atelier economique dans V44 (Groupe, ou marche liste par le serveur), sans nouveau droit : acces = destination `eco` deja emise par le serveur + autorisations existantes (role admin, autorite pricing globale). Produit : `r0.js` (`pricingAtelier` admin, message `km-v44-atelier-market`), `post-navigation.js` (`marketAtelierUrl` admin), `mobile.js` (`pricingAtelierPath` admin). Aucune ouverture de l'ancienne interface canonical.
- Runner : entree native par profil (admin `finance`, responsable marche `economy`) apres selection du perimetre dans le selecteur `#market` du shell ; `freshModel` = JSON de la reponse HTTP exacte (`model-capture.cjs`, attente avant action, timeout 30 s, sans lastModel ni sleep) ; P16.2 et P16.4 : Groupe par admin, KM/CM/CG par le responsable du marche ; rapport partiel et captures en finally ; reserve `P16_ATELIER_NOT_EXPOSED_BY_V44_FOR_ADMIN` supprimee.
- Lanceur `Apply-LotB23.ps1` : `Komerce()` journal visible (Out-Host) et un seul code numerique ; reprise P16.2 (Groupe, CM, CG) puis P16.4 a P16.7, acquis non rejoues. Package : pre-hash multiple (installation B2 ou B2.2 acceptee, derive refusee).
