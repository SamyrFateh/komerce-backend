/** Démarrage du centre d’actions V43. Les gestes disponibles sont projetés par le serveur. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { main.innerHTML = '<section class="panel" data-v43-denied><h2>Alertes & exceptions non disponibles</h2><p class="muted">Ce rôle ou ce marché n’a pas accès au centre d’actions.</p></section>'; };
  const labels = { acknowledge: 'Prendre en charge', snooze: 'Reporter de 24 h', resolve: 'Résoudre' };
  const expectedStatus = { acknowledge: 'acknowledged', snooze: 'snoozed', resolve: 'resolved' };
  let state = null, tab = '', busy = false;
  const unresolved = new Set();
  const draw = () => {
    main.dataset.compactMarket = state.market;
    tab = window.V43ActionViews.render(main, state, tab);
  };
  function openSignal(row) {
    const dialog = document.createElement('dialog');
    const form = document.createElement('form');
    const title = document.createElement('h2');
    title.textContent = row.title || row.ref;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = row.ref + ' · ' + row.status;
    const note = document.createElement('textarea');
    note.setAttribute('aria-label', 'Motif de résolution');
    note.placeholder = 'Motif de résolution';
    note.maxLength = 500;
    form.append(title, status);
    const refMatch = /^\/admin\/orders\/([A-Za-z0-9_-]{1,80})$/.exec(row.href || '');
    const poMatch = /^\/admin\/workspaces\/purchasing\?po=([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(row.href || '');
    const central = state.caps?.role === 'admin';
    const market = state.market;
    const operationsRead = state.caps?.markets?.some(entry =>
      entry.market_code === market && entry.capabilities?.includes('operations.read'));
    const destination = refMatch && state.caps?.destinations?.includes('orders') && (central || operationsRead)
      ? { type: 'km-v43-order-open', reference: refMatch[1], orderMarket: market }
      : poMatch && central && state.caps?.contextual?.includes('purchase')
        ? { type: 'km-v43-purchase-open', po: poMatch[1] } : null;
    if (destination && window.parent !== window) {
      const openRecord = document.createElement('button');
      openRecord.type = 'button';
      openRecord.textContent = refMatch ? 'Ouvrir la commande' : 'Ouvrir le dossier fournisseur';
      openRecord.addEventListener('click', () => window.parent.postMessage(destination, location.origin));
      form.append(openRecord);
    }
    if (row.actions.includes('resolve')) form.append(note);
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Fermer';
    close.addEventListener('click', () => dialog.close());
    const buttons = Object.entries(labels).filter(([action]) => !unresolved.has(state.market + ':' + row.ref) && row.actions.includes(action) && (!state.agent || action !== 'resolve')).map(([action, label]) => {
      const button = document.createElement('button');
      button.type = 'submit';
      button.value = action;
      button.textContent = label;
      return button;
    });
    form.append(...buttons, close);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const action = event.submitter?.value;
      if (busy || !row.actions.includes(action) || !Object.hasOwn(labels, action) || (state.agent && action === 'resolve')) return;
      if (action === 'resolve' && note.value.trim().length < 3) {
        status.textContent = 'Saisissez un motif de résolution de 3 à 500 caractères.';
        return;
      }
      busy = true;
      buttons.forEach(button => { button.disabled = true; });
      close.disabled = true;
      const market = state.market;
      const role = state.role;
      const attemptKey = market + ':' + row.ref;
      unresolved.add(attemptKey);
      let feedback, snoozedUntil;
      try {
        const body = action === 'resolve' ? { note: note.value.trim() } : action === 'snooze' ? { hours: 24 } : {};
        const endpoint = state.agent ? '/api/agent/action-center/' : '/api/admin/action-center/market/' + encodeURIComponent(market) + '/signals/';
        const response = await fetch(endpoint + encodeURIComponent(row.ref) + '/' + action, {
          method: 'POST', credentials: 'same-origin',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const payload = await response.json();
        const receipt = state.agent ? { ok:response.ok, result:payload, error:payload.error } : payload;
        if (!response.ok) feedback = receipt.error || 'Action refusée.';
        else if (receipt.ok === true && receipt.result?.signal_ref === row.ref && receipt.result.status === expectedStatus[action]) {
          feedback = 'Accusé de réception reçu.';
          snoozedUntil = receipt.result.snoozed_until;
        }
      } catch {
        feedback = 'Accusé indisponible. L’état observé ne permet pas d’attribuer le changement à cette demande.';
      }
      const verification = await window.V43ActionAdapter.verifySignal(fetchJson, {
        market, ref: row.ref, expected: expectedStatus[action], role, snoozedUntil,
      });
      const outcomes = {
        confirmed: 'État relu : ' + window.V43ActionReader.STATUS[expectedStatus[action]] + '.',
        refused: 'Relecture refusée. État incertain.',
        different: 'Le signal relu est dans un autre état.',
        absent: 'Signal absent de la relecture. État incertain.',
        uncertain: 'Relecture non concluante.',
      };
      feedback = [feedback, outcomes[verification]].filter(Boolean).join(' ');
      try {
        state = await window.V43ActionAdapter.load(fetchJson, { market });
        if (state.denied) denied();
        else {
          draw();
          if (verification === 'confirmed') unresolved.delete(attemptKey);
        }
      } catch {
        denied();
        feedback = (feedback ? feedback + ' ' : '') + 'Actualisation impossible.';
      } finally {
        status.textContent = feedback + (unresolved.has(attemptKey) ? ' Actualisez la page pour relire le signal avant de reprendre.' : '');
        close.disabled = false;
        busy = false;
      }
    });
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  }
  try {
    state = await window.V43ActionAdapter.load(fetchJson, {});
    if (state.denied) { denied(); return; }
    draw();
    document.addEventListener('click', ev => {
      if (busy) return;
      const signal = ev.target.closest('[data-v43-signal]');
      if (signal && main.contains(signal)) {
        const ref = signal.dataset.v43Signal;
        const row = [...(state.active?.rows || []), ...(state.history?.rows || [])].find(item => item.ref === ref);
        if (row) openSignal(row);
        return;
      }
      const nav = ev.target.closest && ev.target.closest('[data-km-nav]');
      if (nav) { window.parent.postMessage({ type: 'km-v43-navigate', page: nav.getAttribute('data-km-nav') }, location.origin); return; }
      const t = ev.target.closest && ev.target.closest('[data-tab]');
      if (t && main.contains(t)) { tab = t.getAttribute('data-tab'); draw(); }
    });
    document.addEventListener('change', async ev => {
      if (busy || !ev.target || ev.target.id !== 'market') return;
      busy = true;
      try {
        tab = '';
        state = await window.V43ActionAdapter.load(fetchJson, { market: ev.target.value });
        if (state.denied) { denied(); return; }
        draw();
      } catch (e) { denied(); } finally { busy = false; }
    });
    window.parent.postMessage({ type: 'km-v43-action-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures du centre d’actions ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-action', err);
  }
})();
