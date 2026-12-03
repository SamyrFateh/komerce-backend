/** Démarrage d'Expéditions & douane V43 : capacités serveur, lecture du marché (GET) ; gestes de transit (lot C) par V43ShippingWriter puis RELECTURE. Refus : message neutre, rien de simulé. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const clearActions = () => { const slot = document.getElementById('other-actions'); if (slot && slot !== main) slot.innerHTML = ''; };
  const denied = () => { state = null; clearActions(); main.innerHTML = '<section class="panel" data-v43-denied><h2>Expéditions & douane non disponibles</h2><p class="muted">Ce rôle ou ce marché n’a pas accès aux expéditions et à la douane.</p></section>'; };
  let state = null, tab = '', busy = false;
  const draw = () => window.V43ShippingViews.render(main, state, tab);
  try {
    state = await window.V43ShippingAdapter.load(fetchJson, {});
    if (state.denied) { denied(); return; }
    draw();
    document.addEventListener('click', ev => {
      const nav = ev.target.closest && ev.target.closest('[data-km-nav]');
      if (nav) { window.parent.postMessage({ type: 'km-v43-navigate', page: nav.getAttribute('data-km-nav') }, location.origin); return; }
      const t = ev.target.closest && ev.target.closest('[data-tab]');
      if (t && !busy && state && main.contains(t)) { tab = t.getAttribute('data-tab'); draw(); }
    });
    // Gestes de transit : un envoi à la fois (bouton désactivé en vol), saisie conservée en cas de refus, message du serveur tel quel, relecture après 2xx (aucune mise à jour locale).
    document.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-w]');
      if (!b || b.disabled || !state || state.denied || !state.transit) return;
      const form = b.closest('[data-wform]'), kind = b.getAttribute('data-w'), W = window.V43ShippingWriter, out = form.querySelector('[data-w-out]');
      const f = {}; form.querySelectorAll('[name]').forEach(i => { f[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
      if (busy) { out.textContent = 'Un envoi est déjà en cours.'; return; }
      if (!['admin', 'agent_hub', 'agent_transitaire'].includes(state.role)) { out.textContent = 'Poste en consultation.'; return; }
      const market = state.market;
      const factories = { boxScan: () => W.boxScan(market, f.reference, f), transition: () => W.transition(market, f.reference, f), confirmTransit: () => W.confirmTransit(market, f.reference, f) };
      if (!Object.hasOwn(factories, kind)) return;
      const req = factories[kind]();
      const selector = document.getElementById('market');
      busy = true; b.disabled = true; if (selector) selector.disabled = true;
      out.textContent = 'Envoi en cours…';
      try {
        const r = await W.run(fetch, req);
        const msg = (r.code ? r.code + ' · ' : '') + (r.message || '');
        if (!r.ok) { out.textContent = msg; return; }
        try {
          const fresh = await window.V43ShippingAdapter.load(fetchJson, { market });
          if (fresh.denied || fresh.market !== market || !fresh.transit) throw new Error('Lecture indisponible');
          state = fresh; draw();
          const again = document.querySelector('[data-wform="' + kind + '"] [data-w-out]');
          if (again) again.textContent = 'Enregistré par le serveur ; lecture rafraîchie.';
        } catch (e) {
          denied();
          main.innerHTML += '<p role="status">Enregistré par le serveur ; relecture impossible, actualisez la page.</p>';
        }
      } finally { busy = false; if (b.isConnected) b.disabled = false; if (selector && selector.isConnected) selector.disabled = false; }
    });
    document.addEventListener('change', async ev => {
      if (!ev.target || ev.target.id !== 'market' || !state) return;
      if (busy) { ev.target.value = state.market; return; }
      busy = true;
      try {
        tab = '';
        const market = ev.target.value;
        clearActions();
        const fresh = await window.V43ShippingAdapter.load(fetchJson, { market });
        if (fresh.denied || fresh.market !== market) { denied(); return; }
        state = fresh; draw();
      } catch (e) { denied(); } finally { busy = false; }
    });
    window.parent.postMessage({ type: 'km-v43-shipping-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures des expéditions ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-shipping', err);
  }
})();
