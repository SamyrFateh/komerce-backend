/* Project the Relay API into the embedded V44 workstation. */
(function () {
  'use strict';

  /** Montant {amount, currency} projeté par relay-adapter : devise réelle du marché, même format que cashLabel ; absent = « Non projeté », jamais « [object Object] ». */
  const amountLabel = value => value && typeof value === 'object' && value.amount != null && value.currency
    ? new Intl.NumberFormat('fr-FR').format(value.amount) + ' ' + value.currency
    : (typeof value === 'string' && value ? value : 'Non projeté');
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
    return trackingLabels[order.status] || 'Situation non projetée';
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
      refundLink.textContent='Remboursements espèces autorisés';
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
        fetch: async (url, options) => {
          const writing = String(options?.method || 'GET').toUpperCase() !== 'GET';
          if (writing && (savWritePending || S.relayTab !== 'sav')) throw new Error('Terminez le geste SAV en cours.');
          if (writing) savWritePending = true;
          try { return await scoped.fetch(url, options); }
          finally { if (writing) savWritePending = false; }
        },
      });
    }
    let trackingSlot=null, trackingRevision=0, openingOperation=false, historyReference='';
    // Parent navigation may not abandon a physical control or an in-flight writer.
    window.KomerceV44RelayCanLeave=()=>!session.active()&&!state._relay.receiptDraft&&!savWritePending&&!openingOperation&&!window.V43HubGestures.isBusy?.();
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
    const numberLabel=v=>trackingNumber(v)===null?'Non projeté':String(v);
    function mountTracking() {
      const slot=app.querySelector('[data-v44-relay-tracking]');
      if (!slot) return;
      if (trackingSlot) { slot.replaceWith(trackingSlot); return; }
      trackingSlot=slot;
      const make=(tag,cls,value)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(value!=null)node.textContent=String(value);return node;};
      const button=(label)=>{const b=make('button','btn',label);b.type='button';return b;};
      const head=make('h1','title','Comptoir client');
      const subtitle=make('p','muted',state._relay.label+' · Rechercher une commande, puis ouvrir le geste attendu.');
      const form=make('form','row');
      const input=make('input');input.type='search';input.maxLength=120;input.placeholder='Référence commande ou article';input.autocomplete='off';input.setAttribute('aria-label','Référence commande ou article');
      const select=make('select');select.setAttribute('aria-label','État de commande');
      for(const [value,label] of [['','Tous les états'],['pending','En attente'],['confirmed,ordered,preparation','Achats et préparation'],['shipped,in_transit','Acheminement'],['available','Disponible'],['collected','Remise effectuée'],['cancelled,refunded','Annulée ou remboursée']]){const opt=make('option','',label);opt.value=value;select.append(opt);}
      const search=button('Rechercher');search.type='submit';form.append(input,select,search);
      const summary=make('p','muted');summary.setAttribute('role','status');
      const rows=make('div','v44-counter-register');const pager=make('div','row');const prev=button('Précédent'),next=button('Suivant');pager.append(prev,next);
      const filters=make('div','dispatch-summary v44-counter-filters');
      for(const [label,key] of [['À encaisser','cash'],['À remettre','pickup'],['En transit','transit']]){
        const b=button(label);b.dataset.counterFilter=key;
        b.addEventListener('click',()=>{
          if(key==='transit'){exactHistory='';select.value='shipped,in_transit';status=select.value;reference=input.value.trim();offset=0;load();}
          else action('v43-tab',key,b);
        });filters.append(b);
      }
      slot.append(head,subtitle,filters,form,summary,rows,pager);
      let offset=0,reference=historyReference,status='',activeIdentity=null,exactHistory=historyReference;
      historyReference='';input.value=reference;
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
        const title=make('div','grow v44-tracking-reference');title.append(make('strong','code',order.reference),make('div','muted',order.created_at?new Date(order.created_at).toLocaleDateString('fr-FR'):''));
        const phase=make('span','tag',trackingStatus(order));
        const metrics=make('div','v44-counter-counts');
        for(const [label,value] of [['Commandés',f.total],['Disponibles',f.ready],['Remis',f.handed]]){
          const metric=make('span','v44-counter-count');metric.append(make('small','muted',label),make('strong','',numberLabel(value)));metrics.append(metric);
        }
        heading.append(title,metrics,phase);
        detail.append(heading,make('p','muted',order.payment_status==='paid'?'Paiement confirmé':order.payment_status==='pending'?'Paiement attendu':'Paiement : non projeté'));
        if(Number(order.incidents_open)>0)detail.append(make('p','notice warn',String(order.incidents_open)+' incident(s) ouvert(s)'));
        const items=make('details','v44-counter-articles');items.append(make('summary','', 'Articles et références ('+String((order.items||[]).length)+')'));
        for(const item of order.items||[]){
          const line=make('div','relay-order-unit v34-surface');line.dataset.trackingItem=item.id;
          const meta=make('div','relay-unit-meta grow');meta.append(make('strong','',item.product||'Article non projeté'));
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
          const open=button(candidate==='cash'?'Vérifier l’encaissement':'Préparer la remise');
          open.dataset.counterOrder=order.reference;
          open.addEventListener('click',()=>openCounterOrder(order.reference,candidate));
          const hint=make('small','v44-counter-next',candidate==='cash'?'Encaissement à vérifier':'Remise à préparer');
          phase.after(hint);
          detail.append(open);
        }
        if((order.items||[]).length)detail.append(items);
        const identity=make('details','v44-counter-identity');identity.append(make('summary','', 'Identité client · consultation protégée'),identityControl(detail,order));
        identity.addEventListener('toggle',()=>{if(!identity.open)clearIdentity();});
        detail.append(identity);
        article.append(detail);return article;
      };
      async function load(){
        clearIdentity();
        const seq=++trackingRevision;
        summary.textContent='Lecture des commandes…';rows.replaceChildren();prev.disabled=true;next.disabled=true;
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
          prev.disabled=offset===0;next.disabled=!data.has_more;
        }catch(e){if(seq===trackingRevision&&tab()==='tracking'&&trackingSlot===slot)summary.textContent='Suivi indisponible. Réessayez la recherche.';}
      }
      form.addEventListener('submit',ev=>{ev.preventDefault();exactHistory='';reference=input.value.trim();status=select.value;offset=0;load();});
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
      const units = session.localUnits();
      if (!units.length) return '';
      return '<section><h3>Articles locaux · références unitaires</h3>' +
        units.map(unit => '<div class="row"><span>' + esc(unit.ref) + '</span>' +
          (unit.selected ? '<span>Attesté</span>' :
            btn('Attester la remise de cette unité', 'pickup-attest-local', unit.ref, 'primary')) + '</div>').join('') +
        '</section>';
    }

    function pickup() {
      const current = session.view();
      const eligible = orders().filter(order => order.paid && (order.facts.ready > 0 || order.facts.handed > 0));
      const card = order => '<article class="relay-order-card'+(current?.ref===order.ref?' selected':'')+'"><div class="row"><h3>' + esc(order.ref) + '</h3>' +
          (order.facts.ready > 0 && !current ? btn('Préparer la remise', 'pickup-open', order.ref, 'primary') : '') +
          '</div><div class="relay-order-counts"><div><strong>' + esc(order.facts.ready ?? 'Non projeté') +
          '</strong><small>Disponibles</small></div><div><strong>' + esc(order.facts.handed ?? 'Non projeté') +
          '</strong><small>Remis au client</small></div></div></article>';
      const readyOrders = eligible.filter(order => order.facts.ready > 0);
      const handed = eligible.filter(order => !(order.facts.ready > 0) && order.facts.handed > 0);
      // The selected session owns the only live action. Other cards remain
      // read-only until this session is finished or explicitly cancelled.
      let detail = '<section class="card"><h2>Dossier sélectionné</h2><p>Choisissez une commande disponible dans la file de remise.</p></section>';
      if (current) {
        const ready = current.authorized;
        detail = '<section class="card pickup-active" id="pickupActive"><div class="row"><h2>' +
          (ready ? 'Retrait autorisé' : 'Autorisation de retrait') + '</h2>' +
          btn('Quitter la remise', 'pickup-cancel') + '</div><p class="v44-pickup-reference">' + esc(current.ref) + '</p>' +
          (ready ? '<p>' + session.refs().map(esc).join(' · ') + '</p><p>' + session.scanned() + ' / ' + session.total() +
            ' scanné(s)</p>' + localPickupUnits() + (session.total() > 0 && session.scanned() === session.total()
              ? '<p>Tous les articles disponibles sont scannés</p>' : '') + btn('Confirmer la remise', 'pickup-finish', current.ref, 'good', !session.scanned())
          : '<label>Code de retrait <input id="pickupCode" type="password" maxlength="37" autocomplete="off"></label>' +
            btn('Vérifier le code', 'pickup-auth', current.ref, 'primary')) + '</section>';
      }
      const facts=pickupFacts(orders());
      const summary='<div class="dispatch-summary v44-relay-pickup-metrics" aria-label="Situation des remises"><div><small>Commandes à remettre</small><strong>'+esc(facts.ready??'Non projeté')+'</strong></div><div><small>Commandes avec remise attestée</small><strong>'+esc(facts.handed??'Non projeté')+'</strong></div></div>';
      const queue = summary + status('À remettre au client', readyOrders.map(card).join('') || '<p>Aucune commande disponible.</p>') +
        '<details class="card" data-v44-relay-pickup-follow><summary>Remises déjà attestées · lecture de la file actuelle</summary>' +
        (handed.map(card).join('') || '<p>Aucune remise attestée dans cette lecture.</p>') + '</details>';
      return '<div class="v44-relay-workbench"><div class="v44-relay-work-queue" aria-label="File de remise">' + queue +
        '</div><div class="v44-relay-work-detail" aria-label="Dossier sélectionné">' + detail + '</div></div>';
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
          : '<p>Encaissements non projetés.</p>')+'</section>';
    };

    v43AssistPanel = () => '';
    pickupClientDemo = () => '';
    relayBoxes = () => S.boxes;
    relayScope = box => S.boxes.includes(box);

    function drawLocalReceipts() {
      if (tab() !== 'tri' || state._relay.receiptDraft || session.active()) return;
      const rows = state._relay.workspace?.markets[initialMarket]?.localReceiptPending;
      const cards = rows?.map(row => '<article class="relay-order-card" data-v44-local-receipt="' + esc(row.ref) + '"><h3>' + esc(row.ref) + '</h3><p>Articles : ' + esc(row.items ?? 'Non projeté') + '</p>' +
        '<label><input type="checkbox" data-local-proof> Articles physiquement reçus et contrôlés</label>' +
        '<label>Référence ou observation <input type="text" maxlength="500" data-local-note></label>' +
        btn('Attester la réception', 'relay-local-receipt', row.ref, 'good') + '</article>').join('');
      app.insertAdjacentHTML('beforeend', status('Réception locale directe', rows == null ? '<p>File serveur non disponible.</p>' : cards || '<p>Aucune commande locale en attente de réception physique.</p>'));
    }

    function drawReceipt() {
      const draft = state._relay.receiptDraft;
      if (!draft || tab() !== 'tri') return;
      app.insertAdjacentHTML('beforeend', status('Tri physique · ' + esc(draft.box),
        '<p>' + draft.scans.length + ' / ' + draft.items.reduce((sum, item) => sum + item.expected, 0) + ' scanné(s)</p>' +
        list(draft.items.map(item => esc(item.product) + ' · ' +
          draft.scans.filter(scan => scan.itemId === item.itemId).length + ' / ' + item.expected)) +
        '<label>Référence de preuve <input id="v43ReceiptProof" value="' + esc(draft.proof) + '"></label>' +
        '<label><input id="v43ReceiptGap" type="checkbox"' + (draft.gap ? ' checked' : '') + '> Clôturer avec écart</label>' +
        btn('Confirmer le contrôle de cette KOMBOX', 'relay-finish', draft.box, 'good', !draft.scans.length) +
        btn('Quitter le contrôle', 'relay-receipt-cancel')));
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
      Object.keys(v43Names).forEach(key => delete v43Names[key]);
      Object.assign(v43Names, state._relay.names);
      Object.keys(product).forEach(key => delete product[key]);
      Object.assign(product, state._product);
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
        if(trackingAccess&&['cash','pickup'].includes(tab())){
          const back=app.ownerDocument.createElement('button');back.type='button';
          back.className='btn';back.textContent='← Comptoir client';
          back.dataset.do='v43-tab';back.dataset.id='tracking';
          const counter=app.ownerDocument.createElement('section');counter.className='v44-counter-back';
          const label=app.ownerDocument.createElement('strong');label.textContent='Comptoir client';
          counter.append(label,back);postNav.after(counter);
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
        if (scanner && nav) nav.after(scanner);
        app.querySelectorAll('.dispatch-qr').forEach(node => node.remove());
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
            presentation.boxDetails(identity,b.orders.flatMap(order=>order.items.map(item=>[order.ref,item.product,'Attendu : '+(item.expected??'Non projeté'),'Reçu : '+(item.received??'Non projeté')].filter(Boolean).join(' · '))));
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
      if (pickupTab) { const n=pickupFacts(orders()).ready; pickupTab.textContent = 'Remise client' + (n===null?'':' ('+n+')'); }
      const cashTab=app.querySelector('[data-do="v43-tab"][data-id="cash"]');
      if(cashTab){const n=state._relay.cashCount;cashTab.textContent='Encaissements'+(trackingNumber(n)===null?'':' ('+n+')');}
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
        if (metrics[1]) metrics[1].textContent = state._relay.cashLabel || 'Non projeté';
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

    action = (name, id, button) => {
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
