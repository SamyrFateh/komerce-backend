/** Démarrage du Comptoir Relais V43 : capacités et lectures serveur, rendu de la maquette ; gestes (lot C) par V43RelayWriter puis RELECTURE complète. Refus ou échec : message neutre, aucune donnée de remplacement. */
(async function () {
  'use strict';
  const app = document.getElementById('app');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { app.innerHTML = '<section class="card"><h2>Poste non disponible</h2><p class="muted">Ce rôle ou cette affectation n’a pas accès au Comptoir Relais.</p></section>'; };
  try {
    const state = await window.V43RelayAdapter.load(fetchJson);
    if (state.denied) { denied(); return; }
    // Consultation d'un scan (lecture pure) : capturée avant le moteur de la maquette, aucune écriture, résultat affiché sans être conservé.
    document.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-do="v43-lookup"]');
      if (!b) return;
      ev.stopImmediatePropagation(); ev.preventDefault();
      const val = id => (document.getElementById(id) || {}).value || '';
      const out = document.getElementById('v43LookupOut');
      let r;
      try { r = await window.V43RelayAdapter.lookup(fetchJson, state._relay, val('v43LookupKind'), { market: val('v43LookupMarket'), code: val('v43LookupCode'), shipment: val('v43LookupShip') }); } catch (e) { r = { unavailable: true }; }
      if (out) out.innerHTML = window.V43RelayViews.lookupOut(r);
    }, true);
    // « Autres actions » : hors #app (pixel du corps extrait intact), resynchronisé après chaque rendu du moteur selon l'onglet actif.
    const other = document.getElementById('other-actions');
    const sync = () => { const b = app.querySelector('.v43-nav .tab.active button'), k = b && b.dataset.id; other.innerHTML = k === 'tri' || k === 'pickup' ? window.V43RelayViews.other(k, state._relay) : ''; };
    // Gestes d'écriture : un envoi à la fois (bouton désactivé en vol), saisie conservée en cas de refus, message du serveur tel quel, relecture (GET) après 2xx, aucune mise à jour locale.
    let sessionId = null;
    document.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-w]');
      if (!b || b.disabled) return;
      const form = b.closest('[data-wform]'), kind = b.getAttribute('data-w'), W = window.V43RelayWriter, name = form.getAttribute('data-wform');
      const f = {}; form.querySelectorAll('[name]').forEach(i => { f[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
      const [mk, ref] = String(f.target || '').split('|');
      const out = b.nextElementSibling;
      const req = { receiveShipment: () => W.receiveShipment(mk, ref, f), receiveParcel: () => W.receiveParcel(mk, ref, f), sessionOpen: () => W.sessionOpen(f), sessionScan: () => W.sessionScan(sessionId, f),
        sessionConfirm: () => W.sessionConfirm(sessionId) }[kind]();
      b.disabled = true; out.textContent = 'Envoi en cours…';
      const r = await W.run(fetch, req);
      if (!r.ok) { out.textContent = (r.code ? r.code + ' · ' : '') + r.message; b.disabled = false; return; }
      if (kind === 'sessionOpen') sessionId = r.data && r.data.sessionId;
      if (kind === 'sessionConfirm') sessionId = null;
      let msg = 'Enregistré par le serveur ; lecture rafraîchie.';
      try { const act = app.querySelector('.v43-nav .tab.active button'), fresh = await window.V43RelayAdapter.load(fetchJson); if (act && fresh.relayTab !== undefined) fresh.relayTab = act.dataset.id; Object.keys(state).forEach(k => delete state[k]); Object.assign(state, fresh); window.V43HubApi.refresh(); sync(); }
      catch (e) { msg = 'Enregistré par le serveur ; relecture impossible, actualisez la page.'; }
      await new Promise(r => setTimeout(r, 0)); // laisse le MutationObserver resynchroniser « Autres actions » avant d'y poser le message
      const again = document.querySelector('[data-wform="' + name + '"] [data-w="' + kind + '"]'); if (again && again.nextElementSibling) again.nextElementSibling.textContent = msg;
    });
    // 24 « Confirmer l'encaissement » (bouton de la maquette `v43-confirm-cash`, case « Espèces reçues et comptées ») = POST …/orders/:ref/confirm-cash {} ; un clic = un writer = une réponse = une relecture. Point d'appel unique : T24 de v43-hub-prune.js.
    let busy = false;
    window.V43HubGestures = {
      has: a => a === 'v43-confirm-cash',
      run: async (a, id, b, c) => {
        const o = ((state._relay && state._relay.orders) || []).find(x => x.ref === id);
        const chk = c.$('#v43CashConfirmed');
        if (!o || !o.market) return c.tell('Commande absente de la lecture serveur.', true);
        if (!chk || !chk.checked) return c.tell('Confirmer que les espèces sont reçues et comptées.', true);
        if (busy) return c.tell('Un envoi est déjà en cours.', true);
        busy = true; if (b) b.disabled = true;
        try {
          const r = await window.V43RelayWriter.run(fetch, window.V43RelayWriter.confirmCash(o.market, o.ref));
          if (!r.ok) return c.tell((r.code ? r.code + ' · ' : '') + r.message, true);
          try { const act = app.querySelector('.v43-nav .tab.active button'), fresh = await window.V43RelayAdapter.load(fetchJson); if (act && fresh.relayTab !== undefined) fresh.relayTab = act.dataset.id; Object.keys(state).forEach(k => delete state[k]); Object.assign(state, fresh); window.V43HubApi.refresh(); sync(); c.tell('Enregistré par le serveur ; lecture rafraîchie.'); }
          catch (e) { c.tell('Enregistré par le serveur ; relecture impossible, actualisez la page.', true); }
        } finally { busy = false; if (b && b.isConnected) b.disabled = false; }
      },
    };
    new MutationObserver(sync).observe(app, { childList: true });
    window.V43HubRender(state);
    sync();
    window.parent.postMessage({ type: 'km-v43-relay-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    app.innerHTML = '<section class="card"><h2>Lecture impossible</h2><p class="muted">Les données du Comptoir Relais ne sont pas disponibles pour le moment.</p></section>';
    console.error('v43-relay', err);
  }
})();
