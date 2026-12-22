/**
 * @komerce-arch
 * @role          financial-journal-reporting
 * @domain        finance
 * @layer         service
 * @criticality   critical
 * @inputs        market_id, period, financial_movements
 * @outputs       journal_summary, source_reconciliation
 * @depends       services/financial-journal.js
 * @used-by       finance projections, accounting workspace
 * @db-read       financial_movements, financial_movement_documents, orders, refunds, supplier_payment_settlements, supplier_execution_payments, purchase_orders, order_item_real_cost_allocations, customs_shipments, international_shipment_charges, international_shipment_hub_units, international_shipments
 * @db-write      none
 * @db-txn        none
 * @doctrine      single_projection_rules, native_amounts_preserved, eur_never_invented, reconcile_before_validate, not_double_entry
 * @impact-areas  finance, accounting, dashboards
 * @version       2026-11
 *
 * Lecture du journal : agrégats par direction / catégorie / état avec EUR (jamais additionné entre devises natives)
 * et réconciliation explicite avec les tables sources. Un mouvement sans EUR est compté à part, jamais estimé.
 */
'use strict';

function periodClause(alias, { marketId, from, to, toExclusive }, params) {
  const where = [];
  if (marketId) { params.push(marketId); where.push(`${alias}.market_id = $${params.length}`); }
  if (from) { params.push(from); where.push(`${alias}.occurred_at >= $${params.length}`); }
  if (to) { params.push(to); where.push(`${alias}.occurred_at <= $${params.length}`); }
  if (toExclusive) { params.push(toExclusive); where.push(`${alias}.occurred_at < $${params.length}`); }
  return where.length ? ` AND ${where.join(' AND ')}` : '';
}

async function summarize(client, scope = {}) {
  const params = [];
  const { rows } = await client.query(
    `SELECT m.direction, m.category, m.state, m.currency,
            COUNT(*)::int AS movements,
            SUM(m.amount_native)::text AS native_total,
            SUM(m.amount_eur) FILTER (WHERE m.amount_eur IS NOT NULL)::text AS eur_total,
            COUNT(*) FILTER (WHERE m.fx_status = 'unavailable')::int AS eur_unavailable
       FROM financial_movements m
      WHERE true${periodClause('m', scope, params)}
      GROUP BY m.direction, m.category, m.state, m.currency
      ORDER BY m.direction, m.category, m.state, m.currency`, params);
  const eurUnavailable = rows.reduce((total, row) => total + row.eur_unavailable, 0);
  return {
    rows,
    // Les mouvements de garde ne sont jamais des recettes ou dépenses
    // supplémentaires, même quand une contre-valeur EUR est disponible.
    eur_total_known: rows.filter(row => row.direction !== 'custody')
      .reduce((total, row) => total + (row.eur_total == null ? 0 : Number(row.eur_total)), 0),
    eur_unavailable_movements: eurUnavailable,
    eur_complete: eurUnavailable === 0,
  };
}

