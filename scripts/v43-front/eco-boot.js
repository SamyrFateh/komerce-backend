/** Démarrage de Prix & économie V43 (lectures seules) : capacités serveur, lecture du périmètre et de la période, puis rendu. Refus : message neutre, rien de simulé. */
(async function () {
  'use strict';
  const main = document.querySelector('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { main.innerHTML = '<section class="panel" data-v43-denied><h2>Prix & économie non disponible</h2><p class="muted">Ce rôle ou ce périmètre n’a pas accès aux lectures économiques.</p></section>'; };
  let tab = 'Vue d’ensemble', state = null, periods = [];
  async function refresh(scope, period) {
    state = await window.V43EcoAdapter.load(fetchJson, { scope, period });
    if (state.denied) { denied(); return; }
    periods = state.periods;
    document.getElementById('period').innerHTML = periods.map(p => '<option value="' + p + '"' + (p === state.period ? ' selected' : '') + '>' + p.slice(0, 7) + '</option>').join('');
    state.billing = tab === 'Refacturation marchés' ? await window.V43EcoAdapter.loadBilling(fetchJson, state) : {};
    window.V43EcoViews.render(document, state, tab);
  }
  try {
    await refresh();
    if (state.denied) return;
    document.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-act^="tab:"]');
      if (!b || !state || state.denied) return;
      tab = b.getAttribute('data-act').slice(4);
      if (tab === 'Refacturation marchés') state.billing = await window.V43EcoAdapter.loadBilling(fetchJson, state).catch(() => ({}));
      window.V43EcoViews.render(document, state, tab);
    });
    document.getElementById('scope').addEventListener('change', e => refresh(e.target.value, state.period).catch(() => denied()));
    document.getElementById('period').addEventListener('change', e => refresh(state.scope, e.target.value).catch(() => denied()));
    window.parent.postMessage({ type: 'km-v43-eco-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures économiques ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-eco', err);
  }
})();
