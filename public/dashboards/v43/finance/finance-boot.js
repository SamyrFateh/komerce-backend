/** Démarrage de Finance & comptabilité V43 (lectures et composant B4 partagé) : capacités serveur, lecture du marché, onglets à la demande. Refus : message neutre, rien de simulé. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  // Plusieurs marchés, aucun choisi : proposer le marché plutôt qu'annoncer un refus.
  const denied = () => {
    main.innerHTML = '<section class="panel" data-v43-denied><h2>Finance non disponible</h2><p class="muted">Ce rôle ou ce marché n’a pas accès aux lectures financières.</p></section>';
    let select = null; try { select = window.parent !== window ? window.parent.document?.getElementById('market') : null; } catch (e) { select = null; }
    const codes = select && (!select.value || select.value === 'ALL') ? [...(select.options || [])].filter(o => /^[A-Z]{2}$/.test(o.value)) : [];
    if (codes.length < 2) return;
    main.innerHTML = '<section class="panel" data-v43-choose-market><h2>Finance</h2><p class="muted">Choisissez un marché.</p><div class="v43-market-choice">' + codes.map(o => '<button type="button" data-code="' + o.value + '">' + o.textContent.trim().replace(/[&<>"]/g, '') + '</button>').join('') + '</div></section>';
    main.querySelectorAll('[data-code]').forEach(b => b.addEventListener('click', () => { select.value = b.dataset.code; select.dispatchEvent(new window.parent.Event('change', { bubbles: true })); }));
  };
  let tab = 'Synthèse', state = null, busy = false, posting = false, legacyLoading = false;
  let pspMonth = new Date().toISOString().slice(0, 7);
  window.KomerceV44FinanceCanLeave=()=>!busy&&!posting&&!legacyLoading;
  // The historical factories render with V43 classes and do not inject styles.
  // Mount only into the explicitly opened local panel.
  const legacyScripts = new Map();
  function loadLegacy(panel, url) {
    if (!legacyScripts.has(url)) {
      const promise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = url;
        script.onload = resolve;
        script.onerror = () => { script.remove(); reject(Error('Contrôleur indisponible')); };
        panel.appendChild(script);
      });
      legacyScripts.set(url, promise);
      promise.catch(() => legacyScripts.delete(url));
    }
    return legacyScripts.get(url);
  }
  function mountLegacyPanel(host, url, mount, failure) {
    const panel = host?.closest('details[data-v43-finance-legacy]');
    if (!panel) return;
    let mounted = false, loading = false;
    const open = async () => {
      if (!panel.open || mounted || loading || !host.isConnected || legacyLoading) return;
      loading = true; legacyLoading = true;
      try {
        await loadLegacy(panel, url);
        if (!host.isConnected) return;
        await mount();
        mounted = true;
      } catch {
        if (host.isConnected) host.textContent = failure;
      } finally { loading = false; legacyLoading = false; }
    };
    panel.addEventListener('toggle', open);
    if(panel.open)void open();
    // Closing a panel must not cancel an in-flight write or its readback.
  }
  const draw = () => {
    main.dataset.compactMarket = state.market;
    window.V43FinanceViews.render(main, state, tab, pspMonth);
    if(window.parent!==window&&state.scopes?.includes(state.market))window.parent.postMessage({type:'km-v43-finance-market',market:state.market},location.origin);
    // RM07 : la politique de caisse a sa rubrique, au lieu d'un formulaire répété sous chaque onglet.
    if (tab === 'Politique de caisse') {
      const host = main.querySelector('#rm-cash-policy');
      if (host && window.V44CashPolicyActions) window.V44CashPolicyActions.mount({ host, fetchFn: fetch.bind(window), caps: state.caps, market: state.market }).catch(() => { host.textContent = 'Politique de caisse non disponible.'; });
      return;
    }
    if (tab === 'Contre-écritures de garde') {
      const host=main.querySelector('#v43-custody-reversal-actions'),actions=window.V43CustodyReversalActions;
      if(host && actions?.eligible(state)) {
        try {
          void actions.mount({root:host,document,fetch,state,storage:window.localStorage,locks:window.navigator.locks,
            uuid:()=>window.crypto.randomUUID(),confirm:window.confirm.bind(window),onBusyChange:value=>{posting=value;}}).catch(()=>{
              if(host.isConnected)host.textContent='Contre-écritures non disponibles ou accès refusé.';
            });
        } catch { host.textContent='Reprise persistante indisponible.'; }
      }
      return;
    }
    if (tab === 'Gérer les règlements marché') {
      const host=main.querySelector('#v43-market-settlement-actions'),actions=window.V43MarketSettlementActions;
      if(host && actions?.eligible(state)) {
        try {
          void actions.mount({root:host,document,fetch,state,storage:window.localStorage,locks:window.navigator.locks,
            uuid:()=>window.crypto.randomUUID(),confirm:window.confirm.bind(window),onBusyChange:value=>{posting=value;}}).catch(()=>{
              if(host.isConnected)host.textContent='Règlements non disponibles ou accès refusé.';
            });
        } catch { host.textContent='Reprise persistante indisponible.'; }
      }
      return;
    }
    if(tab==='Gérer les remboursements'||state.market==='ALL'){
      const host=main.querySelector('#v43-refund-actions'),controller=window.KomerceRefundDesk;
      if(host&&controller&&window.V43FinanceViews.refundEligible(state)){
        void controller.mount({root:host,document,fetch,expectedRole:state.role,onBusyChange:v=>{posting=v;}}).catch(()=>{
          if(host.isConnected)host.textContent='Opérations de remboursement indisponibles.';
        });
      }
      return;
    }
    if (tab === 'Gérer les factures Hub') {
      const host=main.querySelector('#v43-hub-invoice-actions'),actions=window.V43FinanceInvoiceActions;
      if(host && actions?.eligible(state))void actions.mount({root:host,document,fetch,state,
        storage:window.localStorage,locks:window.navigator.locks,uuidFactory:()=>window.crypto.randomUUID(),
        confirm:window.confirm.bind(window),onBusyChange:value=>{posting=value;}}).catch(()=>{
          if(host.isConnected)host.textContent='Factures Hub non disponibles ou accès refusé.';
        });
      return;
    }
    if ((tab === 'Gérer les remises' || tab === 'Garde cash' && state.role === 'agent_relais') && state.workspace && state.market !== 'ALL') {
      const host=main.querySelector('#v43-custody-actions');
      const market = state.market;
      mountLegacyPanel(host, '/dashboards/canonical/js/finance-accounting-workspace.js', async () => {
        const mount=window.KomerceCanonicalFinanceAccountingWorkspace?.mountCustodyActions;
        if (!mount) throw Error('Contrôleur de garde indisponible');
        await mount({root:host,document,fetch,marketCode:market,
          confirm:window.confirm.bind(window),
          onCentralDecision:()=>{if(!posting&&!busy&&!legacyLoading){tab='Contre-écritures de garde';draw();}},
          recoveryOptions:{storage:window.localStorage,locks:window.navigator.locks,uuid:()=>window.crypto.randomUUID()},
          onBusyChange:value=>{posting=value;}});
      }, 'Garde non disponible ou accès refusé.');
      return;
    }
    if (tab !== 'À valider' || state.role !== 'finance' || state.caps?.financePosting !== true) return;
    const host = main.querySelector('#v43-supplier-payments');
    if (!host) return;
    mountLegacyPanel(host, '/dashboards/canonical/js/finance-journal-workspace.js', async () => {
      const mount = window.KomerceCanonicalFinanceJournalWorkspace?.mountSupplierPayments;
      if (!mount) throw Error('File Finance indisponible');
      await mount({ root: host, document, fetch, user: { role: state.role }, variant: 'v43',
        postLayout: new URLSearchParams(location.search).get('v44_shell') === '1',
        recoveryOptions:{storage:window.localStorage,locks:window.navigator.locks,uuid:()=>window.crypto.randomUUID(),confirm:window.confirm.bind(window)},
        onBusyChange: value => { posting = value; } });
    }, 'Lecture de la file Finance impossible.');
  };
  async function loadCurrent(page = 1) {
    try {
      state = await window.V43FinanceAdapter.loadTab(fetchJson, state, tab, ['PSP', 'Détail PSP'].includes(tab) ? new Date(pspMonth + '-01T00:00:00Z') : undefined, { page });
    } catch (e) {
      // Ne jamais présenter la page ou le mois précédent comme la nouvelle lecture.
      if (['PSP', 'Détail PSP'].includes(tab)) {
        const data = { ...state.data, psp: null };
        state = { ...window.V43FinanceAdapter.build({ caps: state.caps, market: state.market, data }), caps: state.caps, data };
      }
    }
  }
  try {
    const requested=window.parent!==window&&typeof URLSearchParams!=='undefined'?new URLSearchParams(location.search||'').get('v44_scope'):null;
    state = await window.V43FinanceAdapter.load(fetchJson, /^(?:[A-Z]{2}|ALL)$/.test(requested||'')?{market:requested}:{});
    if (state.denied) { denied(); return; }
    if (state.role === 'finance' && state.caps?.financePosting === true) tab = 'À valider';
    if (state.role === 'agent_relais' && typeof location !== 'undefined' && new URLSearchParams(location.search).get('v44_shell') === '1') {
      tab = 'Garde cash';
      await loadCurrent();
    }
    draw();
    document.addEventListener('click', async ev => {
      if (busy || posting || legacyLoading || !state || state.denied) return;
      const order=ev.target.closest?.('[data-finance-order-ref]');
      if(order){
        const reference=order.dataset.financeOrderRef;
        if(main.contains(order)&&window.parent!==window&&window.V43FinanceViews.canOpenOrder(state,reference))
          window.parent.postMessage({type:'km-v43-order-open',reference,orderMarket:state.market},location.origin);
        return;
      }
      const nav = ev.target.closest && ev.target.closest('[data-km-nav]');
      if (nav) { window.parent.postMessage({ type: 'km-v43-navigate', page: nav.getAttribute('data-km-nav') }, location.origin); return; }
      const metric = ev.target.closest && ev.target.closest('[data-km-metric]');
      const b = metric ? (state.rights && state.rights.journal ? { getAttribute: () => 'Journal & pièces' } : null) : ev.target.closest && ev.target.closest('[data-tab]');
      const p = ev.target.closest && ev.target.closest('[data-psp-page]');
      if (!b && !p) return;
      if (p && (!['PSP', 'Détail PSP'].includes(tab) || !state.rights.central || p.disabled || !state.psp)) return;
      busy = true;
      try {
        if (b) { tab = b.getAttribute('data-tab'); await loadCurrent(); }
        else { const page = Number(p.getAttribute('data-psp-page')); if (Number.isSafeInteger(page) && page >= 1 && page <= state.psp.totalPages) await loadCurrent(page); }
        draw();
      } finally { busy = false; }
    });
    document.addEventListener('change', async ev => {
      if (!ev.target) return;
      if (busy || posting || legacyLoading) { if(ev.target.id==='market')ev.target.value=state.market; return; }
      if (ev.target.id === 'psp-month') {
        const m = ev.target.value;
        if (!['PSP', 'Détail PSP'].includes(tab) || !state.rights.central || !/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return;
        busy = true;
        try { pspMonth = m; await loadCurrent(1); draw(); } finally { busy = false; }
        return;
      }
      if (ev.target.id !== 'market') return;
      busy = true;
      try {
        state = await window.V43FinanceAdapter.load(fetchJson, { market: ev.target.value });
        if (state.denied) { denied(); return; }
        await loadCurrent(1);
        draw();
      } catch (e) { denied(); } finally { busy = false; }
    });
    window.parent.postMessage({ type: 'km-v43-finance-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures financières ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-finance', err);
  }
})();
