/* Native purchasing summary and explicit access to the existing purchasing workspace. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchSession = async path => {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!response.ok) throw Error('Lecture indisponible');
    return response.json();
  };
  const authorized = async () => {
    const caps = await fetchSession('/api/market-delegation/session/capabilities');
    return caps.role === 'admin' && caps.contextual?.includes('purchase');
  };
  try {
    if (!await authorized()) {
      main.textContent = 'Accès aux achats administratifs indisponible.';
      return;
    }
    const output = document.createElement('section');
    output.className = 'panel';
    main.append(output);
    const heading = document.createElement('h2');
    heading.textContent = 'Bons de commande récents';
    const list = document.createElement('ul');
    output.append(heading, list);
    try {
      const data = await fetchSession('/api/purchasing');
      if (!Array.isArray(data.purchase_orders)) throw Error();
      const labels = { draft: 'Brouillon', notified: 'Envoyé', confirmed: 'Confirmé', hub_received: 'Reçu au Hub', cancelled: 'Annulé' };
      for (const order of data.purchase_orders) {
        const row = document.createElement('li');
        row.textContent = [order.order_ref || order.id, order.supplier_name, labels[order.status] || order.status].filter(Boolean).join(' · ');
        list.append(row);
      }
      if (!list.childElementCount) list.replaceWith('Aucun bon de commande récent.');
    } catch {
      list.replaceWith('Lecture des bons de commande indisponible.');
    }
  } catch {
    main.textContent = 'Les achats administratifs sont indisponibles.';
  }
})();
