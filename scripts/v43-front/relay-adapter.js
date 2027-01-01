/**
 * @brief Adaptateur du Comptoir Relais V43 (module Hub embarqué, acteur « relay »), LECTURES SEULES. Fonction pure `build` : lectures serveur existantes
 * -> état du rendu de la maquette. Aucune autorité côté front : le relais vient de GET /api/market-delegation/session/capabilities (relay.relais_id) ;
 * toute ligne hors périmètre (autre relais, marché non autorisé) est écartée ; une donnée sans lecture serveur reste « Non disponible » (null), jamais zéro.
 * Convention de contrat : lectures serveur via variables `$` (voir tests/unit/v43-relay-adapter-contract.test.js).
 * Lectures : session/capabilities ; GET /api/relay/orders, /api/relay/orders/details, /api/relay/incidents, /api/relay/dashboard ;
 * GET /api/cash/collections, /api/cash/deposits ; GET /api/market-delegation/markets/:code/cash-custody (finance.read ; refus = Non disponible).
 * Lectures V35 (lot B1.3-bis) sous /api/admin/workspaces/operations/market/:code : GET '' (files relais), /relay-shipments (expéditions > KOMBOX > commandes > articles),
 * /relay-shipments/:ref/bags/:bag, /relay/labels/resolve?code=, /relay/boxes/scan?code= (lectures pures, agent relais seul pour les deux scans).
 * Aucune session de retrait (client-session/*) n'expose d'état en lecture : « Non disponible ».
 */
