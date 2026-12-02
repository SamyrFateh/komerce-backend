# Inventaire V42 : écran x rôle x état (pixel)

Généré par `node tests/e2e/pixel-v42/inventory-md.js` (scénarios : `tests/e2e/pixel-v42/scenarios.js`). Viewport 1440x900, deviceScaleFactor 1, horloge de la maquette figée. Le shell admin et le bandeau prototype sont exclus ; seul le contenu du poste est comparé. Les captures sont recadrées sur la racine du poste (maquette : `#app` ; app : racine du poste).

## États (départ et avancés, mesurés)
| Id | Rôle | Écran | Chemin maquette | Route / état app | Écart pixel |
|---|---|---|---|---|---|
| direction/tableau | Responsable Hub | Opérations (6 colonnes) | sélecteur d’acteur ; onglet Opérations | hub : /admin/hub, GET /api/hub/board | 4.511 % (47287 px) |
| direction/po-engagement | Responsable Hub | Dossier PO · Engagement (CM-PO-0143) | carte Achats CM-PO-0143 | clic carte [data-hub-po-v8-card] | 86.491 % (1347955 px) |
| direction/po-confirmation | Responsable Hub | Dossier PO · Achat/Confirmation fournisseur (CG-PO-027B) | carte Achats CG-PO-027B | clic carte | 89.332 % (1392235 px) |
| direction/po-reception-km0142 | Responsable Hub | Dossier PO · Réception & contrôle, Point d’attention, paiement/bilan (KM-PO-0142) | carte Réception Hub KM-PO-0142 | clic carte | 72.21 % (1231087 px) |
| direction/po-reception-km0090 | Responsable Hub | Dossier PO · Réception partielle / étiquetage (KM-PO-0090) | carte KM-PO-0090 | clic carte | 71.509 % (1114464 px) |
| direction/po-reception-cm0088 | Responsable Hub | Dossier PO · Réception (CM-PO-0088) | carte CM-PO-0088 | clic carte | 71.473 % (1113896 px) |
| direction/po-reception-km0091 | Responsable Hub | Dossier PO · Étiquetage & vérification (KM-PO-0091) | carte KM-PO-0091 | clic carte | 82.313 % (2067695 px) |
| direction/arrivage-groupe | Responsable Hub | Arrivage groupé LIV-NOV-2408 | carte arrivage groupé | clic carte livraison | 65.887 % (955199 px) |
| direction/atelier-multi-kombox | Responsable Hub | Atelier multi-KOMBOX | carte Atelier multi-KOMBOX | [data-hub-multi-kombox] | état app non atteint : navigation sans effet : le rendu est identique au tableau |
| direction/constitution-depart | Responsable Hub | Constitution du départ (KM · AJ01 · M) | carte de groupe Emballage | clic carte de groupe | 81.34 % (1550012 px) |
| direction/exceptions | Responsable Hub | Exceptions | bouton Exceptions (n) | bouton Exceptions | 73.89 % (460424 px) |
| direction/historique-po | Responsable Hub | Historique PO | bouton Historique PO | bouton Historique PO | 64.828 % (323523 px) |
| agent/tableau | Agent Hub | Opérations (6 colonnes) | sélecteur d’acteur ; onglet Opérations | hub : /admin/hub, GET /api/hub/board | 4.155 % (52010 px) |
| agent/po-engagement | Agent Hub | Dossier PO · Engagement (CM-PO-0143) | carte Achats CM-PO-0143 | clic carte [data-hub-po-v8-card] | 86.543 % (1524908 px) |
| agent/po-confirmation | Agent Hub | Dossier PO · Achat/Confirmation fournisseur (CG-PO-027B) | carte Achats CG-PO-027B | clic carte | 86.544 % (1524912 px) |
| agent/po-reception-km0142 | Agent Hub | Dossier PO · Réception & contrôle, Point d’attention, paiement/bilan (KM-PO-0142) | carte Réception Hub KM-PO-0142 | clic carte | 79.206 % (1604294 px) |
| agent/po-reception-km0090 | Agent Hub | Dossier PO · Réception partielle / étiquetage (KM-PO-0090) | carte KM-PO-0090 | clic carte | 72.767 % (1293329 px) |
| agent/po-reception-cm0088 | Agent Hub | Dossier PO · Réception (CM-PO-0088) | carte CM-PO-0088 | clic carte | 72.752 % (1293050 px) |
| agent/po-reception-km0091 | Agent Hub | Dossier PO · Étiquetage & vérification (KM-PO-0091) | carte KM-PO-0091 | clic carte | 82.263 % (2246468 px) |
| agent/arrivage-groupe | Agent Hub | Arrivage groupé LIV-NOV-2408 | carte arrivage groupé | clic carte livraison | 69.834 % (1155531 px) |
| agent/atelier-multi-kombox | Agent Hub | Atelier multi-KOMBOX | carte Atelier multi-KOMBOX | [data-hub-multi-kombox] | 80.044 % (1668133 px) |
| agent/constitution-depart | Agent Hub | Constitution du départ (KM · AJ01 · M) | carte de groupe Emballage | clic carte de groupe | 79.734 % (1661671 px) |
| agent/exceptions | Agent Hub | Exceptions | bouton Exceptions (n) | bouton Exceptions | 67.973 % (516413 px) |
| agent/historique-po | Agent Hub | Historique PO | bouton Historique PO | bouton Historique PO | 55.145 % (350537 px) |
| direction/gestion | Responsable Hub | Gestion (page unique dans la maquette ; 4 rubriques dans l’app) | bouton Gestion | [data-hub-v8-manage] | 58.861 % (542369 px) |
| agent/scanner-actif | Agent Hub | Scanner téléphone activé | bouton Activer le scanner | bouton du panneau Scanner téléphone | 13.441 % (168636 px) |
| relais/reception-tri | Relais | Relais · Réception & tri | acteur relay (onglet par défaut) | relay : /admin/relais-live?market=KM | 57.373 % (471869 px) |
| relais/remise-client | Relais | Relais · Remise client | onglet Remise client | relay : ?tab=handover | 72.594 % (814628 px) |
| relais/scanner-actif | Relais | Scanner téléphone activé | bouton Activer le scanner | bouton du panneau Scanner téléphone | 58.68 % (482616 px) |
| transitaire/tableau | Transitaire | Opérations (6 colonnes) | sélecteur d’acteur ; onglet Opérations | hub : /admin/hub, GET /api/hub/board | 82.331 % (474979 px) |
| transitaire/scanner-actif | Transitaire | Scanner téléphone activé | bouton Activer le scanner | bouton du panneau Scanner téléphone | 94.111 % (577206 px) |
| direction/expedition-kombox-scellee | Responsable Hub | Tableau, KOMBOX scellée (Expédition) | état S : KM-AJ01-M-001 scellée | projection logistics_work (boxes_to_attach) | 6.19 % (64892 px) |
| direction/expedition-confiee | Responsable Hub | Expédition confiée au transitaire | état S : EXP-001 handed | projection logistics_work / shipping-customs | 6.189 % (64877 px) |
| direction/relais-recu | Responsable Hub | Tableau, Réception Relais | état S : KOMBOX départ attesté, arrivée | projection relay_reception | 4.536 % (47548 px) |
| direction/exceptions-ouvertes | Responsable Hub | Exceptions, une ouverte | état S : EX-001 todo | bouton Exceptions | 73.503 % (458012 px) |
| direction/po-anomalie | Responsable Hub | Dossier PO avec défaut signalé (KM-PO-0090) | état S : EX-001 todo | clic carte | 66.629 % (1083913 px) |
| relais/kombox-arrivee | Relais | Relais · KOMBOX arrivée à contrôler | état S : départ attesté + arrival | relay-shipments | 57.357 % (471739 px) |
| relais/remise-client-prete | Relais | Relais · Remise client, articles triés | état S : relaySorted + relayDone | relay ?tab=handover | 74.657 % (837779 px) |
| transitaire/expedition-confiee | Transitaire | Expédition confiée au transitaire | état S : EXP-001 handed | projection logistics_work / shipping-customs | 82.611 % (484849 px) |
| transitaire/expedition-acceptee | Transitaire | Expédition acceptée, chargée | état S : EXP-001 accepted + carrierLoaded | shipping-customs/.../international | 82.614 % (484866 px) |

