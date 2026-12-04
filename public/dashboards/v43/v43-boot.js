/** Démarrage du back-office V43 : session et marchés lus sur le serveur, puis rendu de la maquette. Rôle non habilité : accès refusé. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const portalEntry = /^\/admin\/?$/.test(window.location?.pathname || '');
  // L'entrée Finance conserve la comptabilité historique jusqu'à validation des gestes.
  let entryUser = null;
  const fetchJson = async url => {
    if (url === '/api/auth/me' && entryUser) return entryUser;
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  try {
    if (portalEntry) {
      try { entryUser = await fetchJson('/api/auth/me'); }
      catch (err) {
        if (err.status === 401) {
          window.location.replace('/login.html?next=%2Fadmin');
          return;
        }
        throw err;
      }
      if (entryUser?.role === 'finance') {
        window.location.replace('/admin/workspaces/accounting');
        return;
      }
    }
    const state = await window.KomerceV43Data.load(fetchJson);
    if (state.denied) { main.innerHTML = '<section class="panel" data-v43-denied><h2>Accès refusé</h2><p class="muted">Ce rôle n’a pas accès au back-office V43.</p></section>'; return; }
    window.V43Render(state);
  } catch (err) {
    main.innerHTML = '<section class="panel" data-v43-error><h2>Lecture impossible</h2><p class="muted">La session n’a pas pu être lue. Aucune donnée n’est affichée.</p></section>';
    console.error('v43', err);
  }
})();
