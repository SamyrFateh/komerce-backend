# KOMERCE V44 — Mandat Sonnet : finalisation de l'orchestrateur permanent et préparation de la promotion intégrale

## 1. Mission

Tu prends en charge le **lot B — Orchestrateur permanent**, dans le cadre de la finalisation cumulative de Komerce V44 avant promotion vers staging.

L'objectif est de disposer d'un orchestrateur unique, permanent, sécurisé, interactif, capable de reprendre les recettes existantes et de rejouer volontairement les parcours métier complets.

Nous ne voulons ni régression, ni dette technique, ni multiplication de scripts temporaires.

Travaille en mode ULTRA-ÉCO : analyse groupée, modifications ciblées, exécution par grands lots, conservation des acquis.

## 2. Sources disponibles

ZIP joint : `P17-Consolidation-20261219-031344-Orchestrateur.zip`.

Dépôt : `SamyrFateh/komerce-backend`.

Références :

- Mandat historique : GitHub #5427.
- PR G6 : #5815.
- PR de passation P16 Sonnet : #5847.
- Commit de passation P16 : `38b28bdd49303a100f57d8a1cd0d9ede1c950fc4`.
- Branche produit locale : `gpt/v44-p16-consolidation-20261219`.
- Base de consolidation produit : `86ada6732`.
- Worktree Windows : `D:\Komerce\Promotion-V44`.

Attention : le worktree Windows contient des correctifs locaux non encore poussés. Ne considère pas GitHub comme une représentation exhaustive du candidat local.

L'orchestrateur M06 versionné existe déjà dans `scripts/recette/local/`.

Le ZIP contient également les sources P16. Vérifie leur version exacte : elles peuvent être antérieures aux derniers correctifs locaux P16 V7.6/V7.7. Ne réintroduis aucune régression en utilisant une ancienne version.

## 3. Acquis à conserver impérativement

### P17 — Non-régression technique

- Hub : 37/37 PASS.
- Shipping : 13/13 PASS.
- Douane : 5/5 PASS.
- Cockpit économique frontend : 53/53 PASS.
- Backend économique : 67/67 PASS.
- Activation et HTTP V44 : 13/13 PASS.

**Total : 188/188 PASS.**

Dix fichiers candidats ont été sauvegardés et leurs empreintes SHA256 vérifiées dans :

`D:\Komerce\Exports\P17-Consolidation-20261219-031344`

### Acquis historiques

- M06 : 14/14 étapes.
- P14bis : 78/78.
- P15 : 82/82 en dry-run.
- P16 : 60/61 contrôles métier cumulés.
- G6 : 46/46 scénarios au palier A, 311 tests PASS.
- Ergonomie V44 : 40/40 contrôles historiques.
- Panel V44 : 39/39 vues principales historiques.

Ces résultats ne constituent pas une certification automatique du candidat final. Conserve leurs périmètres et leurs preuves exactes.

Les 149 obligations G6 ne sont pas intégralement certifiées. Ne transforme pas une couverture préparée ou réconciliée en couverture exécutée.

Ne rejoue aucun acquis sans raison précise : modification de dépendance, changement de contrat, preuve invalide ou demande explicite.

## 4. Environnement local obligatoire

### M06 — Base historique à préserver

- HTTP : `http://127.0.0.1:3917`
- PostgreSQL : `127.0.0.1:5433/komerce_m06_test`
- Runtime : `D:\Komerce\Recette\komerce-runtime-main-efd5d4f29`
- Service : `Komerce-V44-Recette-Locale`

### P16 — Base isolée de qualification

- HTTP : `http://127.0.0.1:3918`
- PostgreSQL : `127.0.0.1:5433/komerce_p16_test`
- Runtime : `D:\Komerce\Recette\komerce-runtime-p16-efd5d4f29`
- Service prévu : `Komerce-V44-Recette-P16`

Le runtime P16 répond actuellement, mais la persistance de son superviseur reste à finaliser.

### Paramètres communs

- Node : `D:\Komerce\Recette\runtime\node.exe`
- Chromium local existant.
- Aucun accès Railway pendant les recettes locales.
- Aucun accès réseau externe.
- Aucun accès PostgreSQL 5432.
- Aucun cron ni migration automatique.
- Secrets exclusivement issus du coffre local existant.
- Aucun secret dans les rapports, commits, ZIP ou sorties console.

Les deux runtimes annoncent encore le SHA historique `efd5d4f298b4ef7593257208ce7e62ecbb631896`.

Ne prétends pas que le candidat produit consolidé est déjà installé ou qualifié en runtime.

