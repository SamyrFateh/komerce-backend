# STATUS — registre commun des chantiers Komerce

> Dernière vérification : **2026-11-14**, GitHub.  
> **Seul tableau de coordination actif** pour ChatGPT/GPT, Sonnet et Opus. Il remplace les journaux de tâches historiques ; il ne remplace ni le code, ni les données live, ni `AGENTS.md`, ni les cartes Feature First, ni les checks GitHub.
> La PR et ses checks font foi pour l'état du code. Un nom d'agent n'est pas une preuve d'exécution.


## Le client sait-il que sa commande est prête ? — 02/01/2027 (Claude)

**Responsable : Claude. Branche `claude/accuses-messages`, migration 535.** Le relais voit, sur chaque commande prête et dans « Client pas encore venu », ce qui est prouvé : vu dans l'application, WhatsApp reçu, lu, échoué, ou rien.
**Source :** le webhook AuthKey existant enregistre enfin l'accusé. Aucun nouvel envoi : la doctrine « suivi dans l'application » est inchangée.
**Prouvé :** PostgreSQL réel ; appel du webhook puis écran relais dans Chromium, en local. **Non prouvé :** vrais mots et vrai identifiant d'AuthKey, qui dépendent du réglage Webhook du compte.

## Signalements sur commande : attribués, datés, clos — 02/01/2027 (Claude)

**Responsable : Claude. Branche `claude/signalements`, migration 534.** Règles validées par le propriétaire le 02/01/2027, plan publié sur #5427.
**Client pas encore venu** (ex « client absent ») : au relais, boutons WhatsApp et Appeler, relances datées, clos seul à la remise ou à l'annulation. La fausse « relance programmée » a disparu.
**Vrai problème :** au responsable du marché, qui peut le confier au Hub ou au relais. « Je m'en occupe », « Confier à… », « C'est réglé » avec note. 24 h si urgent, 72 h sinon, puis alerte à la Direction.
**Écran :** un seul panneau au Relais, au Hub et dans Clients, caché s'il n'y a rien. « Signaler un problème » sur chaque commande du relais.
**Prouvé :** PostgreSQL réel ; parcours relais, Direction, Hub dans Chromium sur le vrai serveur local. **Non prouvé :** site de recette, compte responsable de marché à l'écran.
**Lot suivant :** accusés WhatsApp. AuthKey les envoie déjà à `GET /webhook/authkey-whatsapp` (statut, Log ID), qui les journalise sans les garder.

## Livraison France depuis le Hub de Dubaï — 02/01/2027 (Claude)

**Responsable : Claude. Branche `claude/livraison-france-lot1`, migration 537. Statut : lot 1 (autorisation), aucune vente.**
**Décidé par le propriétaire :** produits du Hub de Dubaï seulement, choisis au Catalogue ; le client choisit Comores ou France si éligible ; le prix change avec le rail et part de Dubaï.
**Lot 1 :** interrupteur « Livraison France » sur la fiche produit et au Catalogue, variantes excluables, éteint par défaut. Prix Comores et commandes inchangés.
**Suite :** colonne et sélection multiple au Catalogue ; tarif Dubaï → France (attendu du propriétaire), puis destination et devis. Pas de vente avant preuve de livraison et SAV France.

## Profil « Créateur » et ses ventes — 02/01/2027 (Claude)

**Responsable : Claude. Statut : doctrine arrêtée après revue GPT (#5427), un point ouvert, lot 1 en cours. Périmètre : brouillons de fiche, profil créateur.**
**Validé par le propriétaire :**
- Créateurs extérieurs : leurs fiches, leurs fournisseurs autorisés et leurs ventes seulement ; fiche canonique et Atelier existants ; circuit de commande inchangé.
- Visa au premier produit de chaque nouveau fournisseur (Direction pour le Hub, responsable de marché pour le local), puis publication directe, pour ce profil seulement.
- Une seule vue « Mes ventes » : gain par ligne, totaux dérivés (en attente, à verser, payé) ; aucune donnée client.
- Gain : pourcentage selon accord, prix de vente hors transport et douane. Une promo financée par Komerce ne le diminue pas.
- Droit acquis à la remise payée ; versement après le délai de retour applicable et sans litige bloquant.

**Règles techniques retenues de la revue GPT :**
- Bénéficiaire, accord, taux, base, devise et arrondi figés à la création de la ligne, par l'écrivain canonique de la commande. Gains projetés des faits natifs ; pas de wallet, second writer ni second registre.
- Profil à capacités explicites sur l'identité existante, cloisonnement serveur. Part créateur dans le plancher de prix du moteur, aucune promo à perte.
- Fournisseur : référentiel Komerce partagé, pas de fusion automatique ; au départ, reprise des fiches et gains figés conservés.
- Lots : 1) profil, fiche, visa, sans vente rémunérée activée ; 2) accord, gel, « Mes ventes » ; 3) versements avec preuve via la finance, après avis comptable.

