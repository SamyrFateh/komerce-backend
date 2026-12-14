'use strict';
/** Démarrage d'Expéditions & douane V43 : capacités serveur, lecture du marché (GET) ; gestes de transit (lot C) par V43ShippingWriter puis RELECTURE. Refus : message neutre, rien de simulé. */
async function mountShipping({ main = document.getElementById('main'), market, embedded = false, reference, renderEmbedded, transportPost = false, customsPost = false } = {}) {

  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) {
      const body = await r.json().catch(() => null);
      const message = body?.error || body?.message || 'Lecture refusée (' + r.status + ').';
      const e = new Error((body?.code ? body.code + ' · ' : '') + message);
      e.status = r.status;
      throw e;
    }
    return r.json();
  };
  const clearActions = () => { if (embedded) return; const slot = document.getElementById('other-actions'); if (slot && slot !== main) slot.innerHTML = ''; };
  const denied = () => { state = null; clearActions(); main.innerHTML = '<section class="panel" data-v43-denied><h2>Expéditions & douane non disponibles</h2><p class="muted">Ce rôle ou ce marché n’a pas accès aux expéditions et à la douane.</p></section>'; };
  let state = null, tab = '', busy = false;
  let transportMode='work', transportFilter=null, customsFilter='arrived', journeySearch='';
  const A = window.V43ShippingAdapter;
  const entry = new URLSearchParams(location.search);
  const fromHub = embedded ? Boolean(reference) : entry.get('from') === 'hub';
  const fromRecipe = !embedded && entry.has('recette');
  const initialMarket = embedded ? market : fromHub || fromRecipe ? entry.get('market') : undefined;
  const initialJourney = embedded ? reference : fromRecipe ? entry.get('shipment') : fromHub ? entry.get('reference') : null;
  async function load(market) {
    const next = await A.load(fetchJson, { market, fromHub });
    if (next.transit && ['admin', 'agent_hub', 'agent_transitaire'].includes(next.role)) {
      try { next.journeys = (await A.loadJourneys(fetchJson, next.market)).shipments; }
      catch (e) { next.journeys = null; }
    }
    return next;
  }
  async function readExactJourney(code,ref){
    const detail=await A.loadJourney(fetchJson,code,ref);
    if(detail?.shipment?.reference!==ref)throw Error('Le dossier relu ne correspond pas à la référence sélectionnée.');
    return detail;
  }
  function applyJourneySearch(){
    if(!transportPost&&!customsPost)return;
    const input=main.querySelector?.('[data-v44-transport-search]');
    if(input)input.value=journeySearch;
    const value=journeySearch.trim().toLocaleLowerCase('fr');
    const rows=[...main.querySelectorAll('[data-v44-journey-ref]')];
    for(const row of rows)row.closest('li').hidden=!row.dataset.v44JourneyRef.toLocaleLowerCase('fr').includes(value);
    for(const section of main.querySelectorAll('.v44-journey-queue > section'))section.hidden=![...section.querySelectorAll('li')].some(item=>!item.hidden);
    const feedback=main.querySelector?.('[data-v44-journey-search-status]');
    if(feedback)feedback.textContent=value?rows.filter(row=>!row.closest('li').hidden).length+' dossier(s) correspondant à la recherche.':'';
  }
  const draw = () => {
    if (embedded) {
      main.innerHTML = (renderEmbedded ? renderEmbedded(state,transportPost?{mode:transportMode,filter:transportFilter}:customsPost?{filter:customsFilter}:undefined) : window.V43ShippingViews.gestures(state, { reference })) ||
        '<p role="status">Lecture des expéditions indisponible.</p>';
      applyJourneySearch();
      return;
    }
    main.dataset.compactMarket = state.market;
    const wasOpen = document.querySelector?.('[data-shipping-actions]')?.open;
    window.V43ShippingViews.render(main, state, tab);
    const actions = document.querySelector?.('[data-shipping-actions]');
    if (actions && wasOpen) actions.open = true;
  };
  async function reread(market, journeyRef) {
    const fresh = await load(market);
    if (fresh.denied || fresh.market !== market || !fresh.transit) throw new Error('Lecture indisponible');
    if (journeyRef) fresh.journey = await readExactJourney(market, journeyRef);
    state = fresh;
    draw();
  }
  function recover(market, journeyRef, message) {
    denied();
    main.innerHTML = '<section class="panel"><h2>Vérifier l’état du dossier</h2><p role="status">' + message
      + '</p><button type="button" class="btn" data-reload-journey>Relire le dossier</button></section>';
    const button = main.querySelector('[data-reload-journey]');
    button.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      button.disabled = true;
      try { await reread(market, journeyRef); }
      catch (e) { main.querySelector('[role="status"]').textContent = message + ' Relecture toujours indisponible.'; }
      finally { busy = false; if (button.isConnected) button.disabled = false; }
    });
  }
  try {
    const safeRef = value => /^[A-Za-z0-9_-]{1,80}$/.test(value || '');
    if (fromRecipe && (!['G07','G08'].includes(entry.get('recette')) || !/^[A-Z]{2}$/.test(initialMarket || '')
      || ![initialJourney, entry.get('box'), entry.get('order')].every(safeRef))) { denied(); return; }
    state = await load(initialMarket);
    if (state.denied) { denied(); return; }
    if (initialJourney && state.transit) state.journey = await readExactJourney(state.market, initialJourney);
    if (fromRecipe && (state.market !== initialMarket || state.journey?.shipment?.reference !== initialJourney
      || !state.journey?.hub_units?.some(unit => unit.reference === entry.get('box')
        && unit.contents?.some(line => line.order_ref === entry.get('order'))))) { denied(); return; }
    draw();
    if (fromRecipe) [...main.querySelectorAll('[data-carrier-box]')].find(row => row.dataset.carrierBox === entry.get('box'))?.scrollIntoView?.();
    if (!embedded) document.addEventListener('click', ev => {
      const nav = ev.target.closest && ev.target.closest('[data-km-nav]');
      if (nav) { window.parent.postMessage({ type: 'km-v43-navigate', page: nav.getAttribute('data-km-nav') }, location.origin); return; }
      const t = ev.target.closest && ev.target.closest('[data-tab]');
      if (t && !busy && state && main.contains(t)) { tab = t.getAttribute('data-tab'); draw(); }
    });
    // Gestes de transit : un envoi à la fois (bouton désactivé en vol), saisie conservée en cas de refus, message du serveur tel quel, relecture après 2xx (aucune mise à jour locale).
    const events = embedded ? main : document;
    events.addEventListener('click', async ev => {
      const modeControl=transportPost&&ev.target.closest?.('[data-v44-transport-view]');
      const filterControl=transportPost&&ev.target.closest?.('[data-v44-transport-filter]');
      if(modeControl||filterControl){
        if(busy||!state||state.denied||!['agent_transitaire','admin'].includes(state.role))return;
        if(modeControl&&['work','operations','history'].includes(modeControl.dataset.v44TransportView)){
          transportMode=modeControl.dataset.v44TransportView;transportFilter=null;state.journey=null;draw();
        }else if(filterControl&&transportMode==='work'&&['handed_over','forwarder_received','in_transit'].includes(filterControl.dataset.v44TransportFilter)){
          const value=filterControl.dataset.v44TransportFilter;
          transportFilter=transportFilter===value?null:value;state.journey=null;draw();
        }
        return;
      }
      const customsControl=customsPost&&ev.target.closest?.('[data-v44-customs-filter]');
      if(customsControl){
        if(busy||!state||state.denied||state.role!=='admin')return;
        const filter=customsControl.dataset.v44CustomsFilter;
        if(!['before','arrived','retained','local','history'].includes(filter))return;
        customsFilter=filter;state.journey=null;draw();return;
      }
      const row = renderEmbedded && embedded && ev.target.closest?.('[data-v44-journey-ref]');
      if (row && main.contains(row)) {
        const reader = row.closest('[data-wform="readJourney"]');
        const pick = reader?.querySelector('select[name="reference"]');
        const open = reader?.querySelector('[data-w="readJourney"]');
        const ref = row.dataset.v44JourneyRef;
        if (busy || !pick || !open || open.disabled || ![...pick.options].some(option => option.value === ref)) return;
        pick.value = ref;
        pick.dispatchEvent(new Event('change', { bubbles: true }));
        open.click(); // Existing read path, including stale-action and server checks.
        return;
      }
      const b = ev.target.closest && ev.target.closest('[data-w]');
      if (!b || b.disabled || !state || state.denied) return;
      const form = b.closest('[data-wform]'), kind = b.getAttribute('data-w'), W = window.V43ShippingWriter, out = form.querySelector('[data-w-out]');
      const hold = kind === 'holdCustoms' || kind === 'releaseCustoms';
      if (!hold && !state.transit) return;
      const f = {}; form.querySelectorAll('[name]').forEach(i => { f[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
      if (busy) { out.textContent = 'Un envoi est déjà en cours.'; return; }
      // Listes de choix : un identifiant vide (liste vide) ou hors des options lues est refusé ici, avant tout envoi.
      if ([...form.querySelectorAll('select[data-pick]')].some(pick => !pick.value || (pick.options && ![...pick.options].some(o => o.value === pick.value)))) { out.textContent = 'Choisissez un élément dans la liste (aucune saisie libre).'; return; }
      const market = state.market;
      if (hold) {
        // Responsable de marché : retenir / libérer en douane, seulement avec hub.supervise détenue sur CE marché ; le serveur re-prouve la capability.
        const supervise = state.role === 'market_operator' && embedded && !reference &&
          state.caps?.markets?.some(entry => entry.market_code === market && entry.capabilities?.includes('hub.supervise'));
        if (!supervise) { out.textContent = 'Geste non délégué sur ce marché.'; return; }
        f.reference = (f.reference || '').trim();
        const dossier = state.customs?.shipments?.find(row => row.ref === f.reference && row.active);
        if (!dossier || dossier.held !== (kind === 'releaseCustoms')) { out.textContent = 'Dossier absent de la lecture serveur ou état inchangé.'; return; }
        if (kind === 'holdCustoms' && (f.reason || '').trim().length < 3) { out.textContent = 'Motif de retenue obligatoire.'; return; }
      } else if (!['admin', 'agent_hub', 'agent_transitaire'].includes(state.role)) { out.textContent = 'Poste en consultation.'; return; }
      const customsAction = ['createCustoms', 'linkCustoms', 'customsAmount'].includes(kind);
      const release = kind === 'transition' && f.to_stage === 'customs_released';
      if (customsAction && (!embedded || reference || state.role !== 'admin')) return;
      if (release && embedded && (!renderEmbedded || state.role !== 'admin' || f.reference !== state.journey?.shipment.reference ||
        state.journey.shipment.stage !== 'arrived' || !state.journey.shipment.customs_reference ||
        state.journey.shipment.customs_paid_kmf == null)) return;
      if ((customsAction || renderEmbedded) && [...form.querySelectorAll('input[required]')].some(input => !input.reportValidity())) return;
      f.reference = (f.reference || '').trim();
      if (reference && (f.reference !== reference || kind === 'confirmTransit')) return;
      if (customsAction && kind !== 'createCustoms' && f.reference !== state.journey?.shipment.reference) return;
      if (!f.reference && kind !== 'createCustoms') { out.textContent = 'Saisissez une référence.'; return; }
      const factories = { holdCustoms: () => W.holdCustoms(market, f.reference, f), releaseCustoms: () => W.releaseCustoms(market, f.reference, f), boxScan: () => W.boxScan(market, f.reference, f), transition: () => W.transition(market, f.reference, f), tracking: () => W.tracking(market, f.reference, f), confirmTransit: () => W.confirmTransit(market, f.reference, f) };
      if (customsAction) {
        factories.createCustoms = () => W.createCustoms(market, f);
        factories.linkCustoms = () => W.linkCustoms(market, f.reference, f);
        factories.customsAmount = () => W.customsAmount(market, f.reference, f);
      }
      // V44: the top selector may contain a new, not-yet-read dossier.
      // No contextual write can target a different or stale dossier.
      if (renderEmbedded && ['boxScan','transition','tracking','createCustoms','linkCustoms','customsAmount'].includes(kind)) {
        const active = state.journey?.shipment?.reference;
        const chosen = main.querySelector('[data-wform="readJourney"] [name="reference"]')?.value;
        if (!active || f.reference !== active || (chosen && chosen !== active)) {
          out.textContent = 'Ouvrez le dossier sélectionné avant toute opération.';
          return;
        }
      }
      if (transportPost && kind!=='readJourney') {
        if(transportMode==='history'||hold||customsAction||release||f.to_stage==='local_delivery')return;
        if(['boxScan','transition','tracking'].includes(kind)&&!['handed_over','forwarder_received','in_transit'].includes(state.journey?.shipment?.stage))return;
      }
      if(customsPost&&kind!=='readJourney'){
        if(!['arrived','retained','local'].includes(customsFilter)||hold||['boxScan','tracking','confirmTransit'].includes(kind))return;
        if(kind==='transition'&&!['customs_released','local_delivery'].includes(f.to_stage))return;
        const stage=state.journey?.shipment?.stage;
        if(f.to_stage==='local_delivery'&&(state.role!=='admin'||stage!=='customs_released'))return;
      }
      if (kind !== 'readJourney' && !Object.hasOwn(factories, kind)) return;
      const selector = embedded ? null : document.getElementById('market');
      busy = true; b.disabled = true; if (selector) selector.disabled = true;
      out.textContent = 'Envoi en cours…';
      try {
        if (kind === 'readJourney') {
          try {
            state.journey=await readExactJourney(market,f.reference);
            draw();
            if(embedded&&renderEmbedded)main.querySelector?.('[data-v44-journey-ref][aria-current="true"]')?.focus?.({preventScroll:true});
          } catch (e) {
            if (renderEmbedded) {
              state.journey = null; draw();
              const feedback = main.querySelector('[data-wform="readJourney"] [data-w-out]');
              if (feedback) feedback.textContent = e.message;
            } else out.textContent = e.message;
          }
          return;
        }
        const r = await W.run(fetch, factories[kind]());
        const msg = (r.code ? r.code + ' · ' : '') + (r.message || '');
        const journeyRef = hold ? null : ['confirmTransit', 'createCustoms'].includes(kind) ? state.journey?.shipment.reference : f.reference;
        if (!r.ok) {
          if (r.status === 0 || r.status >= 500) recover(market, journeyRef, 'Résultat non confirmé. Relisez le dossier avant toute autre opération.');
          else out.textContent = msg;
          return;
        }
        try {
          await reread(market, journeyRef);
          const again = (embedded ? main : document).querySelector('[data-wform="' + kind + '"] [data-w-out]');
          const made = kind === 'createCustoms' ? r.data?.result?.shipment?.reference : null;
          const feedback = (again && !again.closest('details:not([open])') ? again : null) || (renderEmbedded ? main.querySelector('[data-wform="readJourney"] [data-w-out]') : null);
          if (feedback) feedback.textContent = made ? 'Dossier de douane créé : ' + made + ' (référence générée). Lecture rafraîchie.' : 'Enregistré par le serveur ; lecture rafraîchie.';
        } catch (e) {
          recover(market, journeyRef, 'Enregistré par le serveur ; relecture impossible.');
        }
      } finally { busy = false; if (b.isConnected) b.disabled = false; if (selector && selector.isConnected) selector.disabled = false; }
    });
    if(transportPost||customsPost)events.addEventListener('input',ev=>{
      if(!ev.target?.hasAttribute('data-v44-transport-search'))return;
      journeySearch=ev.target.value;
      applyJourneySearch();
    });
    events.addEventListener('change', async ev => {
      if (renderEmbedded && ev.target?.name === 'reference' &&
          ev.target.closest('[data-wform="readJourney"]')) {
        const changed = ev.target.value !== state?.journey?.shipment?.reference;
        // Keep the new selection visible, but hide actions for the former dossier.
        for (const kind of ['boxScan','transition','tracking','createCustoms','linkCustoms','customsAmount']) {
          for (const form of main.querySelectorAll('[data-wform="' + kind + '"]')) form.hidden = changed;
        }
        const feedback = main.querySelector('[data-wform="readJourney"] [data-w-out]');
        if (feedback) feedback.textContent = changed ? 'Ouvrez ce dossier pour afficher ses actions.' : '';
      }
      if (['to_stage', 'event_type'].includes(ev.target?.name)) {
        ev.target.closest('[data-wform]')?.querySelectorAll('[data-transition-fields]').forEach(fields => {
          fields.hidden = fields.dataset.transitionFields !== ev.target.value;
          const seal = fields.querySelector('[name="container_sealed"]');
          if (seal) seal.checked = false;
        });
      }
      if (embedded || !ev.target || ev.target.id !== 'market' || !state) return;
      if (busy) { ev.target.value = state.market; return; }
      busy = true;
      try {
        tab = '';
        const market = ev.target.value;
        clearActions();
        const fresh = await load(market);
        if (fresh.denied || fresh.market !== market) { denied(); return; }
        state = fresh; draw();
      } catch (e) { denied(); } finally { busy = false; }
    });
    if (!embedded) window.parent.postMessage({ type: 'km-v43-shipping-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    main.innerHTML = '<section class="panel"><h2>Lecture impossible</h2><p class="muted">Les lectures des expéditions ne sont pas disponibles pour le moment. Aucune valeur n’est affichée.</p></section>';
    console.error('v43-shipping', err);
  }
}

window.V43ShippingBoot = { mount: mountShipping };
if (!document.currentScript?.dataset.embedded) mountShipping();
