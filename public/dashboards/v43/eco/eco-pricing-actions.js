/**
 * RM06 V44 : gestes du responsable de marché sur Prix & économie (simulation, composants de coût, politique de décision, observations concurrentes).
 * Chaque bloc n'existe que si la capability exacte est détenue sur le marché courant (session/capabilities). Routes existantes seulement
 * (/api/admin/workspaces/pricing/market/:code/...). Produits et composants viennent de listes de choix serveur ; aucun faux succès : une écriture
 * n'est annoncée qu'après relecture serveur concordante. Montants d'observation en devise réelle du marché ; mesures moteur affichées seulement sur un marché en KMF ; ailleurs, montant non affiché et signalé (le pivot KMF n'est jamais montré).
 */
(function (root) {
  'use strict';
  const CAPS = ['pricing.simulate', 'pricing.cost_component.update', 'pricing.cost_component.reset', 'pricing.policy.set', 'market.observation.record'];
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const held = (caps, market) => { const m = ((caps && caps.markets) || []).find(x => x.market_code === market); return m ? CAPS.filter(c => (m.capabilities || []).includes(c)) : []; };
  const base = market => '/api/admin/workspaces/pricing/market/' + encodeURIComponent(market);
  async function call(fetchFn, url, method, body) {
    let r;
    try { r = await fetchFn(url, { method: method || 'GET', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch (e) { return { ok: false, status: 0, data: { error: 'Réseau indisponible.' } }; }
    let data = null; try { data = await r.json(); } catch (e) { data = null; }
    return { ok: r.ok, status: r.status, data: data || {} };
  }
  const fail = r => (r.data && (r.data.error || r.data.message)) || 'Refus du serveur (' + r.status + ').';
  const opts = (rows, val, lab, sel) => '<option value="">Choisir…</option>' + rows.map(x => '<option value="' + esc(x[val]) + '"' + (x[val] === sel ? ' selected' : '') + '>' + esc(lab(x)) + '</option>').join('');
  const fd = f => ({ get: n => (f.elements && f.elements[n] ? f.elements[n].value : null) });
  const num = v => (v === '' || v == null ? NaN : Number(v));
  function view(ws, cap, cur) {
    const products = ws.simulation_products || [], comps = ws.cost_components || [], has = c => cap.includes(c), box = (id, t, body) => '<section class="panel" data-rm-block="' + id + '"><h3>' + t + '</h3>' + body + '<p class="muted" data-rm-msg="' + id + '" role="status"></p></section>';
    const prod = name => '<label>Produit <select name="' + name + '" required>' + opts(products, 'product_ref', p => (p.name || p.product_ref) + ' · ' + p.product_ref) + '</select></label>';
    const comp = name => '<label>Composant de coût <select name="' + name + '" required>' + opts(comps, 'key', c => (c.label || c.key) + ' · ' + c.default_value + ' ' + (c.unit || c.currency || '') + (c.inherited === false ? ' (surchargé)' : '')) + '</select></label>';
    let h = '';
    if (!products.length && !comps.length && !has('pricing.policy.set')) return '<div class="notice" data-rm-empty>Aucun produit ni composant de coût à traiter sur ce marché.</div>';
    if (has('pricing.simulate')) h += box('simulate', 'Simuler l’impact d’un coût', '<form data-rm-form="simulate">' + prod('product_ref') + comp('key') + '<label>Valeur simulée <input name="value" type="number" min="0" step="any" required></label><button type="submit">Simuler (rien n’est enregistré)</button></form><div data-rm-out="simulate"></div>');
    if (has('pricing.cost_component.update')) h += box('update', 'Modifier un composant de coût du marché', '<form data-rm-form="update">' + comp('key') + '<label>Nouvelle valeur <input name="value" type="number" min="0" step="any" required></label><button type="submit">Enregistrer</button></form>');
    if (has('pricing.cost_component.reset')) { const over = comps.filter(c => c.inherited === false); h += box('reset', 'Rétablir l’héritage global', over.length ? '<form data-rm-form="reset"><label>Composant surchargé <select name="key" required>' + opts(over, 'key', c => (c.label || c.key) + ' · ' + c.default_value) + '</select></label><button type="submit">Rétablir</button></form>' : '<p class="muted" data-rm-empty>Aucun composant surchargé sur ce marché.</p>'); }
    if (has('pricing.policy.set')) h += box('policy', 'Politique de décision de prix', '<form data-rm-form="policy"><label>Version <input name="version" maxlength="100" required></label><label>Fenêtre (jours) <input name="window_days" type="number" min="1" step="1" required></label><label>Seuil de maturité (0 à 1) <input name="maturity_threshold" type="number" min="0" max="1" step="any" required></label><label>Seuil de couverture (&gt; 0) <input name="coverage_threshold" type="number" min="0" step="any" required></label><label>Part maximale cédée (0 à 1) <input name="max_disposition_ratio" type="number" min="0" max="1" step="any" required></label><label>Source <input name="source" minlength="3" required></label><label>Référence de preuve <input name="evidence_ref" minlength="3" required></label><label>Justification <textarea name="rationale" minlength="10" required></textarea></label><button type="button" data-rm-act="policy-preview">Voir l’impact avant validation</button> <button type="submit">Enregistrer la politique</button></form><div data-rm-out="policy"></div>');
    if (has('market.observation.record')) h += box('observe', 'Relever un prix concurrent', '<form data-rm-form="observe">' + prod('product_ref') + '<label>Concurrent <input name="competitor_name" maxlength="200" required></label><label>Prix observé (' + esc(cur) + ') <input name="amount" type="number" min="0" step="any" required></label><label>Note <input name="notes" maxlength="500"></label><button type="submit">Enregistrer l’observation</button></form>');
    return h;
  }
  const metrics = (r, cur) => cur !== 'KMF' ? '<p class="notice" data-rm-local-amount-unavailable>Montants en ' + esc(cur) + ' indisponibles : le moteur ne les fournit qu’en pivot interne, jamais affiché. Résultat de simulation non présenté.</p>' : '<table><thead><tr><th>Mesure (KMF, moteur)</th><th>Avant</th><th>Après</th><th>Écart</th></tr></thead><tbody>' + Object.keys((r.baseline && r.baseline.metrics) || {}).map(k => '<tr><td>' + esc(k) + '</td><td>' + esc(r.baseline.metrics[k] == null ? '—' : r.baseline.metrics[k]) + '</td><td>' + esc(r.scenario.metrics[k] == null ? '—' : r.scenario.metrics[k]) + '</td><td>' + esc(r.delta && r.delta[k] != null ? r.delta[k] : '—') + '</td></tr>').join('') + '</tbody></table>';
  async function mount({ host, fetchFn, caps, market }) {
    const cap = held(caps, market);
    if (!host) return null;
    if (!cap.length || !market) { host.innerHTML = ''; return null; }
    const url = base(market);
    let ws = null;
    const say = (id, t, bad) => { const el = host.querySelector('[data-rm-msg="' + id + '"]'); if (el) { el.textContent = t; el.dataset.state = bad ? 'error' : 'ok'; } };
    const load = async () => { const r = await call(fetchFn, url); if (!r.ok || !r.data || !r.data.scope) { ws = null; host.innerHTML = '<section class="panel" data-rm-error><h2>Gestes du responsable de marché</h2><p class="muted">Lecture impossible : ' + esc(fail(r)) + ' Aucune action n’est proposée.</p></section>'; return false; } ws = r.data; return true; };
    const draw = async () => { if (!(await load())) return; host.innerHTML = '<h2>Gestes du responsable de marché · ' + esc(market) + '</h2>' + view(ws, cap, ws.scope.market_currency); };
    const ident = {}; host.__rmIdentity = ident; const live = () => host.__rmIdentity === ident;
    await draw();
    const policyBody = f => { const d = fd(f), b = {}; ['version', 'source', 'evidence_ref', 'rationale'].forEach(k => { b[k] = String(d.get(k) || '').trim(); }); ['window_days', 'maturity_threshold', 'coverage_threshold', 'max_disposition_ratio'].forEach(k => { b[k] = num(d.get(k)); }); return b; };
    const bad = b => Object.values(b).some(v => typeof v === 'number' && !Number.isFinite(v));
    host.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-rm-act="policy-preview"]'); if (!b || !live()) return;
      const body = policyBody(b.closest('form')); if (bad(body)) return say('policy', 'Renseignez tous les nombres.', true);
      const r = await call(fetchFn, url + '/decision-policy/preview', 'POST', body);
      const out = host.querySelector('[data-rm-out="policy"]'); if (out) out.textContent = r.ok ? 'Aperçu calculé, rien n’est enregistré : ' + JSON.stringify(r.data) : fail(r);
      say('policy', r.ok ? 'Aperçu disponible.' : fail(r), !r.ok);
    });
    host.addEventListener('submit', async ev => {
      const f = ev.target.closest && ev.target.closest('[data-rm-form]'); if (!f || !live()) return; ev.preventDefault();
      const kind = f.getAttribute('data-rm-form'), d = fd(f), key = d.get('key'), pref = d.get('product_ref');
      if (kind === 'simulate') {
        const v = num(d.get('value')); if (!pref || !key || !Number.isFinite(v) || v < 0) return say(kind, 'Produit, composant et valeur positive requis.', true);
        const r = await call(fetchFn, url + '/simulate-impact', 'POST', { product_ref: pref, overrides: [{ key, default_value: v }] });
        const out = host.querySelector('[data-rm-out="simulate"]'); if (out) out.innerHTML = r.ok && r.data.baseline && r.data.scenario ? metrics(r.data, ws.scope.market_currency) : '';
        return say(kind, r.ok ? 'Simulation calculée par le moteur, rien n’est enregistré.' : fail(r), !r.ok);
      }
      if (kind === 'update') {
        const v = num(d.get('value')); if (!key || !Number.isFinite(v) || v < 0) return say(kind, 'Composant et valeur positive requis.', true);
        const r = await call(fetchFn, url + '/cost-components/' + encodeURIComponent(key) + '/update', 'POST', { default_value: v });
        if (!r.ok) return say(kind, fail(r), true);
        if (!(await load())) return; const c = (ws.cost_components || []).find(x => x.key === key);
        const ok = c && Number(c.default_value) === v; await draw(); return say(kind, ok ? 'Composant enregistré et relu : ' + v + '.' : 'Écriture acceptée mais la relecture ne la confirme pas : vérifiez avant de continuer.', !ok);
      }
      if (kind === 'reset') {
        if (!key) return say(kind, 'Choisissez un composant.', true);
        const r = await call(fetchFn, url + '/cost-components/' + encodeURIComponent(key) + '/reset', 'POST', {});
        if (!r.ok) return say(kind, fail(r), true);
        if (!(await load())) return; const c = (ws.cost_components || []).find(x => x.key === key);
        const ok = !!c && c.inherited !== false; await draw(); return say(kind, ok ? 'Héritage global rétabli et relu.' : 'Écriture acceptée mais la relecture ne la confirme pas.', !ok);
      }
      if (kind === 'policy') {
        const body = policyBody(f); if (bad(body)) return say(kind, 'Renseignez tous les nombres.', true);
        const r = await call(fetchFn, url + '/decision-policy', 'POST', body);
        const ok = r.ok && r.data.ok === true; return say(kind, ok ? 'Politique ' + body.version + ' enregistrée.' : fail(r), !ok);
      }
      if (kind === 'observe') {
        const amount = num(d.get('amount')); if (!pref || !String(d.get('competitor_name') || '').trim() || !(amount > 0)) return say(kind, 'Produit, concurrent et prix positif requis.', true);
        const r = await call(fetchFn, url + '/price-observations', 'POST', { product_ref: pref, competitor_name: String(d.get('competitor_name')).trim(), amount, notes: String(d.get('notes') || '').trim() || null, source: 'market_manager' });
        const ok = r.ok && r.data.ok === true && !!r.data.result; return say(kind, ok ? 'Observation enregistrée.' : fail(r), !ok);
      }
    });
    return { capabilities: cap };
  }
  const api = { mount, held, CAPS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43EcoPricingActions = api;
})(typeof window !== 'undefined' ? window : globalThis);
