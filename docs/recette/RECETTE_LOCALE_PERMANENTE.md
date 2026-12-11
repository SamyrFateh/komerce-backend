# Recette locale permanente — #5803

Statut : socle en construction, **aucune exécution métier autorisée par le CLI actuel**. Ne pas utiliser les preuves locales comme certification staging. Les guards et workflows staging restent inchangés.

## Contrat permanent

- Réutiliser le registre canonique et la matrice G6. M04/M05 sont M01/CM et M01/CG ; N26 et N39 conservent leurs sous-cas. Un profil non enregistré ou un adaptateur non raccordé est explicite, jamais assimilé à un PASS.
- Le serveur local 3917, PG 5433 et Chromium existants sont conservés. Ne jamais arrêter ni modifier RM5712/3912. Pas de nouvel installateur.
- Configuration locale unique : cible loopback, SHA épinglé, empreinte PG, coffre DPAPI. Pas de secrets dans les arguments ou rapports. Garde runner PG/HTTP uniquement et pare-feu inchangés. Le statut actuel vérifie HTTP/PG en lecture seule ; ce n'est pas une attestation complète du garde réseau.
- Avant chaque nouveau parcours : vérifier le catalogue visible depuis la même boutique que le client, le prix, le SKU, l'identité fournisseur, la fraîcheur des observations synthétiques, le relais et les rôles. La fixture doit être explicitement synthétique. Aucun vieillissement artificiellement masqué par un changement de politique ; conserver les anciennes observations.
- Un seul moteur de gestes et oracles, avec adaptateurs de contexte distincts. Aucune substitution d'une mutation API à un geste d'écran sans étiquetage explicite. L'absence de media local n'autorise pas de faux PASS.
- Avant une écriture, persister le checkpoint précommit. Après, relecture indépendante puis checkpoint atomique. Mutation incertaine = rapprochement obligatoire, jamais nouveau checkout. Le SHA et la référence restent épinglés ; une correction de SHA exige un rapprochement et une réattestation explicites.
- Chromium visible (cadence configurable), captures et traces après authentification, écran conservé lors d'un KO. Isoler les traces contenant des données personnelles et ne jamais capturer les secrets. Aucun appel fournisseur/PSP réel.

## Commandes existantes dans le premier commit

Depuis la racine du dépôt, avec Node déjà installé :

```text
node scripts/recette/local/recipe-cli.js plan M06
node scripts/recette/local/recipe-cli.js plan all
node scripts/recette/local/recipe-cli.js status
```

Le plan ne fait aucune connexion. Le statut attend NODE_ENV=test, KOMERCE_ENV=test, KOMERCE_RECIPE_SHA, KOMERCE_RECIPE_DB_FINGERPRINT et KOMERCE_RECIPE_PG_PASSWORD injecté depuis le coffre par le futur wrapper permanent. Aucun changement de base. Le statut refuse tout contexte Railway. Ne pas saisir un secret en clair dans la commande ou l'historique.

`test` et `resume` refusent explicitement tant que les adaptateurs de gestes, la preuve et l'isolation du runner ne sont pas raccordés. Le plan annonce NOT_BOUND ou NOT_REGISTERED.

## Reste à livrer dans la même PR avant revue

1. Wrapper Windows permanent et garde runner dédiée ; prévol complet, notamment diagnostic boutique M06 (produit E2E qualifié mais non trouvé lors du run 232513350). Aucun script jetable.
2. Préparation de fixtures idempotente et séparée des gestes métier ; conformité du catalogue visible, sans réécriture historique.
3. Branchement des adaptateurs locaux au moteur canonique avec gestion de session, ledger pré/postcommit, arrêt au premier KO et reprise ; les attestations staging ne sont pas affaiblies.
4. Vrai parcours M06 V2 (14 étapes et références unitaires) puis couverture des 46 scénarios selon matrice ; distinguer la couverture du plan et les preuves exécutées.
5. Tests ciblés du socle, tests de non-régression staging et validation Windows effective. Ne pas merger tant que M06 et reprise n'ont pas été prouvés.

