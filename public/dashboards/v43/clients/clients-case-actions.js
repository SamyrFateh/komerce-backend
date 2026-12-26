/**
 * RM09 V44 : traitement des litiges clients du marché (client.case.handle), monté sous Clients.
 * Routes existantes : GET|PUT /api/market-delegation/markets/:code/client-cases/disputes[/:id]. Aucun remboursement (autorité centrale, jamais envoyé).
 * Marché, litige et statut suivant en listes de choix ; la transition vient du serveur qui arbitre ; succès annoncé après relecture concordante.
 */
(function (root) {
  'use strict';
  const CAP = 'client.case.handle';
  const TYPE = { product_return: 'Retour produit', delivery: 'Livraison', payment: 'Paiement', quality: 'Qualité', refund: 'Remboursement', other: 'Autre' };
  const LABEL = { open: 'Ouvert', processing: 'En traitement', resolved: 'Résolu', closed: 'Clos' };
  const NEXT = { open: ['processing'], processing: ['resolved', 'closed', 'open'], resolved: ['closed', 'processing'], closed: ['processing'] };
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
  async function mount({ host, fetchFn, caps }) {
    if (!host) return null;
    const markets = marketsOf(caps);
    if (!markets.length) { host.innerHTML = ''; return null; }
    const ident = {}; host.__rmIdentity = ident; const live = () => host.__rmIdentity === ident;
    let code = markets[0], data = null, err = null, msg = '', bad = false;
    const url = () => '/api/market-delegation/markets/' + encodeURIComponent(code) + '/client-cases/disputes';
    const load = async () => { const r = await call(fetchFn, url()); data = null; err = null; if (r.ok && Array.isArray(r.data.disputes) && r.data.market && r.data.market.code === code) data = r.data; else err = fail(r); };
    const draw = () => {
      let h = '<section class="panel" data-rm-case><h2>Litiges clients</h2>' + (markets.length > 1 ? '<label>Marché <select data-rm-market>' + markets.map(c => '<option value="' + esc(c) + '"' + (c === code ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '</select></label>' : '<p class="muted">Marché ' + esc(code) + '</p>');
      if (err) h += '<p class="notice" data-rm-error>Lecture impossible : ' + esc(err) + ' Aucune action n’est proposée.</p>';
      else if (!data.disputes.length) h += '<p class="muted" data-rm-empty>Aucun litige sur ce marché.</p>';
      else {
        h += '<table><thead><tr><th>Commande</th><th>Type</th><th>Niveau</th><th>Statut</th><th>Description</th></tr></thead><tbody>' + data.disputes.map(d => '<tr><td>' + esc(d.order_reference || '—') + '</td><td>' + esc(TYPE[d.type] || d.type) + '</td><td>' + esc(d.level == null ? '—' : d.level) + '</td><td>' + esc(LABEL[d.status] || d.status) + '</td><td>' + esc(d.description || '—') + '</td></tr>').join('') + '</tbody></table>';
        if ((data.actor_capabilities || []).includes(CAP)) h += '<form data-rm-case-form><label>Litige <select name="id" required><option value="">Choisir…</option>' + data.disputes.map(d => '<option value="' + esc(d.id) + '">' + esc((d.order_reference || '—') + ' · ' + (LABEL[d.status] || d.status)) + '</option>').join('') + '</select></label>'
          + '<label>Nouveau statut <select name="status" required><option value="">Choisir…</option>' + Object.keys(LABEL).map(s => '<option value="' + s + '">' + LABEL[s] + '</option>').join('') + '</select></label><label>Note factuelle (obligatoire pour résoudre ou clore) <textarea name="resolution" maxlength="2000"></textarea></label><button type="submit">Enregistrer</button></form><p class="muted">Le remboursement reste une décision centrale.</p>';
      }
      host.innerHTML = h + '<p class="muted" data-rm-msg role="status" data-state="' + (bad ? 'error' : 'ok') + '">' + esc(msg) + '</p></section>';
    };
    await load(); draw();
    host.addEventListener('change', async ev => {
      if (!live() || !ev.target.closest || !ev.target.closest('[data-rm-market]')) return;
      code = ev.target.value; msg = ''; await load(); draw();
    });
    host.addEventListener('submit', async ev => {
      const f = ev.target.closest && ev.target.closest('[data-rm-case-form]'); if (!f || !live()) return; ev.preventDefault();
      const d = fd(f), id = String(d.get('id') || ''), status = String(d.get('status') || ''), note = String(d.get('resolution') || '').trim();
      const row = data && data.disputes.find(x => x.id === id), say = (t, b) => { msg = t; bad = b; draw(); };
      if (!row || !LABEL[status]) return say('Choisissez un litige et un statut.', true);
      if (status !== row.status && !(NEXT[row.status] || []).includes(status)) return say('Transition ' + LABEL[row.status] + ' vers ' + LABEL[status] + ' non autorisée.', true);
      if (['resolved', 'closed'].includes(status) && !['resolved', 'closed'].includes(row.status) && note.length < 3) return say('Une note factuelle est requise pour résoudre ou clore.', true);
      const r = await call(fetchFn, url() + '/' + encodeURIComponent(id), 'PUT', { status, resolution: note || undefined });
      if (!r.ok) return say(fail(r), true);
      await load(); const after = data && data.disputes.find(x => x.id === id);
      const ok = !!after && after.status === status; say(ok ? 'Litige ' + (row.order_reference || '') + ' passé à « ' + LABEL[status] + ' » et relu.' : 'Écriture acceptée mais la relecture ne la confirme pas : vérifiez le litige.', !ok);
    });
    return { markets };
  }
  const api = { mount, marketsOf, NEXT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V44ClientCaseActions = api;
  // Démarrage de la page Clients : capabilities de session, puis montage sous la liste (aucun montage sans capability).
  if (typeof document !== 'undefined' && root.document === document && /\/dashboards\/v43\/clients\//.test(root.location ? root.location.pathname : '')) {
    (async () => {
      try {
        // Attend le verdict de la page Clients : refusée ou sans contenu, aucune lecture supplémentaire.
        const main = document.getElementById('main'); let waited = 0;
        while (main && !main.textContent.trim() && waited < 5000) { await new Promise(res => setTimeout(res, 50)); waited += 50; }
        if (!main || !main.textContent.trim() || /Accès indisponible/.test(main.textContent)) return;
        const r = await root.fetch('/api/market-delegation/session/capabilities', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        if (!r.ok) return; const caps = await r.json(); if (!marketsOf(caps).length) return;
        const host = document.createElement('div'); host.id = 'rm-client-case'; document.body.appendChild(host);
        await mount({ host, fetchFn: root.fetch.bind(root), caps });
      } catch (e) { /* page Clients inchangée */ }
    })();
  }
})(typeof window !== 'undefined' ? window : globalThis);
