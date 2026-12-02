# Inventaire V42 : écran x rôle x état (pixel)

Généré par `node tests/e2e/pixel-v42/inventory-md.js` (scénarios : `tests/e2e/pixel-v42/scenarios.js`). Viewport 1440x900, deviceScaleFactor 1, horloge de la maquette figée. Le shell admin et le bandeau prototype sont exclus ; seul le contenu du poste est comparé. Les captures sont recadrées sur la racine du poste (maquette : `#app` ; app : racine du poste).

## États du jeu de départ (mesurés)
| Id | Rôle | Écran | Chemin maquette | Route / état app | Écart pixel |
|---|---|---|---|---|---|
| direction/tableau | Responsable Hub | Opérations (6 colonnes) | sélecteur d’acteur ; onglet Opérations | hub : /admin/hub, GET /api/hub/board | 67.004 % (828815 px) |
| direction/po-engagement | Responsable Hub | Dossier PO · Engagement (CM-PO-0143) | carte Achats CM-PO-0143 | clic carte [data-hub-po-v8-card] | 72.521 % (828135 px) |
| direction/po-confirmation | Responsable Hub | Dossier PO · Achat/Confirmation fournisseur (CG-PO-027B) | carte Achats CG-PO-027B | clic carte | 66.47 % (621200 px) |
| direction/po-reception-km0142 | Responsable Hub | Dossier PO · Réception & contrôle, Point d’attention, paiement/bilan (KM-PO-0142) | carte Réception Hub KM-PO-0142 | clic carte | 91.522 % (1680348 px) |
| direction/po-reception-km0090 | Responsable Hub | Dossier PO · Réception partielle / étiquetage (KM-PO-0090) | carte KM-PO-0090 | clic carte | 89.793 % (1512840 px) |
| direction/po-reception-cm0088 | Responsable Hub | Dossier PO · Réception (CM-PO-0088) | carte CM-PO-0088 | clic carte | 89.797 % (1512896 px) |
| direction/po-reception-km0091 | Responsable Hub | Dossier PO · Étiquetage & vérification (KM-PO-0091) | carte KM-PO-0091 | clic carte | 93.563 % (2497917 px) |
| direction/arrivage-groupe | Responsable Hub | Arrivage groupé LIV-NOV-2408 | carte arrivage groupé | clic carte livraison | 79.355 % (1179281 px) |
| direction/atelier-multi-kombox | Responsable Hub | Atelier multi-KOMBOX | carte Atelier multi-KOMBOX | [data-hub-multi-kombox] | état app non atteint : navigation sans effet : le rendu est identique au tableau |
| direction/constitution-depart | Responsable Hub | Constitution du départ (KM · AJ01 · M) | carte de groupe Emballage | clic carte de groupe | 92.048 % (1864972 px) |
| direction/exceptions | Responsable Hub | Exceptions | bouton Exceptions (n) | bouton Exceptions | 99.607 % (698525 px) |
| direction/historique-po | Responsable Hub | Historique PO | bouton Historique PO | bouton Historique PO | 95.852 % (565913 px) |
| agent/tableau | Agent Hub | Opérations (6 colonnes) | sélecteur d’acteur ; onglet Opérations | hub : /admin/hub, GET /api/hub/board | 64.932 % (961195 px) |
| agent/po-engagement | Agent Hub | Dossier PO · Engagement (CM-PO-0143) | carte Achats CM-PO-0143 | clic carte [data-hub-po-v8-card] | 74.43 % (732034 px) |
| agent/po-confirmation | Agent Hub | Dossier PO · Achat/Confirmation fournisseur (CG-PO-027B) | carte Achats CG-PO-027B | clic carte | 74.394 % (731684 px) |
| agent/po-reception-km0142 | Agent Hub | Dossier PO · Réception & contrôle, Point d’attention, paiement/bilan (KM-PO-0142) | carte Réception Hub KM-PO-0142 | clic carte | 97.484 % (2112667 px) |
| agent/po-reception-km0090 | Agent Hub | Dossier PO · Réception partielle / étiquetage (KM-PO-0090) | carte KM-PO-0090 | clic carte | 95.445 % (1823831 px) |
| agent/po-reception-cm0088 | Agent Hub | Dossier PO · Réception (CM-PO-0088) | carte CM-PO-0088 | clic carte | 95.445 % (1823843 px) |
| agent/po-reception-km0091 | Agent Hub | Dossier PO · Étiquetage & vérification (KM-PO-0091) | carte KM-PO-0091 | clic carte | 96.996 % (2808843 px) |
| agent/arrivage-groupe | Agent Hub | Arrivage groupé LIV-NOV-2408 | carte arrivage groupé | clic carte livraison | 83.717 % (1388771 px) |
| agent/atelier-multi-kombox | Agent Hub | Atelier multi-KOMBOX | carte Atelier multi-KOMBOX | [data-hub-multi-kombox] | 95.515 % (2111266 px) |
| agent/constitution-depart | Agent Hub | Constitution du départ (KM · AJ01 · M) | carte de groupe Emballage | clic carte de groupe | 95.381 % (2108297 px) |
| agent/exceptions | Agent Hub | Exceptions | bouton Exceptions (n) | bouton Exceptions | 94.287 % (794272 px) |
| agent/historique-po | Agent Hub | Historique PO | bouton Historique PO | bouton Historique PO | 83.698 % (612266 px) |
| direction/gestion | Responsable Hub | Gestion (page unique dans la maquette ; 4 rubriques dans l’app) | bouton Gestion | [data-hub-v8-manage] | 72.531 % (744691 px) |
| agent/scanner-actif | Agent Hub | Scanner téléphone activé | bouton Activer le scanner | bouton du panneau Scanner téléphone | 65.513 % (969803 px) |
| relais/reception-tri | Relais | Relais · Réception & tri | acteur relay (onglet par défaut) | relay : /admin/relais-live?market=KM | 75.318 % (735346 px) |
| relais/remise-client | Relais | Relais · Remise client | onglet Remise client | relay : ?tab=handover | 87.801 % (1129057 px) |
| relais/scanner-actif | Relais | Scanner téléphone activé | bouton Activer le scanner | bouton du panneau Scanner téléphone | 76.394 % (745851 px) |
| transitaire/tableau | Transitaire | Opérations (6 colonnes) | sélecteur d’acteur ; onglet Opérations | hub : /admin/hub, GET /api/hub/board | 70.514 % (479002 px) |
| transitaire/scanner-actif | Transitaire | Scanner téléphone activé | bouton Activer le scanner | bouton du panneau Scanner téléphone | 68.093 % (510892 px) |

## États avancés (fixture d'état à construire en P1, non mesurés)
| État | Chemin maquette / besoin |
|---|---|
| Arrivage partiel accepté | PO reçue en partie puis « accepter l’arrivage partiel » ; absent de main |
| Point d’attention (bandeau) | PO avec ligne en défaut/manquant ; absent de main |
| Atelier / Constitution : KOMBOX scellée, expédition créée, remise transitaire | S avancé : boxes sealed, ships building/handed |
| Relais : KOMBOX arrivée, tri unitaire, remise client avec QR de retrait | S avancé : ships accepted/departed, relayReceipt |
| Transitaire : expédition confiée, manifeste, attestations de départ | S avancé : ships handed/accepted |
| Exceptions : une exception ouverte par catégorie (5 colonnes) | S avancé : exceptions[] non vide |
| Dossier PO : récapitulatif (tiroir), 3 vues | clic « Récapitulatif » puis onglets |

Notes : la maquette « Gestion » est une page unique (pas 7 onglets) ; l'app a 4 rubriques. Un état « non atteint » signifie que le chemin app n'a pas produit un rendu distinct du tableau.