## Wrapper Windows (prévol seulement)

Le wrapper versionné `scripts/recette/local/komerce.ps1` propose les commandes `plan M06`, `plan all` et `status -ExpectedSha <sha du serveur> -ExpectedFingerprint <empreinte approuvée>`. `status` utilise le coffre DPAPI existant et Node/PG déjà présents, sans modifier la configuration du serveur ni le pare-feu. Les pins sont explicites, jamais approuvés automatiquement depuis une réponse HTTP. Les protections TCP du runner sont distinctes du garde serveur. `test` et `resume` restent volontairement indisponibles. Le wrapper nécessite une validation Windows ; ne pas le présenter comme installé.

## Journal M06 (socle, pas encore relié aux gestes)

`recipe-journal.js` persiste l'intention avant mutation et le readback après, dans des fichiers numérotés créés exclusivement et synchronisés. Une intention non rapprochée bloque toute nouvelle étape. Le journal lie SHA, empreinte, scénario, marché, run et commande ; il refuse le rejeu, la divergence d'identité, les trous et fichiers partiels. Le digest de chaîne n'authentifie pas les preuves par lui-même ; l'adaptateur indépendant Chromium/PG reste à raccorder et le verdict demeure NOT_PROVEN. Le contrat initial est limité à M06/KM. Ne pas supprimer un journal incomplet pour reprendre ; rapprocher l'état PostgreSQL et les preuves, conserver le journal. Ce module n'autorise aucune mutation métier et n'est pas encore exposé comme commande test/resume.

## Diagnostic boutique M06 (lecture seule)

Le wrapper permanent accepte `diagnose M06` avec les mêmes pins explicites que `status`. Il réutilise le SQL de visibilité de la version réellement en service, examine l'unité exacte, l'image canonique, le prix/exposition KM, les holds et les endpoints publics liste/détail. Le nom du produit sert à la recherche, pas sa référence interne. Le seed historique insérait un produit sans image ; CANONICAL_MEDIA_MISSING est une hypothèse précise à vérifier, pas une preuve de l'état actuel. Aucun UPDATE, aucune publication, aucun checkout, aucun contournement du garde média ou de la qualification fournisseur. La visibilité publique reste à prouver dans Chromium. Un résultat visible ne donne pas PASS au scénario.

## Préparation de la fixture (module non exposé)

`m06-fixture-preparation.js` reprend la préparation éprouvée par V4 : nouvelle capture synthétique et trois observations avec liens canoniques, garde de qualification réel avant/après, conservation des approbations/politiques, refus après toute commande V2 liée. Transaction sérialisable et verrou dédié ; les seules écritures sont sur le seed explicitement marqué et les nouvelles preuves synthétiques. Le module reste non exposé au CLI tant que l'adaptateur de connexion écriture, le contrôle du ledger historique, le prévol réel Windows et la journalisation de préparation ne sont pas raccordés. Aucun faux média ou visa visuel : la fixture a une filiation sourcing, donc la visibilité publique doit être traitée avec les règles de publication effectives. La correction média n'est pas livrée dans ce lot. Aucun test métier passé par extrapolation.

## Préparation M06 sur poste local

Après le diagnostic réel du 10/12 (produit absent de la liste, détail 404, média canonique manquant), le wrapper `prepare M06` reprend le renouvellement synthétique V4 et complète **uniquement** le contrat de la fixture marquée et son média via `restoreSourceMediaOnly`. L'URL réservée `.invalid` ne doit jamais être appelée sur Internet ; `fulfillSyntheticMedia` sert exactement l'asset versionné dans Chromium, à raccorder au futur BUYER. La revue visuelle humaine est une confirmation explicite sur le poste, liée au hash du fichier effectivement ouvert. Le compte admin local s'authentifie via le coffre et appelle la route de revue existante, qui applique ses propres autorisations. Aucun faux visa, aucune publication forcée, aucune modification du garde ou de l'ordre. En cas d'échec après la création du média, le contrat et le média exacts sont réutilisés ; une revue existante incompatible bloque. La présence d'un checkout V2 ou de son ledger historique interdit la préparation. La revue est une preuve de fixture synthétique locale et pas une revue fournisseur réelle. Cette commande nécessite la validation CI et Windows avant usage. Le parcours test/resume reste non raccordé.

