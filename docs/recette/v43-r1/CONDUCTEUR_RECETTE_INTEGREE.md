# V43 R1 — Conducteur de recette intégrée C → D

État : **préparation, non exécuté, non certifié** (03/12/2026). Base documentaire `ef13ab63ba70326b4fccf68f29f9fc21500a5baf`, PR #5403. La référence gelée, MATRICE_PREUVE et le contrat de raccordement restent les autorités. Ce conducteur ne remplace ni la matrice générée ni les scénarios existants.

## 1. Réutilisation des preuves techniques

Les runs ci-dessous sont verts sur leurs candidats exacts, avec fixtures techniques pour Chromium. Ils ne constituent pas une recette DB/staging ni une preuve de parité pixel. Au report, consigner le SHA de convergence et contrôler le delta et la CI officielle ; ne pas relancer systématiquement les anciennes suites. La certification intégrée peut ensuite requérir une suite structurante selon le risque.

| Périmètre | Candidat produit | Preuve |
|---|---|---|
| B4/B5 report | ef13ab63ba70326b4fccf68f29f9fc21500a5baf | [47083876555](https://github.com/SamyrFateh/komerce-backend/actions/runs/47083876555) |
| C12/C13 | f71561be92406f70d7ebb31efae74f2b20f20968 | [47092670323](https://github.com/SamyrFateh/komerce-backend/actions/runs/47092670323) |
| C6/C7 | d6b9ffb8a5ce8db9454b47b9885f01d82d14c64e | [47095146160](https://github.com/SamyrFateh/komerce-backend/actions/runs/47095146160) |
| C14 | 79771b623a6b2be49faa9441dda7fe513a0db067 | [47101980742](https://github.com/SamyrFateh/komerce-backend/actions/runs/47101980742) |
| C10 et régression C14 | 39ad356a40065f50c53bc82a0af0eaaddd6f7406 | [47103033996](https://github.com/SamyrFateh/komerce-backend/actions/runs/47103033996) |
| Retours physiques V3 | f28d6400177dc1262c32998a7dd1c01b0628546d | [47103936407](https://github.com/SamyrFateh/komerce-backend/actions/runs/47103936407) |
| C22/C23 (retrait) | febab1531d917d54874ce643fc8f100ee5c0472f | [47096789500](https://github.com/SamyrFateh/komerce-backend/actions/runs/47096789500) |
| C19/C21 (réception) | 9a26d9896338374978dfa39bc58722602c5c48d5 | [47097418714](https://github.com/SamyrFateh/komerce-backend/actions/runs/47097418714) |

C15–18 et C24 : compléter les gestes et preuves exactes dans #5403. C20 : attestation unique, pas de writer de tri inventé. Aucun GO certification déduit de ce tableau.

## 2. Conditions d'entrée du lot D

- Revue indépendante favorable et report des candidats produit, sans workflows WIP. CI officielle verte sur la tête commune. GO propriétaire distinct avant bascule ou déploiement.
- Relever SHA GitHub, artefact et SHA réellement servi sur staging ; référence gelée inchangée. Chromium desktop, postes et sessions réellement habilités.
- Utiliser des données de recette isolées sur staging, sans remise à zéro globale : un marché actif KM pour la chaîne principale, un relais autorisé et un autre hors périmètre, un agent Hub, une responsable Hub autorisée, un transitaire distinct, un agent relais, un client test. Le scénario inter-marchés ajoute CM/CG selon les données disponibles ; aucun appel hors scope.
- Préparer une commande test payée et un cas cash distinct si le rail et l'état serveur l'autorisent ; PO groupée éligible V3, au moins deux KOMBOX avec quantité >1, un défaut/reliquat, références fournisseur et justificatifs fictifs clairement identifiés. Ne pas injecter d'état directement en DB pour franchir les étapes.
- Capturer les identifiants réels produits à chaque étape (commande, PO, allocation, KOMBOX, expédition, colis, événement) et les réutiliser ; aucun identifiant de maquette. Secrets de retrait et QR complets absents des preuves exportées.
- Chaque verdict = **NON JOUÉ / PASS / FAIL / BLOQUÉ**. Un 2xx sans relecture concordante reste non confirmé. Arrêter la branche dépendante au premier blocage, sans contournement API. Reprendre par GET lorsque le sort d'une mutation est incertain.

## 3. Chaîne principale — une seule histoire métier

| Étape | Acteur et geste écran | Vérification métier et lecture après geste | Refus ciblé ou variante |
|---|---|---|---|
| D01 | Client test : commande et paiement (rail de recette autorisé) | Commande, lignes, montant encaissé et rail exacts ; pas de vente double | Paiement non confirmé ne devient pas encaissé |
| D02 | Responsable Hub : dossier PO, engagement si applicable, lancer achat puis validation fournisseur | PO et lignes exactes, droits et références relus ; confirmation séparée du règlement | Rôle sans droit, preuve manquante, refus fournisseur |
| D03 | Agent Hub : réception physique et contrôle ligne par ligne | Quantités attendues, conformes, défauts, reliquats ; total cohérent ; aucun faux état reçu | Quantité incohérente refusée, reliquat visible |
| D04 | Agent Hub : retour physique fournisseur si ligne refusée éligible | Attestation canonique par line_id, cumul relu, pas de remboursement ou stock implicite | Refus conserve saisie ; panne après envoi : reprise GET seule |
| D05 | Agent Hub : émettre, imprimer, scanner et vérifier les étiquettes article | Allocation/PO/SKU exacts ; QR et alias résolus ; vérifier physiquement la pose sans assimiler lecture à attestation serveur | QR article hors PO ou marché refusé |
| D06 | Agent Hub : créer puis scanner KOMBOX ; scanner articles ; retirer puis remettre un article | Contenu exact relu, marché/relais/rail, quantité et preuve ; retrait effectif | QR inconnu/ARTICLE pour boîte, doublon, autre flux |
| D07 | Agent Hub : contrôle, poids, fermer, imprimer manifeste et étiquette ; vérifier QR définitif | PACKED après fermeture, puis DISPATCHED après geste dédié ; document consultation cohérent avec contenu relu | Poids invalide, boîte vide, preuve de pose absente |
| D08 | Agent Hub : créer dossier départ, scanner rattachement des KOMBOX, détacher/rattacher | Dossier hub_ready, unités exactes, aucune remise anticipée | Dossier vide sans remise ; QR hors dossier |
| D09 | Hub : scanner chaque KOMBOX et attester remise au transitaire | HUB_HANDOVER relu par carton, dossier non vide DISPATCHED ; transitaire/mode/preuve réels ; handed_over seulement après autorité serveur | Carton PACKED, scan manquant, mode/preuve manquants |
| D10 | Transitaire distinct : accepter chaque carton puis confirmer prise en charge | CARRIER_ACCEPTED puis forwarder_received ; identité d'acteur distincte | Même acteur, ordre invalide, carton hors manifeste |
| D11 | Transitaire : chargement, suivi/connaissement, départ | CARRIER_LOADED par carton, in_transit, preuve et mode ; en mer conteneur + fermeture attestée | Manque de couverture/suivi/conteneur/fermeture ; aucune simulation |
| D12 | Transitaire : arrivée ; admin : douane si nécessaire ; livraison locale selon droits | arrived puis customs_released/local_delivery selon contrat ; pas de transition directe relay_received | Dossier retenu en douane, rôle interdit |
| D13 | Relais : scanner KOMBOX puis labels article, déclarer écart si réel, confirmer unique réception | Quantités dérivées des scans, disponibilité réelle, réception partielle distincte de l'état global ; aucun deuxième writer de tri | Autre relais, alias/QR dupliqué, scan incomplet, reçu zéro |
| D14 | Relais : vérifier code/QR du client, scanner unités, confirmer remise | Session GET autoritaire, compteurs, articles et commandes exacts ; remettre uniquement les unités disponibles | Code invalide, autre client, double remise, panne de relecture |
| D15 | Relais : encaissement uniquement dans le cas cash légitime, séparé du retrait | Encaissement réel attesté par writer existant, rapprochement selon rail ; aucune seconde perception d'une commande payée | Double encaissement, absence de confirmation espèces |
| D16 | Contrôle transverse : suivi commande, dossiers, documents, notifications, historique | Les lecteurs répercutent les faits persistés, identifiants cohérents, historique et justificatifs concordants | Isolation marché/relais, accès lecture seule |
| D17 | Contrôle ECO : lecture des coûts et résultats de l'expédition clôturée | Rapprocher uniquement les faits et coûts réels/justificatifs via le moteur ECO canonique ; distinguer non rapproché de zéro | Aucune écriture ECO depuis ce chantier, aucune marge simulée |

La chronologie cash doit être celle du contrat effectif du rail ; D15 est un contrôle séparé, pas une instruction d'encaisser systématiquement après retrait. D04/D12 et les variantes ne sont exécutés que si éligibles. Un scénario principal sans défaut et une branche d'exception sur une autre commande évitent de bloquer artificiellement le fil nominal.

## 4. Protocole d'assemblage Chromium

Réutiliser les helpers et fixtures des tests existants pour les preuves techniques, mais le fil intégré utilise les vraies réponses serveur et les gestes écran. Pas de mock de réponse métier pendant la certification staging. Isoler la préparation des données autorisée du scénario ; transitions métier par l'interface uniquement. Les changements de rôle s'effectuent avec des contextes authentifiés distincts ; conserver uniquement les références non secrètes. Attendre les relectures visibles (assertions d'état, jamais délai fixe). Capturer une preuve par étape et une preuve avant/après les refus critiques ; les captures ne remplacent pas les vérifications de données.

Format à renseigner : identifiant étape, rôle, marché/relais, SHA servi, référence dossier, action, réponse/état relu (sanitisés), capture, verdict, écart et lien GitHub. Les résultats techniques déjà acquis restent référencés séparément. Pour les contrôles de refus, vérifier absence d'écriture/transition, pas seulement le message.

## 5. Sortie

Verdict global uniquement après clôture des écarts bloquants, confirmation de la recette métier bout en bout, contrôles visuels distincts et vérification des rôles. Réconcilier la matrice de preuve sans altérer l'inventaire généré. Conserver les résidus explicites : manifeste de consultation non historisé, impression/scan physiques non certifiés, reprise de session après rechargement complet non projetée, parité visuelle et contrats incomplets. Ne pas déclarer la certification d'ECO à la place du chantier #5280. Aucune fusion ou bascule automatique.