## Reste à couvrir
| État | Chemin maquette / besoin |
|---|---|
| Dossier PO : récapitulatif (tiroir), 3 vues | clic « Récapitulatif » puis onglets : non joué (tiroir) |
| Gestion | en attente d’arbitrage propriétaire (page unique maquette, 4 rubriques app) |

## Écarts résiduels justifiés (tableaux Direction et Agent, direction/tableau 4,5 % et agent/tableau 4,2 %)
- Onglet Opérations : la maquette est un cadre + bouton interne, l'app un seul bouton de même gabarit ; contour et ombre intérieure équivalents, anticrénelage différent.
- Titre : h2 dans l'app, h1 dans la maquette (sémantique d'accessibilité conservée).
- Carte CM-PO-0151 (ambre) et KM-PO-0142 (ambre + date « 29 nov., 10:00 ») : la maquette déduit le risque d'un seuil de montant et d'une date d'arrivée attendue ; ni l'un ni l'autre n'est projeté par la lecture /api/hub/board. Affichage « Non projeté » conservé, rien d'inventé.
- Hypothèse de fixture à arbitrer : la maquette retire du tableau les PO « soldées » (physiquement) ; le serveur ne projette pas `physical_settled` (aucun producteur côté services). La fixture le fournit pour comparer ; en réel, ces PO resteraient en Réception Hub.
- QR de test du prototype : masqué côté maquette (artefact de prototype, absent de l'app).

## Écarts fonctionnels non alignés (à arbitrer)
- Relais : la barre de recherche COMBOX/commande et les liens Réception locale, Incidents et SAV, Vue de secours existent dans l'app, pas dans la maquette ; le sous-titre porte le code relais (AJ01) que le contexte de test ne projette pas.
- Transitaire : le panneau « chaîne internationale » et les sections de suivi sous la carte n'existent pas dans la maquette.
- Dossier PO : l'app ouvre un panneau sous le tableau (lecture des articles « Non projeté », notes) ; la maquette remplace le tableau par une page (Point d'attention, tuiles, tableau de réception, commentaires). Refonte structurelle plus données d'articles et de commentaires non projetées par la lecture du tableau : non entamée.

Notes : la maquette « Gestion » est une page unique (pas 7 onglets) ; l'app a 4 rubriques. Un état « non atteint » signifie que le chemin app n'a pas produit un rendu distinct du tableau.
