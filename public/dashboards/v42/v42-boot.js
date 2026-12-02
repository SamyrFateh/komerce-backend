/** Démarrage du front V42 : lit l'API existante (session = autorité), construit l'état, lance le rendu de la maquette. */
(async function () {
  'use strict';
  const app = document.getElementById('app');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) throw new Error(url + ' -> ' + r.status);
    return r.json();
  };
  try {
    const state = await window.V42Adapter.load(fetchJson);
    if (state.denied) { app.innerHTML = '<section class="card"><h2>Poste non disponible</h2><p class="muted">Cette maquette V42 est ouverte aux rôles Direction et Agent Hub.</p></section>'; return; }
    window.V42Render(state);
  } catch (err) {
    app.innerHTML = '<section class="card"><h2>Lecture impossible</h2><p class="muted">Les données du Hub ne sont pas disponibles pour le moment.</p></section>';
    console.error('v42', err);
  }
})();
