/**
 * Adaptateur Alertes & exceptions V43 : lectures serveur -> état d'affichage. Fonction pure `build`, lectures GET seules dans `load`.
 * Lectures (routes/admin-action-center.js, services/action-center-workspace.js publicSignal/summaryFromStats, PR #5407 : @db-write none, un snooze échu est projeté « open »,
 * liste, compteurs et filtres cohérents, aucune écriture) : GET /api/admin/action-center/market/:code (signaux actifs open/acknowledged/snoozed) et, pour l'historique,
 * la même route avec ?status=resolved. Aucune écriture, aucun calcul : le total d'une liste est celui de `pagination`, une valeur absente ou un refus = null (« Non projeté »).
 * Contrat de champs : tests/unit/v43-action-adapter-contract.test.js (variables `$`).
 */
(function (root) {
  'use strict';
  const AC = '/api/admin/action-center/market/';
  const nz = v => (v === undefined || v === '' ? null : v);
  function scopesFor($caps) {
    if (!$caps || !($caps.destinations || []).includes('action')) return [];
    return ($caps.markets || [])
      .filter($mk => $caps.role === 'admin' || ($caps.role === 'market_operator'
        && ($mk.capabilities || []).includes('dashboard.market.read')))
      .map($mk => $mk.market_code);
  }
  function list($w) {
    if (!$w || !Array.isArray($w.signals)) return null;
    const $pg = $w.pagination || {};
    return { total: nz($pg.total), rows: $w.signals.map($s => ({ ref: nz($s.signal_ref), severity: nz($s.severity), title: nz($s.title), owner: nz($s.owner_role), status: nz($s.status), createdAt: nz($s.created_at), actions: Array.isArray($s.actions) ? $s.actions : [], href: $s.work_item ? nz($s.work_item.href) : null })) };
  }
  function build({ caps, market, data }) {
    const $caps = caps || {}, scopes = scopesFor($caps);
    if (!scopes.length) return { denied: true };
    if (!scopes.includes(market)) return { denied: true, reason: 'scope', scopes };
    const $w = (data && data.active) || null;
    return { denied: false, role: $caps.role, scopes, market, caps: $caps, scope: $w && $w.scope && $w.scope.market ? { name: nz($w.scope.market.name), currency: nz($w.scope.market.currency) } : null,
      active: list($w), history: list(data && data.history) };
  }
  async function optional(fetchJson, u) { try { return await fetchJson(u); } catch (e) { if (e && [400, 401, 403, 404, 409].includes(e.status)) return null; throw e; } }
  /** Chargement : capacités, puis deux lectures du marché choisi (actifs, résolus) ; un marché hors périmètre n'appelle rien. */
  async function load(fetchJson, { market } = {}) {
    const caps = await fetchJson('/api/market-delegation/session/capabilities');
    const scopes = scopesFor(caps);
    if (!scopes.length) return { denied: true, caps, data: {} };
    const code = market || scopes[0];
    if (!scopes.includes(code)) return { ...build({ caps, market: code }), caps, data: {} };
    const u = AC + encodeURIComponent(code);
    const [active, history] = await Promise.all([optional(fetchJson, u), optional(fetchJson, u + '?status=resolved')]);
    const data = { active, history };
    return { ...build({ caps, market: code, data }), caps, data };
  }
  async function verifySignal(fetchJson, { market, ref, expected, role, snoozedUntil }) {
    try {
      const session = await fetchJson('/api/market-delegation/session/capabilities');
      if (session.role !== role || !scopesFor(session).includes(market)) return 'refused';
      const endpoint = AC + encodeURIComponent(market);
      for (let offset = 0; offset < 1000;) {
        const query = new URLSearchParams({ limit: '100', offset: String(offset) });
        query.set('status', expected);
        const page = await fetchJson(endpoint + '?' + query);
        if (page?.scope?.market?.code !== market || !Array.isArray(page.signals)
          || page.pagination?.offset !== offset || !Number.isSafeInteger(page.pagination.total)) return 'uncertain';
        const found = page.signals.find(signal => signal.signal_ref === ref);
        if (found) {
          if (found.status !== expected) return 'different';
          if (expected === 'snoozed') {
            const deadline = Date.parse(found.snoozed_until);
            if (!Number.isFinite(deadline)) return 'uncertain';
            if (snoozedUntil != null && deadline !== Date.parse(snoozedUntil)) return 'different';
          }
          return 'confirmed';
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
