/**
 * Adaptateur Alertes & exceptions V43 : lectures serveur -> état d'affichage. Fonction pure `build`, lectures GET seules dans `load`.
 * Lectures (routes/admin-action-center.js, services/action-center-workspace.js publicSignal/summaryFromStats, PR #5407 : @db-write none, un snooze échu est projeté « open »,
 * liste, compteurs et filtres cohérents, aucune écriture) : GET /api/admin/action-center/market/:code (signaux actifs open/acknowledged/snoozed) et, pour l'historique,
 * la même route avec ?status=resolved. Aucune écriture, aucun calcul : le total d'une liste est celui de `pagination`, une valeur absente ou un refus = null (« Non disponible »).
 * Contrat de champs : tests/unit/v43-action-adapter-contract.test.js (variables `$`).
 */
(function (root) {
  'use strict';
  const AC = '/api/admin/action-center/market/';
  const AGENT = '/api/agent/action-center';
  const isAgent = role => ['agent_hub', 'agent_relais', 'agent_transitaire'].includes(role);
  const nz = v => (v === undefined || v === '' ? null : v);
  function scopesFor($caps) {
    if (!$caps || !($caps.destinations || []).includes('action')) return [];
    return ($caps.markets || [])
      .filter($mk => $caps.role === 'admin' || ($caps.role === 'market_operator'
        && ($mk.capabilities || []).includes('dashboard.market.read')))
      .map($mk => $mk.market_code);
  }
  function signalTitle(signal) {
    if (signal.signal_type !== 'cash_expiring') return nz(signal.title);
    const amount = signal.amount_display;
    return 'Cash non couvert — ' + (amount && Number.isFinite(amount.value) && typeof amount.label === 'string' && amount.label.trim()
      ? amount.label : 'montant non disponible');
  }
  function list($w) {
    if (!$w || !Array.isArray($w.signals)) return null;
    const $pg = $w.pagination || {};
    return { total: nz($pg.total), rows: $w.signals.map($s => ({ ref: nz($s.signal_ref), severity: nz($s.severity), title: signalTitle($s), owner: nz($s.owner_role), status: nz($s.status), createdAt: nz($s.created_at), dueAt: nz($s.due_at), overdue: $s.overdue === true, actions: Array.isArray($s.actions) ? $s.actions : [], href: $s.work_item ? nz($s.work_item.href) : null })) };
  }
  function build({ caps, market, data }) {
    const $caps = caps || {}, scopes = scopesFor($caps);
    if (!scopes.length) return { denied: true };
    if (!scopes.includes(market)) return { denied: true, reason: 'scope', scopes };
    const exact = w => w?.scope?.market?.code === market ? w : null;
    const $w = exact(data?.active);
    return { denied: false, role: $caps.role, scopes, market, caps: $caps, scope: $w && $w.scope && $w.scope.market ? { name: nz($w.scope.market.name), currency: nz($w.scope.market.currency) } : null,
      active: list($w), history: list(exact(data?.history)) };
  }
  /** Les alertes actives sont lues en entier : un retard au-delà de la première page doit se voir. */
  async function readAll(fetchJson, url, filter) {
    const first = await optional(fetchJson, url + (filter ? '?' + filter : ''));
    if (!first || !Array.isArray(first.signals)) return first;
    const signals = [...first.signals], total = Number(first.pagination?.total) || 0;
    while (signals.length < total && signals.length < 2000) {
      const next = await optional(fetchJson, url + '?limit=100&offset=' + signals.length + (filter ? '&' + filter : ''));
      if (!next?.signals?.length) break;
      signals.push(...next.signals);
    }
    return { ...first, signals };
  }
  async function optional(fetchJson, u) { try { return await fetchJson(u); } catch (e) { if (e && [400, 401, 403, 404, 409].includes(e.status)) return null; throw e; } }
  /** Tous les pays : une seule liste, chaque alerte garde son pays. Un pays illisible est nommé, jamais compté à zéro. */
  async function loadAll(fetchJson, caps, scopes, severity) {
    const parts = await Promise.all(scopes.map(market => load(async url => (url === '/api/market-delegation/session/capabilities' ? caps : fetchJson(url)), { market, severity })));
    const merge = key => {
      const read = parts.filter(p => p[key]);
      if (!read.length) return null;
      return { total: read.every(p => p[key].total !== null) ? read.reduce((n, p) => n + p[key].total, 0) : null,
        rows: read.flatMap(p => p[key].rows.map(row => ({ ...row, market: p.market }))).sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0)) };
    };
    return { denied: false, role: caps.role, caps, scopes, market: 'ALL', severity, scope: { name: 'Tous les pays' }, active: merge('active'), history: merge('history'),
      unread: parts.filter(p => !p.active).map(p => p.market) };
  }
  /** Chargement : capacités, puis deux lectures du marché choisi (actifs, résolus) ; un marché hors périmètre n'appelle rien. */
  async function load(fetchJson, { market, severity = '' } = {}) {
    if (!['', 'critical', 'urgent', 'warning', 'info'].includes(severity)) throw Error('Invalid severity filter');
    const caps = await fetchJson('/api/market-delegation/session/capabilities');
    if (isAgent(caps.role) && caps.destinations?.includes('action')) {
      const active = await optional(fetchJson, AGENT);
      if (active?.role !== caps.role) return { denied: true };
      return { role:caps.role, caps, agent:true, market:'—', scopes:[], active:list(active), history:null,
        scope:{name:'Signaux qui me sont attribués'} };
    }
    const scopes = scopesFor(caps);
    if (!scopes.length) return { denied: true, caps, data: {} };
    if (market === 'ALL' && scopes.length > 1) return loadAll(fetchJson, caps, scopes, severity);
    const code = market && market !== 'ALL' ? market : scopes[0];
    if (!scopes.includes(code)) return { ...build({ caps, market: code }), caps, data: {} };
    const filter = severity ? 'severity=' + encodeURIComponent(severity) : '';
    const u = AC + encodeURIComponent(code);
    const [active, history] = await Promise.all([readAll(fetchJson, u, filter), optional(fetchJson, u + '?status=resolved' + (filter ? '&' + filter : ''))]);
    const data = { active, history };
    return { ...build({ caps, market: code, data }), caps, data, severity };
  }
  async function verifySignal(fetchJson, { market, ref, expected, role, actor, receiptVersion, snoozedUntil }) {
    try {
      const identity = async () => {
        const me = await fetchJson('/api/auth/me');
        return actor && me?.id === actor && me.role === role;
      };
      if (!await identity()) return 'refused';
      const session = await fetchJson('/api/market-delegation/session/capabilities');
      const agent = isAgent(role);
      if (session.role !== role || !(agent ? session.destinations?.includes('action') : scopesFor(session).includes(market))) return 'refused';
      const endpoint = agent ? AGENT : AC + encodeURIComponent(market);
      for (let offset = 0; offset < 1000;) {
        const query = new URLSearchParams({ limit: '100', offset: String(offset) });
        if (!agent || expected === 'snoozed') query.set('status', expected);
        const page = await fetchJson(endpoint + '?' + query);
        if ((agent ? page?.role !== role : page?.scope?.market?.code !== market) || !Array.isArray(page.signals)
          || page.pagination?.offset !== offset || !Number.isSafeInteger(page.pagination.total)) return 'uncertain';
        const found = page.signals.find(signal => signal.signal_ref === ref);
        if (found) {
          if (found.status !== expected) return 'different';
          if (expected === 'snoozed') {
            const deadline = Date.parse(found.snoozed_until);
            if (!Number.isFinite(deadline) || deadline <= Date.now()) return 'different';
            if (!snoozedUntil || deadline !== Date.parse(snoozedUntil)) return 'different';
          }
          if (!Number.isFinite(Date.parse(receiptVersion)) || Date.parse(found.updated_at) !== Date.parse(receiptVersion)) return 'uncertain';
          return await identity() ? 'confirmed' : 'refused';
        }
        if (!page.signals.length || offset + page.signals.length >= page.pagination.total) return 'absent';
        offset += page.signals.length;
      }
    } catch (error) {
      if ([401, 403, 404].includes(error.status)) return 'refused';
    }
    return 'uncertain';
  }
  const api = { build, load, scopesFor, verifySignal };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ActionAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