**Ouvert (propriétaire) :** gains sur les nouvelles ventes après le départ d’un créateur.
**Lot 1, tranche 1 (branche `claude/createur-lot1`, pre-commit allégé en PR séparée) :** table `creator_profiles` (migration 536) ; un créateur ne voit que ses brouillons, pour son marché, sans les finir. Fermé (`CREATOR_PROFILE_ENABLED`), aucun profil attribuable.
**Fusionné :** profil (#6091), attribution par la Direction et fournisseurs du créateur (#6095). En cours (`claude/createur-visa`) : la fiche d'un créateur ne peut citer que son fournisseur.
**Visa (`claude/createur-qualification`, migration 538, non fusionné sans revue) :** qualification serveur demandée à la création depuis `draft_id`, activée à l'approbation, retrait motivé. **Reste :** l'écran n'envoie pas encore `draft_id` ; publication directe ; écran créateur ; photo fournisseur ; classer la table dans `golden-staging-clean-policy.json` quand le dump la contiendra.

## Hub : vente sans fournisseur bloquée, Kanban en haut — 02/01/2027 (Claude)

**Responsable : Claude.** PR #6087 **fusionnée** (`82219815`) : un article importé sans vrai fournisseur n'est plus affiché, commandé ni payé en boutique (stock local et offres locales approuvées conservés). Limites et résultats sur #5427.
PR #6092 **fusionnée** : le Kanban suit directement les onglets.
PR #6093 **fusionnée** (certification Hub V1, étape 4). PR #6096 **fusionnée** : Kanban au-dessus des onglets, toujours visible ; la liste de l'onglet suit.
**Certification Hub V1 :** l'étape 4 attendait à tort le refus de l'admin sur le site de recette (décision du 31/12 : il y tient tous les postes) — corrigé. **02/01 (Claude, branche `claude/recette-kombox`) :** étapes 9 à 13 réécrites sur les KOMBOX (étiquette article, scans de départ) ; 13/13 sur base locale, pas encore rejoué sur staging. Images « achats » de la recette guidée refaites sur l'écran Hub actuel ; textes inchangés.

## Hub : compteurs cohérents et incident sans fournisseur — 02/01/2027 (Claude)

**Responsable : Claude. Branche `claude/hub-fournisseur-obligatoire`.** Kanban du responsable en haut de « À faire » (une colonne par étape), liste à traiter dessous ; article payé sans fournisseur affiché en incident. Règle de vente « pas d'importé sans fournisseur » : fusionnée (#6087). Cartes : variante B choisie par le propriétaire (fond blanc, pastille pays, barre verte / orange après 2 jours ou retard / rouge incident) — branche `claude/hub-kanban-court`, PR #6084. **02/01, 12:41 — GO GPT** (commentaire 8306011149) : recensement staging en lecture seule avant tout correctif, aucune activation sans preuve. Branche `claude/fournisseur-reel-recensement` : audit étendu (`scripts/recette/audit-sku-supplier-link.js`). **Prochaine action :** Work/GPT le joue sur staging ; puis correctif par Claude. **02/01 13h — recensement staging joué** (lecture seule, données de test : 0 touché). Correctif « pas de vente importée sans vrai fournisseur » sur `claude/vente-fournisseur-reel` (affichage, commande, paiement ; stock local et offres approuvées préservés). Limite à revoir par GPT : l’offre locale est acceptée sans contrôle de marché, comme avant.

## Hub : libellés « ordres d'achat » — 02/01/2027 (Claude)

**Responsable : Claude. Branche `claude/hub-libelles`.** Onglets « À faire (n) / Ordres d'achat (n) / Historique » ; « Commandes au Hub » retiré de la vue du responsable (doublon du menu Commandes) ; « commande » réservé au client.

## Hub : un bandeau d'étapes lisible — 02/01/2027 (Claude)

**Responsable : Claude. Branche `claude/hub-bandeau`.** Remarque du propriétaire : le statut des fenêtres achat et commande n'était pas compréhensible.
**Fait :** même bandeau d'étapes sur les deux fenêtres, une phrase (quoi, qui agit), bouton « Aller commander » ; les six cases techniques retirées ; un incident de réception (agents) apparaît sur l'achat touché, distinct d'un retard de livraison (responsable Hub, relance prête). Seuil de retard : 2 jours après envoi, à confirmer.

## Hub : tout ce qu'il faut pour commander — 02/01/2027 (Claude)

**Responsable : Claude. Branche `claude/hub-fiche-commande`.** Priorité du propriétaire : la gestion du Hub.
**Fait :** la fenêtre « Commander » donne contact, message prêt (WhatsApp, appel, copie), photo de la fiche et preuve déjà validée ; onglets renommés (À faire / Tous les achats / Commandes au Hub), chiffres nommés et une phrase par onglet ; couverture des factures Hub en français.
**Manque (données absentes) :** adresse de livraison du Hub, date limite d'achat.
**Suite :** ramener changement de fournisseur et retrait de ligne dans le Hub puis fermer l'ancien écran « Achats fournisseurs » ; puis l'automatique (l'écran Hub prépare toujours en manuel).

## Demandes clientes : proposition au client (lot 3) — 02/01/2027 (Claude)

**Responsable : Claude. Branche `claude/proposition-cliente`, migration 531.** Carte blanche du propriétaire (02/01).
**Fait :** prix borné par le moteur (à perte refusé, prix bas à assumer), 5 jours ouvrés, pièce de sécurité avec professionnel et preuve, réponse oui/non dans la conversation, coût jamais montré au client. **Interrupteur par pays, éteint par défaut**, réservé à la Direction (demande › Plus).
**Corrigé au passage :** le poste « Demandes clientes » n'était atteignable que depuis l'ancien back-office ; il est dans Commandes › Clients.
**Prouvé :** PostgreSQL réel et parcours Chromium agent puis client, en local. **Non prouvé :** site de recette, vrai fournisseur.
**Suite (Claude) :** lot 4 passage en commande, promo datée, série limitée, puis scan complet et recette guidée.

## Recette guidée : nouveaux parcours

- Responsable : Opus. Trois missions ajoutées (kit, promo datée, demande cliente). PR #6064, #6067, #6069 fusionnées.
- Avant la recette manuelle, par pays : activer les propositions, la commande en ligne et les promos (éteintes par défaut).
- Séries limitées : le plafond de vente par taille existe déjà, rien de développé.

## Commande sur proposition acceptée (lot 4)

- Responsable : Opus. Interrupteur `client_ordering` par pays, éteint par défaut.
- Après l'accord : fiche réservée à la demande (jamais en boutique), commande en paiement au relais, une seule fois, jamais au-dessus du prix accepté.
- **Fournisseur et SKU (02/01, branche `claude/proposition-fournisseur-sku`)** : après l'accord, la Direction « Valide le fournisseur » (fournisseur local ou WhatsApp, prix d'achat, photo de preuve). La fiche porte alors son SKU, le fournisseur qualifié et l'offre approuvée ; la commande du client n'est possible qu'ensuite, et l'achat suit le circuit normal. Devise d'achat XAF acceptée.
- Prouvé en local (accord, validation, commande, encaissement, ligne d'achat au bon fournisseur et SKU). Non prouvé : site de recette, vrai fournisseur.

## Promo datée — 02/01/2027 (Claude)

**Responsable : Claude. Branche `claude/promo-datee`, migration 532.** Prix barré par pays avec début et fin, réglé dans la fiche d'un produit en vente. Jamais sous le coût variable, prix bas à confirmer. **Interrupteur `dated_promo` éteint par défaut.** Prouvé en local dans Chromium (atelier puis boutique). Non prouvé : site de recette.

## Petites demandes du propriétaire — tenue à jour à chaque nouvelle demande

| Demande | Statut au 01/01/2027 |
|---|---|
| KMF aux Comores seulement ; XAF au Cameroun et au Congo | En cours (entrée ci-dessous) |
| Total des commandes payées bloquées, par marché | Fait : Pilotage, par marché (branche `claude/bloquees-par-marche`) |
| Preuve que les messages du relais arrivent au client | En cours (branche `claude/accuses-messages`) |
| Demandes d'assistance : statut, échéance, affectation | En cours (branche `claude/signalements`) |
| Onglets compacts | En cours (#6042) |
| Kits | En cours (#5427, branche `opus/kits`) |
| Promo datée et séries limitées | Décrites dans #5427, sans PR |
| Autorisation d'un test PayPal pour la recette client KM | Attend le propriétaire |
| Sauvegarde de la base (offre Railway) | Attend le propriétaire |
| Brouillon de fiche produit, page « Mon Komerce », alerte achat bloqué à 96 h, commentaires Hub | Fait |

## Devise par marché : plus de KMF hors Comores — 01/01/2027 (Claude)

**Responsable** : Claude. Branche `claude/devise-par-marche`. Périmètre : affichage boutique et libellé de devise de la fiche client.
**Règle (propriétaire)** : KMF aux Comores seulement, XAF au Cameroun et au Congo. Les noms internes `*_kmf` et la base de calcul du moteur ne changent pas.
**Fait** : panier réduit, rail « Près de vous », Mon Komerce (crédit, documents, choix de devise), aucun montant tant que les taux ne sont pas chargés, fiche client 360.
**Lot 2 (relais)** : encaissements et remises en monnaie locale (`/api/cash/collections` et `/deposits`).
**Lot 3 (Finance)** : factures en monnaie locale ; le reste de l'écran marché l'était déjà.
**Lot 4 (Comptabilité)** : Journal › Rapprochements et le signal associé affichent les montants en monnaie locale (verdict inchangé, calculé sur la base) — écart trouvé au contrôle Chromium. Vérifiés sans autre KMF hors Comores : boutique staging CM/CG, Pilotage, Finance, relais, pièces et garde des espèces (copie locale).
**Lot 5** : rapport des remboursements finalisés en monnaie du marché.
**Lot 6 (branche `claude/kmf-restes`)** : gestes de correction centraux (pertes, contre-passations, factures internes Hub, refacturation), Atelier économique, garde des espèces, mention PSP, et messages clients ou relais (SMS de paiement au relais, reçu de retrait, étiquette colis, annulation, backorder, invendus, confirmations d'encaissement). Vérifié par la suite unitaire complète et un balayage Chromium des 21 écrans d'un marché XAF.
**Reste** : la liste « Monnaie » du prix d'achat fournisseur (Catalogue) propose AED, EUR, USD, KMF, PLN et pas XAF (devise d'achat, filière fournisseur : décision et changement séparés) ; anciens documents émis sans montant natif, laissés tels quels.

## Stripe et PayPal au Cameroun et au Congo — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/paiement-en-ligne-marches`.** Décision du propriétaire le 01/01/2027 : les pays paient par Stripe et PayPal comme les Comores.
**Livré :** migration 528 (autorisation CM et CG, mêmes comptes marchands Komerce que KM ; DJ reste à décider à son ouverture). Carte fermée partout, même aux Comores : Railway nomme la clé `STRIPE_PUBLIC_KEY`, le code exigeait `STRIPE_PUBLISHABLE_KEY` ; les deux noms sont lus. Le client de recette guidée peut payer en ligne, sur staging et avec un prestataire en mode test seulement.
**N26a, essai 1 (run 53182152433, KM-EX01-C8N4X00) :** paiement par carte PASS ; arrêt à l'achat. L'écran n'accordait l'achat simulé qu'aux commandes en espèces, alors que le serveur accepte toute commande de recette. Aligné (branche `claude/n26a-achat-carte`) ; l'annulation d'un achat reste réservée aux espèces.
**N26a : PASS sur staging, 12/12 (runs 53185916212 puis 53186974701, KM-EX01-C8N4X00).** Carte de test Stripe ; une lampe manquante au relais ; 10,15 EUR rendus sur la capture d'origine, accord du propriétaire le 01/01/2027. Oracle : une réservation, un remboursement, un reçu, aucun avoir.
**Reste NOT_PROVEN :** PayPal (paiement et remboursement), carte au Cameroun et au Congo, retrait de la seconde lampe.

## N26a : remboursement partiel par carte sur le nouvel écran — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/n26a-nouvel-ecran`.** Accord du propriétaire le 01/01/2027.
**Constat :** le graphe G6 de N26a partait d'une commande en espèces, sans manque : il ne pouvait jamais réussir. N26a se joue maintenant dans `v44-commande-complete-staging.yml`, scénario « N26a » : le propriétaire paie la commande par carte de test, le robot mène l'import, déclare une pièce manquante au relais et lit la somme. Rien ne part sans la somme approuvée en entrée.
**Oracle inchangé sur le fond :** capture d'origine, un seul remboursement, quantité et reçu. **Corrigé au passage :** la fenêtre ne se fermait pas après un remboursement par carte.
**Prochaine action :** commande de 2 articles payée par carte sur le site de recette, puis lancement. **État : PASS le 01/01/2027** (voir « Stripe et PayPal au Cameroun et au Congo »).

## Retrait des anciennes recettes de remboursement — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/retrait-recettes-remboursement`.** Accord du propriétaire le 01/01/2027. Retirés : recettes G8 et G6d, leurs préparations, configurations et trois workflows manuels ; elles pilotaient l'ancien écran ou exigeaient des remboursements désactivés. Ils restent dans l'historique Git.
**Gardés :** N26a et N27, qui font partie des 46 scénarios de certification.
**Site de recette :** les trois interrupteurs `FABLE_LOCAL_*` sont activés depuis le 01/01/2027 (accord du propriétaire).

## Demandes clientes : le poste agent (lot 2) — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/poste-agent-demandes`. Migration 530.** Maquette PC V3 validée par le propriétaire (#5427), même écran pour tous les besoins, à la place de l'ancien, dans Clients.
**Gestes :** dire si les éléments suffisent ou demander un complément ; traiter soi-même ou transmettre à un fournisseur du marché ; noter sa réponse (article, photo, coût, poids, délai, durée de l'offre, sécurité).
**Tenu en base :** une réponse notée ne se modifie plus ; coût et fournisseur ne sortent jamais vers le client ; un marché ne voit que ses fournisseurs.
**Komerce n'envoie rien au fournisseur :** l'agent copie le texte, enregistre les photos, ouvre WhatsApp, puis confirme.
**Prouvé :** PostgreSQL réel (droits, refus, isolement) ; parcours agent dans Chromium sur vraies routes et vraie base, connexion simulée. **Non prouvé :** site de recette, vrai fournisseur.
**Suite :** lot 3, proposition au client avec prix du moteur économique ; lot 4, passage en commande.
## Film « Une commande complète » refait — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/retours-simples` (#6034, qui contient #6033).** Le film montrait l'ancien achat, l'ancienne douane et l'ancien relais. Il a été refilmé sur le banc (commande mixte, Comores, données fictives) : 13 étapes, 6 minutes, chapitres recalés.
**Simplification des processus : lots terminés.** 

## Retour client au comptoir : une fiche — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/retours-simples`.** Même accord du propriétaire.
**Client présent avec l'article :** rechercher, choisir pourquoi et l'état, « J'ai repris l'article ». La demande et la reprise s'enregistrent l'une après l'autre ; si la seconde échoue, le dossier reste ouvert juste en dessous. **Sans l'article :** « Le client ne l'a pas avec lui », puis reprise plus tard.
**Disparu :** le constat de dix caractères à rédiger, la quantité quand il n'y a qu'un article.
**Inchangé :** un seul retour par article remis, article mis de côté hors vente, remboursement décidé par la direction. L'état doit être choisi, jamais supposé.
**Joué, Chromium, banc :** N25 (double reprise refusée), N26 (avoir unique).

## Espèces et règlements : une carte par geste — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/especes-simples` (#6033). Migration 526.** Même accord du propriétaire.
**Espèces :** « Je remets cette somme », « J'ai reçu et compté », « C'est juste, clôturer ». Un formulaire sur la page au lieu de quatre à cinq fenêtres du navigateur ; la monnaie est celle du marché. L'agent relais a une seule page de caisse au lieu de deux onglets.
**« Seul » :** un dépôt en banque se fait en un formulaire (somme, bordereau) ; la réception et le contrôle suivent. **Corrigé :** l'écran cachait ces deux gestes à la personne seule, alors que le réglage #6026 les autorise.
**Règlement du marché :** dû, payé, reçu. La demande du pays n'est plus une condition (migration 526) ; les codes READY/PAID et les clés ont disparu de l'écran.
**Inchangé :** la garde ne change qu'à la réception, plafonds, contrôle par une autre personne « En équipe », reprise sans double écriture, référence de paiement obligatoire, réception confirmée par le marché.
**Joué, Chromium, banc :** remise agent vers responsable, dépôt seul clôturé, règlement complet de 12 500 XAF. **PostgreSQL réel :** cycle du règlement 21/21. **À rejouer sur environnement isolé :** `tests/e2e-cash/cash-custody-multiuser.spec.js`, réaligné, non exécuté.

## Onglets sur téléphone : retour et titre sur une ligne — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/onglets-retour`.** Demande du propriétaire, capture à l'appui.
**Commandes, Partages, Favoris, Komerce :** la flèche de retour et le titre tiennent sur une ligne ; le titre ne se répète plus dessous.
**Bouton retour du téléphone :** dans Mon Komerce, « Mon compte » ramène à « Mes demandes », puis à l'écran d'avant.
**Barre unique (02/01, branche `claude/barre-unique-onglets`) :** hors boutique, retour et titre remplacent le logo et la loupe ; le panier reste.
**Nettoyage des PR (02/01, branche `claude/reprise-correctifs`) :** 20 PR périmées fermées, branches conservées ; correctifs encore utiles de #3023 et #5605 repris ici. Restent ouvertes : #2984 (Node 24) et les PR du scanner de bugs.
**Flèche de retour (02/01, branche `claude/fleche-retour`) :** vraie flèche vert foncé dans une pastille de 36 px, zone de toucher de 44 px.
**Carte des Favoris (02/01, branche `claude/carte-favoris`) :** photo carrée pleine largeur sur téléphone, grille alignée sur le texte ; boutique inchangée.
**Compteur sur les cartes :** 84 × 28 px au lieu de 92 × 34, il ne mord plus sur le prix ; zone de toucher de 44 px de haut conservée.
**Inchangé :** ordinateur. **Non prouvé :** vrai téléphone, site de recette.

## Mon Komerce sur téléphone : deux espaces — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/komerce-deux-espaces` (#6038, fusionnée).** Proposition du propriétaire.
**« Mes demandes »** s'ouvre en premier et ne montre que les demandes : en déposer une, et les dernières avec leur état. **« Mon compte »** réunit crédit, documents, profil, retrait et sécurité, aide.
**Sur ordinateur :** rien ne change, tout reste côte à côte. **Non prouvé :** vrai téléphone, site de recette.

## Page Komerce : mes demandes d'abord, le reste replié — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/page-komerce` (#6035, fusionnée).** Demande du propriétaire : pas de nouvel onglet, optimiser la page existante.
**Maintenant :** « Mes demandes » en tête (déposer, voir), le crédit en clair, puis documents, profil, retrait et sécurité repliés, et l'aide.
**Corrigé :** un crédit en XAF s'affichait « 0 KMF » ; chaque solde se lit dans sa monnaie.
**Inchangé :** onglets, bulle du conseiller, formulaires et contrôles de sécurité. **Non prouvé :** vrai téléphone, site de recette.

## Demandes clientes : montrer, envoyer, échanger (lot 1) — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/demande-cliente-photos` (#6032, fusionnée, servie sur le site de recette ; écran validé par le propriétaire).** Maquette mobile V2 validée par le propriétaire (#5427), un seul parcours pour tous les besoins, pièces auto et moto en premier usage.
**Avant :** trois étapes, choix d'un sujet, questions. **Maintenant :** un écran ; une photo suffit, six au plus, commentaire facultatif, puis la conversation, avec « Appelez-moi ».
**Corrigé :** une photo de téléphone pouvait arriver couchée, le serveur retirant son orientation. Elle est désormais redressée et réduite à 2560 px avant l'envoi.
**Prouvé :** six photos sur PostgreSQL réel, septième refusée. Écran joué dans Chromium avec réponses simulées. **Non prouvé :** vrai téléphone, site de recette.
**Suite, non commencée :** lot 2, poste agent et fournisseur ; lot 3, proposition et accord ; lot 4, passage en commande. La voie « achat sur commande à stock zéro » est désactivée dans le code (`central-hub-on-order.js`) : le lot 4 ne peut pas s'appuyer dessus.

## Comptoir relais : encaisser et recevoir sans détour — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/relais-simples` (#6031, fusionnée, servie sur le site de recette).** Même accord du propriétaire.
**Encaisser :** un bouton, « J'ai reçu et compté 15 000 XAF ». **Stock local :** un bouton, « J'ai reçu et contrôlé les 2 articles ».
**KomBox :** la scanner, scanner chaque article, « C'est reçu ». Le scan est la preuve. Un manque se déclare en clair ; sans cela, le bouton reste fermé tant qu'une pièce n'est pas scannée.
**Disparu au relais :** « Prendre en charge » / « Libérer » (encaissement, KomBox, retours), cases de confirmation, référence de preuve à inventer, « Activer le scanner » à l'ordinateur, compteur de scans toujours à zéro.
**Inchangé :** une seule personne à la fois par dossier (réservation automatique, l'autre voit qui traite), remise au client avec code et scan, ouverture d'un incident sur manque.

## Transitaire et douane : un geste à la fois — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/transit-douane-simples` (#6030, fusionnée, servie sur le site de recette).** Même accord du propriétaire (« continue tranquillement et merge tes parcours »).
**Transitaire :** recevoir (un scan par KomBox), charger (un scan par KomBox) puis noter le départ, annoncer l'arrivée. La dernière KomBox scannée fait avancer l'expédition. Au téléphone, la caméra vaut scan quand l'appareil sait lire un QR.
**Douane :** « C'est dédouané » en une fois (valeur, droits, quittance, bon à enlever) puis « C'est parti au relais ». Si le bon à enlever arrive plus tard, les droits s'enregistrent seuls.
**Disparu :** « Prendre en charge » sur ces deux postes (la réservation se prend et se rend toute seule), les justificatifs à inventer, la saisie en KMF pour un marché en XAF. Le montant saisi reste dans la trace ; le grand livre garde des KMF, convertis par l'autorité de change.
**Inchangé :** ordre des étapes, preuve par KomBox, retenue en douane, refus du serveur affichés tels quels. Le départ d'une KomBox n'est plus scanné à part : le serveur n'exige que le chargement de toutes et le départ de l'expédition.
**Joué, Chromium, banc, Cameroun :** deux commandes importées complètes (15/15), N11, N12, N17, N18. **Non prouvé :** vraie douchette, caméra d'un vrai téléphone, site de recette.

## Remboursements : une référence, un article, l'argent rendu — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/remboursements-simples` (#6029, fusionnée, servie sur le site de recette). Migration 525.** Maquette montrée le 01/01/2027, accord du propriétaire (« continue tranquillement et merge tes parcours »).
**Avant :** cinq outils, identifiants et « empreinte SHA-256 » à saisir, trois preuves à rédiger. **Maintenant :** rechercher la commande, choisir l'article, rendre l'argent par le moyen utilisé pour payer. Une seule liste, sur la page Argent et pour l'agent relais.
**Corrigé :** le remboursement en espèces n'existait qu'en KMF ; il se fait dans la monnaie du marché, au montant payé d'origine. Un article déclaré manquant par le relais restait « en route » dans l'outil de reliquat, donc sans issue.
**Inchangé :** les écritures existantes, la preuve du manquant, la caisse jamais négative, une seule sortie, l'interrupteur de chaque moyen de paiement, le PSP réservé au bac à sable.
**Prouvé, PostgreSQL réel :** espèces et Mobile Money, seul et en équipe, sommes fausses et secondes sorties refusées. **Joué, Chromium, banc :** 10 000 KMF (direction puis agent) et 15 000 XAF (direction seule).
**Non prouvé :** carte et PayPal par ce nouvel écran ; site de recette tant que les interrupteurs `FABLE_LOCAL_*` n'y sont pas confirmés.

## Réglage « Seul » ou « En équipe » par marché — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/seul-ou-equipe` (#6026, fusionnée, servie sur le site de recette). Migration 524.** Décision du propriétaire le 01/01/2027 : petite entreprise, chaque processus doit pouvoir être mené par une seule personne et rester prêt pour une équipe.
**Réglage :** page Marchés, direction seulement, historique conservé. Sans choix, « En équipe » : rien ne change.
**« Seul » lève la deuxième personne sur cinq gestes :** remboursement en espèces, remboursement Mobile Money, réception et contrôle d'un dépôt d'espèces, activation d'un compte de dépôt, remise Hub vers transitaire. Montants, preuves, soldes et ordre des étapes restent tenus en base.
**À relire :** `v_solo_operations` lit les faits ; une relecture s'ajoute, rien ne s'efface.
**Prouvé, PostgreSQL réel :** refus en équipe et passage seul pour les quatre gestes d'argent, dont la remise refusée sans détenir la somme. Remise au transitaire : test unitaire. Écran joué sur le banc, ordinateur et téléphone.
**Reste :** les écrans de remboursement et d'espèces ne profitent pas encore du mode « Seul » ; ils sont refaits dans la suite, chacun sur maquette : remboursements, transitaire et douane, relais, espèces et règlements, retours. Film « Une commande complète » à refaire une fois à la fin : il montre l'ancien achat.

## L'achat fournisseur en trois étapes — 01/01/2027 (Claude)

**Responsable : Claude. Branche `claude/achat-3-etapes` (#6025, fusionnée, servie sur le site de recette).** Le propriétaire a vécu l'enchaînement comme non naturel ; accord donné le 01/01/2027 sur maquette (« oui absolument, on rend simple »).
**Avant :** préparer, autoriser, lancer, noter l'envoi, confirmer, autoriser le règlement. **Maintenant :** « Commander » (articles, moyen, devis, un bouton), « Le fournisseur a répondu » (prérempli), « Autoriser le règlement » (montant et facture repris).
**Inchangé au serveur :** accord d'achat, lancement, envoi et règlement restent des écritures distinctes, avec auteur, date, plafond et réservation du dossier. Si « Commander » s'arrête en route, le dossier reprend où il en est.
**Joué, Chromium, banc :** deux commandes import Cameroun complètes, 15 étapes sur 15 ; refus N11 et N12 ; reprise après coupure jouée ; téléphone et ordinateur relus.
**Non prouvé :** vraie réponse fournisseur et règlement autorisés par l'administrateur sur le site de recette.
**Suite :** liste des autres parcours à alléger remise au propriétaire, rien n'est engagé avant sa décision.

## L'administrateur mène l'achat fournisseur en recette — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/admin-achats`.** Le propriétaire était bloqué en administrateur sur « Préparer l'achat » : fenêtre sans bouton ni explication. Suite de sa décision du 31/12/2026 (« l'admin doit pouvoir tout et tout faire »), limitée à `KOMERCE_ENV` staging et test : il tient l'autorisation d'achat et de règlement, sous son nom. En production, seule la délégation nominative compte.
**Écran :** sans le droit, la fenêtre dit à qui revient l'achat ; au téléphone, chaque valeur porte son nom et l'en-tête ne déborde plus.
**Fusionnée :** #6021. Suite `claude/achat-telephone` : contenu entier de la fenêtre d'achat lisible au téléphone (#6022, fusionnée).
**Réponse du fournisseur** (`claude/confirmation-achat`) : bouton toujours visible en bas de la fenêtre, un nom au-dessus de chaque champ, « Allocation » devient « Vendeur ». Règles et envoi inchangés (#6023, fusionnée). Suite `claude/champ-manquant` : un oubli ramène au champ à remplir (#6024, fusionnée).

## Lettre de zone visible à la remise — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/lettre-zone`.** Accord du propriétaire le 31/12/2026. La lettre du tri s'affiche en grand dans « Commandes prêtes » (agent, responsable, administrateur), pendant la remise du responsable et de l'administrateur, et à la réception du stock local dans le suivi des relais. Une ancienne référence n'a pas de lettre : rien n'est inventé.
**Joué, Chromium, banc :** `CM-CM01-C72WP00` remise par le responsable, code client vérifié, lettre C.

## Alertes : « En retard » branché, « Déléguées » retiré — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/alertes-retard`.** Délais fixés par le propriétaire le 31/12/2026 : critique 4 h, urgente 24 h, à surveiller 3 jours ; une information n'a pas d'échéance ; un report suspend le retard. Calcul serveur (`due_at`, `overdue`), visible par la direction et par le responsable de marché.
**Retiré :** « Déléguées », jamais branché et presque identique à « En cours », où chaque responsable est affiché.
**Non prouvé :** affichage avec une vraie alerte en retard, le banc n'en a aucune.

## Poste de l'agent relais au canon — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/poste-relais`.** Accord du propriétaire le 31/12/2026 (« Vas y modernise »). Le comptoir prend les onglets du suivi des relais (Commandes, À encaisser, À remettre) ; scanner sur une ligne ; listes et boutons communs. Prise en charge, scan, code et preuves inchangés.
**Retiré du poste :** boutons et bandeau en double, lectures financières de la direction dans « Caisse & dépôts ».
**Boutique :** le bloc « Mes retraits » (QR et code du client) n'avait aucun habillage ; il en a un.
**Fusionnée :** #6016, servie sur le site de recette.
**Joué, Chromium, banc :** deux commandes mixtes Cameroun complètes, 17 étapes sur 17, 9 formats sur 9. Images de la visite guidée refaites.

## Revue complète des écrans, boutique et back-office — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/revue-complete`.** Demande du propriétaire : parcourir tous les écrans, formulaires et gestes. Parcours Chromium de neuf profils, ordinateur et téléphone, écritures bloquées : environ 740 états photographiés, aucune erreur de page.
**Pannes corrigées :** onglet « Prestataires » de la gestion du réseau vide ; noms de l'équipe illisibles au téléphone ; dossier de douane ouvert sous la liste au téléphone ; suivi d'une commande par sa référence complète ; panier posé sur « Mon Komerce » ; « 0 XAF » affiché au visiteur.
**Présentation :** interrupteur unique à la place des cases, flèches décoratives retirées, codes techniques traduits, en-tête des postes allégé.
**Fusionnée :** #6015, servie sur le site de recette.

## L'administrateur tient les postes sur le site de recette — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/admin-gestes`.** Décision du propriétaire : l'administrateur doit pouvoir tout faire pour assurer les tests. Avec `KOMERCE_ENV` `staging` ou `test`, il encaisse, réceptionne et remet au relais, et passe les gardes d'exécution du Hub, sous son nom, sur un marché ACTIVE, avec trace `central_admin`. Production ou variable absente : rien ne change. Le code du client reste exigé.
**Joué en administrateur, Chromium, banc :** `CM-CM01-CE7Y300`, encaissement, réception locale, remise.
**Reste réservé à l'agent du relais :** contrôle d'une KomBox à l'arrivée et retours client.

## Relais vu par l'administrateur : paiements attendus — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/relais-admin`.** Constat du propriétaire : une commande neuve à payer au relais n'apparaissait pas dans Relais pour l'administrateur (liste limitée aux commandes expédiées ; relecture des paiements réservée au responsable de marché). L'administrateur la voit maintenant dans « À encaisser », en lecture : l'encaissement reste au relais ou au responsable. Vérifié en Chromium sur le banc.

## Lien d'activation sans expiration sur le site de recette — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/lien-sans-expiration`. Confirmé par le propriétaire le 31/12/2026.** Avec `KOMERCE_ENV=staging`, un lien d'activation reste bon jusqu'à son utilisation, y compris ceux déjà envoyés et non remplacés. Usage unique, annulation par un nouveau lien ou un accès retiré : inchangés. Production (24 h) et mot de passe oublié (30 min) : inchangés. Vérifié sur la base d'essai, transactions annulées.
## Audit « encaisser le premier vrai client » — 31/12/2026 (Opus)

- **Question :** qu'est-ce qui empêche d'encaisser le premier vrai client, dans quel pays, et qui le prouve ? Cadre et inventaire (28 processus) publiés sur #5427. Lecture seule, aucune production.
- **Constat :** mécanique interne largement prouvée ; aucun processus prouvé avec un prestataire réel ou une personne réelle dans les preuves lues.
- **Défauts à confirmer :** facture sans vendeur légal par pays ; QR des étiquettes vers `komerce.km` ; aucune sauvegarde planifiée ; Sentry prévu mais non installé ; certification de nuit rouge le 31/12.
- **Responsable :** Opus. Prochaine action : contre-lecture de GPT, qualification de la nuit rouge, puis argent et exploitation. Le propriétaire a choisi : ouverture KM, CG et CM ensemble ; vendeurs « Komerce Congo » (CG) et « Komerce Cameroun » (CM), immatriculation à fournir. Reste à choisir : moyens de paiement.
- **Textes par pays (#6011) :** fusionné ; certification de nuit rejouée, 37/37.
- **Facture par pays (Opus, PR en cours) :** vendeur du marché figé à l'émission, mentions manquantes signalées ; total des espèces en XAF hors Comores ; articles de nouveau listés dans le PDF. Prix des lignes en XAF gardés par la commande, wallet facturé à son montant exact (il affichait 0). Fusionné (#6013), en ligne. Reste : identités légales à fournir.
- **Devis par pays (Opus, #6020 fusionnée, en ligne) :** le PDF affichait des KMF au Cameroun et au Congo ; il reprend le prix exact du marché, comme l'écran.
- **Kits autour d'un article (Opus, PR en cours, branche `opus/kits`) :** décision du propriétaire du 01/01/2027 : on part d'un article et Komerce propose l'assemblage ; le client ajoute et enlève librement, rien n'est figé. Livré : onglet « Kits » de l'Atelier (Direction et responsables, mise en vente par pays), bloc dans la fiche produit, ajout au panier en une fois. Un kit composé porte son nom ; « Souvent achetés ensemble » n'apparaît que pour de vrais achats (trois commandes au moins dans le pays). Chaque article garde son prix : commande, stock, Hub et remboursements inchangés. Migration 529. Même PR : Atelier refait à la demande du propriétaire (« on sait mieux faire ») : étapes En cours → À valider → Prix à fixer et produits en photo, à la place des trois colonnes ; marchés de test masqués. Corrigé aussi après la première vraie création (KPR-000275) : rayon choisi perdu quand la douane est reconnue dès l'import, description tronquée à la relecture, Hub proposé à tort comme vendeur. **Ensuite, prioritaire : parcours en un seul écran pour qui a tous les droits (créer, valider, prix, mise en vente)**, puis : classer les trois tables dans le nettoyage du staging après mise à jour du schéma ; vitrine des kits à l'accueil ; prix réduit de kit ; promo datée.
- **Atelier produits, lot 2 (Opus, fusionné, #6043, branche `opus/atelier-tableau`) :** demandé par le propriétaire le 01/01/2027. L'entrée « Catalogue » du menu devient « Atelier produits » et s'ouvre sur un tableau En cours → À valider → Mise en vente, pour la Direction (Hub et pays réunis) et le responsable de marché ; un geste par carte, retour au tableau ; fiche inchangée, aucun nouveau droit. Les deux tables des brouillons sont classées dans le nettoyage du staging. Hors lot : poste Hub inchangé. **Suite demandée par le propriétaire : offres et packs créés dans l'Atelier sur le même modèle** ; proposition à publier en revue sur #5427 avant tout code.
- **Atelier produits, lot 1 (Opus, fusionné, #6036) :** décision du propriétaire du 01/01/2027 : la fiche actuelle est gardée ; un seul module pour tous ceux qui peuvent créer ; Hub ou Local se choisit à la publication. Livré : brouillon incomplet sur le serveur, partagé selon la sortie ; « Publier par » ; transmission à l'équipe habilitée. Décision du propriétaire du 01/01/2027 : la Direction peut finir seule un produit local (fournisseurs du pays, réception du stock local), rôle relu en base et auteur tracé ; les droits des responsables ne changent pas. Après mise en ligne : classer `product_sheet_drafts` et `product_sheet_draft_files` dans `golden-staging-clean-policy.json` avec le rafraîchissement du schéma. Lot 2 : entrée de menu et tableau En cours, À valider, Mise en vente.
- **Variantes et brouillons de la fiche produit (Opus, #6027 fusionnée, en ligne, branche `opus/variantes-simples`) :** saisie gardée en continu dans le navigateur et reprise en entier ; brouillon toujours proposé ; un refus s'affiche près du bouton (il était caché dans l'onglet Photos) ; couleurs ou modèles, et tailles disponibles pour chacun ; liste tapée ou collée ; photos rattachées ou communes ; 30 photos et 60 variantes au plus ; fichier vidéo déposé dès la création, à regarder avant validation. Pas de personnalisation client dans ce lot.
- **Sauvegarde :** refusée par Railway, l'espace n'est pas sur l'offre Pro. Décision du propriétaire attendue.

## Lien d'activation : messages justes — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/lien-activation`.** Une page d'activation rechargée annonçait « lien invalide » alors que le lien restait bon. Elle demande maintenant de rouvrir le lien reçu, distingue une panne passagère d'un lien déjà utilisé, et propose « Se connecter ». La durée du lien (24 h) ne change pas ici.
## « Ma recette » : ordinateur seulement, attente du Hub explicite — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/recette-ordinateur`.** Décision du propriétaire : la recette se joue sur ordinateur. Sous 900 px, la page l'explique et aucune mission ne s'ouvre ; l'entrée est retirée du menu du téléphone. Étapes menées par le Hub ou le transitaire : la mission dit qui doit agir et propose « Plus tard ».
**Congo, gestes réels sur le banc :** commande locale `CG-CG01-B98YZ00`, 19 missions sur 19, responsable seul. Commande importée `CG-CG01-B2SQ700` : attente du Hub affichée et remise à plus tard.
**Constat sur komerce.co :** Cameroun et Congo ont chacun un relais et les six mêmes produits, tous importés. Une commande de partenaire attend donc le Hub.

## « Ma recette » jouée en gestes réels — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/recette-jouee`.** Banc d'essai, Chromium, version servie `1b7579d9`.
- Commande mixte Cameroun `CM-CM01-CD83E00` : 17 étapes sur 17, par chaque métier.
- Responsable Cameroun, 24 missions : publication, prix, retrait et remise en vente vérifiés dans la boutique ; alerte, litige et invendu sans objet au Cameroun.
- Responsable seul sur `CM-CM01-C3V2M00` (stock local) : encaissement, réception, remise avec le code du client.
- Litige traité aux Comores.
**Corrigé :** message au comptoir quand une offre fournisseur n'est plus garantie (dit de ne pas encaisser et qui appeler) ; double point du relevé ; hauteur de trois commandes tactiles.
**NON PROUVÉ :** alerte et invendu réels ; personne réelle, téléphone et matériel réels sur komerce.co.

## Back-office sur téléphone — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/telephone-net`.** Revue des 21 menus du responsable en 390 × 844 sur le banc d'essai : aucune erreur, aucun débordement. Corrigé : « Ma recette » et « Commande 360° » manquaient au menu du téléphone ; liste des commandes collée au bord et sur fond sable ; en-tête sur deux lignes (la déconnexion passe en bas du menu) ; pays coupé de son drapeau dans les fiches ; onglets de l'Atelier économique.
**NON PROUVÉ :** téléphone réel.

## Revue de tous les écrans — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/atelier-net`.** Parcours automatique en Chromium sur le banc d'essai, écritures bloquées : responsables Cameroun et Comores (21 menus, leurs onglets), agent relais, agent et directeur Hub, transitaire, pages de connexion. Aucune erreur JavaScript, aucun refus serveur.
**Défauts corrigés :** « Refacturation marchés » n'affichait jamais le relevé (hôte de montage absent) ; litiges clients refaits en liste avec traitement sous la ligne ; Finance, Ventes et Chaîne opérationnelle proposent le marché au lieu d'annoncer un refus quand plusieurs marchés sont suivis ; menu qui passait sous les choix de l'en-tête ; onglet « Exploitation » mort et bouton d'activité coupé retirés ; état brut `NOT_RECONCILED` traduit ; boutons de retenue douanière.
**NON PROUVÉ :** les mêmes gestes par un vrai responsable sur komerce.co ; téléphone réel ; douchette, imprimante, écran mural.

## Offre locale refaite — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/offre-locale`.** Écran signalé par le propriétaire (liste à puces, boutons collés au texte). Deux listes : stock local, offres de prestataires ; recherche au-delà de dix lignes ; formulaire ouvert à la demande. Mêmes routes, mêmes droits. Robots de recette locaux adaptés. Film : l'étape Douane ne commence plus sur cet écran.
**« Ma recette » jouée en entier** par le compte responsable KM sur le banc d'essai : 24 missions, toutes ouvertes sans refus ; les étapes de la commande KM-RM01-JSF6600 constatées par le serveur.
**À discuter :** « Offre locale » se trouve dans Argent › Atelier économique ; sa place naturelle serait Produits.

## Film de la commande refait — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/film-commande`.** Le film de « Ma recette » montre la boutique actuelle (notification et ajout discrets, checkout mangue) ; 14 étapes, 17 contrôles métier sur 17 réussis pendant le tournage, banc d'essai, données fictives. La confirmation d'ajout ne peut plus passer sur le bouton final du checkout.

## Checkout : accents mangue — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/checkout-accents`.** Demandé par le propriétaire. La mangue désigne ce qui attend le client : relais à choisir, moyen de paiement retenu, bouton final. Bouton final identique sur mobile et ordinateur, à texte sombre (il pouvait s'afficher en blanc sur jaune). « Choisissez votre relais » ne reste plus affiché après le choix ; intitulé court « Choisir un relais », plus de texte coupé.
**Preuve :** tests boutique, captures 390 et 1440 avant et après choix du relais ; téléphone réel : NOT_PROVEN.

## Anciens guides V43 retirés — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/retrait-anciens-guides`.** Validé par le propriétaire : « Ma recette » et la visite guidée les remplacent, plus aucun écran n'y menait. Retirés : parcours, apprentissage, observations et bilans de `records-read.js` (1 407 → 331 lignes), entrées ciblées `recette=G06…G12` des postes, lecteur et route `checkout-observation`, feuille de style, contrôle staging `guided_recipe`. Les listes Commandes et Clients, et tous les postes, sont inchangés.
**Reste :** l'audit local `audit-guide` (outillage Windows du propriétaire) vise ces écrans disparus ; il est laissé en place et sera à retirer avec lui.

## Boutique : messages discrets — 31/12/2026 (Claude)

**Responsable : Claude. Branche `claude/boutique-messages`.** Validé par le propriétaire. La notification client devient une ligne mangue claire sous le hero, dans la page (elle ne recouvre plus rien), réservée à ce qui attend le client ; les simples nouvelles deviennent une pastille sur « Commandes ». Ajout au panier : halo mangue bref et compteur, sans bandeau vert ni particules ; l'ajout reste annoncé aux lecteurs d'écran. Depuis la fiche, confirmation courte en bas. Les erreurs restent en haut.
**Preuve :** tests unitaires boutique, captures 1440 et 390 sur banc d'essai ; téléphone réel : NOT_PROVEN.

## Suivi des relais refait — 31/12/2026 (Claude)

**Responsable : Claude. PR #5993.** Demandé par le propriétaire (défilement confus, onglets inutiles). Côté responsable et administration : trois onglets, À encaisser, À réceptionner, À remettre ; le geste délégué se fait sur la ligne, plus de case à cocher ni de panneau séparé ; « Accueil & information » (doublon) et « Historique » (vide) retirés. Mêmes routes et mêmes gardes serveur. Poste de l'agent : réception en liste, retours et historique dans la présentation commune.
**Preuve :** tests unitaires et navigateur ; staging avec un vrai compte : NOT_PROVEN.
**« Ma recette » commence par une commande en boutique** : la personne la passe, indique sa référence, puis la suit jusqu'à la remise ; chaque étape affiche ce que le serveur constate, les étapes sans objet (stock local / import) s'écartent seules. 24 missions, 5 chapitres.
**Film d'une commande complète** (9 min, 14 étapes, données fictives) : bouton « Voir une commande complète » dans « Ma recette », et « Voir ce geste en film » sur chaque mission concernée. Poste du relais : la commande locale à recevoir et le contrôle ouvert passent en tête.
**Suite :** retirer le code des anciens guides V43.

## Un seul habillage pour tous les écrans du personnel — 30/12/2026 (Claude)

**Responsable : Claude.** Signalé par le propriétaire sur l'Entrepôt (bandeau noir, hors menu). Poste de scan, Entrepôt et écran mural : même menu que le back-office (`mountShell` partagé), mêmes couleurs, titres et onglets ; un simple agent n'y voit que ses écrans.
Alignés aussi : connexion, mot de passe oublié / nouveau / activation (protection stricte des pages à jeton conservée), scanner, relais mobile, remboursements, SAV, « Marché indisponible ».
Ateliers et anciennes pages ouverts seuls à leur adresse nue (prix, catalogue, comptabilité, finance, documentation, invendus) : ils rejoignent `/admin`. Expéditions, Hub Live et Relais Live gardent leur ancienne page isolée : les recettes de certification s'en servent.
Boutique : menu des rubriques resserré sur téléphone (56 → 46 px).
**Suite :** voir « Ma recette » ci-dessous.

## Ma recette : la recette guidée des responsables de marché — 30/12/2026 (Claude)

**Responsable : Claude.** Remplace le panneau « Jouer ma recette » et les quatre liens « Postes et métiers / Dérouler… » du menu (accord propriétaire du 30/12). 19 missions en 5 chapitres, dans la page de la visite guidée (`commande-360.html?recette=1`, `bridge/manager-recipe.js`) : photo de l'écran, relevé serveur avant / après, constat depuis l'écran natif, bilan à envoyer. Aucune écriture serveur.
**Visibilité :** ouverte à tous les responsables de marché (décision propriétaire du 30/12) ; la commande de recette et les commandes simulées restent réservées à la direction et aux comptes de recette.
**Prochaine action :** retirer le code des anciens guides V43 (`records-read.js`, entrées G01, G11, G12), puis photos détourées KPR-000258, 259, 265.

## Prix d'un produit en vente dans la fiche ; preuves des 44 scénarios — 30/12/2026 (Claude)

Responsable : Claude. Périmètre : `to-validate.js`, liste `price_state=decided`, `transaction-forms.css`, pilote local.

- Onglet « En vente » : prix changé, produit retiré ou remis en vente depuis la fiche universelle. L'ancienne fenêtre « Décider les prix pays » n'apparaît plus en V44 ; elle reste dans la V43 seule.
- Défaut corrigé : « Retenues en douane » invisible depuis #5981, trouvé par N18.
- Staging, par gestes : commande complète Cameroun CM-EX01-BA3X800 (run 52821925274) et Congo CG-EX01-BW3R700 (run 52823541845), 14 étapes sur 14, achat fournisseur simulé.
- Preuves serveur : 151 tests PostgreSQL verts sur base neuve.
- Staging après fusion de #5984 : commande complète Comores KM-EX01-BS3Y200 (run 52833039029), 14 étapes sur 14.
- 44 scénarios (marché KM, sans M04 et M05) : 31 joués à l'écran sur le banc local (M01, M02, M03, M06, N01-N04, N06-N09, N11, N12, N17-N21, N23-N30, N32, N35, N37, N39), 13 prouvés côté serveur sur base neuve (N05, N10, N13-N16, N22, N31, N33, N34, N36, N38, N40). 176 tests PostgreSQL verts. Cette ligne remplace le relevé du 26/12.
- Limites : fournisseur, paiement et transport simulés ; cas particuliers non joués sur staging ; N13 et N40 bloqués à l'écran par la garde du mode recette ; matériel réel non essayé.
- Prochaine action : douchette, imprimante et balance réelles ; convergence des anciens guides, accord du propriétaire requis.

## Visite guidée remise à neuf — 30/12/2026 (Claude)

Responsable : Claude. Périmètre : `commande-360`, `guided-journey`, liste « À publier », pilote local.

- Visite en images sans commande, étapes toujours visibles, 31 images des écrans actuels.
- Défaut corrigé : « À publier » restait blanc au-delà de 100 produits (le serveur pagine par `price_page`, l'écran demandait `offset`).
- Banc local : parcours mixte Cameroun, 17 étapes sur 17, deux fois, par clics et scans. Ce n'est pas une certification ; staging par gestes non joué.
- Reste : anciens guides (« Jouer ma recette », recette guidée V43) à faire converger, accord du propriétaire requis.

## Boutique : passe visuelle — 30/12/2026 (Claude)

Responsable : Claude. Périmètre : styles de la boutique uniquement.

- Téléphone : icônes de rayon entières (elles étaient coupées en bas), logo entier sur les sous-pages.
- Ordinateur : la fiche ne laisse plus voir un bord de la photo suivante ; « Composition » a le même cadre que « Détails du produit » ; « Mon Komerce » prend toute la largeur.
- Menu des catégories (accord du propriétaire) : noms entiers, rubrique ou rayon sans produit en vente masqué et rétabli dès le premier produit, rubrique ouverte sur fond coloré, une seule ligne sur ordinateur, flèche retirée sur téléphone. Anciennes règles supprimées, pas de couche ajoutée.
- Vu sous Chromium avec les produits de staging (390 et 1440 px), styles corrigés servis localement. Pas une certification.
- Reste : trois photos avec un vrai décor (deux robes, combinaison dinosaure) ; « Plastic » est la donnée du fournisseur.

## Convergence canonique du back-office — 30/12/2026 (Claude)

**Responsable : Claude.** Mandat propriétaire du 30/12 : remplacer, raccorder, ne pas empiler. Branche `claude/canon-socle`. Zones réservées : `scripts/v43-front/`, `public/dashboards/v43/`, `transaction-forms.css`.

- **Reconnaissance :** 21 destinations en Direction, 19 en responsable Cameroun, 4 comptes terrain et 2 comptes de poste ouverts en Chromium authentifié local. Aucune exception JavaScript.
- **Méthode :** les sept maquettes V3 suivent la même grammaire. Elle est posée une fois dans le socle, puis chaque écran est traité pour son métier propre.
- **Lot socle :** onglets en une seule définition (`canon-navigation.css`), règles par écran supprimées ; titre et contexte en double retirés (Achats, Stock, Utilisateurs, Documents) ; Achats fournisseurs réécrit en registre sur le même service.
- **Livré avant :** fiche universelle (#5967) et Atelier V12d (#5968), servis sur le staging.
- **Vérifié :** les comptes de recette `finance` et `sourcing` n'ont pas le droit d'agir sur leur poste ; ce n'est pas un défaut.
- **Relais :** « Suivi Hub (lecture) » menait à un refus. Décision propriétaire : le relais doit savoir ce qui part bientôt. Son comptoir affiche « Bientôt en départ » (tout est au Hub), l'entrée fermée disparaît.
- **Finance (30/12) :** trois onglets canoniques en supervision (Situation, Trésorerie, Journal & rapprochement). Les huit onglets, le menu « Autres actions » et le formulaire de politique de caisse répété sont remplacés par des rubriques ; les contrôleurs d'écriture sont inchangés. Postes finance et relais conservés.
- **Caisse en monnaie du marché (30/12, `claude/caisse-devise`) :** défaut bloquant trouvé et corrigé. Le grand livre est en KMF arrondi à la commande : un relais ayant encaissé 6 655 XAF ne pouvait pas remettre 6 655 XAF, et le contrôle final demandait un montant en KMF. Les montants natifs (commande, remise, réception) font foi à la remise et à l'écran ; le grand livre KMF est inchangé. Preuves locales : 28/28 PostgreSQL réel, 22/22 recette multi-acteurs en XAF, 487 navigateur. Servi sur le staging (#5972). Non prouvé : une remise réelle sur le staging.
- **Revue complète des écrans (30/12, `claude/recette-ecrans`) :** 7 comptes, 56 écrans, 468 états ouverts (onglets, listes, fiches, formulaires), toute écriture bloquée. Pannes trouvées et corrigées : « Gérer l'équipe / le réseau / les prestataires » ne s'ouvraient pas (module commun absent) ; vue Opérations du Hub plantée dès qu'une KOMBOX est en cours ; détail d'une étape vide refusé. Dossier du marché rempli pour son responsable, Stock et Fournisseurs en deux onglets, codes et dates techniques en français. L'ancien Atelier V13 n'est plus ouvert au relais ni au Hub : un seul Atelier (V12d), comme le prévoit la politique de navigation. **Un formulaire ouvert n'est pas un formulaire prouvé** : enregistrements réels à jouer au lot suivant.
- **Fiche : Voir / Modifier (30/12, `claude/fiche-edition`) :** demande propriétaire. Une fiche validée s'ouvre sur la vraie page client en grand ; « Modifier » ouvre une saisie étroite (420 px au plus) en cinq rubriques, sans aucun dépliant. Chaque saisie se voit à droite ; toucher un élément de la page client ouvre sa rubrique ; toucher un pays montre son prix conseillé. Un contrôle manquant ouvre la rubrique où il se règle. Joué sur base locale avec de vraies écritures : enregistrer, valider, plus tard, écarter, brouillon privé. **Non prouvé :** création avec photo (stockage d'images absent en local, à jouer sur le staging).
- **Écrans au même canon et fiche sans défilement (30/12, `claude/ecrans-canon`) :** Commandes, Clients, Communications, Utilisateurs, Expéditions, Stock, Achats, Fournisseurs, Sourcing et Documents partagent une seule grammaire de registre (onglets, barre d'outils, en-tête, pastilles d'état) dans `canon-navigation.css`. Fiche : un seul bouton « Modifier / Revenir à la fiche », deux volets indépendants qui tiennent dans la fenêtre (mesuré à 1440×900, 1600×930, 1366×768), une barre d'actions pour la photo choisie, une zone de dépôt photos et vidéo. Nouveau côté serveur : `POST …/to-validate/:ref/photos`, `/video` et `/revision/video`, Direction et responsable ; produit inactif seulement, contrôle humain inchangé, fichier effacé si l'écriture échoue. CSP : `media-src` admet le stockage Komerce `ik.imagekit.io`, déjà admis pour les images. NON PROUVÉ : envoi réel vers ImageKit, à jouer sur le staging.
- **Fiche, rubriques Fournisseur et Logistique (30/12, `claude/fiche-fournisseur`) :** demande propriétaire. Mêmes blocs et même ordre pour une fiche existante, une création Hub et une création locale : Fournisseur, Achat, Références, puis Logistique et douane dans sa propre rubrique. Prérempli : dernier vendeur utilisé en premier, son téléphone, la monnaie de son dernier achat. Poids moyen et douane du rayon affichés comme une estimation, jamais comme une valeur saisie. Le prix, la quantité et le justificatif restent demandés : Komerce ne les devine pas.
- **Hub, premier lot : l'entrepôt aux agents (30/12, `claude/hub-entrepot`) :** décision propriétaire : « à partir de la réception les agents gèrent tout jusqu'à l'envoi ». Le responsable achète et règle ; tout agent Hub ouvre KomBox, voies, postes et expéditions, autorise une fermeture anticipée, décide des pièces isolées. Seul `PUT /settings` reste au responsable. « Supervision Hub » devient « Entrepôt » (`/admin/hub-entrepot`), cinq onglets au canon ; l'ancienne adresse y mène. Tout se fait au scan : scanner l'étiquette d'un carton vide ouvre sa KomBox pour la pièce en main et l'y dépose (étiquettes vierges signées, planche de 24, aucune table ajoutée) ; au poste Départ, la première KomBox scannée ouvre ou reprend l'expédition de son pays. Recette locale PostgreSQL et Chromium 32/32, jouée par deux agents sans délégation. Suite : l'écran unique du responsable (À faire, Achats, Historique), qui remplace le tableau « Achats & dossiers Hub ».
- **Habillage Komerce du back-office (30/12, `claude/passe-complete`) :** choix du propriétaire. Fond blanc, cadres et tableaux crème, vert pour l'action, corail pour l'onglet ouvert et le titre, ombre douce ; logo et police (Plus Jakarta Sans, hébergée ici) de la boutique. Une seule règle de couleur : `scripts/lib/komerce-palette.js`, servie par `komerce-palette.css` ; ne plus écrire de bleu en dur. Pays : drapeau et nom, jamais le code, règle unique `scripts/v43-front/pays.js`. Alertes : tous les pays dans une seule liste, le choix « Groupe » n'est plus perdu. Volets restants remplacés par des tableaux ou des lignes visibles (certifications, droits étendus, clôture, période, vues de l'Atelier). Bords alignés au pixel, mesurés sur 40 écrans. Non prouvé : staging.
- **Menu horizontal (30/12, `claude/menu-haut`) :** choix du propriétaire (option B). La colonne de gauche et ses volets sont supprimés. Direction et responsable de marché : sept rubriques dans l'en-tête (Accueil, Commandes, Produits, Logistique, Argent, Réseau, Réglages & aide), les entrées de la rubrique dessous. Agents, relais, transitaire, finance, sourcing : une seule ligne. Mêmes destinations et mêmes droits ; « Commerce » s'appelle « Ventes ». Le menu du téléphone suit les mêmes rubriques. Repères techniques : `data-v44-domain`, `data-v44-direction-group` (`home`, `orders`, `products`, `logistics`, `money`, `network`, `settings`).
- **Bureau du responsable Hub (30/12, `claude/hub-responsable`) :** remplace « Achats & dossiers Hub ». Onglets À faire, Achats, Suivi des commandes, Historique, Fiches produits ; un achat = un dossier, une seule action attendue. L'admin consulte, le responsable de marché ne voit que le suivi de ses commandes. Mêmes services d'achat, aucune règle nouvelle. L'ancien tableau reste à `/admin?hub=ancien` le temps de la recette staging ; les anciens scripts `g6-*` qui l'utilisent doivent passer par cette adresse. Parcours guidé et recette `c04-guided` alignés. Prouvé sur banc local au clic : préparer, autoriser, lancer, noter l'envoi, confirmer, autoriser le règlement, note, anomalie. Non prouvé : staging.
- **Version automatique des fichiers du back-office (30/12, `claude/cache-fiche`) :** défaut vu par le propriétaire : ancien code de la fiche avec la nouvelle mise en forme. Les fichiers `?v=` sont gardés un an par le navigateur et le numéro, tenu à la main, avait été oublié ; une quarantaine de fichiers étaient dans ce cas. La version est désormais celle de la mise en ligne, posée par le serveur (`middleware/versioned-asset-cache.js`). Ne plus écrire de `?v=` dans le back-office.
- **Assistant unique :** `scripts/v43-front/assistant.js`, sans écriture ni service. Prochain écran : le brancher, ne pas en créer un autre.
- **Empreintes :** `data-geste`, registre `governance/gestes-interface.json`, contrôlé par `gestes-interface.test.js`. Toute nouvelle surface y déclare ses gestes ; les nouveaux tests Chromium s'en servent pour agir et vérifient toujours ce que voit l'utilisateur.
- **Suite :** Marchés, Sourcing et fournisseurs, puis registres commerciaux. Hub, relais et transitaire gardent leurs postes dédiés.

## Fiche universelle V3g et Atelier économique V12d — 30/12/2026 (Claude)

**Responsable : Claude.** Branches `claude/fiche-v3g` puis `claude/eco-v12d`. Mandat propriétaire du 30/12. Zones réservées : `public/dashboards/v44/bridge/to-validate.js`, `transaction-forms.css`, `public/boutique/js/b-pdp-draft-preview.js`, `v43/catalog/catalog-boot.js`, puis `pricing-economic-cockpit.*`.

- **Lot fiche :** liste compacte, saisie à gauche et vraie fiche client à droite (ordinateur, mobile, taille réelle), ouverture depuis « Catalogue complet ». Le dossier technique reste un choix explicite.
- **Défauts trouvés dans le kit et corrigés :** aperçu refusé quand la boutique est construite (noms de feuilles à empreinte, cas du staging) ; fiche du responsable qui plantait (`editing` absent) ; enregistrement muet au téléphone ; photo ajoutée pendant l'optimisation perdue sans message ; phrase « : modèle présenté en photo » sans nom.
- **Non repris du kit :** simulation d'images H05, régressions sur les révisions (`::uuid`, nettoyage de recette).
- **Non prouvé :** envoi réel d'une photo et validation d'une fiche sur le staging.
- **Prochaine action :** lot Atelier, puis visa visuel du propriétaire. Production hors périmètre.

## Une fiche par produit : Direction, responsable de marché, client — 27/12/2026 (Claude)

**Responsable : Claude.** Branche `claude/fiches-simples`. Accord propriétaire du 27/12 (ergonomie des fiches validée, mise en ligne staging autorisée si tout est vert). Zone réservée : `services/catalog-to-validate.js`, `services/product-sheet-service.js`, `services/catalog-simple-sheet.js`, `public/dashboards/v44/bridge/to-validate.js`, `public/boutique/js/b-simple-facts.js`.

- **Doctrine :** un produit, une identité canonique, une fiche, plusieurs vues. Komerce prépare, l'humain complète et décide, le système contrôle.
- **Direction :** « À valider » (photos, nom, dessins, rayon en un geste) et « + Produit ». **Responsable :** « À publier » (son prix, publier ou pas dans son pays) et « + Produit local ». **Client :** trois dessins, bouton d'écoute.
- **Glossaire :** `catalog_glossary` enrichi (migration 517) : noms courts et dessins. Aucune clé IA, aucun second dictionnaire ; jamais une preuve de douane.
- **Prix :** la Direction conseille, le responsable décide. Un produit acheté sur place est chiffré en circuit local dès le départ (même conseil avant et après le comptage).
- **Stock :** la quantité annoncée par le vendeur n'est plus du stock ; seules les pièces comptées au relais se vendent, dans ce seul pays.
- **Données :** réel, estimé, calculé, manquant ou non nécessaire. Un poids estimé n'est plus écrit comme un poids réel.
- **Prochaine action :** recette sur staging, voix en langues locales, retrait des anciens formulaires sur décision du propriétaire.

## Revue GitHub, corrections retenues et robot de jeux de données — 27/12/2026 (Claude)

- **Corrigé :** achat jamais confié au fournisseur refusé à la réception Hub (#3022) ; colis partagé compté pour chaque commande dans la maturité des coûts (#3028) ; contrôle d'achat par variante exacte (#3025) ; écran Alertes du test de nuit quand un seul pays est confié.
- **Ménage GitHub :** 90 PR et 148 tickets de lancement fermés, aucune branche supprimée, scanner métier intact. **En pause sur décision du propriétaire.**
- **Jeux de données :** le robot canonique est `g13-catalogue-seed` (workflow « G13 catalogue seed »). Ne pas en créer un second.
- **Prochaine action :** produits de recette en vente, puis commande complète sur le staging.

## Boutique mobile : recette au doigt et bouton retour — 31/12/2026 (Opus)

- **Demande du propriétaire :** toute la boutique jouée, tous les gestes. Harnais Playwright existant complété (`mobile-gestures.spec.js`, 6 tailles Android, 4 iPhone), aucune écriture.
- **Défauts corrigés :** toucher un résultat de recherche n'ouvrait rien ; le retour depuis une photo agrandie fermait aussi la fiche ; le retour depuis le panier, la commande, l'aide ou un rayon pouvait quitter la boutique.
- **Règle de retour (propriétaire) :** un appui = l'écran d'avant ; on ne sort que depuis l'accueil. Autorité unique : `js/b-back.js`.
- **Favoris (propriétaire) :** pas de quantité ; « + », ou « ✓ » si le produit est déjà au panier (ouvre le panier).
- **Périmètre :** `public/boutique`. Responsable : Opus. Fusionné (#5996), en ligne sur staging. Prochaine action : essai sur son téléphone.
- **Rayon en double (propriétaire) :** sur mobile, l'icône et le nom du rayon ne sont plus répétés sous le rail, et les quatre premières cartes tiennent entières à l'écran ; le bureau ne change pas.

## Boutique mobile : onglets bloqués au défilement — 31/12/2026 (Opus)

- **Signalé par le propriétaire sur son téléphone, reproduit sur staging :** Favoris, Commandes, Partages et Komerce ne défilaient pas.
- **Causes :** `overflow-x: hidden` sur html et body faisait de body une zone de défilement vide, où `overscroll-behavior: none` arrêtait le geste (Chrome et Samsung récents ; règles de mai 2026). Sur Komerce, le rendu différé du catalogue remettait en plus la cage du pager.
- **Révélés par la correction, corrigés aussi :** en-tête transparent hors Boutique ; page qui glissait derrière la fiche et le panier.
- **Affichage :** Favoris et Commandes sans cadre dans un cadre, vide du bas retiré.
- **Périmètre :** `public/boutique`. Responsable : Opus. Fusionné (#5994), en ligne sur staging.

## Boutique blanche, achat en mangue lumineuse — 31/12/2026 (Opus)

- **Décision propriétaire (30/12, essais sur la vraie boutique) :** minimaliste, les produits sont la vedette. Règle publiée : #5427, 8237163584. Remplace le fond crème de #5944.
- **Règle :** fond blanc, texte `#17231C`, gris neutres, mangue `#FFC91F` pour acheter ou avancer dans la commande (un seul jeton, `--commerce-yellow`), produits sans cadre ni ombre, logo vert.
- **Hero :** mêmes dessins, fond vert clair passé au blanc dans les deux images.
- **Périmètre :** `public/boutique` et ses deux images de hero ; les tableaux de bord ont leurs propres jetons. Responsable : Opus. Fusionné (#5991), contrôlé sur staging, vu par le propriétaire sur son téléphone.
- **Finitions (31/12) :** haut du navigateur blanc, filet fin sous le hero, cœur aimé sans rond, « + » de 32 px plus près du prix (zone de toucher de 44 px conservée). Fusionnées (#5992).
- **Médias CJ :** mesure faite (#5427, 8103264275) ; reprise des photos en attente d'accord.

## Multimédia, étape 4 : lien de démonstration — 26/12/2026 (Opus)

- **Étape 3 (#5946) :** fusionnée, rejouée sur staging avec une vidéo d'essai. Reste une vraie vidéo AliExpress, après validation par le propriétaire.
- **Étape 4 :** lien https choisi et confirmé à la main dans le dossier Catalogue, retirable. Le client voit « Voir la démonstration du produit ↗ » dans les détails, seulement sans vidéo validée. Aucun import ne l'écrit. Migration 514, additive.
- **Périmètre :** Catalogue et `public/boutique`. Responsable : Opus. Prochaine action : mesurer les médias CJ (nouvelle lecture seule à autoriser), puis vidéo manuelle des fournisseurs locaux.

## Multimédia, étape 3 : la vidéo dans la fiche — 26/12/2026 (Opus)

- **Fait :** #5944 (fond unique) et #5943 (vidéos fournisseur, étape 2) fusionnées ; fond contrôlé sur staging, CSP vidéo active.
- **Étape 3 :** la couverture de la vidéo validée est la dernière vue de la galerie, avec ▶. Aucune lecture automatique ; quitter la vue, le produit ou la fiche arrête la lecture. Sans vidéo validée, la fiche ne change pas.
- **Corrigé au passage :** le halo blanc revenait à partir de la deuxième photo d'une fiche.
- **À prouver :** lecture d'une vraie vidéo AliExpress sur staging, après une première validation humaine.
- **Périmètre :** `public/boutique` seulement. Responsable : Opus. Prochaine action : étape 4, lien « Voir la démonstration du produit ».

## Boutique : un seul fond, photos fondues dans le décor — 26/12/2026 (Opus)

- **Demande propriétaire :** supprimer les halos blancs autour des photos, partout, et harmoniser le fond.
- **Règle :** fond crème unique (`--page-bg`) pour page, fiche, panier, en-tête, barre du bas et favoris. Le blanc reste réservé à ce qui se touche ou se remplit (boutons, champs, formulaire de commande). Le bandeau vert ne change pas.
- **Photos :** fondu CSS (`multiply`) et découpe au contour réel ; aucun fichier image modifié, aucune photo retouchée.
- **Périmètre :** `public/boutique` seulement. Responsable : Opus. Fusionné (#5944), contrôlé sur staging.
- **V2 mobile (#5931) :** fusionnée et contrôlée sur staging ; retour sur téléphone réel attendu.

## Boutique mobile : feuilleter les fiches d'une main, fiche épurée — 26/12/2026 (Opus)

**Responsable : Opus.** Branche `opus/boutique-feuilletage-mobile`. Mandat propriétaire du 26/12 (#5427, 8089898932), essai staging, tous marchés ; ordinateur inchangé. Zone réservée : `public/boutique/js/b-modal-*`, `css/modal-*`.
- **Feuilletage :** flèches de part et d'autre de la photo, sous sa médiane, immobiles d'un produit à l'autre ; compteur seul en haut ; balayage sur la photo unique et le bloc titre, jamais sur une galerie, les options ou les bords de l'écran.
- **Sans flash :** l'ancienne photo reste posée jusqu'à la suivante ; une seule fiche préparée d'avance, jamais en économie de données.
- **Épuré :** options avant la réassurance ; choix unique sur une ligne ; stock local sur une ligne ; panier près de la croix ; « ← » seulement s'il ramène à un produit.
- **Corrigé au passage :** « Déjà en stock aux Comores » s'affichait aussi au Cameroun et au Congo.
- **Preuve locale (technique) :** Chromium, fichiers de la branche et API de staging en lecture, 320, 390 et 430 px, KM, CM et CG ; 7 à 12 images vides par changement avant, 0 après ; ordinateur identique au pixel à 900 et 1440 px. Pas d'essai sur téléphone réel.
- **Statut :** #5928 fusionnée le 26/12, vérifiée sur staging (`33bbf0abf`), essayée par le propriétaire.
- **V2 après son essai (branche `opus/fiche-mobile-balayage`, maquette validée par lui le 26/12, avis GPT 8090849917) :** croix à gauche, panier à droite ; favori et partage près du prix ; flèches avec la miniature du voisin ; balayer = photos du produit, puis un geste annonce discrètement le voisin et le suivant y passe ; balayer ne change jamais la couleur ; le choix est retrouvé en revenant sur la fiche ; « Photo illustrative » quand la photo ne prouve pas la couleur ; tirer vers le bas ferme, seulement en haut de fiche.
- **Preuve locale V2 (technique) :** Chromium tactile à 320, 390 et 430 px sur l'API de staging en lecture ; ordinateur identique au pixel à 900 et 1440 px. Pas d'essai sur téléphone réel.
- **Prochaine action :** déploiement staging, puis essai du propriétaire. Aucune promotion en production.

## Multimédia fournisseur : photos au Tri, puis vidéos — 26/12/2026 (Opus)

**Responsable : Opus.** Accord du propriétaire le 26/12 : exploiter tout le contenu multimédia fourni par le sourcing, sans référentiel parallèle. Plan : #5427, 8097319981. Une PR par étape.
- **Étape 1 (branche `opus/hub-tri-photos-variante`) :** au poste Tri, les photos actives de la variante attendue défilent toutes les 3 s dans le même cadre ; produit à variante unique, toutes ses photos ; sinon photo générale annoncée « vérifier la variante ». Aucun geste ajouté, D1–D7 inchangées. Import CJ : une photo partagée reste rattachée à chaque variante (effet au prochain import).
- **Preuve locale (technique) :** 24 tests PostgreSQL du poste, essai Chromium du défilement à 1280 et 600 px sur données simulées.
- **Statut étape 1 :** #5941 fusionnée le 26/12, servie sur staging. Pas encore vue avec un vrai colis.
- **Mesure (lecture seule, branche `audit/multimedia-readonly`, non fusionnée) :** 6 candidats AliExpress sur 19 ont une vidéo approuvée, avec adresse et couverture. CJ non mesuré : la sélection n'a remonté que des produits de test.
- **Étape 2 (branche `opus/multimedia-videos-fournisseur`, migration 513) :** vidéo portée par `catalog_media`, jamais active comme image ; contrat V2 `video` ; AliExpress et JSON (`PROMOTE_IF_QUALIFIED`) ; reprise des produits déjà importés ; validation humaine dans le dossier Catalogue. Rien n'est lisible par le client sans validation, et une vidéo écartée ne retient jamais le produit.
- **Étapes suivantes :** lecture dans la fiche (étape 3) ; vidéos et photos CJ après mesure ; ajout manuel pour un fournisseur local. Staging seulement.

## Hub : postes agents Tri, Fermeture, Départ — 26/12/2026 (Claude)

**Responsable : Claude (Opus).** Branche `sonnet/v44-hub-postes-agents`. Décisions propriétaire du 25/12 (#5427). Zone réservée : `services/hub-station-*`, `services/hub-dispatch-station.js`, `routes/hub-station.js`, `public/hub/scan-first/`, migration 512.
- **Livré :** postes Fermeture et Départ sur les services canoniques, activité portée par le poste, poids facultatif en maritime, « Kanban Hub » remplacé par le mural, agent Hub dirigé vers son poste, ouverture de KomBox et d'expédition par le responsable.
- **Corrigé (recette staging du 26/12, 36 PASS, 2 FAIL) :** réglages verrouillés dès qu'un poste avait servi ; ancien Kanban encore ouvert par le menu ; base reconstruite sans ligne de réglages ; tables non déclarées dans la carte logistique.
- **Preuve locale (technique) :** 21 tests PostgreSQL, 47 contrôles Chromium, guide de 39 gestes joué intégralement.
- **Prochaine action :** fusion, puis workflow « Hub Scan First recette Chromium (staging) », puis recette guidée du propriétaire et des partenaires.

## Back-office : audit complet, écrans puis serveur — 26/12/2026 (Claude)

**Responsable : Claude.** Branche `claude/backoffice-audit-ecrans`, puis une PR serveur. Mandat propriétaire du 26/12 : lister, corriger, fusionner. Zone réservée : `scripts/v43-front/**`, `public/dashboards/v43/**`, `public/dashboards/v44/bridge/**`.
- **Chiffres :** un marché sans commande affiche 0 dans la chaîne des opérations ; compteur Emballage sans la carte permanente ; Opérations et Finance annoncent le pays affiché quand « Groupe » est choisi.
- **Relais :** l'écran suit le pays choisi (il montrait le relais du Congo partout).
- **Mots :** table unique `scripts/lib/v43-wording.js`, appliquée par le builder, empreintes recalculées ; « Non projeté » devient « Non disponible », KOMBOX a une seule orthographe, heures locales, dates françaises.
- **Preuve locale (technique) :** Chromium sur banc jetable, 20 pages, 7 métiers ; injection de code dans les noms neutralisée sur toutes les pages visitées.
- **Statut :** écrans #5904 fusionnée le 26/12 ; serveur #5905.
- **Serveur (branche `claude/backend-cloisonnement-relais`) :** l'agent relais n'accède plus aux vues centrales `/api/v2/orders`, `/api/v2/ops`, au Kanban global ni aux factures d'un autre relais ; facture inconnue = 404 ; nom de l'agent retiré de la liste publique des relais ; « Paiements en attente » raccordé dans Commerce.
- **Données manquantes (branche `claude/backoffice-donnees-manquantes`) :** vue Groupe réelle dans Opérations et Finance ; client, montant et date dans Commandes (nom du client seulement avec `client.read`) ; montant des factures ; ancienneté par étape ; taux de retrait. Carte « Étapes suivies » retirée : aucun parcours attendu n'est défini. Les refus CSP de la console restent : ils bloquent les boutons de la maquette d'origine.
- **Statut :** #5906 fusionnée le 26/12.
- **À décider (propriétaire) :** droits `pricing.read` et `finance.read` accordés aux comptes relais et Hub ; retrait de l'ancien back-office `admin-legacy`.

## Boutique : trouver, charger vite, cartes (audit, lots 1 à 3) — 26/12/2026 (Claude)

**Responsable : Claude.** Branche `claude/boutique-lot1-trouver`. Accord propriétaire du 26/12 sur l'audit boutique (91 corrections, neuf lots). Zone réservée : `public/boutique/**`.
- **Trouver :** recherche sans accent, au pluriel, par début de mot et par référence, sur tout le catalogue et au clavier ; ordre stable ; « suivant » suit l'écran ; Soldes masqué sans promotion ; un rayon masqué partout cède ses produits au rayon visible qui les déclare (Enfant et Sport → Mode & Beauté, Sur-mesure → Créations).
- **Charger :** photos réduites chez CJ, AliExpress et ImageKit, 3,8 Mo → 0,3 Mo à l'accueil mobile ; Stripe chargé à la commande ; fichier absent = 404 ; page hors ligne ; repli des photos sans attribut inline, que la CSP bloquait.
- **Cartes :** boutons 44 px, nom sur deux lignes, trois colonnes dès 220 px par carte, libellés 12 px, rayons ordinateur centrés, bulle conseiller replacée à chaque rendu.
- **Preuve locale (technique) :** Chromium, fichiers de la branche et API de staging en lecture seule, KM, CM et CG, de 320 à 1440 px. Pas d'essai sur téléphone réel.
- **Hors lot :** regroupement des scripts et styles (18 à 20), pagination serveur (21), libellés « Bricol. » et « Perso. » (donnée d'administration).
- **Statut :** #5902 fusionnée le 26/12, accord du propriétaire.
- **Lots 4 et 5 (branche `claude/boutique-lots-4-5`) :** couleurs, tailles et modèles en français et rangés (`js/modal-option-display.js`), liste au-delà de six choix, photo plus haute, fiche utilisable au clavier et annoncée aux lecteurs d'écran ; panier : cibles de 44 px, quantité plafonnée au stock connu, confirmation avant « Vider ».
- **Statut :** #5907 fusionnée le 26/12.
- **Lots 6 à 9 (branche `claude/boutique-lots-6-9`) :** avec plusieurs relais, le client choisit (aucun relais présumé) ; motif visible sous un paiement indisponible ; phrase lisible quand le réseau coupe ; une adresse par produit `/KM/produit/KPR-…` avec aperçu de partage, données pour les moteurs et anciens liens redirigés ; `robots.txt` (fermé aux moteurs hors production), `sitemap.xml`, page « introuvable » en 404 ; « Aide et informations » (relais du pays, questions fréquentes) ; suivi de commande depuis le pied de page ; rapport et fichiers de test retirés du site.
- **Statut :** #5908 fusionnée le 26/12, servie sur staging (`4353ab39`) : page produit, ancien lien, 404, robots et plan du site vérifiés en lecture. Audit boutique clos côté code ; zone libérée.
- **Boutons des cartes (branche `claude/boutique-boutons-compromis`) :** retour du propriétaire sur Samsung, 44 px trop gros à l'œil. « + » 36 px, cœur 32 px, « − 2 + » 92 × 34 px, bulle conseiller 36 px ; la zone de toucher reste à 44 px. #5911 fusionnée le 26/12.
- **Petites corrections (branche `claude/boutique-petites-corrections`) :** points 23, 34, 35 et 39 de l'audit, numéros de la page d'aide. Audit : 81 points sur 91 ; restent 18 à 21 (chantier vitesse) et 12, 62, 82, 83, 86, 87 (propriétaire).
- **Statut :** #5912 fusionnée le 26/12.
- **Vitesse, points 18 à 21 (branche `claude/boutique-vitesse`) :** `npm run build` regroupe et allège scripts et styles dans `public/boutique/build/dist/` (non versionné) ; `bootstrap/storefront-bundle.js` les sert, et garde les fichiers d'origine si le build manque. Catalogue : 60 produits d'abord, la suite par pages de 250 ; ordre SQL total. Ancienne copie `public/boutique/dist/` retirée. Banc local, 3G lente : première carte 9,4 s → 3,9 s.
- **Statut :** #5913 fusionnée le 26/12 ; le regroupement n'a pas tourné sur Railway, car `railway.json` impose sa commande de build. Corrigé dans la PR suivante.
- **Hero ordinateur à 80 px (branche `claude/boutique-hero-ordinateur`) :** décision propriétaire du 26/12. Slogan, scène et boutons sur une ligne ; première carte de 491 à 366 px (écran de 1366 px). Commande de build Railway complétée.
- **Statut :** #5914 fusionnée le 26/12.
- **Hero ordinateur, règle changée (branche `claude/boutique-hero-personnages`) :** décision propriétaire du 26/12, la cliente et l'agent sur ordinateur (112 px), les mains sur mobile ; toujours identique dans tous les pays. `railway.toml` prime sur `railway.json` : le regroupement de la boutique est lancé au démarrage, avec repli.
- **Statut :** #5915 fusionnée le 26/12 ; staging servi avec les fichiers regroupés (`16932c89`). Audit boutique : 85 points sur 91.
- **Recherche, panier latéral ouvert (branche `claude/boutique-recherche-panier-ouvert`) :** la barre tombait à 64 px à 1280 px ; l'en-tête passe en icônes selon sa largeur réelle.
- **À décider (propriétaire) :** textes légaux, newsletter, numéro WhatsApp par pays, e-mail d'assistance, icône du panier.

## Hub Scan First : poste agent, Kanban géant, supervision — 25/12/2026 (Claude)

**Responsable : Claude.** Branche `sonnet/v44-hub-scan-first`. Mandat propriétaire du 25/12, maquette V6 et D1–D7 (#5427). Zone réservée : `services/hub-station-*`, `routes/hub-station.js`, `public/hub/scan-first/`, migration 511.
- **Livré :** trois écrans raccordés aux services V44, identité réservée dès la PO, double scan, onze exceptions, réaffectation décidée par le responsable. Dossier : `docs/recette/hub-scan-first/README.md`.
- **Preuve locale (technique) :** Chromium et PostgreSQL réels sur KM, CM et CG. Pas de certification staging.
- **Après déploiement :** au prochain rafraîchissement du schéma, classer les huit nouvelles tables dans `governance/golden-staging-clean-policy.json` comme dans `staging-reset-classification.js`.
- **Prochaine action :** revue de la PR, puis essai physique avec une vraie douchette.

## Flash des cartes produits sur mobile — 25/12/2026 (Claude)

**Responsable : Claude.** Branche `sonnet/v44-cartes-sans-flash`. Mandat propriétaire du 25/12, correctif ciblé.
- **Cause prouvée (geste filmé) :** halo tactile du navigateur. La carte est cliquable, donc Android peignait tout son rectangle à chaque « + ». Le halo n'était neutralisé qu'à partir de 900 px. Ni reconstruction, ni image rechargée, ni déplacement.
- **Correctif :** halo neutralisé sur la carte à toutes les tailles ; la carte ne se réduit plus quand on appuie sur un de ses boutons ; un ajout n'écrit plus dans les contrôles des autres cartes.
- **Preuve locale (technique) :** écart nul sur toutes les images filmées ; 6 appuis = quantité 6 et badge 6, fiche jamais ouverte, positions stables, sur KM, CM, CG.
- **Complément (retour propriétaire) :** toucher « Komerce » teintait tout le bandeau (halo sur le lien) et reconstruisait le catalogue dans un autre ordre. Halo retiré pour toute la boutique (`html`, propriété héritée) ; déjà en boutique, « Komerce » et l'onglet Boutique remontent en haut sans rien reconstruire.
- **Prochaine action :** déploiement staging, puis essai du propriétaire sur Android et iPhone réels. Retour arrière : `c925878f8`, aucune migration.

## Hero canonique V44 « le trajet » — 25/12/2026 (Claude)

**Responsable : Claude.** Branche `sonnet/v44-hero-canonique`. Mandat propriétaire du 25/12 : hero mobile validé sur téléphone réel (staging, `b1eb8855a`, #5896), à généraliser à tous les marchés, mobile et desktop.
- **Règle :** un seul Hero, un seul visuel (`komerce-hero-trajet-mobile.webp`), une seule charte (`--hero-band`, `--hero-accent`, `--hero-stripe`). Aucune variante par pays ; un test l'interdit. Un marché futur n'a rien à ajouter.
- **Retiré :** couleurs et liserés de drapeaux (KM, CM, CG, DJ, YT), badge et sous-titre par pays du desktop, personnages, six images devenues inutiles.
- **Liseré commun :** vert et orange Komerce ; l'ancien liseré vu à l'essai reprenait le drapeau comorien.
- **Desktop :** même scène, slogan et boutons conservés ; logo du carton repris de l'en-tête sans copie. Nom « Komerce » identique dans tous les onglets mobiles.
- **Preuve locale (technique) :** KM, CM, CG et un marché fictif identiques au pixel à 360, 900, 1200, 1440 et 1920 px ; catalogue, recherche, panier et onglets joués avec données simulées.
- **Reste hors lot :** image de partage social (`og:image`), encore avec personnages, commune à tous les marchés ; champs admin « Accroche pays » et « Livraison », désormais sans effet sur le Hero.
- **Clos :** #5897 déployée (`c925878f8`). Staging réel : hero identique au pixel entre KM, CM et CG à 360 et 1440 px, catalogues et devises corrects. Retour arrière : `b1eb8855a`, aucune migration.

## Assistance métier interactive V44 — 23/12/2026 (Opus)

**Responsable : Opus.** Mandat propriétaire, lots A1 à A5. Branche `opus/v44-assistant-eco` pour A1.
- **A1 :** le mode assistant se désactive (un redessin recochait la case), la pause est gardée par marché, « Me guider » conduit au geste natif, ECO.02 distingue centre à créer et centre sans responsable. ECO.02 joué en entier à l'écran pour CM sur clone local.
- **A2 et A3 :** moteur unique `guided-journey.js` (étapes, preuves lues, contexte), page Commande 360° refaite d'après la maquette V8, barre d'accompagnement dans les écrans `/admin`. La progression vient du dossier réel ; aucune case à cocher. Joué à l'écran pour CM, CG, KM sur clone local, avec des commandes existantes.
- **Agents (accord propriétaire) :** relais, Hub et transitaire suivent une commande par sa référence. Lecture `GET /api/guided-journey/orders/:reference` : comptes et étapes seulement, règle de lecture existante. Visa, règlement, KOMBOX, transport et douane sont maintenant constatés ; le circuit est lu dans la commande.
- **ECO :** sur un marché ouvert, ECO.09 à ECO.11 sont « si besoin » et sortent du décompte (accord propriétaire).
- **Voir le geste (accord propriétaire) :** 24 images d'écrans réels, prises par le pilote sur commande fictive (`images-gestes.cjs`), et fil « Ce qui vient de se passer » : heure, métier, fait, conséquence. Tableau Hub du responsable corrigé : un achat reçu n'est plus « PO à transmettre ».
- **Staging (accord propriétaire) :** relais et espèces actifs, comptes relais de recette CM et CG présents (#5653), stock local +10 par l'écran officiel (CM KPR-000166 : 20 ; CG KPR-000235 : 14 ; #5881, #5882).
- **Déconnexion :** bouton rétabli dans l'en-tête V44 (branche `claude/v44-deconnexion`), oublié depuis l'ancien back-office.
- **Limites :** contexte gardé dans le navigateur ; commande de staging non jouée.
- **Douane au responsable (décision propriétaire 23/12, après D6b et mainlevée du 16/11) :** droit `customs.clear` par marché, donné d'office aux responsables par la migration 509 ; dossier, droits, mainlevée et livraison locale. Fret, frais, rapprochement et clôture restent centraux. Branche `claude/responsable-souverain`. Commande importée CG rejouée jusqu'à la remise sur clone, douane jouée par le responsable ; CM non rejoué (plafond catalogue du clone).
- **Incident de déploiement (#5884) :** la 509 a échoué sur le staging (`capability customs.clear exceeds assignment ceiling`) car une affectation non active y a un responsable ; base inchangée, version #5883 restée en ligne. Correctif : `508a` relève le plafond avant la 509, panne reproduite puis levée sur base jetable (branche `claude/fix-migration-509`).
- **Relais par le responsable (accord propriétaire 23/12) :** encaisser, réceptionner le stock local et remettre au client depuis « Suivi des relais », sur son marché. L'encaissement délégué livré le 09/12 était refusé par le serveur (relais personnel exigé) : corrigé. Migration 510 : droits donnés aux responsables, sans relever de plafond. Commande locale CG jouée de l'encaissement à la remise sur clone avec ce seul compte. Branche `claude/relais-responsable`.
- **Reste :** la réception d'une KOMBOX exige toujours un agent rattaché au relais (réservation, étiquettes).
- **Douane en ligne :** #5884 et #5886 déployées, migrations 508a et 509 appliquées.
- **Relais en ligne :** #5887 déployée, migration 510 appliquée.
- **Client de recette CM et CG (accord propriétaire, branche `claude/client-recette`) :** un client par marché, marqué, toujours simulé au Hub, vraie référence V2. Identification par téléphone et code à la commande, sans mot de passe. Corrigé au passage : l'achat simulé d'un fournisseur local était impossible en staging (formulaire réel affiché, puis vendeur et canal manquants) ; l'indicatif proposé en boutique était +269 dans tous les pays.
- **Preuve locale (copie en mode staging) :** import CG-CG01-CLB4800 joué à l'écran de la commande à la remise ; premières commandes par code CG et CM simulées. Suite du parcours CM non rejouée. Rien créé sur le staging.
- **Relais et commandes simulées :** encaissement, réception et remise se jouent avec le compte relais de recette ; le responsable réel ne voit pas ces commandes au comptoir.
- **Prochaine action :** fusion sur ordre du propriétaire, puis création des deux clients par le workflow `staging-client-recette-provision` (à blanc, puis réel) sur son accord.

## Boutique mobile : ajout au panier, retour, favoris — 23/12/2026 (Opus)

**Responsable : Opus.** Branche `opus/boutique-ajout-mobile`. Défauts vus par le propriétaire sur son téléphone : la bulle conseiller prenait l'appui du « + », le compteur couvrait le prix, le retour était trop gros, la page Favoris vide n'expliquait rien. Corrigé et joué en Chromium mobile sur clone local ; vrai téléphone à confirmer après fusion.

## Écrans V44 : Sourcing, stock local, zones tactiles — 23/12/2026 (Opus)

**Responsable : Opus.** Branche `opus/v44-derniers-ecarts`. Écrans seulement, plus une lecture `GET …/:marketCode/local-stock/products` sous les droits existants.
- **Sourcing :** import d'un produit champ par champ, création du fournisseur local (administration), famille de calcul et classement boutique depuis « Sourcing & import » ; rattachement fournisseur sur la fiche Catalogue. Chaîne complète jouée à l'écran une fois sur clone local (KPR-000103), jusqu'à l'approbation de l'offre ; restent le prix et l'exposition, propres au marché.
- **Stock local :** recherche par nom, référence ou SKU. Tests unitaires seulement ; écran réel NON PROUVÉ.
- **Boutique :** zones tactiles agrandies, 27/27 sur clone avant les derniers écrans Sourcing.
- **Suspendu :** pilote de certification et installation P16, la recette étant en cours de refonte par le propriétaire.
- **Prochaine action :** revue et fusion sur ordre nominatif du propriétaire.

## Certification Chromium V44 — 23/12/2026 (Opus)

**Responsable : Opus.** Mandat propriétaire. Branche `opus/v44-chromium-certification`, périmètre `scripts/recette/local/c04-guided/`. Base locale P16 seulement.
- **Pilote :** connexions natives par rôle, 3 circuits (import, stock local, mixte), 117 étapes, reprise au premier contrôle non validé, matrice et rapport sans secret. Lanceur Windows unique généré par `lanceur.cjs`.
- **Défauts produit corrigés :** (1) commande mixte : l'import n'avait pas de colis client quand le stock local était reçu d'abord ; (2) besoin d'achat perdu sur collision de verrou juste après l'encaissement.
- **NON PROUVÉ :** admission Sourcing à l'écran, CJ réel, parcours guidé Commande 360° et menu universel (attendre le merge de `gpt/v44-partner-guide-permanent`), staging transactionnel.
- **Prochaine action :** revue et fusion sur ordre nominatif du propriétaire, puis passage sur P16.

## Recette guidée C04 / M06 — 22/12/2026 (Opus)

**Responsable : Opus.** Guide Chromium local (P16 uniquement) : `scripts/recette/local/c04-guided/`, 9 PO et 14 étapes par marché, KM, CM et CG.
- **Clone local : FAIT.** 9/9 PO et 42/42 étapes dans les écrans V44, reprise sans doublon. Non certifiant.
- **P16 : NON PROUVÉ.** À jouer par le propriétaire. CJ réel : NON PROUVÉ (étape 6 = fournisseur local simulé). Articles défectueux, inconnus ou non identifiables : NON JOUÉS.
- **Écarté :** l'ancien lot C04 V11–V19 (requête SQL invalide dans l'assortiment commercial). Aucun service modifié.
- **Défauts produit ouverts :** (1) relancer l'analyse après promotion permet de publier sans certification catalogue ; (2) requalifier un fournisseur efface la décision d'analyse ; (3) règlement autorisé affiché « Non autorisé » et en euros au lieu d'AED ; (4) la carte « 1 KOMBOX à vérifier » ouvre une liste vide ; (5) aucun lien du Hub vers la remise au transitaire après le contrôle du départ.
- **Prochaine action :** passage P16 par le propriétaire, puis correction du défaut (1).

## Menu V44 « Recette guidée » — 22/12/2026 (Opus)

**Responsable : Opus.** Demande du propriétaire. Lien dans le groupe Pilotage, vers le lecteur de recette existant (Commandes), pour l'admin central et les responsables de marché détenant `operations.read`. Aucun droit, route ou geste ajouté ; absent des autres postes et du mobile.
- **Prochaine action :** contrôler comptes, droits et un produit achetable par marché sur le staging avant d'inviter les partenaires.

## Debt Zero V44 D4–D9 — 23/12/2026 (Opus)

**Responsable : Opus.** Mandat propriétaire. Branche `opus/v44-debt-zero-d4-d9`.
- **D4 :** 6 écarts d'autorité d'écriture ramenés à 0, plafond abaissé à 0. Suspicions logiques : 16 → 1. Corrigés : clé de remboursement PayPal obligatoire, retrait d'un article d'un colis tracé et refusé après départ, colis automatique complet ou rien, partage d'une ligne refusé proprement (409).
- **D5 :** 21 alertes de code mort = erreur du détecteur, corrigée. 180 orphelins = workflows, rattachés selon ce qu'ils exécutent.
- **D6 :** 1 071 liens non résolus → 0, désormais bloquant. **D7 :** 40 features saines sur 40 ; le graphe lit enfin les écrans canonical.
- **D8 :** 0 vulnérabilité connue à la racine, dans `public`, Boutique et Dashboards.
- **D9 :** deux défauts réels corrigés (intention de paiement fournisseur non durable ; rapprochement CJ refusé par PostgreSQL). Logique prouvée sur PostgreSQL avec fournisseur simulé ; les cinq preuves externes restent NON PROUVÉES (conditions : `docs/certification/SUPPLIER_EXECUTION_PROOF_MATRIX.md`).
- **Réserve FA-08 :** le remboursement Stripe est appelé dans une transaction SQL ouverte ; clé stable, pas de double remboursement. Arbitrage propriétaire attendu.
- **Prochaine action :** revue et fusion sur ordre nominatif du propriétaire.

## Debt Zero V44 D1–D3 — 23/12/2026 (GPT, finalisation Opus)

**Responsable : Opus pour D1–D3, GPT auteur.** Branche `gpt/v44-debt-zero`, partie de `main` : le travail GPT dans un commit, les écarts résiduels dans un second. Aucun code métier.
- **Corrigé :** quatre routes de #5858 absentes du contrat, compteur d'inconnues, fichiers propriétaires des accès globaux, trois tests déclarés deux fois, classement de `market-registry.js`.
- **À savoir :** #5850 est déjà contenue dans `main` par #5852 ; ne pas la fusionner.
- **FAIT :** fusionné (#5866) ; suite en D4–D9.

## Menu partenaire « Découvrir Komerce » — 22/12/2026 (Opus)

**Responsable : Opus.** Demande du propriétaire. Entrée par les postes et métiers (client, responsable de marché, responsable et agent du Hub, transitaire, relais, Finance), puis trois flux à dérouler poste par poste : commande (11 étapes), argent, invendu. Même menu pour le responsable de marché et l'admin. La page « Outils de recette » n'affiche plus la liste Commandes. Remplace le lien « Recette guidée ». Pages en lecture seule ; mêmes droits (`operations.read`). Outils G01–G12 conservés derrière « Outils de recette détaillés ». Absent du menu mobile.
- **Assistant « Jouer ma recette » (responsable de marché) :** 15 étapes jouées dans les vrais écrans, constat et commentaire par étape, reprise dans le même navigateur, bilan à copier ou télécharger. Constats humains, non certifiants ; aucune écriture serveur par l'assistant.
- **Prochaine action :** confirmer les comptes de MM. Baleba (CM) et Koyamba (CG), puis les inviter.

## Page Utilisateurs au style V44 — 22/12/2026 (Opus)

**Responsable : Opus.** Demande du propriétaire (page Utilisateurs). Carte et grille canoniques, comptes regroupés par état avec e-mail, un seul bouton selon l'état du compte. Fiche, profil, mot de passe, anonymisation, affectations et invitation : même grille de saisie. API, droits, confirmations et relectures serveur inchangés.
- **Ouverture d'une fiche (23/12) :** bouton « Ouvrir la fiche » sur chaque ligne et nom cliquable dans « Équipes locales » ; l'ancien « Ouvrir → » menait à la page Marchés et porte désormais ce nom.
- **Recette guidée (page autonome) :** entrées et visite au même style ; le style n'existait que dans la coque V44.
- **Audit des champs et boutons (admin, responsable CM, Hub, transitaire, relais ; clone local) — restes :** boutons sans style : Catalogue (« Exposer », « Masquer », « Valider pour le marché », « Décider les prix pays »), Finance (« Autres actions », « Clôtures & exports »), Certifications (« Gérer les prestataires »), Expéditions (« Historique transport »), Sourcing (« Suivant »). Champs collés au libellé : Supervision Hub (10), politique de caisse (3), Suivi Hub du relais (2), Historique du relais (1). Bouton principal en plusieurs couleurs selon l'écran.
- **Prochaine action :** corriger ces restes après accord du propriétaire.

## Recette partenaire Responsable de marché (#5712) — 09/12/2026 (Opus, exécution Sonnet)

**Responsable : Opus.** Contrat statique RM5712, 48 capabilities couvertes, verrouillé en CI (#5713). Fiches pédagogiques RM01–RM10 (#5714 ; 16 capabilities sans écran V44 au départ).
- **Décision propriétaire :** le responsable de marché doit pouvoir tout tester de bout en bout. Ces gestes sont une règle produit filtrée par capability déléguée, pas un mode formation (#5427 : 7563516473, 7563575474).
- **FAIT :** #5715 (Hub : expédition, répartition, assignation de stock), #5716 (Relais : réception, confirmation du cash), #5717 (serveur : réception Hub au scan, code physique et session de retrait ouverts au `market_operator` qui détient la capability sur le marché de l’objet ; code de retrait toujours obligatoire), #5718 (front de ces gestes, plus Retenir / Libérer douane avec `hub.supervise`).
- **FAIT (suite) :** #5720 et #5721 : aucune saisie libre d'identifiant dans V44, quel que soit le rôle (listes de choix lisibles ; seules exceptions, les codes lus au scanner et les codes client). #5722 : références des expéditions Hub (`EXP-AAAA-NNNN`) et des dossiers de douane (`CUS-AAAAMMJJ-XXXXXX`) générées par le serveur ; runners de recette G6 et V44-R1 adaptés, pas encore rejoués sur staging.
- **Ouverts :** tir à blanc navigateur sur base réelle ; RM06 prix et économie, RM04 partenaires, politique cash et cas client RM09 toujours sans écran ; saisies sans source de lecture autorisée (référence de remplacement d'anomalie, emplacement à la réception) ; relais en saisie si `network.read` n'est pas délégué.
- **Prochaine action :** tir à blanc local avec les comptes de test RM5712 (leur accorder `network.read` et les capabilities `execution.*`).

## Pannes fournisseurs et paiements — 09/12/2026 (Opus, exécution Sonnet, revue Work sur #5427)

**Responsable : Opus.** Plan A → C → B → D publié sur #5427 (7548690492).
- **A — jamais d'effet double : FAIT.** #5685 (CJ : délai 15 s, relecture par `orderNumber`), #5689 (capture PayPal relue avant relance, MTN MoMo à référence déterministe, délai 15 s sur PayPal, MTN, Orange et KartaPay), #5691 (KartaPay/Orange : état `uncertain` au lieu de `failed`, jamais relancé, alerte, résolu par la notification ; migration 467).
- **C — faux services externes : FAIT.** #5693 (`node -r ./scripts/lab/external-mocks`, refus par défaut, refus hors base locale, scénarios par `LAB_SCENARIO_<PRESTATAIRE>`).
- **Ouverts :** (1) geste admin pour trancher un paiement `uncertain` : écran à arbitrer (proposition : Finance, double validation) ; (2) Orange : vérifier si leur notification renvoie le `pay_token`, sinon la relecture reste impossible ; (3) réponses simulées AliExpress, eBay et Allegro absentes (appels bloqués).
- **B — relances d'achat bornées : FAIT.** #5696 (migration 468 : relances à 1, 5 et 15 min puis toutes les heures, jusqu'à min(72 h, départ prévu − délai fournisseur→Hub − marge Hub 48 h) ; alertes `purchasing_fallback_required` et `purchasing_order_blocked` à 96 h ; route du départ prévisionnel réservée à l'admin et à `hub.supervise`, auditée).
- **D — santé des prestataires, tranche 1 : FAIT.** #5701 (migration 470 : compteurs horaires non bloquants, état vert/orange/rouge avec « depuis quand », alerte `provider_unavailable` une fois par épisode, `GET /api/admin/provider-health`, pause des relances quand le fournisseur est rouge).
- **Ouverts (suite) :** délai fournisseur→Hub par défaut de 120 h à valider par le propriétaire ; champ « Départ prévisionnel » dans la vue Expéditions Direction Hub (GO 7550597079, raccordement Work) ; santé non mesurée pour statut, lecture et remboursement mobile money ni pour les notifications ; pause des relances limitée à CJ.
- **Prochaine action :** sonde active légère, puis écran « Prestataires » (maquette V44 gelée, GO propriétaire requis).

## Laboratoire local, snapshot assaini et coordination — 08/12/2026 (Opus, revue Work)

- **Snapshot assaini du staging : opérationnel.**
  - Workflow `staging-lab-snapshot.yml`, PR #5671/#5673/#5675/#5677/#5679, run 48044735137 vert.
  - Copie : 3,9 Mo, 290 tables, restaurée en 6 s par `scripts/lab/restore-snapshot.sh`.
- **Mocks externes mutualisés** (contrat [7515341395](https://github.com/SamyrFateh/komerce-backend/issues/5427#issuecomment-7515341395)) :
  - Opus : cœur du preload + CJ, à partir des 5 cas Windows de Work ;
  - Sonnet : PSP et notifications, après le cœur.
- **Correctifs :**
  - #5681 (sanitisation des secrets) fusionnée ;
  - #5682 (nightly e2e-cash) fusionnée, partielle : `cash-custody` est bloqué tant que « Ma caisse » n'est pas raccordé en V44 (Work), et `dashboard-truth` doit être recâblé à partir du test 6 ;
  - #5683 (contrats G6, Work) fusionnée.
- **Doctrine :** AGENTS §7.0.1 (mise au point locale, coordination toutes les ~5 min, handoff intégré, convergence, publication de PR).
- **Prochaine action :** Opus code les mocks après accord de Work sur les fichiers réservés ; Work raccorde « Ma caisse » et poursuit M06 KUUIL5C en local.

## V44 Full Sweep design — #5750 (10/12/2026)

**Responsable du lot V44 : GPT.** D1 #5756, D2.1 #5761 et D2.2 #5762 fusionnées ; CI obligatoire verte. Candidat consolidé déployé sur Railway staging (`62bdafde`). Contre-recette [48547406309](https://github.com/SamyrFateh/komerce-backend/actions/runs/48547406309), artefact 16406422097 : 188 captures, 20/20 destinations ; Clients 364/364 (avant 424), Sourcing admin/agent 364/364 (avant 377), Relais aucune alerte tactile, ECO manager/finance 364/502, doublons Sourcing persistants. D2.3 `fix/5750-v44-d2-3-finishing` : étendre l'adaptateur aux deux panneaux économiques tardifs #rm-pricing-actions/#rm-structure-actions, traiter les onglets Sourcing déplacés dans le titre par le compact, réduire le bandeau Opérations sans masquer les périmètres. Cause ECO issue des sources, à confirmer en Chromium. Prévol, CI et validation réelle sur SHA exact à établir. Coordination [#5427](https://github.com/SamyrFateh/komerce-backend/issues/5427), responsabilité Work inchangée ; #5605 scanner hors périmètre. Aucun changement de maquette gelée, de droits, API, lecteurs/writers ou données. Les 404/429, liens/raccordements et écarts de contexte marché restent des constats distincts ; boutique séparée.

## V43 conformité post-convergence — 04/12/2026

Mandat [7422165861](https://github.com/SamyrFateh/komerce-backend/pull/5403#issuecomment-7422165861) : GPT responsable des étages 1 et 2, revue Opus, validation visuelle propriétaire. Sourcing : candidat d'isolation du panneau historique publié en branche dédiée par API GitHub, **prévol et Chromium à établir**. Aucun déploiement, aucune certification. Finance et les autres destinations restent ouvertes. M01/G6 gelés.

## HUB V35 + Responsable Hub V42 — #5239 (pilotage Opus, 01/12/2026)

**État :** code fusionné sur main. #5371 (V35 + delta Responsable Hub, migrations 459 à 463) a été fusionné par le propriétaire (25cb9521e). #5375 (fidélité visuelle V42 des vues Direction Hub, Agent Hub, Relais et Transitaire) a été fusionné sur GO du propriétaire (0228385d9). La CI était verte sur les deux têtes. Staging suit main. **Prouvé en CI :** multi-PO dans une KOMBOX, PO répartie sur deux KOMBOX, retrait d'article (C9), poids à la fermeture, e2e de forme des 4 vues. **Non prouvé :** les gestes sur staging (recette). **Prochaine action :** recette staging par gestes (checklist du commentaire [7292838166](https://github.com/SamyrFateh/komerce-backend/pull/5371#issuecomment-7292838166)) et non-régression `[staging-op]`. Le détail est dans `docs/recette/responsable-hub-v35/HANDOFF_GPT_OPUS_SONNET.md` (phases C et D).

| **HUB-V42-PIXEL** — conformité pixel 100 % de la maquette V42 (postes Hub, Relais, Transitaire) : tokens `--kmc-hub-v42-*`, harnais pixelmatch niveau 1, workflow staging lecture seule niveau 2 | **Opus** (pilote), **Sonnet** (recodage pixel) | **EN_COURS** — pilote « maquette = front » étapes 0-2 faites : route `/admin/hub-v42` (`HUB_V42_FRONT=1`, défaut OFF), tableau et dossier PO lus en réel, contrat adaptateur vert ; gestes (étape 3) et « Autres actions » (étape 4) non démarrés ; vues recodées inchangées jusqu'à la bascule | PR brouillon [#5399](https://github.com/SamyrFateh/komerce-backend/pull/5399) (`ui/v42-pixel`) | `tests/e2e/pixel-v42/`, `tests/e2e/hub-v42-pixel.spec.js`, `docs/recette/responsable-hub-v35/pixel-v42/`, `public/dashboards/canonical/css/hub-v42-tokens.css`, `public/dashboards/v42/`, `scripts/v42-front-build.js`, `tests/e2e/hub-v42-pilot.spec.js`, `docs/architecture/MAQUETTE_AS_FRONT.md` | Opus : étape 3 (gestes → writers existants, « Bientôt disponible » sinon) après démonstration staging au propriétaire ; méthode : `docs/architecture/MAQUETTE_AS_FRONT.md`
| **V43-R1** — raccordement intégral du back-office (la maquette V43 R1 gelée devient le front ; 20 destinations, 6 domaines) | **Opus** (pilote, relecture), **Sonnet** (implémentation par lots), **GPT** (revue indépendante) | **EN_COURS** — LOT A relu GO ; LOT B1 : capacités serveur et Hub V43 en lecture raccordés ; Comptoir Relais (B1.3) en lectures raccordées par Sonnet ; B1.3-bis relu GO ; LOT B2 (lectures ECO V13 et Finance) raccordé par Sonnet, à relire par Opus (marché du relais dans session/capabilities, Prix & économie et Finance en lecture seule, ouverture par rôle serveur), gestes non branchés (lot C) : builder déterministe, shell unique, session serveur, Hub V42 hébergé, candidat isolé `/admin/v43` (`V43_FRONT=1`, défaut OFF, 404) ; B2 relu (GO raccordements) ; LOT B2-bis : Relais et ECO mesurés sur fixtures seed->contrat (relais <1 %, ECO 1-17 %), matrice ECO et test PSP faits ; Finance à arbitrer (maquette sans modèle) ; lots B3+, C (gestes), D (intégration) non démarrés ; aucune bascule | PR [#5403](https://github.com/SamyrFateh/komerce-backend/pull/5403) (`feat/v43-r1-raccordement-integral`) | `scripts/v43-front-build.js`, `public/dashboards/v43/`, `docs/recette/v43-r1/` (HANDOFF.md, MATRICE_PREUVE.md), `tests/unit/v43-front-build.test.js`, `tests/e2e/v43-shell*.spec.js`, `scripts/v43-front/relay-*.js`, `public/dashboards/v43/relay/`, `tests/e2e/v43-relay.spec.js` | Opus : relecture du lot A, puis lot B (adaptateurs de lecture, Hub/Relais/ECO/Finance d'abord ; coordination ECO #5280) |
| **V43-R1 · Conformité Gestion et administration** — [#5426](https://github.com/SamyrFateh/komerce-backend/pull/5426) | **Work** | **EN REVUE TECHNIQUE** — Marchés, Utilisateurs, Prestataires, Achats, Documentation et Catalogue. Correctif cross-spawn 7.1.1 isolé. Contrôleurs historiques ouverts à la demande dans un document isolé. Captures staging réservées au candidat convergé. |
| **V43-R1 · Conformité visuelle** — [#5427](https://github.com/SamyrFateh/komerce-backend/issues/5427) | **Work** | **EN COURS** — Styles et hauteur des panneaux historiques, puis lots 1 à 4 et captures staging. |
| **V43-R1 · Lot D compact** — [#5411](https://github.com/SamyrFateh/komerce-backend/issues/5411), shell V43, en-têtes et sélecteur commun | **Work** | **EN REVUE** — candidat sur `feat/5411-v43-shell-compact`, base #5403 `05e2472`. Pilotes mesurés dans Chromium, corpus et limites dans `docs/recette/v43-r1/LOT_D_BANDEAU_COMPACT.md`. Prochaine action prévue après revue indépendante : report puis CI officielle de #5403. |

## Ouverture de marché #4370 — onboarding V2 (GPT, 27/11/2026)

**Responsable : GPT.** [#4370](https://github.com/SamyrFateh/komerce-backend/issues/4370), branche `feat/4370-market-onboarding-v2`. Mock V2 et arbitrages validés ; CI distante autorisée par le propriétaire, préflight non attesté. Réservation demandée : control plane marché, identité professionnelle via writer canonique, délégation et écrans marchés canoniques ; aucune modification ECO/Hub ni staging. Première tranche : contrat nom/prénom/téléphone et collision fail-closed ; vérifications et suite nécessaires. Preuve CI [46048542798](https://github.com/SamyrFateh/komerce-backend/actions/runs/46048542798) sur `0c6be574` : backend, dashboard et DB/intégration/E2E API verts ; préflight/gouvernance bloqués par arête auth-identity non déclarée. Déclaration de consommation canonique corrigée dans la carte propriétaire, sans changement de baseline. Assistant et cash seul codés ; restent garde PROVISIONING, paiements centraux, UX locale et certification. PR [#5337](https://github.com/SamyrFateh/komerce-backend/pull/5337) brouillon, aucune activation. La présente ligne de branche ne vaut pas réservation fusionnée sur main.

## Économie — ECO-1 référentiel des centres de coûts (GPT, 26/11/2026)

**Responsable : GPT / feature economic-engine, backend-core.** [#5280](https://github.com/SamyrFateh/komerce-backend/issues/5280). ECO-0 documentaire fusionné [#5294](https://github.com/SamyrFateh/komerce-backend/pull/5294), main `473d7da`, préflight et Required verts. ECO-1 branche `feat/eco-1-cost-center-reference` ; packs migration/authz/service et impact [run 45785901637](https://github.com/SamyrFateh/komerce-backend/actions/runs/45785901637) verts. Réservation : migration 430, référentiel centres/familles/postes/ressources, carte economic-engine, SCHEMA.md (intention uniquement), test PG transactionnel. Aucune modification des writers réels, des prix, de sourcing #4210, du coût N1/N2 #3822, de la production ou des données staging. Première tranche : hiérarchie persistante et frontières de scope ; preuve PostgreSQL 5/5 [run 45787208473](https://github.com/SamyrFateh/komerce-backend/actions/runs/45787208473), préflight ECO-1a à confirmer. Sous-lot empilé ECO-1b `feat/eco-1b-budget-revisions` (migration 431 provisoire, test PG), budget mensuel par poste et révisions append-only ; aucun réel ni budget global redondant. PG cumul 10/10 PASS [run 45788488442](https://github.com/SamyrFateh/komerce-backend/actions/runs/45788488442). Préflight ECO-1a FAIL (classification des nouvelles tables et six suites socle reproduites sur main exact [45789163763](https://github.com/SamyrFateh/komerce-backend/actions/runs/45789163763)). Classification infrastructure corrigée en foundation protégée pour les cinq tables, packs/impact infrastructure verts, aucun reset exécuté. Coordination Hub #5282 et Marché #5295. Suite cumulée ECO-1c `feat/eco-1c-commitment-reference` : migration 432 provisoire, engagements administratifs et consommation partielle par fait structure canonique, libération distincte, plafonds et immuabilité. PG cumul 14/14 et protection 47/47 [45790351815](https://github.com/SamyrFateh/komerce-backend/actions/runs/45790351815), préflight six rouges socle. Candidat consolidé e862cff7 rebasé sur a7df2352 (#5295). ECO-1d branche `feat/eco-1d-budget-service` : premier service interne de révision, autorité globale existante, scope explicite, FX canonique, verrou du poste, révision attendue et rejeu sans reconversion. Tests service 11/11 et graph généré (68830845). ECO-1e `feat/eco-1e-cost-center-read-model` : projection interne lecture groupe autorisée ou marché exact délégué pricing.read ; budget dernière révision, engagements natifs restants et drapeau correction, réel/disponible non rapprochés explicites. ECO-1f branche `feat/eco-1f-cost-center-api` : deux lectures dans workspace pricing canonique, garde pricing.read marché/grant central groupe, pas de route mutation. Preuve HTTP + SQL dans conteneur CI jetable explicitement marqué ; données append-only détruites avec conteneur, aucun reset ni bypass. ECO-1f run 45798428314 : 32/32 unitaires, graph et headers verts, 14/14 PG persistance, API PG rouge au rejeu du budget (parseFloat global OID 1700). Correction locale des SELECT/RETURNING par cast text, sans changement du parseur global, nouvelle preuve PG [45808253751](https://github.com/SamyrFateh/komerce-backend/actions/runs/45808253751) 18/18 et contrôles ciblés verts. ECO-2a branche `feat/eco-2-v7-cost-centers` : premier composant V7 consultation dans JS/CSS du cockpit existant, total budgétaire serveur exact avec couverture explicite, navigation centre/famille/poste ; export isolé non monté jusqu'au contrat trois onglets, aucun fake réel/disponible. ECO-2b branche `feat/eco-2b-open-commitment-summary` : solde EUR administratif au prorata du snapshot d'ouverture, arrondi half-even canonique, agrégat serveur par centre/scope avec couverture ; correction liée non rapprochée rend le total indisponible, aucune revalorisation ni charge réelle. API/PG et vue V7 alignées. ECO-2b preuve 77/77 ciblés + 18/18 PG/HTTP [45813010773](https://github.com/SamyrFateh/komerce-backend/actions/runs/45813010773). ECO-2c : lecture du journal structure canonique, KMF signé des faits intégralement inclus et reliés, compteurs non reliés/chevauchement, sous-total structure seul affiché ; EUR et total tous coûts/disponible non attestés, aucune nouvelle écriture ni allocation. ECO-2c preuve 78/78 ciblés + 18/18 PG/HTTP [45815470418](https://github.com/SamyrFateh/komerce-backend/actions/runs/45815470418), graph inchangé mais commit vide refusé. ECO-2d : projection EUR du sous-total KMF immuable via fx-authority, parité fixe gouvernée et jambes exposées, absence de parité => EUR null, cache par montant dans snapshot ; aucun taux réécrit et aucun total de réalisé complet ou disponible. ECO-2d preuve verte [45822485773](https://github.com/SamyrFateh/komerce-backend/actions/runs/45822485773). ECO-3a : première projection activité par réception relais attestée UTC, marché exact non simulé, snapshot financier par expédition sans double somme des allocations article, conservation contrôlée, clôture financière distincte, poids/achat/coefficient non renseignés ; groupe sans consolidation non exposé. Preuve ECO-3a 81/81 ciblés et 18/18 PG/HTTP [45824070904](https://github.com/SamyrFateh/komerce-backend/actions/runs/45824070904), graph 96b90312. ECO-3b : comparaison exhaustive des lignes attendues via placements KOM-BOX et attestations relais par article, quantités et marché, refus simulation ; preuve positive de lecture API/PG par fixtures jetables (chaîne physique sous triggers, événements/snapshot historiques synthétiques, distincte de certification du writer/Chromium). ECO-3b 81/81 ciblés + 18/18 PG/HTTP [45827904778](https://github.com/SamyrFateh/komerce-backend/actions/runs/45827904778), graph ec535a81 intégré. ECO-3c : poids brut réellement pesé facultatif documenté dans événement freight_recorded canonique existant, sans migration ni fallback catalogue/douane ; coût transport/kg pondéré = somme coûts documentés / somme poids mesurés de la même cohorte, couverture partielle explicite, preuve HTTP/PG positive et tests writer. Saisie UI et correction tardive du poids à traiter. ECO-3c 94/94 ciblés + 18/18 PG/HTTP [45835006602](https://github.com/SamyrFateh/komerce-backend/actions/runs/45835006602). ECO-3d : achat réel par lignes intégralement attribuables à une expédition et règlements vérifiés via computePurchaseReal existant ; partage PO canonique, lignes fractionnées/non prouvées ou PO avec simulation exclus, frais de règlement distincts. Observation achat+transport pondérée et non décisionnelle (pas CDR). Fixtures PG enrichies, tests à confirmer. ECO-3d retry 96/96 ciblés + 18/18 PG/HTTP [45849004260](https://github.com/SamyrFateh/komerce-backend/actions/runs/45849004260), graph 3aef1a84 intégré. ECO-2e : composant Activité V6 (quatre KPI, tableau, rapprochement partiel et variabilité min/max/pondéré), projections serveur volumes/quantités/cohorte, assemblage trois onglets sur même payload et fetch canonique marché/mois. Rentabilité explicitement non calculable ; composant exporté non activé avant achèvement et preuve Chromium. Aucun total complet fictif. ECO-2e 100/100 ciblés + 18/18 PG/HTTP [45854708866](https://github.com/SamyrFateh/komerce-backend/actions/runs/45854708866). ECO-4a : fenêtre unique année à date + 2 mois antérieurs, cohorte réception, courbes mensuelle/cumul annuel/glissant 3 mois pondérées par achats, sélecteurs de période et couverture ; observation achat+transport non décisionnelle, ventes/résultat/coefficient complet toujours indisponibles. Composant V6 isolé, preuve à exécuter. ECO-4a 102/102 ciblés + 18/18 PG/HTTP [45857627141](https://github.com/SamyrFateh/komerce-backend/actions/runs/45857627141). ECO-4b : sous-total ventes nettes observées de cohorte commandes créées au mois (total checkout + wallet - remboursements terminés), exact centimes, couverture/exception/pendants, isolement simulation et marché, lecture même snapshot. Ce n'est ni un encaissement de période ni une reconnaissance comptable ; jamais soustrait à cohorte expédition. Résultat complet et coefficient complet restent null. ECO-4b 104/104 ciblés + 18/18 PG/HTTP [45859368144](https://github.com/SamyrFateh/komerce-backend/actions/runs/45859368144). Candidat consolidé 79e7aff sur main c6be97d4, préflight #45860636408 : 104/104 ciblés, 18/18 PG verts, arrêt ratchet 2 EXPOSED-ROUTE-UNRESOLVED (routes cost-centers absentes OpenAPI). Correction KNOWN_RESPONSES dans générateur canonique, régénération et préflight nécessaires, aucun relâchement baseline. ECO-4c : projection du moteur de décision existant sur mois civil/marché exact, gate conservé, résultat cohorte mature et couverture séparés de la cohorte expédition/ventes observées ; pas de résultat complet prétendu, aucune modification du moteur ou de la politique. Lecture indépendante et non atomique avec snapshot ECO explicitée ; tests à confirmer. Droits locaux dédiés, mutations engagements/corrections et provisioning restent à réaliser. Prochaine action : préflight, preuve PG isolée, PR et revue de migration selon gouvernance. Non certifié, aucune activation.
## CANON-MARKET — back-office unique et périmètre serveur (GPT, 26/11/2026)

**Responsable :** GPT. **Statut :** cinq lots empilés, WIP NON CERTIFIÉ, aucune fusion. Ticket [#5272](https://github.com/SamyrFateh/komerce-backend/issues/5272), revue Opus globale unique. Lots 1–4 : #5304, #5305, #5306, #5307 ; lot 5 sur `feat/canon-market-lot5`.

**Avancement :** inventaire conservatoire ; navigation commune ; lectures Invendus/PO/stock bornées ; Kanban V8 marché sans writers ; catalogue, modules équipe/réseau/finance/offres/litiges, prix locaux, relevé de coûts et paramètres remontés dans routes canoniques ; G6 stock/prix redirigés vers les écrans communs. Lot 5 : redirection catalogue historique vers lentille canonique, cache historique accessible seulement après autorité globale prouvée et jamais en présence d'un scope local, matrice de recette mono-marché adaptée sans suppression des négatifs. Le SSE historique reste admin/agent_hub seulement : signal global opaque, aucune donnée métier ; ne pas l'ouvrir aux marchés sans preuve d'isolation temporelle.

**Suite lot 5 :** résolveur lecture centrale avec autorité globale du domaine, contrôles 360 et accès directs par capability, Relais commun sans gestes physiques pour le responsable marché, polling scoped sans SSE central, contexte délégation granulaire sans scope historique, redirection Autonomie vers domaines communs. Recettes G6 et matrice mono alignées ; test du marché dynamique ajouté au scénario de provisioning existant.

**Restant / bloqueurs :** CI cumulative sur #5310 (base temporairement main après intégration du Hub), revue Opus globale unique puis certification Chromium/HTTP/PG. Aucun verdict vert présumé sur le nouveau SHA ; les preuves locales sont limitées à la syntaxe des modifications ciblées (checkout DNS GitHub indisponible). Vérifier exhaustivité READ/ACT, parité réelle des écrans et non-régression des autres rôles. Staging ECO #5280 non touché ; pas de GO.

## Orders/Logistics — référence unique marché–relais–destinataire temporaire–commande (GPT, 23/11/2026)

**Responsable :** GPT. **Statut : code sur branche `feat/staging-order-wave-reference`, NON MERGÉ, NON CERTIFIÉ, NON ACTIVÉ ; préflight et impact non exécutés (pas de checkout exécutable dans cette session).** Issue de coordination [#5168](https://github.com/SamyrFateh/komerce-backend/issues/5168).

**Décision propriétaire :** une seule référence commerciale `CM-YAO1-B7Q4-X8`, avec code marché lu depuis la DB, relais code court stable issu de son vrai nom + un chiffre, client temporaire 4 caractères aléatoires (lettre initiale incluse), 2 caractères aléatoires de commande. Pas de deuxième référence de tri. Aucun code de retrait, client permanent, bac ou sac numérique. Chaque cohorte demeure interne ; aucun écran de création/fermeture manuelle dans le flux normal.

**Code préparé :** migration 426 (`relais.short_code`, `order_delivery_waves`, `orders.delivery_wave_id`), `services/order-delivery-wave-service.js`, réservation du code court dans `services/relais-mutation-service.js`, intégration atomique checkout/persistence, fermeture à la première remise prouvée dans `pickup-collection-recorder.js`, tests unitaires de contrat, cartes orders/logistics. Toutes écritures nouvelles sont **désactivées par défaut**, strictement staging sous `KOMERCE_ORDER_WAVES_ENABLED=1`. Les fixtures G6 dédiées conservent leurs références pour ne pas invalider la campagne transverse en cours.

**Contrôles déjà réalisés :** analyse du code sur GitHub ; syntaxe JS compilée V8 sur 7 fichiers et simulation ciblée du cycle « 2 commandes même groupe → première remise → nouvelle racine » : PASS simulé. **Non prouvés :** `agent:context`, `arch:impact`, `pr:preflight`, suites Jest/PostgreSQL, CI PR, migration staging, affichage réel, intégration checkout/PSP, Chromium. Aucun GO.

**À faire impérativement avant PR et activation :** exécuter les packs `orders` + `logistics` et `arch:impact`, stabiliser le périmètre des writers, tests collision/concurrence + reprise checkout/rollback/flags, vérifier fonctions de remise exceptionnelles et expéditions, gates et preflight, revue privacy/labels, CI PR puis Chromium staging/PG. Ne pas supprimer les tables de preuve de sacs historiques ; elles servent à relire les flux anciens mais ne sont plus un chemin métier autorisé. Aucun sac dans les nouveaux parcours.

## Hub Live — préparation directe en COMBOX (GPT, 22/11/2026)

**Responsable :** GPT. **Statut :** PR [#5127](https://github.com/SamyrFateh/komerce-backend/pull/5127) fusionnée le 22/11/2026 ; aucune preuve de certification staging de la COMBOX directe n'est consignée ici. **Décision :** le cockpit et les ateliers Hub ne proposent plus de sac client ; ils initialisent une COMBOX, placent directement les quantités reçues après scan de la COMBOX et de chaque article, puis ferment la COMBOX. Les allocations restent traçables par commande/article et bornées par les placements reçus ; plusieurs commandes du même marché peuvent partager une COMBOX et une ligne peut être répartie entre COMBOX. Les enregistrements historiques de sacs restent lisibles. **Code touché :** cockpit et workspace Hub Live, projection du dossier Hub, routes de remplissage/fermeture, preuve de placement HUB-001, tests et carte logistics. **Lien M06 :** le geste physique de l’issue [#5042](https://github.com/SamyrFateh/komerce-backend/issues/5042) est ainsi mis à jour ; cela ne lie pas le manifeste M06 (`NOT_BOUND`) et ne certifie pas son parcours complet. **Prochaine action :** finir les checks de PR, fusionner selon les protections du dépôt, puis rejouer le delta Chromium G6/M06 avec readback API/PostgreSQL sur la version déployée.

## Audit accès Responsable Marché CG/CM — corrections ciblées (GPT, 25/11/2026)

**Responsable :** GPT. **Statut :** PR [#5273](https://github.com/SamyrFateh/komerce-backend/pull/5273) fusionnée ; vérification Chromium staging CG/CM après déploiement encore à faire. **Défauts corrigés dans le lot :** montant `cash_expiring` désormais structuré pour la projection KMF/XAF ; grille des 8 KPI Opérations responsive ; montage Commerce tardif sans payload ignoré proprement et cas sans payload affiché comme erreur explicite ; requêtes Commandes/Catalogue annulées après 20 s avec message et bouton Réessayer ; ancres Autonomie liées aux sections effectivement montées ; retrait des liens marché redondants Achats/Sourcing/Relais qui dupliquaient Hub ou Vue opérations. **Constat de recette :** compte CG affichait `5 990 KMF` pour une alerte cash sur un dashboard CG/XAF ; `KCYE1M1` est une référence de recette CG et ne prouve pas de fuite inter-marché. **Limite connue :** le navigateur montrait les chargements persistants mais n’a pas établi si la latence vient de l’API ou de la base ; le correctif empêche l’attente infinie et expose une reprise manuelle, sans affirmer que la cause serveur est résolue. **Coordination :** PR #5271 retire un ancien accès concurrent au cockpit Hub ; ce lot n’altère ni les capabilities ni les mutations physiques. **Preuve locale :** `npm run pr:preflight` vert (35/35 étapes), 26 suites liées vertes (221/221 tests) ; 9 suites ciblées vertes (116/116). La matrice Playwright n’a pas pu démarrer dans cet environnement car l’exécutable headless Chromium manque ; la preuve Chromium staging CG/CM après déploiement reste à faire.

**Suite audit desktop CM/CG (GPT, 26/11/2026) :** PR #5283 corrige le scope de la topbar Hub (le compte CM voyait « Global · Tous les marchés ») et retire les liens Responsable Marché Catalogue, Équipe et Utilisateurs qui répétaient des destinations. Le profil global Admin/Hub conserve son libellé transversal, y compris lorsque le contexte Admin est absent. Les comptes et données de recette restent intacts; aucune modification de droits, d’opérations Hub, de données financières ou de périmètre mobile. Tests ciblés : 69/69 unitaires PASS. Les assertions E2E du menu marché ont été ajustées; une assertion Hub/Admin a révélé le cas du contexte absent et le code le couvre maintenant par rôle. Le dernier E2E Chromium CI reste à confirmer. Chromium local n’est pas installé. Déploiement staging et vérification réelle CM/CG restent à faire après merge.

**Lot ergonomie desktop Équipe (GPT, 26/11/2026) :** PR [#5288](https://github.com/SamyrFateh/komerce-backend/pull/5288) fusionnée au commit `575f2028abe71b040bdd14f82477755ff3a4e23a` et déployée avec succès sur staging. La liste CM observée avec 101 membres est rendue progressive (12 cartes initiales, recherche, bouton d’extension), le responsable courant est prioritaire et les habilitations sont repliées. Aucun compte, droit ou fixture n’est supprimé ou classé par heuristique ; les 101 membres restent accessibles. Périmètre limité à l’UI `market-team`, au cache des assets et à une preuve Playwright sans écriture. **Preuves :** 10/10 tests unitaires, Playwright Chromium 1/1 et preflight 35/35 PASS ; checks PR verts. Le premier run staging [#45750077011](https://github.com/SamyrFateh/komerce-backend/actions/runs/45750077011) a révélé une matrice de preuve obsolète ; PR #5290 l’a alignée sur les 17 rubriques canoniques. Le second run [#45750964542](https://github.com/SamyrFateh/komerce-backend/actions/runs/45750964542) exécute **3/3 scénarios Playwright PASS** sur le SHA fonctionnel stable : KM 244/12 membres total/visibles, CM 101/12, CG 91/12 ; 17/17 destinations HTTP 200, aucune écriture, action visible, fuite inter-marché ou erreur JavaScript. Son job reste rouge uniquement parce que le résumeur aval attend encore 20 rubriques/18 destinations. **Prochaine action :** fusionner l’alignement du résumeur et relancer une dernière fois pour obtenir le verdict global PASS.

## MKT-READ — Responsable Marché : lecture seule mono-marché KM/CM/CG CERTIFIÉE staging (20/11/2026)

**GO de clôture MKT-READ mono-marché, STRICTEMENT READ ONLY, pas de GO production ni de GO G6 global.** Le [run Chromium réel #44759551769, tentative 2](https://github.com/SamyrFateh/komerce-backend/actions/runs/44759551769) est **SUCCESS, 3/3 scénarios PASS et rapport strict global PASS** : KM, CM et CG testés sous **trois comptes `market_operator` mono-marché indépendants**, jamais un compte couvrant les trois marchés. [Artefact exact #14641222669](https://github.com/SamyrFateh/komerce-backend/actions/runs/44759551769/artifacts/14641222669), SHA staging attendu/servi/fin **`1a51163fde7e1566461087d9f27bdcfb320fde74`** stable.

**Assertions de preuve par marché** : 23 rubriques et 18 destinations HTTP 200 (rubriques multiples pouvant aboutir à une même URL), vues Hub strictement filtrées avant projection par `market_id`, **oracle PostgreSQL `READ ONLY`** des commandes `IMPORT` actives comparé exactement au tableau (zéro commande active admis uniquement si PostgreSQL confirme zéro), commande M01 terminée distincte du Kanban actif, Order 360 et PO en lecture seule, consultations déléguées, refus HTTP directs des commandes/PO/clients des **deux autres marchés**, aucune fuite de référence ou de marché étranger dans les réponses API, audit réseau JSON complet et contre-lecture GET obligatoire lorsque Chromium perd le corps d'une réponse, **zéro écriture réseau, zéro bouton de mutation, zéro erreur JavaScript**. Références M01 scoppées : KM `KB9VF1H`, CM `KQ95M54`, CG `KCYE1M1`.

**Correctifs de recette fusionnés** : [#4692](https://github.com/SamyrFateh/komerce-backend/pull/4692), [#4701](https://github.com/SamyrFateh/komerce-backend/pull/4701) (trois comptes et matrice stricte), [#4704](https://github.com/SamyrFateh/komerce-backend/pull/4704) (plafonds finis), [#4713](https://github.com/SamyrFateh/komerce-backend/pull/4713) (déclencheur propriétaire), [#4715](https://github.com/SamyrFateh/komerce-backend/pull/4715) (oracle Hub actif), [#4717](https://github.com/SamyrFateh/komerce-backend/pull/4717) (23 rubriques / 18 destinations), [#4719](https://github.com/SamyrFateh/komerce-backend/pull/4719) (audit réponse JSON fail-closed). Les anciens runs FAIL concernaient des références effacées, des assertions de recette incorrectes ou une transition de SHA Railway ; **ils ne servent pas de preuve PASS**. Seule la tentative 2 du run #44759551769 autorise le verdict actuel.

**Historique de la preuve partagée (19/11/2026), non suffisante pour l'isolation mono-marché :**

**GO de clôture du chantier de visibilité en lecture seule**, **pas GO de production ni GO global G6**. [PR fonctionnelle #4663](https://github.com/SamyrFateh/komerce-backend/pull/4663) fusionnée : menu métier complet, vues marché, Hub SQL filtré avant projection, Order 360 achat fournisseur en lecture seule, capacités de lecture distinctes des actions. [PR #4667](https://github.com/SamyrFateh/komerce-backend/pull/4667) : rapport Chromium fail-closed et traces de session protégées. [PR #4669](https://github.com/SamyrFateh/komerce-backend/pull/4669) : évitement des DDL de démarrage déjà satisfaits. [PR #4670](https://github.com/SamyrFateh/komerce-backend/pull/4670) : `SET LOCAL lock_timeout = '3s'` sur transaction DDL dédiée, sans affecter les requêtes métier.

**Preuve réelle** : [Chromium staging run #44590146282](https://github.com/SamyrFateh/komerce-backend/actions/runs/44590146282) **SUCCESS / rapport strict PASS**, [artefact #14563711803](https://github.com/SamyrFateh/komerce-backend/actions/runs/44590146282/artifacts/14563711803), SHA Railway **`2e3bfffb23710341569bdfe54776f9ac98a476fd`** identique au début et à la fin ; connexion `market_operator` HTTP 200, **23/23 rubriques**, **18/18 destinations HTTP 200**, **12/12 consultations métier HTTP 200** ; Hub : **20 commandes**, marchés **CG/CM/KM exclusivement** ; Order 360 : dossier et **1 PO** projeté en lecture seule ; DJ/YT refusés (HTTP 404/409), **0 écriture**, **0 erreur JavaScript**.

**Limite de preuve** : cette campagne est strictement READ ONLY : elle ne rejoue pas de POST/PUT interdits, ne valide pas les mutations physiques et financières, et ne constitue pas une certification transactionnelle G6. L'isolation et les gardes de mutation restent gérés par les capacités serveur et les tests CI distincts. L'[issue de certification #4668](https://github.com/SamyrFateh/komerce-backend/issues/4668) est la référence de clôture de **ce seul périmètre**.

## G6-G4A — premiers scénarios N P0 sur le socle (Sonnet, 21/11/2026)

**Responsable :** Sonnet. **Statut :** code livré en PR (`g6-g4a-n-scenarios`), aucun run ; Opus lance. **Périmètre :** N07 (double clic Commander), N09 (remise sans cash encaissé, flux M02), N04 (quantité > stock local, M02), N33 (2 variantes d'un produit, sinon `PREREQ_MISSING_MULTI_SKU`). Titres `[staging-op] g6-dynamic-fresh-full-<ID>-{KM|CM|CG}`, workflow `staging-g6-dynamic-fresh-buyer-cash`. M01, M02, M03 inchangés. Nettoyage des commandes créées par `g6-cleanup-recette`. **Prochaine action :** Required vert, fusion, puis Opus lance N07, N33, N04, N09 (sonde `g6-prereq-probe` avant N33).

## G6-G4B — famille Relais et retrait, plus N29 (Sonnet, 21/11/2026)

**Responsable :** Sonnet. **Statut :** en cours, aucun run ; Opus lance. **PR :** N23 + N24 (#4824, fusionnée) ; N21 + N22 (#4827) ; N20 + N29 (`g6-g4b-n20-n29`). **Périmètre :** N23 (retrait sans code, 4 chiffres, codes erronés, force brute ; verrou agent 5 échecs / 15 min), N24 (deux remises simultanées, deux onglets), N21 (agent d'un autre relais, `PREREQ_MISSING_SECOND_RELAY` sinon), N22 (relais A/B, deux sens), N20 (écart de réception relais, chaîne import M01 jusqu'à la douane), N29 (session 401, rôle 403). **Prochaine action :** après fusion, Opus lance `[staging-op] g6-dynamic-fresh-full-N23-{KM|CM|CG}` puis N24. N23 verrouille l'agent relais E2E 15 min : ne pas enchaîner un autre scénario relais pendant ce délai. **G6-G4B-FIX (`fix/g6-g4b-runner`, Sonnet, runner seul, aucun run) :** N23 `TypeError` corrigé (message d'erreur construit seulement si une tentative est acceptée) ; N29 ajouté à la garde de `LOCAL_RELAY_AVAILABLE` (garde non affaiblie) ; N20 retrouve l'expédition par le lien Hub (colis client, caisse KOM-BOX, expédition) quand `parcels.shipment_id` est vide. **Prochaine action :** Opus rejoue N23, N29, N20 après fusion.

## G6-G4C — famille Achats et Hub, N11 à N16 (Sonnet, 21/11/2026)

**Responsable :** Sonnet. **Statut :** en cours, aucun run ; Opus lance. **PR :** N11 + N12 (#4873) ; N13 + N14 (`g6-g4c-n13-n14`) ; N15 + N16 (`g6-g4c-n15-n16`). **Périmètre :** N11 (PO brouillon sans validation d'engagement, par l'écran Hub), N12 (paiement fournisseur sans deuxième autorisation : agent Hub sans délégation, directrice porteuse de l'engagement seul), N13 (rupture fournisseur / reliquat), N14 (réception partielle, excès, négatif), N15 (sac ou KOM-BOX incomplet), N16 (carton non DISPATCHED, composition figée). Chaîne M01 coupée au bon point (`stage-registry`), oracles PG en lecture seule, sondes API signalées `API_PROBE_NO_SCREEN_GESTURE` quand aucun écran n'offre le geste. Nettoyage : N11 laisse un PO brouillon (classe A), N12 un PO confirmé (classe C), N13 un PO annulé et un reliquat ouvert (rupture totale, commande d'une unité) ou un PO confirmé (partielle), N14 un PO reçu par l'écran (classe D), N15 un sac ouvert vide et une KOM-BOX vide `KOM-BOX-SIM-STAGING-N15-<réf>` (commande classe D), N16 un carton remis au transitaire (expédition `handed_over`, hors classes de nettoyage connues : à traiter par l'autre agent) ; `g6-cleanup-recette` (autre agent) non modifié. **Prochaine action :** après fusion, Opus lance `[staging-op] g6-dynamic-fresh-full-N11-{KM|CM|CG}` puis N12.

## N26a / N27 — décisions financières et annulation du reliquat (GPT, 24/11/2026)

**Responsable :** GPT (reprise du sous-lot demandée par Sam). **Statut :** N26a livré par #5218 (merge `cdf51245`), parcours admin PSP partiel et exécution sandbox séparés ; preuve de staging encore absente faute de commande avec capture PSP et manque attesté. N26b livré par #5191 ; preuve historique #45223401974 `PASS` sur `K9LA4VH`. N27 en implémentation sur `feat/g6-n27-remnant-financial-decision` : écran admin dédié, lignes déjà remises exclues, phases F1/F2/F3 visibles, F2 fournisseur et F3 colis bloqués, réservation locale idempotente sans wallet ni paiement implicite. **Prochaine action :** tests ciblés, projections/preflight, PR, puis certification Chromium + HTTP + PostgreSQL sur une commande fraîche portant un incident de manque attesté ; aucun verdict N27 revendiqué avant ces preuves. Aucun GO 46/46.

## G6-G5B — famille Transport, douane, SAV et annulations, N17 à N19, N25 à N27, N39, N40 (Sonnet, 21/11/2026)

**Responsable :** Sonnet, hors sous-lot N26a/N27 repris par GPT. **Statut :** en cours, aucun run ; Opus lance. **PR :** N17 + N18 + N19 (#4919) ; N39 F1, F2, F3 (#4922) ; N25 + N26b (#4924) ; N40 (`g6-g5b-n40`). **Périmètre :** N17 (transitaire, agent Hub et relais hors rôle : 403 sans transition ; hors marché : 403 ou 404), N18 (douane retenue avec motif par l'écran, étapes refusées sous retenue, mainlevée puis étapes autorisées), N19 (retard puis perte du transport local : réception relais à quantité nulle, incident, aucun retrait). Chaîne M01 coupée à HUB_SHIPMENT (N17), FORWARDER (N18), CUSTOMS (N19). N39 : annulation client aux paliers F1 (avant achat, wallet 100 %), F2 (achat engagé, aucun remboursement silencieux), F3 (embarqué, fermée), via le bouton Annuler de Mon Komerce ; titres N39F1, N39F2, N39F3. Titres : `[staging-op] g6-dynamic-fresh-full-N17-KM|CM|CG` (idem N18, N19).

## G6-G5A — famille Boutique et paiement, N01 à N10 (Sonnet, 21/11/2026)

**Responsable :** Sonnet. **Statut :** en cours, aucun run ; Opus lance. **PR :** N08 + N10 (`g6-g5a/negative-n01-n10`) ; N01 + N02 + N03 ; N05 + N06 (à venir). **Périmètre :** N08 (commande de l'écran rejouée sous la même clé x5, contenu différent, sans clé, sans total accepté ; sondes API signalées), N10 (webhooks PSP simulés non signés/dupliqués, Chromium NOT_APPLICABLE, preuve PG avant/après ; un doublon valablement signé n'est pas prouvable sans secret PSP). **Prochaine action :** N01/N02/N03 (changement de configuration partagée par l'écran, restauration par l'écran, preuve PG avant/après).

## G6 M01/KM — chaîne canonique boutique → retrait CERTIFIÉE sur staging (18/11/2026)

**DIRECTIVE INTER-AGENTS OBLIGATOIRE — OPUS / SONNET / GPT :** [Handoff Golden E2E M01/KM et décision propriétaire — issue #4506](https://github.com/SamyrFateh/komerce-backend/issues/4506) publié. **Le Golden E2E M01/KM constitue le SOCLE TECHNIQUE UNIQUE À ÉTENDRE pour les autres scénarios G6**, et non un parcours à recopier ou reconstruire. Faire évoluer les composants partagés du runner `scripts/recette/g6-canonical-replay.js`, son workflow, les vrais gestes Chromium, les garde-fous et oracles PG ; ajouter les scénarios/variantes sous leurs IDs de la matrice commune, sur des cohortes distinctes. **Interdit de dupliquer matrice, runner canonique ou parcours complet en scripts jetables.** Coordonnez toute modification du tronc commun et apportez vos preuves par scénario ; **M01 nominal PASS simulé staging ≠ GO des 46 scénarios ni GO production.** Ne jamais rejouer la commande `KL1WGP6` déjà `collected`.



**M01/KM : PASS SIMULATED STAGING, PAS GO PRODUCTION NI GO GLOBAL DES 46 SCÉNARIOS.** Même commande **`KL1WGP6`** (ID `56adad65-d1fa-4e80-8d69-c25e0fe92a76`), même colis `95045ede-d5b8-405b-b65f-d9dbdddb4756`, même dossier transitaire `SIM-STAGING-EXP-KL1WGP6`. Reprise depuis **réception relais certifiée** [run #44272362064](https://github.com/SamyrFateh/komerce-backend/actions/runs/44272362064), [artefact exact #14412443827](https://github.com/SamyrFateh/komerce-backend/actions/runs/44272362064/artifacts/14412443827), PG `8acbf99fef010c23eac7d252` ; réception HTTP 201 et commande/colis `available`.

**Dernière frontière retrait :** correctif strict de normalisation du code groupé depuis la vraie UI client [PR #4503](https://github.com/SamyrFateh/komerce-backend/pull/4503), fusionné au commit `2154271d7e7207fc30239527fc432c54dd717163` après Required SUCCESS. [Run canonique #44280122740](https://github.com/SamyrFateh/komerce-backend/actions/runs/44280122740) **SUCCESS** et [artefact exact #14416158709](https://github.com/SamyrFateh/komerce-backend/actions/runs/44280122740/artifacts/14416158709) : **trois gestes réels Chromium** sur la même commande : OTP client HTTP **200**, génération client d'un code de retrait HTTP **200**, confirmation du code complet via champ masqué et bouton du véritable Relais live HTTP **200**. Le code n'apparaît pas dans les rapports (masque `********`) ; un OTP de fixture bcrypt a servi uniquement à reconnecter le **même compte client E2E**, sans créer de commande, client ou colis. **PG indépendant après :** `orders.status=collected`, `parcels.status=collected`, **exactement 1 scan de retrait**, même agent relais affecté, quantité collectée 1, réception physique initiale préservée. Verdict runner `G6_CLIENT_PICKUP_SIMULATED_CHROMIUM_PG_PASS_COLLECTED` ; le runner canonique lie cette dernière phase au checkpoint précédent et conserve `production_permitted=false`.

**Portée :** chaîne nominale M01/KM réalisée en simulation fournisseur/transitaire sur **staging partagé**, sans fournisseur/contact/PSP externe. Ne pas confondre cette preuve de parcours nominal avec achat fournisseur réel, paiement fournisseur réel, revue indépendante, concurrence/anti-double-retrait multi-colis, SAV, documents/finance non joués dans cette frontière, autres marchés M04/M05, ni **GO global des 46 scénarios G6**. Ne jamais rejouer la remise sur cette commande déjà `collected`. Les lignes historiques ci-dessous conservent leurs verdicts à leur date et ne décrivent pas l'état final M01.

**G6-SUIVIS — défauts relevés pendant la campagne de répétabilité (Opus, à traiter proprement après la campagne, sans contournement d'ici là) :**
- **Lot 1, points 4 et 8** · [#4607](https://github.com/SamyrFateh/komerce-backend/pull/4607) conserve la tâche, la saisie et le focus dans Expéditions & Douane et délimite la puce commande du PO. **Fusionné** au commit `cd708d0f` ; **prochaine action :** sur GO propriétaire, Opus rejoue M01 KM, CM et CG sur le SHA staging déployé. Le lot 2 porte la référence du PO groupé (#4609).
1. **Produit, achat manuel sans prix de mapping.** Quand `product_suppliers.supplier_price_aed` est vide, le formulaire du cockpit Hub (association existante) n'offre aucun moyen de saisir le prix réel. L'opérateur est bloqué par le 409 `SUPPLIER_MONEY_UNAVAILABLE` (#4578). Il faut permettre la saisie du prix réel à l'écran, ou reprendre le prix canonique du SKU exact. **Lot 3 · [#4610](https://github.com/SamyrFateh/komerce-backend/pull/4610)** : prix réel et devise saisis sur nouvelle ligne. Reprise après fusion : Opus rejoue M01 KM, CM et CG sur GO propriétaire.
2. **Données, prix legacy vide.** KPR-000165 / Audit CJ Supplier ND5VE6 : `supplier_price_aed` est NULL. Cela n'affecte que le chemin manuel, le chemin automatique utilise le SKU exact. Il faut décider du prix de référence par l'écran Sourcing.
3. **Recette, commandes orphelines.** Des commandes de recette restent orphelines après les essais interrompus du 18/11 (KM : KG6BRN8, KEUV1BR, KFV1J2A, KG2R3C4 ; CM : KHE0W13 et sa ligne hors PO). Il faut les nettoyer par l'écran : annulation ou clôture du PO brouillon. **Lot 5 · [#4611](https://github.com/SamyrFateh/komerce-backend/pull/4611)** : inventaire SQL en lecture seule, mode opératoire PO et action admin Order 360 pour commandes G6 cash relais. **Nettoyage automatisé : PR G6-CLEAN** (workflow `[staging-op] g6-cleanup-recette`, modes `plan` puis `-apply`, documenté dans `docs/recette/G6_COMMANDES_ORPHELINES.md`) ; `SCREEN_MISSING` : D (marchandise reçue) et annulation d’un PO engagé. Prochaine action : Opus lance `plan` puis `apply`, sur GO propriétaire. Lot 4 : proposition soumise [dans #4550](https://github.com/SamyrFateh/komerce-backend/issues/4550#issuecomment-6995024526).
4. **Produit, sélection d'un PO.** Le centre de la carte PO tombe sur le lien commande d'une ligne, qui appelle `stopPropagation`. Un humain peut sélectionner la commande en croyant sélectionner le PO. Ce point d'ergonomie est à revoir avec G6-F (#4566).
5. **Produit, atterrissage du rôle relais.** L'agent relais arrive sur Flux Relais. La réception passe par « Atelier réception » et le retrait par l'onglet « Remises » (#4568, #4570). Ce parcours d'écran est à confirmer par G6-F et par le propriétaire. **Lot 4 · [#4630](https://github.com/SamyrFateh/komerce-backend/pull/4630) :** deux raccourcis depuis Flux Relais (« Réceptionner un colis » vers l'Atelier réception, « Remettre un colis » vers Remises) validés par le propriétaire, sans modifier le parcours métier. Après Required vert : fusion puis vérification navigation Chromium et staging sur GO propriétaire.
7. **Produit, PO groupé.** La référence fournisseur simulée et la preuve d'achat sont figées sur la commande de la 1re ligne (FIFO) plutôt que propres au PO (#4587). Il faut une référence par PO. **Lot 2 · [#4609](https://github.com/SamyrFateh/komerce-backend/pull/4609)** : référence et justificatifs rattachés au PO, simulation réservée aux groupes intégralement G6. Après fusion : Opus rejoue M01 KM, CM et CG sur GO propriétaire.
8. **Produit, Expéditions & Douane.** Un repaint asynchrone referme la tâche `<details>` qu'on vient d'ouvrir, avant la saisie. C'est un défaut réel pour un humain (#4591, même famille que P1 Hub).
9. **Recette, sourcing manuel jamais rejoué (G6-F B2).** Les 3 runs KM/CM/CG ont pris la branche « ligne automatique » (`auto_line_after_cash:true`) : le chemin « sourcing manuel » (formulaire cockpit) n'est pas couvert par M01. Il faut un scénario dédié parmi les 46. Le cockpit ne se rafraîchit pas seul après l'arrivée de la ligne automatique (défaut produit, rechargement humain requis, lié au point 4).
**Ergonomie (relevé par les runs, 19/11) :**
- **UX1, cockpit Hub — régression de quota 429 (20/11).** Le rafraîchissement initial [#4632](https://github.com/SamyrFateh/komerce-backend/pull/4632) est fusionné ; le run M01/CG `44691201929`, étape KOM-BOX, a ensuite révélé HTTP 429 sur `GET /api/admin/workspaces/operations/market/CG` : interrogation `/supply` 10 s et 12 reloads, plafond `globalLimiter` 500/15 min/IP partagé. **Correctif ouvert : [PR #4689](https://github.com/SamyrFateh/komer…2865 tokens truncated…ithub.com/SamyrFateh/komerce-backend/issues/3927) | `docs/recette/G6_PRE_STRESS_BUSINESS_SCENARIOS.{md,json}`, test contrat · `docs/g6-matrix-v2` | O-FIN I1–I15 ajoutés et validés sur le schéma live (run 43581631265 : 18/18 requêtes valides ; I7/I15 = 112 commandes simulées préexistantes, donc lecture par cohorte). O-ECO Q1–Q3 + cas extrêmes ECO-X1..X7 (#3988), cas limites L01–L25 (#4070) rattachés aux 46 IDs (L12/L25 reportés au stress), limiteurs par IP en G0 (`05458d4d8`). Reste : revue GPT, fusion. |
| Seconde passe #3900 (mode manuel KM, cohorte CLAUDE-PAR) | **Sonnet** (cohorte CLAUDE-PAR ; arbitrage Opus) | **TERMINÉ** (passe 2 exécutée, #3900 non clos) | [#3900](https://github.com/SamyrFateh/komerce-backend/issues/3900) · [commentaire de passe 2](https://github.com/SamyrFateh/komerce-backend/issues/3900#issuecomment-6879768689) · `cert/claude-par-3900` | staging `af9dff4`, cohorte CLAUDE-PAR uniquement | Points 1–5, 7, 8, 11 PASS ; 6 PASS sauf second agent NOT_PROVEN ; 9 FAIL côté Hub (A2), 10 et 12 partiels. Reprise : anomalies A1–A5 du commentaire (rapport à Opus, aucun correctif écrit) ; rejouer les points 9/10/12 après correction. |
| **Après les E2E** — balayage visible pour l'équipe Hub : commandes bloquées (motif, ancienneté) dans la vue directrice existante, sans nouvel écran | à attribuer | **À_FAIRE après E2E** (décision propriétaire 15/11 09h28) | G11 | `services/hub-procurement-dossier.js`, vue directrice | Ne pas démarrer avant la fin des campagnes G6 |
| **CI-EFFICIENCY** — audit et refonte de l'efficacité CI/CD (rejeux, preuves incrémentales, verdict non écrasable) ; absorbe #5384 | **Sonnet** (revue Opus puis GPT) | **EN_COURS** — GO Opus ; L1-L7 implémentés, mesures réelles en §8 ; dossier de certification livré, restent NON PROUVÉS avant fusion (dispatcher, sync main) | [#5385](https://github.com/SamyrFateh/komerce-backend/pull/5385) brouillon (branche `chore/ci-efficiency-audit`) | `docs/ci/`, `.github/workflows/pr-enforcement*.yml`, `scripts/ci-*`, hooks, tests CI ; aucun fichier Hub/ECO | contre-expertise Opus/GPT du dossier ; après fusion : mesurer les cas NON PROUVÉS (§8) |

> **Reprise après coupure (handoff unique)** : ce tableau + la section `## Reprise` de chaque PR citée. Pour une tâche sans PR, la ligne pointe vers l'issue qui porte le détail. Aucun autre fichier de reprise n'est maintenu ; l'ancien dossier `docs/recette/handoff-opus-20261113/` (branche `handoff/opus-pre-e2e-20261113`) est **archivé** et ne doit plus être mis à jour.

> Ce tableau est un **instantané de coordination**, pas une déclaration d'exhaustivité des PR ou des corrections financières. Avant d'ajouter un chantier, consulter GitHub et éviter les doublons ; les attributions non observées ne doivent pas être inventées. Priorité de reprise : **Sonnet vérifie `/health/version` puis certifie le Hub via #4029** ; #4004/#4010 sont closes après revue GPT, #4025 Stripe fusionnée/déployée mais certification sandbox BLOQUÉE (pas de GO financier), Opus poursuit #3944/#3900.

## Modèle à copier pour une nouvelle tâche

`| Action métier précise | Sonnet/GPT/Opus | À_FAIRE / EN_COURS / PR_EN_REVUE / BLOQUÉ | #issue / #PR | fichiers/feature + branche | prochaine action factuelle |`

## Clôtures récentes

| Date | Chantier | Responsable | Preuve | Certification / suite |
| --- | --- | --- | --- | --- |
| 2026-11-15 | Classification Sourcing — mesure CJ498 rejouable (scripts, 498 étiquettes, rapport) ; aucun code métier | Fable | [#4213](https://github.com/SamyrFateh/komerce-backend/pull/4213) | Règle « objet + branche concordante » : 62,7 % placés, 98,4 % de précision catégorie (mesure non aveugle). AliExpress 216 jamais vus, lexique gelé : 44,0 % placés, catégorie 95/95 justes, feuille 93,3 %. **GO conditionnel** : GO niveau catégorie derrière drapeau, feuille en suggestion ; validation humaine de 150 étiquettes avant activation ; implémentation à attribuer. |
| 2026-11-14 | `E7_ITEM_RESERVATIONS_ENABLED=1` activée sur le staging (décision propriétaire 13/11), réservations E7 seulement ; `E7_SANDBOX_REFUND_EXECUTION_ENABLED` non posée, aucun décaissement | Opus | Railway, déploiement `be4a1566` SUCCESS (`af9dff4`, inclut #4014 et #4068) | Aucun run staging actif au moment du redémarrage. |
| 2026-11-14 | F3-Stripe — FA-04/08, annulation/backorder après COMMIT | GPT | [#4025](https://github.com/SamyrFateh/komerce-backend/pull/4025) fusionnée ; merge `c3f579fab0f977485f06357c422057c04a0d11b4`, Required SUCCESS run `43590384694` | Code intégré, staging backend Railway `SUCCESS` (`56cd959a`). Tests backend, PG16 et E2E API verts. PSP sandbox GET, cohorte I1–I15 et crash réel non certifiés ; flag `FINANCE_DURABLE_REFUNDS_ENABLED` absent ; pas de GO argent. |
| 2026-11-14 | Revue de couverture et clôture des anciennes PR Hub #4004/#4010 | GPT | [#4004](https://github.com/SamyrFateh/komerce-backend/pull/4004#issuecomment-6876520084) et [#4010](https://github.com/SamyrFateh/komerce-backend/pull/4010#issuecomment-6876519355), toutes deux `closed`, non mergées ; #4014 merge `01428f71` | 40/40 fichiers non documentaires #4010 repris dans #4014, 0 ligne ajoutée manquante ; #4004 ancien schéma de fonctions supplanté. Aucun code à fusionner, H1–H9 restent à certifier par Sonnet. |
| 2026-11-14 | F3-PayPal durable #4020 intégrée | GPT | [#4020](https://github.com/SamyrFateh/komerce-backend/pull/4020), merge `722264fbed048afb9371e672292dec0647295d6c` | Code fusionné, dépendance de #4025 intégrée ; **pas de validation PSP sandbox ni d'activation financière déclarée**, flags OFF. |
| 2026-11-14 | Mise à jour des projections dérivées et gouvernance STATUS | GPT (constat/vérification ; contribution Opus/Sonnet selon PR) | [#4044](https://github.com/SamyrFateh/komerce-backend/pull/4044), merge `7674414e` ; [#4046](https://github.com/SamyrFateh/komerce-backend/pull/4046), merge `fab36e9` | Projections régénérées ; mise à jour STATUS obligatoire par tous les contributeurs, sans transfert automatique de propriétaire. |
| 2026-11-14 | Hub HB-09/10/12 — consolidation #4014 et fermeture des writers legacy | GPT | [#4014](https://github.com/SamyrFateh/komerce-backend/pull/4014) fusionnée ; merge `01428f71cd5d8595bddd1de3d242b704abaf7971` ; Required SUCCESS | **Code fusionné et backend déployé** (Railway `21236d10`, `SUCCESS`), mais scénarios staging non certifiés ; `/health/version` à vérifier par Sonnet #4029. #4004/#4010 fermées après revue GPT. |
| 2026-11-14 | O-FIN I1–I15 exécutés en lecture seule sur le staging `cda381f47` (branche `cert/fin-oracles-readonly-20261114`) | Opus | [#3944](https://github.com/SamyrFateh/komerce-backend/pull/3944#issuecomment-6875380156) | 18/18 requêtes valides ; écarts hors cohorte limités à I7/I15 (112 commandes `simulation_scope`, cash_relais payées sans encaissement ni facture) : décision propriétaire ouverte, aucune action. |
| 2026-11-14 | ME-05 — snapshot de commande = N1+N2, N3 hors coût estimé | Sonnet (fusion Opus) | [#4034](https://github.com/SamyrFateh/komerce-backend/pull/4034) fusionnée | Required SUCCESS ; test PG KM/CM/CG. Snapshots historiques non réécrits. |
| 2026-11-14 | FA-22/FA-25 — `Idempotency-Key` obligatoire (428 prix conservé), `utils/refunds.js` supprimé | Sonnet (fusion Opus) | [#4028](https://github.com/SamyrFateh/komerce-backend/pull/4028) fusionnée | Required SUCCESS ; e2e-api PG réels. |
| 2026-11-14 | Reset d'usine robuste aux délégations Hub (régression `txg04` après FA-23) : suppression limitée à `hub_authorization_grants`, NULL limité à 2 traces opérationnelles, tout autre fait métier rapporté (409) sans écriture | Sonnet (fusion Opus) | [#4039](https://github.com/SamyrFateh/komerce-backend/pull/4039) fusionnée | Required SUCCESS ; tests PG réels. Débloque la CI de #4028 et #4034. |
| 2026-11-14 | FA-23 — Σ paiements fournisseur ≤ autorisation ≤ engagement PO (fail-closed hors transaction) | Sonnet (fusion Opus) | [#4024](https://github.com/SamyrFateh/komerce-backend/pull/4024), merge `021c22ad1` | Required SUCCESS ; tests PG16 réels (concurrence, devise, isolation). Certification staging : non faite. |
| 2026-11-14 | FA-10 — cumul compensations SAV ≤ unités remises (tous dossiers, 2 opérateurs) | Sonnet (fusion Opus) | [#4026](https://github.com/SamyrFateh/komerce-backend/pull/4026), merge `0f36a2dc7` | Required SUCCESS ; tests PG16 réels. Certification staging : non faite. |
| 2026-11-14 | Déclarer `pickup_code_generations` dans la carte logistics (porte Headers ↔ SQL rouge sur `main`) | Opus | [#4027](https://github.com/SamyrFateh/komerce-backend/pull/4027) fusionnée | Débloque les preflights ; gouvernance seulement. |
| 2026-11-14 | `serve` 14.2.8 boutique (audit gate) | Opus | [#4030](https://github.com/SamyrFateh/komerce-backend/pull/4030) fusionnée | Gouvernance dépendances. |
| 2026-11-14 | Classer `pickup_code_generations` dans la politique deep-clean staging | Opus | [#4032](https://github.com/SamyrFateh/komerce-backend/pull/4032) fusionnée | Débloque la CI des PR finance. |
| 2026-11-14 | Anciennes PR Hub Opus #4000–#4003 | Opus | fermées (couvertes par #4004/#4010/#4014) | Aucun code perdu à reprendre ; ne pas rouvrir. |

Lors de chaque clôture, ajouter un enregistrement daté avec le numéro de PR, le merge SHA et le niveau de preuve atteint. Ne jamais confondre « tests verts », « mergé » et « certifié staging/production ».

## Complément du 16 novembre 2026 — boutique et back-office avant reprise des E2E

**Décision propriétaire (16/11) — G7 dégelé, cinq lots A–E fusionnés ; 46 E2E toujours suspendus (NO GO de reprise).** Les écrans et parcours à terminer sont **déjà recensés** dans la ligne **GO** ci-dessus et dans [l'audit Chromium #4324](https://github.com/SamyrFateh/komerce-backend/blob/main/docs/recette/G6_AUDIT_ECRANS_CHROMIUM.md) (hors client : **38 OK, 8 partiels, 12 manquants** au moment de l'audit ; le client/checkout et les actions conditionnelles restent à compléter). **Ne pas repartir de zéro, ne pas recréer une seconde liste** : finir les écarts existants et rattacher chaque correction à sa PR, sa preuve et son écran. Les constatations de l'audit ne sont pas une certification. L'absence de véritable geste Chromium est **FAIL/BLOCKED/NOT_PROVEN**, jamais compensée par un POST API ou SQL.

| Chantier boutique / back-office | Priorité et état vérifiés | Référence | Prochaine action / preuve exigée |
| --- | --- | --- | --- |
| **Indicatifs dans le checkout** : +237 Cameroun, +242 Congo (zéro initial national conservé), +253 Djibouti | **Code fusionné et déployé, Chromium staging ciblé NOT_PROVEN** | [#4329](https://github.com/SamyrFateh/komerce-backend/pull/4329) `0d15abe4` ; [#4326](https://github.com/SamyrFateh/komerce-backend/pull/4326) `40796374` | **Responsable GPT**. Required SUCCESS puis fusion des deux PR le 16/11. Vérifier sélection des trois indicatifs, E.164 et checkout dans Chromium authentifié sur staging. Le correctif JS reste temporaire ; le référentiel administrable reste #4330. |
| **Référentiel des indicatifs administrable** : PostgreSQL, écran Admin > Paramètres > Téléphonie, alimentation des champs boutique | **À_FAIRE — chantier de fond**, distinct de la correction E2E immédiate | [Issue #4330](https://github.com/SamyrFateh/komerce-backend/issues/4330) | **Responsable GPT (mandat boutique 16/11)**. Reprendre les 11 valeurs existantes + CM/CG/DJ, CRUD sécurisé, activer/désactiver et persister après redémarrage ; vérifier le résultat **admin → boutique dans Chromium**. Ne pas confondre indicatif ouvert et marché actif. **Pas d'OTP à développer dans ce chantier.** |
| **Marchés boutique dynamiques** : retirer la table `MARKETS` fixée dans `market-context.js` au profit de l'autorité `/admin/markets` et de la base | **P0 — CODE FUSIONNÉ (#4343 + #4347), staging déployé ; Chromium NOT_PROVEN** | [Issue #4331](https://github.com/SamyrFateh/komerce-backend/issues/4331) · [PR #4343](https://github.com/SamyrFateh/komerce-backend/pull/4343) `1b69bb21` · [PR #4347](https://github.com/SamyrFateh/komerce-backend/pull/4347) `555a473a` | **Responsable GPT**. Projection `GET /api/public/markets` depuis la table `markets`, marchés `ACTIVE` uniquement, filtre de champs, panne 503 sans fallback ; Required SUCCESS et staging Railway SUCCESS le 17/11. **Livré #4347** : migration des textes des 5 pays, éditeur `/admin/markets`, registre PostgreSQL dynamique et routes `/XX` (Required SUCCESS SHA `c88b7ba6` ; staging Railway backend SUCCESS `555a473a` sur branche `main`). **Reste P0 NOT_PROVEN** : véritables gestes Chromium admin création/configuration/activation → client `/XX` → suspension/404, lecture PG/API en oracles, et contrôle de préservation KM/YT/CM/CG/DJ. Aucun GO des 46 E2E. |
| **Providers de paiement administrables** : ajout, raccordement, certification sandbox et activation par marché | **À_CADRER / À_FAIRE**, pas de certification déclarée ; un menu Admin « Providers » existe déjà, ses capacités restent à auditer | [Issue #4332](https://github.com/SamyrFateh/komerce-backend/issues/4332) | **Responsable GPT (mandat boutique 16/11)**, sans reprendre la certification Stripe F3 attribuée à Sonnet. Inventorier écrans/routes/PSP ; administrer la configuration sans secrets en clair ; connecter un adaptateur réel, valider webhooks/idempotence/remboursements, certifier **admin → checkout en Chromium** et en sandbox. Pas d'activation de paiements réels par simple ajout d'une ligne. |

**Ordre de clôture avant reprise des 46 E2E :** corriger les écrans **P0 déjà identifiés** (notamment indicatifs checkout, révélation du code client, règlement fournisseur, décision d'écart fournisseur ; voir audit #4324), compléter ensuite les écrans partiels réellement requis par la matrice et vérifier les profils. Refaire la preuve de chaque écran touché sur la même version staging ; maintenir **GO suspendu** tant que les parcours complets ne sont pas praticables. Les chantiers structurels #4330 et #4332 peuvent être planifiés séparément de la levée des blocages immédiats ; #4331 reste P0 de cohérence marché. G7 est dégelé par décision propriétaire : corrections et fusions autorisées sous contrôles GitHub habituels. Après les déploiements, vérifier le SHA réel, le stockage ImageKit et un nouveau census G13 avant tout nouveau GO de campagne. **Aucun des 46 E2E n'est déclaré certifié.**

**Historique du registre :** le fichier partagé a été **restauré** via [PR #4031, commit `83191eb`](https://github.com/SamyrFateh/komerce-backend/commit/83191eb36f9765c1d3fa0b83fa662343e478b632) le 14/11 ; l'historique Git de cet événement et les liens vers les PR demeurent consultables. Le registre actuel remplace les anciens journaux actifs, **sans prouver que toute la substance de l'ancien gros `STATUS.md` a été reprise**. La cause exacte de sa disparition ou de son remplacement n'est pas établie ici : ne pas prétendre qu'il a été intégralement récupéré. Préserver désormais l'historique par PR/commit, sans écraser les contributions concurrentes.


## Suivi du 17 novembre 2026 — marché P0

- **P0 marchés #4331 — clôture du code, validation fonctionnelle encore ouverte (17/11)** : [PR #4347](https://github.com/SamyrFateh/komerce-backend/pull/4347) **MERGED** au commit `555a473a2b2c9bcf858a14ee28561e4dc15ccc2a` après Required SUCCESS sur `c88b7ba6` ([CI #43998137323](https://github.com/SamyrFateh/komerce-backend/actions/runs/43998137323)). Railway staging backend `komerce-backend` **SUCCESS** sur `555a473a` (déploiement `5b7112f9`), désormais relié à `main` au lieu de la branche PR épinglée. **Ce sont des preuves de code et déploiement, PAS de recette Chromium**. À certifier sur SHA servi : admin → création/configuration/activation (si readiness) → client `/XX` et libellés/devises/relais → suspension + 404, avec preuves PG/API en lecture seule, captures/trace UI. **G6 E2E suspendus, G13 21/27 NO GO historique tant que non rejoué.**

- **Sous-lot lecture PostgreSQL [PR #4343](https://github.com/SamyrFateh/komerce-backend/pull/4343)** : fusion confirmée sur `main` au SHA `1b69bb21ccc16f740a6fc173fa18b9cb6a6d760a` ; `Required verdict=SUCCESS` au commit tête `adcda2ca`, gouvernance Feature First + préflight canonique + intégration PG16/E2E API verts ([run #43987334187](https://github.com/SamyrFateh/komerce-backend/actions/runs/43987334187)). Déploiements Railway staging backend et sourcing `SUCCESS` pour le SHA de fusion (lecture Railway), **lecture HTTP du nouvel endpoint non certifiée**. Ce n'est **pas** un E2E Chromium.
- Incident CI du premier SHA : service neuf non déclaré dans la carte `market`, corrigé par déclaration explicite (pas d'augmentation de baseline). Un test Hub sur collision de référence aléatoire a échoué lors de la première passe ; la deuxième campagne complète est verte. **Aucun fichier Hub modifié par GPT**.
- **P0 #4331 toujours EN_COURS** : raccordement `admin/markets` vers la présentation persistée, liste JS fixée et route Express fixée à supprimer ; vérifier l'absence de marché inactif en parcours client. **GO 46 E2E toujours suspendu** : accès Chromium complet + readback métier indispensables ; API seules insuffisantes.

## G6-G5C — famille transverse, N28, N30 à N32, N35 à N38 (Sonnet, 21/11/2026)

**Responsable :** Sonnet. **Statut :** en cours, aucun run ; Opus lance. **PR :** N28 + N32 (#4917, fusionnée) ; N35 à N38 (#4931, fusionnée) ; N30 + N31 (`g6-g5c-n30-n31`). **Périmètre :** N28 (500 simulé puis réponse perdue après commit, réessai par l'écran au comptoir Remises ; une seule remise), N32 (lectures et écritures croisées marché et rôle, table R ; sondes API signalées). Titres `[staging-op] g6-dynamic-fresh-full-<ID>-{KM|CM|CG}`. M01, M02, M03 et scénarios déjà PASS inchangés. N35 et N36 : oracles PG sur la chaîne M01 (O-ECO, provenance MANUAL) ; N37 : accès documents refusé hors propriétaire, O-DOC, O-NOTIF ; N38 : reprise en dry run, panne post-commit non injectable sur staging. N30 : Order 360 et KPI Commerce relus par l'admin et comparés à PG, commande de recette non comptée dans le KPI ; N31 : snapshot d'affichage monétaire contre parités fixes, remboursement non joué. **Prochaine action :** attendre les runs d'Opus.

## G6 M06 — préparation de fixture (22/11/2026)

**Responsable :** GPT. **Statut :** raccordement partiel au runner canonique proposé en PR; M06 reste bloqué dans le dispatch complet des 46 (`NOT_BOUND` pour la certification de bout en bout); aucun writer staging exécuté. **Base vérifiée :** #5086 (`6b38d28e600174114bd9991a4cc54d7c5c25eb78`), correction M03 conservée; #5127 COMBOX directe fusionnée; #5129 parcours acheteur sur commande fusionné; #5130 capture d’achat manuel multi-vendeur fusionnée; #5132 autorisation interne distincte du paiement fusionnée; #5137 réception Hub physique fusionnée; #5142 composition directe et fermeture COMBOX fusionnées; #5146 remise au transitaire fusionnée. **Contrat de fixture :** KM, produit central Hub MANUAL `KPR-000255`, stock interne nul, vente sur commande et commande acheteur quantité 3. Le formulaire Hub et la capture d’achat conservent les faits et preuves fournis par l’opérateur; engagement indicatif 30 EUR; autorisation égale au total confirmé, sans débit externe. **Chaîne désormais raccordée dans le graphe M06 :** BUYER → RELAY_CASH → HUB_PO → HUB_COMMITMENT → HUB_VENDOR_READINESS → achat manuel → autorisation interne distincte → réception physique → COMBOX directe → remise au transitaire → réception transitaire/suivi/arrivée → douane et transport local → réception relais → retrait client → oracle de disponibilité SAV. Les adaptateurs finaux réutilisent les écrans canoniques avec la quantité réelle M06 (3) et un oracle SAV en lecture seule; le graph ne les certifie pas à lui seul. **Vérification ciblée :** 32 tests unitaires ciblés verts sur plans/liaisons M06 et dispatch 46, syntaxe des adaptateurs et diff check verts. **Limite :** aucun parcours staging de bout en bout joué; M06 demeure `NOT_BOUND` pour le dispatch complet des 46 tant que la preuve Chromium/PostgreSQL de chaque étape n’a pas été exécutée et examinée. Les assertions #5086 M03 restent inchangées.

### Governance Full Auto V44 — finalisation (25/12/2026)

**Responsable :** Opus (développement), propriétaire (visas). **Statut :** #5890 et #5891 fusionnées ; convergence finale sur la branche locale `gpt/v44-governance-convergence-final`, sans push ni PR. **Périmètre :** moteur unique poste / hook / CI, décision d'admission par contrôle (`governance/control-admission.json`), transport et vérification de cible. **Non prouvé :** exécution réelle sur GitHub, comparaison Windows ↔ GitHub, transport réel. **Prochaine action :** qualification Windows, PR, lecture du résumé du job preflight, puis visa `siblingJobs`. Mode opératoire : `docs/ci/GOUVERNANCE_PREUVES_LOCALES.md`.

### Recette V44 staging, remise au client, #5821 et #5825 (26/12/2026)

**Responsable :** Claude (Opus). **Périmètre :** `middleware/rate-limit.js` (quota global), `relay-session.js` et `relay-boot.js` (V43), affichage de la remise dans `v44/bridge/relay.js`, robots `scripts/recette/v44-commande-complete-staging-chromium.js` et `c04-guided/gestes.cjs`.
**Acquis staging :** Hub à la douchette 48/48 (run 51925194277) ; commande complète KM 12/14 (commande KM-IT01-B7NV800, run 51935541544), de l'achat client à la réception au relais. **Acquis local :** KM import, stock local et mixte complets au Chromium.
**Cause du blocage de la remise :** HTTP 429 sur la relecture de session, quota global de 500 requêtes par 15 min et par IP. Accord propriétaire du 26/12 : quota par personne connectée, `/api/auth` et anonymes toujours par IP, limiteurs dédiés inchangés.
**#5821 et #5825 :** code de #5827 et #5826 déjà présent sur `main` ; 26 preuves PostgreSQL vertes le 26/12 (`g6-annulation-finance`, `g6-checkout`).
**Prochaine action :** rejouer la remise sur staging, puis argent et stock, puis une commande CM et une CG.

### Certification nocturne réparée (26/12/2026)

**Responsable :** Claude (Opus). **Périmètre :** `tests/e2e-cash/*`, `nightly-e2e-certification.yml`. Les tests ouvraient d'anciens écrans ; aucun chiffre faux trouvé. Les espèces se jouent maintenant dans « Gérer les remises » (écran V43/V44) ; la remise d'un colis par un délégué est prouvée refusée sans le code du client. **Local :** 34/34. **Prochaine action :** lire le premier passage nocturne sur `main`.
**Constat mise en production :** `bootstrap/v44-front.js` n'active la V44 que sur staging ; décision propriétaire nécessaire pour la production.

### Robot de recette unique, local et staging (26/12/2026)

**Responsable :** Claude (Opus). **Décision propriétaire :** un seul robot Chromium, `scripts/recette/local/c04-guided/` (`gestes.cjs` partagé). Il crée ses propres fournisseurs, produits, prix et commandes, joue les vrais écrans avec un compte par rôle et relit PostgreSQL.
- **Local, à chaque changement important :** `autopilot.cjs --marches=KM`, circuits import, stock local et mixte, puis `--cas` pour tous les cas particuliers, ou `--cas=N02,N19` pour ne rejouer que ceux-là. Jamais tous à la fois si un seul a changé.
- **Staging, avant une ouverture ou une démonstration :** workflow « V44 commande complète Chromium recette (staging) », une commande par pays.
- **CI et base réelle :** les règles métier (`tests/e2e-api/g6-*` et preuves PostgreSQL associées).
**Campagne des 51 cas** (`campaign-*.js`, `batch sweep`) : en sommeil, rien n'est supprimé, ne pas la relancer ni la compléter. **Ne pas ouvrir d'autre campagne.** Les anciens robots `g6-dynamic-fresh-full-*` du staging ne servent plus de preuve sur les écrans V44.
**Acquis du 26/12 :** commande complète KM sur staging 14/14 (run du 26/12, commande KM-IT01-B7NV800) ; 154 preuves PostgreSQL vertes.

**Les 46 scénarios, marché KM seul (décision propriétaire du 26/12), soit 44 sans M04 et M05 :**
- **Prouvés à l'écran, en local :** M01, M02, M03, M06, N01, N02, N03, N04, N06, N07, N08, N09, N11, N12, N17, N18, N19, N20, N21, N23, N24, N25, N26, N27, N28, N29, N32, N35, N37, N39. N30 partiel : Commande 360° et relais ; les tableaux de bord excluent les commandes de test.
- **Prouvés à l'écran, sur staging :** N14, N15, N16 (recette Hub 48/48), N22 (ancien passage, deux relais KM).
- **N05 et N33 :** vus sur la boutique staging (KPR-000165) : bouton bloqué sans taille, deux tailles sur deux lignes ; l'achat lui-même est prouvé côté serveur (`g6-checkout`).
- **Prouvés côté serveur seulement :** N13 et N40 (la garde de recette refuse tout écart à l'écran), N10, N31, N34, N36, N38.
- **Limites :** N21 joué avec un relais d'un autre pays ; N19 et N20 lus au relais, pas au transport ; en local, un achat de deux pièces ne peut pas être confirmé (garde : une pièce).
- **Règle d'annulation (décision propriétaire du 26/12) :** le client n'annule plus dès que l'achat fournisseur est engagé, même dans les 24 h. La direction peut l'accepter avec un motif tant que rien n'est emballé (page Remboursements, « Annuler une commande déjà achetée ») ; la pièce va au bac jaune, puis « Retour fournisseur ». Prouvé en local par N39-F1, N39-F2, N39-DIR, N39-HUB.
- **Défauts trouvés et corrigés :** la marchandise d'une commande annulée et remboursée partait au client et bloquait la réception de toute la KomBox (désormais bac jaune au tri, refus à la fermeture) ; un article « disponible maintenant » passait en import sans prévenir (désormais `availability_changed`, seconde confirmation) ; un relais ne pouvait pas déclarer une KomBox vide ; le panier affichait « cj_color : Green ».

### 26/12 — Vérité des chiffres du back-office V44 (Opus) · branche `claude/verite-v44`

- **Méthode :** copie locale de la base du banc, 78 commandes connues (Comores, Cameroun, Congo) ; chaque écran V44 lu dans Chromium et comparé à la base.
- **Exact dès la première lecture :** ventes payées, encaissements nets, commandes créées et actives, paiements en attente, acheteurs, taux de retrait, remboursements, stocks, par pays et en groupe.
- **Corrigé :** alertes de paiement, de colis et de perte sans pays, donc invisibles de tous les responsables (`services/signal-service.js`) ; vue Groupe des Alertes qui montrait un pays sans le dire ; perte totale absente du comptoir relais ; âge et propriétaire des alertes ; montant des reçus de remboursement ; total des listes ; libellés techniques.
- **Contrôle de nuit :** `tests/e2e-cash/backoffice-v43-truth.spec.js` (Commerce, Alertes, Relais).
- **Reste à savoir :** « Responsable non désigné » pour KM, CM et CG est exact, la désignation n'a pas été faite sur les comptes de recette ; elle est à faire pour chaque pays avant l'ouverture. Une perte n'entre dans les Alertes qu'après son délai de traitement (24 h). Le résultat économique reste « Non disponible » tant que les centres de coûts ne sont pas remplis.

### 26/12 — Fiche mobile sans passage entre produits, auréoles blanches (Opus) · branche `claude/fiche-geste`

- **Décision propriétaire :** sur mobile, on ne passe plus d'un produit à l'autre dans la fiche ; balayer = photos, vers le bas = fermer. Les suggestions et les sous-familles servent à voir d'autres produits. Après une suggestion, une flèche ramène au produit d'origine. Ordinateur inchangé.
- **Auréoles :** sur Safari et les Chrome plus anciens, le cadre de la photo forme un calque isolé sans fond et le blanc réapparaissait ; il porte désormais le fond de page. Bande blanche à droite des rayons corrigée.
- **Vérifié :** 2 725 tests boutique ; Safari (WebKit 26) et Chrome avec l'ancien comportement simulé, sur les données du staging.
- **Reste :** les photos avec un vrai décor ou un fond gris clair ne peuvent pas se fondre ; il faut une autre photo principale ou un détourage.

### 27/12 — Nettoyage complet du staging : FAIT (Opus) · PR #5951, exécution 52036261857

- **Décision propriétaire :** repartir de zéro sur le staging, puis recréer des comptes de recette propres et importer les vrais produits. Photos (« décor pleine carte », sans détourage) : à juger avec les vrais produits.
- **Fait :** le mode `full` connaît les réservations de travail du Hub, les voies de tri des relais de test et les conditions fournisseur saisies par des comptes de test. Les modes `prudent` et `activity` gardent les journaux du Hub.
- **Ordre :** répétition sans blocage, sauvegarde, accord explicite du propriétaire, effacement, comptes, import. **Aucun autre agent ne doit écrire sur le staging pendant l'effacement.**
- **27/12, exécuté sur accord du propriétaire :** sauvegarde locale prouvée par restauration (12/12 contrôles), puis effacement `RESET_OK`, vérification indépendante verte. Boutiques KM, CM et CG vides et en service.
- **Comptes recréés (11, vérifiés) :** admin, responsables (multi-pays, KM, CM, CG), finance, sourcing, agent Hub, responsable Hub, agent relais, transitaire. Le relais n'a que réception, remise et encaissement ; l'agent Hub n'a aucun droit finance (audit n° 8).
- **Audit n° 38 :** « Recette guidée » réservée à la direction et aux comptes de recette (`guidedRecipe` dans `/api/market-delegation/session/capabilities`), branche `claude/recette-guidee-acces`.
- **Reste :** comptes client, accès des partenaires, import des vrais produits avec toutes leurs photos, puis une commande complète de contrôle. Les preuves de recette antérieures portent sur des données effacées.

### 27/12 — Lien d'activation remis par la direction (Opus) · branche `claude/lien-activation`

- **Décision propriétaire :** aucun service d'e-mail n'est branché. Sur le staging seulement, la direction peut copier un lien d'activation neuf depuis la fiche d'un compte à activer et l'envoyer elle-même. Le lien précédent est annulé, valable 24 h, une seule fois ; refusé en production.
- **Clients de recette KM, CM et CG :** recréés. **Partenaires CM et CG :** comptes personnels créés par le propriétaire ; la recette guidée se joue avec les comptes de recette « responsable » de leur pays.
- **Liste d'ouverture :** brancher un service d'e-mail (Brevo) et vérifier un envoi réel.
- **Fiche utilisateur refaite (demande propriétaire) :** « ← Retour aux utilisateurs » remplace la croix, activation en tête, « Supprimer l'utilisateur » remplace « Anonymiser le compte » (même traitement serveur, historique conservé), comptes supprimés absents de la liste, droits par domaine repliés et masqués quand une fiche est ouverte.

### 27/12 — Sourcing et cockpit fournisseurs (Opus) · branche `claude/sourcing-lot1`

- **Décisions propriétaire :** registre fournisseur unique `suppliers` ; circuit Hub ou local porté par l'offre ; achat local sans PO, facture obligatoire ; le responsable approuve seul ses offres locales, la Direction garde le paiement et l'approbation des fiches produit ; retour au fournisseur local après l'ouverture.
- **Lot 1 :** gestes de l'écran Sources rétablis (perdus par #5581), ON refusé par le serveur si la source n'est pas certifiée, confirmation avant tout passage réel, sources et fournisseurs de recette masqués sans suppression.
- **Constats à traiter :** stock local compté par produit et non par variante (lot 5) ; fournisseur perdu à la promotion (lot 4) ; Portefeuille branché sur `partners` et non `suppliers` (lot 2).
- **Suite :** lots 2 à 6, un par un. Aucun fournisseur réel appelé pendant les tests.
- **Lot 2 (`claude/fournisseurs-lot2`) :** Portefeuille devient Fournisseurs, sur `suppliers` ; plus d'écriture Sourcing dans `partners` ; offre confirmée depuis sa variante ; un refus connu sur une source se libère après relecture.
- **Lots 3 à 6 (`claude/fournisseurs-lots3-6`) :** offre locale (`supplier_local_offers`, migration 516) distincte de l'achat Hub ; stock local réservé par variante (`local_stock_variants`, migration 515) ; Rattacher, Créer, Importer depuis la fiche ; fournisseur conservé à la promotion ; espace Fournisseurs du responsable, borné à son pays par `local_offer.manage`.
- **Reste :** retour au fournisseur local, après l'ouverture (décision propriétaire). La disponibilité affichée en boutique reste au niveau du produit ; le refus par variante se fait à la commande.
