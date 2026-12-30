/**
 * RM04 V44 : registre des partenaires du marché (partners.read, partners.manage), monté sous Certifications / prestataires.
 * Routes existantes seulement : GET|POST /api/admin/partners, PUT /api/admin/partners/:id. Le pays est le marché choisi dans une liste (jamais saisi),
 * le partenaire à modifier est choisi dans la liste serveur, un succès n'est annoncé qu'après relecture concordante.
 */
(function (root) {
  'use strict';
  const TYPES = [['relais_simple', 'Relais simple'], ['relais_showroom', 'Relais showroom'], ['partenaire_avance', 'Partenaire avancé'], ['atelier_couture', 'Atelier de couture'], ['artisan_retouche', 'Artisan retoucheur'], ['franchise_s5', 'Franchise S5']];
  const CUR = ['KMF', 'EUR', 'USD', 'AED', 'CNY'];
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const scope = caps => ((caps && caps.markets) || []).map(m => ({ code: m.market_code, read: (m.capabilities || []).includes('partners.read'), manage: (m.capabilities || []).includes('partners.manage') })).filter(m => m.read || m.manage);
  async function call(fetchFn, url, method, body) {
    let r; try { r = await fetchFn(url, { method: method || 'GET', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch (e) { return { ok: false, status: 0, data: { error: 'Réseau indisponible.' } }; }
    let data = null; try { data = await r.json(); } catch (e) { data = null; }
    return { ok: r.ok, status: r.status, data };
  }
  const fail = r => (r.data && (r.data.error || r.data.message)) || 'Refus du serveur (' + r.status + ').';
  const fd = f => ({ get: n => (f.elements && f.elements[n] ? f.elements[n].value : null) });
  const sel = (rows, v, l, cur) => rows.map(x => '<option value="' + esc(v(x)) + '"' + (v(x) === cur ? ' selected' : '') + '>' + esc(l(x)) + '</option>').join('');
  async function mount({ host, fetchFn, caps }) {
    if (!host) return null;
    const markets = scope(caps);
    if (!markets.length) { host.innerHTML = ''; return null; }
    const ident = {}; host.__rmIdentity = ident; const live = () => host.__rmIdentity === ident;
    let code = markets[0].code, rows = null, err = null, msg = '', bad = false;
    const cur = () => markets.find(m => m.code === code);
    const load = async () => { rows = null; err = null; if (!cur().read) return; const r = await call(fetchFn, '/api/admin/partners?country=' + encodeURIComponent(code)); if (r.ok && Array.isArray(r.data)) rows = r.data; else err = fail(r); };
    const draw = () => {
      const m = cur(); let h = '<section class="panel" data-rm-partners><h2>Partenaires du marché</h2>';
      if (markets.length > 1) h += '<label>Marché <select data-rm-market>' + sel(markets, x => x.code, x => x.code, code) + '</select></label>';
      else h += '<p class="muted">Marché ' + esc(code) + '</p>';
      if (m.read) h += err ? '<p class="notice" data-rm-error>Lecture impossible : ' + esc(err) + '</p>' : rows && !rows.length ? '<p class="muted" data-rm-empty>Aucun partenaire enregistré sur ce marché.</p>'
        : '<table><thead><tr><th>Nom</th><th>Type</th><th>Contact</th><th>Statut</th></tr></thead><tbody>' + (rows || []).map(p => '<tr><td>' + esc(p.name) + '</td><td>' + esc((TYPES.find(t => t[0] === p.partner_type) || [0, p.partner_type])[1]) + '</td><td>' + esc(p.contact_name || p.contact_phone || '—') + '</td><td>' + (p.is_active === false ? 'Inactif' : 'Actif') + '</td></tr>').join('') + '</tbody></table>';
      else h += '<p class="muted" data-rm-noread>Lecture du registre non détenue sur ce marché.</p>';
      if (m.manage) h += '<details data-rm-partner-entry' + (bad ? ' open' : '') + '><summary>' + (rows && rows.length ? 'Ajouter ou modifier un partenaire' : '+ Nouveau partenaire') + '</summary><form data-rm-partner-form>' + (rows && rows.length ? '<label>Partenaire à modifier <select name="id"><option value="">Nouveau partenaire</option>' + sel(rows, p => p.id, p => p.name) + '</select></label>' : '<input type="hidden" name="id" value="">')
        + '<label>Nom <input name="name" maxlength="200" required></label><label>Type <select name="partner_type" required>' + sel(TYPES, t => t[0], t => t[1]) + '</select></label><label>Contact <input name="contact_name" maxlength="100"></label><label>Téléphone <input name="contact_phone"></label><label>Adresse <input name="address" maxlength="500"></label><label>Devise <select name="currency"><option value="">Non précisée</option>' + sel(CUR, c => c, c => c) + '</select></label><label>Statut <select name="is_active"><option value="true">Actif</option><option value="false">Inactif</option></select></label><button type="submit">Enregistrer</button></form></details>';
      h += '<p class="muted" data-rm-msg role="status" data-state="' + (bad ? 'error' : 'ok') + '">' + esc(msg) + '</p></section>';
      host.innerHTML = h;
    };
    await load(); draw();
    host.addEventListener('change', async ev => {
      if (!live() || !ev.target.closest) return;
      if (ev.target.closest('[data-rm-market]')) { code = ev.target.value; msg = ''; await load(); draw(); return; }
      const f = ev.target.closest('[data-rm-partner-form]');
      if (f && ev.target.name === 'id' && rows) { const p = rows.find(x => x.id === ev.target.value) || {}; const set = (n, v) => { if (f.elements[n]) f.elements[n].value = v == null ? '' : v; };
        ['name', 'contact_name', 'contact_phone', 'address'].forEach(n => set(n, p[n])); set('partner_type', p.partner_type || 'relais_simple'); set('currency', p.currency); set('is_active', p.is_active === false ? 'false' : 'true'); }
    });
    host.addEventListener('submit', async ev => {
      const f = ev.target.closest && ev.target.closest('[data-rm-partner-form]'); if (!f || !live()) return; ev.preventDefault();
      const d = fd(f), id = String(d.get('id') || ''), say = (t, b) => { msg = t; bad = b; draw(); };
      const name = String(d.get('name') || '').trim(); if (!name || !d.get('partner_type')) { msg = 'Nom et type requis.'; bad = true; return draw(); }
      const body = { name, partner_type: d.get('partner_type'), contact_name: String(d.get('contact_name') || '').trim() || null, contact_phone: String(d.get('contact_phone') || '').trim() || null, address: String(d.get('address') || '').trim() || null, currency: d.get('currency') || null, is_active: d.get('is_active') !== 'false', country_code: code };
      const r = id ? await call(fetchFn, '/api/admin/partners/' + encodeURIComponent(id), 'PUT', body) : await call(fetchFn, '/api/admin/partners', 'POST', body);
      if (!r.ok) return say(fail(r), true);
      if (!cur().read) return say('Partenaire enregistré (relecture non autorisée : lecture du registre non détenue).', false);
      await load(); const seen = rows && rows.find(p => p.name === name && p.partner_type === body.partner_type && (p.is_active !== false) === body.is_active);
      msg = seen ? 'Partenaire enregistré et relu : ' + name + '.' : 'Écriture acceptée mais la relecture ne la confirme pas : vérifiez le registre.'; bad = !seen; draw();
    });
    return { markets: markets.map(m => m.code) };
  }
  const api = { mount, scope };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V44PartnersActions = api;
})(typeof window !== 'undefined' ? window : globalThis);
