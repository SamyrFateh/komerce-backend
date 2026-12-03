/** Démarrage d'Expéditions & douane V43 : capacités serveur, lecture du marché (GET) ; gestes de transit (lot C) par V43ShippingWriter puis RELECTURE. Refus : message neutre, rien de simulé. */
(async function () {
  'use strict';
  const main = document.getElementById('main');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { main.innerHTML = '<section class="panel" data-v43-denied><h2>Expéditions & douane non disponibles</h2><p class="muted">Ce rôle ou ce marché n’a pas accès aux expéditions et à la douane.</p></section>'; };
  let state = null, tab = '', busy = false;
  const draw = () => window.V43ShippingViews.render(main, state, tab);
  try {
    state = await window.V43ShippingAdapter.load(fetchJson, {});
    if (state.denied) { denied(); return; }
    draw();
    document.addEventListener('click', ev => {
      const nav = ev.target.closest && ev.target.closest('[data-km-nav]');
      if (nav) { window.parent.postMessage({ type: 'km-v43-navigate', page: nav.getAttribute('data-km-nav') }, location.origin); return; }
      const t = ev.target.closest && ev.target.closest('[data-tab]');
      if (t && main.contains(t)) { tab = t.getAttribute('data-tab'); draw(); }
    });
    // Gestes de transit : un envoi à la fois (bouton désactivé en vol), saisie conservée en cas de refus, message du serveur tel quel, relecture après 2xx (aucune mise à jour locale).
    document.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-w]');
      if (!b || b.disabled) return;
      const form = b.closest('[data-wform]'), kind = b.getAttribute('data-w'), W = window.V43ShippingWriter, out = form.querySelector('[data-w-out]');
      const f = {}; form.querySelectorAll('[name]').forEach(i => { f[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
      const req = kind === 'boxScan' ? W.boxScan(state.market, f.reference, f) : kind === 'transition' ? W.transition(state.market, f.reference, f) : W.confirmTransit(state.market, f.reference, f);
      b.disabled = true; out.textContent = 'Envoi en cours…';
      const r = await W.run(fetch, req);
      let msg = (r.code ? r.code + ' · ' : '') + (r.message || '');
      if (r.ok) {
        try { state = await window.V43ShippingAdapter.load(fetchJson, { market: state.market }); draw(); msg = 'Enregistré par le serveur ; lecture rafraîchie.'; }
        catch (e) { msg = 'Enregistré par le serveur ; relecture impossible, actualisez la page.'; }
        const again = document.querySelector('[data-wform="' + kind + '"] [data-w-out]'); if (again) again.textContent = msg; return;
      }
      out.textContent = msg; b.disabled = false;
    });
    document.addEventListener('change', async ev => {
      if (busy || !ev.target || ev.target.id !== 'market') return;
      busy = true;
      try {
        tab = '';
        state = await window.V43ShippingAdapter.load(fetchJson, { market: ev.target.value });
        if (state.denied) { denied(); return; }
        draw();
      } catch (e) { denied(); } finally { busy = false; }
    });
    window.parent.postMessage({ type: 'km-v43-shipping-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures des expéditions ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-shipping', err);
  }
})();
