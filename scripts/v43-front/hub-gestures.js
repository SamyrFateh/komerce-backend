/**
 * Gestes du Hub déclenchés par les BOUTONS DE LA MAQUETTE (lot C, groupe 2, correction Opus) : le dispatcher final du module servi (transformation bornée T24 de scripts/lib/v43-hub-prune.js)
 * appelle `V43HubGestures.run(action, id, bouton, ctx)`. Chaque entrée de GESTURES construit la requête par un `W.*` (hub-writer.js) à partir des CHAMPS DE LA MAQUETTE (#proof, #tracking, #weight,
 * #unitScan, #dirPayProof) et des identifiants serveur lus (INIT._hub). Aucune mutation de l'état du module (S.*), aucun calcul, aucun stockage. Un envoi à la fois (bouton désactivé en vol), pas d'optimisme,
 * saisie conservée au refus (aucun rendu), message du serveur tel quel, RELECTURE après 2xx. Gestes sans bouton de maquette : « Autres actions » (hub-views.js).
 */
(function (root) {
  'use strict';
  const NP = 'Non projeté';
  let deps = null, busy = false;
  const val = (c, sel) => { const e = c.$(sel); return e && e.value != null ? String(e.value).trim() : ''; };
  const need = (v, m) => { if (!v) throw new Error(m); return v; };
  const poRow = (H, ref) => need((H.pos || []).find(p => p.reference === ref), 'Commande fournisseur introuvable dans la lecture serveur.');
  const marketOfGroup = g => String(g || '').split('|')[0];
  const srvBox = (H, bx) => need((H.boxes || []).find(b => b.reference === bx.id && b.market === marketOfGroup(bx.group)), 'KOMBOX absente de la lecture serveur.');
  const unitInfo = (c, u) => { const p = c.po(u.po), l = p && p.lines.find(x => x.id === u.line); return need(p && l, 'Article sans commande lue.') && { market: p.market, order: l.order, sku: u.sku }; };
  /** Déplacement d'un article de la maquette : l'allocation serveur est retrouvée par commande (+ produit pour le remplissage) ; quantité = 1 article. */
  function move(W, H, c, a, id, fill) {
    const code = val(c, '#unitScan');
    const bx = need(a.startsWith('scan-') ? c.box(id) : c.activeBox(), 'Aucune KOMBOX active.');
    const u = need(a.startsWith('scan-') ? c.unit(code) : c.unit(id), 'Article inconnu.');
    need(code, 'Renseigner le scan de l’article (champ de scan).');
    const i = unitInfo(c, u), sb = srvBox(H, bx), m = i.market;
    if (fill) {
      const f = need((H.fillable || []).find(x => x.market === m && x.order === i.order && (x.product || NP) === i.sku && x.from_unit_id), 'Aucune allocation à remplir lue pour cet article.');
      return [W.boxFill(m, sb.id, { allocation_id: f.allocation_id, box_reference_scan: bx.id, evidence_method: 'SCAN', evidence_code: code, quantity: 1, from_unit_id: f.from_unit_id })];
    }
    const k = need((sb.contents || []).find(x => x.order === i.order && x.allocation_id), 'Aucune allocation en KOMBOX lue pour cet article.');
    return [W.boxUnfill(m, sb.id, { allocation_id: k.allocation_id, box_reference_scan: bx.id, evidence_method: 'SCAN', evidence_code: code, quantity: 1 })];
  }
  const GESTURES = {
    engage: (W, H, c, a, id) => { const p = poRow(H, id); return [W.authorize(p.id, 'commitment', { proof_ref: val(c, '#proof'), amount: p.amount, currency: p.currency })]; },
    'dir-pay': (W, H, c, a, id) => { const p = poRow(H, id); return [W.authorize(p.id, 'payment', { proof_ref: val(c, '#dirPayProof'), amount: p.amount, currency: p.currency })]; },
    buy: (W, H, c, a, id) => [W.confirmPo(poRow(H, id).id, { supplier_order_id: val(c, '#proof'), tracking_number: val(c, '#tracking') })],
    /** 2 « Valider l'achat / Lancer l'achat manuel » (V4) = soumission de la PO ; le canal `#v15Channel` n'est pas un champ du writer submit (corps vide) : ignoré. L'assistant V5 (v5-confirm) rappelle `buy` avec les champs du brouillon du module. */
    'v4-launch': (W, H, c, a, id) => [W.submitPo(poRow(H, id).id)],
    /** 5 « Enregistrer la confirmation fournisseur » (V11) : référence saisie = supplier_order_id (facultative côté serveur). */
    'v11-confirm': (W, H, c, a, id) => [W.confirmPo(poRow(H, id).id, { supplier_order_id: val(c, '#v11Ref') })],
    print: (W, H, c, a, id) => {
      const p = poRow(H, id), al = [...new Set((H.fillable || []).filter(f => f.purchase_order_id === p.id && f.market === p.market).map(f => f.allocation_id))];
      return need(al.length, 'Aucune allocation à étiqueter lue pour cette commande.') && al.map(x => W.issueArticleLabels(p.market, x));
    },
    'new-box': (W, H, c, a, id) => [W.createBox(need(marketOfGroup(id), 'Marché inconnu.'), {})],
    'scan-unit': (W, H, c, a, id) => move(W, H, c, a, id, true),
    'add-unit': (W, H, c, a, id) => move(W, H, c, a, id, true),
    'scan-remove': (W, H, c, a, id) => move(W, H, c, a, id, false),
    'remove-unit': (W, H, c, a, id) => move(W, H, c, a, id, false),
    /** « Vérifier QR » (KOMBOX fermée) : la seule transition serveur après la fermeture est PACKED -> DISPATCHED (NEXT_OPERATOR_STATE, hub-operations.js), qui exige le scan de l'étiquette définitive et sa pose confirmée (hub-physical-identity.js). Scan = champ de scan de la maquette (#boxScan) ; le clic atteste la pose. */
    'verify-box': (W, H, c, a, id) => {
      const bx = need(c.box(id), 'KOMBOX inconnue.'), scan = need(val(c, '#boxScan'), 'Scanner l’étiquette définitive de la KOMBOX dans le champ de scan.');
      return [W.boxAdvance(marketOfGroup(bx.group), srvBox(H, bx).id, { box_qr_scan: scan, label_applied_confirmed: true, to_state: 'DISPATCHED' })];
    },
    seal: (W, H, c, a, id) => {
      const bx = need(c.box(id), 'KOMBOX inconnue.'), c0 = c.$('#sealChecked');
      if (!c0 || !c0.checked) throw new Error('Confirmer le contrôle physique avant fermeture.');
      return [W.boxClose(marketOfGroup(bx.group), srvBox(H, bx).id, { box_reference_scan: bx.id, weight_kg: val(c, '#weight') })];
    },
  };
  /** Sélection de poste (aucune écriture, aucun W.*) : la KOMBOX scannée devient la KOMBOX active de l'agent ; état d'affichage seulement. */
  const SELECTION = {
    'identify-box': (c) => { const code = val(c, '#boxScan'), bx = c.box(code); if (!bx) throw new Error('KOMBOX inconnue : scanner la référence d’une KOMBOX lue.'); c.select(bx); },
    'fill-box': (c, id) => { const f = c.$('#boxScan'); if (f) f.value = id; SELECTION['identify-box'](c); },
  };
  /** Droits serveur (H.rights, lus de /api/hub/administration) : engagement et paiement = autorisations Hub ; false = non détenue (aucun envoi) ; null = non lu (le serveur tranche). Achat = rôle admin ou agent Hub. */
  const GATE = { engage: 'commitment', 'dir-pay': 'payment', buy: 'po', 'v4-launch': 'po', 'v11-confirm': 'po' };
  const NOGRANT = { commitment: 'Autorisation d’engagement non détenue : elle est attribuée par l’Admin central (lecture serveur).', payment: 'Autorisation de paiement non détenue : elle est attribuée par l’Admin central (lecture serveur).', po: 'Consultation : ce rôle ne peut pas écrire les achats.' };
  const has = a => Object.prototype.hasOwnProperty.call(GESTURES, a) || Object.prototype.hasOwnProperty.call(SELECTION, a);
  /** `deps` = { W (V43HubWriter), send (fetch), reread (relecture complète), hub (() => INIT._hub) }. */
  function configure(d) { deps = d; }
  async function run(a, id, b, c) {
    if (SELECTION[a]) { try { SELECTION[a](c, id); } catch (e) { c.tell(e.message, true); } return; }
    if (!deps) return c.tell('Geste indisponible : module non initialisé.', true);
    const H = deps.hub();
    const gate = GATE[a];
    if (!H || !(gate ? H.rights : H.canWrite)) return c.tell('Consultation : ce rôle ne peut pas écrire.', true);
    if (gate && H.rights[gate] === false) return c.tell(NOGRANT[gate], true);
    if (busy) return c.tell('Un envoi est déjà en cours.', true);
    let reqs;
    try { reqs = GESTURES[a](deps.W, H, c, a, id, b); } catch (e) { return c.tell(e.message, true); }
    busy = true; if (b) b.disabled = true;
    try {
      for (const r of reqs) { const res = await deps.W.run(deps.send, r); if (!res.ok) return c.tell((res.code ? res.code + ' · ' : '') + res.message, true); }
      try { await deps.reread(); c.tell('Enregistré par le serveur ; lecture rafraîchie.'); } catch (e) { c.tell('Enregistré par le serveur ; relecture impossible, actualisez la page.', true); }
    } finally { busy = false; if (b && b.isConnected) b.disabled = false; }
  }
  const api = { has, run, configure, GESTURES, GATE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43HubGestures = api;
})(typeof window !== 'undefined' ? window : globalThis);
