'use strict';

(async function(){
  const main=document.getElementById('main');
  const id=document.body.dataset.destination;
  const orders=id==='orders';
  const esc=value=>String(value??'Non projeté').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const request=async(url,signal)=>{
    const response=await fetch(url,{headers:{Accept:'application/json'},credentials:'same-origin',cache:'no-store',signal});
    if(!response.ok)throw Error('Lecture indisponible');
    return response.json();
  };
  const caps=await request('/api/market-delegation/session/capabilities').catch(()=>null);
  const central=caps?.role==='admin'&&caps.central===true;
  // Independent object routes are not Commande 360: evaluate their own read authority.
  const objectParams=orders&&window.parent===window&&typeof location!=='undefined'&&location.search?new URLSearchParams(location.search):null;
  const objectEntry=objectParams?.has('observe_object')===true;
  const recipeMode=objectParams?.get('recette')==='1';
  if(!objectEntry&&((!central&&caps?.role!=='market_operator')||!caps?.destinations?.includes(id))){
    main.textContent='Accès indisponible.';
    return;
  }
  if(!caps){main.textContent='Accès indisponible.';return;}
  const readCapability=orders?'dashboard.market.read':'client.read';
  const marketCodes=(caps.markets??[])
    .filter(entry=>central||entry.capabilities?.includes(readCapability))
    .map(entry=>entry.market_code).filter(code=>/^[A-Z]{2}$/.test(code));
  const orderDetailMarkets=new Set((caps.markets??[])
    .filter(entry=>entry.capabilities?.includes('operations.read')).map(entry=>entry.market_code));
  const fullOrderList = orders && new URLSearchParams(location.search).get('v44_records') === '1';
  const orderQueues = { Toutes: 'all', Bloquées: 'blocked', 'Paiement en attente': 'pending', Historique: 'history' };
  const indexEndpoint=orders?'/api/admin/dashboard/orders':'/api/admin/entities/clients';
  const allowedReference=ref=>typeof ref==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(ref);
  const allowedClientId=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
  // Independent, read-only observation window. No fixture creation, no business writer.
  function observationAllowed(session,code){
    return session?.destinations?.includes('orders')&&
      (session.role==='admin'&&session.central===true||session.role==='market_operator'&&session.markets?.some(m=>m.market_code===code&&m.capabilities?.includes('operations.read')));
  }
  function objectAllowed(session,kind,code){
    const stock=kind==='unsold';
    const market=session?.markets?.find(m=>m.market_code===code);
    return !!market&&session.destinations?.includes(stock?'stock':'cash')&&
      (session.role==='admin'&&session.central===true||
        session.role==='market_operator'&&market.capabilities?.includes(stock?'operations.read':'finance.read'));
  }
  // G01 is independent of an already-created order. Exact idempotency key and
  // buyer are entered in memory, never appended to a URL or persisted.
  function checkoutInput(value){
    const parts=String(value||'').trim().split('|');
    if(parts.length!==3||!allowedClientId(parts[0])||!/^[A-Za-z0-9._:-]{8,128}$/.test(parts[1])||
      !['cash_relais','stripe_eur','mobile_money','paypal_eur'].includes(parts[2]))return null;
    return {buyer:parts[0],key:parts[1],rail:parts[2]};
  }
  function notificationEvidence(rows){
    if(!Array.isArray(rows))return '<p>Notifications non projetées.</p>';
    if(!rows.length)return '<p>Aucune notification dans la projection lue.</p>';
    return '<ul>'+rows.map(n=>{
      const ack=typeof n.acknowledged_at==='string'&&Number.isFinite(Date.parse(n.acknowledged_at))&&['acknowledged','resolved'].includes(n.status);
      return '<li>'+esc(n.event_key)+' · '+esc(n.title)+' · enregistrée '+esc(n.created_at)+' · '+esc(n.status)
        +' · '+(ack?'Acquittement applicatif du compte destinataire : '+esc(n.acknowledged_at):'Acquittement client non établi')+'</li>';
    }).join('')+'</ul><p>L’acquittement applicatif est distinct de la livraison d’un SMS, d’un WhatsApp ou de la lecture physique sur un téléphone.</p>';
  }
  function communicationsEvidence(data){
    const rows=data.records.map(record=>{
      const state=record.kind==='doc'?'Document au registre'
        :record.source==='outbound'&&record.state==='sent'?'Émission signalée par le registre'
        :record.source==='inapp'?'Notification enregistrée dans l’application':'Émission non établie';
      return '<li>'+esc(state)+' · '+esc(record.event||record.category)+' · '+esc(record.channel)
        +' · '+esc(record.state)+' · horodatage du registre '+esc(record.emitted_at)+'</li>';
    });
    return '<p>'+esc(rows.length)+' / '+esc(data.total)+' enregistrements (page lue)</p><ul>'+rows.join('')+'</ul>'
      +'<p>Réception externe : aucune preuve de livraison du canal n’est projetée. L’acquittement applicatif se lit dans le dossier client.</p>';
  }
  async function observeCheckout(code){
    let input=null,before=null,latest=null,busy=false,closed=false,controller=null,principal=null,message='';
    const fingerprint=(actor,session)=>JSON.stringify([actor.id,session.role,session.central,session.destinations?.slice().sort(),session.markets?.some(m=>m.market_code===code)??false,session.markets?.find(m=>m.market_code===code)?.capabilities?.slice().sort()]);
    const allowed=session=>observationAllowed(session,code)&&session.markets?.some(m=>m.market_code===code);
    const valid=(data,p)=>data?.market_code===code&&data.buyer_id===p.buyer&&data.checkout_key===p.key&&
      (data.state==='NOT_OBSERVED'&&data.order===null||data.state==='COMMITTED'&&allowedReference(data.order?.reference)&&data.order.payment_mode===p.rail&&data.order.simulation_scope===null);
    const card=(title,snap)=>{
      if(!snap)return '<section class="panel"><h2>'+esc(title)+'</h2><p>Non établi.</p></section>';
      const d=snap.data,o=d.order;
      return '<section class="panel"><h2>'+esc(title)+'</h2><p>Lecture '+esc(snap.started)+' → '+esc(snap.at)+'</p>'
        +(o?'<dl><dt>Commande corrélée</dt><dd>'+esc(o.reference)+'</dd><dt>Rail</dt><dd>'+esc(o.payment_mode)+'</dd><dt>État</dt><dd>'+esc(o.status)+'</dd><dt>Paiement</dt><dd>'+esc(o.payment_status)+'</dd></dl>'
          :'<p>Aucune commande COMMITTED corrélée visible sur ce marché au moment de la lecture. Ne prouve pas une non-exécution définitive.</p>')+'</section>';
    };
    const effectCard=(label,effect,render)=>{
      if(effect?.state!=='read')return '<section class="panel"><h2>'+esc(label)+'</h2><p>'+esc(effect?.state==='forbidden'?'Lecture non autorisée.':'Lecture indisponible ou divergente.')+'</p></section>';
      return '<section class="panel"><h2>'+esc(label)+'</h2><p>Lecture '+esc(effect.started)+' → '+esc(effect.at)+'</p>'+render(effect.value)+'</section>';
    };
    async function readEffects(session,reference,signal){
      const isCentral=session.role==='admin'&&session.central===true,caps=session.markets?.find(m=>m.market_code===code)?.capabilities||[];
      const source=async(allowed,read)=>{
        if(!allowed)return {state:'forbidden'};
        const started=new Date().toISOString();
        try{return {state:'read',value:await read(),started,at:new Date().toISOString()};}catch{return {state:'unavailable'};}
      };
      const [hub,ops,comms]=await Promise.all([
        source(session.destinations.includes('hub'),async()=>{
          const d=await request('/api/hub/board?market='+encodeURIComponent(code),signal);
          if(d.scope!=='HUB_GLOBAL'||!Array.isArray(d.markets)||!d.markets.includes(code)||!Array.isArray(d.orders)||(!isCentral&&(d.audience!=='MARKET_SCOPED'||d.markets.some(m=>m!==code))))throw Error();
          const row=d.orders.find(row=>row.reference===reference&&row.market===code);
          return row?{current_phase:row.current_phase}:null;
        }),
        source(session.destinations.includes('ops')&&(isCentral||caps.includes('operations.read')),async()=>{
          const d=await request('/api/admin/dashboard/operations/market/'+encodeURIComponent(code),signal),c=d.control_chain;
          if(d.scope?.mode!=='market'||d.scope.market?.code!==code||!Array.isArray(c?.orders)||c.population?.simulation_scope!=='real_only')throw Error();
          const row=c.orders.find(row=>row.order_reference===reference);
          return row?{stage:row.stage,health:row.health}:null;
        }),
        source(session.destinations.includes('communications')&&(isCentral||caps.includes('client.read')),async()=>{
          const d=await request('/api/admin/communications?market='+encodeURIComponent(code)+'&order_reference='+encodeURIComponent(reference)+'&limit=100&offset=0',signal);
          if(d.market_code!==code||!Array.isArray(d.records)||!Number.isSafeInteger(d.total)||d.total<d.records.length||d.records.some(row=>row.market_code!==code||row.order_reference!==reference))throw Error();
          return {records:d.records,total:d.total};
        })
      ]);
      return {hub,ops,comms};
    }
    function draw(){
      main.innerHTML='<h1>G01 · avant création de commande</h1><p>Marché '+esc(code)+' · lecture seule · véritable checkout client</p>'
        +(!input?'<form data-checkout-observation-form><label>Référence G01 fournie par le client <input name="checkout_reference" autocomplete="off" required maxlength="180"></label><button>Relire la préparation</button></form><p>Dans le checkout client, activer le mode de recette explicite puis utiliser « Préparer la référence de recette G01 ». Ajouter ?recette_checkout=1 à l’adresse de la boutique pour afficher ce contrôle explicite. Ne confirmer qu’après avoir figé l’avant.</p>'
          :'<p>Rail préparé : '+esc(input.rail)+' · référence verrouillée dans cette fenêtre</p><button type="button" data-checkout-read '+(busy?'disabled':'')+'>Relire les effets</button> <button type="button" data-checkout-before '+(!latest||latest.data.state!=='NOT_OBSERVED'||before||busy?'disabled':'')+'>Figer l’avant</button> <button type="button" data-checkout-reset '+(busy?'disabled':'')+'>Changer de préparation</button>')
        +'<p role="status">'+esc(message)+'</p>'+card('Avant',before)+card('Dernière lecture',latest)
        +(latest?.detail?'<section class="panel"><h2>Historique commande</h2><ul>'+((latest.detail.timeline||latest.detail.history||[]).map(h=>'<li>'+esc(h.status||h.event||h.event_type)+' · '+esc(h.created_at||h.at)+'</li>').join('')||'<li>Historique non projeté dans cette lecture.</li>')+'</ul></section><section class="panel"><h2>Notifications client</h2>'+notificationEvidence(latest.detail.notifications)+'</section>':'')
        +(latest?.effects?effectCard('Hub · tableau réel',latest.effects.hub,d=>d?'<p>Jalon '+esc(d.current_phase)+'</p>':'<p>Référence absente du tableau lu ; absence non concluante.</p>')
          +effectCard('Opérations · chaîne réelle',latest.effects.ops,d=>d?'<p>Jalon '+esc(d.stage)+' · santé '+esc(d.health)+'</p>':'<p>Référence absente de la projection lue ; absence non concluante.</p>')
          +effectCard('Documents & notifications · registre',latest.effects.comms,communicationsEvidence):'')
        +(latest?.data.state==='COMMITTED'&&before?'<p>Commit de création observé après la baseline. L’encaissement dépend du statut de paiement relu ; aucune certification automatique.</p><a target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?observe='+encodeURIComponent(latest.data.order.reference)+'&amp;market='+encodeURIComponent(code)+'">Ouvrir les projections systémiques de la commande</a>':'');
    }
    async function read(){
      if(!input||busy||closed)return;
      busy=true;latest=null;message='Relecture…';draw();
      controller=new AbortController();const {signal}=controller,started=new Date().toISOString(),p=input;
      try{
        const session=await request('/api/market-delegation/session/capabilities',signal),actor=await request('/api/auth/me',signal);
        if(!allowed(session)||!allowedClientId(actor?.id)||actor.role!==session.role)throw Error();
        const response=await fetch('/api/admin/entities/checkout-observation/'+encodeURIComponent(code),{credentials:'same-origin',cache:'no-store',signal,
          headers:{Accept:'application/json','X-Checkout-Observation-Buyer':p.buyer,'X-Checkout-Observation-Key':p.key}});
        const data=response.ok?await response.json():null;
        if(!valid(data,p))throw Error();
        let detail=null,effects=null;
        if(data.state==='COMMITTED'){
          [detail,effects]=await Promise.all([request('/api/admin/entities/orders/'+encodeURIComponent(data.order.reference),signal),readEffects(session,data.order.reference,signal)]);
          if(detail.order?.reference!==data.order.reference||detail.order.market?.code!==code||detail.order.payment?.mode!==p.rail||detail.order.simulation_scope!==null)throw Error();
        }
        const end=await request('/api/market-delegation/session/capabilities',signal),current=await request('/api/auth/me',signal);
        const authority=fingerprint(actor,session);
        if(!allowed(end)||current.id!==actor.id||current.role!==end.role||authority!==fingerprint(current,end))throw Error();
        if(closed||signal.aborted||p!==input)return;
        if(principal!==null&&principal!==authority)before=null;
        principal=authority;latest={data,detail,effects,started,at:new Date().toISOString()};
        message=data.state==='COMMITTED'?(before?'Commande retrouvée par la clé exacte.':'Commande déjà créée : aucun avant création ne peut être figé.'):'Aucune création corrélée observée à cet instant.';
      }catch{latest=null;before=null;principal=null;message='Identité, autorité, rail ou lecture divergents. Baseline effacée.';}
      finally{busy=false;if(!closed)draw();}
    }
    main.addEventListener('submit',event=>{
      if(!event.target.matches('[data-checkout-observation-form]'))return;
      event.preventDefault();if(busy||closed||input)return;
      input=checkoutInput(event.target.elements.checkout_reference.value);
      if(!input){message='Référence G01 invalide.';draw();return;}
      void read();
    });
    main.addEventListener('click',event=>{
      if(closed||busy)return;
      if(event.target.closest('[data-checkout-read]'))void read();
      if(event.target.closest('[data-checkout-before]')&&!before&&latest?.data.state==='NOT_OBSERVED'){
        before=latest;message='Avant figé. Le client peut maintenant effectuer le geste dans son checkout réel.';draw();
      }
      if(event.target.closest('[data-checkout-reset]')){input=null;before=null;latest=null;principal=null;message='';draw();}
    });
    window.addEventListener('pagehide',()=>{closed=true;controller?.abort();input=null;before=null;latest=null;principal=null;main.innerHTML='';});
    draw();
  }
  async function observeObject(kind, reference, code) {
    const allowed = session => objectAllowed(session,kind,code);
    const readObject = async (signal) => {
      const prefix='/api/market-delegation/markets/'+encodeURIComponent(code);
      if(kind==='settlement'){
        const data=await request(prefix+'/settlements',signal);
        if(data.market?.code!==code||!Array.isArray(data.settlements))throw Error();
        const row=data.settlements.find(item=>item.id===reference);
        return row&&[row.id,row.status,row.amount,row.currency,row.payment_reference,row.paid_at,row.received_at];
      }
      if(kind==='deposit'){
        const data=await request('/api/admin/workspaces/accounting/market/'+encodeURIComponent(code),signal);
        if(data.scope?.code!==code||!Array.isArray(data.deposits))throw Error();
        const row=data.deposits.find(item=>item.deposit_ref===reference);
        const transfer=data.custody?.transfers?.find(item=>item.deposit_ref===reference);
        return (row||transfer)&&[reference,transfer?.state??row?.status,transfer?.amount_kmf??row?.amount_kmf,
          transfer?.movement_kind??row?.deposit_method,transfer?.deposited_at??row?.deposited_at,
          transfer?.received_net_kmf,transfer?.controlled_net_kmf,transfer?.proof_ref];
      }
      const row=await request('/api/unsold/'+encodeURIComponent(reference),signal);
      if(row.id!==reference||row.market_code!==code)throw Error();
      return [row.id,row.status,row.channel,row.unsold_price_kmf,row.resolved_price_kmf,row.resolved_at,row.order_ref];
    };
    let before=null,latest=null,principal=null,busy=false,closed=false,controller=null,message='';
    const title={settlement:'G11 · règlement marché',deposit:'G11 · dépôt d’espèces',unsold:'G12 · invendu'}[kind];
    const fields={settlement:['Référence','État','Montant','Devise','Référence paiement','Payé le','Reçu le'],
      deposit:['Référence','État','Montant KMF','Mode','Déposé le','Net reçu KMF','Net contrôlé KMF','Référence de preuve'],
      unsold:['Référence','État','Canal','Prix proposé KMF','Prix obtenu KMF','Résolu le','Commande liée par le serveur']}[kind];
    const snapshot=value=>value?'<p>'+esc(value.at)+'</p><dl>'+fields.map((field,i)=>'<dt>'+esc(field)+'</dt><dd>'+esc(value.row[i])+'</dd>').join('')+'</dl>':'<p>Non établi.</p>';
    function draw(){
      main.innerHTML='<h1>'+esc(title)+'</h1><p>'+esc(code)+' · '+esc(reference)+' · lecture seule indépendante d’une commande</p>'
        +'<button type="button" data-object-read '+(busy?'disabled':'')+'>Relire</button> <button type="button" data-object-before '+(!latest||busy||before?'disabled':'')+'>Figer l’avant</button>'
        +'<p role="status">'+esc(message)+'</p><section><h2>Avant</h2>'+snapshot(before)+'</section><section><h2>Dernière lecture</h2>'+snapshot(latest)+'</section>'
        +(before&&latest&&before!==latest?'<label>Constat humain (non certifiant) <select><option>À auditer</option><option>Écart constaté</option><option>Concordance observée</option></select></label>':'');
    }
    async function read(){
      if(busy||closed)return;
      busy=true;latest=null;draw();
      controller=new AbortController();const {signal}=controller;
      try{
        const start=await request('/api/market-delegation/session/capabilities',signal);
        const actor=await request('/api/auth/me',signal);
        if(!allowed(start)||!allowedClientId(actor?.id)||actor.role!==start.role)throw Error();
        const row=await readObject(signal);
        const end=await request('/api/market-delegation/session/capabilities',signal);
        const current=await request('/api/auth/me',signal);
        if(closed||signal.aborted)return;
        if(!allowed(end)||current.id!==actor.id||current.role!==actor.role||end.role!==actor.role||JSON.stringify(start)!==JSON.stringify(end))throw Error();
        const authority=JSON.stringify([actor.id,end]);
        if(principal!==authority)before=null;
        principal=authority;
        latest=row?{at:new Date().toISOString(),row}:null;
        message=row?'Projection exacte relue. L’effet du geste reste à vérifier dans le poste métier.':'Référence absente de la projection lue. Absence non concluante.';
      }catch{before=null;principal=null;message='Autorité ou lecture indisponible. Avant effacé.';}
      finally{busy=false;if(!closed)draw();}
    }
    main.addEventListener('click',event=>{
      if(closed)return;
      if(event.target.closest('[data-object-read]'))void read();
      if(event.target.closest('[data-object-before]')&&!busy&&!before&&latest){before=latest;draw();}
    });
    window.addEventListener('pagehide',()=>{closed=true;controller?.abort();before=null;latest=null;principal=null;main.innerHTML='';});
    await read();
  }
  async function observe(reference,code){
    let before=null,latest=null,busy=false,closed=false,controller=null,message='',verdict='',step='G01',history=[],context=null;
    // Guidance only; no capability or business writer is inferred from this catalog.
    const steps=[
      ['G01','Commande et encaissement','Client · boutique','Checkout exact préparé dans la fenêtre G01 ou commande déjà créée','Commande, paiement, historique et notification si prévue'],
      ['G02','Engagement et transmission achat','Responsable Hub · Achats','PO liée et engagement autorisé','PO, envoi, Hub et Opérations'],
      ['G03','Confirmation fournisseur','Responsable Hub · Validation / Suivi','PO transmise et quantités identifiées','Confirmation, reliquat, Hub'],
      ['G04','Règlement fournisseur','Hub puis Finance · postes distincts','Autorisation et paiement fournisseur identifiés','PO, références de paiement, preuves et consignations autorisées'],
      ['G05','Réception et contrôle','Agent Hub','PO attendue et articles identifiés','Quantités, défauts, reliquats, Hub'],
      ['G06','Constitution / fermeture KomBox','Agent Hub · Atelier','Articles conformes et KomBox identifiée','Contenu, fermeture, colis et document si prévu'],
      ['G07','Remise Hub et départ','Hub puis Transitaire','KomBox fermée et départ identifié','Hub, expédition et Opérations'],
      ['G08','Transport et arrivée','Transitaire','Expédition et KomBox identifiées','Jalons transport, Opérations et Relais'],
      ['G09','Réception et tri Relais','Agent Relais','KomBox et relais destinataire identifiés','Réception, tri, disponibilité et notification si prévue'],
      ['G10','Remise client','Agent Relais','Commande disponible et retrait autorisé','Retrait, historique, Opérations ; aucun second paiement'],
      ['G11','Règlement marché / espèces','Finance / marché / relais selon autorité','Règlement ou dépôt identifié par le serveur','Garde et journal Finance (projection à compléter)'],
      ['G12','Invendus','Admin ou délégué autorisé','Invendu identifié et lien commande prouvé si applicable','État après décision, stock et communication si prévue']
    ];
    const verdicts=[['partial','Concordance partielle constatée'],['gap','Écart constaté'],['inconclusive','Observation à compléter']];
    const reset=()=>{before=null;verdict='';};
    const purge=()=>{reset();history=[];context=null;};
    const maxHistory=50;
    const comparable=()=>!!before&&!!latest&&before!==latest&&!busy&&!closed;
    function trace(){
      if(busy||!latest||!history.length)return '';
      return '<section class="panel"><h2>Fil de recette · '+history.length+' constat(s)</h2><p>En mémoire dans cette fenêtre uniquement. Non certifiant ; aucune attribution automatique au geste.</p>'
        +history.map((entry,i)=>'<details><summary>'+esc((i+1)+' · '+entry.step+' · '+entry.verdict+' · '+entry.after)+'</summary>'+entry.comparison+'</details>').join('')
        +'<button type="button" data-observe-clear-history>Effacer le fil de recette</button></section>';
    }
    function purchaseLinks(){
      if(!latest||busy||!before||!['G02','G03','G04','G05'].includes(step))return '';
      const p=latest.order.value.purchasing;
      if(!latest.purchaseAllowed||p?.read_only!==false||!Array.isArray(p.purchase_orders))return '<p>Accès direct au dossier Achats non projeté ou non autorisé.</p>';
      const ids=[...new Set(p.purchase_orders.filter(po=>allowedClientId(po.id)).map(po=>po.id))];
      if(!ids.length)return '<p>Aucune PO exacte projetée ; aucun raccourci ouvert.</p>';
      return '<p>Ouvrir une PO liée dans le poste Achats administratif (session actuelle ; droits vérifiés par le poste). Fermez son onglet pour revenir à cette observation.</p><ul>'
        +ids.map(id=>'<li><a target="_blank" rel="noopener" href="/dashboards/v43/purchase/index.html?po='+encodeURIComponent(id)+'">Dossier PO '+esc(id)+'</a></li>').join('')+'</ul>';
    }
    function logisticsLinks(){
      if(!latest||busy||!before||!['G06','G07','G08','G09','G10'].includes(step))return '';
      const links=[];
      const base={recette:step,market:code,order:reference};
      const add=(post,label,context={})=>{
        if(!latest.destinations.includes(post))return;
        const href='/dashboards/v43/'+post+'/index.html?'+new URLSearchParams({...base,...context});
        links.push('<li><a target="_blank" rel="noopener" href="'+esc(href)+'">'+esc(label)+'</a></li>');
      };
      if(step==='G06'&&latest.hub.state==='read'&&latest.hub.value?.reference===reference)add('hub','Ouvrir la commande au Hub');
      const values=step==='G09' ? latest.relay.value?.targets : [...(latest.hubUnits?.value||[]),...(latest.relay.value?.targets||[])];
      const pairs=[...new Map((values||[]).map(pair=>[pair.shipment+'|'+pair.box,pair])).values()];
      for(const {shipment,box} of pairs){
        if(step==='G07'){
          add('hub','Remise Hub · '+shipment+' · '+box,{shipment,box});
          add('shipping','Prise en charge Transitaire · '+shipment+' · '+box,{shipment,box});
        }
        if(step==='G08')add('shipping','Transport · '+shipment+' · '+box,{shipment,box});
        if(step==='G09')add('relay','Réception et tri · '+shipment+' · '+box,{shipment,box});
      }
      if(step==='G10')add('relay','Retrait · '+reference);
      return links.length?'<p>Fermez le poste ouvert pour retrouver cette étape et son avant. Le poste relit le dossier dans la session courante.</p><ul>'+links.join('')+'</ul>'
        :'<p>Aucun dossier exact accessible dans les projections relues pour cette étape.</p>';
    }
    const valid=(order)=>order?.reference===reference&&order.market?.code===code;
    const field=(name,value)=>[name,value??'Non projeté'];
    const table=(rows)=>'<dl>'+rows.map(([name,value])=>'<dt>'+esc(name)+'</dt><dd>'+esc(value)+'</dd>').join('')+'</dl>';
    const lines=(rows,keys)=>rows.length?rows.map(row=>keys.map(key=>esc(row[key]??'Non projeté')).join(' · ')).map(line=>'<li>'+line+'</li>').join(''):'<li>Aucun élément dans la projection lue.</li>';
    const card=(title,result,render)=>{
      if(result?.state!=='read')return '<section class="panel"><h2>'+esc(title)+'</h2><p class="note">'+esc(result?.state==='forbidden'?'Lecture non autorisée.':result?.state==='skipped'?'Non applicable à ce périmètre de recette.':'Lecture indisponible ou divergente.')+'</p></section>';
      return '<section class="panel"><h2>'+esc(title)+'</h2><p class="muted">Lecture : '+esc(result.started)+' → '+esc(result.at)+'</p>'+render(result.value)+'</section>';
    };
    // Only explicit order references inside the canonical, server-authorized market projection.
    // These sources do not support simulation_scope: never import market totals or unrelated rows.
    const exactRows=(rows,key,fields)=>{
      if(!Array.isArray(rows))throw Error('Projection incomplète');
      return rows.filter(r=>r?.[key]===reference).map(r=>Object.fromEntries(fields.map(k=>[k,r[k]??null])));
    };
    const crossed={
      supplier: ['Règlements fournisseur liés aux PO','Montants de la PO ou du paiement, jamais imputés à la commande observée. La consignation est distincte d’un débit vérifié.'],
      finance: ['Finance · encaissements et factures','Fenêtre de dates et files bornées. Aucun dépôt, règlement fournisseur ou solde marché attribué à cette commande.'],
      shipping: ['Transitaire · colis et transit','Files de transit actives et historique limité à 50 événements ; absence non concluante.'],
      relay: ['Relais · KomBox et articles','Uniquement les articles de cette commande dans les expéditions projetées ; absence non concluante.']
    };
    const crossSummary=(snap,key)=>{
      const r=snap[key];
      if(r?.state!=='read')return r?.state==='forbidden'?'Non autorisée':'Indisponible';
      return r.value.rows.length?r.value.rows.map(row=>row.map(v=>String(v??'Non projeté')).join(' · ')).join(' / '):'Aucune ligne correspondante dans la projection lue';
    };
    const crossCard=(key,snap)=>card(crossed[key][0],snap[key],d=>'<p class="note">'+esc(crossed[key][1])+'</p><p>Corrélation par référence exacte, pas de filtre de simulation natif.</p>'
      +(d.period?'<p>Période des encaissements : '+esc(d.period.from)+' → '+esc(d.period.to)+'</p>':'')
      +'<ul>'+(d.rows.length?d.rows.map(row=>'<li>'+row.map(v=>esc(v??'Non projeté')).join(' · ')+'</li>').join(''):'<li>Aucune ligne correspondante dans la projection lue ; aucun verdict d’absence.</li>')+'</ul>');
    const delta=()=>{
      if(!before||!latest||before===latest)return '';
      const pairs=[];
      const b=before.order.value,a=latest.order.value;
      for(const [name,x,y] of [['État commande',b.order.status,a.order.status],['Paiement',b.order.payment?.status,a.order.payment?.status],['Jalon canonique',b.control_position?.stage,a.control_position?.stage],['Santé',b.control_position?.health,a.control_position?.health]])pairs.push([name,String(x??'Non projeté')+' → '+String(y??'Non projeté')]);
      const eventKey=n=>JSON.stringify([n.event_key,n.created_at,n.title,n.status,n.acknowledged_at,n.resolved_at]);
      if(Array.isArray(a.notifications)&&Array.isArray(b.notifications)){
        const old=new Map();for(const n of b.notifications)old.set(eventKey(n),(old.get(eventKey(n))||0)+1);
        const changed=[];for(const n of a.notifications){const k=eventKey(n),count=old.get(k)||0;if(count)old.set(k,count-1);else changed.push(n);}
        pairs.push(['Notifications nouvelles ou modifiées',changed.length?changed.map(n=>n.event_key+' · '+n.status+' · '+n.created_at).join(' / '):'Aucune différence observée']);
      }
      if(before.hub.state==='read'&&latest.hub.state==='read')pairs.push(['Étape Hub',(before.hub.value?.current_phase??'Non visible')+' → '+(latest.hub.value?.current_phase??'Non visible')]);
      if(before.ops.state==='read'&&latest.ops.state==='read')pairs.push(['Étape Opérations',(before.ops.value.order?.stage??'Non visible')+' → '+(latest.ops.value.order?.stage??'Non visible')]);
      const sourceState=(snap,key)=>snap[key].state==='read'?'Lue':snap[key].state==='forbidden'?'Non autorisée':'Indisponible';
      for(const [label,key] of [['Source Hub','hub'],['Source Opérations','ops'],['Source communications','comms']])pairs.push([label,sourceState(before,key)+' → '+sourceState(latest,key)]);
      const linked=(rows,key)=>Array.isArray(rows)?rows.map(r=>String(r[key]??'Identifiant non projeté')+' · '+String(r.status??'Non projeté')).join(' / ')||'Aucune ligne projetée':'Non projeté';
      pairs.push(['PO liées',linked(b.purchasing?.purchase_orders,'id')+' → '+linked(a.purchasing?.purchase_orders,'id')],['Colis liés',linked(b.parcels,'reference')+' → '+linked(a.parcels,'reference')]);
      for(const key of Object.keys(crossed))pairs.push([crossed[key][0],crossSummary(before,key)+' → '+crossSummary(latest,key)]);
      return '<section class="panel"><h2>Comparaison avant / après</h2><p>Avant : '+esc(before.at)+' · Après : '+esc(latest.at)+'. Différences observées, sans attribution automatique au geste exécuté.</p>'+table(pairs)+'</section>';
    };
    function guide(){
      const selected=steps.find(s=>s[0]===step);
      const canCompare=comparable();
      return '<section class="panel"><h2>Parcours guidé · '+esc(step)+'</h2><label for="observe-step">Étape à observer</label> <select id="observe-step" '+(busy||before?'disabled':'')+'>'+steps.map(s=>'<option value="'+s[0]+'" '+(s[0]===step?'selected':'')+'>'+esc(s[0]+' · '+s[1])+'</option>').join('')+'</select>'
        +table([field('Acteur / poste réel',selected[2]),field('Préconditions à vérifier dans le poste',selected[3]),field('Effets attendus à vérifier',selected[4]),field('Contexte verrouillé',reference+' · '+code)])
        +'<p class="note">Le guide ne valide ni les préconditions ni les droits de l’exécutant. Les postes et effets non projetés restent à auditer. Pour la création avant existence, utilisez la fenêtre G01 indépendante depuis la liste Commandes.</p>'
        +'<p>1. Relire et figer l’avant. 2. Effectuer un seul geste dans le poste autorisé. 3. Relire les effets. 4. Saisir un constat humain.</p>'
        +(before?'<p>Avant figé pour '+esc(step)+' : '+esc(before.at)+'</p><button type="button" data-observe-reset '+(busy?'disabled':'')+'>Abandonner l’observation et effacer l’avant / le constat</button>':'')
        +'<p><label for="observe-verdict">Constat humain (non certifiant)</label> <select id="observe-verdict" '+(!canCompare?'disabled':'')+'><option value="">Choisir après relecture</option>'+verdicts.map(v=>'<option value="'+v[0]+'" '+(verdict===v[0]?'selected':'')+'>'+esc(v[1])+'</option>').join('')+'</select></p>'
        +'<button type="button" data-observe-record '+(!canCompare||!verdict||history.length>=maxHistory?'disabled':'')+'>Consigner le constat et préparer une nouvelle étape</button>'
        +(history.length>=maxHistory?'<p>Limite du fil atteinte (50 constats). Aucun ancien constat n’est écrasé.</p>':'')
        +purchaseLinks()+logisticsLinks()
        +'<p>Couverture de recette : À AUDITER. Aucun verdict ne vaut preuve de réception client, ni certification.</p></section>';
    }
    function draw(){
      main.innerHTML='<div class="heading"><div><h1>Observation systémique · '+esc(reference)+'</h1><p>Marché '+esc(code)+' · lecture seule · projections indépendantes</p></div></div>'
        +'<p class="note">Gardez cette fenêtre ouverte à côté du poste métier. Figez l’état avant, réalisez le geste dans son vrai poste, puis relisez. Les lectures ne constituent pas une transaction atomique ni une certification. Une absence dans une file bornée ne prouve pas une absence d’événement.</p>'
        +guide()
        +'<div class="toolbar"><button type="button" data-observe-refresh '+(busy?'disabled':'')+'>Relire les effets</button> <button type="button" data-observe-before '+(!latest||busy||before?'disabled':'')+'>Figer l’état avant</button></div><p role="status">'+esc(message)+'</p>'
        +(latest?'<p>'+esc(latest.order.value.order.simulation_scope?'Recette : '+latest.order.value.order.simulation_scope:'Activité réelle · lecture seule')+' · '+esc(latest.at)+'</p><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px">'
        +card('Commande & paiement',latest.order,d=>table([field('État',d.order.status),field('Paiement',d.order.payment?.status),field('Relais',d.order.destination?.relais?.name),field('Jalon',d.control_position?.stage),field('Santé',d.control_position?.health),field('Dernier mouvement',d.order.updated_at)])+'<h3>Historique</h3><ul>'+lines(d.history||[],['status','created_at','note'])+'</ul>')
        +card('Notifications client · enregistrement et acquittement',latest.order,d=>notificationEvidence(d.notifications))
        +card('Hub · tableau canonique',latest.hub,d=>d?table([field('Étape',d.current_phase),field('État',d.current_status),field('Attendu',d.current_expected),field('Réception',d.reception),field('Départ',d.departure)]):'<p>Référence absente du tableau retourné.</p>')
        +card('Opérations · chaîne de contrôle',latest.ops,d=>(d.order?table([field('Jalon',d.order.stage),field('Santé',d.order.health)]):'<p>Référence non visible dans la population retournée.</p>')+table([field('Population',d.population?.total),field('Lignes projetées',d.population?.shown),field('Exhaustive',d.population?.complete===true?'Oui':d.population?.complete===false?'Non':'Non projeté')]))
        +card('Achats & colis',latest.order,d=>'<h3>PO liées</h3>'+(Array.isArray(d.purchasing?.purchase_orders)?'<ul>'+lines(d.purchasing.purchase_orders,['id','supplier_name','status','updated_at'])+'</ul>':'<p>Non projeté.</p>')+'<h3>Colis</h3><ul>'+lines(d.parcels||[],['reference','status','updated_at'])+'</ul>')
        +card('Documents & notifications · registre',latest.comms,communicationsEvidence)
         +Object.keys(crossed).filter(key=>key!=='supplier'||step==='G04').map(key=>crossCard(key,latest)).join('')+'</div>'+delta()+trace():'');
    }
    const result=async(fn)=>{
      const started=new Date().toISOString();
      try{const value=await fn();return {state:'read',started,at:new Date().toISOString(),value};}
      catch{return {state:'unavailable'};}
    };
    const statusResult=state=>Promise.resolve({state});
    async function refresh(){
      if(busy||closed)return;
      busy=true;latest=null;verdict='';message='Relecture des sources autorisées…';draw();
      controller=new AbortController();const {signal}=controller;
      try{
        const session=await request('/api/market-delegation/session/capabilities',signal);
        if(!observationAllowed(session,code))throw Error('Accès retiré.');
        const actor=await request('/api/auth/me',signal);
        if(!allowedClientId(actor?.id)||actor.role!==session.role)throw Error('Identité indisponible.');
        const order=await result(async()=>{
          const d=await request('/api/admin/entities/orders/'+encodeURIComponent(reference),signal);
          if(!valid(d.order))throw Error('Commande divergente');
          return d;
        });
        if(order.state!=='read')throw Error('Commande indisponible.');
        const simulation=order.value.order.simulation_scope;
        const isCentral=session.role==='admin'&&session.central===true;
        const marketCaps=session.markets?.find(m=>m.market_code===code)?.capabilities||[];
        const marketBound=session.markets?.some(m=>m.market_code===code)===true;
        const eligible=marketBound&&(isCentral||session.role==='market_operator');
        const marketPath=encodeURIComponent(code);
        const p=order.value.purchasing;
        const supplierAllowed=step==='G04'&&isCentral&&session.contextual?.includes('purchase')&&p?.read_only===false;
        const supplierRead=async()=>{
          if(!Array.isArray(p.purchase_orders))throw Error('PO non projetées');
          const ids=[...new Set(p.purchase_orders.map(po=>po.id))];
          if(ids.some(id=>!allowedClientId(id)))throw Error('Identifiant PO invalide');
          const byPo=await Promise.all(ids.map(async id=>{
            const detail=await request('/api/purchasing/po/'+encodeURIComponent(id),signal);
            const execution=detail.supplier_execution;
            if(detail.purchase_order?.id!==id||!Array.isArray(execution?.payments)||!Array.isArray(execution?.proofs))throw Error('PO divergente');
            const groups=await Promise.all(execution.payments.map(async payment=>{
              if(!allowedClientId(payment.id))throw Error('Paiement non identifié');
              const settled=await request('/api/purchasing/supplier-payments/'+encodeURIComponent(payment.id)+'/settlements',signal);
              if(settled.payment_id!==payment.id||!Array.isArray(settled.settlements)||settled.settlements.some(row=>row.supplier_execution_payment_id!==payment.id))throw Error('Règlement divergent');
              return [
                ['PO',id,'Paiement',payment.id,payment.status,payment.reconciliation_status,'Montant attendu',payment.expected_amount,payment.currency,'Débit réel vérifié',payment.real_debit_verified===true?'Oui':'Non établi'],
                ...execution.proofs.filter(row=>row.supplier_payment_id===payment.id).map(row=>['Preuve',row.id,row.proof_source,row.observed_amount,row.currency,row.occurred_at,row.simulated?'Simulée':row.sandbox?'Sandbox':'Source réelle déclarée']),
                ...settled.settlements.map(row=>['Consignation',row.id,row.kind,row.amount_currency,row.currency,row.fees_kmf,row.debit_at,row.recorded_at]),
              ];
            }));
            return groups.flat();
          }));
          return {rows:byPo.flat()};
        };
        const [hub,ops,comms,finance,shipping,relay,supplier,hubUnits]=await Promise.all([
          session.destinations.includes('hub')?result(async()=>{
            const d=await request('/api/hub/board?market='+encodeURIComponent(code),signal);
            if(d.scope!=='HUB_GLOBAL'||!Array.isArray(d.markets)||!d.markets.includes(code)||!Array.isArray(d.orders)||(!isCentral&&(d.audience!=='MARKET_SCOPED'||d.markets.some(m=>m!==code))))throw Error('Périmètre Hub divergent');
            return d.orders.find(row=>row.reference===reference&&row.market===code)||null;
          }):statusResult('forbidden'),
          session.destinations.includes('ops')&&(isCentral||marketCaps.includes('operations.read'))?result(async()=>{
            const suffix=simulation?'?simulation_scope='+encodeURIComponent(simulation):'';
            const d=await request('/api/admin/dashboard/operations/market/'+encodeURIComponent(code)+suffix,signal);
            const c=d.control_chain;
            if(d.scope?.mode!=='market'||d.scope.market?.code!==code||!Array.isArray(c?.orders)||c.population?.simulation_scope!==(simulation||'real_only'))throw Error('Périmètre opérations divergent');
            return {order:c.orders.find(row=>row.order_reference===reference)||null,population:c.population};
          }):statusResult('forbidden'),
          session.destinations.includes('communications')&&(isCentral||marketCaps.includes('client.read'))?result(async()=>{
            const d=await request('/api/admin/communications?market='+encodeURIComponent(code)+'&order_reference='+encodeURIComponent(reference)+'&limit=100&offset=0',signal);
            if(d.market_code!==code||!Array.isArray(d.records)||!Number.isSafeInteger(d.total)||d.total<d.records.length||d.records.some(row=>row.market_code!==code||row.order_reference!==reference))throw Error('Registre divergent');
            return {records:d.records,total:d.total};
          }):statusResult('forbidden'),
          eligible&&(isCentral||marketCaps.includes('finance.read'))?result(async()=>{
            const d=await request('/api/admin/workspaces/accounting/market/'+marketPath,signal);
            if(d.scope?.code!==code)throw Error('Périmètre Finance divergent');
            const collections=exactRows(d.collections,'order_ref',['amount_kmf','confirmed_at']);
            const invoices=exactRows(d.invoices,'order_ref',['invoice_number','total_kmf','total_eur','payment_mode','payment_status','created_at','pdf_generated_at']);
            return {period:d.filters?{from:d.filters.from,to:d.filters.to}:null,rows:[
              ...collections.map(r=>['Encaissement',r.amount_kmf==null?null:String(r.amount_kmf)+' KMF',r.confirmed_at]),
              ...invoices.map(r=>['Facture',r.invoice_number,r.payment_status,r.total_kmf==null?null:String(r.total_kmf)+' KMF',r.total_eur==null?null:String(r.total_eur)+' EUR',r.payment_mode,r.created_at,r.pdf_generated_at])
            ]};
          }):statusResult('forbidden'),
          eligible&&(isCentral||marketCaps.includes('logistics.read')||marketCaps.includes('operations.read'))?result(async()=>{
            const d=await request('/api/admin/workspaces/shipping-customs/market/'+marketPath,signal);
            if(d.scope?.code!==code)throw Error('Périmètre transit divergent');
            const ready=exactRows(d.transit?.ready,'order_ref',['reference','status','shipped_at','updated_at']);
            const transit=exactRows(d.transit?.in_transit,'order_ref',['reference','status','shipped_at','updated_at']);
            const events=exactRows(d.transit?.history,'order_ref',['parcel_ref','event_type','created_at']);
            return {rows:[...ready.map(r=>['File départ',r.reference,r.status,r.shipped_at,r.updated_at]),...transit.map(r=>['File transit',r.reference,r.status,r.shipped_at,r.updated_at]),...events.map(r=>['Historique',r.parcel_ref,r.event_type,r.created_at])]};
          }):statusResult('forbidden'),
          eligible&&(isCentral||marketCaps.includes('operations.read'))?result(async()=>{
            const d=await request('/api/admin/workspaces/operations/market/'+marketPath+'/relay-shipments',signal);
            if(d.market?.code!==code||!Array.isArray(d.shipments))throw Error('Périmètre relais divergent');
            const rows=[],targets=[];
            for(const shipment of d.shipments){
              if(!Array.isArray(shipment.boxes))throw Error('KomBox non projetées');
              for(const box of shipment.boxes){
                if(!Array.isArray(box.orders))throw Error('Commandes non projetées');
                for(const order of box.orders.filter(o=>o?.reference===reference)){
                  if(allowedReference(shipment.reference)&&allowedReference(box.reference))targets.push({shipment:shipment.reference,box:box.reference});
                  if(!Array.isArray(order.items))throw Error('Articles non projetés');
                  for(const item of order.items)rows.push(['Expédition',shipment.reference,'Jalon',shipment.stage,'KomBox',box.reference,'Article',item.order_item_id,'Attendu',item.expected,'Reçu',item.received,'Écart',item.received_gap,'Remis',item.handed]);
                }
              }
            }
            return {rows,targets};
          }):statusResult('forbidden'),
          supplierAllowed?result(supplierRead):statusResult(step==='G04'?'forbidden':'skipped'),
          ['G07','G08'].includes(step)&&session.destinations.includes('hub')&&(isCentral||marketCaps.includes('operations.read'))?result(async()=>{
            const detail=await request('/api/hub/dossier?market='+marketPath,signal);
            if(detail.market?.code!==code||!Array.isArray(detail.boxes))throw Error('Dossier Hub divergent.');
            return detail.boxes.filter(box=>allowedReference(box.reference)&&allowedReference(box.shipment_ref)
              &&box.contents?.some(line=>line.order_ref===reference)).map(box=>({shipment:box.shipment_ref,box:box.reference}));
          }):statusResult('skipped')
        ]);
        if(signal.aborted||closed)return;
        // Final session check prevents retaining a prior snapshot when the role or
        // relevant capabilities changed during the independent reads.
        const end=await request('/api/market-delegation/session/capabilities',signal);
        const finalActor=await request('/api/auth/me',signal);
        if(finalActor?.id!==actor.id||finalActor.role!==end.role)throw Error('Identité modifiée.');
        const fingerprint=s=>JSON.stringify([s.role,s.central,[...(s.destinations||[])].sort(),[...(s.contextual||[])].sort(),s.markets?.some(m=>m.market_code===code)??false,[...(s.markets?.find(m=>m.market_code===code)?.capabilities||[])].sort()]);
        if(!observationAllowed(end,code)||fingerprint(end)!==fingerprint(session))throw Error('Autorité modifiée.');
        if(signal.aborted||closed)return;
        const authority=fingerprint(end),scope=order.value.order.simulation_scope??null;
        const nextContext=JSON.stringify([actor.id,authority,scope]);
        if(context!==null&&context!==nextContext){
          purge();
          message='Identité, périmètre ou autorité modifié : avant et constat effacés, fil effacé. Figez un nouvel état.';
        }else message='Sources relues. Les lectures indisponibles restent signalées.';
        context=nextContext;
        latest={at:new Date().toISOString(),authority,scope,order,hub,ops,comms,finance,shipping,relay,supplier,hubUnits,destinations:end.destinations,purchaseAllowed:end.role==='admin'&&end.central===true&&end.contextual?.includes('purchase')};
      }catch{latest=null;purge();message='Accès ou commande indisponible. Les observations précédentes ont été effacées.';}
      finally{busy=false;if(!closed)draw();}
    }
    main.addEventListener('click',event=>{
      if(closed)return;
      if(event.target.closest('[data-observe-refresh]')){void refresh();return;}
      if(event.target.closest('[data-observe-clear-history]')&&!busy){history=[];draw();return;}
      if(event.target.closest('[data-observe-record]')){
        if(comparable()&&verdict&&history.length<maxHistory){
          history.push({step,verdict:verdicts.find(v=>v[0]===verdict)[1],after:latest.at,comparison:delta()});
          reset();latest=null;
          message='Constat consigné. Sélectionnez une étape et relisez avant de figer un nouvel état.';
          draw();
        }
        return;
      }
      if(event.target.closest('[data-observe-reset]')&&!busy){reset();latest=null;message='Observation effacée. Relisez avant de figer un nouvel état.';draw();return;}
      if(event.target.closest('[data-observe-before]')&&latest&&!busy&&!before){before=latest;verdict='';message='État avant conservé pour '+step+'. Exécutez le geste dans son poste puis relisez.';draw();}
    });
    main.addEventListener('change',event=>{
      if(busy||closed)return;
      if(event.target.id==='observe-step'&&!before&&steps.some(s=>s[0]===event.target.value)&&step!==event.target.value){
        step=event.target.value;latest=null;reset();message='Nouvelle étape : relisez les sources avant de figer l’avant.';draw();
      }
      if(event.target.id==='observe-verdict'&&before&&latest&&before!==latest&&(event.target.value===''||verdicts.some(v=>v[0]===event.target.value))){
        verdict=event.target.value;draw();
      }
    });
    window.addEventListener('pagehide',()=>{closed=true;controller?.abort();purge();latest=null;});
    await refresh();
  }
  let market=central?'ALL':marketCodes[0],rows=[],page=1,totalPages=0,search='',record=null,tab='Synthèse',listTab=orders?'Toutes':'Comptes',pending,searchTimer;
  let listReturn=null;
  const notProjected='<p class="note">Lecture indisponible pour ce périmètre.</p>';
  async function load(path,{preserveList=false}={}){
    pending?.abort();
    pending=new AbortController();
    const {signal}=pending;
    if(!preserveList)main.textContent='Chargement…';
    try{
      const payload=await request(path,signal);
      return signal.aborted?undefined:payload;
    }catch(error){
      if(!signal.aborted){
        const target=preserveList?main.querySelector('[data-record-results]'):main;
        if(target)target.innerHTML=notProjected+'<button class="link" data-record-command="retry">Réessayer</button>';
      }
    }
  }
  const visibleRows=()=>fullOrderList?rows:orders&&listTab!=='Toutes'?[]:orders&&search.trim()?rows.filter(row=>[row.reference,row.status,row.market_code].some(value=>String(value??'').toLocaleLowerCase('fr').includes(search.trim().toLocaleLowerCase('fr')))):rows;
  function canOpen(i){
    const row=visibleRows()[i];
    return !!row&&(orders
      ? allowedReference(row.reference)&&(central||orderDetailMarkets.has(market))
      : (central?market==='ALL':marketCodes.includes(market))&&typeof row.phone==='string'&&/^\+?[0-9]{6,20}$/.test(row.phone));
  }
  function exactReference(){
    const ref=search.trim();
    return orders&&allowedReference(ref)&&(central||orderDetailMarkets.has(market))?ref:null;
  }
  // Display only the established order-state vocabulary; unknown codes remain visible.
  const orderLabels=Object.freeze({
    pending:'En attente',pending_group_payment:'Paiement groupé en attente',confirmed:'Confirmée',
    ordered:'Commandée au fournisseur',preparation:'En préparation',shipped:'Expédiée',
    in_transit:'En transit',available:'Disponible au relais',collected:'Remise client',
    cancelled:'Annulée',refunded:'Remboursée'
  });
  const orderLabel=value=>value==null?'Non projeté':Object.hasOwn(orderLabels,value)?orderLabels[value]:'État non reconnu ('+value+')';
  function businessList(cols,entries,visible){
    const headers=cols.map(c=>'<th scope="col">'+esc(c)+'</th>').join('');
    const body=entries.map((cells,i)=>'<tr>'+cells.map((value,j)=>{
      const label=esc(cols[j]);
      let content=esc(value);
      if(j===0&&canOpen(i))content='<button type="button" class="open-row km-record-identity" data-b4-open="'+i+'" aria-label="'+esc((orders?'Ouvrir la commande ':'Ouvrir le dossier client ')+String(value??'Non projeté'))+'">'+esc(value)+'</button>';
      if(orders&&j===2&&!(fullOrderList&&listTab==='Bloquées'))content='<span title="'+esc(visible[i].status)+'">'+esc(orderLabel(visible[i].status))+'</span>';
      return '<td data-label="'+label+'"'+(orders&&j===3?' class="km-number"':'')+'>'+content+'</td>';
    }).join('')+'</tr>').join('');
    return '<div class="sheet km-business-register"><table class="table km-business-table"><thead><tr>'+headers+'</tr></thead><tbody>'+body+'</tbody></table></div>';
  }
  function listView({preserveList=false}={}){
    if(fullOrderList)main.dataset.v44MockView=listTab;
    const visible=visibleRows();
    const label=visible.length+' dossier(s) affiché(s)';
    const view=window.V43RecordsView({esc,tab:listTab,canOpen,id,search,countLabel:label,scopeLabel:market==='ALL'?'Tous les marchés autorisés':'Marché '+market});
    const cols=orders?['Référence','Marché','État','Unités']:view.clientConfig.cols;
    const entries=visible.map(row=>orders?[row.reference,row.market_code??(market==='ALL'?null:market),fullOrderList&&listTab==='Bloquées'?'Bloquée · sourcing':row.status,fullOrderList?row.units:null]:[row.name,null,row.last_order_at]);
    const pagination=(orders&&!fullOrderList)||totalPages<2?'':'<nav aria-label="Pagination des dossiers"><button data-record-command="previous" '+(page<=1?'disabled':'')+'>Précédent</button> Page '+page+' sur '+totalPages+' <button data-record-command="next" '+(page>=totalPages?'disabled':'')+'>Suivant</button></nav>';
    const exact=exactReference();
    const objectForms=orders?[['settlement','Règlement marché'],['deposit','Dépôt'],['unsold','Invendu']].map(([kind,label])=>{
      const scopes=(caps.markets||[]).map(m=>m.market_code).filter(code=>/^[A-Z]{2}$/.test(code)&&objectAllowed(caps,kind,code));
      return scopes.length?'<form action="/dashboards/v43/orders/index.html" target="_blank" rel="noopener"><input type="hidden" name="observe_object" value="'+kind+'"><strong>'+esc(label)+'</strong> <label>Marché <select name="market">'+scopes.map(code=>'<option>'+esc(code)+'</option>').join('')+'</select></label> <label>Référence exacte du dossier <input name="reference" required maxlength="80"></label> <button>Observer</button></form>':'';
    }).join(''):'';
    const objectGuide=objectForms?'<details><summary>Observer un règlement, un dépôt ou un invendu</summary>'+objectForms+'</details>':'';
    const direct=exact?'<p><button class="link" type="button" data-record-command="exact">Ouvrir la commande par référence exacte : '+esc(exact)+'</button></p>':'';
    const checkoutScopes=orders&&recipeMode?(caps.markets||[]).map(m=>m.market_code).filter(code=>/^[A-Z]{2}$/.test(code)&&observationAllowed(caps,code)):[];
    const checkoutGuide=checkoutScopes.length?'<form action="/dashboards/v43/orders/index.html" target="_blank" rel="noopener"><input type="hidden" name="observe_checkout" value="1"><strong>G01 · Observer avant création</strong> <label>Marché <select name="market">'+checkoutScopes.map(code=>'<option>'+esc(code)+'</option>').join('')+'</select></label> <button>Ouvrir la recette checkout</button></form>':'';
    const orderNotice = fullOrderList && listTab === 'Bloquées' ? '<p class="note">Commandes payées portant un blocage sourcing.</p>' : !fullOrderList && orders && listTab === 'Toutes' ? '<p class="note">Liste complète non projetée. Le serveur fournit ici les commandes prioritaires.</p>' : '';
    const table = !fullOrderList && orders && listTab !== 'Toutes' ? '<p class="note" data-projection="non-projete">Non projeté : aucune liste dédiée fournie par le serveur pour cet onglet.</p>'
      : entries.length ? businessList(cols,entries,visible) : '<p>Aucun résultat.</p>';
    const body=direct+checkoutGuide+objectGuide+view.panel(orders&&!fullOrderList&&listTab==='Toutes'?'Commandes prioritaires':listTab,orderNotice+table)+pagination+
      (!orders&&central&&market!=='ALL'?'<p class="note">Le dossier client central est accessible dans la vue tous marchés.</p>':'');
    const region=main.querySelector('[data-record-results]');
    if(preserveList&&region){
      main.querySelector('#match-count').textContent=label;
      region.innerHTML=body;
      return;
    }
    const tabs=view.tabs(orders?(view.orderTabs||[]):view.clientConfig.tabs);
    main.innerHTML=view.heading()+view.searchToolbar()+tabs+'<div data-record-results>'+body+'</div>';
    if(fullOrderList)for(const button of main.querySelectorAll('[data-record-tab]'))if(button.dataset.recordTab===listTab)button.setAttribute('aria-current','page');
  }
  async function loadList({preserveList=false}={}){
    delete main.dataset.v44MockView;
    clearTimeout(searchTimer);
    searchTimer=undefined;
    record=null;
    rows=[];
    totalPages=0;
    if((!central||market!=='ALL')&&!marketCodes.includes(market)){
      pending?.abort();
      rows=[];
      main.innerHTML=notProjected;
      return;
    }
    const suffix=market==='ALL'?'':'/market/'+encodeURIComponent(market);
    const query=fullOrderList?'?'+new URLSearchParams({view:'records',queue:orderQueues[listTab],page:String(page),search}):orders?'':'?'+new URLSearchParams({page:String(page),search,...(listTab==='Activité récente'?{sort:'recent'}:{})});
    if(preserveList){
      rows=[];
      main.querySelector('#match-count').textContent='';
      main.querySelector('[data-record-results]').textContent='Chargement…';
    }
    const result=await load(indexEndpoint+suffix+query,{preserveList});
    if(!result)return;
    const correctScope=market==='ALL'?result.scope?.mode==='global':result.scope?.mode==='market'&&result.scope.market?.code===market;
    const entries=fullOrderList?result.orders:orders?result.priority_orders:result.clients;
    if(!correctScope||!Array.isArray(entries)){
      const target=preserveList?main.querySelector('[data-record-results]'):main;
      target.innerHTML=notProjected;
      return;
    }
    const pagination=result.pagination;
    // Never infer a total from the number of rows on this page.
    const paginated=!orders||fullOrderList;
    if(paginated&&pagination&&(!Number.isSafeInteger(pagination.page)||pagination.page!==page||
        !Number.isSafeInteger(pagination.total_pages)||pagination.total_pages<0)){
      const target=preserveList?main.querySelector('[data-record-results]'):main;
      if(target)target.innerHTML=notProjected+'<button class="link" data-record-command="retry">Réessayer</button>';
      return;
    }
    totalPages=Number.isSafeInteger(pagination?.total_pages)?pagination.total_pages:0;
    if(paginated&&pagination&&page>Math.max(1,totalPages)){
      // Rows may disappear between reads; re-read the last valid server page.
      // No client-side synthesis and no change of market, queue or search.
      page=Math.max(1,totalPages);
      return loadList({preserveList});
    }
    rows=entries;
    listView({preserveList});
  }
  function orderBody(view,payload){
    const order=payload.order;
    if(tab==='Articles')return view.table(['Article','Quantité'],(payload.items??[]).map(row=>[row.product_name,row.quantity]));
    if(tab==='Paiements')return view.infoRows([['État',order.payment?.status],['Mode',order.payment?.mode],['Montant',order.payment?.market_total_available?order.payment.market_total+' '+order.payment.market_currency:null]]);
    if(tab==='Traçabilité')return view.table(['État','Date','Note'],(payload.history??[]).map(row=>[orderLabel(row.status)+' · '+String(row.status??'Non projeté'),row.created_at,row.note]));
    return view.infoRows([['Référence',order.reference],['Marché',order.market?.code],['État',orderLabel(order.status)],['Code état',order.status],['Relais',order.destination?.relais?.name],['Créée le',order.created_at]]);
  }
  function clientBody(view,payload){
    if(tab==='Commandes')return view.table(['Référence','État','Marché'],(payload.orders??[]).map(row=>[row.reference,row.status,row.market?.code]));
    if(tab==='Historique')return view.table(['Événement','Date'],(payload.timeline??[]).map(row=>[row.title??row.type,row.at??row.created_at]));
    return view.infoRows([['Compte',payload.client.name],['Commandes',payload.summary?.orders_total],['Première commande',payload.client.first_order_at],['Dernière commande',payload.client.last_order_at]]);
  }
  function communicationsContext(){
    if(orders&&allowedReference(record?.order?.reference))return {orderReference:record.order.reference};
    if(!orders&&allowedClientId(record?.communications?.client_id))return {clientId:record.communications.client_id};
    return null;
  }
  function purchasingPanel(view){
    const projections=record?.purchasing;
    if(!orders||!Array.isArray(projections?.purchase_orders)||!projections.purchase_orders.length)return '';
    const canOpenPurchase=central&&caps.contextual?.includes('purchase')&&projections.read_only===false&&window.parent!==window;
    return view.panel('Achats administratifs',projections.purchase_orders.map(po=>'<div class="line"><span>'
      +esc(po.supplier_name)+' · '+esc(po.status)+'</span>'
      +(canOpenPurchase&&allowedClientId(po.id)?'<button class="link" data-record-po="'+esc(po.id)+'">Ouvrir le dossier fournisseur</button>':'')
      +'</div>').join(''));
  }
  function validObservationLink(order){return allowedReference(order?.reference)&&/^[A-Z]{2}$/.test(order?.market?.code||'')&&observationAllowed(caps,order.market.code);}
  function recordView(){
    delete main.dataset.v44MockView;
    const view=window.V43RecordsView({esc,tab,list:false});
    const title=orders?'Commande 360':'Client 360';
    const communications=communicationsContext()&&caps.destinations.includes('communications')&&window.parent!==window
      ?view.panel('Documents & notifications','<button class="link" data-record-command="communications">Ouvrir le registre</button>'):'';
    const observation=orders&&validObservationLink(record?.order)?view.panel('Recette guidée · observation','<p>Observer les effets de cette commande dans les postes autorisés, avant et après un geste réel.</p><a class="link" target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?observe='+encodeURIComponent(record.order.reference)+'&amp;market='+encodeURIComponent(record.order.market.code)+'">Ouvrir la fenêtre d’observation</a>'):'';
    const scopeNote=!orders&&!central?'<p class="note">Fiche consolidée sur tous mes marchés autorisés. Retour à la liste du marché '+esc(market)+'.</p>':'';
    const identity=fullOrderList&&record?.order?'<div class="km-order-record-context"><strong>'+esc(record.order.reference)+'</strong><span>État : '+esc(orderLabel(record.order.status))+'</span></div>':'';
    main.innerHTML='<button class="link" data-record-command="back">Retour aux '+(orders?'commandes':'clients')+'</button><h1>'+title+'</h1>'+identity+
      view.tabs(view.labels[id])+scopeNote+view.panel(esc(tab),orders?orderBody(view,record):clientBody(view,record))+communications+purchasingPanel(view)+observation;
  }
  function rememberList(key,kind){
    listReturn={market,page,search,listTab,key,kind,y:window.scrollY||0};
  }
  async function backToList(){
    const saved=listReturn;
    listReturn=null;
    pending?.abort();
    record=null;
    await loadList();
    if(!saved||saved.market!==market||saved.page!==page||saved.search!==search||saved.listTab!==listTab)return;
    const i=visibleRows().findIndex(row=>(orders?row.reference:row.phone)===saved.key);
    const target=saved.kind==='exact'?main.querySelector?.('[data-record-command="exact"]'):i>=0?main.querySelector?.('[data-b4-open="'+i+'"]'):null;
    target?.focus?.({preventScroll:true});
    window.scrollTo?.(0,saved.y);
  }
  async function open(i){
    if(!canOpen(i))return;
    const row=visibleRows()[i],key=orders?row.reference:row.phone;
    rememberList(key,'row');
    return openRecord(key);
  }
  async function openRecord(key){
    clearTimeout(searchTimer);
    searchTimer=undefined;
    record=null;
    const contextQuery=!orders&&window.parent!==window&&caps.destinations.includes('communications')?'?include_communications_context=1':'';
    const result=await load('/api/admin/entities/'+id+'/'+encodeURIComponent(key)+contextQuery);
    if(!result)return;
    const valid=orders?result.order?.reference===key&&/^[A-Z]{2}$/.test(result.order.market?.code||'')&&(market==='ALL'?central:result.order.market.code===market):result.client?.phone===key&&result.scope?.mode===(central?'global':'market');
    if(!valid){main.innerHTML=notProjected+'<button class="link" data-record-command="back">Retour à la liste</button>';return;}
    record=result;
    tab='Synthèse';
    recordView();
  }
  main.addEventListener('click',event=>{
    const po=event.target.closest('[data-record-po]')?.dataset.recordPo;
    if(po&&central&&caps.contextual?.includes('purchase')&&record?.purchasing?.read_only===false
      &&record.purchasing.purchase_orders?.some(entry=>entry.id===po)&&allowedClientId(po)){
      window.parent.postMessage({type:'km-v43-purchase-open',po},location.origin);
      return;
    }
    const row=event.target.closest('[data-b4-open]');
    if(row){open(Number(row.dataset.b4Open));return;}
    const next=event.target.closest('[data-record-tab]')?.dataset.recordTab;
    if(record&&next){tab=next;recordView();return;}
    if(orders&&next&&next!==listTab){
      listTab=next;
      if(fullOrderList){clearTimeout(searchTimer);page=1;loadList();return;}
      listView();return;
    }
    if(!orders&&next&&next!==listTab){
      clearTimeout(searchTimer);
      listTab=next;page=1;loadList();return;
    }
    const action=event.target.closest('[data-record-command]')?.dataset.recordCommand;
    if(action==='exact'){const ref=exactReference();if(ref){rememberList(ref,'exact');void openRecord(ref);}return;}
    if(action==='retry')loadList();
    if(action==='back'){void backToList();}
    if(action==='previous'&&page>1){page--;loadList();}
    if(action==='next'&&page<totalPages){page++;loadList();}
    if(action==='communications'){
      const context=communicationsContext();
      if(context)window.parent.postMessage({type:'km-v43-record-communications',...context},location.origin);
    }
  });
  main.addEventListener('input',event=>{
    if(event.target.id!=='list-search')return;
    search=event.target.value;
    if(orders&&!fullOrderList){listView({preserveList:true});return;}
    pending?.abort();
    rows=[];
    main.querySelector('#match-count').textContent='';
    main.querySelector('[data-record-results]').textContent='Chargement…';
    clearTimeout(searchTimer);
    page=1;
    searchTimer=setTimeout(()=>loadList({preserveList:true}),250);
  });
  window.addEventListener('message',event=>{
    const next=event.data?.market;
    if(event.source!==window.parent||event.origin!==location.origin||event.data?.type!=='km-v43-records-market')return;
    const {reference,orderMarket}=event.data;
    if(orders&&allowedReference(reference)&&marketCodes.includes(orderMarket)&&(central||orderDetailMarkets.has(orderMarket))){
      if(record?.order?.reference===reference&&record.order.market?.code===orderMarket)return;
      clearTimeout(searchTimer);
      listReturn=null;
      market=orderMarket;
      record=null;
      rows=[];
      page=1;
      openRecord(reference);
      return;
    }
    if(typeof next!=='string'||(next!=='ALL'&&!/^[A-Z]{2}$/.test(next)))return;
    const selected=next==='ALL'&&!central?marketCodes[0]:next;
    if(market===selected&&pending&&!pending.signal.aborted)return;
    clearTimeout(searchTimer);
    listReturn=null;
    market=selected;
    page=1;
    loadList();
  });
  if(window.parent===window&&orders&&typeof location!=='undefined'&&location.search){
    const params=new URLSearchParams(location.search),reference=params.get('observe'),code=params.get('market');
    if(params.has('observe_checkout')){
      if(!code||!/^[A-Z]{2}$/.test(code)||!observationAllowed(caps,code)||!caps.markets?.some(m=>m.market_code===code)){main.textContent='Observation non autorisée.';return;}
      await observeCheckout(code);return;
    }
    if(params.has('observe_object')){
      const kind=params.get('observe_object'), ref=params.get('reference');
      const validRef=kind==='deposit'?allowedReference(ref):allowedClientId(ref);
      if(!['settlement','deposit','unsold'].includes(kind)||!validRef||!code||!/^[A-Z]{2}$/.test(code)||!objectAllowed(caps,kind,code)){
        main.textContent='Observation non autorisée.';return;
      }
      await observeObject(kind,ref,code);return;
    }
    if(params.has('observe')){
      if(!allowedReference(reference)||!code||!/^[A-Z]{2}$/.test(code)||!observationAllowed(caps,code)){main.textContent='Observation non autorisée.';return;}
      await observe(reference,code);return;
    }
  }
  if(window.parent===window)await loadList();
  else window.parent.postMessage({type:'km-v43-records-ready',destination:id},location.origin);
})();
