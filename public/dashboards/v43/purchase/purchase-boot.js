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
    const panel = document.createElement('details');
    const summary = document.createElement('summary');
    const status = document.createElement('p');
    const root = document.createElement('div');
    summary.textContent = 'Autres actions';
    status.setAttribute('role', 'status');
    panel.append(summary, status, root);
    main.append(panel);
    let mounted = false;
    let loading = false;
    panel.addEventListener('toggle', async () => {
      if (!panel.open || mounted || loading) return;
      loading = true;
      status.textContent = 'Ouverture du poste achats…';
      try {
        if (!await authorized()) throw Error();
        const user = await fetchSession('/api/auth/me');
        if (user.role !== 'admin' || !panel.open) throw Error();
        const legacy = await window.V43B5LegacyFrame(root, 'Actions sur les achats fournisseurs',
          ['purchasing-workspace'], ['primitives', 'purchasing-workspace']);
        mounted = true;
        await legacy.KomerceCanonicalPurchasingWorkspace.mount({
          root, document: legacy.document, ui: legacy.KomerceCanonicalUI,
          fetch: window.fetch.bind(window), user, location: window.location, history: window.history,
          confirm: window.confirm.bind(window), prompt: window.prompt.bind(window),
        });
        status.textContent = '';
      } catch {
        status.textContent = 'Les actions sur les achats sont indisponibles.';
      } finally {
        loading = false;
      }
    });
    const output = document.createElement('section');
    output.className = 'panel';
    main.insertBefore(output, panel);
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
