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
    let busy = false; // Verrou unique du poste, partagé par les formulaires et les boutons de maquette.
    // Gestes d'écriture : un envoi à la fois (bouton désactivé en vol), saisie conservée en cas de refus, message du serveur tel quel, relecture (GET) après 2xx, aucune mise à jour locale.
    document.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-w]');
      if (!b || b.disabled) return;
      const form = b.closest('[data-wform]'), kind = b.getAttribute('data-w'), W = window.V43RelayWriter, name = form.getAttribute('data-wform');
      const f = {}; form.querySelectorAll('[name]').forEach(i => { f[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
      const [mk, ref] = String(f.target || '').split('|');
      const out = b.nextElementSibling;
      if (busy) { out.textContent = 'Un envoi est déjà en cours.'; return; }
      if (state._relay?.canScan !== true) { out.textContent = 'Poste en consultation.'; return; }
      const factory = { receiveShipment: () => W.receiveShipment(mk, ref, f), receiveParcel: () => W.receiveParcel(mk, ref, f) };
      if (!Object.hasOwn(factory, kind)) return;
      const req = factory[kind]();
      busy = true; b.disabled = true; out.textContent = 'Envoi en cours…';
      try {
      const r = await W.run(fetch, req);
      if (!r.ok) { out.textContent = (r.code ? r.code + ' · ' : '') + r.message; b.disabled = false; return; }
      let msg = 'Enregistré par le serveur ; lecture rafraîchie.';
      try { const act = app.querySelector('.v43-nav .tab.active button'), fresh = await window.V43RelayAdapter.load(fetchJson); if (act && fresh.relayTab !== undefined) fresh.relayTab = act.dataset.id; Object.keys(state).forEach(k => delete state[k]); Object.assign(state, fresh); window.V43HubApi.refresh(); sync(); }
      catch (e) { msg = 'Enregistré par le serveur ; relecture impossible, actualisez la page.'; }
      await new Promise(r => setTimeout(r, 0)); // laisse le MutationObserver resynchroniser « Autres actions » avant d'y poser le message
      const again = document.querySelector('[data-wform="' + name + '"] [data-w="' + kind + '"]'); if (again && again.nextElementSibling) again.nextElementSibling.textContent = msg;
      } finally { busy = false; if (b.isConnected) b.disabled = false; }
    });
    // Gestes par les BOUTONS DE LA MAQUETTE (point d'appel unique : T24 de v43-hub-prune.js) : un bouton = un writer = une réponse serveur = une relecture ; un envoi à la fois ; refus tel quel, saisie conservée.
    // 24 « Confirmer l'encaissement » ; remise V35 : « Vérifier le code » = client-session/open (code lu dans le champ de la maquette, jamais affiché ni conservé), champ de scan « Valider » = un scan par article, « Confirmer la remise » = confirm, « Quitter la remise » = cancel (si une session serveur existe).
    // Session (identifiant, compteurs) = réponses serveur, en mémoire de page (relay-session.js) ; « Préparer la remise » = choix d'affichage sans écriture.
    const SES = window.V43RelaySession, W0 = () => window.V43RelayWriter;
    const reread = async () => { const act = app.querySelector('.v43-nav .tab.active button'), fresh = await window.V43RelayAdapter.load(fetchJson); if (act && fresh.relayTab !== undefined) fresh.relayTab = act.dataset.id; Object.keys(state).forEach(k => delete state[k]); Object.assign(state, fresh); window.V43HubApi.refresh(); sync(); };
    const val = (c, sel) => { const e = c.$(sel); return e && e.value != null ? String(e.value).trim() : ''; };
    const wipe = (c, sel) => { const e = c.$(sel); if (e) e.value = ''; };
    // La réponse du GET prévaut sur les compteurs d'une mutation ; aucun scan/confirm tant que sa lecture n'est pas rétablie.
    const readSession = async () => {
      const q = await W0().run(fetch, W0().sessionRead(SES.id()));
      if (!q.ok) {
        if ([401,403,404,410].includes(q.status)) SES.clear(); else SES.suspend();
        throw new Error((q.code ? q.code + ' · ' : '') + (q.message || 'Lecture de session impossible.'));
      }
      if (!q.data || q.data.sessionId !== SES.id() || !Array.isArray(q.data.orders)) {
        SES.suspend(); throw new Error('Réponse de session incohérente.');
      }
      if (q.data.status === 'OPEN') SES.restore(q.data.orders);
      else { SES.clear(); throw new Error('Session de retrait non ouverte : ' + String(q.data.status || 'état inconnu')); }
    };
    const GESTURES = {
      'v43-confirm-cash': (c, id) => {
        const o = ((state._relay && state._relay.orders) || []).find(x => x.ref === id), chk = c.$('#v43CashConfirmed');
        if (!o || !o.market) throw new Error('Commande absente de la lecture serveur.');
        if (!chk || !chk.checked) throw new Error('Confirmer que les espèces sont reçues et comptées.');
        return { req: W0().confirmCash(o.market, o.ref) };
      },
      'pickup-auth': (c) => { const code = val(c, '#pickupCode'); if (!code) throw new Error('Saisir le code de retrait du client.'); return { req: W0().sessionOpen({ credential: code }), done: (r, c2) => { SES.opened(r.data && r.data.sessionId, r.data && r.data.orders); wipe(c2, '#pickupCode'); } }; },
      'phone-submit': (c) => {
        if (!SES.authorized() || !SES.id()) throw new Error('Vérifier d’abord le code de retrait du client.');
        const code = val(c, '#phoneScan'); if (!code) throw new Error('Scanner ou saisir le code de l’article.');
        return { req: W0().sessionScan(SES.id(), { code }), done: (r, c2) => { SES.update(r.data && r.data.orders); wipe(c2, '#phoneScan'); } };
      },
      'pickup-finish': () => { if (!SES.id() || !SES.authorized()) throw new Error('Vérifier d’abord la session de retrait.'); if (!SES.scanned()) throw new Error('Scanner au moins un article avant confirmation.'); return { req: W0().sessionConfirm(SES.id()), done: () => SES.clear() }; },
    };
    window.V43HubGestures = {
      has: a => Object.prototype.hasOwnProperty.call(GESTURES, a) || a === 'pickup-open' || a === 'pickup-cancel',
      run: async (a, id, b, c) => {
        if (busy) return c.tell('Un envoi est déjà en cours.', true);
        if (state._relay?.canScan !== true) return c.tell('Poste en consultation.', true);
        if (a === 'pickup-open') { if (SES.active()) return c.tell('Une session est déjà active.', true); SES.prepare(id); c.render(); return; }
        if (a === 'pickup-cancel' && !SES.id()) { SES.clear(); c.render(); return; }
        if (a === 'pickup-auth' && SES.id()) {
          busy = true; if (b) b.disabled = true;
          wipe(c, '#pickupCode');
          try { await readSession(); await reread(); c.tell('Session relue par le serveur.'); }
          catch (e) { SES.suspend(); c.render(); c.tell(e.message, true); }
          finally { busy = false; if (b && b.isConnected) b.disabled = false; }
          return;
        }
        let g;
        try { g = a === 'pickup-cancel' ? { req: W0().sessionCancel(SES.id()), done: () => SES.clear() } : GESTURES[a](c, id); } catch (e) { return c.tell(e.message, true); }
        busy = true; if (b) b.disabled = true;
        try {
          const r = await W0().run(fetch, g.req);
          if (!r.ok) return c.tell((r.code ? r.code + ' · ' : '') + r.message, true);
          if (g.done) g.done(r, c);
          // Relecture serveur de la session (GET #5406) : les compteurs affichés sont ceux du serveur, jamais une liste gardée en local.
          try { if (SES.id()) await readSession(); }
          catch (e) { c.render(); return c.tell('Enregistré par le serveur ; session non relue. ' + e.message + (SES.id() ? ' Utilisez Vérifier le code sans saisir de nouveau code.' : ''), true); }
          try { await reread(); c.tell('Enregistré par le serveur ; lecture rafraîchie.'); }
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
