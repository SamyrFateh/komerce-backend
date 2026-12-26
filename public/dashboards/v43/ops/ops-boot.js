/** Démarrage de Supervision des opérations V43 (lectures seules) : capacités serveur, lecture du marché, détail à la demande (GET). Refus : message neutre, rien de simulé. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { main.innerHTML = '<section class="panel" data-v43-denied><h2>Supervision non disponible</h2><p class="muted">Ce rôle ou ce marché n’a pas accès à la supervision des opérations.</p></section>'; };
  let state = null, filter = { phase: null, health: null }, busy = false, groupView = false;
  const draw = () => {
    main.dataset.compactMarket = state.market;
    window.V43OpsViews.render(main, state, filter);
    if (groupView && state.market !== 'ALL') {
      const note = document.createElement('p');
      note.className = 'note'; note.dataset.scopeNote = '';
      note.textContent = 'Cet écran se lit pays par pays, sans total groupe. Pays affiché : ' + state.market + '. Changez de pays en haut de l’écran.';
      main.prepend(note);
    }
    if(window.parent!==window&&state.scopes?.includes(state.market))window.parent.postMessage({type:'km-v43-ops-market',market:state.market},location.origin);
  };
  try {
    const requested=window.parent!==window&&typeof URLSearchParams!=='undefined'?new URLSearchParams(location.search||'').get('v44_scope'):null;
    groupView = requested === 'ALL';
    state = await window.V43OpsAdapter.load(fetchJson, /^[A-Z]{2}$/.test(requested||'')?{market:requested}:{});
    if (state.denied) { denied(); return; }
    draw();
    document.addEventListener('click', async ev => {
      if (busy || !state || state.denied) return;
      const order=ev.target.closest?.('[data-ops-order-ref]');
      if(order){
        const reference=order.dataset.opsOrderRef;
        if(main.contains(order)&&window.parent!==window&&window.V43OpsViews.canOpenOrder(state,reference))
          window.parent.postMessage({type:'km-v43-order-open',reference,orderMarket:state.market},location.origin);
        return;
      }
      const nav = ev.target.closest && ev.target.closest('[data-km-nav]');
      if (nav) { window.parent.postMessage({ type: 'km-v43-navigate', page: nav.getAttribute('data-km-nav') }, location.origin); return; }
      const sel = ev.target.closest && ev.target.closest('[data-ops-phase]');
      if (!sel) return;
      const phase = sel.getAttribute('data-ops-phase') || null, health = sel.getAttribute('data-ops-health') || null;
      busy = true;
      try {
        filter = { phase, health };
        if (phase || health) {
          const { E, ref } = window.V43OpsViews.instance(state, { phase: null, health: null });
          const keys = phase ? [phase] : ref.phases().map(p => p[0]).filter(k => p_has(ref, k) && typeof E.count(k, health) === 'number' && E.count(k, health) > 0);
          state = await window.V43OpsAdapter.loadDrill(fetchJson, state, phase, health, keys);
        } else state = { ...state, drill: null };
        draw();
      } catch {
        state={...state,drill:{phase,health,rows:[],total:null}};
        draw();
      } finally { busy = false; }
    });
    document.addEventListener('change', async ev => {
      if (busy || !ev.target || ev.target.id !== 'market') return;
      busy = true;
      try {
        filter = { phase: null, health: null };
        groupView = false;
        state = await window.V43OpsAdapter.load(fetchJson, { market: ev.target.value });
        if (state.denied) { denied(); return; }
        draw();
      } catch (e) { denied(); } finally { busy = false; }
    });
    window.parent.postMessage({ type: 'km-v43-ops-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures de supervision ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-ops', err);
  }
  function p_has(ref, k) { return ref.phases().some(p => p[0] === k && p[2].length > 0); }
})();
