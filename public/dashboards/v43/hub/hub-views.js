/**
 * Autres actions du Hub V43 (hors #app) : gestes réels ABSENTS ou non encore portés par un bouton de la maquette (les autres passent par hub-gestures.js) ; formulaires dont les envois passent par V43HubWriter (W.*) ; garde, refus et relecture = serveur (voir hub-boot.js).
 * Options des listes = identifiants lus par l'adaptateur (INIT._hub) ; aucun calcul, aucune donnée locale. Aucune balise form (CSP). Un geste sans writer serveur est fermé et listé, jamais feint.
 */
(function (root) {
  'use strict';
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = 'Non projeté';
  const inp = (n, l, x) => '<label class="field">' + l + '<input name="' + n + '" autocomplete="off"' + (x || '') + '></label>';
  const chk = (n, l) => '<label class="field"><input type="checkbox" name="' + n + '"> ' + l + '</label>';
  const go = (k, l) => '<button type="button" class="btn" data-w="' + k + '">' + l + '</button><output data-w-out aria-live="polite"></output>';
  const opt = (v, l) => '<option value="' + E(v) + '">' + E(l) + '</option>';
  const sel = (n, l, os, empty) => '<label class="field">' + l + '<select name="' + n + '">' + (os.length ? os.join('') : opt('', empty)) + '</select></label>';
  const block = (name, title, body) => '<div data-wform="' + name + '"><h3>' + title + '</h3>' + body + '</div>';
  /** Fermés : aucun writer serveur, donc aucun geste (le serveur répond 410 ou la maquette n'a pas d'équivalent). */
  const CLOSED = [
    ['Réception déclarative (sans scan)', 'fermée côté serveur (410 DECLARATIVE_RECEIVE_CLOSED) : la réception passe par le scan du colis fournisseur'],
    ['Envoi de notifications client, invitations d’équipe, pièces jointes à une PO', 'aucun writer serveur raccordé à ce poste : geste fermé'],
  ];
  function gestures(H) {
    const closed = '<section class="card" data-v43-closed><h2>Gestes fermés</h2><ul>' + CLOSED.map(c => '<li><b>' + E(c[0]) + '</b> : ' + E(c[1]) + '.</li>').join('') + '</ul></section>';
    if (!H || !H.canWrite) return closed;
    const pos = (H.pos || []).map(p => opt(p.id, p.reference + (p.market ? ' · ' + p.market : '')));
    const poM = (H.pos || []).map(p => opt(p.market + '|' + p.id, p.reference + ' · ' + p.market));
    const bx = (H.boxes || []).map(b => opt(b.market + '|' + b.id, b.market + ' · ' + b.reference + ' · ' + (b.state || NP)));
    const fl = (H.fillable || []).map(f => opt(f.market + '|' + f.allocation_id + '|' + f.from_unit_id, f.market + ' · ' + (f.product || NP) + ' · ' + (f.order || NP) + ' · ×' + (f.quantity == null ? NP : f.quantity)));
    const al = (H.fillable || []).map(f => opt(f.market + '|' + f.allocation_id, f.market + ' · ' + (f.product || NP) + ' · ' + (f.order || NP)));
    const mk = (H.markets || []).map(c => opt(c, c));
    const mkt = sel('market', 'Marché', mk, 'Aucun marché');
    return '<section class="card" data-v43-gestures><h2>Autres actions : gestes absents de la maquette</h2>'
      + block('preparePo', 'Achats : préparer la PO', inp('supplier_id', 'Fournisseur (identifiant)') + inp('procurement_hub_ref', 'Référence d’achat Hub') + '<label class="field">Lignes (identifiants, un par ligne)<textarea name="line_ids" rows="2"></textarea></label>' + go('preparePo', 'Préparer la PO'))
      + block('submitPo', 'Achats : soumettre la PO', sel('po', 'PO', pos, 'Aucune PO') + go('submitPo', 'Soumettre la PO'))
      + block('sentPo', 'Achats : déclarer la PO envoyée', sel('po', 'PO', pos, 'Aucune PO') + inp('channel', 'Canal') + inp('supplier_order_id', 'Commande fournisseur') + inp('note', 'Note') + go('sentPo', 'Déclarer envoyée'))
      + block('receivePackage', 'Réception : scan du colis fournisseur', inp('reference', 'Référence scannée') + inp('tracking_ref', 'Suivi transporteur') + inp('komerce_inbound_tag', 'Étiquette d’arrivée') + inp('location_ref', 'Emplacement') + go('receivePackage', 'Réceptionner'))
      + block('receiptCheck', 'Réception : contrôle qualité d’une ligne', sel('target', 'PO', poM, 'Aucune PO') + inp('reference', 'Référence contrôlée') + chk('physical_confirmed', 'Présence physique confirmée') + inp('observations', 'Observations') + go('receiptCheck', 'Enregistrer le contrôle'))
      + block('receiptQuality', 'Réception : étape qualité d’un colis reçu', sel('target', 'PO', poM, 'Aucune PO') + inp('unit_id', 'Réception (identifiant)') + inp('to_state', 'Étape (IDENTIFIED ou QUALITY_CHECKED)') + go('receiptQuality', 'Valider l’étape'))
      + block('physicalCode', 'Étiquetage : code physique', sel('purchase_order_id', 'PO', pos, 'Aucune PO') + inp('product_sku_id', 'Variante produit (identifiant)') + inp('code', 'Code')
        + '<label class="field">Type de code<select name="code_type">' + opt('EAN_GTIN', 'EAN / GTIN') + opt('SUPPLIER_BARCODE', 'Code-barres fournisseur') + opt('KOM_LOT_LABEL', 'Étiquette lot Komerce') + '</select></label>' + inp('proof_ref', 'Référence de preuve') + go('physicalCode', 'Confirmer le code'))
      + block('printArticles', 'Étiquetage : ouvrir l’impression des étiquettes article', sel('target', 'Article', al, 'Aucun article') + '<a class="btn" data-print="articles" href="#" target="_blank" rel="noopener">Ouvrir l’impression</a>')
      + block('issueBoxLabel', 'Étiquetage : émettre l’étiquette KOMBOX', sel('target', 'KOMBOX', bx, 'Aucune KOMBOX') + inp('relais_id', 'Relais (identifiant)') + go('issueBoxLabel', 'Émettre') + '<a class="btn" data-print="boxes" href="#" target="_blank" rel="noopener">Ouvrir l’impression</a>')
      + block('boxAdvance', 'KOMBOX : avancer', sel('box', 'KOMBOX', bx, 'Aucune KOMBOX') + inp('box_qr_scan', 'Scan du QR de la KOMBOX') + inp('to_state', 'Étape cible') + chk('label_applied_confirmed', 'Étiquette collée') + go('boxAdvance', 'Avancer'))
      + block('shipmentOpen', 'Expédition : ouvrir le dossier', mkt + '<label class="field">Cartons (identifiants, un par ligne)<textarea name="hub_unit_ids" rows="2"></textarea></label>' + inp('reference', 'Référence du dossier') + go('shipmentOpen', 'Ouvrir le dossier'))
      + block('boxShipment', 'Expédition : rattacher ou détacher un carton', sel('box', 'KOMBOX', bx, 'Aucune KOMBOX') + inp('shipment_reference', 'Référence du dossier') + go('boxAttach', 'Rattacher') + go('boxDetach', 'Détacher'))
      + '</section>' + closed;
  }
  const api = { gestures, CLOSED };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43HubViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