## 5. Travaux obligatoires — Orchestrateur permanent

### B1 — Point d'entrée unique

Faire évoluer l'orchestrateur versionné existant :

`scripts/recette/local/komerce.ps1`

Ne pas créer un deuxième orchestrateur concurrent.

Conserver les commandes historiques et leurs comportements compatibles.

Proposer un contrat cohérent permettant notamment :

- Planification.
- Diagnostic.
- Statut global.
- Préparation.
- Exécution ciblée.
- Reprise.
- Rejeu volontaire.
- Audit Chromium.
- Consultation des preuves.
- Consolidation de couverture.

Permettre la sélection explicite de la recette, du marché, du profil métier et du périmètre.

Ne pas réintroduire l'ancienne nomenclature abandonnée.

### B2 — Registre sécurisé des cibles

Centraliser la définition des cibles autorisées.

Vérifier systématiquement :

- Port HTTP.
- Nom de base PostgreSQL.
- Adresse et port PostgreSQL.
- SHA attendu.
- Identité PostgreSQL.
- Empreinte du runtime.
- Activation V44.
- Environnement test.
- Absence de Railway.
- Garde réseau.
- État du superviseur.

Refuser toute combinaison croisée M06/P16.

Ne jamais effectuer un remplacement global de `3917` par `3918` ou de `komerce_m06_test` par `komerce_p16_test`.

Les adaptateurs M06 restent strictement liés à leur périmètre tant qu'ils ne sont pas explicitement qualifiés pour une autre cible.

### B3 — Empreintes et reprise durable

L'empreinte PostgreSQL actuelle peut changer après un redémarrage du serveur.

Distinguer :

- Identité durable de la base.
- Identité de l'instance courante.
- Version du code.
- Empreinte de la preuve métier.

Ne jamais accepter automatiquement une nouvelle empreinte sans requalification de l'identité et des preuves.

Conserver les checkpoints historiques valides.

Une reprise doit :

1. Relire les preuves existantes.
2. Vérifier leur intégrité et leur périmètre.
3. Vérifier l'état métier réel.
4. Identifier la première étape non acquise.
5. Reprendre uniquement à cette étape.

Aucune recréation de commande, centre, famille, poste, budget, engagement, prestataire ou autre objet déjà validé.

### B4 — Rejeu volontaire et idempotence

L'utilisateur doit pouvoir rejouer volontairement une recette complète, autant de fois que nécessaire.

Distinguer clairement :

- Reprise d'une recette existante.
- Relecture sans écriture.
- Rejeu ciblé.
- Nouvelle exécution complète.

Un rejeu complet doit utiliser un périmètre de fixtures approprié et une identité d'exécution distincte.

Aucune destruction ou réinitialisation de la base historique M06.

Aucun rejeu implicite.

### B5 — Capitalisation P16

Intégrer les correctifs réellement validés, notamment :

- Navigation fraîche après changement d'objet.
- Correction du rattachement des centres dans le contexte.
- Centres complémentaires audités et distincts des centres canoniques.
- Activation native des prestataires.
- Normalisation des montants.
- Changement sécurisé de profil métier.
- Paramètre `periodStart` des lectures économiques.
- Isolation des marchés KM, CM et CG.
- Droits des utilisateurs via le parcours V44 natif.
- Attribution et révocation des capacités.
- Relecture PostgreSQL exacte.
- Reprise après interruption entre attribution et révocation.

Supprimer les UUID métier codés en dur dans les runners. Résoudre les identités par leurs références fonctionnelles et vérifier leur unicité.

Conserver le modèle métier : un profil = un poste de travail.

### B6 — Contrôle des écritures

Définir les écritures autorisées par étape, marché, acteur et objet métier.

Ne pas masquer les mutations inattendues par une whitelist globale trop large.

Inclure notamment :

- Centres et références économiques.
- Budgets.
- Engagements.
- Charges.
- Relais.
- Prestataires.
- Capacités des utilisateurs.
- Audits métier.

Vérifier les empreintes avant/après et les deltas attendus.

Pour P16, prouver l'absence de mutation de M06.

Prévoir une reprise sécurisée des étapes interrompues après une écriture réussie.

### B7 — Rapport consolidé permanent

Le rapport global doit agréger les preuves de plusieurs exécutions, et non uniquement les résultats du dernier run.

Distinguer explicitement :

- ACQUIS.
- PASS.
- FAIL.
- BLOCKED.
- RESERVE.
- NOT_EXECUTED.
- NOT_APPLICABLE, avec justification.

Éviter le double comptage.