// Vue de pilotage : lignes catégorie × état, EUR connus additionnés (jamais entre natifs), natifs conservés par devise.
async function projection(client, scope = {}) {
  const base = await summarize(client, scope);
  const grouped = new Map();
  for (const row of base.rows) {
    const key = `${row.direction}|${row.category}|${row.state}`;
    const line = grouped.get(key) || {
      direction: row.direction, category: row.category, label: categoryLabel(row.category),
      state: row.state, state_label: stateLabel(row.state), movements: 0, eur_total: 0, eur_unavailable: 0, native: [],
    };
    line.movements += row.movements;
    line.eur_total = Math.round((line.eur_total + (row.eur_total == null ? 0 : Number(row.eur_total))) * 100) / 100;
    line.eur_unavailable += row.eur_unavailable;
    line.native.push({ currency: row.currency, total: row.native_total });
    grouped.set(key, line);
  }
  const params = [];
  const remaining = (await client.query(
    `WITH per_po AS (
       SELECT m.purchase_order_id, COALESCE(m.provenance->>'obligation_currency',m.currency) AS currency,
              SUM(m.amount_native) FILTER (WHERE m.facet = 'commitment' AND m.source_kind = 'supplier_payment') AS committed,
              SUM(COALESCE((m.provenance->>'obligation_amount')::numeric,m.amount_native)) FILTER (WHERE m.facet = 'main' AND m.source_kind = 'supplier_settlement' AND m.direction = 'outflow') AS settled
         FROM financial_movements m
        WHERE m.purchase_order_id IS NOT NULL AND m.category = 'supplier_purchase'${periodClause('m', { marketId: scope.marketId }, params)}
        GROUP BY m.purchase_order_id, COALESCE(m.provenance->>'obligation_currency',m.currency))
     SELECT currency, SUM(GREATEST(COALESCE(committed, 0) - COALESCE(settled, 0), 0))::text AS remaining_native
       FROM per_po GROUP BY currency HAVING SUM(GREATEST(COALESCE(committed, 0) - COALESCE(settled, 0), 0)) > 0
      ORDER BY currency`, params)).rows;
  // Freshness describes this market's entire journal (not the selected period).
  // A movement in another market must not make an empty journal appear populated.
  const freshnessParams = [];
  const freshness = (await client.query(
    `SELECT MAX(m.created_at) AS last_projected_at, COUNT(*)::int AS total FROM financial_movements m
      WHERE true${periodClause('m', {marketId:scope.marketId}, freshnessParams)}`, freshnessParams)).rows[0];
  return {
    basis: 'financial_movements',
    period_basis: 'occurred_at',
    lines: [...grouped.values()],
    supplier_remaining_native: remaining,
    cost_levels: costLevels([...grouped.values()], remaining),
    eur_unavailable_movements: base.eur_unavailable_movements,
    eur_complete: base.eur_complete,
    last_projected_at: freshness.last_projected_at,
    journal_empty: freshness.total === 0,
  };
}

// Customer cash subtotal: a settled journal movement must still have a
// dated monetary source. Do not mix wallet credits or commitments with cash.
// No claim of exhaustive coverage: missing journal entries and dates require
// reconciliation; journal native currencies are not a bank custody ledger.
async function customerCashSubtotal(client,{marketId=null,from=null,to=null}={}) {
  const {rows:[result]}=await client.query(`
    WITH eligible AS (
      SELECT m.currency,m.amount_native,m.amount_eur,1 AS sign
        FROM financial_movements m
        JOIN orders o ON o.id::text=m.source_id
       WHERE m.source_kind='order_payment' AND m.facet='main'
         AND m.category='sale' AND m.direction='inflow' AND m.state='settled'
         AND m.market_id=o.market_id AND ($1::uuid IS NULL OR o.market_id=$1)
         AND o.simulation_scope IS NULL AND o.payment_status IN ('paid','refunded')
         AND o.total_kmf>0 AND o.payment_mode IN ('cash_relais','stripe_eur','mobile_money')
         AND COALESCE(o.payment_received_at,o.cash_paid_at) IS NOT NULL
         AND ($2::timestamptz IS NULL OR COALESCE(o.payment_received_at,o.cash_paid_at)>=$2)
         AND ($3::timestamptz IS NULL OR COALESCE(o.payment_received_at,o.cash_paid_at)<=$3)
      UNION ALL
      SELECT m.currency,m.amount_native,m.amount_eur,-1
        FROM financial_movements m
        JOIN refunds r ON r.id::text=m.source_id
        JOIN orders o ON o.id=r.order_id
       WHERE m.source_kind='order_refund' AND m.facet='main'
         AND m.category='refund' AND m.direction='outflow' AND m.state='settled'
         AND m.market_id=o.market_id AND ($1::uuid IS NULL OR o.market_id=$1)
         AND o.simulation_scope IS NULL AND r.status='completed'
         AND r.refund_method IN ('cash','stripe','mobile_money')
         AND r.completed_at IS NOT NULL
         AND ($2::timestamptz IS NULL OR r.completed_at>=$2)
         AND ($3::timestamptz IS NULL OR r.completed_at<=$3)
    ), native AS (
      SELECT currency,SUM(sign*amount_native)::text AS total FROM eligible GROUP BY currency
    )
    SELECT COUNT(*)::int AS movements,
           SUM(sign*amount_eur)::text AS eur_net,
           COUNT(*) FILTER(WHERE amount_eur IS NULL)::int AS eur_missing,
           COALESCE((SELECT jsonb_agg(jsonb_build_object('currency',currency,'total',total) ORDER BY currency) FROM native),'[]'::jsonb) AS native_net
      FROM eligible`,[marketId,from,to]);
  if(!result || result.movements===0) return {available:false,reason:'no_documented_customer_cash'};
  return {available:true,eur_net:result.eur_net,
    eur_partial:result.eur_missing>0,native_net:result.native_net,
    movements:result.movements,coverage:'DOCUMENTED_SUBTOTAL',
    basis:'settled_journal_customer_monetary_movements_by_source_date'};
}

