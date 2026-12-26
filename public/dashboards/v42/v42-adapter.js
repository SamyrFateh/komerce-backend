/**
 * @brief Adaptateur de données du front V42 : traduit les lectures serveur EXISTANTES vers la structure d'état que le rendu de la maquette attend.
 * Règles : aucune donnée inventée (champ sans source = vide ou « Non disponible »), aucune autorité côté front (acteur et marché viennent de la session).
 * Convention de contrat : toute lecture d'un champ serveur passe par une variable préfixée `$` (ex. `$po.reference`) ;
 * tests/unit/v42-adapter-contract.test.js vérifie que chaque champ ainsi lu existe dans le sérialiseur serveur correspondant.
 * `opts.actors` (rôle serveur -> acteur de la maquette) permet au Hub V43 de réutiliser cet adaptateur sans le dupliquer.
 * Lectures : GET /api/auth/me, GET /api/hub/board?view=po, GET /api/hub/dossier?market=<code>.
 */
(function (root) {
  'use strict';
  const RAIL = { SEA_STANDARD: 'SEA', AIR_EXPRESS: 'AIR' };
  const ACTORS = { admin: 'direction', agent_hub: 'amina' };
  const NP = 'Non disponible';
  const groupOf = (market, relay, rail) => [market, relay, rail].join('|');

  /** Étape maquette d'une PO : brouillon/validation = « À lancer » ; engagée ou envoyée non confirmée = « Achat fournisseur attendu » ; confirmée ou reçue = « Arrivage attendu ». */
  function stageOf($po) {
    // Tableau d'un responsable de marché : seule l'étape d'achat est transmise. Sans elle, un achat reçu passait pour « à transmettre ».
    if ($po.purchase_step == null && $po.purchase_stage) {
      return ['draft', 'issued_not_sent'].includes($po.purchase_stage) ? 'commitment' : $po.purchase_stage === 'sent' ? 'buy' : 'arrival';
    }
    if (['draft', 'validation', null, undefined].includes($po.purchase_step)) return 'commitment';
    if ($po.purchase_step === 'engaged') return 'buy';
    return $po.purchase_step === 'sent' && !$po.confirmed_at ? 'buy' : 'arrival';
  }

  /** Construit l'état du rendu. Fonction pure : (session, board, dossiers par code marché) -> état. */
  function build({ session: $me, board: $board, dossiers = {} }, opts = {}) {
    const actor = (opts.actors || ACTORS)[$me.role];
    if (!actor) return { denied: true, role: $me.role };
    const product = {}, pos = [], dirV2 = {}, units = [], boxes = [], uuidOfRef = {};
    const key = name => { const k = name || NP; if (!product[k]) product[k] = [k, NP, '']; return k; };
    // Dossier PO par identifiant (preuves d'engagement et d'achat, anomalies par ligne).
    const dpo = {};
    for (const [code, $d] of Object.entries(dossiers)) for (const $p of $d.purchase_orders || []) dpo[$p.id] = { code, $p };
    for (const $po of $board.purchase_orders || []) {
      const id = $po.reference, $dp = dpo[$po.id]?.$p;
      uuidOfRef[id] = $po.id;
      const lines = ($po.order_lines || []).map(($l, i) => {
        const $dl = (($dp || {}).lines || []).find($x => $x.order_ref === $l.order_ref && $x.product === $l.product);
        return { id: id + '-' + (i + 1), sku: key($l.product), qty: $l.expected, order: $l.order_ref, relay: $l.relais_code ?? null,
          rail: RAIL[$l.effective_transport_rail === undefined ? $l.requested_transport_rail : $l.effective_transport_rail] || null, good: $l.received, bad: $dl ? $dl.anomaly : 0, resolved: 0 };
      });
      const proof = {};
      if ($dp?.procurement_hub_ref) proof.engagement = $dp.procurement_hub_ref;
      if ($dp?.supplier_order_id) proof.supplier = $dp.supplier_order_id;
      else if ($po.confirmed_at) proof.supplier = $po.reference;
      pos.push({ id, market: $po.market, stage: stageOf($po), lines, supplier: $po.supplier || NP, notes: [], history: [], proof, due: null,
        physical_settled: $po.physical_settled === true });
      dirV2[id] = { mode: $po.trigger_mode === 'auto' ? 'api' : 'manual', estimate: $po.amount ? $po.amount.value : null,
        ...($po.confirmed_at && $po.amount ? { actual: $po.amount.value } : {}), check: 'manual', pay: 'none',
        send: $po.confirmed_at ? 'confirmed' : $po.sent_at ? 'sent' : 'none' };
    }
    // Unités et KOMBOX : quantités du dossier (aucun code d'étiquette individuel n'est lu : « Non disponible »).
    const lineOf = ($row, code) => {
      const po = pos.find(p => uuidOfRef[p.id] === $row.purchase_order_id);
      return po && po.lines.find(l => l.order === $row.order_ref && product[l.sku][0] === $row.product) || po && po.lines.find(l => l.order === $row.order_ref) || null;
    };
    let seq = 0;
    const addUnits = ($row, n, state, boxId, labelled) => {
      const po = pos.find(p => uuidOfRef[p.id] === $row.purchase_order_id), l = lineOf($row);
      for (let i = 0; i < n; i++) units.push({ id: 'ART-' + String(++seq).padStart(4, '0'), po: po?.id, line: l?.id, sku: l?.sku, market: po?.market,
        relay: $row.relais_code ?? l?.relay ?? null, rail: $row.effective_transport_rail === undefined ? (RAIL[$row.requested_transport_rail] || l?.rail || null) : (RAIL[$row.effective_transport_rail] || null),
        state: i < labelled ? state : 'received', printed: i < labelled, box: boxId || null });
    };
    for (const [code, $d] of Object.entries(dossiers)) {
      for (const $b of $d.boxes || []) {
        const $first = ($b.contents || [])[0];
        const rail = RAIL[$first ? ($first.effective_transport_rail === undefined ? $first.requested_transport_rail : $first.effective_transport_rail) : $b.workshop?.rail] || null;
        const relay = ($first ? $first.relais_code : $b.workshop?.relay) ?? null;
        boxes.push({ id: $b.reference, group: groupOf(code, relay, rail), state: $b.state === 'PACKED' || $b.state === 'DISPATCHED' ? 'sealed' : 'open',
          identified: true, weight: $b.gross_weight_kg ?? 0, verified: $b.state === 'PACKED' || $b.state === 'DISPATCHED', version: 0, ship: $b.shipment_ref || null, manifests: [] });
        for (const $c of $b.contents || []) addUnits($c, $c.qty, 'packed', $b.reference, $c.qty);
      }
      for (const $f of $d.fillable || []) addUnits($f, $f.quantity, 'labelled', null, $f.issued_label_count || 0);
    }
    // Amont client : besoins clients validés du tableau central.
    const orders = ($board.customer_orders_pending || []).map($o => ({ id: $o.order_ref, market: $o.market, validated: true, paid: true,
      lines: $o.detail ? $o.detail.items.map($i => ({ sku: key($i.product), qty: $i.ordered })) : [{ sku: key(NP), qty: $o.articles }] }));
    return { actor, pos, units, boxes, ships: [], exceptions: [], seq, boxseq: boxes.length, shipseq: 0, exseq: 0, notesDraft: {}, supplierModes: {},
      deliveries: [], deliverySeq: 0, dirV2, _product: product, _upstream: { orders, details: {} }, _session: { label: $me.full_name || null }, _markets: $board.markets || [] };
  }

  /** Lit la session, le tableau puis le dossier de chaque marché (lectures existantes, jamais d'écriture). */
  async function load(fetchJson, opts = {}) {
    const $me = await fetchJson('/api/auth/me');
    const board = await fetchJson('/api/hub/board?view=po');
    const dossiers = {};
    for (const code of board.markets || []) dossiers[code] = await fetchJson('/api/hub/dossier?market=' + encodeURIComponent(code));
    return build({ session: $me, board, dossiers }, opts);
  }
  const api = { build, load, stageOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V42Adapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
