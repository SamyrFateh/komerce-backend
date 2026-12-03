/** Démarrage du module Hub V43 : session et lectures sur le serveur, rendu de la maquette ; gestes (lot C) par V43HubWriter puis RELECTURE complète. Refus ou échec : message neutre, aucune donnée de remplacement. */
(async function () {
  'use strict';
  const app = document.getElementById('app');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  try {
    const state = await window.V43HubAdapter.load(fetchJson);
    if (state.denied) { app.innerHTML = '<section class="card"><h2>Poste non disponible</h2><p class="muted">Ce rôle n’a pas accès au Hub.</p></section>'; return; }
    // Gestes d'écriture : un envoi à la fois (bouton désactivé en vol), saisie conservée en cas de refus, message du serveur tel quel, relecture (GET) après 2xx, aucune mise à jour locale.
    const other = document.getElementById('other-actions');
    const paint = () => { other.innerHTML = window.V43HubViews.gestures(state._hub); };
    const W = window.V43HubWriter;
    const split = v => String(v || '').split('|');
    // Les listes capturées par le moteur au démarrage sont resynchronisées en place (même référence).
    const inPlace = (a, b) => { if (Array.isArray(a) && Array.isArray(b)) { a.length = 0; a.push(...b); return a; } if (a && b && typeof a === 'object' && typeof b === 'object') { Object.keys(a).forEach(k => delete a[k]); Object.assign(a, b); return a; } return b; };
    const reread = async () => {
      const fresh = await window.V43HubAdapter.load(fetchJson);
      if (fresh.denied) throw new Error('denied');
      fresh._product = inPlace(state._product, fresh._product);
      if (state._upstream && fresh._upstream) { fresh._upstream.orders = inPlace(state._upstream.orders, fresh._upstream.orders); fresh._upstream.details = inPlace(state._upstream.details, fresh._upstream.details); }
      Object.keys(state).forEach(k => delete state[k]); Object.assign(state, fresh);
      window.V43HubApi.refresh(); paint();
    };
    const REQ = {
      preparePo: f => W.preparePo(f), sentPo: f => W.sentPo(f.po, f), authorize: f => W.authorize(f.po, f.kind, f), confirmPo: f => W.confirmPo(f.po, f), receivePackage: f => W.receivePackage(f),
      receiptCheck: f => { const [m, po] = split(f.target); return W.receiptCheck(m, { ...f, purchase_order_id: po }); },
      receiptQuality: f => { const [m, po] = split(f.target); return W.receiptQuality(m, f.unit_id, { ...f, purchase_order_id: po }); },
      physicalCode: f => W.physicalCode({ ...f, purchase_order_id: f.purchase_order_id }),
      issueArticleLabels: f => { const [m, alloc] = split(f.target); return W.issueArticleLabels(m, alloc); },
      issueBoxLabel: f => { const [m, unit] = split(f.target); return W.issueBoxLabel(m, unit, f); },
      createBox: f => W.createBox(f.market, f),
      boxFill: f => { const [m, unit] = split(f.box), [, alloc, from] = split(f.source); return W.boxFill(m, unit, { ...f, allocation_id: alloc, from_unit_id: from }); },
      boxUnfill: f => { const [m, unit] = split(f.box), [, alloc] = split(f.source); return W.boxUnfill(m, unit, { ...f, allocation_id: alloc }); },
      boxClose: f => { const [m, unit] = split(f.box); return W.boxClose(m, unit, f); },
      shipmentOpen: f => W.shipmentOpen(f.market, f),
      boxAttach: f => { const [m, unit] = split(f.box); return W.boxAttach(m, unit, f); },
      boxDetach: f => { const [m, unit] = split(f.box); return W.boxDetach(m, unit); },
    };
    document.addEventListener('click', async ev => {
      const pr = ev.target.closest && ev.target.closest('[data-print]');
      if (pr) { // impression = GET : ouverture d'un document, jamais un writer
        ev.preventDefault();
        const t = (pr.closest('[data-wform]').querySelector('[name=target]') || {}).value, [m, id] = split(t);
        if (m && id) window.open(W.printUrl(m, pr.getAttribute('data-print'), id), '_blank', 'noopener');
        return;
      }
      const b = ev.target.closest && ev.target.closest('[data-w]');
      if (!b || b.disabled) return;
      const form = b.closest('[data-wform]'), kind = b.getAttribute('data-w'), name = form.getAttribute('data-wform');
      const f = {}; form.querySelectorAll('[name]').forEach(i => { f[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
      const out = b.nextElementSibling;
      b.disabled = true; out.textContent = 'Envoi en cours…';
      const r = await W.run(fetch, REQ[kind](f));
      if (!r.ok) { out.textContent = (r.code ? r.code + ' · ' : '') + r.message; b.disabled = false; return; }
      let msg = 'Enregistré par le serveur ; lecture rafraîchie.';
      try { await reread(); } catch (e) { msg = 'Enregistré par le serveur ; relecture impossible, actualisez la page.'; }
      const again = document.querySelector('[data-wform="' + name + '"] [data-w="' + kind + '"]'); if (again && again.nextElementSibling) again.nextElementSibling.textContent = msg;
    });
    let manifestDialog=null, selectedMarket=state._context?.market||'ALL';
    function closeManifest(){if(manifestDialog){manifestDialog.close();manifestDialog.remove();manifestDialog=null;}}
    function showManifest(box){
      if(!state._hub.canWrite||!state._hub.markets.includes(box.market)||(selectedMarket!=='ALL'&&selectedMarket!==box.market))return false;
      const markup=window.V43HubViews.boxManifest(box);
      if(!markup)return false;
      closeManifest();
      const dlg=document.createElement('dialog');
      dlg.className='card';dlg.setAttribute('aria-labelledby','kombox-manifest-title');
      dlg.innerHTML=markup+'<div class="footrow"><button type="button" class="btn" data-manifest-print>Imprimer le manifeste</button><button type="button" class="btn" data-manifest-close>Fermer</button></div><p data-manifest-status role="status"></p>';
      dlg.querySelector('[data-manifest-close]').addEventListener('click',closeManifest);
      dlg.addEventListener('cancel',e=>{e.preventDefault();closeManifest();});
      dlg.querySelector('[data-manifest-print]').addEventListener('click',()=>{
        if(manifestDialog!==dlg)return;
        const w=window.open('','_blank');
        if(!w){dlg.querySelector('[data-manifest-status]').textContent='Fenêtre d’impression bloquée.';return;}
        w.opener=null;
        w.document.title='Manifeste KOMBOX';
        const content=w.document.importNode(dlg.querySelector('[data-kombox-manifest]'),true);
        w.document.body.replaceChildren(content);
        w.focus();w.print();
      });
      document.body.appendChild(dlg);manifestDialog=dlg;dlg.showModal();
      return true;
    }
    window.V43HubGestures.configure({ W, send: fetch, reread, hub: () => state._hub, showManifest });
    window.V43HubRender(state);
    // Le générateur conserve le bouton de la référence initialement désactivé.
    // Les champs réels du poste, et eux seuls, commandent son activation.
    const updateSeal=()=>{
      const btn=app.querySelector('[data-do="seal"]'), check=app.querySelector('#sealChecked'), weight=app.querySelector('#weight'), status=app.querySelector('#sealStatus');
      if(!btn||!check||!weight||!status)return;
      const G=window.V43HubGestures;
      const reason=G.sealProblem(state._hub,btn.dataset.id,check.checked&&!check.disabled,weight.value);
      btn.disabled=G.isBusy()||!!reason;
      status.textContent=reason||'Contrôle physique confirmé · poids renseigné. Prêt à fermer et éditer le manifeste.';
    };
    for(const type of ['input','change'])app.addEventListener(type,ev=>{if(['weight','sealChecked'].includes(ev.target.id))updateSeal();});
    paint();
    window.addEventListener('message', e => {
      if (e.origin === location.origin && e.source === window.parent && e.data && e.data.type === 'km-v43-market' && window.V43HubApi) {
        const market=e.data.market;
        if(market!=='ALL'&&!state._hub.markets.includes(market))return;
        if(market!==selectedMarket)closeManifest();
        selectedMarket=market;window.V43HubApi.setMarket(market);
      }
    });
    window.parent.postMessage({ type: 'km-v43-hub-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { app.innerHTML = '<section class="card"><h2>Poste non disponible</h2><p class="muted">Ce rôle n’a pas accès au Hub.</p></section>'; return; }
    app.innerHTML = '<section class="card"><h2>Lecture impossible</h2><p class="muted">Les données du Hub ne sont pas disponibles pour le moment.</p></section>';
    console.error('v43-hub', err);
  }
})();
