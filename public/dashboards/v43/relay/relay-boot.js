/** Démarrage du Comptoir Relais V43 (lectures seules) : capacités et lectures serveur, puis rendu de la maquette. Refus ou échec : message neutre, rien de simulé. */
(async function () {
  'use strict';
  const app = document.getElementById('app');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { app.innerHTML = '<section class="card"><h2>Poste non disponible</h2><p class="muted">Ce rôle ou cette affectation n’a pas accès au Comptoir Relais.</p></section>'; };
  try {
    const state = await window.V43RelayAdapter.load(fetchJson);
    if (state.denied) { denied(); return; }
    window.V43HubRender(state);
    window.parent.postMessage({ type: 'km-v43-relay-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    app.innerHTML = '<section class="card"><h2>Lecture impossible</h2><p class="muted">Les données du Comptoir Relais ne sont pas disponibles pour le moment.</p></section>';
    console.error('v43-relay', err);
  }
})();
