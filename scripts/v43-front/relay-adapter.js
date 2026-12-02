/**
 * @brief Adaptateur du Comptoir Relais V43 (module Hub embarqué, acteur « relay »), LECTURES SEULES. Fonction pure `build` : lectures serveur existantes
 * -> état du rendu de la maquette. Aucune autorité côté front : le relais vient de GET /api/market-delegation/session/capabilities (relay.relais_id) ;
 * toute ligne hors périmètre (autre relais, marché non autorisé) est écartée ; une donnée sans lecture serveur reste « Non projeté » (null), jamais zéro.
 * Convention de contrat : lectures serveur via variables `$` (voir tests/unit/v43-relay-adapter-contract.test.js).
 * Lectures : session/capabilities ; GET /api/relay/orders, /api/relay/orders/:id, /api/relay/incidents, /api/relay/dashboard ;
 * GET /api/cash/collections, /api/cash/deposits ; GET /api/market-delegation/markets/:code/cash-custody (finance.read ; refus = Non projeté).
 */
(function (root) {
  'use strict';
  const NP = 'Non projeté';
  const ROLES = Object.freeze(['agent_relais', 'admin', 'market_operator']);
  const CONSULT = Object.freeze({ agent_relais: false, admin: true, market_operator: true });
  const safe = s => String(s || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
  const money = (amount, currency) => (amount == null || !currency ? null : { amount, currency });

  /** Périmètre : l'agent est borné par son affectation relais ; un rôle central/délégué est borné par ses marchés autorisés. */
  function inScope($caps, $o) {
    if ($caps.role === 'agent_relais') return !!$caps.relay && $o.relais_nom === $caps.relay.name;
    if ($caps.role === 'market_operator') return ($caps.markets || []).some($m => $m.market_code === $o.market_code);
    return true;
  }

  /** Fonction pure : (capacités, commandes, détails par id, incidents, tableau de bord, encaissements, dépôts, garde) -> état. */
  function build({ caps: $caps, orders: $orders, details = {}, incidents: $inc, dashboard: $dash, collections: $col, deposits: $dep, custody }) {
    if (!$caps || !ROLES.includes($caps.role) || !Array.isArray($caps.destinations) || !$caps.destinations.includes('relay')) return { denied: true, role: $caps ? $caps.role : null };
    if ($caps.role === 'agent_relais' && !$caps.relay) return { denied: true, role: $caps.role, reason: 'relay_unassigned' };
    const product = {}, names = {}, rows = [];
    const key = name => { const k = name || NP; if (!product[k]) product[k] = [k, NP, '']; return k; };
    const scoped = ($orders && $orders.orders || []).filter($o => inScope($caps, $o));
    const currencies = new Set();
    for (const $o of scoped) {
      const client = 'C' + (safe($o.client_phone) || safe($o.client_nom) || safe($o.reference));
      names[client] = $o.client_nom || 'Client';
      const $d = details[$o.id];
      const lines = $d ? ($d.items || []).map($i => ({ sku: key($i.produit), qty: $i.quantity })) : [];
      const collect = $o.a_encaisser && $o.a_encaisser.available ? $o.a_encaisser : null;
      if (collect) currencies.add(collect.currency);
      rows.push({ ref: $o.reference, client, rail: $o.payment_mode === 'cash_relais' ? 'cash' : 'online', paid: $o.payment_status === 'paid', state: $o.status,
        market: $o.market_code, amount: money(collect && collect.amount, collect && collect.currency), lines,
        facts: { total: $d ? lines.reduce((n, l) => n + l.qty, 0) : null, ready: $o.relay_ready_units, handed: $o.relay_handed_units, anomalies: $o.incidents_ouverts } });
    }
    const byRef = Object.fromEntries(rows.map(r => [r.ref, r]));
    // Encaissements et dépôts : serveur (agent = ses propres lignes) ; ligne hors commandes du périmètre écartée.
    const cash = (($col && $col.collections) || []).filter($c => byRef[$c.order_reference]).map($c => ({ id: 'REC-' + safe($c.id).slice(0, 8).toUpperCase(), ref: $c.order_reference,
      at: $c.confirmed_at, amount: money(Number($c.amount_kmf), 'KMF'), by: $c.agent_name || NP }));
    const deposits = (($dep && $dep.deposits) || []).map($x => ({ id: String($x.id), at: $x.deposited_at, amount: money(Number($x.amount_kmf), 'KMF'), proof: $x.reference || NP, status: $x.status, kind: $x.movement_kind || NP }));
    const cases = (($inc && $inc.incidents) || []).filter($i => byRef[$i.order_reference]).map($i => ({ id: String($i.id), client: byRef[$i.order_reference].client, at: $i.created_at,
      type: $i.title || $i.incident_type, status: $i.status }));
    // Garde cash du marché (multihop : habilités -> destinations finales) : lecture finance.read ; refusée (null) = « Non projeté ». account_ref jamais affiché.
    const guard = {};
    for (const [code, $g] of Object.entries(custody || {})) guard[code] = !$g ? null : {
      destinations: ($g.destinations || []).map($x => ({ label: $x.label, kind: $x.kind, currency: $x.currency, status: $x.status })),
      recipients: ($g.recipients || []).map($r => ({ name: $r.full_name, role: $r.role, limit: $r.holding_limit_kmf })),
      limits: { holding: $g.limits && $g.limits.max_holding_kmf, days: $g.limits && $g.limits.market_max_days } };
    const kpi = $dash && $dash.kpi;
    const cashLabel = kpi ? (kpi.montant_cash_par_devise || []).map($c => `${new Intl.NumberFormat('fr-FR').format($c.amount)} ${$c.currency}`).join(' + ')
      + (kpi.cash_sans_montant_local ? `${(kpi.montant_cash_par_devise || []).length ? ' + ' : ''}${kpi.cash_sans_montant_local} sans montant local` : '') || '0' : null;
    const relayNames = [...new Set(scoped.map($o => $o.relais_nom).filter(Boolean))];
    const label = $caps.role === 'agent_relais' ? $caps.relay.name : relayNames.length === 1 ? relayNames[0] : 'Relais du périmètre autorisé';
    return { actor: 'relay', pos: [], units: [], boxes: [], ships: [], exceptions: [], seq: 0, boxseq: 0, shipseq: 0, exseq: 0, notesDraft: {}, supplierModes: {}, deliveries: [], deliverySeq: 0, dirV2: {},
      v43: { orders: [], cash, deposits, cases, messages: [], sequence: 0 }, relayTab: 'desk',
      _product: product, _upstream: { orders: [], details: {} }, _session: { label: null }, _markets: [],
      _context: { consultation: CONSULT[$caps.role] !== false, market: 'KM' },
      _relay: { orders: rows, names, label, currency: currencies.size === 1 ? [...currencies][0] : null, cashLabel, cashCount: kpi ? kpi.cash_a_encaisser : null,
        custody: guard, reads: { collections: !!$col, deposits: !!$dep, incidents: !!$inc, dashboard: !!$dash }, relaisId: $caps.relay ? $caps.relay.relais_id : null } };
  }

  /** Lectures existantes. Un refus de la garde cash (rôle sans finance.read) n'est pas une erreur : « Non projeté ». */
  async function load(fetchJson) {
    const caps = await fetchJson('/api/market-delegation/session/capabilities');
    if (!ROLES.includes(caps.role) || !Array.isArray(caps.destinations) || !caps.destinations.includes('relay') || (caps.role === 'agent_relais' && !caps.relay)) return build({ caps });
    const orders = await fetchJson('/api/relay/orders?limit=50');
    const optional = async url => { try { return await fetchJson(url); } catch (e) { if (e && (e.status === 401 || e.status === 403 || e.status === 404)) return null; throw e; } };
    const details = {};
    const ids = (orders.orders || []).filter($o => inScope(caps, $o)).map($o => $o.id);
    for (let i = 0; i < ids.length; i += 6) await Promise.all(ids.slice(i, i + 6).map(async id => { details[id] = await optional('/api/relay/orders/' + encodeURIComponent(id)); }));
    for (const id of Object.keys(details)) if (!details[id]) delete details[id];
    const [incidents, dashboard, collections, deposits] = await Promise.all(['/api/relay/incidents', '/api/relay/dashboard', '/api/cash/collections', '/api/cash/deposits'].map(optional));
    const custody = {};
    for (const code of (caps.markets || []).map($m => $m.market_code)) custody[code] = await optional('/api/market-delegation/markets/' + encodeURIComponent(code) + '/cash-custody');
    return build({ caps, orders, details, incidents, dashboard, collections, deposits, custody });
  }
  const api = { build, load, inScope, ROLES, CONSULT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43RelayAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
