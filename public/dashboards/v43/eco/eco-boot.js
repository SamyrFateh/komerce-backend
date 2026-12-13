/** Démarrage de Prix & économie V43 (lectures seules) : capacités serveur, lecture du périmètre et de la période, puis rendu. Refus : message neutre, rien de simulé. */
(async function () {
  'use strict';
  const main = document.querySelector('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { main.innerHTML = '<section class="panel" data-v43-denied><h2>Prix & économie non disponible</h2><p class="muted">Ce rôle ou ce périmètre n’a pas accès aux lectures économiques.</p></section>'; };
  let tab = 'Vue d’ensemble', state = null, periods = [];
  const ui = { ruleCenter: 'LOG', center: null, family: null, post: null, rail: 'Tous', ship: null, range: 'mois', over: false }; // état d'affichage seul (navigation), aucune donnée métier
  async function refresh(scope, period) {
    state = await window.V43EcoAdapter.load(fetchJson, { scope, period });
    if (state.denied) { denied(); return; }
    periods = state.periods;
    document.getElementById('period').innerHTML = periods.map(p => '<option value="' + p + '"' + (p === state.period ? ' selected' : '') + '>' + p.slice(0, 7) + '</option>').join('');
    state.billing = tab === 'Refacturation marchés' ? await window.V43EcoAdapter.loadBilling(fetchJson, state) : {};
    window.V43EcoViews.render(document, state, tab, ui);
    mountRm();
  }
  /** RM06 : gestes du responsable de marché, offerts selon les capabilities détenues sur le marché courant. */
  function mountRm() {
    const A = window.V43EcoPricingActions; if (!A || !state || state.denied) return;
    let host = document.getElementById('rm-pricing-actions');
    if (!host) { host = document.createElement('div'); host.id = 'rm-pricing-actions'; document.body.appendChild(host); }
    A.mount({ host, fetchFn: fetch.bind(window), caps: state.caps, market: state.scope }).catch(e => console.error('v44-rm06', e));
  }
  try {
    await refresh();
    if (state.denied) return;
    document.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-act]');
      if (!b || !state || state.denied) return;
      const raw = b.getAttribute('data-act'), k = raw.indexOf(':'), act = k < 0 ? raw : raw.slice(0, k), val = k < 0 ? '' : raw.slice(k + 1);
      if (act === 'tab') { tab = val; ui.ship = null; if (tab === 'Refacturation marchés') state.billing = await window.V43EcoAdapter.loadBilling(fetchJson, state).catch(() => ({})); }
      else if (act === 'rulecenter') ui.ruleCenter = val;
      else if (act === 'rail') { ui.rail = val; ui.ship = null; }
      else if (act === 'ship') ui.ship = val;
      else if (act === 'backship') ui.ship = null;
      else if (act === 'center') { ui.center = val; ui.family = ui.post = null; }
      else if (act === 'family') { ui.family = val; ui.post = null; }
      else if (act === 'post') ui.post = val;
      else if (act === 'backcenter') ui.center = ui.family = ui.post = null;
      else if (act === 'backpost') ui.post = null;
      else if (act === 'over') ui.over = !ui.over;
      else if (act === 'range') ui.range = val;
      else return;
      window.V43EcoViews.render(document, state, tab, ui);
    });
    document.getElementById('scope').addEventListener('change', e => refresh(e.target.value, state.period).catch(() => denied()));
    document.getElementById('period').addEventListener('change', e => refresh(state.scope, e.target.value).catch(() => denied()));
    window.parent.postMessage({ type: 'km-v43-eco-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures économiques ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-eco', err);
  }
})();