// Libellés métier : seule source (les écrans Finance et Comptabilité les lisent, ne les redéfinissent pas).
const CATEGORY_LABELS = Object.freeze({
  sale: 'Encaissements clients', refund: 'Remboursements clients', supplier_purchase: 'Achats fournisseurs',
  cash_custody_transfer: 'Transfert de garde (neutre)', cash_final_deposit: 'Dépôt final de garde (neutre)',
  supplier_refund: 'Remboursements fournisseurs', payment_fee: 'Frais de paiement', market_settlement: 'Règlements marché',
});
const STATE_LABELS = Object.freeze({ planned: 'Prévu', committed: 'Engagé', observed: 'Constaté', settled: 'Réglé', reversed: 'Annulé' });
const categoryLabel = category => (String(category).startsWith('cost:') ? `Coût réel · ${String(category).slice(5)}` : (CATEGORY_LABELS[category] || category));
const stateLabel = state => STATE_LABELS[state] || state;

const CHECK_LABELS = Object.freeze({
  order_payments_origin_kmf: 'Encaissements : journal ↔ commandes payées (KMF)',
  order_refunds_kmf: 'Remboursements : journal ↔ table des remboursements (KMF)',
  cost_allocations_kmf: 'Coûts réels : journal ↔ allocations de coûts (KMF)',
  supplier_settlements_native: 'Règlements fournisseurs : nombre d’écarts par pièce, montant et devise (doit être 0)',
  movements_without_provenance: 'Mouvements sans provenance (doit être 0)',
  custody_event_count: 'Garde cash : événements journalisés sans recette',
  custody_abs_kmf: 'Garde cash : montants déplacés, sans recette',
  custody_signed_kmf: 'Garde cash : conservation des soldes de détention',
  shipment_freight_kmf: 'Factures de fret : journal ↔ expéditions',
  shipment_charges_net_kmf: 'Charges et avoirs : journal ↔ expéditions',
  shipment_customs_kmf: 'Douane : journal ↔ déclarations d’expédition',
});

// Niveaux de coût (doctrine N1/N2/N3) : classification unique, lue par Finance et Comptabilité.
// N1 = coût rendu relais (achat fournisseur + coûts réels alloués fret/douane/relais) ; N2 = variable métier (frais de paiement).
// N3 = charge de période : aucune source journalisée à ce jour → « non alimenté », jamais 0.
const COST_LEVELS = Object.freeze([
  { level: 'N1', label: 'N1 · Coût rendu relais', match: category => category === 'supplier_purchase' || String(category).startsWith('cost:') },
  { level: 'N2', label: 'N2 · Variable métier', match: category => category === 'payment_fee' },
  { level: 'N3', label: 'N3 · Charge de période', match: () => false, source_missing: true },
]);
const COST_STATES = Object.freeze(['planned', 'committed', 'observed', 'settled']);

function costLevels(lines, supplierRemaining) {
  return COST_LEVELS.map(def => {
    if (def.source_missing) return { level: def.level, label: def.label, source_missing: true, states: [], remaining_native: [] };
    const states = COST_STATES.map(state => {
      const picked = lines.filter(line => line.state === state && ['outflow', 'cost', 'cost_reversal'].includes(line.direction) && def.match(line.category));
      const native = new Map();
      picked.forEach(line => line.native.forEach(item => native.set(item.currency, (native.get(item.currency) || 0) + (line.direction === 'cost_reversal' ? -1 : 1) * Number(item.total))));
      return {
        state, state_label: stateLabel(state),
        movements: picked.reduce((n, line) => n + line.movements, 0),
        eur_total: Math.round(picked.reduce((n, line) => n + (line.direction === 'cost_reversal' ? -1 : 1) * line.eur_total, 0) * 100) / 100,
        eur_unavailable: picked.reduce((n, line) => n + line.eur_unavailable, 0),
        native: [...native.entries()].sort().map(([currency, total]) => ({ currency, total: total.toFixed(4) })),
      };
    }).filter(item => item.movements > 0);
    return { level: def.level, label: def.label, source_missing: false, states, remaining_native: def.level === 'N1' ? supplierRemaining : [] };
  });
}