(function (root) {
  'use strict';
  const NP = 'Non disponible';
  const ROLES = Object.freeze(['agent_relais', 'admin', 'market_operator']);
  const CONSULT = Object.freeze({ agent_relais: false, admin: true, market_operator: true });
  // Responsable de marché : gestes d'exécution relais déduits des capabilities effectives par marché (session/capabilities), jamais du rôle.
  const EXEC = Object.freeze({ receive: 'execution.parcel.receive', cash: 'execution.cash.confirm', collect: 'execution.parcel.collect' });
  function execution($caps, only = null) {
    const held = everyMarket($caps);
    return held && only ? Object.fromEntries(Object.entries(held).map(([key, codes]) => [key, codes.filter(code => code === only)])) : held;
  }
  function everyMarket($caps) {
    // Décision propriétaire du 31/12/2026 : l'administrateur fait tous les gestes, sous son nom, là où le serveur l'annonce (every_post).
    if ($caps.role === 'admin' && $caps.every_post === true) { const codes = marketCodes($caps).sort(); return Object.fromEntries(Object.keys(EXEC).map(key => [key, [...codes]])); }
    if ($caps.role !== 'market_operator') return null;
    const held = {};
    for (const [key, capability] of Object.entries(EXEC)) {
      held[key] = [...new Set(($caps.markets || []).filter($m => ($m.capabilities || []).includes(capability)).map($m => $m.market_code))].sort();
    }
    return held;
  }
  const safe = s => String(s || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
  const money = (amount, currency) => (amount == null || !currency ? null : { amount, currency });

  /** Périmètre : l'agent est borné par son affectation relais ; un rôle central/délégué est borné par ses marchés autorisés. */
  function inScope($caps, $o) {
    if ($caps.role === 'agent_relais') return !!$caps.relay && $o.relais_nom === $caps.relay.name;
    if ($caps.role === 'market_operator') return ($caps.markets || []).some($m => $m.market_code === $o.market_code);
    return true;
  }

  /** Fonction pure : (capacités, commandes, détails par id, incidents, tableau de bord, encaissements, dépôts, garde) -> état. */
  function build({ caps: $caps, orders: $orders, details = {}, incidents: $inc, dashboard: $dash, collections: $col, deposits: $dep, custody, workspaces, shipments, relays = {}, only = null }) {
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
      rows.push({ ref: $o.reference, client, rail: $o.payment_mode === 'cash_relais' ? 'cash' : 'online', paid: $o.payment_status === 'paid', state: $o.status, cashPending: $o.status === 'pending' && $o.payment_mode === 'cash_relais' && $o.payment_status === 'pending' && !!collect,
        market: $o.market_code, amount: money(collect && collect.amount, collect && collect.currency), lines,
        facts: { total: $d ? lines.reduce((n, l) => n + l.qty, 0) : null, ready: $o.relay_ready_units, handed: $o.relay_handed_units, anomalies: $o.incidents_ouverts } });
    }
    const byRef = Object.fromEntries(rows.map(r => [r.ref, r]));
    // Encaissements et dépôts : serveur (agent = ses propres lignes) ; ligne hors commandes du périmètre écartée.
    const cash = (($col && $col.collections) || []).filter($c => byRef[$c.order_reference]).map($c => ({ id: 'REC-' + safe($c.id).slice(0, 8).toUpperCase(), ref: $c.order_reference,
      at: $c.confirmed_at, amount: $c.local_currency ? money($c.local_amount == null ? null : Number($c.local_amount), $c.local_currency) : null, by: $c.agent_name || NP }));
    const deposits = (($dep && $dep.deposits) || []).map($x => ({ id: String($x.id), at: $x.deposited_at, amount: $x.local_currency ? money($x.local_amount == null ? null : Number($x.local_amount), $x.local_currency) : null, proof: $x.reference || NP, status: $x.status, kind: $x.movement_kind || NP }));
    const cases = (($inc && $inc.incidents) || []).map($i => ({ id: String($i.id), client: byRef[$i.order_reference] ? byRef[$i.order_reference].client : NP, at: $i.created_at,
      type: $i.title || $i.incident_type, status: $i.status }));
    // Garde cash du marché (multihop : habilités -> destinations finales) : lecture finance.read ; refusée (null) = « Non disponible ». account_ref jamais affiché.
    const guard = {};
    for (const [code, $g] of Object.entries(custody || {})) guard[code] = !$g ? null : {
      destinations: ($g.destinations || []).map($x => ({ label: $x.label, kind: $x.kind, currency: $x.currency, status: $x.status })),
      recipients: ($g.recipients || []).map($r => ({ name: $r.full_name, role: $r.role, limit: $r.holding_limit_kmf })),
      limits: { holding: $g.limits && $g.limits.max_holding_kmf, days: $g.limits && $g.limits.market_max_days } };
    // Lectures V35 : une entrée par marché lu ; null = refusée, hors marché ou indisponible (« Non disponible », jamais zéro) ; absente = non lue.
    const kombox = { read: !!shipments, markets: {} };
    for (const [code, $p] of Object.entries(shipments || {})) kombox.markets[code] = !$p || !$p.market || $p.market.code !== code ? null : { shipments: ($p.shipments || []).map($sh => ({
      reference: $sh.reference, stage: $sh.stage, forwarder: $sh.forwarder_name || null, mode: $sh.transport_mode || null, receivable: $sh.receivable === true,
      boxes: ($sh.boxes || []).map($bx => ({ unitId: $bx.unit_id, ref: $bx.reference, state: $bx.state, orders: ($bx.orders || []).map($od => ({ ref: $od.reference, items: ($od.items || []).map($it => ({
        itemId: $it.order_item_id, product: $it.product, ordered: $it.ordered, expected: $it.expected, shipped: $it.shipped, missing: $it.missing, received: $it.received == null ? null : $it.received,
        gap: $it.received_gap == null ? null : $it.received_gap, incident: !!$it.incident_id, handed: $it.handed })) })) })) })) };
    const workspace = { read: !!workspaces, markets: {} };
    for (const [code, $w] of Object.entries(workspaces || {})) {
      const mine = $k => $caps.role !== 'agent_relais' || $k.relais_name === $caps.relay.name;
      workspace.markets[code] = !$w || !$w.scope || $w.scope.code !== code || !$w.summary || !$w.queues || !$w.queues.relay ? null : {
        toReceive: $w.summary.relay_to_receive, toCollect: $w.summary.relay_to_collect,
        // Source: canonical local_receipt_pending queue, exact relay ID (never display-name authority).
        localReceiptPending: !Array.isArray($w.queues.relay.local_receipt_pending) ? null : $w.queues.relay.local_receipt_pending
          .filter(row => ($caps.role === 'agent_relais' ? String(row.relais_id) === String($caps.relay.relais_id) : !!execution($caps)?.receive.includes(code)) && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(String(row.id)) && typeof row.reference === 'string')
          .map(row => ({ id: row.id, ref: row.reference, items: row.item_count, ...($caps.role === 'market_operator' ? { relay: row.relais_name || null } : {}) })),
        parcels: ($w.queues.relay.to_collect || []).filter(mine).map($k => ({ ref: $k.reference, order: $k.order_ref, status: $k.status, items: $k.item_count })),
        incoming: ($w.queues.relay.to_receive || []).filter(mine).map($k => ({ ref: $k.reference, order: $k.order_ref, status: $k.status, items: $k.item_count })) };
    }
    const kpi = $dash && $dash.kpi;
    const cashLabel = kpi ? (kpi.montant_cash_par_devise || []).map($c => `${new Intl.NumberFormat('fr-FR').format($c.amount)} ${$c.currency}`).join(' + ')
      + (kpi.cash_sans_montant_local ? `${(kpi.montant_cash_par_devise || []).length ? ' + ' : ''}${kpi.cash_sans_montant_local} sans montant local` : '') || '0' : null;
    const relayNames = [...new Set(scoped.map($o => $o.relais_nom).filter(Boolean))];
    const label = $caps.role === 'agent_relais' ? ($caps.relay.market_code ? $caps.relay.market_code + ' · ' : '') + $caps.relay.name : relayNames.length === 1 ? relayNames[0] : 'Relais du périmètre autorisé';
    return { actor: 'relay', pos: [], units: [], boxes: [], ships: [], exceptions: [], seq: 0, boxseq: 0, shipseq: 0, exseq: 0, notesDraft: {}, supplierModes: {}, deliveries: [], deliverySeq: 0, dirV2: {},
      v43: { orders: [], cash, deposits, cases, messages: [], sequence: 0 }, relayTab: 'desk',
      _product: product, _upstream: { orders: [], details: {} }, _session: { label: null }, _markets: [],
      _context: { consultation: CONSULT[$caps.role] !== false, market: 'KM' },
      _relay: { orders: rows, names, label, currency: currencies.size === 1 ? [...currencies][0] : null, cashLabel, cashCount: kpi ? kpi.cash_a_encaisser : null,
        custody: guard, reads: { collections: !!$col, deposits: !!$dep, incidents: !!$inc, dashboard: !!$dash }, kombox, workspace, role: $caps.role, ...(execution($caps) ? { exec: execution($caps, only) } : {}), marketCodes: marketCodes($caps), relays, canScan: $caps.role === 'agent_relais', relaisId: $caps.relay ? $caps.relay.relais_id : null } };
  }

  /** Lectures existantes. Un refus de la garde cash (rôle sans finance.read) n'est pas une erreur : « Non disponible ». */
  async function load(fetchJson, context, { operational = false, historyOnly = false, market = null } = {}) {
    const caps = await fetchJson('/api/market-delegation/session/capabilities');
    if (!ROLES.includes(caps.role) || !Array.isArray(caps.destinations) || !caps.destinations.includes('relay') || (caps.role === 'agent_relais' && !caps.relay)) return build({ caps });
    const counter = operational && caps.role === 'agent_relais';
    if(historyOnly&&(!counter||context))throw new Error('Lecture historique réservée au relais opérationnel hors recette.');
    // Marché choisi dans la barre du back-office : le serveur filtre, l'écran ne montre plus le relais d'un autre pays.
    const scoped = !context && !counter && market && marketCodes(caps).includes(market) ? market : null;
    const scopeQuery = scoped ? '&market=' + encodeURIComponent(scoped) : '';
    let orders;
    const optional = async url => { try { return await fetchJson(url); } catch (e) { if (e && (e.status === 401 || e.status === 403 || e.status === 404)) return null; throw e; } };
    if (context) {
      // A focused recipe must not load the 50 newest unrelated orders (and their details).
      const { market, order } = context;
      if (!marketCodes(caps).includes(market) || !order || order.length > 120) return { denied: true };
      const result = await optional('/api/relay/orders?market=' + encodeURIComponent(market)
        + '&reference=' + encodeURIComponent(order) + '&limit=100' + (counter ? '&view=counter' : ''));
      const exact = (result?.orders || []).find($o => $o.market_code === market && $o.reference === order && inScope(caps, $o));
      if (!exact) return { denied: true };
      orders = { orders: [exact], total: 1 };
    } else if (counter) {
      // Ne pas confondre la première page avec la totalité des commandes du relais.
      const all = [], seen = new Set();
      for (let offset = 0; ; offset += 100) {
        const page = await fetchJson('/api/relay/orders?view=counter&limit=100&offset=' + offset);
        if (!Array.isArray(page.orders) || page.orders.length > 100) throw new Error('Lecture commandes du comptoir invalide.');
        for (const row of page.orders) {
          if (!row.id || seen.has(row.id)) throw new Error('Pagination commandes du comptoir incohérente.');
          seen.add(row.id);
          all.push(row);
        }
        if (page.orders.length < 100) break;
      }
      orders = { orders: all, total: all.length };
    } else orders = await fetchJson('/api/relay/orders?limit=50' + scopeQuery);
    // La liste par défaut commence à l'expédition et tait les paiements attendus : on les relit pour le responsable
    // habilité à encaisser et pour l'administrateur.
    if (!context && (caps.role === 'admin' || execution(caps)?.cash.length)) {
      const due = await optional('/api/relay/orders?limit=100&status=pending' + scopeQuery);
      const seen = new Set((orders.orders || []).map($o => $o.id)), more = (due?.orders || []).filter($o => !seen.has($o.id));
      orders = { ...orders, orders: [...(orders.orders || []), ...more] };
    }
    // The historical register uses list-level handed/ready facts and
    // scoped cash collections only. Do not fetch nominative order details
    // or operational queues merely to consult that register.
    if(historyOnly){
      const collections=await optional('/api/cash/collections');
      const history=build({caps,orders,collections});
      history._relay.historyOnly=true;
      return history;
    }
    const details = {};
    const ids = (orders.orders || []).filter($o => inScope(caps, $o)).map($o => $o.id);
// Une seule lecture pour tous les dossiers : une lecture par commande épuisait le quota de l'agent.
    for (let i = 0; i < ids.length; i += 100) Object.assign(details, (await optional('/api/relay/orders/details?ids=' + ids.slice(i, i + 100).map(encodeURIComponent).join(',')))?.details || {});
    for (const id of Object.keys(details)) if (!details[id]) delete details[id];
    // Legacy cash lists are restricted by routes/cash.js to admin and relay agents.
    // The delegated finance workspace has its own reader; do not substitute its population here.
    const legacyCash = caps.role === 'admin' || caps.role === 'agent_relais';
    const [incidents, dashboard, collections, deposits] = await Promise.all([
      optional('/api/relay/incidents'), optional('/api/relay/dashboard'),
      legacyCash ? optional('/api/cash/collections') : null,
      legacyCash ? optional('/api/cash/deposits') : null
    ]);
    const codes = context ? [context.market] : scoped ? [scoped] : marketCodes(caps);
    const custody = {};
    for (const code of codes) {
      // Central admin capabilities do not imply an active finance.read membership.
      const granted = (caps.markets || []).some(entry => entry.market_code === code && entry.capabilities?.includes('finance.read'));
      const result = granted ? await optional('/api/market-delegation/markets/' + encodeURIComponent(code) + '/cash-custody') : null;
      custody[code] = result?.market?.code === code ? result : null;
    }
    const base = '/api/admin/workspaces/operations/market/';
    const workspaces = {}, shipments = {};
    for (const code of codes) {
      workspaces[code] = await optional(base + encodeURIComponent(code));
      shipments[code] = await optional(base + encodeURIComponent(code) + '/relay-shipments');
    }
    // Liste des relais du marché pour la session de retrait du responsable de marché : lecture existante network.read (null = non délégué, saisie conservée ; error = lecture en échec).
    const relays = {};
    for (const code of (execution(caps)?.collect || []).filter(code=>!context||code===context.market)) {
      if (caps.role !== 'admin' && !(caps.markets || []).some(entry => entry.market_code === code && entry.capabilities?.includes('network.read'))) { relays[code] = null; continue; }
      try {
        const net = await fetchJson('/api/market-delegation/markets/' + encodeURIComponent(code) + '/network/relais');
        relays[code] = net?.market?.code === code && Array.isArray(net.relais) ? { rows: net.relais.filter(r => r && r.id && r.is_active !== false).map(r => ({ id: String(r.id), name: String(r.name || '') })) } : { error: true };
      } catch (e) { relays[code] = e && (e.status === 401 || e.status === 403) ? null : { error: true }; }
    }
    // Le serveur borne aux marchés autorisés ; quand un pays est choisi à l'écran, seules ses pertes comptent.
    const ofCountry = scoped && incidents ? { ...incidents, incidents: (incidents.incidents || []).filter($i => $i.market_code === scoped) } : incidents;
    return build({ caps, orders, details, incidents: ofCountry, dashboard, collections, deposits, custody, workspaces, shipments, relays, only: scoped });
  }

  /** Marchés à lire : l'agent relais n'a que le marché de son relais affecté (caps.relay.market_code, lu serveur) ; admin / market_operator : leurs marchés autorisés. */
  function marketCodes(caps) {
    return caps.role === 'agent_relais' ? (caps.relay && caps.relay.market_code ? [caps.relay.market_code] : []) : [...new Set((caps.markets || []).map($m => $m.market_code))];
  }
  const OPS = '/api/admin/workspaces/operations/market/';
  /** Scans en lecture pure : KOMBOX (contenu attendu), étiquette article, sac d'une expédition. Rôle, affectation et marché vérifiés avant tout appel. */
  async function lookup(fetchJson, rs, kind, { market, code, shipment } = {}) {
    const agent = !!rs && rs.role === 'agent_relais' && !!rs.relaisId;
    const admin = !!rs && rs.role === 'admin';
    const allowed = kind === 'bag' ? agent || admin : agent;
    const mk = String(market || '');
    if (!allowed || !mk || !String(code || '').trim()) return { denied: true };
    if (!(rs.marketCodes || []).includes(mk)) return { denied: true, reason: 'market' };
    const q = encodeURIComponent(String(code).trim());
    try {
      if (kind === 'box') { const $ex = await fetchJson(OPS + encodeURIComponent(mk) + '/relay/boxes/scan?code=' + q);
        return { kind, shipment: $ex.shipment_reference, stage: $ex.stage, box: $ex.box_reference, items: ($ex.items || []).map($ti => ({ itemId: $ti.order_item_id, product: $ti.product, expected: $ti.expected_in_box, repere: $ti.repere || null, attested: $ti.attested === true, received: $ti.received == null ? null : $ti.received })) }; }
      if (kind === 'label') { const $lr = await fetchJson(OPS + encodeURIComponent(mk) + '/relay/labels/resolve?code=' + q); const $lb = $lr && $lr.label;
        return $lb ? { kind, labelId: $lb.label_id, itemId: $lb.order_item_id, boxUnitId: $lb.box_unit_id, type: $lb.target_type, alias: $lb.short_alias || null, unit: $lb.unit_number == null ? null : $lb.unit_number, box: $lb.box_reference || null, inBox: !!$lb.box_unit_id } : { unavailable: true }; }
      if (kind === 'bag') { const $bg = await fetchJson(OPS + encodeURIComponent(mk) + '/relay-shipments/' + encodeURIComponent(String(shipment || '')) + '/bags/' + q);
        return { kind, bag: $bg.bag_reference, box: $bg.box_reference, order: $bg.order_reference, parcel: $bg.parcel_reference, shipment: $bg.shipment_reference, stage: $bg.stage, contents: ($bg.contents || []).map($ct => ({ product: $ct.product_name, quantity: $ct.quantity })) }; }
    } catch (e) { if (e && [400, 401, 403, 404].includes(e.status)) return { unavailable: true, status: e.status }; throw e; }
    return { denied: true };
  }
  const api = { build, load, lookup, marketCodes, inScope, ROLES, CONSULT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43RelayAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
