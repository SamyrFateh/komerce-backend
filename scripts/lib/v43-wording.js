'use strict';
/**
 * @file scripts/lib/v43-wording.js
 * @brief Vocabulaire affiché par le back-office : une seule table, appliquée par le builder V43 à la fin de la génération.
 * La maquette gelée reste intacte ; les empreintes des manifestes sont recalculées sur le texte réellement servi.
 * Pour changer un mot à l'écran : modifier cette table, puis relancer `node scripts/v43-front-build.js`.
 */
const crypto = require('crypto');
const sha = text => crypto.createHash('sha256').update(text).digest('hex');

// Une donnée absente reste dite absente, jamais zéro : seul le mot change, il doit se comprendre sans formation.
const EVERYWHERE = [
  [/Non projetée?s?/g, 'Non disponible'],
  [/non projetée?s?/g, 'non disponible'],
  [/\bKomBox(es)?\b/g, 'KOMBOX'],
];

const BY_FILE = {
  'communications/b5-reference.js': [
    ["<td>${esc(r.date)}</td>", "<td>${esc(/^\\d{4}-/.test(r.date)?new Date(r.date.replace(' ','T')+'Z').toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):r.date)}</td>"],
  ],
  'ops/ops-reference.js': [
    ["['COMBOX',E.NP", "['KOMBOX',E.NP"],
    ["Réception, contrôle, COMBOX", "Réception, contrôle, KOMBOX"],
    ["Population et horizon à certifier", "Calcul pas encore disponible"],
    ["'Couverture jalons'", "'Étapes suivies'"],
    ["'Colis DB, pas COMBOX'", "'Colis entre le Hub et le relais'"],
    ["'Attendus non certifiés ; absence ≠ zéro'", "'Étapes attendues par commande : pas encore calculées'"],
    ["Population justificative à raccorder", "Calcul pas encore disponible"],
    ["Non projetée<br>Voir Commande 360", "Suivi dans<br>Commande 360"],
    ["commandes positionnées · 9 sous-étapes · 5 phases observées. Chaque commande a une seule position actuelle.", "commande(s) en cours. Chacune apparaît dans une seule étape, celle où elle se trouve maintenant."],
    ["Projection de supervision uniquement. Remise client non projetée ; aucun zéro inventé. Source serveur control_chain, compteurs = population du drill, inconnus explicites, unités et COMBOX distinctes.", "Cliquez sur une étape pour voir ses commandes. La remise au client se suit dans Commande 360. Les commandes de test ne sont pas comptées."],
  ],
  'hub/hub-render.js': [
    ["${os.map(o=>esc(o.ref)).join(' · ')}</span>", "${os.slice(0,3).map(o=>esc(o.ref)).join(' · ')}${os.length>3?' · +'+(os.length-3):''}</span>"],
    ["${btn('Encaisser un paiement','v43-tab','cash','primary')}", "${btn(INIT._relay?.canScan||INIT._relay?.exec?.cash?.length?'Encaisser un paiement':'Voir les paiements attendus','v43-tab','cash','primary')}"],
    ["clients du relais affecté uniquement.", "${INIT._relay?.canScan?'clients de votre relais.':'clients des relais de ce marché.'}"],
    ["<span class=\"count\">${cards.length}</span></h3><div class=\"v14lane-owner\">", "<span class=\"count\">${cards.length-(label==='Emballage'?1:0)}</span></h3><div class=\"v14lane-owner\">"],
  ],
  'commerce/commerce-reference.js': [
    ["Cohorte création · wallet inclus", "Commandes créées sur la période, portefeuille inclus"],
    ["Population justificative à raccorder", "Calcul pas encore disponible"],
    ["' · cohorte création'", "' · commandes créées'"],
    ["simpleTable(['Produit','Unités vendues','Valeur lignes'],E.assortment())", "(E.assortment().length?simpleTable(['Produit','Unités vendues','Valeur lignes'],E.assortment()):'<p class=\"note\">Aucune vente sur cette période.</p>')"],
    ["Prix LOCAL_ACTIVE manquant", "Prix pays manquant"],
    ["Taux non certifié · dénominateur à qualifier", "Taux pas encore calculé"],
    ["Mois UTC · provisoire", "Mois en cours · provisoire"],
    ["Mois UTC · période indépendante", "Mois en cours, quelle que soit la période choisie"],
  ],
  'pilot/pilot-reference.js': [
    ["Cohorte création · wallet inclus", "Commandes créées sur la période, portefeuille inclus"],
    ["Population justificative à raccorder", "Calcul pas encore disponible"],
    ["' · cohorte création'", "' · commandes créées'"],
    ["Prix LOCAL_ACTIVE manquant", "Prix pays manquant"],
    ["Taux non certifié · dénominateur à qualifier", "Taux pas encore calculé"],
    ["Mois UTC · provisoire", "Mois en cours · provisoire"],
    ["Mois UTC · période indépendante", "Mois en cours, quelle que soit la période choisie"],
  ],
};

/** Applique la table aux modules générés et réaligne les empreintes déjà écrites dans les manifestes. */
function applyWording(writes) {
  const resigned = new Map();
  for (const [rel, data] of Object.entries(writes)) {
    if (!/\.(js|html)$/.test(rel)) continue;
    const before = data.toString('utf8');
    let after = before;
    for (const [from, to] of BY_FILE[rel] || []) {
      if (!from || after.includes(to) && !after.includes(from)) continue;
      after = after.replaceAll(from, to);
    }
    for (const [from, to] of EVERYWHERE) after = after.replace(from, to);
    if (after === before) continue;
    writes[rel] = after;
    resigned.set(sha(before), sha(after));
    const start = before.indexOf('window.V43HubRender');
    if (rel === 'hub/hub-render.js' && start >= 0) resigned.set(sha(before.slice(start)), sha(after.slice(after.indexOf('window.V43HubRender'))));
  }
  for (const rel of Object.keys(writes).filter(name => name.endsWith('.json'))) {
    let text = writes[rel].toString('utf8');
    for (const [from, to] of resigned) text = text.replaceAll(from, to);
    writes[rel] = text;
  }
  return writes;
}

module.exports = { applyWording, BY_FILE, EVERYWHERE };
