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
  /** Le scan résout l'allocation réelle dans le marché de la KOMBOX ; jamais de rapprochement par nom, commande ou identifiant de maquette. */
  async function move(W, H, c, a, id, fill, send) {
    const code = need(val(c, '#unitScan'), 'Scanner l’étiquette ARTICLE Komerce.');
    const bx = need(a.startsWith('scan-') ? c.box(id) : c.activeBox(), 'Aucune KOMBOX active.');
    const sb = srvBox(H, bx), m = sb.market;
    const result = await W.run(send, W.resolveLabel(m, code));
    if (!result.ok) throw new Error((result.code ? result.code + ' · ' : '') + result.message);
    const label = result.data?.label;
    if (label?.target_type !== 'ARTICLE' || !label.allocation_id) throw new Error('Ce scan ne correspond pas à une étiquette ARTICLE.');
    const matches = (fill ? H.fillable || [] : sb.contents || []).filter(x =>
      (!fill || x.market === m) && String(x.allocation_id) === String(label.allocation_id));
    if (matches.length !== 1) throw new Error(matches.length ? 'Plusieurs sources pour cette allocation : aucune sélection automatique.' : 'Article absent des allocations de ce poste.');
    const target = matches[0];
    if (fill && !target.from_unit_id) throw new Error('Réception source non projetée.');
    if (Number(target.quantity) < 1 || !Number.isFinite(Number(target.quantity))) throw new Error('Quantité disponible non projetée ou insuffisante.');
    const payload = { allocation_id: target.allocation_id, box_reference_scan: bx.id, evidence_method: 'SCAN', evidence_code: code, quantity: 1 };
    return fill ? [W.boxFill(m, sb.id, { ...payload, from_unit_id: target.from_unit_id })] : [W.boxUnfill(m, sb.id, payload)];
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
    'scan-unit': (W, H, c, a, id, b, send) => move(W, H, c, a, id, true, send),
    'add-unit': (W, H, c, a, id, b, send) => move(W, H, c, a, id, true, send),
    'scan-remove': (W, H, c, a, id, b, send) => move(W, H, c, a, id, false, send),
    'remove-unit': (W, H, c, a, id, b, send) => move(W, H, c, a, id, false, send),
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
    busy = true; if (b) b.disabled = true;
    try {
      let reqs;
      try { reqs = await GESTURES[a](deps.W, H, c, a, id, b, deps.send); } catch (e) { return c.tell(e.message, true); }
      for (const r of reqs) { const res = await deps.W.run(deps.send, r); if (!res.ok) return c.tell((res.code ? res.code + ' · ' : '') + res.message, true); }
      try { await deps.reread(); c.tell('Enregistré par le serveur ; lecture rafraîchie.'); } catch (e) { c.tell('Enregistré par le serveur ; relecture impossible, actualisez la page.', true); }
    } finally { busy = false; if (b && b.isConnected) b.disabled = false; }
  }
  const api = { has, run, configure, GESTURES, GATE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43HubGestures = api;
})(typeof window !== 'undefined' ? window : globalThis);
