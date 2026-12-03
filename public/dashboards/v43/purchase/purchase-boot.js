/** Monte le poste administratif existant sur son entrée contextuelle V43. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchSession = async path => {
    const response = await fetch(path, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!response.ok) throw Error('Session indisponible');
    return response.json();
  };
  try {
    const caps = await fetchSession('/api/market-delegation/session/capabilities');
    if (caps.role !== 'admin' || !caps.contextual?.includes('purchase')) {
      main.textContent = 'Accès aux achats administratifs indisponible.';
      return;
    }
    const user = await fetchSession('/api/auth/me');
    if (user.role !== 'admin') {
      main.textContent = 'Accès aux achats administratifs indisponible.';
      return;
    }
    await window.KomerceCanonicalPurchasingWorkspace.mount({
      root: main, document, ui: window.KomerceCanonicalUI,
      fetch: window.fetch.bind(window), user,
    });
  } catch {
    if (!main.childElementCount) main.textContent = 'Les achats administratifs sont indisponibles.';
  }
})();
