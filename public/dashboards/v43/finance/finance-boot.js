/** Démarrage de Finance & comptabilité V43 (lectures seules) : capacités serveur, lecture du marché, onglets à la demande. Refus : message neutre, rien de simulé. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { main.innerHTML = '<section class="panel" data-v43-denied><h2>Finance non disponible</h2><p class="muted">Ce rôle ou ce marché n’a pas accès aux lectures financières.</p></section>'; };
  let tab = 'Synthèse', state = null;
  const draw = () => window.V43FinanceViews.render(main, state, tab);
  try {
    state = await window.V43FinanceAdapter.load(fetchJson, {});
    if (state.denied) { denied(); return; }
    draw();
    main.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-tab]');
      if (!b) return;
      tab = b.getAttribute('data-tab');
      try { state = await window.V43FinanceAdapter.loadTab(fetchJson, state, tab); } catch (e) { /* lecture non fournie : Non projeté */ }
      draw();
    });
    main.addEventListener('change', async ev => {
      if (!ev.target || ev.target.id !== 'market') return;
      try { state = await window.V43FinanceAdapter.load(fetchJson, { market: ev.target.value }); state = await window.V43FinanceAdapter.loadTab(fetchJson, state, tab); } catch (e) { denied(); return; }
      if (state.denied) { denied(); return; }
      draw();
    });
    window.parent.postMessage({ type: 'km-v43-finance-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures financières ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-finance', err);
  }
})();
