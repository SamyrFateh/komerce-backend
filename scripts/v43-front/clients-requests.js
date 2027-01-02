/**
 * Poste « Demandes clientes » dans Commandes › Clients : même module que l'écran historique
 * (canonical/js/client-requests.js), monté pour le pays choisi. Aucun droit ajouté : le serveur arbitre.
 */
(function (root) {
  'use strict';
  const doc = root.document;
  if (!doc || !/\/dashboards\/v43\/clients\//.test(root.location ? root.location.pathname : '')) return;
  let market = null, host = null, jump = null, single = null, allowed = false;
  function show(code) {
    const next = /^[A-Z]{2}$/.test(code || '') ? code : single;
    if (!allowed) { market = next; return; }
    if (next === market && host) return;
    market = next;
    host?.remove(); jump?.remove(); host = jump = null;
    if (!market || !root.KomerceClientRequests) return;
    host = doc.createElement('div'); host.id = 'km-client-requests';
    jump = doc.createElement('button'); jump.type = 'button'; jump.className = 'km-cr-jump'; jump.hidden = true;
    jump.addEventListener('click', () => host.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    doc.body.insertBefore(jump, doc.body.firstChild);
    const main = doc.getElementById('main');
    main.parentNode.insertBefore(host, main.nextSibling);
    const count = () => {
      const rows = [...host.querySelectorAll('[data-request-ref] .kmc-cr-state')].map(e => e.textContent);
      const todo = rows.filter(t => /À traiter|Acceptée|Refusée|Article confirmé/.test(t)).length;
      jump.hidden = !rows.length;
      jump.textContent = 'Demandes clientes : ' + rows.length + (todo ? ' · ' + todo + ' à traiter' : '') + ' ↓';
    };
    new root.MutationObserver(count).observe(host, { childList: true, subtree: true });
    void root.KomerceClientRequests.mount({ root: host, marketCode: market });
  }
  // Le pays suit le sélecteur du back-office, comme la liste des comptes.
  root.addEventListener('message', event => {
    if (event.source !== root.parent || event.origin !== root.location.origin || event.data?.type !== 'km-v43-records-market') return;
    show(event.data.market);
  });
  (async () => {
    try {
      // Page refusée (ou pas encore rendue) : aucune lecture de notre part.
      const page = doc.getElementById('main'); let waited = 0;
      while (page && !page.textContent.trim() && waited < 5000) { await new Promise(res => setTimeout(res, 50)); waited += 50; }
      if (!page || !page.textContent.trim() || /Accès indisponible/.test(page.textContent)) return;
      const r = await root.fetch('/api/market-delegation/session/capabilities', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!r.ok) return;
      const caps = await r.json();
      // Un responsable d'un seul pays n'a pas à choisir.
      if (caps.role !== 'admin') single = (caps.markets || []).find(m => (m.capabilities || []).includes('client.read'))?.market_code || null;
      allowed = true;
      const wanted = market; market = null; show(wanted);
    } catch (e) { /* page Clients inchangée */ }
  })();
})(typeof window !== 'undefined' ? window : globalThis);
