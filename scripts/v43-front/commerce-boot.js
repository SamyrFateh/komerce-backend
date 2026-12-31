/** Démarrage de Commerce V43 (lectures seules) : capacités serveur, lecture du marché et de la période (GET). Refus : message neutre, rien de simulé. Contexte de marché et de période du shell en mode intégré. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchJson = async (url, signal) => {
    const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store', signal, headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  // Plusieurs marchés, aucun choisi : proposer le marché plutôt qu'annoncer un refus.
  const denied = () => {
    main.innerHTML = '<section class="panel" data-v43-denied><h2>Commerce non disponible</h2><p class="muted">Ce rôle ou ce marché n’a pas accès au commerce.</p></section>';
    let select = null; try { select = window.parent !== window ? window.parent.document?.getElementById('market') : null; } catch (e) { select = null; }
    const codes = select && (!select.value || select.value === 'ALL') ? [...(select.options || [])].filter(o => /^[A-Z]{2}$/.test(o.value)) : [];
    if (codes.length < 2) return;
    main.innerHTML = '<section class="panel" data-v43-choose-market><h2>Ventes</h2><p class="muted">Choisissez un marché.</p><div class="v43-market-choice">' + codes.map(o => '<button type="button" data-code="' + o.value + '">' + o.textContent.trim().replace(/[&<>"]/g, '') + '</button>').join('') + '</div></section>';
    main.querySelectorAll('[data-code]').forEach(b => b.addEventListener('click', () => { select.value = b.dataset.code; select.dispatchEvent(new window.parent.Event('change', { bubbles: true })); }));
  };
  const embedded = window.parent !== window;
  let state = null, requested = null, sequence = 0, controller = null, hasRead = false, reading = false, lastContext = null;
  const loading = () => {
    state = null;
    delete main.dataset.compactMarket;
    main.innerHTML = '<section class="panel" role="status">Lecture du commerce…</section>';
    const slot = document.getElementById('other-actions');
    if (slot) slot.innerHTML = '';
  };
  // Explicit readback uses the same adapter and context. It never writes,
  // changes scope, or turns duplicate shell messages into extra API calls.
  function refreshControl() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'link';
    button.dataset.kpiRefresh = '';
    button.textContent = 'Actualiser les données';
    const heading = main.querySelector('.heading, .km-compact-hero');
    (heading || main).append(button);
  }
  async function reload(market, period, { refresh = false } = {}) {
    const key = JSON.stringify([market || '', period || '30 jours']);
    if (refresh ? reading : requested === key) return;
    requested = key;
    lastContext = { market, period };
    reading = true;
    const run = ++sequence;
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    loading();
    try {
      const next = await window.V43CommerceAdapter.load(url => fetchJson(url, signal), { market, period });
      if (run !== sequence) return;
      if (next.denied) { denied(); return; }
      state = next;
      main.dataset.compactMarket = state.market;
      window.V43CommerceViews.render(main, state);
      hasRead = true;
      refreshControl();
    } catch (err) {
      if (run !== sequence) return;
      requested = null;
      if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
      // Le shell connaît le marqueur d'indisponibilité après relecture. Le libellé reste distinct d'un refus d'autorisation (401/403).
      main.innerHTML = '<section class="panel" data-v43-read-error' + (hasRead ? ' data-v43-denied' : '') + '><h2>Lecture impossible</h2><p class="muted">Les lectures du commerce ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
      refreshControl();
      console.error('v43-commerce', err);
    } finally {
      if (run === sequence) reading = false;
    }
  }
  document.addEventListener('click', ev => {
    const refresh = ev.target.closest && ev.target.closest('[data-kpi-refresh]');
    if (refresh && main.contains(refresh) && lastContext && !reading) {
      void reload(lastContext.market, lastContext.period, { refresh: true });
      return;
    }
    if (!state) return;
    const nav = ev.target.closest && ev.target.closest('[data-km-nav]');
    if (nav && embedded) window.parent.postMessage({ type: 'km-v43-navigate', page: nav.getAttribute('data-km-nav') }, location.origin);
  });
  document.addEventListener('change', ev => {
    if (!state || !ev.target || ev.target.id !== 'market') return;
    const market = ev.target.value;
    if (embedded) {
      window.parent.postMessage({ type: 'km-v43-compact-action', action: 'market', value: market }, location.origin);
    } else {
      void reload(market, state.period);
    }
  });
  // Un seul contexte d'affichage : celui du shell. Les capacités et le GET métier restent contrôlés par le serveur.
  if (embedded) {
    window.addEventListener('message', ev => {
      if (ev.origin !== location.origin || ev.source !== window.parent || ev.data?.type !== 'km-v43-compact-context') return;
      const code = ev.data.market?.value || /^Marché ([A-Z]{2})$/.exec(ev.data.label || '')?.[1];
      if (code && code !== 'ALL' && !/^[A-Z]{2}$/.test(code)) return;
      void reload(code, ev.data.period?.value || '30 jours');
    });
    loading();
    window.parent.postMessage({ type: 'km-v43-compact-ready' }, location.origin);
  } else {
    await reload(undefined, '30 jours');
  }
})();
