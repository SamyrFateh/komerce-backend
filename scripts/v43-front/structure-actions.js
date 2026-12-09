/**
 * RM10 V44 : événements de structure du marché (structure.event.record), sous Prix & économie.
 * Routes existantes : GET /api/admin/workspaces/pricing/market/:code (devise), /charges, /structure-events ; POST /structure-events.
 * Charge et fait à annuler en listes de choix, devise = celle du marché, aucun identifiant saisi, aucune référence générée côté navigateur ;
 * succès annoncé après relecture du fait dans la liste serveur. Pas de perte de garde ni d'allocation de groupe (non délégables).
 */
(function (root) {
  'use strict';
  const CAP = 'structure.event.record';
  const SOURCES = [['INVOICE', 'Facture'], ['CONTRACT', 'Contrat'], ['MANUAL', 'Saisie justifiée']];
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const marketsOf = caps => ((caps && caps.markets) || []).filter(m => (m.capabilities || []).includes(CAP)).map(m => m.market_code);
  async function call(fetchFn, url, method, body) {
    let r; try { r = await fetchFn(url, { method: method || 'GET', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch (e) { return { ok: false, status: 0, data: { error: 'Réseau indisponible.' } }; }
    let data = null; try { data = await r.json(); } catch (e) { data = null; }
    return { ok: r.ok, status: r.status, data: data || {} };
  }
  const fail = r => (r.data && (r.data.error || r.data.message)) || 'Refus du serveur (' + r.status + ').';
  const fd = f => ({ get: n => (f.elements && f.elements[n] ? f.elements[n].value : null) });
  const iso = d => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T00:00:00.000Z').toISOString() : null);
  async function mount({ host, fetchFn, caps }) {
    if (!host) return null;
    const markets = marketsOf(caps);
    if (!markets.length) { host.innerHTML = ''; return null; }
    const ident = {}; host.__rmIdentity = ident; const live = () => host.__rmIdentity === ident;
    let code = markets[0], m = null, charges = [], events = [], err = null, msg = '', bad = false;
    const base = () => '/api/admin/workspaces/pricing/market/' + encodeURIComponent(code);
    const load = async () => {
      const [w, c, e] = await Promise.all([call(fetchFn, base()), call(fetchFn, base() + '/charges'), call(fetchFn, base() + '/structure-events')]);
      err = null; m = null; charges = []; events = [];
      if (!w.ok || !w.data.scope || !w.data.scope.market_currency) err = fail(w); else if (!c.ok || !Array.isArray(c.data.charges)) err = fail(c); else if (!e.ok || !Array.isArray(e.data.events)) err = fail(e);
      else { m = w.data.scope; charges = c.data.charges; events = e.data.events; }
    };
    const kmf = () => m && m.market_currency === 'KMF';
    const draw = () => {
      let h = '<section class="panel" data-rm-structure><h2>Événements de structure</h2>' + (markets.length > 1 ? '<label>Marché <select data-rm-market>' + markets.map(c => '<option value="' + esc(c) + '"' + (c === code ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '</select></label>' : '<p class="muted">Marché ' + esc(code) + '</p>');
      if (err) h += '<p class="notice" data-rm-error>Lecture impossible : ' + esc(err) + ' Aucune action n’est proposée.</p>';
      else {
        const cur = esc(m.market_currency);
        h += events.length ? '<table><thead><tr><th>Charge</th><th>Nature</th><th>Période</th><th>Montant</th></tr></thead><tbody>' + events.map(e => '<tr><td>' + esc(e.charge_name_snapshot) + '</td><td>' + esc(e.event_kind) + '</td><td>' + esc(String(e.economic_from).slice(0, 10)) + ' → ' + esc(String(e.economic_to).slice(0, 10)) + '</td><td>' + esc(e.amount_original) + ' ' + esc(e.currency) + '</td></tr>').join('') + '</tbody></table>' : '<p class="muted" data-rm-empty>Aucun événement de structure enregistré sur ce marché.</p>';
        h += charges.length ? '<form data-rm-structure-form="accrual"><h3>Constater une charge</h3><label>Charge <select name="charge_id" required><option value="">Choisir…</option>' + charges.map(c => '<option value="' + esc(c.id) + '">' + esc(c.name + (c.family ? ' · ' + c.family : '')) + '</option>').join('') + '</select></label>'
          + '<label>Début <input name="from" type="date" required></label><label>Fin (exclue) <input name="to" type="date" required></label><label>Montant (' + cur + ') <input name="amount" type="number" min="0" step="any" required></label>'
          + (kmf() ? '<input type="hidden" name="fx" value="1">' : '<label>Taux vers KMF (1 ' + cur + ' = … KMF) <input name="fx" type="number" min="0" step="any" required></label>')
          + '<label>Source du taux <input name="fx_source" minlength="2" maxlength="200" required></label><label>Nature de la preuve <select name="source_kind" required>' + SOURCES.map(s => '<option value="' + s[0] + '">' + s[1] + '</option>').join('') + '</select></label><label>Référence de preuve <input name="evidence_ref" minlength="3" required></label><label>Note <input name="notes" maxlength="2000"></label><button type="submit">Enregistrer la charge</button></form>'
          : '<p class="muted" data-rm-nocharge>Aucune charge de référence disponible pour ce marché.</p>';
        const open = events.filter(e => e.event_kind === 'ACCRUAL' && !events.some(x => x.adjusts_event_id === e.id));
        h += open.length ? '<form data-rm-structure-form="reversal"><h3>Annuler un fait enregistré</h3><label>Fait à annuler <select name="event_id" required><option value="">Choisir…</option>' + open.map(e => '<option value="' + esc(e.id) + '">' + esc(e.charge_name_snapshot + ' · ' + e.amount_original + ' ' + e.currency + ' · ' + String(e.economic_from).slice(0, 10)) + '</option>').join('') + '</select></label><label>Référence de preuve <input name="evidence_ref" minlength="3" required></label><label>Note <input name="notes" maxlength="2000"></label><button type="submit">Annuler ce fait</button></form>' : '';
      }
      host.innerHTML = h + '<p class="muted" data-rm-msg role="status" data-state="' + (bad ? 'error' : 'ok') + '">' + esc(msg) + '</p></section>';
    };
    await load(); draw();
    host.addEventListener('change', async ev => {
      if (!live() || !ev.target.closest || !ev.target.closest('[data-rm-market]')) return;
      code = ev.target.value; msg = ''; await load(); draw();
    });
    host.addEventListener('submit', async ev => {
      const f = ev.target.closest && ev.target.closest('[data-rm-structure-form]'); if (!f || !live() || err) return; ev.preventDefault();
      const kind = f.getAttribute('data-rm-structure-form'), d = fd(f), say = (t, b) => { msg = t; bad = b; draw(); };
      const evidence = String(d.get('evidence_ref') || '').trim(), notes = String(d.get('notes') || '').trim();
      if (evidence.length < 3) return say('Une référence de preuve est obligatoire.', true);
      let body;
      if (kind === 'reversal') {
        const e = events.find(x => x.id === d.get('event_id')); if (!e) return say('Choisissez le fait à annuler.', true);
        body = { charge_id: e.charge_id, event_kind: 'REVERSAL', adjusts_event_id: e.id, economic_from: new Date(e.economic_from).toISOString(), economic_to: new Date(e.economic_to).toISOString(), amount_original: -Number(e.amount_original), currency: e.currency, fx_rate_to_kmf: Number(e.fx_rate_to_kmf), fx_source: e.fx_source, amount_kmf: -Number(e.amount_kmf), source_kind: 'ADJUSTMENT', evidence_ref: evidence };
      } else {
        const amount = Number(d.get('amount')), fx = Number(d.get('fx')), from = iso(d.get('from')), to = iso(d.get('to')), src = String(d.get('fx_source') || '').trim();
        if (!d.get('charge_id')) return say('Choisissez une charge.', true);
        if (!from || !to || to <= from) return say('Période invalide : la fin doit suivre le début.', true);
        if (!(amount > 0) || !(fx > 0) || src.length < 2) return say('Montant positif, taux positif et source du taux requis.', true);
        body = { charge_id: d.get('charge_id'), event_kind: 'ACCRUAL', economic_from: from, economic_to: to, amount_original: amount, currency: m.market_currency, fx_rate_to_kmf: fx, fx_source: src, amount_kmf: Math.round(amount * fx), source_kind: d.get('source_kind'), evidence_ref: evidence };
      }
      if (notes) body.notes = notes;
      const r = await call(fetchFn, base() + '/structure-events', 'POST', body);
      if (!r.ok) return say(fail(r), true);
      const before = new Set(events.map(x => x.id)); await load();
      const seen = !err && events.some(x => !before.has(x.id) && x.charge_id === body.charge_id && x.event_kind === body.event_kind && String(x.evidence_ref) === evidence);
      say(seen ? 'Fait enregistré et relu.' : 'Écriture acceptée mais la relecture ne la confirme pas : vérifiez la liste.', !seen);
    });
    return { markets };
  }
  const api = { mount, marketsOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V44StructureActions = api;
  // Démarrage sur Prix & économie : capabilities de session, puis montage ; aucun montage sans capability.
  if (typeof document !== 'undefined' && root.document === document && /\/dashboards\/v43\/eco\//.test(root.location ? root.location.pathname : '')) {
    (async () => {
      try {
        const r = await root.fetch('/api/market-delegation/session/capabilities', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        if (!r.ok) return; const caps = await r.json(); if (!marketsOf(caps).length) return;
        const host = document.createElement('div'); host.id = 'rm-structure-actions'; document.body.appendChild(host);
        await mount({ host, fetchFn: root.fetch.bind(root), caps });
      } catch (e) { /* page inchangée */ }
    })();
  }
})(typeof window !== 'undefined' ? window : globalThis);
