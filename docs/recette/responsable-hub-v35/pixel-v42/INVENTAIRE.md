# Inventaire V42 : écran x rôle x état (pixel)

Généré par `node tests/e2e/pixel-v42/inventory-md.js` (scénarios : `tests/e2e/pixel-v42/scenarios.js`). Viewport 1440x900, deviceScaleFactor 1, horloge de la maquette figée. Le shell admin et le bandeau prototype sont exclus ; seul le contenu du poste est comparé. Les captures sont recadrées sur la racine du poste (maquette : `#app` ; app : racine du poste).

## États (départ et avancés, mesurés)
| Id | Rôle | Écran | Chemin maquette | Route / état app | Écart pixel |
|---|---|---|---|---|---|
| direction/tableau | Responsable Hub | Opérations (6 colonnes) | sélecteur d’acteur ; onglet Opérations | hub : /admin/hub, GET /api/hub/board | 60.952 % (700982 px) |
| direction/po-engagement | Responsable Hub | Dossier PO · Engagement (CM-PO-0143) | carte Achats CM-PO-0143 | clic carte [data-hub-po-v8-card] | 69.813 % (732817 px) |
| direction/po-confirmation | Responsable Hub | Dossier PO · Achat/Confirmation fournisseur (CG-PO-027B) | carte Achats CG-PO-027B | clic carte | 62.987 % (539118 px) |
| direction/po-reception-km0142 | Responsable Hub | Dossier PO · Réception & contrôle, Point d’attention, paiement/bilan (KM-PO-0142) | carte Réception Hub KM-PO-0142 | clic carte | 91.264 % (1555925 px) |
| direction/po-reception-km0090 | Responsable Hub | Dossier PO · Réception partielle / étiquetage (KM-PO-0090) | carte KM-PO-0090 | clic carte | 88.81 % (1384095 px) |
| direction/po-reception-cm0088 | Responsable Hub | Dossier PO · Réception (CM-PO-0088) | carte CM-PO-0088 | clic carte | 88.813 % (1384146 px) |
| direction/po-reception-km0091 | Responsable Hub | Dossier PO · Étiquetage & vérification (KM-PO-0091) | carte KM-PO-0091 | clic carte | 93.063 % (2337723 px) |
| direction/arrivage-groupe | Responsable Hub | Arrivage groupé LIV-NOV-2408 | carte arrivage groupé | clic carte livraison | 77.641 % (1060665 px) |
| direction/atelier-multi-kombox | Responsable Hub | Atelier multi-KOMBOX | carte Atelier multi-KOMBOX | [data-hub-multi-kombox] | état app non atteint : navigation sans effet : le rendu est identique au tableau |
| direction/constitution-depart | Responsable Hub | Constitution du départ (KM · AJ01 · M) | carte de groupe Emballage | clic carte de groupe | 91.904 % (1751326 px) |
| direction/exceptions | Responsable Hub | Exceptions | bouton Exceptions (n) | bouton Exceptions | 99.717 % (621354 px) |
| direction/historique-po | Responsable Hub | Historique PO | bouton Historique PO | bouton Historique PO | 95.305 % (475620 px) |
| agent/tableau | Agent Hub | Opérations (6 colonnes) | sélecteur d’acteur ; onglet Opérations | hub : /admin/hub, GET /api/hub/board | 59.128 % (814358 px) |
| agent/po-engagement | Agent Hub | Dossier PO · Engagement (CM-PO-0143) | carte Achats CM-PO-0143 | clic carte [data-hub-po-v8-card] | 70.377 % (630815 px) |
| agent/po-confirmation | Agent Hub | Dossier PO · Achat/Confirmation fournisseur (CG-PO-027B) | carte Achats CG-PO-027B | clic carte | 70.343 % (630515 px) |
| agent/po-reception-km0142 | Agent Hub | Dossier PO · Réception & contrôle, Point d’attention, paiement/bilan (KM-PO-0142) | carte Réception Hub KM-PO-0142 | clic carte | 97.517 % (1975193 px) |
| agent/po-reception-km0090 | Agent Hub | Dossier PO · Réception partielle / étiquetage (KM-PO-0090) | carte KM-PO-0090 | clic carte | 95.36 % (1694875 px) |
| agent/po-reception-cm0088 | Agent Hub | Dossier PO · Réception (CM-PO-0088) | carte CM-PO-0088 | clic carte | 95.355 % (1694791 px) |
| agent/po-reception-km0091 | Agent Hub | Dossier PO · Étiquetage & vérification (KM-PO-0091) | carte KM-PO-0091 | clic carte | 96.984 % (2648480 px) |
| agent/arrivage-groupe | Agent Hub | Arrivage groupé LIV-NOV-2408 | carte arrivage groupé | clic carte livraison | 83.402 % (1278893 px) |
| agent/atelier-multi-kombox | Agent Hub | Atelier multi-KOMBOX | carte Atelier multi-KOMBOX | [data-hub-multi-kombox] | 95.429 % (1988761 px) |
| agent/constitution-depart | Agent Hub | Constitution du départ (KM · AJ01 · M) | carte de groupe Emballage | clic carte de groupe | 95.22 % (1984404 px) |
| agent/exceptions | Agent Hub | Exceptions | bouton Exceptions (n) | bouton Exceptions | 90.624 % (688498 px) |
| agent/historique-po | Agent Hub | Historique PO | bouton Historique PO | bouton Historique PO | 79.491 % (505293 px) |
| direction/gestion | Responsable Hub | Gestion (page unique dans la maquette ; 4 rubriques dans l’app) | bouton Gestion | [data-hub-v8-manage] | 69.628 % (641577 px) |
| agent/scanner-actif | Agent Hub | Scanner téléphone activé | bouton Activer le scanner | bouton du panneau Scanner téléphone | 59.874 % (824633 px) |
| relais/reception-tri | Relais | Relais · Réception & tri | acteur relay (onglet par défaut) | relay : /admin/relais-live?market=KM | 67.026 % (561536 px) |
| relais/remise-client | Relais | Relais · Remise client | onglet Remise client | relay : ?tab=handover | 88.413 % (1005696 px) |
| relais/scanner-actif | Relais | Scanner téléphone activé | bouton Activer le scanner | bouton du panneau Scanner téléphone | 68.193 % (571316 px) |
| transitaire/tableau | Transitaire | Opérations (6 colonnes) | sélecteur d’acteur ; onglet Opérations | hub : /admin/hub, GET /api/hub/board | 57.296 % (339758 px) |
| transitaire/scanner-actif | Transitaire | Scanner téléphone activé | bouton Activer le scanner | bouton du panneau Scanner téléphone | état app non atteint : navigation sans effet : le rendu est identique au tableau |
| direction/expedition-kombox-scellee | Responsable Hub | Tableau, KOMBOX scellée (Expédition) | état S : KM-AJ01-M-001 scellée | projection logistics_work (boxes_to_attach) | 62.391 % (717530 px) |
| direction/expedition-confiee | Responsable Hub | Expédition confiée au transitaire | état S : EXP-001 handed | projection logistics_work / shipping-customs | 62.391 % (717530 px) |
| direction/relais-recu | Responsable Hub | Tableau, Réception Relais | état S : KOMBOX départ attesté, arrivée | projection relay_reception | 60.952 % (700978 px) |
| direction/exceptions-ouvertes | Responsable Hub | Exceptions, une ouverte | état S : EX-001 todo | bouton Exceptions | 99.717 % (621354 px) |
| direction/po-anomalie | Responsable Hub | Dossier PO avec défaut signalé (KM-PO-0090) | état S : EX-001 todo | clic carte | 83.741 % (1305101 px) |
| relais/kombox-arrivee | Relais | Relais · KOMBOX arrivée à contrôler | état S : départ attesté + arrival | relay-shipments | 67.896 % (568829 px) |
| relais/remise-client-prete | Relais | Relais · Remise client, articles triés | état S : relaySorted + relayDone | relay ?tab=handover | 88.902 % (1011265 px) |
| transitaire/expedition-confiee | Transitaire | Expédition confiée au transitaire | état S : EXP-001 handed | projection logistics_work / shipping-customs | 57.296 % (339758 px) |
| transitaire/expedition-acceptee | Transitaire | Expédition acceptée, chargée | état S : EXP-001 accepted + carrierLoaded | shipping-customs/.../international | 57.296 % (339758 px) |

## Reste à couvrir
| État | Chemin maquette / besoin |
|---|---|
| Dossier PO : récapitulatif (tiroir), 3 vues | clic « Récapitulatif » puis onglets : non joué (tiroir) |
| Gestion | en attente d’arbitrage propriétaire (page unique maquette, 4 rubriques app) |

Notes : la maquette « Gestion » est une page unique (pas 7 onglets) ; l'app a 4 rubriques. Un état « non atteint » signifie que le chemin app n'a pas produit un rendu distinct du tableau.
