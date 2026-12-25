# Gouvernance par preuves locales : qualification, admission, transport

## Commandes (PowerShell, depuis la racine du dépôt)

| Commande | Effet |
| --- | --- |
| `npm run gov:prepare` | Régénère les projections à committer |
| `npm run gov:admin` | Tous les contrôles peu coûteux, toutes les anomalies d'un coup, aucune certification |
| `npm run gov:qualify` | Qualification complète : contrôles puis suites, reprise des gates inchangés, rapport des durées, preuve |
| `npm run gov:keygen` | Crée la clé de signature locale (une fois) |
| `npm run gov:pr-body` | Brouillon factuel de description de PR avec la preuve ; « Pourquoi » reste à écrire |
| `npm run gov:certify -- --by <nom> --note "<vérifications>"` | Enregistre la certification fonctionnelle faite sur Permanent |
| `npm run gov:transport -- --target <ref>` | Vérifie que l'arbre à déployer est celui qualifié et certifié |

## Quatre preuves distinctes

1. **Certification fonctionnelle (Permanent)** : déclarée par une personne, liée à l'arbre Git exact. Permanent, M06 et P16 ne sont ni modifiés ni réinitialisés par ces commandes.
2. **Qualification du candidat** : `gov:qualify` sur arbre propre.
3. **Admission GitHub** : job `Local proof admission (shadow)`. Consultatif, absent du verdict.
4. **Transport vers staging** : `gov:transport --target origin/main` après merge, puis comparaison du SHA affiché avec le SHA déployé par Railway.

## Admission : ce qui est vérifié

Signataire autorisé (`governance/proof-signers.json` lu sur la base), signature, HEAD, arbre, base, âge (7 jours),
empreinte des entrées recalculée par GitHub, étapes toutes vertes, Node 20, Linux. Seul le job `preflight`
est candidat : il rejoue la même commande. Une preuve Windows est refusée (`plateforme-incompatible`).
Les gates PostgreSQL et Chromium ne sont jamais couverts.

La signature prouve la possession d'une clé autorisée, pas l'exécution des tests. Rendre l'admission
bloquante, ou sauter un job, est une décision du propriétaire à prendre après observation.

## Rollback

`gov:transport` affiche la commande `git revert` du SHA déployé. Elle n'annule pas les migrations :
un candidat avec migration exige un plan de retour propre à cette migration. Côté Railway, le
redéploiement du déploiement précédent est l'autre voie.

## Reprise et invalidation

- Gates et suites : reprise si arbre, base, environnement, fichiers ignorés et dépendances sont identiques.
- Tests unitaires Boutique : insensibles aux seuls changements sous `docs/`, `migrations/`, `.github/` et aux
  Markdown de racine, sauf si un source Boutique les cite.
- Preuve écrite après chaque étape : une interruption conserve les étapes terminées.
- Au moindre doute (volume sans ctime, fichier réécrit), l'étape est réellement jouée.

## Reprise des gates statiques

Liste fermée (`RESUMABLE` dans `scripts/lib/local-qualification.js`) : gates et suites dont le verdict ne dépend que du commit, de la base, de l'environnement, des fichiers ignorés, des dépendances et du jour UTC. Chaque commande de `check:fast:static` a sa propre preuve. Sont toujours rejoués : les audits npm (réseau), Debt Zero, les générateurs de projections, les étapes qui réécrivent un document suivi et tout libellé absent de la liste.

Mesure Linux, Node 22, commit `3af8061d2` : 143 s à froid, 20,6 s inchangé. Aucune mesure Windows à ce jour.

## Admission, certification et transport

- L'admission consultative vit dans `pr-enforcement-dispatch.yml` (`pull_request_target`) : workflow et vérificateur viennent de la base, la tête de PR est lue et jamais exécutée. Elle n'agit qu'après merge de ce workflow et de la clé publique dans `governance/proof-signers.json`. Une modification de la seule description de PR ne la relance pas.
- `gov:certify` signe la certification avec la même clé que la preuve. `gov:transport` refuse toute preuve ou certification non signée par un signataire lu sur `origin/main` (`--signers-ref` pour les essais locaux).

## En-têtes

`gov:prepare` insère un squelette `@komerce-arch` dans les fichiers ajoutés qui n'en ont pas. Seuls `domain`, `depends`, `used-by` et `version` sont déduits ; les autres champs portent `A_RENSEIGNER`, refusé par `gov:admin` et `gov:qualify`.