## Premier adaptateur métier BUYER

Le propriétaire a exécuté `prepare M06` avec succès sur Windows : qualification avant/après PASS, `visibility_ready=true`, liste et détail HTTP 200, SKU exact disponible. Ne pas rejouer ce prérequis. Le CLI `test M06` raccorde maintenant le premier geste BUYER seulement : authentification client E2E, recherche et fiche, média local synthétique, panier 3, devis réel et relais, cash, POST unique avec intention persistée avant envoi et oracle PG V2 00/01/02/03. Il ne certifie pas les 14 étapes. Le journal dédié bloque toute reprise si une intention reste non rapprochée, et retourne le statut sans nouvelle commande si BUYER est acquis. Au KO hors login, capture si possible et Chromium reste ouvert jusqu'à fermeture manuelle. Les preuves sont locales, le média est simulé, aucun fournisseur/PSP externe. Tests de garde ajoutés, exécution Windows BUYER encore à prouver ; RELAY_CASH et la suite restent à raccorder. Pas de fusion avant le parcours complet.

## Raccordement complet M06 — 14/14 adaptateurs, sans réinstaller

Les neuf acteurs locaux de V4 sont maintenant des sources Git (`scripts/recette/local/adapters/*.cjs`), repris depuis le bundle validé syntaxiquement, et reliés aux 13 étapes après BUYER. Provenance des sources V4 avant ajout des checkpoints : {"early":"97928768a8a5cd191d63f52369701cde9da7a46e40b8a5504df6a0a6c60268d3","receipt":"e7fc4018a3e2ee698f6676eb2914055afaeca494149a3db6b84de43c889c9d4b","kombox":"0d7ca5bf4cfd77f0743a00f640c19b1fe5ce9f99d95008b1c6eb2f21e09c5d40","departure":"f3bf71da0ae26151007e1f312d68ac0dd38d7add51f297079625e66e1852f947","forwarder":"8ffbaf46949c3e083ef88df81bceb1ea8a3f8b60c634b76ec8c8c78598343e45","customs":"528468896a23d678535b0626345697e759b85282355a4f4a451c99b1c1f77497","relay":"54cab684ec951d4d7f523239ddaaf3c0b1c8adb468c9d1e10df5d86b6d997c02","pickup":"6546965d35b6f23db2142f41c108b1a861aee7f560c13cc6ae46f8e10f2d51ee","sav":"c1dcc4928c8a1d5efd2bcdffc1a986d29f2654b731aa9f999276cc98de4b5a6a"}. Le moteur canonique staging et ses attestations restent inchangés. Le runner local utilise le registre canonique, les gestes existants et les contrôles métier/HTTP/PG des acteurs. Chaque statut RUNNING d'une nouvelle étape arme une intention persistante, chaque PASS exige un readback PG indépendant dans un processus séparé et un fichier de preuve exclusif. Les PASS de prérequis historiques émis par les acteurs ne créent jamais de nouvelle preuve. L'ordre, le SHA, l'empreinte et les références unitaires restent liés. Les preuves antérieures sont relues par hash, le groupe déjà complet est sauté. `test M06` déroule tout ; `resume M06` reprend au prochain checkpoint si aucune intention incertaine ; une écriture entamée sans readback impose un rapprochement explicite, pas de réessai. Les groupes Achats et Réception savent sauter leurs étapes déjà journalisées. Au KO, le navigateur est figé réseau et conservé (pas de capture de credentials/OTP), le rapport est conservé. Le premier run M06 complet Windows reste à effectuer ; la CI valide le code et non le résultat métier. Les 14 étapes ne sont pas une preuve multi-vendeurs, de hardware, de paiement externe ou une certification staging. Les autres profils de la matrice 46 restent à raccorder ensuite.

