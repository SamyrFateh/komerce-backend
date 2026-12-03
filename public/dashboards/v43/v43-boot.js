/** Démarrage du back-office V43 : session et marchés lus sur le serveur, puis rendu de la maquette. Rôle non habilité : accès refusé. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const portalEntry = /^\/admin\/?$/.test(window.location?.pathname || '');
  // Ces trois postes ont encore des lectures/gestes non raccordés à V43.
  // Compatibilité temporaire sur la porte commune uniquement, jamais un droit.
  const compatibilityLanding = new Map([
    ['finance', '/admin/workspaces/accounting'],
    ['sourcing', '/admin/import-runtime'],
    ['support', '/admin/pilotage'],
  ]);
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
      const compatible = compatibilityLanding.get(entryUser?.role);
      if (compatible) {
        window.location.replace(compatible);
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