const MOVEMENT_STATES = new Set(['planned', 'committed', 'observed', 'settled', 'reversed']);

// Journal : lecture paginée, filtrable. Référence métier lisible issue de la provenance (jamais d'identifiant brut seul).
async function listMovements(client, scope = {}) {
  const params = [];
  let where = periodClause('m', scope, params);
  if (scope.state && MOVEMENT_STATES.has(scope.state)) { params.push(scope.state); where += ` AND m.state = $${params.length}`; }
  if (scope.direction && ['inflow', 'outflow', 'cost', 'cost_reversal', 'custody'].includes(scope.direction)) { params.push(scope.direction); where += ` AND m.direction = $${params.length}`; }
  const limit = Math.min(Math.max(parseInt(scope.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(scope.offset, 10) || 0, 0);
  const total = (await client.query(`SELECT COUNT(*)::int AS n FROM financial_movements m WHERE true${where}`, params)).rows[0].n;
  const rows = await movementRows(client, where, params, limit, offset);
  return { total, limit, offset, rows };
}

async function movementRows(client, where, filterParams, limit, offset) {
  const params = [...filterParams, limit, offset];
  const { rows } = await client.query(
    `SELECT m.id, m.source_kind, m.facet, m.direction, m.category, m.state, m.amount_native::text AS amount_native, m.currency,
            m.amount_eur::text AS amount_eur, m.fx_status, m.occurred_at, m.provenance->>'reference' AS reference,
            m.order_id, m.purchase_order_id, m.shipment_id, m.parcel_id, m.supplier_id, m.relais_id,
            (SELECT COUNT(*)::int FROM financial_movement_documents d WHERE d.movement_id = m.id) AS documents
       FROM financial_movements m
      WHERE true${where}
      ORDER BY m.occurred_at DESC, m.id
      LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return rows.map(row => ({ ...row, label: categoryLabel(row.category), state_label: stateLabel(row.state) }));
}

// Export borné à un marché serveur, à une période UTC explicite et à un
// snapshot SQL unique. Refuser plutôt que tronquer un journal.
const MAX_EXPORT_ROWS = 10000;
function exportError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}
function exportPeriod(from, to) {
  const parse = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? Date.parse(v) : NaN;
  const a = parse(from), b = parse(to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a || b - a > 366 * 86400000) {
    throw exportError('JOURNAL_EXPORT_PERIOD_INVALID', 'Période UTC explicite requise (366 jours maximum, fin exclue).');
  }
  return { from: new Date(a).toISOString(), toExclusive: new Date(b).toISOString() };
}
function csvCell(value, numeric = false) {
  let text = value == null ? '' : String(value);
  // Les décimaux stricts restent exploitables ; aucun texte de provenance ne
  // peut être interprété comme une formule Excel/LibreOffice.
  if (!(numeric && /^-?\d+(?:\.\d+)?$/.test(text)) && (/^[\s\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f]*[=+\-@＝＋－＠]/u.test(text) || /^[\t\r\n]/.test(text))) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
async function exportMovementsCsv(client, { marketId, marketCode, from, to }) {
  if (!marketId || !/^[A-Z]{2}$/.test(marketCode || '')) throw exportError('JOURNAL_EXPORT_SCOPE_REQUIRED', 'Marché serveur requis.', 403);
  const period = exportPeriod(from, to), params = [];
  const where = periodClause('m', { marketId, ...period }, params);
  const rows = await movementRows(client, where, params, MAX_EXPORT_ROWS + 1, 0);
  if (rows.length > MAX_EXPORT_ROWS) throw exportError('JOURNAL_EXPORT_TOO_LARGE', 'Plus de 10000 mouvements : réduire la période, aucun export tronqué.', 409);
  const header = ['Marché','Début UTC inclus','Fin UTC exclue','ID mouvement','Source','Facette','Sens','Catégorie','État','Montant natif','Devise native','Montant EUR attesté','État FX','Date du mouvement UTC','Référence','Nombre de pièces'];
  const values = rows.map(r => [marketCode,from,to,r.id,r.source_kind,r.facet,r.direction,r.category,r.state,r.amount_native,r.currency,r.amount_eur,r.fx_status,new Date(r.occurred_at).toISOString(),r.reference,r.documents]);
  return '\uFEFF' + [header,...values].map((row, i) => row.map((value, col) => csvCell(value, i > 0 && [9,11,15].includes(col))).join(',')).join('\r\n') + '\r\n';
}

// Pièces : toutes les pièces rattachées + les décaissements réglés SANS pièce (anomalie à traiter).
async function listDocuments(client, scope = {}) {
  const params = [];
  const where = periodClause('m', scope, params);
  const documents = (await client.query(
    `SELECT d.doc_kind, d.doc_ref, d.doc_url, m.id AS movement_id, m.category, m.state, m.amount_native::text AS amount_native, m.currency, m.occurred_at
       FROM financial_movement_documents d JOIN financial_movements m ON m.id = d.movement_id
      WHERE true${where} ORDER BY m.occurred_at DESC LIMIT 200`, params)).rows;
  const missing = (await client.query(
    `SELECT m.id AS movement_id, m.category, m.amount_native::text AS amount_native, m.currency, m.occurred_at, m.provenance->>'reference' AS reference
       FROM financial_movements m
      WHERE m.direction = 'outflow' AND m.state = 'settled' AND m.category IN ('supplier_purchase', 'market_settlement', 'payment_fee')
        AND NOT EXISTS (SELECT 1 FROM financial_movement_documents d WHERE d.movement_id = m.id)${where}
      ORDER BY m.occurred_at DESC LIMIT 200`, params)).rows;
  const labelled = row => ({ ...row, label: categoryLabel(row.category) });
  return { documents: documents.map(labelled), missing_documents: missing.map(labelled) };
}

// Même cohorte que le dashboard Finance (CA encaissé) : commandes payées, hors annulées/remboursées, simulations exclues.
async function reconcileWithSources(client, scope = {}) {
  const checks = [];
  const add = (name, journal, source, tolerance = 0) =>
    checks.push({ name, label: CHECK_LABELS[name] || name, journal: Number(journal), source: Number(source), ok: Math.abs(Number(journal) - Number(source)) <= tolerance });

  const pay = (await client.query(
    `SELECT COALESCE(SUM((m.provenance->>'origin_kmf')::numeric), 0)::text AS journal_kmf,
            (SELECT COALESCE(SUM(o.total_kmf), 0)::text FROM orders o
              WHERE o.payment_status IN ('paid','refunded') AND o.total_kmf > 0 AND o.simulation_scope IS NULL
                ${scope.marketId ? `AND o.market_id = $1` : ''}) AS source_kmf,
            COUNT(*)::int AS n
       FROM financial_movements m WHERE m.source_kind = 'order_payment' ${scope.marketId ? `AND m.market_id = $1` : ''}`,
    scope.marketId ? [scope.marketId] : [])).rows[0];
  add('order_payments_origin_kmf', pay.journal_kmf, pay.source_kmf);

  const ref = (await client.query(
    `SELECT COALESCE(SUM(m.amount_native), 0)::text AS journal_kmf,
            (SELECT COALESCE(SUM(r.amount_kmf), 0)::text FROM refunds r JOIN orders o ON o.id = r.order_id
              WHERE r.status IN ('completed','pending') AND r.amount_kmf > 0 AND o.simulation_scope IS NULL
                ${scope.marketId ? `AND o.market_id = $1` : ''}) AS source_kmf
       FROM financial_movements m WHERE m.source_kind = 'order_refund' ${scope.marketId ? `AND m.market_id = $1` : ''}`,
    scope.marketId ? [scope.marketId] : [])).rows[0];
  add('order_refunds_kmf', ref.journal_kmf, ref.source_kmf);

  const cost = (await client.query(
    `SELECT COALESCE(SUM(m.amount_native), 0)::text AS journal_kmf,
            (SELECT COALESCE(SUM(a.amount_kmf), 0)::text FROM order_item_real_cost_allocations a JOIN orders o ON o.id = a.order_id
              WHERE a.is_actual = true AND a.amount_kmf > 0 AND o.simulation_scope IS NULL
                ${scope.marketId ? `AND o.market_id = $1` : ''}) AS source_kmf
       FROM financial_movements m WHERE m.source_kind = 'cost_allocation' ${scope.marketId ? `AND m.market_id = $1` : ''}`,
    scope.marketId ? [scope.marketId] : [])).rows[0];
  add('cost_allocations_kmf', cost.journal_kmf, cost.source_kmf);

  // Match exact facts, not totals which can cancel differences or mix currencies.
  const sup = (await client.query(
    `WITH source AS (
       SELECT s.id::text AS source_id,'main' AS facet,COALESCE(s.debit_amount,s.amount_currency) AS amount,COALESCE(s.debit_currency,s.currency) AS currency,
              CASE WHEN s.kind='payment' THEN 'outflow' ELSE 'inflow' END AS direction,
              po.market_id,s.proof_ref
         FROM supplier_payment_settlements s JOIN supplier_execution_payments p ON p.id=s.supplier_execution_payment_id
         JOIN purchase_orders po ON po.id=p.purchase_order_id
        WHERE true ${scope.marketId ? 'AND po.market_id=$1' : ''}
       UNION ALL
       SELECT s.id::text,'fees',COALESCE(s.fee_amount,s.fees_kmf),COALESCE(s.fee_currency,'KMF'),'outflow',po.market_id,s.proof_ref
         FROM supplier_payment_settlements s JOIN supplier_execution_payments p ON p.id=s.supplier_execution_payment_id
         JOIN purchase_orders po ON po.id=p.purchase_order_id
        WHERE COALESCE(s.fee_amount,s.fees_kmf)>0 ${scope.marketId ? 'AND po.market_id=$1' : ''}
     ), journal AS (
       SELECT m.id,m.source_id,m.facet,m.amount_native AS amount,m.currency,m.direction,m.market_id,m.state
         FROM financial_movements m
        WHERE m.source_kind='supplier_settlement' AND m.facet IN ('main','fees') ${scope.marketId ? 'AND m.market_id=$1' : ''}
     )
     SELECT COUNT(*)::int AS mismatches
       FROM source s FULL JOIN journal j ON j.source_id=s.source_id AND j.facet=s.facet
      WHERE s.source_id IS NULL OR j.source_id IS NULL OR
            j.amount IS DISTINCT FROM s.amount OR j.currency IS DISTINCT FROM s.currency OR
            j.direction IS DISTINCT FROM s.direction OR j.market_id IS DISTINCT FROM s.market_id OR
            j.state IS DISTINCT FROM 'settled' OR NOT EXISTS (
              SELECT 1 FROM financial_movement_documents d
               WHERE d.movement_id=j.id AND d.doc_kind='supplier_payment_proof' AND d.doc_ref=s.proof_ref)`,
    scope.marketId ? [scope.marketId] : [])).rows[0];
  add('supplier_settlements_native', sup.mismatches, 0);


  // L7 — réconciliation stricte des mouvements de garde, hors chiffre d'affaires.
  // Vérifier le nombre ET les montants absolus/signés : un transfert interne
  // ne doit ni gonfler les recettes ni masquer un écart de détention.
  const custody = (await client.query(
    `SELECT
       (SELECT COUNT(*)::int FROM financial_movements m
         WHERE m.source_kind='cash_custody_movement'
           ${scope.marketId ? 'AND m.market_id=$1' : ''}) AS journal_count,
       (SELECT COUNT(*)::int FROM cash_custody_movements c
         WHERE c.source IN ('TRANSFER_OUT','TRANSFER_IN','FINAL_CLOSURE')
           AND c.delta_kmf<>0 AND c.market_id IS NOT NULL
           ${scope.marketId ? 'AND c.market_id=$1' : ''}) AS source_count,
       (SELECT COALESCE(SUM(m.amount_native),0)::text FROM financial_movements m
         WHERE m.source_kind='cash_custody_movement'
           ${scope.marketId ? 'AND m.market_id=$1' : ''}) AS journal_abs,
       (SELECT COALESCE(SUM(ABS(c.delta_kmf)),0)::text FROM cash_custody_movements c
         WHERE c.source IN ('TRANSFER_OUT','TRANSFER_IN','FINAL_CLOSURE')
           AND c.delta_kmf<>0 AND c.market_id IS NOT NULL
           ${scope.marketId ? 'AND c.market_id=$1' : ''}) AS source_abs,
       (SELECT COALESCE(SUM(m.amount_native * COALESCE((m.provenance->>'delta_sign')::numeric,0)),0)::text
          FROM financial_movements m
         WHERE m.source_kind='cash_custody_movement'
           ${scope.marketId ? 'AND m.market_id=$1' : ''}) AS journal_signed,
       (SELECT COALESCE(SUM(c.delta_kmf),0)::text FROM cash_custody_movements c
         WHERE c.source IN ('TRANSFER_OUT','TRANSFER_IN','FINAL_CLOSURE')
           AND c.delta_kmf<>0 AND c.market_id IS NOT NULL
           ${scope.marketId ? 'AND c.market_id=$1' : ''}) AS source_signed`,
    scope.marketId ? [scope.marketId] : [])).rows[0];
  add('custody_event_count', custody.journal_count, custody.source_count);
  add('custody_abs_kmf', custody.journal_abs, custody.source_abs);
  add('custody_signed_kmf', custody.journal_signed, custody.source_signed);

  const freight = (await client.query(
    `SELECT (SELECT COALESCE(SUM(m.amount_native),0)::text FROM financial_movements m
             WHERE m.source_kind = 'shipment_freight' ${scope.marketId ? 'AND m.market_id = $1' : ''}) AS journal_kmf,
            (SELECT COALESCE(SUM(s.freight_invoice_kmf),0)::text FROM international_shipments s
             WHERE s.freight_invoice_kmf > 0 AND s.freight_invoice_ref IS NOT NULL
               AND EXISTS(SELECT 1 FROM international_shipment_hub_units hu WHERE hu.shipment_id=s.id)
               ${scope.marketId ? 'AND s.market_id = $1' : ''}) AS source_kmf`,
    scope.marketId ? [scope.marketId] : [])).rows[0];
  add('shipment_freight_kmf', freight.journal_kmf, freight.source_kmf);

  const charges = (await client.query(
    `SELECT (SELECT COALESCE(SUM(CASE WHEN m.direction='cost_reversal' THEN -m.amount_native ELSE m.amount_native END),0)::text
               FROM financial_movements m WHERE m.source_kind='shipment_charge'
               ${scope.marketId ? 'AND m.market_id=$1' : ''}) AS journal_kmf,
            (SELECT COALESCE(SUM(CASE WHEN c.kind='credit' THEN -c.amount_kmf ELSE c.amount_kmf END),0)::text
               FROM international_shipment_charges c JOIN international_shipments s ON s.id=c.shipment_id
               WHERE c.amount_kmf > 0
                 AND EXISTS(SELECT 1 FROM international_shipment_hub_units hu WHERE hu.shipment_id=s.id)
                 ${scope.marketId ? 'AND s.market_id=$1' : ''}) AS source_kmf`,
    scope.marketId ? [scope.marketId] : [])).rows[0];
  add('shipment_charges_net_kmf', charges.journal_kmf, charges.source_kmf);

  const customs = (await client.query(
    `SELECT (SELECT COALESCE(SUM(m.amount_native),0)::text FROM financial_movements m
              WHERE m.source_kind='shipment_customs' ${scope.marketId ? 'AND m.market_id=$1' : ''}) AS journal_kmf,
            (SELECT COALESCE(SUM(cs.customs_paid_kmf),0)::text
               FROM customs_shipments cs JOIN international_shipments s ON s.customs_shipment_id=cs.id AND s.market_id=cs.market_id
              WHERE cs.declared_at IS NOT NULL AND cs.customs_paid_kmf>0
                AND EXISTS(SELECT 1 FROM international_shipment_hub_units hu WHERE hu.shipment_id=s.id)
                ${scope.marketId ? 'AND s.market_id=$1' : ''}) AS source_kmf`,
    scope.marketId ? [scope.marketId] : [])).rows[0];
  add('shipment_customs_kmf', customs.journal_kmf, customs.source_kmf);

  const orphans = (await client.query(
    `SELECT COUNT(*)::int AS n FROM financial_movements m
      WHERE (jsonb_typeof(m.provenance) <> 'object' OR m.provenance->>'source' IS NULL) ${scope.marketId ? 'AND m.market_id=$1' : ''}`,scope.marketId?[scope.marketId]:[])).rows[0].n;
  add('movements_without_provenance', orphans, 0);

  return { ok: checks.every(check => check.ok), checks };
}

module.exports = { summarize, projection, customerCashSubtotal, listMovements, listDocuments, reconcileWithSources, exportMovementsCsv };