## Première reprise réelle après achats

Le run local fourni par le propriétaire sur cf7f2c32 (empreinte fe7f91d374d2cd65f0834159) a atteint 5/14 : BUYER, RELAY_CASH, HUB_PO, HUB_COMMITMENT, M06_MANUAL_PURCHASE. PO adce6731-c89f-4d26-aa33-3c6df773fb1c, 75 AED, refus agent 403. La transition suivante a renvoyé LOCAL_PREFLIGHT_FAILED, cause non déterminée. Ne jamais recréer l'ordre ou la PO. `resume M06` vérifie les empreintes des preuves, relit indépendamment le dernier état métier PG avant tout geste et conserve le journal. Erreur de transition désormais classifiée par phase/code sans afficher les secrets. Aucun checkpoint réécrit. Ne pas supprimer un journal pour débloquer. Ce correctif améliore la reprise et le diagnostic ; la cause initiale nécessite le retour réel de la nouvelle exécution.

## Correctif du prévol des huit adaptateurs aval

Retour réel du propriétaire : reprise 5/14 validée, commande KM-IT01-ASNLQ00 conservée, puis LOCAL_DB_IDENTITY_MISMATCH avant tout geste Réception. Cause identifiée dans les huit adaptateurs importés de V4 : comparaison supplémentaire à l'ancienne empreinte littérale 5b616172e5761d455543217e, incompatible avec l'instance redémarrée fe7f91d374d2cd65f0834159. Remplacée par le contrôle mutualisé de la cible explicitement attestée, base locale exacte, adresse et port loopback, transaction en lecture seule et empreinte attendue. Aucune tolérance de dérive pendant un run ni migration automatique du journal entre empreintes. Test anti-régression sur les huit fichiers. Reprise sur le même journal, aucune nouvelle commande.

## Transition après réception (7/14)

Le retour Windows du propriétaire sur 33a38a0d confirme les étapes 6 (autorisation interne, sans paiement exécuté) et 7 (réception Hub, trois unités, Chromium + HTTP 201 + PG). Le parent s'arrête avant KomBox sur LOCAL_TRANSITION_ATTEST_M06_DIRECT_COMBOX_TYPEERROR. Hypothèse technique : ressources de connexion conservées pendant un spawnSync long ; cause exacte du TypeError non démontrée. Le parent attend désormais les acteurs en asynchrone, ferme sa connexion PG avant chaque acteur et réatteste avec une connexion neuve en lecture seule. Les GET health ferment la connexion et ne retentent qu'une fois les erreurs de transport transitoires. Aucun retry sur les gestes métier, aucun relâchement des pins. Diagnostic par sous-étape et cause de transport sans fuite de secrets. Le journal 7/14 et la commande KM-IT01-ASNLQ00 restent intacts ; `resume M06` doit revalider la réception avant KomBox.

## Rapprochement du départ après oracle rouge

Retour réel du propriétaire sur 5ae22748 : KomBox 8/14 validée ; les cinq gestes départ/remise HTTP 201/201/200/201/200 et les contrôles R4 API/PG ont abouti, mais l'oracle indépendant a refusé le checkpoint 9 sans exposer sa cause. `resume M06` permet un rapprochement strict, exclusivement pour ce cas : intention 9 en attente, huit preuves antérieures authentifiées, trace PASS de l'acteur suivie du KO oracle, cinq écritures journalisées, cinq captures et capture finale, rapport local exact, nouvel oracle PG indépendant avec qualification R4 et événements remis/colis expédié. Aucun POST, aucun rejeu, aucune modification des fichiers de preuve initiaux. Si une vérification échoue, l'intention reste pendante et le code oracle exact est affiché (y compris rail non maritime ou SQLSTATE). Le rapport et le journal source restent inchangés ; seul un nouveau READBACK est ajouté en cas de preuve complète. Cause initiale non encore établie sur la base locale.

