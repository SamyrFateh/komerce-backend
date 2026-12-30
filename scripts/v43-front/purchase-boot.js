/* Registre des bons de commande : lecture seule. Les décisions restent au Hub, le paiement dans Finance. */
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
  const LABELS = { draft: 'Brouillon', pending: 'En attente', notified: 'Envoyé', confirmed: 'Confirmé', shipped: 'Expédié', hub_received: 'Reçu au Hub', cancelled: 'Annulé' };
  const LIMIT = 100; // plafond du serveur : au-delà, seuls les plus récents sont lus
  const add = (parent, tag, text = '', className = '') => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (className) node.className = className;
    parent.append(node);
    return node;
  };
  const day = value => { const date = new Date(value || NaN); return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('fr-FR'); };
  // Même référence courte que le poste Hub.
  const reference = order => 'PO-' + String(order.id || '').slice(0, 4).toUpperCase();
  const amount = order => order.supplier_total_price == null || !order.supplier_currency ? 'Non renseigné'
    : Number(order.supplier_total_price).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + order.supplier_currency;

  function register(orders) {
    const panel = add(main, 'section', '', 'panel');
    add(panel, 'h2', 'Bons de commande');
    if (!orders.length) { add(panel, 'p', 'Aucun bon de commande récent.'); return; }
    const tools = add(panel, 'div', '', 'toolbar');
    const search = add(tools, 'input');
    search.type = 'search';
    search.placeholder = 'Bon, commande ou fournisseur';
    search.setAttribute('aria-label', 'Rechercher un bon de commande');
    const state = add(tools, 'select');
    state.setAttribute('aria-label', 'État');
    add(state, 'option', 'Tous les états').value = '';
    for (const key of new Set(orders.map(order => order.status))) add(state, 'option', LABELS[key] || key).value = key;
    const count = add(tools, 'span', '', 'sub');
    count.setAttribute('role', 'status');
    const sheet = add(panel, 'div', '', 'sheet km-business-register');
    const table = add(sheet, 'table', '', 'table km-business-table');
    const columns = ['Bon / commande', 'Fournisseur', 'Quantité', 'Montant', 'Créé le', 'État'];
    const head = add(add(table, 'thead'), 'tr');
    for (const label of columns) add(head, 'th', label).scope = 'col';
    const body = add(table, 'tbody');
    const paint = () => {
      const words = search.value.trim().toLocaleLowerCase('fr');
      const rows = orders.filter(order => (!state.value || order.status === state.value) &&
        [reference(order), order.id, order.order_ref, order.supplier_name].filter(Boolean).join(' ').toLocaleLowerCase('fr').includes(words));
      body.replaceChildren();
      for (const order of rows) {
        const row = add(body, 'tr');
        const cells = [reference(order), order.supplier_name || 'Non renseigné',
          order.qty == null ? 'Bon groupé' : (order.received_qty ?? 0) + ' / ' + order.qty + ' reçus', amount(order), day(order.created_at), LABELS[order.status] || order.status];
        cells.forEach((text, index) => {
          const cell = add(row, 'td');
          cell.dataset.label = columns[index];
          if (index === 0) {
            add(cell, 'strong', text).title = order.id;
            if (order.order_ref) add(cell, 'div', order.order_ref, 'sub');
          } else cell.textContent = text;
        });
      }
      if (!rows.length) add(add(body, 'tr'), 'td', 'Aucun bon ne correspond.').colSpan = columns.length;
      count.textContent = rows.length + ' / ' + orders.length + (orders.length >= LIMIT ? ' · les ' + LIMIT + ' plus récents' : '');
    };
    search.addEventListener('input', paint);
    state.addEventListener('change', paint);
    paint();
  }

  try {
    if (!await authorized()) {
      main.textContent = 'Accès aux achats administratifs indisponible.';
      return;
    }
    try {
      const data = await fetchSession('/api/purchasing');
      if (!Array.isArray(data.purchase_orders)) throw Error();
      register(data.purchase_orders);
    } catch {
      add(main, 'p', 'Lecture des bons de commande indisponible.').setAttribute('role', 'alert');
    }
  } catch {
    main.textContent = 'Les achats administratifs sont indisponibles.';
  }
})();
