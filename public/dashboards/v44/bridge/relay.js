/* Project the Relay API into the embedded V44 workstation. */
(function () {
  'use strict';

  /** Montant {amount, currency} projeté par relay-adapter : devise réelle du marché, même format que cashLabel ; absent = « Non projeté », jamais « [object Object] ». */
  const amountLabel = value => value && typeof value === 'object' && value.amount != null && value.currency
    ? new Intl.NumberFormat('fr-FR').format(value.amount) + ' ' + value.currency
    : (typeof value === 'string' && value ? value : 'Non projeté');
  window.KomerceV44RelayAmountLabel = amountLabel;

  window.KomerceV44Relay = function connect(state) {
    const initialMarket = window.frameElement.dataset.hubMarket;
    if (!state._relay.canScan || !state._relay.relaisId || state._relay.marketCodes.length !== 1 ||
        state._relay.marketCodes[0] !== initialMarket) throw new Error('Affectation relais indisponible.');
    const session = window.V43RelaySession;
    const nativeRender = render;
    const nativeAction = action;
    // KOMERCE_V44_SAV_TAB: extend the existing relay navigation, never the frozen mock.
    const savRenderer = window.KomerceCanonicalOperationsWorkspace?.renderRelayReturnRequests;
    const savUI = window.KomerceCanonicalUI;
    if (!savRenderer || !savUI?.Section || !savUI?.DataTable) throw new Error('Espace SAV indisponible.');
    const pickupIndex = v43Tabs.findIndex(([key]) => key === 'pickup');
    if (pickupIndex < 0 || v43Tabs.some(([key]) => key === 'sav')) throw new Error('Navigation SAV incohérente.');
    v43Tabs.splice(pickupIndex + 1, 0, ['sav', 'Retours & SAV']);
    const nativeRelayPage = relayPage;
    let savSlot = null, savWritePending = false;
    relayPage = () => S.relayTab === 'sav'
      ? v43Nav() + '<section class="card" data-v44-relay-sav></section>'
      : nativeRelayPage();
    function mountSav() {
      const slot = app.querySelector('[data-v44-relay-sav]');
      if (!slot) return;
      if (savSlot) { slot.replaceWith(savSlot); return; }
      savSlot = slot;
      const scoped = {
          fetch: (url, options) => {
            // KOMERCE_SAV_SRCDOC_ORIGIN: location.origin is null in about:srcdoc.
            const origin = window.parent.location.origin;
            if (window.origin !== origin || !/^https?:\/\//.test(origin))
              throw new Error('Action SAV hors périmètre.');
            const path = new URL(url, origin);
            if (path.origin !== origin || path.username || path.password || !/^\/api\/relay\/returns(?:\/|$)/.test(path.pathname))
              throw new Error('Action SAV hors périmètre.');
            return fetch(path.href, { ...options, credentials: 'same-origin' });
          },
      };
      savRenderer(slot, savUI, document, {
        embedded: true, // KOMERCE_SAV_EMBEDDED_LOOKUP
        fetch: async (url, options) => {
          const writing = String(options?.method || 'GET').toUpperCase() !== 'GET';
          if (writing && (savWritePending || S.relayTab !== 'sav')) throw new Error('Terminez le geste SAV en cours.');
          if (writing) savWritePending = true;
          try { return await scoped.fetch(url, options); }
          finally { if (writing) savWritePending = false; }
        },
      });
    }
    const readActions = new Set(['v43-tab', 'v43-search', 'v43-clear', 'v43-client', 'v43-close-client',
      'v43-order', 'v43-cash-open', 'v43-back-client', 'relay-mini-order', 'relay-tab', 'phone-toggle', 'phone-resume']);
    const status = (title, body) => '<section class="card"><h2>' + title + '</h2>' + body + '</section>';
    const list = rows => rows.length ? '<ul>' + rows.map(row => '<li>' + row + '</li>').join('') + '</ul>' : '<p>Aucune commande disponible.</p>';
    const orders = () => state._relay.orders;
    const tab = () => S.relayTab;
    const physical = () => ['tri', 'pickup'].includes(tab());
    const shipments = () => state._relay.kombox?.markets[initialMarket]?.shipments || [];
    const received = box => box.orders.length > 0 && box.orders.every(order =>
      order.items.length > 0 && order.items.every(item => item.received != null));

    function localPickupUnits() {
      const units = session.localUnits();
      if (!units.length) return '';
      return '<section><h3>Articles locaux · références unitaires</h3>' +
        units.map(unit => '<div class="row"><span>' + esc(unit.ref) + '</span>' +
          (unit.selected ? '<span>Attesté</span>' :
            btn('Attester la remise de cette unité', 'pickup-attest-local', unit.ref, 'primary')) + '</div>').join('') +
        '</section>';
    }

    function pickup() {
      const current = session.view();
      if (current) {
        const ready = current.authorized;
        return '<section class="card pickup-active" id="pickupActive"><div class="row"><h2>' +
          (ready ? 'Retrait autorisé' : 'Autorisation de retrait') + '</h2>' +
          btn('Quitter la remise', 'pickup-cancel') + '</div>' +
          (ready ? '<p>' + session.refs().map(esc).join(' · ') + '</p><p>' + session.scanned() + ' / ' + session.total() +
            ' scanné(s)</p>' + localPickupUnits() + (session.total() > 0 && session.scanned() === session.total()
              ? '<p>Tous les articles disponibles sont scannés</p>' : '') + btn('Confirmer la remise', 'pickup-finish', current.ref, 'good', !session.scanned())
          : '<label>Code de retrait <input id="pickupCode" type="password" maxlength="37" autocomplete="off"></label>' +
            btn('Vérifier le code', 'pickup-auth', current.ref, 'primary')) + '</section>';
      }
      const cards = orders().filter(order => order.paid && (order.facts.ready > 0 || order.facts.handed > 0))
        .map(order => '<article class="relay-order-card"><div class="row"><h3>' + esc(order.ref) + '</h3>' +
          (order.facts.ready > 0 ? btn('Préparer la remise', 'pickup-open', order.ref, 'primary') : '') +
          '</div><div class="relay-order-counts"><div><strong>' + esc(order.facts.ready ?? 'Non projeté') +
          '</strong><small>Disponibles</small></div><div><strong>' + esc(order.facts.handed ?? 'Non projeté') +
          '</strong><small>Remis au client</small></div></div></article>').join('');
      return status('Remise client', cards || '<p>Aucune commande disponible.</p>');
    }

    relayOrdersPanel = pickup;
    v43Rows = orders;
    // Le rendu gelé filtre seulement « cash et non payé » ; ajouter l'oracle
    // d'éligibilité opérationnelle sans modifier la maquette ni masquer les
    // autres commandes dans le dossier client.
    const nativeCash = v43Cash;
    v43Cash = () => {
      const previous = v43Rows;
      try { v43Rows = () => orders().filter(order => order.cashPending === true); return nativeCash(); }
      finally { v43Rows = previous; }
    };
    v43Paid = order => order.paid;
    v43Facts = order => ({ ...order.facts, atRelay: 0, transit: 0, waiting: 0, regularized: 0 });
    v43Funds = () => status('Caisse', '<a class="btn" href="/admin#cash" target="_blank" rel="noopener">Ouvrir la garde cash</a>');
    v43History = () => status('Historique', list(state.v43.cash.map(row => esc(row.ref) + ' · ' + esc(amountLabel(row.amount)))));
    v43AssistPanel = () => '';
    pickupClientDemo = () => '';
    relayBoxes = () => S.boxes;
    relayScope = box => S.boxes.includes(box);

    function drawLocalReceipts() {
      if (tab() !== 'tri' || state._relay.receiptDraft || session.active()) return;
      const rows = state._relay.workspace?.markets[initialMarket]?.localReceiptPending;
      const cards = rows?.map(row => '<article class="relay-order-card" data-v44-local-receipt="' + esc(row.ref) + '"><h3>' + esc(row.ref) + '</h3><p>Articles : ' + esc(row.items ?? 'Non projeté') + '</p>' +
        '<label><input type="checkbox" data-local-proof> Articles physiquement reçus et contrôlés</label>' +
        '<label>Référence ou observation <input type="text" maxlength="500" data-local-note></label>' +
        btn('Attester la réception', 'relay-local-receipt', row.ref, 'good') + '</article>').join('');
      app.insertAdjacentHTML('beforeend', status('Réception locale directe', rows == null ? '<p>File serveur non disponible.</p>' : cards || '<p>Aucune commande locale en attente de réception physique.</p>'));
    }

    function drawReceipt() {
      const draft = state._relay.receiptDraft;
      if (!draft || tab() !== 'tri') return;
      app.insertAdjacentHTML('beforeend', status('Tri physique · ' + esc(draft.box),
        '<p>' + draft.scans.length + ' / ' + draft.items.reduce((sum, item) => sum + item.expected, 0) + ' scanné(s)</p>' +
        list(draft.items.map(item => esc(item.product) + ' · ' +
          draft.scans.filter(scan => scan.itemId === item.itemId).length + ' / ' + item.expected)) +
        '<label>Référence de preuve <input id="v43ReceiptProof" value="' + esc(draft.proof) + '"></label>' +
        '<label><input id="v43ReceiptGap" type="checkbox"' + (draft.gap ? ' checked' : '') + '> Clôturer avec écart</label>' +
        btn('Confirmer le contrôle de cette KOMBOX', 'relay-finish', draft.box, 'good', !draft.scans.length) +
        btn('Quitter le contrôle', 'relay-receipt-cancel')));
    }

    S = { ...state, relayTab: 'desk' };
    filter = initialMarket;
    save = () => {};
    dirSeed = () => {};
    window.kmCashSnapshot = window.kmCashAction = () => undefined;
    function project() {
      S.v43 = state.v43;
      S.ships = shipments().map(ship => ({ id: ship.reference, state: 'departed' }));
      S.boxes = shipments().flatMap(ship => ship.boxes.map(box => ({
        id: box.ref, ship: ship.reference, state: box.state, relayReceipt: received(box),
        relayDone: received(box), arrival: ship.receivable,
      })));
      Object.keys(v43Names).forEach(key => delete v43Names[key]);
      Object.assign(v43Names, state._relay.names);
      Object.keys(product).forEach(key => delete product[key]);
      Object.assign(product, state._product);
    }

    render = function () {
      project();
      nativeRender();
      if (physical()) {
        const nav = app.querySelector('.v43-nav');
        const scanner = app.querySelector('.scannerbar');
        if (scanner && nav) nav.after(scanner);
        app.querySelectorAll('.dispatch-qr').forEach(node => node.remove());
        app.querySelectorAll('.dispatch-meta p').forEach(node => {
          node.textContent = node.textContent.replace(/ · 0,00 kg$/, '');
        });
        if (tab() === 'tri') {
          const boxes = shipments().flatMap(ship => ship.boxes);
          const pending = shipments().filter(ship => ship.receivable).flatMap(ship => ship.boxes).filter(box => !received(box));
          const counters = app.querySelectorAll('.dispatch-summary strong');
          if (counters.length >= 4) {
            counters[2].textContent = pending.reduce((total, box) => total +
              box.orders.reduce((sum, order) => sum + order.items.reduce((qty, item) => qty + item.expected, 0), 0), 0);
            counters[3].textContent = new Set(boxes.flatMap(box => box.orders.map(order => order.ref))).size;
          }
          app.querySelectorAll('.relay-tile .carrier-status').forEach(node => {
            if (node.textContent === '✓ Tri confirmé') node.textContent = 'Réception attestée';
          });
          drawReceipt();
          drawLocalReceipts();
        }
      } else {
        app.querySelector('.scannerbar')?.remove();
      }
      const savTab = app.querySelector('[data-do="v43-tab"][data-id="sav"]');
      if (savTab) {
        if (tab() === 'sav') savTab.setAttribute('aria-current', 'page');
        else savTab.removeAttribute('aria-current');
      }
      const pickupTab = app.querySelector('[data-do="v43-tab"][data-id="pickup"]');
      if (pickupTab) pickupTab.textContent = 'Remise client (' + orders().filter(order => order.paid && order.facts.ready > 0).length + ')';
      app.querySelectorAll('.eyebrow').forEach(node => {
        if (node.textContent.includes('AJ01')) node.textContent = state._relay.label;
      });
      if (tab() === 'cash') {
        app.querySelectorAll('.v43-client[data-id]').forEach(button => {
          const order = orders().find(row => row.ref === button.dataset.id);
          if (order) button.lastElementChild.textContent = amountLabel(order.amount);
        });
        const amount = app.querySelector('.v43-amount strong');
        const selected = orders().find(order => order.ref === v43SelectedOrder);
        if (amount && selected) amount.textContent = amountLabel(selected.amount);
        const metrics = app.querySelectorAll('.v42-head-metrics strong');
        if (metrics[1]) metrics[1].textContent = state._relay.cashLabel || 'Non projeté';
      }
      const scope = app.querySelector('#v43SearchForm + .muted');
      if (scope) scope.textContent = state._relay.label;
      app.querySelectorAll('[data-do]').forEach(button => {
        if (button.dataset.do === 'v43-cash-open' && !orders().some(order => order.ref === button.dataset.id && order.cashPending === true)) { button.remove(); return; }
        if (!readActions.has(button.dataset.do) && !window.V43HubGestures.has(button.dataset.do)) button.remove();
      });
      if (tab() === 'sav') mountSav();
      else savSlot = null;
    };

    action = (name, id, button) => {
      if (window.V43HubGestures.has(name)) {
        const order = orders().find(row => row.ref === id);
        if (name === 'v43-confirm-cash' && (tab() !== 'cash' || id !== v43SelectedOrder || !order || order.cashPending !== true || order.paid ||
          order.rail !== 'cash' || order.market !== initialMarket)) return;
        if (name === 'pickup-open' && (tab() !== 'pickup' || !order?.paid || !(order.facts.ready > 0))) return;
        return window.V43HubGestures.run(name, id, button, { $, render, tell });
      }
      if (!readActions.has(name)) return;
      if ((session.active() || state._relay.receiptDraft) && ['v43-tab', 'relay-tab'].includes(name) && id !== tab()) {
        return tell('Terminez ou quittez le contrôle en cours.', true);
      }
      if (savWritePending && ['v43-tab', 'relay-tab'].includes(name) && id !== tab()) {
        return tell('Terminez le geste SAV en cours.', true);
      }
      if (name === 'v43-tab' && id === 'sav') {
        S.relayTab = 'sav';
        scannerEnabled = false;
        render();
        return;
      }
      if (name === 'phone-toggle' || name === 'phone-resume') {
        scannerEnabled = name === 'phone-resume' || !scannerEnabled;
        render();
        scannerFocus();
        return;
      }
      return nativeAction(name, id, button);
    };
    processPhoneScan = () => $('#phoneScan') && action('phone-submit', '', app.querySelector('[data-do="phone-submit"]'));
    $('#actor').replaceChildren(new Option(state._relay.label, 'relay'));
    $('#actor').disabled = true;
    if ($('#market')) $('#market').disabled = true;
    render();
    return { refresh: () => render() };
  };
})();
