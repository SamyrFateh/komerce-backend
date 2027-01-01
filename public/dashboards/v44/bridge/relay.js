/* Project the Relay API into the embedded V44 workstation. */
(function () {
  'use strict';

  /** Montant {amount, currency} projeté par relay-adapter : devise réelle du marché, même format que cashLabel ; absent = « Non disponible », jamais « [object Object] ». */
  const amountLabel = value => value && typeof value === 'object' && value.amount != null && value.currency
    ? new Intl.NumberFormat('fr-FR').format(value.amount) + ' ' + value.currency
    : (typeof value === 'string' && value ? value : 'Non disponible');
  window.KomerceV44RelayAmountLabel = amountLabel;

  // #5795 — projection pure, commande mère et lignes commerciales. Ne jamais
  // attribuer une preuve physique à un ordinal sans preuve serveur unitaire.
  const trackingLabels = Object.freeze({pending:'En attente',confirmed:'Confirmée',ordered:'Achat en cours',preparation:'En préparation',shipped:'Expédiée',in_transit:'En transit',available:'Disponible au relais',collected:'Remise effectuée',cancelled:'Annulée',refunded:'Remboursée'});
  const trackingNumber = value => value == null || value === '' || typeof value === 'boolean' || !Number.isSafeInteger(Number(value)) || Number(value)<0 ? null : Number(value);
  function trackingFacts(order) {
    const lines = Array.isArray(order.items) ? order.items : [];
    const sum = key => !lines.length || lines.some(i=>trackingNumber(i[key])===null) ? null : lines.reduce((n,i)=>n+trackingNumber(i[key]),0);
    return {total:sum('quantity'),ready:sum('ready'),handed:sum('handed'),received:sum('received')};
  }
  function trackingStatus(order) {
    const f=trackingFacts(order);
    if (['cancelled','refunded'].includes(order.status)) return trackingLabels[order.status];
    if (f.total!=null && f.total>0 && f.handed===f.total) return 'Remise complète';
    if (f.ready>0 && f.total!=null && f.handed!=null) return f.ready+f.handed===f.total ? 'Articles restants disponibles' : 'Disponibilité partielle';
    if (f.handed>0) return 'Remise partielle';
    if (order.payment_status==='pending') return 'Paiement attendu';
    // Un état global ne prouve pas une disponibilité physique.
    if (['available','collected'].includes(order.status)) return 'Situation physique à vérifier';
    return trackingLabels[order.status] || 'Situation non disponible';
  }
  window.KomerceV44RelayTrackingFacts=trackingFacts;
  window.KomerceV44RelayTrackingStatus=trackingStatus;
  // Tracking is a protected read model; operational eligibility is always
  // checked again against the counter projection before opening a gesture.
  function counterTask(order, market) {
    if(!order||order.market!==market||['cancelled','refunded'].includes(order.state))return null;
    if(order.cashPending===true&&order.paid===false&&order.rail==='cash')return 'cash';
    if(order.paid===true&&trackingNumber(order.facts?.ready)>0)return 'pickup';
    return null;
  }
  window.KomerceV44RelayCounterTask=counterTask;
  // Only current server-projected facts, not reconstructed historical events.
  function pickupFacts(rows) {
    if (!Array.isArray(rows)) return {ready:null,handed:null};
    const paid=rows.filter(o=>o.paid===true);
    const count=key=>paid.some(o=>trackingNumber(o.facts?.[key])===null)?null:paid.filter(o=>trackingNumber(o.facts[key])>0).length;
    return {ready:count('ready'),handed:count('handed')};
  }
  window.KomerceV44RelayPickupFacts=pickupFacts;

  window.KomerceV44Relay = function connect(state, trackingAccess = null) {
    const initialMarket = window.frameElement.dataset.hubMarket;
    if (!state._relay.canScan || !state._relay.relaisId || state._relay.marketCodes.length !== 1 ||
        state._relay.marketCodes[0] !== initialMarket) throw new Error('Affectation relais indisponible.');
    const session = window.V43RelaySession;
    const nativeRender = render;
    const nativeAction = action;
    // KOMERCE_V44_SAV_TAB: extend the existing relay navigation, never the frozen mock.
    const savRenderer = window.KomerceCanonicalOperationsWorkspace?.renderRelayReturnRequests;
    const savUI = window.KomerceCanonicalUI;
    if (!savRenderer || !savUI?.Section || !savUI?.DataTable) throw new Error('Espace SAV indisponible.');
    const pickupIndex = v43Tabs.findIndex(([key]) => key === 'pickup');
    if (pickupIndex < 0 || v43Tabs.some(([key]) => key === 'sav')) throw new Error('Navigation SAV incohérente.');
    v43Tabs.splice(pickupIndex + 1, 0, ['sav', 'Retours & SAV']);
    if (trackingAccess) {
      // Accueil V44 devient une consultation par commande, pas une liste nominative.
      v43Tabs.splice(v43Tabs.findIndex(([key])=>key==='desk'),1,['tracking','Comptoir client']);
    }
    const nativeRelayPage = relayPage;
    let savSlot = null, savWritePending = false;
    // V44_RELAY_ORDER_LEASE_V1: explicit take/release, per-order and per-post.
    const orderLeaseToken=crypto.randomUUID();
    let orderHeld=null,orderBusy=false;const orderViews=new Set();
    const orderKey=(kind,ref)=>kind+':'+ref;
    function orderEndpoint(kind,ref){return '/api/relay/task-leases/'+encodeURIComponent(kind)+'/'+encodeURIComponent(ref);}
    async function orderLeaseCall(kind,ref,operation){const headers={'Accept':'application/json','X-Hub-Task-Session':orderLeaseToken};const opts={credentials:'same-origin',headers};if(operation){opts.method='POST';headers['Content-Type']='application/json';opts.body=JSON.stringify({operation});}const r=await fetch(orderEndpoint(kind,ref),opts);if(!r.ok)throw Error('Réservation indisponible ('+r.status+').');return r.json();}
    function orderOwn(v){return v.known&&v.row?.mine===true&&Date.parse(v.row.expires_at)>Date.now()&&orderHeld===orderKey(v.kind,v.ref);}
    function paintOrder(v){if(!v.bar.isConnected)return;const own=orderOwn(v),other=v.known&&v.row&&Date.parse(v.row.expires_at)>Date.now()&&!v.row.mine;v.bar.dataset.mine=String(own);v.bar.dataset.occupied=String(Boolean(own||other));v.status.textContent=v.error||(!v.known?'Vérification…':own?'Pris en charge par vous':other?'Pris en charge par '+v.row.owner:orderHeld?'Libérez le dossier en cours.':'Disponible · consultation libre');v.claim.hidden=own||Boolean(other);v.claim.disabled=orderBusy||v.pending||!v.known||Boolean(other)||Boolean(orderHeld&&orderHeld!==orderKey(v.kind,v.ref));v.release.hidden=!own;v.release.disabled=orderBusy||v.pending||!own;for(const b of v.controls()){if(!b)continue;if(!own){if(!b.hasAttribute('data-v44-order-blocked')){b.dataset.v44OrderBase=String(b.disabled);b.dataset.v44OrderBlocked='true';}b.disabled=true;}else if(b.hasAttribute('data-v44-order-blocked')){b.disabled=b.dataset.v44OrderBase==='true';delete b.dataset.v44OrderBase;delete b.dataset.v44OrderBlocked;}}}
    async function refreshOrder(v,operation){if(!v.bar.isConnected||orderBusy||v.pending)return;v.pending=true;v.error='';if(operation)orderBusy=true;paintOrder(v);try{const key=orderKey(v.kind,v.ref);if(operation==='claim'){if(orderHeld&&orderHeld!==key)throw Error('Libérez le dossier en cours.');await orderLeaseCall(v.kind,v.ref,'claim');orderHeld=key;v.renewed=Date.now();}else if(operation==='release'){await orderLeaseCall(v.kind,v.ref,'release');if(orderHeld===key)orderHeld=null;}else if(orderOwn(v)&&Date.now()-v.renewed>30000){await orderLeaseCall(v.kind,v.ref,'renew');v.renewed=Date.now();}const data=await orderLeaseCall(v.kind,v.ref);v.known=true;v.row=data.lease||null;if(orderHeld===key&&!v.row?.mine)orderHeld=null;}catch(e){v.known=false;v.error=e.message;}finally{v.pending=false;if(operation)orderBusy=false;for(const item of orderViews)paintOrder(item);}}
    function mountOrderLease(host,kind,ref,controls){if(!host||!ref)return null;const prev=[...orderViews].find(v=>v.host===host&&v.kind===kind);if(prev?.ref===ref&&prev.bar.isConnected){paintOrder(prev);return prev;}if(prev){if(orderHeld===orderKey(prev.kind,prev.ref)&&prev.ref!==ref){prev.status.textContent='Libérez le dossier en cours.';return prev;}prev.bar.remove();orderViews.delete(prev);}const bar=document.createElement('div');bar.className='panel';bar.dataset.v44RelayOrderLease=kind;const status=document.createElement('p');status.setAttribute('role','status');const claim=document.createElement('button'),release=document.createElement('button');for(const b of [claim,release]){b.type='button';b.className='btn';}claim.dataset.v44OrderClaim='true';release.dataset.v44OrderRelease='true';claim.textContent='Prendre en charge';release.textContent='Libérer';bar.append(status,claim,release);host.prepend(bar);const v={host,bar,status,claim,release,kind,ref,controls,known:false,row:null,renewed:0};orderViews.add(v);claim.onclick=()=>void refreshOrder(v,'claim');release.onclick=()=>void refreshOrder(v,'release');paintOrder(v);void refreshOrder(v);return v;}
    function orderLeaseView(kind,ref){return [...orderViews].find(v=>v.kind===kind&&v.ref===ref&&v.bar.isConnected);}
    async function orderLeaseSend(kind,ref,send,url,options){const v=orderLeaseView(kind,ref);if(!v||!orderOwn(v)||orderBusy)throw Error('Prenez en charge ce dossier.');const headers=new Headers(options.headers);headers.set('X-Hub-Task-Session',orderLeaseToken);orderBusy=true;try{const r=await send(url,{...options,headers});if(r.ok){try{await orderLeaseCall(kind,ref,'release');orderHeld=null;v.row=null;}catch{v.known=false;v.error='Enregistré ; libération à confirmer.';}}return r;}finally{orderBusy=false;paintOrder(v);void refreshOrder(v);}}
    setInterval(()=>{for(const v of orderViews){if(!v.bar.isConnected){orderViews.delete(v);continue;}paintOrder(v);void refreshOrder(v);}},3000);

    relayPage = () => S.relayTab === 'tracking'
      ? v43Nav() + '<section class="card" data-v44-relay-tracking></section>'
      : S.relayTab === 'sav'
      ? v43Nav() + '<section class="card" data-v44-relay-sav></section>'
      : nativeRelayPage();
    function mountSav() {
      const slot = app.querySelector('[data-v44-relay-sav]');
      if (!slot) return;
      if (savSlot) { slot.replaceWith(savSlot); return; }
      savSlot = slot;
      // Single canonical G8 cash-handoff entry; no monetary writer in SAV.
      // The standalone G8 screen rechecks the authenticated relay and activation flags.
      const refundLink=document.createElement('a');
      refundLink.href='/g8-remboursements.html';refundLink.target='_top';
      refundLink.className='kmc-link-primary';refundLink.dataset.g8RefundLink='true';
      refundLink.textContent='Rendre l’argent d’un remboursement';
      refundLink.addEventListener('click',event=>{if(savWritePending){event.preventDefault();tell('Terminez le geste SAV en cours.',true);}});
      const actions=document.createElement('div');actions.className='v44-sav-actions';actions.append(refundLink);
      const returnHost=document.createElement('div');slot.append(actions,returnHost);
      const scoped = {
          fetch: (url, options) => {
            // KOMERCE_SAV_SRCDOC_ORIGIN: location.origin is null in about:srcdoc.
            const origin = window.parent.location.origin;
            if (window.origin !== origin || !/^https?:\/\//.test(origin))
              throw new Error('Action SAV hors périmètre.');
            const path = new URL(url, origin);
            if (path.origin !== origin || path.username || path.password || !/^\/api\/relay\/returns(?:\/|$)/.test(path.pathname))
              throw new Error('Action SAV hors périmètre.');
            return fetch(path.href, { ...options, credentials: 'same-origin' });
          },
      };
      savRenderer(returnHost, savUI, document, {
        embedded: true, // KOMERCE_SAV_EMBEDDED_LOOKUP
        orderLease:(host,ref,controls)=>mountOrderLease(host,'relay_sav',ref,controls),
        fetch: async (url, options) => {
          const writing = String(options?.method || 'GET').toUpperCase() !== 'GET';
          if (writing && (savWritePending || S.relayTab !== 'sav')) throw new Error('Terminez le geste SAV en cours.');
          if (writing) savWritePending = true;
          try {const p=new URL(url,window.parent.location.origin).pathname;if(writing&&(p==='/api/relay/returns'||p==='/api/relay/returns/intake')){const b=typeof options.body==='string'?JSON.parse(options.body):options.body;const ref=p.endsWith('/intake')?returnHost.querySelector('[data-relay-intake-request]')?.selectedOptions[0]?.dataset.orderReference:b.order_reference;return await orderLeaseSend('relay_sav',ref,scoped.fetch,url,options);}return await scoped.fetch(url,options);}
          finally { if (writing) savWritePending = false; }
        },
      });
    }
    let trackingSlot=null, trackingRevision=0, openingOperation=false, historyReference='';
    // Parent navigation may not abandon a physical control or an in-flight writer.
    window.KomerceV44RelayCanLeave=()=>!orderHeld&&!orderBusy&&!session.active()&&!state._relay.receiptDraft&&!savWritePending&&!openingOperation&&!window.V43HubGestures.isBusy?.();
    // Open a native operational reader, never a transaction. The exact
    // order must still qualify in the fresh, scoped operational projection.
    async function openCounterOrder(reference, expected) {
      if(!trackingAccess||tab()!=='tracking'||openingOperation||session.active()||state._relay.receiptDraft||savWritePending)return;
      openingOperation=true;trackingRevision++;
      try {
        await trackingAccess.load();
        const matches=orders().filter(o=>o.ref===reference&&o.market===initialMarket);
        const task=matches.length===1?counterTask(matches[0],initialMarket):null;
        if(!task||task!==expected){
          trackingAccess.clear();tell('Aucune action correspondante à confirmer pour cette commande.',true);return;
        }
        trackingSlot=null;S.relayTab=task;scannerEnabled=false;v43Receipt=null;
        if(task==='cash')v43SelectedOrder=reference;
        render();
        if(task==='pickup')await action('pickup-open',reference,app.querySelector('[data-do="pickup-open"][data-id="'+CSS.escape(reference)+'"]'));
      }catch(e){
        if(tab()==='tracking')trackingAccess.clear();
        tell('Ouverture du dossier indisponible. Réessayez.',true);
      }finally{openingOperation=false;if(tab()==='tracking'){trackingSlot=null;render();}}
    }
    const numberLabel=v=>trackingNumber(v)===null?'Non disponible':String(v);
    function mountTracking() {
      const slot=app.querySelector('[data-v44-relay-tracking]');
      if (!slot) return;
      if (trackingSlot) { slot.replaceWith(trackingSlot); return; }
      trackingSlot=slot;
      const make=(tag,cls,value)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(value!=null)node.textContent=String(value);return node;};
      const button=(label)=>{const b=make('button','btn',label);b.type='button';return b;};
      const head=make('h2','','Commandes du relais');
      const form=make('form','row');
      const input=make('input');input.type='search';input.maxLength=120;input.placeholder='Référence commande ou article';input.autocomplete='off';input.setAttribute('aria-label','Référence commande ou article');
      const select=make('select');select.setAttribute('aria-label','État de commande');
      // V44_RELAY_REGISTER_LETTER_V1: operational vocabulary, not Hub stages.
      const activeStatuses='pending,available';
      select.dataset.v44CounterStatus='';
      for(const [value,label] of [[activeStatuses,'À traiter'],['preparation','Bientôt en départ'],['shipped,in_transit','En approche'],['','Toutes les commandes']]){const opt=make('option','',label);opt.value=value;select.append(opt);}
      const search=button('Rechercher');search.type='submit';search.dataset.v44CounterSearch='';form.append(input,select,search);
      const summary=make('p','muted');summary.setAttribute('role','status');
      const rows=make('div','v44-counter-register');const pager=make('div','row');const prev=button('Précédent'),next=button('Suivant');pager.append(prev,next);
      const columns=make('div','v44-counter-columns');columns.setAttribute('aria-hidden','true');columns.append(make('span','','Commande'),make('span','','Prêts / total'),make('span','','Action'));
      slot.dataset.v44CompactRegister='';slot.append(head,form,summary,columns,rows,pager);
      let offset=0,reference=historyReference,status=historyReference?'':activeStatuses,activeIdentity=null,exactHistory=historyReference;
      historyReference='';input.value=reference;select.value=status;
      const clearIdentity=()=>{if(activeIdentity){activeIdentity.clear();activeIdentity=null;}};
      const identityControl=(detail,order)=>{
        const area=make('div','row'),out=make('div','muted');
        const reveal=button('Consulter l’identité du client');out.setAttribute('role','status');
        area.append(reveal,out);let revision=0,opened=false;
        const clear=()=>{revision++;opened=false;out.replaceChildren();reveal.disabled=false;reveal.textContent='Consulter l’identité du client';};
        const entry={clear};
        detail.addEventListener('toggle',()=>{if(!detail.open){clear();if(activeIdentity===entry)activeIdentity=null;}});
        reveal.addEventListener('click',async()=>{
          if(opened){clear();if(activeIdentity===entry)activeIdentity=null;return;}
          if(!detail.open||tab()!=='tracking'||trackingSlot!==slot)return;
          clearIdentity();activeIdentity=entry;
          const seq=++revision;reveal.disabled=true;out.textContent='Consultation…';
          try{
            const res=await fetch('/api/relay/tracking/'+encodeURIComponent(order.id)+'/identity',{
              method:'POST',credentials:'same-origin',cache:'no-store',
              headers:{Accept:'application/json','Content-Type':'application/json'},body:'{}'});
            if(!res.ok)throw Error('Consultation refusée');
            const data=await res.json();
            if(seq!==revision||!detail.open||!area.isConnected||tab()!=='tracking'||trackingSlot!==slot)return;
            out.replaceChildren(make('strong','',typeof data.name==='string'?data.name:'Nom non renseigné'),make('p','muted',typeof data.phone==='string'?data.phone:'Téléphone non renseigné'));
            opened=true;reveal.textContent='Masquer l’identité';
          }catch(e){if(seq===revision&&detail.open&&area.isConnected&&tab()==='tracking'&&trackingSlot===slot)out.textContent='Consultation indisponible.';}
          finally{if(seq===revision)reveal.disabled=false;}
        });
        return area;
      };
      const card=order=>{
        const f=trackingFacts(order),article=make('article','relay-order-card');
        article.dataset.trackingOrder=order.reference;
        const detail=make('details','v44-physical-dossier');detail.dataset.v44CounterDossier='';const heading=make('summary','v44-tracking-heading');
        // Exclusive detail: the customer counter never leaves several identities
        // or operational contexts expanded simultaneously.
        detail.addEventListener('toggle',()=>{
          if(!detail.open)return;
          for(const other of rows.querySelectorAll('[data-v44-counter-dossier][open]'))if(other!==detail)other.open=false;
        });
        const title=make('div','grow v44-tracking-reference');title.append(make('strong','code',order.reference));
        const metrics=make('div','v44-counter-quantity',numberLabel(f.ready)+' / '+numberLabel(f.total));metrics.setAttribute('aria-label','Articles disponibles / commandés');
        heading.append(title,metrics);
        detail.append(heading,make('p','muted',order.payment_status==='paid'?'Paiement confirmé':order.payment_status==='pending'?'Paiement attendu':'Paiement : non disponible'));
        if(order.created_at)detail.append(make('p','muted','Commande du '+new Date(order.created_at).toLocaleDateString('fr-FR')));
        detail.append(make('p','muted','Articles remis : '+numberLabel(f.handed)));
        if(Number(order.incidents_open)>0)detail.append(make('p','notice warn',String(order.incidents_open)+' incident(s) ouvert(s)'));
        const items=make('details','v44-counter-articles');items.append(make('summary','', 'Articles et références ('+String((order.items||[]).length)+')'));
        for(const item of order.items||[]){
          const line=make('div','relay-order-unit v34-surface');line.dataset.trackingItem=item.id;
          const meta=make('div','relay-unit-meta grow');meta.append(make('strong','',item.product||'Article non disponible'));
          if(typeof item.variant==='string'&&item.variant.trim())meta.append(make('small','muted',item.variant));
          // Only the actual projected same-origin media; never fetch a substitute.
          const presentation=window.KomerceV44LogisticsPresentation;
          if(presentation?.productThumbnail)line.append(presentation.productThumbnail(document,item.image_url,window.parent.location.origin));
          const refs=(item.article_references||[]).map(u=>u.article_short_reference).filter(Boolean);
          if(refs.length)meta.append(make('small','muted',refs.join(' · ')));
          meta.append(make('small','muted','Quantité '+numberLabel(item.quantity)+' · Expédiés '+numberLabel(item.shipped)+' · Reçus '+numberLabel(item.received)));
          meta.append(make('small','muted','Disponibles '+numberLabel(item.ready)+' · Remis '+numberLabel(item.handed)));
          line.append(meta);items.append(line);
        }
        // The tracking reader does not certify cash eligibility. Offer a
        // counter read only, then require cashPending on the actual order.
        const candidate=!['cancelled','refunded'].includes(order.status)
          ? order.payment_status==='pending'?'cash':order.payment_status==='paid'&&f.ready>0?'pickup':null : null;
        if(candidate){
          const open=button(candidate==='cash'?'Encaisser':'Remettre');
          open.dataset.counterOrder=order.reference;
          open.addEventListener('click',()=>openCounterOrder(order.reference,candidate));
          open.dataset.counterGesture=candidate;
          open.dataset.v44ActionTone=candidate==='cash'?'cash':'receive';
          article.dataset.counterGesture=candidate;
          article.append(open);
        }else{
          const label=order.status==='collected'?'Remise effectuée':['cancelled','refunded'].includes(order.status)?'Dossier clos':order.status==='preparation'?'Bientôt en départ':['shipped','in_transit'].includes(order.status)?'En approche':'Consulter';
          article.append(make('span','v44-counter-no-action',label));
        }
        if((order.items||[]).length)detail.append(items);
        const identity=make('details','v44-counter-identity');identity.append(make('summary','', 'Identité client · consultation protégée'),identityControl(detail,order));
        identity.addEventListener('toggle',()=>{if(!identity.open)clearIdentity();});
        detail.append(identity);
        article.prepend(detail);return article;
      };
      async function load(){
        clearIdentity();
        const seq=++trackingRevision;
        slot.removeAttribute('data-v44-counter-loaded');summary.textContent='Lecture des commandes…';rows.replaceChildren();prev.disabled=true;next.disabled=true;
        try{
          const q=new URLSearchParams({reference,status,limit:'30',offset:String(offset)});
          const res=await fetch('/api/relay/tracking?'+q.toString(),{credentials:'same-origin',headers:{Accept:'application/json'},cache:'no-store'});
          if(!res.ok)throw Error('Lecture indisponible');
          const data=await res.json();
          if(seq!==trackingRevision||tab()!=='tracking'||trackingSlot!==slot)return;
          if(!Array.isArray(data.orders)||data.offset!==offset||data.limit!==30||typeof data.has_more!=='boolean')throw Error('Lecture incohérente');
          for(const order of data.orders)rows.append(card(order));
          summary.textContent=data.orders.length?(offset+1)+'–'+(offset+data.orders.length)+' commandes affichées':'Aucune commande dans ce périmètre.';
          if(exactHistory){
            // History links open only the requested dossier, never a partial
            // match or a physical pickup action. Identity stays closed.
            const matches=[...rows.children].filter(row=>row.dataset.trackingOrder===exactHistory);
            if(matches.length===1){const dossier=matches[0].querySelector('[data-v44-counter-dossier]');if(dossier)dossier.open=true;}
            else summary.textContent+=' · Référence exacte non retrouvée sur cette page.';
          }
          prev.disabled=offset===0;next.disabled=!data.has_more;pager.hidden=prev.disabled&&next.disabled;slot.dataset.v44CounterLoaded=JSON.stringify({reference,status,offset});
        }catch(e){if(seq===trackingRevision&&tab()==='tracking'&&trackingSlot===slot)summary.textContent='Suivi indisponible. Réessayez la recherche.';}
      }
      // V44_COUNTER_TRANSVERSE_SEARCH: same handler for click and keyboard submit.
      const submitSearch=ev=>{ev.preventDefault();exactHistory='';reference=input.value.trim();status=reference?'':select.value;if(reference)select.value='';offset=0;load();};
      search.addEventListener('click',submitSearch);
      form.addEventListener('submit',submitSearch);
      prev.addEventListener('click',()=>{offset=Math.max(0,offset-30);load();});
      next.addEventListener('click',()=>{offset+=30;load();});
      load();
    }
    const readActions = new Set(['v43-tab', 'v43-search', 'v43-clear', 'v43-client', 'v43-close-client',
      'v43-order', 'v43-cash-open', 'v43-back-client', 'relay-mini-order', 'relay-tab', 'phone-toggle', 'phone-resume']);
    const status = (title, body) => '<section class="card"><h2>' + title + '</h2>' + body + '</section>';
    const list = rows => rows.length ? '<ul>' + rows.map(row => '<li>' + row + '</li>').join('') + '</ul>' : '<p>Aucune commande disponible.</p>';
    const orders = () => state._relay.orders;
    const tab = () => S.relayTab;
    const physical = () => ['tri', 'pickup'].includes(tab());
    const shipments = () => state._relay.kombox?.markets[initialMarket]?.shipments || [];
    const received = box => box.orders.length > 0 && box.orders.every(order =>
      order.items.length > 0 && order.items.every(item => item.received != null));

    function localPickupUnits() {
      const rows=session.pickupDisplay();
      if(!rows.length)return '';
      const local=new Map(session.localUnits().map(u=>[u.ref,u]));
      const groups=new Map();
      for(const row of rows){const letter=row.letter||'—';if(!groups.has(letter))groups.set(letter,[]);groups.get(letter).push(row);}
      return '<section class="v44-pickup-letters" aria-label="Articles à récupérer"><h3>Articles à récupérer</h3>'+[...groups].map(([letter,items])=>'<div class="v44-letter-group"><strong class="v44-sort-letter" aria-label="Lettre de tri '+esc(letter)+'">'+esc(letter)+'</strong><ul>'+items.map(u=>'<li class="v44-pickup-unit'+(u.selected===true?' is-scanned':'')+'"><strong>'+esc(u.ref)+'</strong><span class="muted">'+(u.projected?(u.selected===true?'Scanné / attesté':u.selected===false?(local.has(u.ref)?'À attester':'À scanner'):'État non disponible'):'Références unitaires non disponible')+'</span>'+(local.has(u.ref)&&!local.get(u.ref).selected?btn('Attester la remise de cette unité','pickup-attest-local',u.ref,'primary'):'')+'</li>').join('')+'</ul></div>').join('')+'</section>';
    }

    // La lettre de zone se voit avant le code du client : l'agent sait déjà où chercher.
    const zone = ref => { const letter=session.letterOf(ref); return letter?'<strong class="v44-sort-letter" aria-label="Zone '+letter+'">'+letter+'</strong>':''; };
    function pickup() {
      const current = session.view();
      const eligible = orders().filter(order => order.paid && (order.facts.ready > 0 || order.facts.handed > 0));
      const card = order => '<article class="relay-order-card'+(current?.ref===order.ref?' selected':'')+'"><div class="row">' + zone(order.ref) + '<h3>' + esc(order.ref) + '</h3>' +
          (order.facts.ready > 0 && !current ? btn('Préparer la remise', 'pickup-open', order.ref, 'primary') : '') +
          '</div><div class="relay-order-counts"><div><strong>' + esc(order.facts.ready ?? 'Non disponible') +
          '</strong><small>Disponibles</small></div><div><strong>' + esc(order.facts.handed ?? 'Non disponible') +
          '</strong><small>Remis au client</small></div></div></article>';
      const readyOrders = eligible.filter(order => order.facts.ready > 0);
      const handed = eligible.filter(order => !(order.facts.ready > 0) && order.facts.handed > 0);
      // The selected session owns the only live action. Other cards remain
      // read-only until this session is finished or explicitly cancelled.
      let detail = '<section class="card"><h2>Dossier sélectionné</h2><p>Choisissez une commande disponible dans la file de remise.</p></section>';
      if (current) {
        const ready = current.authorized;
        detail = '<section class="card pickup-active" id="pickupActive"><div class="row"><h2>' +
          (current.resume ? 'Remise à relire' : current.waiting ? 'Remise en attente du serveur' : ready ? 'Retrait autorisé' : 'Autorisation de retrait') + '</h2>' +
          btn('Quitter la remise', 'pickup-cancel') + '</div><p class="v44-pickup-reference">' + esc((ready && session.refs?.().join(' · ')) || current.ref) + '</p>' + (current.note ? '<p class="v44-pickup-note" role="alert">' + esc(current.note) + '</p>' : '') +
          (ready ? '<p class="v44-pickup-progress">' + session.scanned() + ' / ' + session.total() +
            ' scanné(s)</p>' + localPickupUnits() + (session.total() > 0 && session.scanned() === session.total()
              ? '<p>Tous les articles disponibles sont scannés</p>' : '') + btn('Confirmer la remise', 'pickup-finish', current.ref, 'good', current.waiting || !session.scanned())
          : current.resume ? btn('Relire la remise', 'pickup-auth', current.ref, 'primary')
          : '<label>Code de retrait <input id="pickupCode" type="password" maxlength="37" autocomplete="off"></label>' +
            btn('Vérifier le code', 'pickup-auth', current.ref, 'primary')) + '</section>';
      }
      const facts=pickupFacts(orders());
      const count=value=>value?' <span class="v44-count">'+esc(value)+'</span>':'';
      const queue = status('Commandes prêtes'+count(facts.ready), readyOrders.map(card).join('') || '<p>Aucune commande à remettre.</p>') +
        (handed.length?'<section class="card" data-v44-relay-pickup-follow><h2>Déjà remises'+count(handed.length)+'</h2><ul class="v44-relay-rows">'+handed.map(order=>'<li><strong>'+esc(order.ref)+'</strong><span>'+esc(numberLabel(order.facts.handed))+(order.facts.handed>1?' articles remis':' article remis')+'</span></li>').join('')+'</ul></section>':'');
      return '<div class="v44-relay-workbench'+(current?' v44-pickup-current':' v44-pickup-queue-only')+'"><div class="v44-relay-work-queue" aria-label="File de remise"'+(current?' hidden aria-hidden="true"':'')+'>' + queue +
        '</div><div class="v44-relay-work-detail" aria-label="Dossier sélectionné"'+(!current?' hidden aria-hidden="true"':'')+'>' + detail + '</div></div>';
    }

    relayOrdersPanel = pickup;
    v43Rows = orders;
    // Le rendu gelé filtre seulement « cash et non payé » ; ajouter l'oracle
    // d'éligibilité opérationnelle sans modifier la maquette ni masquer les
    // autres commandes dans le dossier client.
    const nativeCash = v43Cash;
    v43Cash = () => {
      const previous = v43Rows;
      try { v43Rows = () => orders().filter(order => order.cashPending === true); return nativeCash(); }
      finally { v43Rows = previous; }
    };
    v43Paid = order => order.paid;
    v43Facts = order => ({ ...order.facts, atRelay: 0, transit: 0, waiting: 0, regularized: 0 });
    v43Funds = () => status('Caisse & dépôts', '<a class="btn" href="/admin#cash" target="_blank" rel="noopener">Ouvrir la garde cash</a>');
    v43History = () => {
      const handed=orders().filter(order=>trackingNumber(order.facts?.handed)>0);
      const refLink=ref=>trackingAccess
        ? '<button type="button" class="v44-history-link" data-v44-history-reference="'+esc(ref)+'">'+esc(ref)+'</button>'
        : esc(ref);
      const table=(headers,rows,empty)=>rows.length
        ? '<div class="v44-history-table-wrap"><table class="v44-business-table"><thead><tr>'+headers.map(label=>'<th scope="col">'+esc(label)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr data-v44-history-row>'+row.map(value=>'<td>'+value+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'
        : '<p>'+esc(empty)+'</p>';
      return '<section class="card" data-v44-relay-history><h1>Historique</h1><p class="muted">Lectures attestées du relais · ce registre ne constitue pas un journal exhaustif des événements.</p><label>Rechercher une référence <input type="search" data-v44-history-filter placeholder="Référence de commande" autocomplete="off"></label>'+
        '<h2>Remises client</h2>'+table(['Commande','Unités remises','Unités disponibles'],handed.map(order=>[refLink(order.ref),esc(numberLabel(order.facts.handed)),esc(numberLabel(order.facts.ready))]),'Aucune remise attestée dans cette lecture.')+
        '<h2>Encaissements attestés</h2>'+(state._relay.reads?.collections === true
          ? table(['Commande','Montant'],state.v43.cash.map(row=>[refLink(row.ref),esc(amountLabel(row.amount))]),'Aucun encaissement dans cette lecture.')
          : '<p>Encaissements non disponible.</p>')+'</section>';
    };

    v43AssistPanel = () => '';
    pickupClientDemo = () => '';
    relayBoxes = () => S.boxes;
    relayScope = box => S.boxes.includes(box);

    function drawLocalReceipts() {
      if (tab() !== 'tri' || state._relay.receiptDraft || session.active()) return;
      const rows = state._relay.workspace?.markets[initialMarket]?.localReceiptPending;
      const cards = rows?.map(row => '<article class="relay-order-card" data-v44-local-receipt="' + esc(row.ref) + '"><h3>' + esc(row.ref) + '</h3><p>Articles : ' + esc(row.items ?? 'Non disponible') + '</p>' +
        '<label><input type="checkbox" data-local-proof> Articles physiquement reçus et contrôlés</label>' +
        '<label>Référence ou observation <input type="text" maxlength="500" data-local-note></label>' +
        btn('Attester la réception', 'relay-local-receipt', row.ref, 'good') + '</article>').join('');
      const block = status('Réception locale directe', rows == null ? '<p>File serveur non disponible.</p>' : cards || '<p>Aucune commande locale en attente de réception physique.</p>');
      // Une commande qui attend passe avant les KomBox ; une file vide ou illisible reste en bas.
      const first = rows?.length && [...app.querySelectorAll('section.card')].find(node => node.querySelector('.relay-tile'));
      if (first) first.insertAdjacentHTML('beforebegin', block); else app.insertAdjacentHTML('beforeend', block);
    }

    function drawReceipt() {
      const draft = state._relay.receiptDraft;
      if (!draft || tab() !== 'tri') return;
      const block = status('Tri physique · ' + esc(draft.box),
        (window.V44RelayReceiptLease?'<div class="panel" data-v44-relay-receipt-lease><p role="status" data-v44-relay-lease-status>Vérification de la disponibilité…</p><button type="button" class="btn" data-v44-relay-lease-claim disabled>Prendre en charge</button><button type="button" class="btn" data-v44-relay-lease-release hidden>Libérer</button></div>':'')+
        '<p>' + draft.scans.length + ' / ' + draft.items.reduce((sum, item) => sum + item.expected, 0) + ' scanné(s)</p>' +
        list(draft.items.map(item => '<span class="v44-sort-letter" aria-label="Lettre de tri">'+esc(typeof item.repere==='string'&&/^[A-Z](?:[A-HJ-NP-Z2-9]{2})?$/.test(item.repere)?item.repere[0]:'—')+'</span> <strong>'+esc(item.product)+'</strong> · '+
          draft.scans.filter(scan => scan.itemId === item.itemId).length + ' / ' + item.expected)) +
        '<label>Référence de preuve <input id="v43ReceiptProof" value="' + esc(draft.proof) + '"></label>' +
        '<label><input id="v43ReceiptGap" type="checkbox"' + (draft.gap ? ' checked' : '') + '> Clôturer avec écart (pièce manquante ou KOMBOX vide)</label>' +
        btn('Confirmer le contrôle de cette KOMBOX', 'relay-finish', draft.box, 'good', !draft.scans.length && !draft.gap) +
        btn('Quitter le contrôle', 'relay-receipt-cancel'));
      // Le contrôle ouvert passe devant la liste des KomBox.
      const before = [...app.querySelectorAll('section.card')].find(node => node.querySelector('.relay-tile'));
      if (before) before.insertAdjacentHTML('beforebegin', block); else app.insertAdjacentHTML('beforeend', block);
      // KOMBOX vide : l'écart coché suffit, aucun article à scanner.
      const gapBox = app.querySelector('#v43ReceiptGap'), finish = app.querySelector('[data-do="relay-finish"]');
      gapBox?.addEventListener?.('change', () => { if (finish) finish.disabled = !draft.scans.length && !gapBox.checked; });
      window.V44RelayReceiptLease?.mount(app.querySelector('[data-v44-relay-receipt-lease]'));
    }

    S = { ...state, relayTab: trackingAccess ? 'tracking' : 'desk' };
    filter = initialMarket;
    save = () => {};
    dirSeed = () => {};
    window.kmCashSnapshot = window.kmCashAction = () => undefined;
    function project() {
      S.v43 = state.v43;
      S._relay = state._relay;
      S._product = state._product;
      S.ships = shipments().map(ship => ({ id: ship.reference, state: 'departed' }));
      S.boxes = shipments().flatMap(ship => ship.boxes.map(box => ({
        id: box.ref, ship: ship.reference, state: box.state, relayReceipt: received(box),
        relayDone: received(box), arrival: ship.receivable,
      })));
      // V44_RECEIPT_QUEUE_PRIORITY: reception-ready, then expected, then received.
      // No source data mutation or new eligibility: use the existing server projection.
      if(tab()==='tri'){
        const rank=box=>box.relayReceipt?2:box.arrival?0:1;
        S.boxes.sort((a,b)=>rank(a)-rank(b));
      }
      Object.keys(v43Names).forEach(key => delete v43Names[key]);
      Object.assign(v43Names, state._relay.names);
      Object.keys(product).forEach(key => delete product[key]);
      Object.assign(product, state._product);
    }

    // Un seul jeu d'onglets pour le comptoir, le même que le suivi des relais du responsable.
    function counterTabs(){
      const doc=app.ownerDocument,nav=doc.createElement('nav'),list=doc.createElement('div');
      nav.className='km-relais-tabs';nav.setAttribute('aria-label','Comptoir');list.setAttribute('role','tablist');
      // Au comptoir, les files ne sont pas encore relues : pas de nombre plutôt qu'un zéro inventé.
      const known=tab()!=='tracking',n={cash:known?orders().filter(o=>o.cashPending===true).length:0,pickup:known?pickupFacts(orders()).ready:0};
      for(const [key,label] of [['tracking','Commandes'],['cash','À encaisser'],['pickup','À remettre']]){
        const b=doc.createElement('button');b.type='button';b.setAttribute('role','tab');b.setAttribute('aria-selected',String(tab()===key));
        b.dataset.counterFilter=key;b.textContent=label;
        if(n[key]>0){const count=doc.createElement('span');count.textContent=String(n[key]);b.append(' ',count);}
        b.addEventListener('click',()=>{if(tab()!==key)action('v43-tab',key,b);});list.append(b);
      }
      nav.append(list);return nav;
    }

    render = function () {
      project();
      if(!physical())scannerEnabled=false;
      nativeRender();
      app.dataset.v44MockView=tab();
      app.dataset.v44RelayCounter=['tracking','desk','cash','pickup'].includes(tab())?'true':'false';
      const postNav = app.querySelector('.v43-nav');
      if (postNav) {
        // Keep native controls in the DOM: the shell, recipe and writer
        // still use their exact IDs and the active tab for authorization.
        if(trackingAccess){postNav.hidden=true;postNav.style.setProperty('display','none','important');}
        if(trackingAccess&&['tracking','cash','pickup'].includes(tab())){
          postNav.after(counterTabs());
        }
        const description = {
          tracking: ['Suivi des commandes','Rechercher un dossier de votre relais. Consultation sans geste physique.'],
          desk: ['Comptoir Relais','Rechercher un dossier de votre relais.'],
          tri: ['Réception & contrôle','Réceptionner et contrôler les articles avant leur remise au client.'],
          pickup: ['Remise client','Vérifier le retrait puis attester uniquement les unités effectivement remises.'],
          cash: ['Encaissements','Encaisser uniquement les commandes éligibles de votre relais.'],
          sav: ['Retours & SAV','Traiter les retours avec les preuves et les droits du poste.'],
          funds: ['Garde cash','Consulter et remettre les fonds selon les droits de votre session.'],
          history: ['Historique','Consulter les preuves déjà disponibles.'],
        }[tab()];
        if (description && !trackingAccess) {
          const context = app.ownerDocument.createElement('section');
          context.className = 'v44-relay-post-context';
          const title = app.ownerDocument.createElement('strong');
          title.textContent = description[0];
          const text = app.ownerDocument.createElement('span');
          text.textContent = description[1];
          context.append(title, text);
          postNav.after(context);
        }
        for (const control of postNav.querySelectorAll('[data-do="v43-tab"]')) {
          if (control.dataset.id === tab()) control.setAttribute('aria-current','page');
          else control.removeAttribute('aria-current');
        }
      }
      if (physical()) {
        const nav = app.querySelector('.v43-nav');
        const scanner = app.querySelector('.scannerbar');
        if (scanner && nav) (app.querySelector('.km-relais-tabs')||nav).after(scanner);
        app.querySelectorAll('.dispatch-qr,.v38-flow').forEach(node => node.remove());
        app.querySelectorAll('.dispatch-meta p').forEach(node => {
          node.textContent = node.textContent.replace(/ · 0,00 kg$/, '');
        });
        if (tab() === 'tri') {
          const boxes = shipments().flatMap(ship => ship.boxes);
          const pending = shipments().filter(ship => ship.receivable).flatMap(ship => ship.boxes).filter(box => !received(box));
          const counters = app.querySelectorAll('.dispatch-summary strong');
          if (counters.length >= 4) {
            counters[2].textContent = pending.reduce((total, box) => total +
              box.orders.reduce((sum, order) => sum + order.items.reduce((qty, item) => qty + item.expected, 0), 0), 0);
            counters[3].textContent = new Set(boxes.flatMap(box => box.orders.map(order => order.ref))).size;
          }
          app.querySelectorAll('.relay-tile .carrier-status').forEach(node => {
            if (node.textContent === '✓ Tri confirmé') node.textContent = 'Réception attestée';
          });
          const presentation=window.KomerceV44LogisticsPresentation;
          for(const node of app.querySelectorAll('.relay-tile .dispatch-meta')){
            const identity=node.querySelector('b.code'),ref=identity?.textContent?.trim();
            const matches=boxes.filter(b=>b.ref===ref);
            if(!presentation||matches.length!==1)continue;
            const b=matches[0];
            presentation.boxDetails(identity,b.orders.flatMap(order=>order.items.map(item=>[order.ref,item.product,'Attendu : '+(item.expected??'Non disponible'),'Reçu : '+(item.received??'Non disponible')].filter(Boolean).join(' · '))));
            node.closest('.relay-tile').classList.add('v44-kombox-card');
          }
          drawReceipt();
          drawLocalReceipts();
        }
      } else {
        app.querySelector('.scannerbar')?.remove();
      }
      const savTab = app.querySelector('[data-do="v43-tab"][data-id="sav"]');
      if (savTab) {
        if (tab() === 'sav') savTab.setAttribute('aria-current', 'page');
        else savTab.removeAttribute('aria-current');
      }
      const pickupTab = app.querySelector('[data-do="v43-tab"][data-id="pickup"]');
      if (pickupTab) { const n=pickupFacts(orders()).ready; pickupTab.textContent = 'Remise client' + (n?' ('+n+')':''); }
      const cashTab=app.querySelector('[data-do="v43-tab"][data-id="cash"]');
      if(cashTab){const n=state._relay.cashCount;cashTab.textContent='Encaissements'+(trackingNumber(n)?' ('+n+')':'');}
      app.querySelectorAll('.eyebrow').forEach(node => {
        if (node.textContent.includes('AJ01')) node.textContent = state._relay.label;
      });
      if (tab() === 'cash') {
        app.querySelectorAll('.v43-client[data-id]').forEach(button => {
          const order = orders().find(row => row.ref === button.dataset.id);
          if (order) button.lastElementChild.textContent = amountLabel(order.amount);
        });
        const amount = app.querySelector('.v43-amount strong');
        const selected = orders().find(order => order.ref === v43SelectedOrder);
        if (amount && selected) amount.textContent = amountLabel(selected.amount);
        const metrics = app.querySelectorAll('.v42-head-metrics strong');
        // V44_CASH_QUEUE_TOTAL: total of the eligible projected rows, not an unrelated dashboard KPI.
        const due=orders().filter(order=>order.cashPending===true);
        const sums=new Map();let unknown=0;
        for(const row of due){const a=row.amount;if(!a||a.amount==null||!a.currency||!Number.isFinite(Number(a.amount))){unknown++;continue;}sums.set(a.currency,(sums.get(a.currency)||0)+Number(a.amount));}
        if(metrics[0])metrics[0].textContent=String(due.length);
        if(metrics[1]){
          const parts=[...sums].map(([currency,amount])=>amountLabel({currency,amount}));
          if(unknown)parts.push(unknown+' sans montant projeté');
          metrics[1].textContent=parts.join(' + ')||(due.length?'Non disponible':amountLabel({currency:state._relay.currency,amount:0}));
          const label=metrics[1].parentElement.querySelector('small');if(label)label.textContent='Total des dossiers affichés';
          metrics[1].dataset.v44CashQueueTotal='';
        }
      }
      const scope = app.querySelector('#v43SearchForm + .muted');
      if (scope) scope.textContent = state._relay.label;
      app.querySelectorAll('[data-do]').forEach(button => {
        if (button.dataset.do === 'v43-cash-open' && !orders().some(order => order.ref === button.dataset.id && order.cashPending === true)) { button.remove(); return; }
        if (!readActions.has(button.dataset.do) && !window.V43HubGestures.has(button.dataset.do)) button.remove();
      });
      if(tab()==='history'){
        const history=app.querySelector('[data-v44-relay-history]');
        const input=history?.querySelector('[data-v44-history-filter]');
        input?.addEventListener('input',()=>{const query=input.value.trim().toLocaleLowerCase('fr');for(const row of history.querySelectorAll('[data-v44-history-row]'))row.hidden=!row.firstElementChild.textContent.toLocaleLowerCase('fr').includes(query);});
        history?.addEventListener('click',event=>{const link=event.target.closest('[data-v44-history-reference]');if(!link||!trackingAccess||tab()!=='history')return;historyReference=link.dataset.v44HistoryReference;action('v43-tab','tracking',link);});
      }
      if(tab()==='cash'){
        const b=app.querySelector('[data-do="v43-confirm-cash"]');if(b){const host=b.parentElement;mountOrderLease(host,'relay_cash',b.dataset.id||v43SelectedOrder,()=>[b]);}
      }
      if (tab() === 'sav') mountSav();
      else savSlot = null;
      if (tab() === 'tracking') {
        // Ne pas afficher des compteurs opérationnels inconnus comme zéro.
        const cash=app.querySelector('[data-do="v43-tab"][data-id="cash"]');
        if(cash)cash.textContent='Encaissements';
        if(pickupTab)pickupTab.textContent='Remise client';
        mountTracking();
      } else if(trackingSlot) { trackingRevision++;trackingSlot=null; }
    };

    window.V44RelayCashLeaseSend=(req,send)=>{const ref=decodeURIComponent(req.url.split('/').slice(-2,-1)[0]||'');return (url,options)=>{if(url!==req.url||req.method!=='POST'||!url.endsWith('/confirm-cash'))throw Error('Action cash hors périmètre.');return orderLeaseSend('relay_cash',ref,send,url,options);};};
    action = (name, id, button) => {
      if(orderHeld&&((['v43-tab','relay-tab'].includes(name)&&id!==tab())||name==='v43-back-client'||name==='v43-cash-open'||name==='v43-order')){tell('Libérez le dossier en cours.',true);return;}
      if(name==='v43-confirm-cash'&&!orderOwn(orderLeaseView('relay_cash',id)||{})){tell('Prenez en charge cet encaissement.',true);return;}
      // A history snapshot is never an operational authorization. Route
      // any legacy tab intent through the guarded fresh-reader transition.
      if(state._relay.historyOnly&&name==='relay-tab')return action('v43-tab',id,button);
      if(state._relay.historyOnly&&name!=='v43-tab'&&name!=='v43-back-client')return;
      if(['phone-toggle','phone-resume','phone-submit'].includes(name)&&!physical())return;
      if (window.V43HubGestures.has(name)) {
        const order = orders().find(row => row.ref === id);
        if (name === 'v43-confirm-cash' && (tab() !== 'cash' || id !== v43SelectedOrder || !order || order.cashPending !== true || order.paid ||
          order.rail !== 'cash' || order.market !== initialMarket)) return;
        if (name === 'pickup-open' && (tab() !== 'pickup' || !order?.paid || !(order.facts.ready > 0))) return;
        return window.V43HubGestures.run(name, id, button, { $, render, tell });
      }
      if (!readActions.has(name)) return;
      if ((session.active() || state._relay.receiptDraft) && ['v43-tab', 'relay-tab'].includes(name) && id !== tab()) {
        return tell('Terminez ou quittez le contrôle en cours.', true);
      }
      if (savWritePending && ['v43-tab', 'relay-tab'].includes(name) && id !== tab()) {
        return tell('Terminez le geste SAV en cours.', true);
      }
      if (trackingAccess && name === 'v43-back-client') return action('v43-tab','tracking',button);
      if (trackingAccess && name === 'v43-tab' && id !== tab() && v43Tabs.some(([key])=>key===id)) {
        if(openingOperation)return;
        if(id==='tracking'){
          trackingAccess.clear();
          S.relayTab='tracking';scannerEnabled=false;
          v43Client=null;v43SelectedOrder=null;v43Query='';v43Receipt=null;v43Assist=false;
          render();return;
        }
        if(tab()==='tracking'||state._relay.historyOnly){
          openingOperation=true;
          trackingRevision++;
          if(trackingSlot)trackingSlot.textContent='Lecture du poste opérationnel…';
          trackingSlot=null;
          Promise.resolve(trackingAccess.load(id)).then(()=>{
            S.relayTab=id;scannerEnabled=false;render();
          }).catch(()=>{tell('Lecture du poste impossible. Réessayez.',true);render();})
            .finally(()=>{openingOperation=false;});
          return;
        }
      }
      if (name === 'v43-tab' && id === 'sav') {
        S.relayTab = 'sav';
        scannerEnabled = false;
        render();
        return;
      }
      if (name === 'phone-toggle' || name === 'phone-resume') {
        scannerEnabled = name === 'phone-resume' || !scannerEnabled;
        render();
        scannerFocus();
        return;
      }
      return nativeAction(name, id, button);
    };
    processPhoneScan = () => physical() && $('#phoneScan') && action('phone-submit', '', app.querySelector('[data-do="phone-submit"]'));
    $('#actor').replaceChildren(new Option(state._relay.label, 'relay'));
    $('#actor').disabled = true;
    if ($('#market')) $('#market').disabled = true;
    render();
    return { refresh: () => render() };
  };
})();
