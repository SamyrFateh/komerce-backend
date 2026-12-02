/**
 * @brief Régénère docs/recette/responsable-hub-v35/pixel-v42/INVENTAIRE.md depuis scenarios.js et rapport.json.
 * @usage node tests/e2e/pixel-v42/inventory-md.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { SCENARIOS } = require('./scenarios');
const DIR = path.join(__dirname, '..', '..', '..', 'docs', 'recette', 'responsable-hub-v35', 'pixel-v42');
const rep = JSON.parse(fs.readFileSync(path.join(DIR, 'rapport.json'), 'utf8')).resultats;
const byId = Object.fromEntries(rep.map(r => [r.id, r]));
const WHAT = {
  tableau: ['Opérations (6 colonnes)', 'sélecteur d’acteur ; onglet Opérations', 'hub : /admin/hub, GET /api/hub/board'],
  'po-engagement': ['Dossier PO · Engagement (CM-PO-0143)', 'carte Achats CM-PO-0143', 'clic carte [data-hub-po-v8-card]'],
  'po-confirmation': ['Dossier PO · Achat/Confirmation fournisseur (CG-PO-027B)', 'carte Achats CG-PO-027B', 'clic carte'],
  'po-reception-km0142': ['Dossier PO · Réception & contrôle, Point d’attention, paiement/bilan (KM-PO-0142)', 'carte Réception Hub KM-PO-0142', 'clic carte'],
  'po-reception-km0090': ['Dossier PO · Réception partielle / étiquetage (KM-PO-0090)', 'carte KM-PO-0090', 'clic carte'],
  'po-reception-cm0088': ['Dossier PO · Réception (CM-PO-0088)', 'carte CM-PO-0088', 'clic carte'],
  'po-reception-km0091': ['Dossier PO · Étiquetage & vérification (KM-PO-0091)', 'carte KM-PO-0091', 'clic carte'],
  'arrivage-groupe': ['Arrivage groupé LIV-NOV-2408', 'carte arrivage groupé', 'clic carte livraison'],
  'atelier-multi-kombox': ['Atelier multi-KOMBOX', 'carte Atelier multi-KOMBOX', '[data-hub-multi-kombox]'],
  'constitution-depart': ['Constitution du départ (KM · AJ01 · M)', 'carte de groupe Emballage', 'clic carte de groupe'],
  exceptions: ['Exceptions', 'bouton Exceptions (n)', 'bouton Exceptions'],
  'historique-po': ['Historique PO', 'bouton Historique PO', 'bouton Historique PO'],
  gestion: ['Gestion (page unique dans la maquette ; 4 rubriques dans l’app)', 'bouton Gestion', '[data-hub-v8-manage]'],
  'scanner-actif': ['Scanner téléphone activé', 'bouton Activer le scanner', 'bouton du panneau Scanner téléphone'],
  'expedition-kombox-scellee': ['Tableau, KOMBOX scellée (Expédition)', 'état S : KM-AJ01-M-001 scellée', 'projection logistics_work (boxes_to_attach)'],
  'expedition-confiee': ['Expédition confiée au transitaire', 'état S : EXP-001 handed', 'projection logistics_work / shipping-customs'],
  'expedition-acceptee': ['Expédition acceptée, chargée', 'état S : EXP-001 accepted + carrierLoaded', 'shipping-customs/.../international'],
  'relais-recu': ['Tableau, Réception Relais', 'état S : KOMBOX départ attesté, arrivée', 'projection relay_reception'],
  'exceptions-ouvertes': ['Exceptions, une ouverte', 'état S : EX-001 todo', 'bouton Exceptions'],
  'po-anomalie': ['Dossier PO avec défaut signalé (KM-PO-0090)', 'état S : EX-001 todo', 'clic carte'],
  'kombox-arrivee': ['Relais · KOMBOX arrivée à contrôler', 'état S : départ attesté + arrival', 'relay-shipments'],
  'remise-client-prete': ['Relais · Remise client, articles triés', 'état S : relaySorted + relayDone', 'relay ?tab=handover'],
  'reception-tri': ['Relais · Réception & tri', 'acteur relay (onglet par défaut)', 'relay : /admin/relais-live?market=KM'],
  'remise-client': ['Relais · Remise client', 'onglet Remise client', 'relay : ?tab=handover'],
};
const ROLE = { direction: 'Responsable Hub', agent: 'Agent Hub', relais: 'Relais', transitaire: 'Transitaire' };
const rows = SCENARIOS.map(s => {
  const [r, k] = s.id.split('/'), w = WHAT[k] || (r === 'transitaire' && k === 'tableau' ? ['Transitaire · expéditions confiées', 'acteur transit', 'transit : /admin/workspaces/shipping-customs?market=KM'] : [k, '', '']);
  const m = byId[s.id];
  const res = !m ? 'non joué' : m.statut === 'mesuré' ? `${m.pct} % (${m.diffPixels} px)` : `${m.statut} : ${m.raison || ''}`;
  return `| ${s.id} | ${ROLE[r]} | ${w[0]} | ${w[1]} | ${w[2]} | ${res} |`;
});
const ADV = [
  ['Dossier PO : récapitulatif (tiroir), 3 vues', 'clic « Récapitulatif » puis onglets : non joué (tiroir)'],
  ['Gestion', 'en attente d’arbitrage propriétaire (page unique maquette, 4 rubriques app)'],
];fs.writeFileSync(path.join(DIR, 'INVENTAIRE.md'), `# Inventaire V42 : écran x rôle x état (pixel)

Généré par \`node tests/e2e/pixel-v42/inventory-md.js\` (scénarios : \`tests/e2e/pixel-v42/scenarios.js\`). Viewport 1440x900, deviceScaleFactor 1, horloge de la maquette figée. Le shell admin et le bandeau prototype sont exclus ; seul le contenu du poste est comparé. Les captures sont recadrées sur la racine du poste (maquette : \`#app\` ; app : racine du poste).

## États (départ et avancés, mesurés)
| Id | Rôle | Écran | Chemin maquette | Route / état app | Écart pixel |
|---|---|---|---|---|---|
${rows.join('\n')}

## Reste à couvrir
| État | Chemin maquette / besoin |
|---|---|
${ADV.map(a => `| ${a[0]} | ${a[1]} |`).join('\n')}

## Écarts résiduels justifiés (tableaux Direction et Agent, direction/tableau 4,5 % et agent/tableau 4,2 %)
- Onglet Opérations : la maquette est un cadre + bouton interne, l'app un seul bouton de même gabarit ; contour et ombre intérieure équivalents, anticrénelage différent.
- Titre : h2 dans l'app, h1 dans la maquette (sémantique d'accessibilité conservée).
- Carte CM-PO-0151 (ambre) et KM-PO-0142 (ambre + date « 29 nov., 10:00 ») : la maquette déduit le risque d'un seuil de montant et d'une date d'arrivée attendue ; ni l'un ni l'autre n'est projeté par la lecture /api/hub/board. Affichage « Non projeté » conservé, rien d'inventé.
- Bilan physique soldé : le serveur n'a aucun producteur de `physical_settled` (règle 5, fixture sans champ inventé, contrat dans tests/unit/pixel-v42-fixture-contract.test.js). La maquette retire du tableau les PO soldées, l'app les garde en Réception Hub : écart justifié (≈ +9 points sur direction/tableau), à arbitrer si une projection serveur est souhaitée.
- QR de test du prototype : masqué côté maquette (artefact de prototype, absent de l'app).

## Écarts fonctionnels non alignés (à arbitrer)
- Relais : la barre de recherche COMBOX/commande et les liens Réception locale, Incidents et SAV, Vue de secours existent dans l'app, pas dans la maquette ; le sous-titre porte le code relais (AJ01) que le contexte de test ne projette pas.
- Transitaire : le panneau « chaîne internationale » et les sections de suivi sous la carte n'existent pas dans la maquette.
- Dossier PO : le tableau reste masqué sous un dossier actif (régression `display:grid` corrigée) ; en réception Direction la page suit la maquette (en-tête, frise, tuiles, tableau, étiquetage). Restent : carte Commentaires du dossier (l'app a des notes par étape, pas de fil), phases Achats (panneaux Achats et Validation fournisseur en deux colonnes, lecture `/supply` à simuler), parcours Agent (rédacteur), tuiles Conformes et À étiqueter « Non projeté » (non produits par la lecture du tableau), vignette emoji et nom de marché de la maquette (non projetés).

Notes : la maquette « Gestion » est une page unique (pas 7 onglets) ; l'app a 4 rubriques. Un état « non atteint » signifie que le chemin app n'a pas produit un rendu distinct du tableau.
`);
