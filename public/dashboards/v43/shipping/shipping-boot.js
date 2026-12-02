/** Démarrage d'Expéditions & douane V43 (lectures seules) : capacités serveur, lecture du marché (GET). Refus : message neutre, rien de simulé. Gestes inertes (lot C). */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { main.innerHTML = '<section class="panel" data-v43-denied><h2>Expéditions & douane non disponibles</h2><p class="muted">Ce rôle ou ce marché n’a pas accès aux expéditions et à la douane.</p></section>'; };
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
      if (t && main.contains(t)) { tab = t.getAttribute('data-tab'); draw(); }
    });
    document.addEventListener('change', async ev => {
      if (busy || !ev.target || ev.target.id !== 'market') return;
      busy = true;
      try {
        tab = '';
        state = await window.V43ShippingAdapter.load(fetchJson, { market: ev.target.value });
        if (state.denied) { denied(); return; }
        draw();
      } catch (e) { denied(); } finally { busy = false; }
    });
    window.parent.postMessage({ type: 'km-v43-shipping-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures des expéditions ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-shipping', err);
  }
})();
