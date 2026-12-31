/**
 * Suivi des relais (responsable de marché, administration) dans le back-office : trois listes de travail — à encaisser, à réceptionner, à remettre.
 * Lectures = INIT._relay (relay-adapter.js) ; gestes délégués = mêmes formulaires data-wform/data-w que relay-boot.js (writer unique, relecture serveur).
 * Aucun calcul métier, aucune écriture ici ; une lecture refusée est dite, jamais remplacée par un zéro.
 */
(function (root) {
  'use strict';
  const STAGES = { hub_ready: 'En préparation au Hub', handed_over: 'Remise au transitaire', forwarder_received: 'Chez le transitaire', in_transit: 'En transit', arrived: 'Arrivée', customs_released: 'Dédouanée', local_delivery: 'En livraison locale' };
  const TABS = [['cash', 'À encaisser'], ['tri', 'À réceptionner'], ['pickup', 'À remettre']];
  const PAGE = 10;
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plural = (n, one, many) => n + ' ' + (n > 1 ? many : one);
  const money = a => (a ? new Intl.NumberFormat('fr-FR').format(a.amount) + ' ' + a.currency : '—');
  const go = (kind, label, cls) => '<button type="button" class="' + (cls || 'primary') + '" data-w="' + kind + '">' + label + '</button><output data-w-out aria-live="polite"></output>';
  const hidden = (n, v) => '<input type="hidden" name="' + n + '" value="' + E(v) + '">';
  const input = (n, l, x) => '<label>' + l + '<input name="' + n + '" autocomplete="off"' + (x || '') + '></label>';

  /** Projection des lectures vers les trois listes. Fonction pure. */
  function lists(R) {
    const ex = R.exec || { receive: [], cash: [], collect: [] }, names = R.names || {}, orders = R.orders || [];
    const markets = Object.entries((R.workspace && R.workspace.markets) || {});
    const refused = markets.filter(([, w]) => !w).map(([code]) => code);
    const client = o => names[o.client] || 'Client';
    const due = orders.filter(o => o.cashPending === true).map(o => ({ key: 'cash|' + o.market + '|' + o.ref, ref: o.ref, client: client(o), market: o.market, amount: o.amount, can: ex.cash.includes(o.market) }));
    const local = markets.flatMap(([code, w]) => ((w && w.localReceiptPending) || []).map(o => ({ key: 'local|' + code + '|' + o.ref, ref: o.ref, market: code, items: o.items, relay: o.relay || null, can: ex.receive.includes(code) })));
    const parcels = markets.flatMap(([code, w]) => ((w && w.incoming) || []).map(p => ({ key: 'parcel|' + code + '|' + p.ref, ref: p.ref, order: p.order, market: code, items: p.items, can: ex.receive.includes(code) })));
    const boxes = root.V43RelayReader.make(R, {}, 'tri').boxes().map(b => ({ key: b.id, ref: b.id, ship: b.ship, market: b.market, orders: [...new Set(b.units.map(u => u.order))], arrival: b.arrival, received: b.relayReceipt,
      state: b.relayReceipt ? 'Reçue' : b.arrival ? 'Arrivée, à contrôler' : STAGES[b.stage] || String(b.stage || 'En route') }));
    const ready = orders.filter(o => o.facts && o.facts.ready > 0).map(o => ({ key: o.ref, ref: o.ref, client: client(o), market: o.market, ready: o.facts.ready }));
    const done = orders.filter(o => o.facts && o.facts.handed > 0 && !(o.facts.ready > 0)).map(o => ({ key: o.ref, ref: o.ref, client: client(o), market: o.market, handed: o.facts.handed, total: o.facts.total }));
    return { due, local, parcels, waiting: boxes.filter(b => !b.received).sort((a, b) => Number(b.arrival) - Number(a.arrival)), received: boxes.filter(b => b.received), ready, done, refused, collect: ex.collect || [], toCollect: markets.reduce((n, [, w]) => n + (w && w.toCollect || 0), 0) };
  }
  const counts = L => ({ cash: L.due.length, tri: L.local.length + L.parcels.length + L.waiting.filter(b => b.arrival).length, pickup: L.ready.length });

  function table(heads, rows, view, name) {
    const all = view.all.has(name), shown = all ? rows : rows.slice(0, PAGE);
    return '<div class="km-relais-table"><table class="v44-business-table" data-v44-list-layout="cards"><thead><tr>' + heads.map(h => '<th scope="col">' + h + '</th>').join('') + '</tr></thead><tbody>'
      + shown.map(r => '<tr' + (r.open ? ' class="open"' : '') + '>' + r.cells.map((c, i) => '<td data-label="' + heads[i] + '">' + c + '</td>').join('') + '</tr>'
        + (r.open ? '<tr class="form"><td colspan="' + heads.length + '">' + r.open + '</td></tr>' : '')).join('') + '</tbody></table></div>'
      + (rows.length > shown.length ? '<button type="button" class="more" data-km-relais-all="' + name + '">Voir les ' + rows.length + '</button>' : '');
  }
  const card = (title, body, count) => '<section class="km-relais-card"><h2>' + title + (count ? ' <span>' + count + '</span>' : '') + '</h2>' + body + '</section>';
  const none = t => '<p class="none">' + t + '</p>';
  const ref = r => '<button type="button" class="ref" data-km-relais-order="' + E(r.ref) + '" data-market="' + E(r.market) + '">' + E(r.ref) + '</button>';
  /** Zone de rangement au relais : la lettre du tri, en grand, pour savoir où chercher. */
  const zone = r => { const l = root.V43RelaySession.letterOf(r); return l ? '<b class="zone" aria-label="Zone ' + l + '">' + l + '</b>' : ''; };
  const placed = r => '<span class="placed">' + zone(r.ref) + ref(r) + '</span>';
  const act = (r, label, view) => (!r.can ? '' : '<button type="button" class="' + (view.open === r.key ? 'quiet' : 'primary') + '" data-km-relais-open="' + E(r.key) + '">' + (view.open === r.key ? 'Fermer' : label) + '</button>');

  function cash(L, view, hit) {
    const rows = L.due.filter(hit).map(r => ({ cells: [ref(r), E(r.client), '<b>' + money(r.amount) + '</b>', act(r, 'Encaisser', view)],
      open: view.open === r.key && '<div class="step" data-wform="confirmCash">' + hidden('target', r.market + '|' + r.ref) + hidden('cash_received', '1')
        + '<p>Comptez <b>' + money(r.amount) + '</b> devant le client, puis confirmez.</p>' + go('confirmCash', 'J’ai reçu et compté ' + money(r.amount)) + '</div>' }));
    const watch = L.due.length && !L.due.some(r => r.can) ? '<p class="none">Le relais ou le responsable du marché encaisse.</p>' : '';
    return card('Paiements attendus au relais', rows.length ? watch + table(['Commande', 'Client', 'Montant', ''], rows, view, 'due') : none('Aucun paiement à encaisser.'), rows.length);
  }

  function tri(L, view, hit) {
    const out = [];
    const local = L.local.filter(hit).map(r => ({ cells: [placed(r), E(r.relay || '—'), r.items == null ? '—' : plural(r.items, 'article', 'articles'), act(r, 'Réceptionner', view)],
      open: view.open === r.key && '<div class="step" data-wform="receiveLocal">' + hidden('target', r.market + '|' + r.ref) + hidden('local_received', '1')
        + '<p>Vérifiez que les articles sont bien au relais.</p>' + input('note', 'Référence ou observation', ' maxlength="500" required') + go('receiveLocal', 'Articles présents et contrôlés') + '</div>' }));
    if (local.length) out.push(card('Commandes du stock local', table(['Commande', 'Relais', 'Articles', ''], local, view, 'local'), local.length));
    const parcels = L.parcels.filter(hit).map(r => ({ cells: [E(r.ref), E(r.order || '—'), r.items == null ? '—' : plural(r.items, 'article', 'articles'), act(r, 'Réceptionner', view)],
      open: view.open === r.key && '<div class="step" data-wform="receiveParcel">' + hidden('target', r.market + '|' + r.ref)
        + '<label>Pourquoi sans scanner ?<select name="reason"><option value="manual_entry">Saisie volontaire</option><option value="scanner_unavailable">Scanner indisponible</option><option value="label_unreadable">Étiquette illisible</option><option value="offline">Hors ligne</option><option value="other">Autre, à préciser</option></select></label>'
        + input('note', 'Précision') + go('receiveParcel', 'Réceptionner le colis') + '</div>' }));
    if (parcels.length) out.push(card('Colis attendus', table(['Colis', 'Commande', 'Articles', ''], parcels, view, 'parcels'), parcels.length));
    const box = b => ({ cells: [E(b.ref), E(b.ship), plural(b.orders.length, 'commande', 'commandes'), '<span class="state' + (b.arrival && !b.received ? ' on' : '') + '">' + E(b.state) + '</span>'] });
    const heads = ['KomBox', 'Expédition', 'Contenu', 'État'];
    const waiting = L.waiting.filter(hit), received = L.received.filter(hit);
    if (waiting.length) out.push(card('KomBox attendues', '<p class="hint">L’agent du relais les contrôle avec son scanner.</p>' + table(heads, waiting.map(box), view, 'waiting'), waiting.length));
    if (!out.length) out.push(card('À réceptionner', none('Rien à réceptionner.')));
    if (received.length) out.push(card('KomBox reçues', table(heads, received.map(box), view, 'received'), received.length));
    return out.join('');
  }

  function session(R, L) {
    if (!L.collect.length) return '';
    const s = R.opSession;
    if (!s) {
      const markets = L.collect;
      return card('Remettre à un client', '<div class="step" data-wform="sessionOpen">'
        + (markets.length === 1 ? hidden('target', markets[0] + '|') : '<label>Marché<select name="target">' + markets.map(c => '<option value="' + E(c + '|') + '">' + E(c) + '</option>').join('') + '</select></label>')
        + root.V43RelayViews.relayField(R, markets) + input('credential', 'Code de retrait du client') + go('sessionOpen', 'Vérifier le code') + '</div>');
    }
    const units = s.units || [];
    const found = (s.refs || []).map(r => '<li><span class="placed">' + zone(r) + '<b>' + E(r) + '</b></span></li>').join('');
    return card('Remise en cours', (found ? '<ul class="units" aria-label="Où chercher">' + found + '</ul>' : '') + (units.length ? '<ul class="units">' + units.map(u => '<li><b>' + E(u.ref) + '</b>' + (u.selected ? '<span class="state on">Vérifié</span>'
      : '<span data-wform="sessionScan">' + hidden('code', 'ARTICLE:' + u.ref) + go('sessionScan', 'Article remis') + '</span>') + '</li>').join('') + '</ul>' : '')
      + '<div class="step" data-wform="sessionScan">' + input('code', 'Étiquette d’un article importé, s’il y en a') + go('sessionScan', 'Valider l’article', 'quiet') + '</div>'
      + '<div class="step end" data-wform="sessionConfirm">' + go('sessionConfirm', 'Confirmer la remise') + '</div><div class="step end" data-wform="sessionCancel">' + go('sessionCancel', 'Quitter', 'quiet') + '</div>');
  }

  function pickup(R, L, view, hit) {
    const ready = L.ready.filter(hit).map(r => ({ cells: [placed(r), E(r.client), plural(r.ready, 'article prêt', 'articles prêts')] }));
    const done = L.done.filter(hit).map(r => ({ cells: [ref(r), E(r.client), r.total == null ? plural(r.handed, 'article remis', 'articles remis') : r.handed + ' sur ' + r.total + ' remis'] }));
    const heads = ['Commande', 'Client', 'Articles'];
    return (R.opSession || L.ready.length || L.toCollect ? session(R, L) : '')
      + card('Commandes prêtes', ready.length ? table(heads, ready, view, 'ready') : none('Aucune commande à remettre.'), ready.length)
      + (done.length ? card('Déjà remises', table(heads, done, view, 'done'), done.length) : '');
  }

  function html(R, view) {
    const L = lists(R), n = counts(L), q = view.query.trim().toLowerCase();
    const hit = r => !q || [r.ref, r.client, r.order, r.ship, ...(r.orders || [])].some(x => String(x || '').toLowerCase().includes(q));
    return '<nav class="km-relais-tabs" aria-label="Suivi des relais"><div role="tablist">' + TABS.map(([k, l]) => '<button type="button" role="tab" aria-selected="' + (view.tab === k) + '" data-km-relais-tab="' + k + '">' + l + (n[k] ? ' <span>' + n[k] + '</span>' : '') + '</button>').join('')
      + '</div><input type="search" data-km-relais-search aria-label="Chercher une commande ou un client" placeholder="Commande, client…" value="' + E(view.query) + '"></nav>'
      + '<p class="km-relais-notice" role="status"' + (view.notice ? '' : ' hidden') + '>' + E(view.notice) + '</p>'
      + (L.refused.length ? '<p class="km-relais-notice warn" role="alert">Lecture impossible pour ' + E(L.refused.join(', ')) + '.</p>' : '')
      + '<div class="km-relais-body">' + (view.tab === 'cash' ? cash(L, view, hit) : view.tab === 'tri' ? tri(L, view, hit) : pickup(R, L, view, hit)) + '</div>';
  }

  /** Monte l'écran ; `state` est relu par relay-boot.js, qui appelle refresh() après chaque écriture. */
  function mount(app, state) {
    const n = counts(lists(state._relay));
    const view = { tab: (TABS.find(([k]) => n[k] > 0) || TABS[0])[0], open: null, query: '', all: new Set(), notice: '' };
    app.classList.add('km-relais');
    const draw = () => { app.innerHTML = html(state._relay, view); };
    app.addEventListener('click', ev => {
      const b = ev.target.closest('[data-km-relais-tab],[data-km-relais-open],[data-km-relais-all],[data-km-relais-order]');
      if (!b) return;
      const d = b.dataset;
      if (d.kmRelaisOrder) { root.parent.postMessage({ type: 'km-v43-order-open', reference: d.kmRelaisOrder, orderMarket: d.market }, root.location.origin); return; }
      if (d.kmRelaisTab) { view.tab = d.kmRelaisTab; view.open = null; } else if (d.kmRelaisOpen) view.open = view.open === d.kmRelaisOpen ? null : d.kmRelaisOpen; else view.all.add(d.kmRelaisAll);
      view.notice = ''; draw();
      if (d.kmRelaisTab) app.querySelector('[data-km-relais-tab="' + d.kmRelaisTab + '"]').focus();
      else if (view.open) app.querySelector('tr.form :is(input:not([type=hidden]),select,button)')?.focus();
    });
    app.addEventListener('input', ev => {
      if (!ev.target.matches('[data-km-relais-search]')) return;
      const at = ev.target.selectionStart; view.query = ev.target.value; view.open = null; draw();
      const again = app.querySelector('[data-km-relais-search]'); again.focus(); again.setSelectionRange(at, at);
    });
    draw();
    return { refresh() { view.open = null; draw(); }, notice(text) { view.notice = text; draw(); } };
  }

  const api = { mount, html, lists, counts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43RelaySupervision = api;
})(typeof window !== 'undefined' ? window : globalThis);
