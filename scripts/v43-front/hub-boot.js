/** Démarrage du module Hub V43 : session et lectures sur le serveur, puis rendu de la maquette. Refus ou lecture en échec : message neutre, rien de simulé. */
(async function () {
  'use strict';
  const app = document.getElementById('app');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  try {
    const state = await window.V43HubAdapter.load(fetchJson);
    if (state.denied) { app.innerHTML = '<section class="card"><h2>Poste non disponible</h2><p class="muted">Ce rôle n’a pas accès au Hub.</p></section>'; return; }
    window.V43HubRender(state);
    window.addEventListener('message', e => {
      if (e.origin === location.origin && e.source === window.parent && e.data && e.data.type === 'km-v43-market' && window.V43HubApi) window.V43HubApi.setMarket(e.data.market);
    });
    window.parent.postMessage({ type: 'km-v43-hub-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { app.innerHTML = '<section class="card"><h2>Poste non disponible</h2><p class="muted">Ce rôle n’a pas accès au Hub.</p></section>'; return; }
    app.innerHTML = '<section class="card"><h2>Lecture impossible</h2><p class="muted">Les données du Hub ne sont pas disponibles pour le moment.</p></section>';
    console.error('v43-hub', err);
  }
})();
