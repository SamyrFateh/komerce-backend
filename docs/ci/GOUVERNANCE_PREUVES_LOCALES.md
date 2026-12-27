# Gouvernance par preuves : mode opératoire

`PREPARE → IMPACT → QUALIFY → SEAL → SIGN → ADMIT → TRANSPORT → VERIFY`

## Au quotidien (PowerShell, racine du dépôt)

| Étape | Commande | Effet |
| --- | --- | --- |
| 1 | `npm run gov:prepare` | Insère les en-têtes déductibles et régénère les projections ; relire, compléter, committer |
| 2 | `npm run gov:qualify` | Prépare, joue ce qui n'est pas déjà prouvé, scelle, signe |
| 3 | `git push` | Le hook reconnaît la qualification ; rien n'est rejoué |
| 4 | `npm run gov:pr-body -- --why "<cause et besoin>"` | Description de PR avec la preuve signée ; affiche le fichier produit |

`npm run pr:preflight` fait la même chose que `gov:qualify`. `-- --quick` joue le prévol rapide : il suffit pour pousser une branche de PR, n'est jamais signé et ne vaut jamais qualification. `npm run gov:admin` liste toutes les anomalies peu coûteuses d'un coup, sans certifier.

## Ce qui est repris, ce qui est rejoué

- **Contrôles** : repris si commit, base, environnement, dépendances et jour UTC sont identiques. Liste fermée `RESUMABLE` (`scripts/lib/local-qualification.js`). Toujours joués : audits npm, Debt Zero, contrôle final de l'arbre, tout libellé absent de la liste.
- **Suites Jest** : une preuve par suite, liée aux fichiers réellement lus (`scripts/lib/input-recorder.js`). Sous-processus, worker ou accès à `.git` : la suite dépend du commit entier. Validité 7 jours.
- **Projections** : `scripts/lib/projections.js` donne l'ordre. Une projection identique, date mise à part, n'est pas réécrite. Aucune baseline n'est actualisée.
- **Échec** : il retire la preuve du commit et l'acquis du contrôle ou de la suite en cause.
- **Interruption** : les contrôles et suites terminés restent acquis.

## Admission sur GitHub

Le job `preflight` demande une décision par contrôle au vérificateur **de la base** (`ci-local-proof.js plan`), selon la politique **de la base** (`governance/control-admission.json`). Base sans vérificateur, erreur ou doute : tout est joué. Le résumé du job montre chaque contrôle, sa durée et la décision.

Deux visas indépendants, chacun donné par une PR du propriétaire :

1. **`siblingJobs.mode: "effective"`** : le préflight ne rejoue plus une commande déjà exécutée par un autre job du même run, sur le même commit et la même version de Node. `Required verdict` échoue si ce job n'a pas réellement réussi. Ne dépend d'aucune preuve locale. C'est l'essentiel du gain.
2. **`localProof.mode: "effective"`** avec **`localProof.portable: [...]`** : contrôles statiques admis depuis une preuve signée d'un autre système. N'y inscrire que des contrôles listés « constat identique » dans le résumé du préflight : même commit, sorties comparées entre le poste et GitHub.

Une preuve est refusée si l'un de ces points manque : signataire autorisé sur la base, signature, commit, arbre, base, âge, empreinte des entrées recalculée, étapes toutes vertes, absence d'échec GitHub plus récent sur les mêmes entrées.

**Portabilité Windows / Node 24 → Linux / Node 20.** Jamais admis depuis un poste, quel que soit le visa : suites Jest (Node 20 est l'environnement de référence), sécurité, migrations et schéma, Touched tests, audits npm, Debt Zero, PostgreSQL, Chromium. WSL n'est pas requis.

## Transport

Cinq constats distincts, tous exigés :

| Constat | Source |
| --- | --- |
| Certification fonctionnelle | `npm run gov:certify -- --by <nom> --note "<vérifié sur Permanent>"`, sur l'arbre testé |
| Qualification du candidat | preuve complète signée |
| Admission GitHub | `Required verdict` vert sur le candidat, lu par `gh` |
| Identité du contenu | arbre de la cible = arbre du candidat, quel que soit le SHA (merge ou squash) |
| Cible déployée | commit servi par `/health/version` |

```powershell
npm run gov:verify -- --url <url staging>                                   # commit servi : point de retour, à noter
npm run gov:transport -- --candidate <SHA de tête de la PR> --target origin/main
# déploiement, sur décision du propriétaire
npm run gov:verify -- --url <url staging> --target origin/main
```

Si `main` a avancé entre la qualification et la fusion, le contenu est fidèle mais n'a jamais été qualifié ensemble : le transport est refusé et la commande de requalification est affichée.

**Rollback.** Redéployer sur Railway le commit noté avant déploiement, ou exécuter le `git revert` affiché par `gov:transport`, puis `gov:verify` sur le commit attendu. Aucune des deux voies n'annule une migration : un candidat avec migration exige son propre plan de retour.

## Clé

`npm run gov:keygen` une fois. La clé privée reste dans `~/.komerce/` : ne jamais l'exporter ni la committer. Seule la clé publique va dans `governance/proof-signers.json`, par PR.
