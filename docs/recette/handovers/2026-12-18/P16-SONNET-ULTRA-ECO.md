# P16 — Reprise Sonnet ULTRA-ÉCO

## Mandat
Poursuivre directement l'orchestrateur permanent V44, un seul lot P16, sans redécouverte globale ni rejeu des acquis. Livrer un PowerShell téléchargeable autonome, une seule ligne d'exécution Windows, Chromium visible, explications métier interactives, checkpoints persistants et reprise ciblée. Ne pas s'arrêter à un plan.

## Acquis à conserver
- M06 14/14 technique local; P14bis 78/78 lecture seule; P15/P15bis 82/82 tir à blanc. Total 174 contrôles de périmètres différents, pas 174 obligations certifiées.
- P15bis verdict P15_DRY_RUN_TARGETED_PASS, 78 conservés + 4 GET récupérés, 57 tables PG inchangées, zéro écriture métier/checkpoint, zéro simulation rejouée, certified=false.
- Rapport local D:\Komerce\Recette\cache\p15bis-centers-delta-xVf6kP\report.json.
- Groupe: 8 centres, 21 familles, 0 poste, 0 ressource. KM/CM/CG chacun 9 centres, 23 familles, 3 postes, 0 ressource. Coefficient non décisionnel faute d'observations: état légitime.
- Capitalisation 83dc4208b; P15 sources 7495e82c3; correctif periodStart 46683682c; clôture 4c4e23ed5. Branche produit gpt/v44-promotion-gates-fix, commit 86ada6732 (migration 505 incluse).

## Reprise technique exacte
Lire uniquement docs/recette/handovers/2026-12-18/p15out/{Komerce-P15.ps1,Prepare-P15.cjs,Probe-P15.cjs,Mock-P15.cjs,manifest.json} au commit 7495e82c3, puis delta P15bis et contrats writers ciblés. Réutiliser le wrapper natif P10 (Downloads/Komerce-M06-Natif-P10.ps1), mécanisme Prepare et vault local; ne pas recopier les secrets. P15 vérifie SHA efd5d4f298b4ef7593257208ce7e62ecbb631896 et fingerprint f107c254bc3f57ba1c07e2eb, runtime D:\Komerce\Recette\komerce-runtime-main-efd5d4f29, Node D:\Komerce\Recette\runtime\node.exe. Cible historique HTTP 127.0.0.1:3917, PG 127.0.0.1:5433/komerce_m06_test. Ne jamais autoriser les writers P16 sur cette base M06. Préparer une base et un runtime local dédiés, vérifier identité effective HTTP/PG avant toute mutation, refuser si isolation non prouvée. Aucun Railway/staging, aucun trafic externe métier, aucun reset M06. Conserver empreintes des journaux M06/P14bis/P15bis avant/après.

## P16 — actions réelles
1. Préflight et isolation; 2. initialisation centres Groupe/KM/CM/CG (idempotence si déjà initialisés); 3. familles, postes, ressources, responsables; 4. budgets, engagements, mouvements et charges réelles; 5. incidence économique, prix plancher, référence économique, décision tarifaire responsable marché; 6. administration centrale (cycle marché, affectations, tarifs selon contrats); 7. équipes, relais, prestataires; 8. refus inter-marchés et autorisations; 9. preuves et intégration permanente.
Nomenclature N1/N2/N3 OBSOLÈTE, explicitement exclue par utilisateur. Employer les termes actuels du produit et de la doctrine; ne pas déduire les règles actives des anciens libellés de P15. Vérifier les contrats ciblés. Ne pas confondre simulation non persistante et certification réelle.

## Méthode ultra-éco
Un lot, sous-étapes checkpointées; preuve UI native + réponse serveur + lecture PG ciblée pour chaque mutation; clés d'idempotence et rapprochement après interruption avant tout retry; aucun rejeu des PASS. Préférer les sources déjà capitalisées, pas de scan global, pas de suite globale, pas de refonte produit sans défaut démontré. Rapports courts PASS/FAIL/BLOCKED, raison exacte, compteurs, chemin du rapport. Corriger seulement le delta, sauvegarder sources et preuves expurgées sur branche dédiée sans merge ni déploiement. Ne pas annoncer PASS sans journal local.
Livrable attendu Komerce-P16-Qualification-Economie-Marches.ps1, commande cls; & powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\Users\fsamy\Downloads\Komerce-P16-Qualification-Economie-Marches.ps1".

## État de reprise
P16 non construit, non exécuté. Sources P15 relues; aucune modification produit ni écriture PG effectuée pour P16. Premier travail: construire isolation et adaptateur natif P16, vérifier syntaxe et contrats, fournir lanceur. Ne pas demander à l'utilisateur de refaire P15.