## Référence d'expédition réelle (étape 9)

Le checkpoint existant fourni par le propriétaire contient EXP-2026-0008, shipment e34b7fe8-b9d8-4e05-b73c-fc6f32d751a6, commande KM-IT01-ASNLQ00, PO adce6731-c89f-4d26-aa33-3c6df773fb1c, stage handed_over. Le refus LOCAL_ORACLE_SHIPMENT_CHECKPOINT_DRIFT provient de l'ancienne référence artificielle G6-M06-EXP-<commande>. La création V44 génère désormais EXP-AAAA-NNNN côté serveur. L'oracle valide le format canonique ET la liaison exacte expédition/KomBox/allocation/PO/commande/colis/marché en PG. Les quatre acteurs aval utilisent la liaison authentifiée du checkpoint départ et ses références pour leurs contrôles et les routes autorisées. Aucun élargissement de la garde HTTP, aucun changement des preuves historiques, aucun POST lors du rapprochement. Le rapprochement étape 9 doit encore être confirmé sur le poste.

## Reprise transitaire 9/14 (11/12)
Le propriétaire a confirmé le rapprochement du départ sans POST. Le premier essai transitaire échoue avant tout marqueur d’écriture observé ; le motif générique ne permet pas de désigner une cause UI exacte. La reprise explicite conserve la même intention, archive le rapport précédent, refuse tout marqueur/rapport de mutation, revalide le départ puis exige une lecture PostgreSQL indépendante (unique scan HUB_HANDOVER, expédition handed_over, aucun tracking/douane/relay receipt, unique événement de transition attendu). L’acteur journalise le rapprochement avant son premier geste. Si un contrôle échoue, aucune relance. Diagnostic par sous-étape sans message brut ni secret. Aucun changement de runtime ou de nomenclature. Validation Windows requise.

## Sélecteur de dossier V44 — étape 10
Le run 398dfc31 confirme la lecture PG sans écriture antérieure puis le KO OPEN_CARRIER_FORM. Sur le runtime 5c009f948, transport.js rend un select data-pick pour le dossier international, ou un input readonly si déjà épinglé ; customs.js rend également un select. Le driver R4 importé utilisait humanFill. Adapter localement les deux occurrences exactes des sources R4 (transitaire/douane/relais) avec sélection de l’option unique et contrôle de la référence après geste, sans modification de DOM ni contournement de la garde. Le contrat de génération des références douane reste à contrôler séparément. Préserver les neuf checkpoints et l’intention transitaire, nouvelle exécution Windows nécessaire.

## Douane 10/14 — génération serveur
Le run 02960d39 valide le transport complet puis timeout customs-create. Le runtime V44 n’expose aucun champ customs_reference à la création ; le serveur génère CUS-YYYYMMDD-XXXXXX. Adapter le POST exact sans référence, lier la référence de la réponse 201 au snapshot PG existant (marché, acteur, date, CIF, statut, lien), sélectionner le dossier réel dans le formulaire de lien et transmettre le rapport authentifié au relais. Reprise de l’intention 11 uniquement si aucune trace d’écriture ni résultat douane et que le snapshot complet du transport confirme arrived sans dossier lié. Les anciens artefacts restent archivés, pas de réinitialisation. Validation Windows requise.

## Remise client 12/14 — onglet suivi
Le runtime épinglé charge le poste opérationnel asynchronement depuis le nouvel onglet Suivi des commandes. Le test doit attendre la carte actionnable dans Remise client, et le faire avant émission du justificatif. Le run précédent a uniquement émis un justificatif 201, sans ouverture ni scan. Reprise strictement sur cette trace, journal conservé, session ISSUED jamais ouverte ni utilisée vérifiée en PG, renouvellement normal par le client marqué (révocation/expiration de l'ancien), aucun code stocké. Les réponses V2 exposent aussi les références unitaires : vérifier les projections et compteurs au lieu de comparer au seul format V1. Tests Windows requis.
