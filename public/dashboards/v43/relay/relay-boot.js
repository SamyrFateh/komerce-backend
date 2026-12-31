/** Démarrage du Comptoir Relais V43 : capacités et lectures serveur, rendu de la maquette ; gestes (lot C) par V43RelayWriter puis RELECTURE complète. Refus ou échec : message neutre, aucune donnée de remplacement. */
(async function () {
  'use strict';
  const app = document.getElementById('app');
  const embedded = document.currentScript?.dataset.v44Embedded === 'true';
  const nativeMount = window.KomerceV44Relay;
  let native;
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  const denied = () => { app.innerHTML = '<section class="card"><h2>Poste non disponible</h2><p class="muted">Ce rôle ou cette affectation n’a pas accès au Comptoir Relais.</p></section>'; };
  try {
    const query = location.search ? new URLSearchParams(location.search) : null;
    const step = query?.get('recette');
    const recipe = query?.has('recette') ? { market: query.get('market'), order: query.get('order') } : null;
    if (recipe && !['G09', 'G10'].includes(step)) { denied(); return; }
    // V44 #5795 : le suivi est le premier écran. Aucune lecture des
    // dossiers nominatifs opérationnels tant qu'un autre espace n'est pas ouvert.
    const trackingFirst = embedded && !!nativeMount && !recipe;
    const A = window.V43RelayAdapter;
    const shellScope = !recipe && window.parent !== window ? query?.get('v44_scope') : null;
    const shellMarket = /^[A-Z]{2}$/.test(shellScope || '') ? shellScope : null;
    const trackingCaps = trackingFirst ? await fetchJson('/api/market-delegation/session/capabilities') : null;
    const trackingState = () => A.build({caps: trackingCaps, orders:{orders:[]}});
    const state = trackingFirst ? trackingState() : await A.load(fetchJson, recipe, { operational: embedded && !!nativeMount, market: shellMarket });
    const trackingAccess = trackingFirst ? {
      load: async (targetTab) => {
        const fresh = await A.load(fetchJson, null, {operational:true, historyOnly:targetTab==='history'});
        if (fresh.denied || !fresh._relay?.canScan || fresh._relay.relaisId !== state._relay.relaisId)
          throw new Error('Périmètre du comptoir non relu.');
        Object.keys(state).forEach(k => delete state[k]);
        Object.assign(state,fresh);
      },
      clear: () => {
        const fresh = trackingState();
        Object.keys(state).forEach(k => delete state[k]);
        Object.assign(state,fresh);
      },
    } : null;
    if (state.denied) { denied(); return; }
    // Bandeau du shell V44 : le libellé figé « Consultation · lecture seule » (réécrit à chaque navigation) ne s'applique pas à un responsable de marché qui détient des gestes d'exécution.
    try {
      const exec = state._relay?.exec;
      const held = exec ? [...new Set(Object.values(exec).flat())].sort() : [];
      const banner = window.parent !== window ? window.parent.document.getElementById('integrated-label') : null;
      if (banner && held.length) {
        const text = 'Gestes d’exécution délégués · ' + held.join(' + ');
        const apply = () => { if (window.frameElement?.offsetParent && banner.textContent !== text) banner.textContent = text; };
        apply();
        new window.parent.MutationObserver(apply).observe(banner, { childList: true, characterData: true, subtree: true });
      }
    } catch { /* bandeau facultatif */ }
    if (recipe) {
      const { market, order } = recipe;
      const R = state._relay;
      if (step === 'G09') {
        const shipment = R.kombox?.markets[market]?.shipments.find(item => item.reference === query.get('shipment'));
        if (!shipment?.boxes.some(box => box.ref === query.get('box') && box.orders.some(item => item.ref === order))) { denied(); return; }
      }
      state._context.market = market;
      const context = document.createElement('p');
      context.setAttribute('role','status');
      context.textContent = step + ' · ' + market + ' · ' + order + (step === 'G09' ? ' · ' + query.get('box') : '')
        + '. Effectuez le geste dans ce poste, puis fermez cet onglet pour revenir à la recette.';
      app.before(context);
    }
    // Consultation d'un scan (lecture pure) : capturée avant le moteur de la maquette, aucune écriture, résultat affiché sans être conservé.
    document.addEventListener('click', async ev => {
      if (nativeMount) return;
      const b = ev.target.closest && ev.target.closest('[data-do="v43-lookup"]');
      if (!b) return;
      ev.stopImmediatePropagation(); ev.preventDefault();
      const val = id => (document.getElementById(id) || {}).value || '';
      const out = document.getElementById('v43LookupOut');
      const shipEl = document.getElementById('v43LookupShip');
      if (shipEl && shipEl.value && shipEl.options && ![...shipEl.options].some(o => o.value === shipEl.value && !o.disabled && (o.dataset.market === undefined || o.dataset.market === val('v43LookupMarket')))) { if (out) out.textContent = 'Choisissez une expédition dans la liste.'; return; }
      let r;
      try { r = await window.V43RelayAdapter.lookup(fetchJson, state._relay, val('v43LookupKind'), { market: val('v43LookupMarket'), code: val('v43LookupCode'), shipment: val('v43LookupShip') }); } catch (e) { r = { unavailable: true }; }
      if (out) out.innerHTML = window.V43RelayViews.lookupOut(r);
    }, true);
    // « Autres actions » : hors #app (pixel du corps extrait intact), resynchronisé après chaque rendu du moteur selon l'onglet actif.
    const other = document.getElementById('other-actions');
    let actionsTab;
    const sync = () => {
      if (nativeMount) return;
      const active = app.querySelector('.v43-nav .tab.active button');
      const tab = active?.dataset.id;
      const operational = tab === 'tri' || tab === 'pickup';
      const nav = active?.closest?.('.v43-nav');
      const scanner = app.querySelector('.scannerbar');
      if (scanner?.classList && nav) {
        scanner.classList.toggle('relay-tab-scanner-hidden', !operational);
        if (operational && nav.nextElementSibling !== scanner) {
          const focused = scanner.contains(document.activeElement) ? document.activeElement : null;
          nav.after(scanner);
          focused?.focus({ preventScroll: true });
        }
      }
      const wasOpen = actionsTab === tab && other.querySelector?.('#v43OtherActions')?.open;
      actionsTab = tab;
      other.innerHTML = operational || (tab === 'cash' && state._relay.exec?.cash?.length > 0) ? window.V43RelayViews.other(tab, state._relay) : '';
      if (embedded && tab === 'funds' && state._relay.canScan) {
        const link = document.createElement('a');
        link.className = 'btn';
        link.href = '/admin#cash';
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = 'Ouvrir la garde cash';
        other.append(link);
      }
      const details = other.querySelector?.('#v43OtherActions');
      if (wasOpen && details) details.open = true;
      window.V43RelayViews.syncPicks?.(other);
    };
    document.addEventListener('change', ev => { if (ev.target.closest?.('#other-actions')) window.V43RelayViews.syncPicks?.(other); if (ev.target.id === 'v43LookupMarket') window.V43RelayViews.syncPicks?.(document); });
    let opSession = null; // Session de retrait du responsable de marché : identifiant et marché issus de la réponse serveur, en mémoire de page.
    let busy = false; // Verrou unique du poste, partagé par les formulaires et les boutons de maquette.
    // Gestes d'écriture : un envoi à la fois (bouton désactivé en vol), saisie conservée en cas de refus, message du serveur tel quel, relecture (GET) après 2xx, aucune mise à jour locale.
    document.addEventListener('click', async ev => {
      const b = ev.target.closest && ev.target.closest('[data-w]');
      if (!b || b.disabled || blocked) return;
      const form = b.closest('[data-wform]'), kind = b.getAttribute('data-w'), W = window.V43RelayWriter, name = form.getAttribute('data-wform');
      const f = {}; form.querySelectorAll('[name]').forEach(i => { f[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
      const [mk, ref] = String(f.target || '').split('|');
      const out = b.nextElementSibling;
      if (window.V43RelayViews.picksValid && !window.V43RelayViews.picksValid(form)) { out.textContent = 'Choisissez un élément dans la liste (aucune saisie libre).'; return; }
      if (busy) { out.textContent = 'Un envoi est déjà en cours.'; return; }
      const need = { receiveShipment: 'receive', receiveParcel: 'receive', receiveLocal: 'receive', confirmCash: 'cash', sessionOpen: 'collect' }[kind];
      const sessionKind = ['sessionOpen', 'sessionScan', 'sessionConfirm', 'sessionCancel'].includes(kind);
      // Session de retrait du responsable de marché : capability execution.parcel.collect du marché de la session ; le code du client reste exigé par le serveur.
      const opMarket = kind === 'sessionOpen' ? mk : opSession?.market;
      if (sessionKind) {
        if (kind !== 'sessionOpen' && !opSession) { out.textContent = 'Ouvrir d’abord la session de retrait.'; return; }
        if (state._relay?.canScan === true || !state._relay?.exec?.collect?.includes(opMarket)) { out.textContent = 'Poste en consultation.'; return; }
        if (kind === 'sessionOpen' && opSession) { out.textContent = 'Une session est déjà ouverte : la confirmer ou la quitter.'; return; }
        if (kind === 'sessionOpen' && (!f.relais_id || !f.credential)) { out.textContent = 'Relais et code de retrait requis.'; return; }
        if (kind === 'sessionOpen' && state._relay?.relays?.[mk] && !state._relay.relays[mk].rows?.some(r => r.id === f.relais_id)) { out.textContent = 'Relais absent de la lecture de ce marché.'; return; }
        if (kind === 'sessionScan' && !f.code) { out.textContent = 'Saisir le code de l’article.'; return; }
      } else if (state._relay?.canScan !== true && !(need && state._relay?.exec?.[need]?.includes(mk))) { out.textContent = !mk && need && state._relay?.exec?.[need]?.length ? 'Aucune cible à traiter : la lecture serveur est vide.' : 'Poste en consultation.'; return; }
      if (kind === 'confirmCash') {
        if (!f.cash_received) { out.textContent = 'Confirmer que les espèces sont reçues et comptées.'; return; }
        if (!(state._relay.orders || []).some(o => o.ref === ref && o.market === mk && o.cashPending === true)) { out.textContent = 'Commande absente de la lecture serveur.'; return; }
      }
      const localRow = kind === 'receiveLocal' ? state._relay.workspace?.markets?.[mk]?.localReceiptPending?.find(x => x.ref === ref) : null;
      if (kind === 'receiveLocal') {
        if (!localRow) { out.textContent = 'Commande absente de la lecture serveur.'; return; }
        if (!f.local_received || !String(f.note || '').trim()) { out.textContent = 'Attester la présence des articles et saisir une référence ou observation.'; return; }
      }
      if (state._relay.receiptDraft || SES.active()) { out.textContent = finishCurrent(); return; }
      const factory = { receiveShipment: () => W.receiveShipment(mk, ref, f), receiveParcel: () => W.receiveParcel(mk, ref, f), confirmCash: () => W.confirmCash(mk, ref), receiveLocal: () => W.receiveLocalOrder(localRow.id, f.note),
        sessionOpen: () => W.sessionOpen({ credential: f.credential, relais_id: f.relais_id }), sessionScan: () => W.sessionScan(opSession.id, { code: f.code }),
        sessionConfirm: () => W.sessionConfirm(opSession.id), sessionCancel: () => W.sessionCancel(opSession.id) };
      if (!Object.hasOwn(factory, kind)) return;
      const req = factory[kind]();
      busy = true; b.disabled = true; out.textContent = 'Envoi en cours…';
      try {
      const r = await W.run(fetch, req);
      if (sessionKind) form.querySelectorAll('[name="credential"],[name="code"]').forEach(i => { i.value = ''; });
      if (uncertain(r)) { invalidate(true); return; }
      if (!r.ok) { out.textContent = native?.notice ? pickupText(r) || r.message : (r.code ? r.code + ' · ' : '') + r.message; b.disabled = false; return; }
      if (kind === 'sessionOpen') {
        if (!r.data || !r.data.sessionId) { invalidate(true); return; }
        opSession = { id: r.data.sessionId, market: mk, units: SES.localUnitsOf(r.data.orders) };
      } else if (kind === 'sessionScan') {
        if (Array.isArray(r.data?.orders)) opSession.units = SES.localUnitsOf(r.data.orders);
      } else if (kind === 'sessionConfirm' || kind === 'sessionCancel') opSession = null;
      try { await reread(); }
      catch (e) { invalidate(); return; }
      await new Promise(r => setTimeout(r, 0)); // laisse le MutationObserver resynchroniser « Autres actions » avant d'y poser le message
      const again = document.querySelector('[data-wform="' + name + '"] [data-w="' + kind + '"]');
      if (native?.notice) native.notice(kind === 'sessionOpen' ? 'Code vérifié : remettez les articles.' : kind === 'sessionCancel' ? 'Remise quittée.' : 'C’est enregistré.');
      else if (again && again.nextElementSibling) again.nextElementSibling.textContent = 'Enregistré par le serveur ; lecture rafraîchie.';
      } finally { busy = false; if (b.isConnected) b.disabled = false; }
    });
    // Gestes par les BOUTONS DE LA MAQUETTE (point d'appel unique : T24 de v43-hub-prune.js) : un bouton = un writer = une réponse serveur = une relecture ; un envoi à la fois ; refus tel quel, saisie conservée.
    // 24 « Confirmer l'encaissement » ; remise V35 : « Vérifier le code » = client-session/open (code lu dans le champ de la maquette, jamais affiché ni conservé), champ de scan « Valider » = un scan par article, « Confirmer la remise » = confirm, « Quitter la remise » = cancel (si une session serveur existe).
    // Session (identifiant, compteurs) = réponses serveur, en mémoire de page (relay-session.js) ; « Préparer la remise » = choix d'affichage sans écriture.
    const SES = window.V43RelaySession, W0 = () => window.V43RelayWriter;
    let blocked = false;
    const uncertain = r => !r.ok && (r.status === 0 || r.status >= 500);
    const finishCurrent = () => state._relay.receiptDraft
      ? 'Terminer ou quitter le contrôle de la KOMBOX.'
      : 'Terminer ou quitter la session de remise.';
    const PICKUP_TEXT = {
      PICKUP_SESSION_UNKNOWN: 'Code inconnu dans ce relais. Vérifiez-le avec le client ; après 5 erreurs, la remise se bloque.',
      PICKUP_SESSION_CREDENTIAL_INVALID: 'Code incomplet ou illisible. Demandez au client de le relire.',
      PICKUP_SESSION_ALREADY_USED: 'Ce code a déjà servi. Le client doit en afficher un nouveau.',
      PICKUP_SESSION_NOT_ACTIVE: 'Ce code n’est plus valable. Le client doit en afficher un nouveau.',
      PICKUP_SESSION_EXPIRED: 'Ce code a expiré. Le client doit en afficher un nouveau.',
      PICKUP_SESSION_NO_ELIGIBLE_ORDER: 'Rien à remettre à ce client dans ce relais.',
      PICKUP_SESSION_AGENT_LOCKED: 'Trop de codes erronés : la remise est bloquée pour vous',
    };
    const pickupText = r => r.code === 'PICKUP_SESSION_AGENT_LOCKED' ? PICKUP_TEXT[r.code] + (r.retryAfterMin ? ' pendant ' + r.retryAfterMin + ' minute(s).' : ' quelques minutes.') : PICKUP_TEXT[r.code] || null;
    const pickupActions = new Set(['pickup-auth', 'phone-submit', 'pickup-finish', 'pickup-cancel', 'pickup-attest-local']);
    const reread = async () => {
      const act = app.querySelector('.v43-nav .tab.active button');
      const fresh = await window.V43RelayAdapter.load(fetchJson, recipe, { operational: embedded && !!nativeMount, market: shellMarket });
      if (fresh.denied || (state._relay?.canScan && (!fresh._relay?.canScan || fresh._relay.relaisId !== state._relay.relaisId))) {
        throw new Error('Périmètre du comptoir non relu.');
      }
      const previous = state._relay, next = fresh._relay;
      if ((previous?.reads?.collections && !next?.reads?.collections) || previous?.marketCodes?.some(market =>
        (previous.kombox?.markets[market] && !next?.kombox?.markets[market]) ||
        (previous.workspace?.markets[market] && !next?.workspace?.markets[market]))) {
        throw new Error('Lectures du comptoir incomplètes.');
      }
      if (recipe) fresh._context.market = recipe.market;
      if (act && fresh.relayTab !== undefined) fresh.relayTab = act.dataset.id;
      Object.keys(state).forEach(k => delete state[k]);
      Object.assign(state, fresh);
      if (opSession) state._relay.opSession = opSession;
      if (native) native.refresh();
      else window.V43HubApi.refresh();
      sync();
    };
    const invalidate = (unknown = false) => {
      blocked = true;
      app.innerHTML = '<section class="card"><h2>Relecture du comptoir impossible</h2>'
        + '<p role="status">' + (unknown ? 'Résultat non confirmé.' : 'Enregistré par le serveur.')
        + ' Actualisez la page et vérifiez l’état avant toute autre opération.</p></section>';
      other.innerHTML = '';
    };
    const val = (c, sel) => { const e = c.$(sel); return e && e.value != null ? String(e.value).trim() : ''; };
    const wipe = (c, sel) => { const e = c.$(sel); if (e) e.value = ''; };
    // La réponse du GET prévaut sur les compteurs d'une mutation ; aucun scan/confirm tant que sa lecture n'est pas rétablie.
    const readSession = async (allowClosed = false) => {
      const q = await W0().run(fetch, W0().sessionRead(SES.id()));
      if (!q.ok) {
        const busyServer = q.status === 0 || q.status === 429 || q.status >= 500;
        if ([401,403,404,410].includes(q.status)) SES.clear();
        else if (busyServer && SES.authorized() || SES.waiting()) SES.hold();
        else SES.suspend();
        throw new Error((q.code ? q.code + ' · ' : '') + (q.message || 'Lecture de session impossible.'));
      }
      if (!q.data || q.data.sessionId !== SES.id() || !Array.isArray(q.data.orders)) {
        SES.suspend(); throw new Error('Réponse de session incohérente.');
      }
      if (q.data.status === 'OPEN') SES.restore(q.data.orders);
      else {
        SES.clear();
        if (!allowClosed || !q.data.status) throw new Error('Session de retrait non ouverte : ' + String(q.data.status || 'état inconnu'));
      }
      return q.data.status;
    };
    // Relit seule la remise en attente ; rien n'est rejoué, seul le GET est répété.
    let heldRead = null;
    const readWhenFree = c => {
      if (heldRead) return;
      const id = SES.id(); let left = 60;
      const next = () => { heldRead = setTimeout(async () => {
        heldRead = null;
        if (SES.id() !== id || !SES.waiting()) return;
        if (busy) return next();
        busy = true;
        try { await readSession(); c.render(); c.tell('Remise relue par le serveur, vous pouvez continuer.'); }
        catch (e) { if (SES.waiting() && --left > 0) next(); else { if (SES.waiting()) SES.suspend(); c.render(); c.tell(e.message, true); } }
        finally { busy = false; }
      }, 5000); };
      next();
    };
    const currentTab = () => app.querySelector('.v43-nav .tab.active button')?.dataset.id || '';
    // V44_RELAY_RECEIPT_LEASE_V1: scoped to the currently consulted receipt draft.
    const receiptLeaseEnabled=Boolean(embedded&&nativeMount&&state._relay?.canScan);
    const receiptLeaseToken=receiptLeaseEnabled?window.crypto.randomUUID():null;
    const sameReceipt=(a,b)=>Boolean(a&&b&&a.market===b.market&&a.ship===b.ship);
    let receiptLeaseHeld=null,receiptLeaseRead=null,receiptLeaseRow=null,receiptLeasePending=false,receiptLeaseRenewed=0,receiptLeaseError='';
    const receiptLeaseBase=new WeakMap();
    const receiptScope=()=>receiptLeaseEnabled&&!blocked&&state._relay?.receiptDraft?{market:state._relay.receiptDraft.market,ship:state._relay.receiptDraft.ship}:null;
    const receiptLive=()=>Boolean(receiptLeaseRow&&Date.parse(receiptLeaseRow.expires_at)>Date.now());
    const receiptOwn=s=>sameReceipt(s,receiptLeaseHeld)&&sameReceipt(s,receiptLeaseRead)&&receiptLive()&&receiptLeaseRow.mine===true;
    const receiptPath=s=>'/api/admin/workspaces/operations/market/'+encodeURIComponent(s.market)+'/relay-shipments/'+encodeURIComponent(s.ship);
    async function receiptLeaseRequest(s,operation){
      const headers={Accept:'application/json','X-Hub-Task-Session':receiptLeaseToken};
      const options={credentials:'same-origin',cache:'no-store',headers};
      if(operation){options.method='POST';headers['Content-Type']='application/json';options.body=JSON.stringify({operation});}
      const r=await fetch(receiptPath(s)+'/task-lease',options),data=await r.json();
      if(!r.ok)throw Error(data.code||'LEASE_REQUEST_FAILED');return data;
    }
    function paintReceiptLease(){
      if(!receiptLeaseEnabled)return;
      const s=receiptScope(),own=receiptOwn(s),known=sameReceipt(s,receiptLeaseRead),other=known&&receiptLive()&&!receiptLeaseRow.mine;
      for(const b of app.querySelectorAll('[data-do="relay-finish"],[data-do="phone-submit"]')){
        if(!s&&b.dataset.do==='phone-submit'){if(receiptLeaseBase.has(b)){b.disabled=receiptLeaseBase.get(b)||busy;receiptLeaseBase.delete(b);}delete b.dataset.v44RelayLeaseBlocked;continue;}
        if(!receiptLeaseBase.has(b))receiptLeaseBase.set(b,b.disabled);
        b.disabled=receiptLeaseBase.get(b)||busy||!own||(b.dataset.do==='relay-finish'&&!state._relay?.receiptDraft?.scans?.length);
        if(!own)b.dataset.v44RelayLeaseBlocked='true';else delete b.dataset.v44RelayLeaseBlocked;
      }
      const bar=app.querySelector('[data-v44-relay-receipt-lease]');if(!bar)return;
      const msg=bar.querySelector('[data-v44-relay-lease-status]'),claim=bar.querySelector('[data-v44-relay-lease-claim]'),release=bar.querySelector('[data-v44-relay-lease-release]');
      msg.textContent=receiptLeaseError||(!known?'Vérification de la disponibilité…':own?'Pris en charge par vous':other?'Pris en charge par '+receiptLeaseRow.owner:'Disponible · consultation libre');
      claim.hidden=own||other;claim.disabled=!s||!known||busy||receiptLeasePending||own||other;
      release.hidden=!own;release.disabled=!own||busy||receiptLeasePending;
      bar.dataset.mine=String(own);bar.dataset.occupied=String(other||own);
    }
    async function refreshReceiptLease(operation){
      if(!receiptLeaseEnabled||receiptLeasePending||busy)return;
      const s=receiptScope();if(!s)return;
      receiptLeasePending=true;receiptLeaseError='';paintReceiptLease();
      try{
        if(operation==='release'){
          if(receiptOwn(s))await receiptLeaseRequest(s,'release');
          receiptLeaseHeld=null;receiptLeaseRow=null;
        }else if(operation==='claim'){
          await receiptLeaseRequest(s,'claim');receiptLeaseHeld=s;receiptLeaseRenewed=Date.now();
        }else if(receiptOwn(s)&&Date.now()-receiptLeaseRenewed>30000){await receiptLeaseRequest(s,'renew');receiptLeaseRenewed=Date.now();}
        const data=await receiptLeaseRequest(s);
        if(sameReceipt(s,receiptScope())){receiptLeaseRead=s;receiptLeaseRow=data.lease||null;if(!receiptLeaseRow?.mine)receiptLeaseHeld=null;}
      }catch(e){receiptLeaseRead=null;receiptLeaseRow=null;receiptLeaseHeld=null;receiptLeaseError='Réservation indisponible · actualisation nécessaire.';}
      finally{receiptLeasePending=false;paintReceiptLease();}
    }
    async function releaseReceiptLease(s){
      if(!receiptLeaseEnabled||!s)return;
      try{if(sameReceipt(s,receiptLeaseHeld))await receiptLeaseRequest(s,'release');}catch(e){/* expiration serveur; ne pas prétendre avoir libéré */}
      receiptLeaseHeld=null;receiptLeaseRead=null;receiptLeaseRow=null;receiptLeaseError='';
    }
    function receiptLeaseSend(req){
      if(!receiptLeaseEnabled)return fetch;
      const s=receiptScope();
      return (url,options)=>{if(!s||!receiptOwn(s)||req.method!=='POST'||req.url!==receiptPath(s)+'/receive'||url!==req.url||options.method!=='POST'||!sameReceipt(s,receiptScope()))throw Error('Réservation perdue.');const headers=new Headers(options.headers);headers.set('X-Hub-Task-Session',receiptLeaseToken);return fetch(url,{...options,headers});};
    }
    if(receiptLeaseEnabled){
      window.V44RelayReceiptLease={mount(bar){
        if(!bar)return;
        bar.querySelector('[data-v44-relay-lease-claim]').onclick=()=>void refreshReceiptLease('claim');
        bar.querySelector('[data-v44-relay-lease-release]').onclick=()=>void refreshReceiptLease('release');
        paintReceiptLease();void refreshReceiptLease();
      }};
      setInterval(()=>{paintReceiptLease();void refreshReceiptLease();},3000);
    }

    // C19 : le scan ouvre un manifeste serveur (GET) ; les scans suivants constituent une saisie locale,
    // sans attester ni rendre disponibles les articles avant le POST unique de réception.
    const receiptScan = async c => {
      const code = val(c, '#phoneScan');
      if (!code) throw new Error('Scanner une KOMBOX arrivée ou son article.');
      const R = state._relay;
      if (SES.active()) throw new Error('Quitter la session de remise avant de réceptionner.');
      if (R.marketCodes?.length !== 1) throw new Error('Marché physique du relais non déterminé.');
      const market = R.marketCodes[0], A = window.V43RelayAdapter;
      let d = R.receiptDraft;
      if (!d) {
        const x = await A.lookup(fetchJson, R, 'box', { market, code });
        if (x.denied || x.unavailable || !x.box || x.stage !== 'local_delivery') throw new Error('KOMBOX non réceptionnable dans ce relais.');
        const shipment = R.kombox?.markets?.[market]?.shipments?.find(s => s.reference === x.shipment && s.receivable);
        const box = shipment?.boxes?.find(b => b.ref === x.box);
        if (!box?.unitId || !x.items?.length || x.items.some(i => !i.itemId || i.attested || !Number.isSafeInteger(i.expected) || i.expected < 1)) throw new Error('Manifeste non disponible ou déjà attesté. Consulter le dossier.');
        const lines = box.orders.flatMap(o => o.items.map(i => ({ ...i, order: o.ref })));
        const items = x.items.map(i => {
          const line = lines.find(l => l.itemId === i.itemId);
          if (!line || line.expected !== i.expected || line.received != null) throw new Error('Le manifeste a changé. Actualiser le poste.');
          return { ...i, order: line.order };
        });
        if (items.length !== lines.length || new Set(items.map(i => i.itemId)).size !== items.length) throw new Error('Manifeste incomplet. Actualiser le poste.');
        R.receiptDraft = { market, ship: x.shipment, box: x.box, unitId: box.unitId, items, scans: [], proof: '', gap: false };
        wipe(c, '#phoneScan'); c.render(); c.tell('KOMBOX reconnue ; scanner les articles du manifeste.');
        return;
      }
      if (d.market !== market) throw new Error('Marché de la KOMBOX hors périmètre.');
      if(receiptLeaseEnabled&&!receiptOwn(receiptScope()))throw Error('Prenez en charge cette réception avant de scanner.');
      const x = await A.lookup(fetchJson, R, 'label', { market, code });
      if (x.denied || x.unavailable || x.type !== 'ARTICLE' || !x.labelId || x.boxUnitId !== d.unitId) throw new Error('Étiquette hors de la KOMBOX active.');
      const line = d.items.find(i => i.itemId === x.itemId);
      if (!line) throw new Error('Article absent du manifeste.');
      if (d.scans.some(i => i.labelId === x.labelId)) throw new Error('Étiquette déjà scannée.');
      if (d.scans.filter(i => i.itemId === x.itemId).length >= line.expected) throw new Error('Quantité attendue déjà atteinte.');
      d.proof = val(c, '#v43ReceiptProof');
      d.gap = c.$('#v43ReceiptGap')?.checked === true;
      d.scans.push({ labelId: x.labelId, itemId: x.itemId, code });
      wipe(c, '#phoneScan'); c.render(); c.tell('Article reconnu ; réception non encore attestée.');
    };
    document.addEventListener('keydown', ev => {
      // Ne pas modifier le moteur Hub partagé : capter Entrée sur le scanner du poste relais.
      if (ev.key !== 'Enter' || ev.target?.id !== 'phoneScan') return;
      ev.preventDefault(); ev.stopImmediatePropagation();
      document.querySelector('[data-do="phone-submit"]')?.click();
    }, true);
    const GESTURES = {
      'relay-local-receipt': (c, id, b) => {
        if (currentTab() !== 'tri' || state._relay.receiptDraft || SES.active()) throw new Error('Terminer le contrôle en cours.');
        const market = state._relay.marketCodes[0];
        const row = state._relay.workspace?.markets[market]?.localReceiptPending?.find(x => x.ref === id);
        const card = b?.closest('[data-v44-local-receipt]');
        const note = String(card?.querySelector('[data-local-note]')?.value || '').trim();
        if (!row || !card || card.dataset.v44LocalReceipt !== id) throw new Error('Commande absente de la file serveur.');
        if (!card.querySelector('[data-local-proof]')?.checked || !note || note.length > 500) throw new Error('Attester la réception physique et saisir une référence ou observation.');
        return { req: W0().receiveLocalOrder(row.id, note), verify: () => { const queue = state._relay.workspace?.markets[market]?.localReceiptPending; return Array.isArray(queue) && !queue.some(x => x.id === row.id); } };
      },
      'relay-finish': (c, id) => {
        const d = state._relay.receiptDraft;
        if (!d || d.box !== id) throw new Error('Scanner d’abord la KOMBOX à réceptionner.');
        if(receiptLeaseEnabled&&!receiptOwn(receiptScope()))throw Error('Prenez en charge cette réception avant confirmation.');
        const proof = val(c, '#v43ReceiptProof'), gap = c.$('#v43ReceiptGap')?.checked === true;
        if (!proof) throw new Error('Renseigner la référence de preuve.');
        if (!d.scans.length && !gap) throw new Error('Scannez les articles reçus. Si la KOMBOX est vide, cochez « Clôturer avec écart ».');
        // KOMBOX arrivée vide : non-réception déclarée, bornée à cette KOMBOX.
        if (!d.scans.length) return { req: W0().receiveShipment(d.market, d.ship, { declare_unreceived: true, box_reference: d.box, proof_ref: proof }), done: () => { delete state._relay.receiptDraft; } };
        if (!gap && d.items.some(i => d.scans.filter(x => x.itemId === i.itemId).length !== i.expected)) throw new Error('Scan incomplet : terminer le contrôle ou déclarer explicitement l’écart.');
        return { req: W0().receiveShipment(d.market, d.ship, { scanned_labels: d.scans.map(x => x.code), close_with_gap: gap, proof_ref: proof }), done: () => { delete state._relay.receiptDraft; } };
      },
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
      'pickup-attest-local': (c, ref) => {
        if (currentTab() !== 'pickup' || !SES.id() || !SES.authorized()) throw new Error('Vérifier d’abord la session de retrait.');
        if (!SES.localUnits().some(unit => unit.ref === ref && unit.selected === false)) throw new Error('Unité locale absente ou déjà attestée dans la session serveur.');
        return { req: W0().sessionScan(SES.id(), { code: 'ARTICLE:' + ref }),
          verify: () => SES.localUnits().some(unit => unit.ref === ref && unit.selected === true) };
      },
      'pickup-finish': () => { if (!SES.id() || !SES.authorized()) throw new Error('Vérifier d’abord la session de retrait.'); if (!SES.scanned()) throw new Error('Scanner au moins un article avant confirmation.'); return { req: W0().sessionConfirm(SES.id()), done: () => SES.clear() }; },
    };
    window.V43HubGestures = {
      has: a => Object.prototype.hasOwnProperty.call(GESTURES, a) || a === 'pickup-open' || a === 'pickup-cancel' || a === 'relay-receipt-cancel',
      run: async (a, id, b, c) => {
        if (blocked) return;
        if (busy) return c.tell('Un envoi est déjà en cours.', true);
        if (state._relay?.canScan !== true) return c.tell('Poste en consultation.', true);
        const isReceipt = a === 'relay-finish' || a === 'relay-receipt-cancel' || (a === 'phone-submit' && currentTab() === 'tri');
        if ((state._relay.receiptDraft && !isReceipt) || (SES.active() && (isReceipt || !pickupActions.has(a)))) {
          return c.tell(finishCurrent(), true);
        }
        if (a === 'relay-receipt-cancel') { const scope=receiptScope();busy=true;try{await releaseReceiptLease(scope);delete state._relay.receiptDraft;c.render();}finally{busy=false;paintReceiptLease();}return; }
        if (a === 'phone-submit' && currentTab() === 'tri') {
          busy = true; if (b) b.disabled = true;
          try { await receiptScan(c); } catch (e) { c.tell(e.message, true); }
          finally { busy = false; if (b && b.isConnected) b.disabled = false; paintReceiptLease();void refreshReceiptLease(); }
          return;
        }
        if (a === 'pickup-open') { if (SES.active()) return c.tell('Une session est déjà active.', true); if (state._relay.receiptDraft) return c.tell('Terminer ou quitter le contrôle de la KOMBOX.', true); SES.prepare(id); c.render(); return; }
        if (a === 'pickup-cancel' && !SES.id()) { SES.clear(); c.render(); return; }
        if (SES.id() && !SES.authorized() && a === 'pickup-cancel') {
          return c.tell('Relire la session avant de l’annuler.', true);
        }
        if (a === 'pickup-auth' && SES.id()) {
          busy = true; if (b) b.disabled = true;
          wipe(c, '#pickupCode');
          try {
            let closed = null;
            try { closed = await readSession(true); }
            catch (e) {
              if (!SES.id()) { invalidate(true); return; }
              SES.suspend(); c.render(); c.tell(e.message, true); return;
            }
            try { await reread(); c.tell(closed === 'CONSUMED' ? 'Remise bien enregistrée : le client peut partir.' : 'Session relue par le serveur.'); }
            catch (e) { invalidate(true); }
          }
          finally { busy = false; if (b && b.isConnected) b.disabled = false; }
          return;
        }
        let g;
        try { g = a === 'pickup-cancel' ? { req: W0().sessionCancel(SES.id()), done: () => SES.clear() } : GESTURES[a](c, id, b); } catch (e) { return c.tell(e.message, true); }
        busy = true; if (b) b.disabled = true;
        try {
          const scope=a==='relay-finish'?receiptScope():null;
          const r = await W0().run(a==='relay-finish'?receiptLeaseSend(g.req):a==='v43-confirm-cash'&&window.V44RelayCashLeaseSend?window.V44RelayCashLeaseSend(g.req,fetch):fetch, g.req);
          if(r.ok&&a==='relay-finish')await releaseReceiptLease(scope);
          if (uncertain(r)) {
            if (SES.id() && pickupActions.has(a)) {
              SES.suspend(); wipe(c, '#phoneScan');
              SES.note?.('Connexion coupée : on ne sait pas encore si la remise est enregistrée. Relisez-la avant toute autre action, ne demandez pas de nouveau code.'); c.render();
              return c.tell('Résultat non confirmé. Relisez la remise.', true);
            }
            if (a === 'pickup-auth') wipe(c, '#pickupCode');
            invalidate(true); return;
          }
          if (!r.ok) {
            const plain = a === 'pickup-auth' && pickupText(r);
            if (plain) { const typed = val(c, '#pickupCode'); SES.note?.(plain); c.render(); const field = c.$('#pickupCode'); if (field) field.value = typed; return c.tell(plain, true); }
            return c.tell((r.code ? r.code + ' · ' : '') + r.message, true);
          }
          if (g.done) g.done(r, c);
          // Relecture serveur de la session (GET #5406) : les compteurs affichés sont ceux du serveur, jamais une liste gardée en local.
          try { if (SES.id()) await readSession(); }
          catch (e) {
            if (!SES.id()) { invalidate(); return; }
            c.render();
            if (SES.waiting()) { readWhenFree(c); return c.tell('Enregistré. Serveur momentanément occupé : la remise se relit toute seule, ne scannez rien.', true); }
            return c.tell('Enregistré par le serveur ; session non relue. ' + e.message + ' Utilisez Vérifier le code sans saisir de nouveau code.', true);
          }
          try { await reread(); if (g.verify && !g.verify()) throw new Error('Réception non confirmée par la file serveur.'); c.tell('Enregistré par le serveur ; lecture rafraîchie.'); }
          catch (e) { invalidate(); }
        } finally { busy = false; if (b && b.isConnected) b.disabled = false; paintReceiptLease();void refreshReceiptLease(); }
      },
    };
    new MutationObserver(sync).observe(app, { childList: true });
    // Consultation : l'écran le dit une fois, sans montrer un scanner inutilisable.
    if (state._relay && state._relay.canScan !== true && document.body?.dataset) document.body.dataset.relayReading = /[?&]v44_shell=1/.test(location.search) ? 'shell' : '';
    if (nativeMount) native = nativeMount(state, trackingAccess);
    else if (document.body?.dataset?.relayReading === 'shell' && window.V43RelaySupervision) native = window.V43RelaySupervision.mount(app, state);
    else window.V43HubRender(state);
    if (step) app.querySelector('[data-do="v43-tab"][data-id="'+(step==='G09'?'tri':'pickup')+'"]')?.click();
    sync();
    if (!embedded) window.parent.postMessage({ type: 'km-v43-relay-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { denied(); return; }
    app.innerHTML = '<section class="card"><h2>Lecture impossible</h2><p class="muted">Les données du Comptoir Relais ne sont pas disponibles pour le moment.</p></section>';
    console.error('v43-relay', err);
  } finally {
    if (nativeMount) document.documentElement.style.visibility = '';
  }
})();
