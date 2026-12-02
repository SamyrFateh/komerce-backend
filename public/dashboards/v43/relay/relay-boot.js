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
    // Consultation d'un scan (lecture pure) : capturée avant le moteur de la maquette, aucune écriture, résultat affiché sans être conservé.
    document.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-do="v43-lookup"]');
      if (!b) return;
      ev.stopImmediatePropagation(); ev.preventDefault();
      const val = id => (document.getElementById(id) || {}).value || '';
      const out = document.getElementById('v43LookupOut');
      let r;
      try { r = await window.V43RelayAdapter.lookup(fetchJson, state._relay, val('v43LookupKind'), { market: val('v43LookupMarket'), code: val('v43LookupCode'), shipment: val('v43LookupShip') }); } catch (e) { r = { unavailable: true }; }
      if (out) out.innerHTML = window.V43RelayViews.lookupOut(r);
    }, true);
    window.V43HubRender(state);
    window.parent.postMessage({ type: 'km-v43-relay-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    app.innerHTML = '<section class="card"><h2>Lecture impossible</h2><p class="muted">Les données du Comptoir Relais ne sont pas disponibles pour le moment.</p></section>';
    console.error('v43-relay', err);
  }
})();
