/** Démarrage du centre d’actions V43. Les gestes disponibles sont projetés par le serveur. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { main.innerHTML = '<section class="panel" data-v43-denied><h2>Alertes & exceptions non disponibles</h2><p class="muted">Ce rôle ou ce marché n’a pas accès au centre d’actions.</p></section>'; };
  const labels = { acknowledge: 'Prendre en charge', snooze: 'Reporter de 24 h', resolve: 'Résoudre' };
  const expectedStatus = { acknowledge: 'acknowledged', snooze: 'snoozed', resolve: 'resolved' };
  let state = null, tab = '', busy = false;
  const journalKey = (actor, ref) => 'km-v43-signal:' + actor + ':' + ref;
  const identity = () => fetchJson('/api/auth/me');
  const storage = () => window.localStorage;
  let actor;
  const pending = row => {
    try { return actor && storage().getItem(journalKey(actor, row.ref)); } catch { return null; }
  };
  const draw = () => {
    main.dataset.compactMarket = state.market;
    tab = window.V43ActionViews.render(main, state, tab);
    if(window.parent!==window&&/^(?:[A-Z]{2}|ALL)$/.test(state.market||''))window.parent.postMessage({type:'km-v43-action-market',market:state.market},location.origin);
  };
  function openSignal(row, trigger) {
    if (document.querySelector('dialog[data-signal-dialog]')) return;
    const dialog = document.createElement('dialog');
    dialog.dataset.signalDialog = '';
    dialog.setAttribute('aria-labelledby', 'km-signal-dialog-title');
    const form = document.createElement('form');
    const title = document.createElement('h2');
    title.id = 'km-signal-dialog-title';
    title.textContent = row.title || row.ref;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = row.ref + ' · ' + (window.V43ActionReader.STATUS[row.status] || 'État non reconnu (' + row.status + ')');
    const note = document.createElement('textarea');
    note.setAttribute('aria-label', 'Motif de résolution');
    note.placeholder = 'Motif de résolution';
    note.maxLength = 500;
    form.append(title, status);
    const refMatch = /^\/admin\/orders\/([A-Za-z0-9_-]{1,80})$/.exec(row.href || '');
    const poMatch = /^\/admin\/workspaces\/purchasing\?po=([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i.exec(row.href || '');
    const central = state.caps?.role === 'admin';
    const market = row.market || state.market;
    const operationsRead = state.caps?.markets?.some(entry =>
      entry.market_code === market && entry.capabilities?.includes('operations.read'));
    const destination = refMatch && state.caps?.destinations?.includes('orders') && (central || operationsRead)
      ? { type: 'km-v43-order-open', reference: refMatch[1], orderMarket: market }
      : poMatch && central && state.caps?.contextual?.includes('purchase')
        ? { type: 'km-v43-purchase-open', po: poMatch[1] } : null;
    if (destination && window.parent !== window) {
      const openRecord = document.createElement('button');
      openRecord.type = 'button';
      openRecord.className = 'km-signal-open-record';
      openRecord.textContent = refMatch ? 'Ouvrir la commande' : 'Ouvrir le dossier fournisseur';
      openRecord.addEventListener('click', () => window.parent.postMessage(destination, location.origin));
      form.append(openRecord);
    }
    if (row.actions.includes('resolve')) form.append(note);
    if (pending(row)) {
      const prepared = JSON.parse(pending(row));
      status.textContent = 'Geste à rapprocher côté serveur · ' + prepared.id;
      if (prepared.proof && prepared.role === state.role && prepared.market === (row.market || state.market)) {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.textContent = 'Relire la preuve du signal';
        retry.addEventListener('click', async () => {
          const key = journalKey(prepared.actor, prepared.ref);
          retry.disabled = true;
          try {
            await window.navigator.locks.request(key, { ifAvailable: true }, async lock => {
              const serialized = JSON.stringify(prepared);
              if (!lock || storage().getItem(key) !== serialized) return;
              const result = await window.V43ActionAdapter.verifySignal(fetchJson, prepared.proof);
              if (result !== 'confirmed' || storage().getItem(key) !== serialized) {
                status.textContent = 'La preuve exacte reste indisponible.';
                return;
              }
              storage().removeItem(key);
              status.textContent = 'Preuve relue. Fermez puis rouvrez le signal.';
            });
          } finally { retry.disabled = false; }
        });
        form.append(retry);
      }
    }
    const close = document.createElement('button');
    close.autofocus = true;
    close.type = 'button';
    close.className = 'km-signal-close';
    close.textContent = 'Fermer';
    close.addEventListener('click', () => dialog.close());
    const buttons = Object.entries(labels).filter(([action]) => !pending(row) && row.actions.includes(action) && (!state.agent || action !== 'resolve')).map(([action, label]) => {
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
      const market = row.market || state.market;
      const role = state.role;
      const attemptKey = journalKey(actor, row.ref);
      let feedback, verification = 'uncertain';
      try {
        await window.navigator.locks.request(attemptKey, { ifAvailable: true }, async lock => {
          if (!lock || pending(row)) throw Error('Une opération reste à vérifier côté serveur.');
          const me = await identity();
          if (!actor || me.id !== actor || me.role !== role) throw Error('Acteur modifié.');
          const body = action === 'resolve' ? { note: note.value.trim() } : action === 'snooze' ? { hours: 24 } : {};
          const endpoint = state.agent ? '/api/agent/action-center/' : '/api/admin/action-center/market/' + encodeURIComponent(market) + '/signals/';
          const preparation = { id: window.crypto.randomUUID(), actor, role, market, ref: row.ref, action };
          const serialized = JSON.stringify(preparation);
          storage().setItem(attemptKey, serialized);
          const response = await fetch(endpoint + encodeURIComponent(row.ref) + '/' + action, {
            method: 'POST', credentials: 'same-origin',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json',
              'X-Action-Actor': actor, 'X-Action-Operation': preparation.id },
            body: JSON.stringify(body),
          });
          const payload = await response.json();
          const receipt = state.agent ? { ok: response.ok, result: payload, error: payload.error } : payload;
          if (!response.ok) throw Error(receipt.error || 'Action refusée.');
          const result = receipt.result;
          if (receipt.ok !== true || response.headers.get('X-Action-Operation') !== preparation.id
            || result?.signal_ref !== row.ref || result.status !== expectedStatus[action]
            || (action === 'resolve' && result.resolution_note !== body.note)
            || (action === 'snooze' && Date.parse(result.snoozed_until) - Date.parse(result.updated_at) !== body.hours * 3600000)) throw Error('Accusé divergent.');
          feedback = 'Accusé de réception reçu.';
          const proof = { market, ref: row.ref, expected: expectedStatus[action], role, actor,
            receiptVersion: result.updated_at, snoozedUntil: result.snoozed_until };
          if (storage().getItem(attemptKey) !== serialized) throw Error('Préparation modifiée.');
          const acknowledged = JSON.stringify({ ...preparation, proof });
          storage().setItem(attemptKey, acknowledged);
          verification = await window.V43ActionAdapter.verifySignal(fetchJson, proof);
          if (verification === 'confirmed' && storage().getItem(attemptKey) === acknowledged) storage().removeItem(attemptKey);
        });
      } catch (error) {
        feedback = error.message + ' L’état observé ne permet pas d’attribuer le changement à cette demande.';
      }
      const outcomes = {
        confirmed: 'État relu : ' + window.V43ActionReader.STATUS[expectedStatus[action]] + '.',
        refused: 'Relecture refusée. État incertain.',
        different: 'Le signal relu est dans un autre état.',
        absent: 'Signal absent de la relecture. État incertain.',
        uncertain: 'Relecture non concluante.',
      };
      feedback = [feedback, outcomes[verification]].filter(Boolean).join(' ');
      try {
        state = await window.V43ActionAdapter.load(fetchJson, { market: state.market, severity: state.severity || '' });
        if (state.denied) denied();
        else {
          draw();

        }
      } catch {
        denied();
        feedback = (feedback ? feedback + ' ' : '') + 'Actualisation impossible.';
      } finally {
        status.textContent = feedback + (pending(row) ? ' Rapprochement serveur requis avant reprise.' : '');
        close.disabled = false;
        busy = false;
      }
    });
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      dialog.remove();
      const replacement = [...main.querySelectorAll('[data-v43-signal]')].find(el => el.dataset.v43Signal === row.ref);
      (trigger?.isConnected ? trigger : replacement || main.querySelector('.tabs button.on'))?.focus();
    }, { once: true });
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  }
  try {
    const requested = window.parent!==window&&typeof URLSearchParams!=='undefined' ? new URLSearchParams(location.search||'').get('v44_scope') : null;
    state = await window.V43ActionAdapter.load(fetchJson, /^(?:[A-Z]{2}|ALL)$/.test(requested||'')?{market:requested}:{});
    if (state.denied) { denied(); return; }
    draw();
    document.addEventListener('click', ev => {
      if (busy || document.querySelector('dialog[data-signal-dialog]')) return;
      const signal = ev.target.closest('[data-v43-signal]');
      if (signal && main.contains(signal)) {
        const ref = signal.dataset.v43Signal;
        const row = [...(state.active?.rows || []), ...(state.history?.rows || [])].find(item => item.ref === ref);
        if (row) {
          busy = true;
          const selectedState = state;
          void identity().then(me => {
            if (state !== selectedState || !signal.isConnected) return;
            actor = me?.id;
            openSignal(row, signal);
          }).catch(denied).finally(() => { busy = false; });
        }
        return;
      }
      const nav = ev.target.closest && ev.target.closest('[data-km-nav]');
      if (nav) { window.parent.postMessage({ type: 'km-v43-navigate', page: nav.getAttribute('data-km-nav') }, location.origin); return; }
      const t = ev.target.closest && ev.target.closest('[data-tab]');
      if (t && main.contains(t)) { tab = t.getAttribute('data-tab'); draw(); }
    });
    document.addEventListener('change', async ev => {
      if (busy || !ev.target || !['market', 'signal-severity'].includes(ev.target.id)) return;
      busy = true;
      try {
        const isMarket = ev.target.id === 'market';
        if (isMarket) tab = '';
        state = await window.V43ActionAdapter.load(fetchJson, {
          market: isMarket ? ev.target.value : state.market,
          severity: isMarket ? state.severity || '' : ev.target.value,
        });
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
