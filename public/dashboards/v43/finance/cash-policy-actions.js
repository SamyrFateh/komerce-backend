/**
 * RM07 V44 : politique de caisse du marché (cash_control.policy.manage), montée sous Finance & comptabilité pour le marché courant.
 * Routes existantes : GET|PUT /api/market-delegation/markets/:code/cash-control-policy. Offert seulement avec la capability sur ce marché ;
 * le marché vient de la route, jamais d'un champ ; succès annoncé après relecture concordante.
 */
(function (root) {
  'use strict';
  const CAP = 'cash_control.policy.manage';
  const MODES = [['SINGLE', 'Une seule confirmation'], ['DUAL_ALWAYS', 'Double confirmation systématique']];
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const eligible = (caps, market) => !!market && market !== 'ALL' && ((((caps && caps.markets) || []).find(m => m.market_code === market) || {}).capabilities || []).includes(CAP);
  async function call(fetchFn, url, method, body) {
    let r; try { r = await fetchFn(url, { method: method || 'GET', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch (e) { return { ok: false, status: 0, data: { error: 'Réseau indisponible.' } }; }
    let data = null; try { data = await r.json(); } catch (e) { data = null; }
    return { ok: r.ok, status: r.status, data: data || {} };
  }
  const fail = r => (r.data && (r.data.error || r.data.message)) || 'Refus du serveur (' + r.status + ').';
  const fd = f => ({ get: n => (f.elements && f.elements[n] ? f.elements[n].value : null), on: n => !!(f.elements && f.elements[n] && f.elements[n].checked) });
  async function mount({ host, fetchFn, caps, market }) {
    if (!host) return null;
    if (!eligible(caps, market)) { host.innerHTML = ''; return null; }
    const url = '/api/market-delegation/markets/' + encodeURIComponent(market) + '/cash-control-policy';
    const ident = {}; host.__rmIdentity = ident; const live = () => host.__rmIdentity === ident;
    let msg = '', bad = false;
    const draw = async () => {
      const r = await call(fetchFn, url), p = r.ok && r.data.policy;
      if (!p || typeof p.cash_enabled !== 'boolean') { host.innerHTML = '<section class="panel" data-rm-error><h2>Politique de caisse</h2><p class="muted">Lecture impossible : ' + esc(fail(r)) + ' Aucune modification n’est proposée.</p></section>'; return null; }
      host.innerHTML = '<section class="panel" data-rm-cash-policy><h2>Politique de caisse · ' + esc(market) + '</h2><form class="v4-form" data-rm-cash-form><label>Encaissement en espèces <select name="cash_enabled"><option value="true"' + (p.cash_enabled ? ' selected' : '') + '>Activé</option><option value="false"' + (p.cash_enabled ? '' : ' selected') + '>Désactivé</option></select></label>'
        + '<label>Confirmation <select name="confirmation_mode">' + MODES.map(m => '<option value="' + m[0] + '"' + (p.confirmation_mode === m[0] ? ' selected' : '') + '>' + esc(m[1]) + '</option>').join('') + '</select></label>'
        + '<label>Délai de garde maximal (jours) <input name="custody_max_days" type="number" min="1" max="365" step="1" value="' + esc(p.custody_max_days == null ? '' : p.custody_max_days) + '" placeholder="' + (p.custody_max_days == null ? 'Défaut central' : '') + '"></label>'
        + '<label><input name="custody_default" type="checkbox"> Revenir au délai central par défaut</label><button type="submit" class="primary" data-geste="finance.politique.enregistrer">Enregistrer la politique</button></form><p class="muted" data-rm-msg role="status" data-state="' + (bad ? 'error' : 'ok') + '">' + esc(msg) + '</p></section>';
      return p;
    };
    await draw();
    host.addEventListener('submit', async ev => {
      const f = ev.target.closest && ev.target.closest('[data-rm-cash-form]'); if (!f || !live()) return; ev.preventDefault();
      const d = fd(f), body = { cash_enabled: d.get('cash_enabled') === 'true', confirmation_mode: d.get('confirmation_mode') }, raw = String(d.get('custody_max_days') || '').trim();
      if (d.on('custody_default')) body.custody_max_days = null;
      else if (raw) { const n = Number(raw); if (!Number.isInteger(n) || n < 1 || n > 365) { msg = 'Délai entier entre 1 et 365 jours.'; bad = true; return draw(); } body.custody_max_days = n; }
      const r = await call(fetchFn, url, 'PUT', body);
      if (!r.ok) { msg = fail(r); bad = true; return draw(); }
      const p = await draw(); if (!p) return;
      const ok = p.cash_enabled === body.cash_enabled && p.confirmation_mode === body.confirmation_mode && (!('custody_max_days' in body) || (p.custody_max_days ?? null) === body.custody_max_days);
      msg = ok ? 'Politique enregistrée et relue.' : 'Écriture acceptée mais la relecture ne la confirme pas : vérifiez avant de continuer.'; bad = !ok; await draw();
    });
    return { market };
  }
  const api = { mount, eligible, CAP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V44CashPolicyActions = api;
})(typeof window !== 'undefined' ? window : globalThis);
