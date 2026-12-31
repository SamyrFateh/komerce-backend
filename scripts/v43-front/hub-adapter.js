/**
 * @brief Adaptateur du module Hub embarqué de V43 : réutilise l'adaptateur V42 (même structure d'état, copié à l'identique dans ce dossier)
 * et ajoute le contexte d'affichage. L'autorité reste le serveur : la destination « hub » doit figurer dans la projection de capacités
 * (GET /api/market-delegation/session/capabilities) ; sinon refus, sans lecture du tableau. Aucune donnée inventée.
 * Convention de contrat : lectures serveur via variables `$` (voir tests/unit/v43-hub-adapter-contract.test.js).
 * Lectures : GET /api/market-delegation/session/capabilities puis celles de V42Adapter.load (auth/me, hub/board, hub/dossier).
 */
(function (root) {
  'use strict';
  const ACTORS = Object.freeze({ admin: 'direction', agent_hub: 'amina', market_operator: 'amina' });
  // Consultation (aucun geste, même relié) pour l'admin central et le responsable marché, comme dans la maquette V43.
  const CONSULT = Object.freeze({ admin: true, agent_hub: false, market_operator: true });
  // Responsable de marché : les gestes d'exécution ne viennent PAS du rôle mais des capabilities effectives par marché
  // (session/capabilities -> markets[].capabilities). Aucune capability détenue sur un marché = consultation seule ici.
  const EXEC = Object.freeze({ ship: 'execution.parcel.ship', distribute: 'execution.distribution.run', assign: 'execution.inventory.assign', receive: 'execution.parcel.receive' });
  // Administrateur : gestes ouverts seulement là où le serveur l'annonce (every_post, site de recette).
  const consults = $caps => CONSULT[$caps.role] !== false && !($caps.role === 'admin' && $caps.every_post === true);
  function execution($caps) {
    if ($caps.role !== 'market_operator') return null;
    const held = {};
    for (const [key, capability] of Object.entries(EXEC)) {
      held[key] = [...new Set(($caps.markets || []).filter($m => ($m.capabilities || []).includes(capability)).map($m => $m.market_code))].sort();
    }
    return held;
  }
  function context($caps) {
    const codes = [...new Set(($caps.markets || []).map($m => $m.market_code))].sort();
    const exec = execution($caps);
    const consultation = exec ? exec.ship.length === 0 : consults($caps);
    return { consultation, market: codes.length === 1 ? codes[0] : 'ALL' };
  }
  // A supplier package can appear in several market dossiers. Join only by
  // the physical package ID and keep each market's quantity as a separate fact.
  function groupedReceipts(dossiers, caps) {
    const allowed = new Set((caps.markets || []).map(market => market.market_code));
    const packages = new Map();
    for (const [market, dossier] of Object.entries(dossiers)) {
      if (!allowed.has(market)) continue;
      for (const receipt of dossier.receipts || []) {
        if (!receipt.id || receipt.single_purchase_order !== false) continue;
        const entry = packages.get(receipt.id) || {
          id: receipt.id, reference: receipt.reference, receivedAt: receipt.received_at, markets: [],
        };
        entry.markets.push({ market, quantity: receipt.qty });
        packages.set(receipt.id, entry);
      }
    }
    return [...packages.values()];
  }

  /** Identifiants serveur des gestes (lot C) : projection des lectures déjà faites (tableau, dossiers), sans calcul ni écriture. Libellés = champs serveur ou « Non disponible ». */
  function writeTargets($board, $dossiers, $caps, $adm) {
    const pos = [], boxes = [], fillable = [], shipments = [], anomalyLines = [];
    for (const $p of $board.purchase_orders || []) pos.push({ id: $p.id, reference: $p.reference, market: $p.market, amount: $p.amount ? $p.amount.value : null, currency: $p.amount ? $p.amount.currency : null });
    for (const [code, $d] of Object.entries($dossiers)) {
      if (!($caps.markets || []).some($m => $m.market_code === code)) continue;
      for(const $p of $d.purchase_orders||[]){
        const target = pos.find(p=>p.market===code&&p.id===$p.id);
        if(!target)continue;
        Object.assign(target, {
          status: $p.status, sentAt: $p.sent_at, mode: $p.trigger_mode,
          commitment: !!$p.authorizations?.commitment, commitmentCurrency: $p.authorizations?.commitment?.currency ?? null, payment: !!$p.authorizations?.payment,
          ordered: ($p.lines || []).reduce((total, $l) => total + (Number($l.ordered) || 0), 0),
          lines: ($p.lines || []).filter($l => $l.product_sku_id).map($l => ({ sku: $l.product_sku_id, product: $l.product ?? null, order: $l.order_ref ?? null }))
        });
        for(const $l of $p.lines||[])if($l.line_id)anomalyLines.push({market:code,poId:$p.id,line:$l.line_id,product:$l.product??null,order:$l.order_ref??null});
      }
      for (const $s of $d.open_shipments || []) shipments.push({ market:code, reference:$s.reference, forwarder:$s.forwarder_name ?? null, mode:$s.transport_mode ?? null, boxCount:$s.box_count ?? null });
      for (const $b of $d.boxes || []) boxes.push({ market: code, id: $b.unit_id, reference: $b.reference, state: $b.state, shipment: $b.shipment_ref || null, shipmentStage: $b.shipment_stage || null, gross_weight_kg: $b.gross_weight_kg ?? null,
        contents: ($b.contents || []).map($c => {
          // Jointure de lecture exacte (PO + ligne), jamais par libellé de produit ou commande seule.
          const $po = ($d.purchase_orders || []).find(p => p.id === $c.purchase_order_id);
          const $line = $c.line_id ? ($po?.lines || []).find(l => l.line_id === $c.line_id) : null;
          const boardPo = pos.find(p => p.market === code && p.id === $c.purchase_order_id);
          return { allocation_id: $c.allocation_id, order: $c.order_ref, quantity: $c.qty, po: boardPo?.reference ?? $po?.ref ?? null,
            product: $line?.product ?? null, relay: $c.relais_code ?? null, rail: ($c.effective_transport_rail === undefined ? $c.requested_transport_rail : $c.effective_transport_rail) ?? null };
        }) });
      for (const $f of $d.fillable || []) fillable.push({ market: code, allocation_id: $f.allocation_id, from_unit_id: $f.from_unit_id, from_ref: $f.from_unit_ref, order: $f.order_ref, product: $f.product || null,
        quantity: $f.quantity, purchase_order_id: $f.purchase_order_id, product_sku_id: $f.product_sku_id, relais_id: $f.relais_id || null, issuedLabelCount: $f.issued_label_count ?? null, relay: $f.relais_code ?? null, rail: ($f.effective_transport_rail === undefined ? $f.requested_transport_rail : $f.effective_transport_rail) ?? null });
    }
    // Droits d'écriture des achats : lus du serveur (GET /api/hub/administration -> viewer_grants), jamais figés ; null = non lus (le serveur tranche et son refus s'affiche tel quel).
    const $g = $adm && $adm.viewer_grants ? $adm.viewer_grants : null;
    const rights = { po: $caps.role === 'admin' || ($caps.role === 'agent_hub' && $g?.purchase_commitment === true), commitment: $g ? $g.purchase_commitment === true : null, payment: $g ? $g.supplier_payment === true : null };
    return { canWrite: !consults($caps) || (execution($caps)?.ship.length > 0), ...(execution($caps) ? { exec: execution($caps) } : {}), rights, markets: [...new Set(($caps.markets || []).map($m => $m.market_code))].sort(), pos, boxes, fillable, shipments, anomalyLines };
  }
  const BOARD_READERS=Object.freeze(['agent_relais','finance','sourcing','support']);
  const CONSULTATION_STAGES = ['po', 'supplier', 'reception', 'labels', 'cartons', 'departure', 'remaining'];
  async function boardConsultation(fetchJson,$caps) {
    if(!$caps)$caps=await fetchJson('/api/market-delegation/session/capabilities');
    if(!BOARD_READERS.includes($caps.role)||!$caps.destinations?.includes('hub'))return {denied:true};
    const board=await fetchJson('/api/hub/board');
    if(board?.scope!=='HUB_GLOBAL'||board.audience==='MARKET_SCOPED'||!Array.isArray(board.orders)||!Array.isArray(board.markets))return {denied:true};
    const markets=[...new Set(board.markets.filter(code=>/^[A-Z]{2}$/.test(code)))];
    const fields=['reference','current_phase','current_status','current_expected','current_detail','relay_name','po','supplier','reception','cartons','departure','remaining','remaining_detail'];
    const safe=value=>typeof value==='string'?value:null;
    const rows=board.orders.filter(order=>order&&markets.includes(order.market)).map(order=>{
      const projected=Object.fromEntries(fields.map(key=>[key,safe(order[key])]));
      const stageNotes=Object.fromEntries(CONSULTATION_STAGES.map(key=>[key,safe(order.stage_notes?.[key])]));
      return {...projected,stageNotes,market:order.market,phase:projected.current_phase,status:projected.current_status,expected:projected.current_expected};
    });
    return {boardOnly:true,markets,rows};
  }
  async function load(fetchJson, V42 = root.V42Adapter) {
    const $caps = await fetchJson('/api/market-delegation/session/capabilities');
    if (!Array.isArray($caps.destinations) || !$caps.destinations.includes('hub')) return { denied: true, role: $caps.role };
    if (BOARD_READERS.includes($caps.role)) return boardConsultation(fetchJson,$caps);
    if (!ACTORS[$caps.role]) return { denied: true, role: $caps.role };
    // Lecture existante des autorisations de la personne connectée (admin ou agent Hub) ; un échec de lecture laisse les droits « non lus ».
    let $adm = null;
    if ($caps.role === 'admin' || $caps.role === 'agent_hub') { try { $adm = await fetchJson('/api/hub/administration'); } catch (e) { $adm = null; } }
    // Le responsable Hub (vue Direction) = le compte Hub qui détient une autorisation d'achat ; sans autorisation, poste d'agent.
    const holder = !!($adm && $adm.viewer_grants && ($adm.viewer_grants.purchase_commitment === true || $adm.viewer_grants.supplier_payment === true));
    const actors = { ...ACTORS, ...($caps.role === 'agent_hub' && holder ? { agent_hub: 'direction' } : {}) };
    let $board = { purchase_orders: [] }; const $dossiers = {};
    const tap = async url => {
      const j = await fetchJson(url);
      if (url.startsWith('/api/hub/board')) $board = j; else if (url.startsWith('/api/hub/dossier')) $dossiers[decodeURIComponent(url.split('market=')[1] || '')] = j;
      return j;
    };
    const state = await V42.load(tap, { actors });
    if (state.denied) return state;
    const _hub = writeTargets($board, $dossiers, $caps, $adm);
    // « Étiquette vérifiée » = KOMBOX sortie du Hub (DISPATCHED) ; fermée (PACKED) = encore à vérifier : le bouton « Vérifier QR » de la maquette reste actif (l'adaptateur V42 les marquait déjà vérifiées).
    for (const b of state.boxes || []) { const t = _hub.boxes.find(x => x.reference === b.id); if (t && t.state === 'PACKED') b.verified = false; }
    return { ...state, _context: context($caps), _hub: { ..._hub, groupedReceipts: groupedReceipts($dossiers, $caps), activeOrders: Array.isArray($board.customer_orders_active) ? $board.customer_orders_active.filter(o => _hub.markets.includes(o.market)) : null, deliveredOrders: Array.isArray($board.delivered_orders) ? $board.delivered_orders.filter(o => _hub.markets.includes(o.market)) : null }, _recipeOrders: ($board.orders || []).map(o => ({ market:o.market, reference:o.reference })) };
  }
  const api = { load, boardConsultation, context, writeTargets, ACTORS, CONSULT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43HubAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
