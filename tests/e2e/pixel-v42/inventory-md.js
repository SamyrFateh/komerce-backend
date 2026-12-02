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
  ['Arrivage partiel accepté', 'PO reçue en partie puis « accepter l’arrivage partiel » ; absent de main'],
  ['Point d’attention (bandeau)', 'PO avec ligne en défaut/manquant ; absent de main'],
  ['Atelier / Constitution : KOMBOX scellée, expédition créée, remise transitaire', 'S avancé : boxes sealed, ships building/handed'],
  ['Relais : KOMBOX arrivée, tri unitaire, remise client avec QR de retrait', 'S avancé : ships accepted/departed, relayReceipt'],
  ['Transitaire : expédition confiée, manifeste, attestations de départ', 'S avancé : ships handed/accepted'],
  ['Exceptions : une exception ouverte par catégorie (5 colonnes)', 'S avancé : exceptions[] non vide'],
  ['Dossier PO : récapitulatif (tiroir), 3 vues', 'clic « Récapitulatif » puis onglets'],
];
fs.writeFileSync(path.join(DIR, 'INVENTAIRE.md'), `# Inventaire V42 : écran x rôle x état (pixel)

Généré par \`node tests/e2e/pixel-v42/inventory-md.js\` (scénarios : \`tests/e2e/pixel-v42/scenarios.js\`). Viewport 1440x900, deviceScaleFactor 1, horloge de la maquette figée. Le shell admin et le bandeau prototype sont exclus ; seul le contenu du poste est comparé. Les captures sont recadrées sur la racine du poste (maquette : \`#app\` ; app : racine du poste).

## États du jeu de départ (mesurés)
| Id | Rôle | Écran | Chemin maquette | Route / état app | Écart pixel |
|---|---|---|---|---|---|
${rows.join('\n')}

## États avancés (fixture d'état à construire en P1, non mesurés)
| État | Chemin maquette / besoin |
|---|---|
${ADV.map(a => `| ${a[0]} | ${a[1]} |`).join('\n')}

Notes : la maquette « Gestion » est une page unique (pas 7 onglets) ; l'app a 4 rubriques. Un état « non atteint » signifie que le chemin app n'a pas produit un rendu distinct du tableau.
`);