Chaque preuve doit être rattachée à une recette, une étape, une cible, un marché, un acteur, une version et une empreinte.

Produire un bilan métier lisible et un rapport JSON exploitable automatiquement.

### B8 — Chromium visible et interactif

La recette permanente doit être utilisable comme outil de démonstration et de validation métier.

Exigences :

- Chromium visible.
- Navigation V44 réelle.
- Actions natives de l'utilisateur.
- Explication métier avant chaque étape.
- Affichage du rôle, du marché et de l'objet traité.
- Possibilité de poursuivre étape par étape.
- Relecture des étapes historiques sans rejeu.
- Captures associées aux preuves.
- Contrôle des erreurs JavaScript et HTTP.
- Aucun mélange silencieux entre les interfaces V43, canonical et V44.

Ne pas remplacer une action métier native par une écriture SQL pour obtenir artificiellement un PASS.

## 6. Réserves techniques à traiter ou à déclarer

Ne pas perdre les réserves existantes :

- P16 : 60/61, réserve sur la décision de rentabilité sans observations suffisantes.
- Consolidation historique P16 encore incomplète.
- Contrôle exhaustif des mutations de capacités et prestataires.
- Persistance du superviseur P16.
- Qualification PostgreSQL réelle de la nouvelle projection économique.
- Qualification Chromium sur le candidat final.
- Vérification de la provenance des centres complémentaires historiques sur staging.
- Inventaire exact des modifications depuis le dernier déploiement staging.

Une réserve doit être justifiée, documentée et assortie d'une action de clôture.

Aucun contournement pour afficher artificiellement un résultat vert.

## 7. Stratégie de qualification

Travailler en un seul lot principal avec sous-étapes internes.

Ordre :

1. Inspection des sources et rapprochement des versions.
2. Implémentation consolidée.
3. Tests unitaires ciblés de l'orchestrateur.
4. Tests négatifs de sécurité et d'isolation.
5. Tests de reprise et d'idempotence.
6. Vérification des preuves historiques.
7. Qualification locale contrôlée.
8. Rapport final.

Ne pas relancer les 188 tests acquis si leurs dépendances n'ont pas changé.

Ne pas effectuer de rescan global des parcours historiques.

Si une modification invalide un acquis, identifier précisément la preuve concernée et ne rejouer que son périmètre.

## 8. Livrables attendus

Livrer directement un package complet et exécutable comprenant :

- Sources définitives modifiées.
- Correctifs versionnables.
- Tests ciblés.
- Manifeste SHA256.
- Lanceur PowerShell unique.
- Documentation d'utilisation.
- Procédure de reprise.
- Procédure de rollback.
- Rapport de qualification.
- Liste exhaustive des réserves restantes.

Le lanceur doit :

- Sauvegarder les fichiers avant modification.
- Vérifier les préconditions.
- Refuser les dérives de sources.
- Vérifier les empreintes.
- Appliquer les correctifs de manière idempotente.
- Exécuter les contrôles ciblés.
- Conserver les acquis.
- S'arrêter uniquement sur un blocage réel.
- Produire un bilan final consolidé.

Publier les sources et le mandat de reprise dans une branche dédiée ou une PR brouillon, sans merger main.

Fournir une seule commande PowerShell de lancement, commençant impérativement par `cls;`.

Ne pas livrer une succession de commandes de diagnostic.

## 9. Suite du programme

Après clôture du lot B :

**Lot C — Chromium :** qualification réelle du candidat consolidé, Groupe, KM, CM, CG, profils métier, parcours natifs, desktop et mobile.

**Lot D — Promotion staging :** identifier le véritable dernier SHA déployé, inventorier toutes les améliorations cumulatives, vérifier les migrations, les dépendances, les preuves et les réserves.

Aucun déploiement staging avant validation des gates.

## 10. Critères d'acceptation

Le lot B ne sera considéré terminé que si :

- L'orchestrateur permanent est réellement exécutable.
- Les deux cibles sont strictement isolées.
- La reprise sans rejeu est démontrée.
- Le rejeu volontaire est maîtrisé.
- Les checkpoints sont durables.
- Les preuves sont consolidées.
- Les écritures sont contrôlées.
- Chromium est interactif.
- Les acquis historiques sont préservés.
- Les tests ciblés sont verts.
- Les réserves sont explicites.

**Doctrine finale : zéro régression, zéro dette technique introduite, zéro faux PASS.**

Commence directement l'implémentation. Ne me retourne pas uniquement un plan ou un diagnostic. Je veux le package opérationnel consolidé.