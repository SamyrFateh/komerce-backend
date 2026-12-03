/** Démarrage de Commerce V43 (lectures seules) : capacités serveur, lecture du marché et de la période (GET). Refus : message neutre, rien de simulé. Gestes inertes (lot C). */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { main.innerHTML = '<section class="panel" data-v43-denied><h2>Commerce non disponible</h2><p class="muted">Ce rôle ou ce marché n’a pas accès à Commerce.</p></section>'; };
  let state = null, busy = false;
  const draw = () => {
    main.dataset.compactMarket = state.market;
    window.V43CommerceViews.render(main, state);
  };
  try {
    state = await window.V43CommerceAdapter.load(fetchJson, {});
    if (state.denied) { denied(); return; }
    draw();
    document.addEventListener('click', ev => {
      const nav = ev.target.closest && ev.target.closest('[data-km-nav]');
      if (nav) window.parent.postMessage({ type: 'km-v43-navigate', page: nav.getAttribute('data-km-nav') }, location.origin);
    });
    document.addEventListener('change', async ev => {
      if (busy || !ev.target || ev.target.id !== 'market') return;
      busy = true;
      try {
        state = await window.V43CommerceAdapter.load(fetchJson, { market: ev.target.value, period: state.period });
        if (state.denied) { denied(); return; }
        draw();
      } catch (e) { denied(); } finally { busy = false; }
    });
    // La période est choisie dans l'en-tête du shell (même origine) : le module la relit à la demande.
    window.addEventListener('message', async ev => {
      if (ev.origin !== location.origin || ev.source !== window.parent || !ev.data || ev.data.type !== 'km-v43-period' || busy || !state || state.denied) return;
      busy = true;
      try { state = await window.V43CommerceAdapter.load(fetchJson, { market: state.market, period: ev.data.period }); if (state.denied) { denied(); return; } draw(); } catch (e) { denied(); } finally { busy = false; }
    });
    window.parent.postMessage({ type: 'km-v43-commerce-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures de Commerce ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-commerce', err);
  }
})();
