'use strict';

(async function(){
  const main=document.getElementById('main');
  const id=document.body.dataset.destination;
  const orders=id==='orders';
  const esc=value=>String(value??'Non disponible').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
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
    if(session?.guidedRecipe===false)return false;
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
    if(!Array.isArray(rows))return '<p>Notifications non disponible.</p>';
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
      main.innerHTML='<div class="km-recipe-shell"><div class="km-recipe-header"><p class="km-recipe-kicker">KOMERCE · RECETTE GUIDÉE</p><h1>G01 · avant création de commande</h1><p>Marché '+esc(code)+' · lecture seule · véritable checkout client</p></div><section class="panel km-recipe-guide"><h2>Passer une commande réelle</h2><p>Client · boutique. Préparez le checkout, figez l’avant, puis confirmez une seule fois dans la boutique. Revenez ici et relisez les effets.</p><p><strong>Résultat attendu :</strong> une commande corrélée à la préparation exacte ; le statut de paiement dépend du rail choisi.</p><h3>'+esc(!input?'1. Préparer la référence':!before?'2. Figer l’avant':'3. Confirmer dans la boutique puis relire')+'</h3>'
        +(!input?'<form class="km-recipe-form" data-checkout-observation-form><label>Référence G01 fournie par le client <input name="checkout_reference" autocomplete="off" required maxlength="180"></label><button>Relire la préparation</button></form><p>Dans une session navigateur séparée, ouvrir <a target="_blank" rel="noopener" href="/boutique?market='+encodeURIComponent(code)+'&amp;recette_checkout=1">la boutique '+esc(code)+' en mode recette ↗</a> (copier le lien vers le profil client). Dans le checkout, utiliser « Préparer la référence de recette G01 ». Ne pas reconnecter le compte client dans la session du responsable de marché et ne confirmer qu’après avoir figé l’avant.</p>'
          :'<p>Rail préparé : '+esc(input.rail)+' · référence verrouillée dans cette fenêtre</p><button type="button" data-checkout-read '+(busy?'disabled':'')+'>Relire les effets</button> <button type="button" data-checkout-before '+(!latest||latest.data.state!=='NOT_OBSERVED'||before||busy?'disabled':'')+'>Figer l’avant</button> <button type="button" data-checkout-reset '+(busy?'disabled':'')+'>Changer de préparation</button>')
        +'<p role="status">'+esc(message)+'</p></section><div class="km-recipe-snapshots">'+card('Avant',before)+card('Dernière lecture',latest)+'</div><details class="panel km-recipe-proof"><summary>Effets et preuves détaillés</summary>'
        +(latest?.detail?'<section class="panel"><h2>Historique commande</h2><ul>'+((latest.detail.timeline||latest.detail.history||[]).map(h=>'<li>'+esc(h.status||h.event||h.event_type)+' · '+esc(h.created_at||h.at)+'</li>').join('')||'<li>Historique non disponible dans cette lecture.</li>')+'</ul></section><section class="panel"><h2>Notifications client</h2>'+notificationEvidence(latest.detail.notifications)+'</section>':'')
        +(latest?.effects?effectCard('Hub · tableau réel',latest.effects.hub,d=>d?'<p>Jalon '+esc(d.current_phase)+'</p>':'<p>Référence absente du tableau lu ; absence non concluante.</p>')
          +effectCard('Opérations · chaîne réelle',latest.effects.ops,d=>d?'<p>Jalon '+esc(d.stage)+' · santé '+esc(d.health)+'</p>':'<p>Référence absente de la projection lue ; absence non concluante.</p>')
          +effectCard('Documents & notifications · registre',latest.effects.comms,communicationsEvidence):'')
        +'</details>'+(latest?.data.state==='COMMITTED'&&before?'<p>Commit de création observé après la baseline. L’encaissement dépend du statut de paiement relu ; aucune certification automatique.</p><a target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?observe='+encodeURIComponent(latest.data.order.reference)+'&amp;market='+encodeURIComponent(code)+'">Ouvrir le parcours guidé de la commande ↗</a>':'')+'</div>';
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
    const readObject = async (signal,session) => {
      const prefix='/api/market-delegation/markets/'+encodeURIComponent(code);
      if(kind==='settlement'){
        const endpoint=session.role==='admin'&&session.central===true?'/api/admin/market-settlements/markets/'+encodeURIComponent(code)+'/settlements':prefix+'/settlements';
        const data=await request(endpoint,signal);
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
    let before=null,latest=null,principal=null,busy=false,closed=false,controller=null,message='',objectVerdict='',objectRecorded=null;
    const title={settlement:'G11 · règlement marché',deposit:'G11 · dépôt d’espèces',unsold:'G12 · invendu'}[kind];
    const fields={settlement:['Référence','État','Montant','Devise','Référence paiement','Payé le','Reçu le'],
      deposit:['Référence','État','Montant KMF','Mode','Déposé le','Net reçu KMF','Net contrôlé KMF','Référence de preuve'],
      unsold:['Référence','État','Canal','Prix proposé KMF','Prix obtenu KMF','Résolu le','Commande liée par le serveur']}[kind];
    const snapshot=value=>value?'<p>'+esc(value.at)+'</p><dl>'+fields.map((field,i)=>'<dt>'+esc(field)+'</dt><dd>'+esc(value.row[i])+'</dd>').join('')+'</dl>':'<p>Non établi.</p>';
    function draw(){
      main.innerHTML='<div class="km-recipe-shell"><div class="km-recipe-header"><p class="km-recipe-kicker">KOMERCE · RECETTE GUIDÉE</p><h1>'+esc(title)+'</h1><p>'+esc(code)+' · '+esc(reference)+' · lecture seule indépendante d’une commande</p></div><section class="panel km-recipe-guide"><h2>Votre mission</h2><p>'+esc(kind==='unsold'?'Admin ou délégué autorisé : réaliser une décision sur l’invendu exact dans le poste Stock.':'Finance, marché ou relais : réaliser un seul geste autorisé sur le dossier exact.')+'</p><p>Figez l’avant, effectuez le geste dans le poste réel, puis relisez. Une absence dans une file bornée ne prouve pas une résolution.</p><p><strong>Résultat attendu :</strong> '+esc(kind==='settlement'?'Statut du règlement et références de paiement cohérents avec le geste autorisé.':kind==='deposit'?'État du dépôt, montant et preuve de garde cohérents avec le geste autorisé.':'État de résolution, canal, prix et lien serveur vérifiés ; les effets stock et communication restent à auditer.')+'</p><h3>'+esc(!before?'1. Figer l’état initial':'2. Réaliser le geste puis relire')+'</h3>'
        +'<button type="button" data-object-read '+(busy?'disabled':'')+'>Relire</button> <button type="button" data-object-before '+(!latest||busy||before?'disabled':'')+'>Figer l’avant</button>'
        +(before&&latest&&!busy?'<p><a target="_blank" rel="noopener" href="/dashboards/v43/'+(kind==='unsold'?'stock/index.html?recette=G12&amp;unsold=':'finance/index.html?recette=G11&amp;'+kind+'=')+encodeURIComponent(reference)+'&amp;market='+encodeURIComponent(code)+'">Ouvrir '+(kind==='unsold'?'Stock local &amp; invendus':'Finance &amp; comptabilité')+' · dossier '+esc(reference)+' ↗</a> — poste métier réel, dossier ciblé et droits revérifiés. Fermez cet onglet pour revenir à la comparaison.</p>':'')+'<p role="status">'+esc(message)+'</p></section><div class="km-recipe-snapshots"><section class="panel"><h2>Avant</h2>'+snapshot(before)+'</section><section class="panel"><h2>Dernière lecture</h2>'+snapshot(latest)+'</section></div>'
        +(before&&latest&&before!==latest?'<section class="panel km-recipe-guide"><h2>3. Consigner le constat</h2><label for="observe-object-verdict">Constat humain (non certifiant)</label> <select class="km-recipe-verdict" id="observe-object-verdict" '+(busy||objectRecorded?'disabled':'')+'><option value="">Choisir après comparaison</option>'+['Concordance partielle constatée','Écart constaté','Observation à compléter'].map(v=>'<option '+(objectVerdict===v?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select> <button class="km-recipe-btn km-recipe-primary" data-object-record type="button" '+(!objectVerdict||busy||objectRecorded?'disabled':'')+'>Consigner le constat</button>'+(objectRecorded?'<p role="status">Constat consigné dans cette fenêtre : '+esc(objectRecorded)+'</p>':'')+'<p>Ce constat ne certifie pas la preuve serveur.</p></section>':'')
        +(before?'<button type="button" data-object-reset '+(busy?'disabled':'')+'>Préparer une nouvelle observation</button>':'')+'</div>';
    }
    async function read(){
      if(busy||closed)return;
      busy=true;latest=null;objectVerdict='';objectRecorded=null;draw();
      controller=new AbortController();const {signal}=controller;
      try{
        const start=await request('/api/market-delegation/session/capabilities',signal);
        const actor=await request('/api/auth/me',signal);
        if(!allowed(start)||!allowedClientId(actor?.id)||actor.role!==start.role)throw Error();
        const row=await readObject(signal,start);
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
      if(event.target.closest('[data-object-record]')&&!busy&&before&&latest&&before!==latest&&objectVerdict&&!objectRecorded){objectRecorded=objectVerdict;draw();}
      if(event.target.closest('[data-object-reset]')&&!busy){before=null;latest=null;objectVerdict='';objectRecorded=null;message='Nouvelle observation : relisez les sources.';draw();}
    });
    main.addEventListener('change',event=>{if(!closed&&!busy&&!objectRecorded&&before&&latest&&before!==latest&&event.target.id==='observe-object-verdict'&&['','Concordance partielle constatée','Écart constaté','Observation à compléter'].includes(event.target.value)){objectVerdict=event.target.value;draw();}});
    window.addEventListener('pagehide',()=>{closed=true;controller?.abort();before=null;latest=null;principal=null;main.innerHTML='';});
    await read();
  }
  // Guidance only; no capability or business writer is inferred from this catalog.
  const guideSteps=[
    ['G01','Commande et encaissement','Client · boutique','Checkout exact préparé dans la fenêtre G01 ou commande déjà créée','Commande, paiement, historique et notification si prévue'],
    ['G02','Engagement et transmission achat','Responsable Hub · Achats','PO liée et engagement autorisé','PO, envoi, Hub et Opérations'],
    ['G03','Confirmation fournisseur','Responsable Hub · Validation / Suivi','PO transmise et quantités identifiées','Confirmation, reliquat, Hub'],
    ['G04','Règlement fournisseur','Hub puis Finance · postes distincts','Autorisation et paiement fournisseur identifiés','PO, références de paiement, preuves et consignations autorisées'],
    ['G05','Réception et contrôle','Agent Hub','PO attendue et articles identifiés','Quantités, défauts, reliquats, Hub'],
    ['G06','Constitution / fermeture KOMBOX','Agent Hub · Atelier','Articles conformes et KOMBOX identifiée','Contenu, fermeture, colis et document si prévu'],
    ['G07','Remise Hub et départ','Hub puis Transitaire','KOMBOX fermée et départ identifié','Hub, expédition et Opérations'],
    ['G08','Transport et arrivée','Transitaire','Expédition et KOMBOX identifiées','Jalons transport, Opérations et Relais'],
    ['G09','Réception et tri Relais','Agent Relais','KOMBOX et relais destinataire identifiés','Réception, tri, disponibilité et notification si prévue'],
    ['G10','Remise client','Agent Relais','Commande disponible et retrait autorisé','Retrait, historique, Opérations ; aucun second paiement'],
    ['G11','Règlement marché / espèces','Finance / marché / relais selon autorité','Règlement ou dépôt identifié par le serveur','Garde et journal Finance (projection à compléter)'],
    ['G12','Invendus','Admin ou délégué autorisé','Invendu identifié et lien commande prouvé si applicable','État après décision, stock et communication si prévue']
  ];

  // Pedagogical explanations are not executable business rules or proof.
  const guideKnowledge={
  "G01": [
    "Comprendre comment une intention d'achat devient une commande et comment son paiement évolue.",
    "Dans la boutique du marché, préparer une référence de recette, puis effectuer le checkout sous l'identité client autorisée. Pour une commande existante, observer uniquement un geste restant à jouer.",
    "Une commande créée n'est pas nécessairement encaissée. Le rail et le statut serveur font foi ; une notification enregistrée n'est pas une livraison externe.",
    "Une commande créée signifie-t-elle toujours que le client a payé ?",
    "Non. Il faut relire le rail et l'état du paiement ; par exemple un cash impayé ne vaut pas encaissement."
  ],
  "G02": [
    "Comprendre la différence entre commande client et engagement d'achat auprès d'un fournisseur.",
    "Dans le dossier Achats exact, vérifier les articles et la PO liée, puis réaliser un seul engagement ou une seule transmission autorisée.",
    "Une PO peut concerner plusieurs commandes. Transmission, confirmation et règlement sont des événements distincts.",
    "Une PO transmise est-elle automatiquement confirmée par le fournisseur ?",
    "Non. La confirmation relève d'un état et d'un geste distincts."
  ],
  "G03": [
    "Comprendre comment les quantités confirmées et les reliquats affectent la suite de la commande.",
    "Dans Validation / Suivi, comparer les quantités demandées et confirmées, puis consigner la réponse fournisseur selon les droits du poste.",
    "Ne pas confondre confirmation partielle et confirmation complète. Traiter le reliquat selon le contrat applicable.",
    "Que signifie une confirmation de 2 articles sur 3 ?",
    "Deux articles sont confirmés ; le troisième reste à traiter selon le contrat de reliquat. La commande n'est pas intégralement confirmée."
  ],
  "G04": [
    "Comprendre la séparation entre autorisation d'achat et consignation financière du règlement fournisseur.",
    "Identifier la PO et la preuve du paiement ; faire intervenir successivement les acteurs autorisés dans leurs postes respectifs, avec une observation par geste.",
    "Une consignation ne prouve pas à elle seule un débit externe. Ne pas attribuer automatiquement le montant global d'une PO à une seule commande.",
    "Qui peut confirmer un paiement fournisseur ?",
    "L'acteur qui dispose de l'autorité effective dans le poste canonique. Le guide ne confère aucun droit supplémentaire."
  ],
  "G05": [
    "Comprendre la réception physique et la distinction entre reçu, conforme, défaut et reliquat.",
    "Dans le Hub, identifier les articles de la PO attendue ; réaliser un geste de réception ou de contrôle, puis relire les quantités.",
    "Une réception partielle n'établit pas que tous les articles sont disponibles ; distinguer quantité reçue et quantité conforme.",
    "Un article reçu est-il nécessairement conforme ?",
    "Non. La conformité dépend du contrôle prévu dans le poste Hub."
  ],
  "G06": [
    "Comprendre comment les articles conformes sont associés à une unité logistique identifiable.",
    "Dans l'atelier Hub, vérifier les articles et la KOMBOX exacts ; constituer ou fermer la KOMBOX selon l'état et les droits réels.",
    "Ne pas doubler un scan ni supposer qu'une KOMBOX appartient exclusivement à une commande.",
    "Une KOMBOX fermée prouve-t-elle que le transport a commencé ?",
    "Non. La fermeture et le départ sont des jalons distincts."
  ],
  "G07": [
    "Comprendre le transfert de responsabilité physique entre Hub et Transitaire.",
    "Vérifier le couple expédition / KOMBOX, puis effectuer un seul geste de remise ou de prise en charge dans le poste autorisé.",
    "Ne pas confondre remise au transitaire et arrivée au marché ; vérifier les identifiants liés par le serveur.",
    "Pourquoi vérifier à la fois l'expédition et la KOMBOX ?",
    "Pour corréler le bon objet physique à son trajet sans attribuer un départ à une autre unité."
  ],
  "G08": [
    "Comprendre les jalons du transport international et leurs effets sur le suivi.",
    "Dans le poste Transitaire, ouvrir l'expédition exacte et consigner un seul jalon autorisé.",
    "Une arrivée transport n'établit pas la réception ou le tri par le relais.",
    "Une expédition arrivée rend-elle immédiatement la commande disponible au retrait ?",
    "Non. La réception et le tri du relais restent des étapes distinctes selon le contrat."
  ],
  "G09": [
    "Comprendre comment une expédition reçue devient un ensemble d'articles attribués au bon relais.",
    "Dans Réception et tri, vérifier la KOMBOX, le relais et les articles de la commande ; réaliser le geste autorisé.",
    "Ne pas attribuer les articles d'un autre client ou relais. Une notification n'est observée que si elle est projetée.",
    "Que faut-il vérifier avant d'annoncer un retrait disponible ?",
    "La disponibilité effective de la commande dans le poste canonique du relais, pas seulement l'arrivée de l'expédition."
  ],
  "G10": [
    "Comprendre la remise physique au bon client et le contrôle de retrait.",
    "Dans Remise client, ouvrir la commande exacte et effectuer le retrait sous l'autorité prévue, sans inscrire de code de retrait dans le guide.",
    "Une remise n'autorise pas un second paiement. Ne pas considérer une notification comme une preuve physique de réception.",
    "Faut-il encaisser une seconde fois lors de la remise ?",
    "Non. Respecter l'état et le contrat de paiement existants ; le retrait ne crée pas un deuxième paiement."
  ],
  "G11": [
    "Comprendre les flux de garde, les dépôts d'espèces et les règlements du marché.",
    "Depuis Commandes, utiliser l'observation indépendante du dépôt ou du règlement exact ; effectuer le geste dans le poste Finance, marché ou relais autorisé.",
    "Un dépôt ou règlement de marché ne se rattache pas artificiellement à une commande. Respecter la devise, les autorités et les limites de projection.",
    "Un règlement marché correspond-il nécessairement à une seule commande ?",
    "Non. Il faut observer le dossier de règlement ou de dépôt exact et conserver le périmètre établi par le serveur."
  ],
  "G12": [
    "Comprendre le traitement d'un invendu et son effet sur le stock ou la résolution.",
    "Ouvrir l'observation indépendante de l'invendu exact, puis traiter la décision dans le poste autorisé.",
    "Un invendu peut avoir ou non un lien de commande établi. Ne pas inventer ce lien ni une communication non disponible.",
    "Peut-on déduire qu'un invendu a été résolu parce qu'il disparaît d'une liste active ?",
    "Non. Relire le détail exact et l'état de résolution ; une file bornée ne prouve pas l'absence."
  ]
};
  function knowledgeContent(selected){
    const lesson=guideKnowledge[selected[0]];
    return '<p>'+esc(lesson[0])+'</p><h3>Votre mission</h3><p>'+esc(lesson[1])+'</p>'
      +'<h3>Point de vigilance</h3><p>'+esc(lesson[2])+'</p>'
      +'<details><summary>Vérifier ma compréhension</summary><p><strong>'+esc(lesson[3])+'</strong></p><details><summary>Afficher la réponse</summary><p>'+esc(lesson[4])+'</p></details></details>';
  }
  // Postes et flux en langage courant pour les partenaires marché. Lecture seule : aucun droit ni écriture ajoutés.
  const partnerPosts=[
   [
    "client",
    "Le client",
    "Il choisit, commande, paie et retire ses articles.",
    "La boutique de son pays",
    []
   ],
   [
    "marche",
    "Le responsable de marché",
    "Il pilote son pays : produits proposés, prix, relais, équipe et résultats.",
    "Tout le back-office de son marché. Pour vous exercer : menu « Jouer ma recette »",
    [
     "Choisir les produits visibles et décider les prix de son pays.",
     "Suivre les commandes, les alertes et les retards.",
     "Suivre ses relais et son équipe.",
     "Décider du sort des invendus, selon ses droits."
    ]
   ],
   [
    "hubchef",
    "Le responsable du Hub",
    "Il achète aux fournisseurs et organise le travail du Hub.",
    "« Mon poste » du Hub",
    []
   ],
   [
    "hub",
    "L’agent du Hub",
    "Il reçoit les articles, les contrôle et prépare les KOMBOX, les caisses de transport.",
    "« Mon poste » du Hub",
    []
   ],
   [
    "transitaire",
    "Le transitaire",
    "Il transporte les KOMBOX du Hub jusqu’au pays et suit la douane.",
    "« Mon poste » du transitaire",
    []
   ],
   [
    "relais",
    "L’agent du relais",
    "Il encaisse les espèces, reçoit les articles et les remet au client.",
    "« Comptoir client », « Réception & tri » et « Caisse & dépôts »",
    []
   ],
   [
    "finance",
    "La Finance",
    "Elle enregistre les paiements, contrôle les dépôts et suit les comptes.",
    "« Finance & comptabilité »",
    []
   ]
  ];
  const partnerFlows=[
   [
    "commande",
    "Une commande, de l’achat au retrait",
    "Du premier clic du client jusqu’à la remise de ses articles.",
    [
     [
      "Commander",
      "client",
      "Dans la boutique, il choisit ses articles, son relais et son moyen de paiement.",
      "La commande apparaît avec le bon montant et le bon relais.",
      "G01",
      "Commandes"
     ],
     [
      "Encaisser",
      "relais",
      "Si le client paie en espèces, l’agent encaisse puis confirme. En ligne, c’est le prestataire de paiement qui confirme.",
      "Une commande créée n’est pas forcément payée : regardez l’état du paiement.",
      "G01",
      "Commandes"
     ],
     [
      "Acheter au fournisseur",
      "hubchef",
      "Il vérifie les articles, puis envoie le bon de commande au fournisseur.",
      "Un même bon de commande peut regrouper plusieurs clients.",
      "G02",
      "Supervision Hub"
     ],
     [
      "Noter la réponse du fournisseur",
      "hubchef",
      "Il enregistre les quantités confirmées par le fournisseur.",
      "Si 2 articles sur 3 sont confirmés, le troisième reste à traiter.",
      "G03",
      "Supervision Hub"
     ],
     [
      "Payer le fournisseur",
      "finance",
      "Le Hub autorise l’achat ; la Finance enregistre le paiement et sa preuve.",
      "Un paiement enregistré ne prouve pas à lui seul que l’argent est parti.",
      "G04",
      "Supervision Hub"
     ],
     [
      "Recevoir et contrôler",
      "hub",
      "Il compte les articles arrivés et signale les défauts.",
      "Un article reçu n’est pas forcément conforme : les deux quantités sont distinctes.",
      "G05",
      "Supervision Hub"
     ],
     [
      "Préparer la KOMBOX",
      "hub",
      "Il place les articles conformes dans la KOMBOX, puis la ferme.",
      "Une KOMBOX fermée n’est pas encore partie.",
      "G06",
      "Supervision Hub"
     ],
     [
      "Remettre au transitaire",
      "hub",
      "Il remet la KOMBOX. Le transitaire confirme ensuite qu’il l’a prise en charge.",
      "La bonne KOMBOX est rattachée à la bonne expédition.",
      "G07",
      "Chaîne opérationnelle"
     ],
     [
      "Transporter jusqu’au pays",
      "transitaire",
      "Il enregistre le départ, le transit, la douane et l’arrivée.",
      "Arrivée au pays ne veut pas dire disponible pour le client.",
      "G08",
      "Chaîne opérationnelle"
     ],
     [
      "Recevoir et trier au relais",
      "relais",
      "Il reçoit la KOMBOX et répartit les articles par commande.",
      "La commande est indiquée comme disponible avant de prévenir le client.",
      "G09",
      "Suivi des relais"
     ],
     [
      "Remettre au client",
      "relais",
      "Il contrôle le retrait, puis remet les articles.",
      "Une commande déjà payée ne se paie pas une seconde fois.",
      "G10",
      "Suivi des relais"
     ]
    ]
   ],
   [
    "argent",
    "L’argent, du relais aux comptes du marché",
    "Ce que deviennent les espèces encaissées au relais.",
    [
     [
      "Encaisser au relais",
      "relais",
      "Il reçoit les espèces du client et confirme le montant.",
      "Le montant confirmé est celui de la commande.",
      "",
      "Finance & caisse"
     ],
     [
      "Déposer les espèces",
      "relais",
      "Il déclare le montant qu’il remet.",
      "Le dépôt déclaré correspond à l’argent réellement remis.",
      "",
      "Finance & caisse"
     ],
     [
      "Confirmer la réception",
      "finance",
      "La personne autorisée à recevoir les fonds, en Finance ou au marché, compte et confirme.",
      "Le montant reçu est égal au montant déclaré ; sinon, signalez l’écart.",
      "",
      "Finance & caisse"
     ],
     [
      "Régler les comptes du marché",
      "finance",
      "Elle enregistre le règlement du marché avec sa preuve.",
      "Un règlement ne correspond pas forcément à une seule commande.",
      "",
      "Finance & caisse"
     ]
    ]
   ],
   [
    "invendus",
    "Un invendu, du constat à la décision",
    "Que faire d’un article qui n’a pas trouvé preneur.",
    [
     [
      "Repérer l’article",
      "marche",
      "Il ouvre l’invendu et vérifie d’où il vient.",
      "Un invendu n’est pas toujours lié à une commande.",
      "",
      "Stock local & invendus"
     ],
     [
      "Décider",
      "marche",
      "La personne autorisée, au marché ou à l’administration, enregistre sa décision.",
      "La décision proposée correspond à l’état réel de l’article.",
      "",
      "Stock local & invendus"
     ],
     [
      "Contrôler le résultat",
      "marche",
      "Il relit la fiche de l’article après la décision.",
      "S’il disparaît de la liste, sa fiche confirme qu’il est bien traité.",
      "",
      "Stock local & invendus"
     ]
    ]
   ]
  ];
  async function partnerGuide(code,view,stepValue,order){
    const page=(target,extra='')=>'/dashboards/v43/orders/index.html?parcours='+target+'&amp;market='+encodeURIComponent(code)+extra;
    const place=({CM:'Cameroun',CG:'Congo',KM:'Comores',YT:'Mayotte'})[code]||code;
    const ref=allowedReference(order)?order:null,keep=ref?'&amp;commande='+encodeURIComponent(ref):'';
    const post=id=>partnerPosts.find(p=>p[0]===id);
    const gestures=id=>partnerFlows.flatMap(f=>f[3].map((s,i)=>({flow:f,step:s,index:i})).filter(x=>x.step[1]===id));
    const top=(title,text)=>'<div class="km-recipe-shell km-journey"><div class="km-recipe-header"><p class="km-recipe-kicker">DÉCOUVRIR KOMERCE · '+esc(place.toUpperCase())+'</p><h1>'+esc(title)+'</h1><p>'+esc(text)+'</p></div>';
    const back='<p><a href="'+page('postes')+'">← Postes et flux</a></p>';
    const row=(href,mark,title,text)=>'<li><a href="'+href+'"><span class="km-journey-number" aria-hidden="true">'+esc(mark)+'</span><span><strong>'+esc(title)+'</strong><span>'+esc(text)+'</span></span><span aria-hidden="true">→</span></a></li>';
    const flow=partnerFlows.find(f=>f[0]===view),chosen=String(view).startsWith('poste-')?post(view.slice(6)):null;
    if(chosen){
      const [id,name,mission,screen,extra]=chosen,list=gestures(id);
      main.innerHTML=top(name,mission)+back
        +'<section class="panel"><h2>Son écran</h2><p>'+esc(screen)+'</p></section>'
        +(extra.length?'<section class="panel"><h2>Son rôle au quotidien</h2><ul>'+extra.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></section>':'')
        +'<section class="panel"><h2>Ses gestes</h2><ol class="km-journey-scenes">'+list.map(({flow:f,step:t,index:i})=>{
          const before=f[3][i-1],after=f[3][i+1];
          return '<li><h3>'+esc(t[0])+'</h3><p>'+esc(t[2])+'</p><p class="km-journey-who">'+(before&&before[1]!==id?'Avant : '+esc(post(before[1])[1])+' · ':'')+(after&&after[1]!==id?'Ensuite : '+esc(post(after[1])[1])+' · ':'')+'Flux : '+esc(f[1])+'</p><p><a href="'+page(f[0],'&amp;pas='+(i+1))+'">Voir ce geste dans le flux</a></p></li>';}).join('')+'</ol></section></div>';
      return;
    }
    if(!flow){
      main.innerHTML=top('Les postes et les flux','Découvrez qui fait quoi, puis déroulez une commande d’un poste à l’autre. Lire ces pages ne modifie rien.')
        +'<h2>Les postes et leurs métiers</h2><ul class="km-journey-list km-journey-posts">'+partnerPosts.map(p=>row(page('poste-'+p[0]),p[1].replace(/^(Le |La |L’)/,'').charAt(0).toUpperCase(),p[1],p[2])).join('')+'</ul>'
        +'<h2>Dérouler un flux</h2><ol class="km-journey-list">'+partnerFlows.map(f=>row(page(f[0]),String(f[3].length),f[1],f[3].length+' étapes · '+f[2])).join('')+'</ol>'
        +'<p><a href="/dashboards/v43/orders/index.html?v44_records=1&amp;recette=1&amp;market='+encodeURIComponent(code)+'">Outils de recette détaillés</a></p></div>';
      return;
    }
    const steps=flow[3],at=Math.min(Math.max(Number.parseInt(stepValue,10)||1,1),steps.length)-1,[title,who,how,check,stage,where]=steps[at];
    const actor=post(who),next=steps[at+1],isOrder=flow[0]==='commande';
    main.innerHTML=top(flow[1],flow[2])+back
      +'<ol class="km-journey-track" aria-label="Étapes du flux">'+steps.map((t,i)=>'<li '+(i===at?'aria-current="step"':i<at?'data-done':'')+'><a href="'+page(flow[0],'&amp;pas='+(i+1)+keep)+'"><span>'+(i+1)+'</span>'+esc(t[0])+'<small>'+esc(post(t[1])[1])+'</small></a></li>').join('')+'</ol>'
      +'<section class="panel km-journey-step"><p class="km-recipe-kicker">ÉTAPE '+(at+1)+' SUR '+steps.length+'</p><h2>'+esc(title)+'</h2>'
      +'<p class="km-journey-who">Au poste : <a href="'+page('poste-'+who)+'">'+esc(actor[1])+'</a></p><p>'+esc(how)+'</p><p class="km-recipe-vigilance"><strong>À vérifier :</strong> '+esc(check)+'</p>'
      +'<p>Pour le suivre depuis votre marché : menu <strong>« '+esc(where)+' »</strong> du back-office.</p>'
      +(isOrder&&ref?'<p><a class="km-journey-action" target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?observe='+encodeURIComponent(ref)+'&amp;market='+encodeURIComponent(code)+'&amp;etape='+stage+'">Voir où en est '+esc(ref)+' ↗</a></p>':'')
      +(isOrder&&at===0?'<p><a href="/dashboards/v43/orders/index.html?observe_checkout=1&amp;market='+encodeURIComponent(code)+'" target="_blank" rel="noopener">Passer une commande de test ↗</a></p>':'')
      +'</section><nav class="km-journey-nav" aria-label="Avancer dans le flux">'
      +(at?'<a class="km-journey-action km-journey-next" href="'+page(flow[0],'&amp;pas='+at+keep)+'">← '+esc(steps[at-1][0])+'</a>':'<span></span>')
      +(next?'<a class="km-journey-action" href="'+page(flow[0],'&amp;pas='+(at+2)+keep)+'">'+(next[1]===who?'Étape suivante : ':'Passer à '+esc(post(next[1])[1].replace(/^L/,'l'))+' : ')+esc(next[0].toLowerCase())+' →</a>':'<a class="km-journey-action" href="'+page('postes')+'">Flux terminé · choisir un autre flux</a>')+'</nav>'
      +(isOrder?'<form action="/dashboards/v43/orders/index.html" class="km-recipe-card km-journey-try"><strong>Dérouler avec une vraie commande</strong><input type="hidden" name="parcours" value="commande"><input type="hidden" name="market" value="'+esc(code)+'"><input type="hidden" name="pas" value="'+(at+1)+'"><label>Numéro de commande <input name="commande" value="'+esc(ref||'')+'" list="km-journey-orders" required maxlength="80" autocomplete="off"></label><datalist id="km-journey-orders"></datalist><button>'+(ref?'Changer de commande':'Suivre cette commande')+'</button><p data-journey-orders role="status">Recherche des commandes…</p></form>':'')
      +'</div>';
    if(!isOrder)return;
    const note=main.querySelector('[data-journey-orders]'),list=main.querySelector('#km-journey-orders');
    try{
      const recent=async queue=>{
        const result=await request('/api/admin/dashboard/orders/market/'+encodeURIComponent(code)+'?'+new URLSearchParams({view:'records',queue,page:'1',search:''}));
        if(result?.scope?.market?.code!==code||!Array.isArray(result.orders))throw Error();
        return result.orders.map(o=>o.reference).filter(allowedReference);
      };
      // Commandes en cours d'abord, puis terminées : les deux se suivent dans le guide.
      const refs=[...new Set([...await recent('all'),...await recent('history')])].slice(0,20);
      list.innerHTML=refs.map(value=>'<option value="'+esc(value)+'"></option>').join('');
      note.textContent=refs.length?'Cliquez dans le champ pour choisir une commande. Votre choix est gardé à chaque étape.':'Aucune commande dans la liste. Saisissez un numéro, ou passez une commande de test à l’étape 1.';
    }catch{note.textContent='Liste indisponible. Saisissez le numéro affiché dans « Commandes ».';}
  }
  function learnGuide(code){
    const url='/dashboards/v43/orders/index.html';
    main.innerHTML='<div class="km-recipe-shell km-recipe-learn"><div class="km-recipe-header"><p class="km-recipe-kicker">KOMERCE · RECETTE GUIDÉE</p><h1>Découvrir Komerce</h1><p>Marché '+esc(code)+' · 12 étapes · apprentissage sans commande</p></div>'
      +'<section class="panel"><h2>Comprendre avant de pratiquer</h2><p>Suivez le cycle de vie d’une commande, depuis le checkout jusqu’à la remise, puis découvrez les flux de règlement et d’invendus. Cette visite ne crée aucune commande et ne constitue pas une recette certifiée.</p><p><a href="'+url+'?v44_records=1&amp;recette=1" target="_blank" rel="noopener">Ouvrir les commandes et les recettes métier</a> · <a href="'+url+'?observe_checkout=1&amp;market='+encodeURIComponent(code)+'" target="_blank" rel="noopener">Préparer la recette G01</a></p></section>'
      +'<section class="panel"><h2>Les 12 étapes métier</h2><p>Ouvrez un chapitre pour découvrir le rôle, la mission, les contrôles et les pièges à éviter.</p>'
      +guideSteps.map(s=>'<details class="km-recipe-chapter"><summary><strong>'+esc(s[0]+' · '+s[1])+'</strong></summary><p><strong>Acteur :</strong> '+esc(s[2])+'</p>'+knowledgeContent(s)+'<h3>Conditions de départ</h3><p>'+esc(s[3])+'</p><h3>Effets à vérifier</h3><p>'+esc(s[4])+'</p></details>').join('')
      +'</section><p>La pratique se déroule dans les vrais postes, avec les droits de chaque acteur. G11 et G12 utilisent des dossiers indépendants si nécessaire.</p></div>';
  }

  // Imported files are untrusted human declarations, not restored server evidence.
  const humanVerdicts=['Concordance partielle constatée','Écart constaté','Observation à compléter'];
  const recipeFileLimit=65536;
  const isRecipeDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
  async function readHumanReport(file,code){
    if(!file||!Number.isSafeInteger(file.size)||file.size<2||file.size>recipeFileLimit||typeof file.text!=='function')throw Error('invalid');
    const raw=await file.text();if(raw.length>recipeFileLimit)throw Error('invalid');
    const data=JSON.parse(raw);
    if(data?.format!=='komerce-recipe-human-v1'||data.certification!=='NOT_PROVEN'||data.market!==code||!allowedReference(data.order_reference)
      ||!(data.simulation_scope===null||typeof data.simulation_scope==='string'&&data.simulation_scope.length<=80)
      ||!isRecipeDate(data.exported_at)||!Array.isArray(data.observations)||!data.observations.length||data.observations.length>50)throw Error('invalid');
    const observations=data.observations.map(row=>{
      if(!row||!guideSteps.some(s=>s[0]===row.step)||!humanVerdicts.includes(row.verdict)||!isRecipeDate(row.after))throw Error('invalid');
      return {step:row.step,verdict:row.verdict,after:row.after,source:'imported'};
    });
    // Derive progress only from allowlisted observations, never from supplied totals or HTML.
    return {reference:data.order_reference,scope:data.simulation_scope,observations};
  }
  function reportRows(observations){
    return guideSteps.map(([id,label])=>{
      const entries=observations.filter(entry=>entry.step===id),last=entries[entries.length-1];
      return {step:id,label,verdict:last?.verdict||'Non joué',at:last?.after||null,observations:entries.length,...(last?.source==='imported'?{source:'imported'}:{})};
    });
  }
  async function marketBilan(code){
    let reports=[],busy=false,closed=false,controller=null,message='';
    const permitted=session=>observationAllowed(session,code)&&session.markets?.some(m=>m.market_code===code)===true;
    const fingerprint=session=>JSON.stringify([session.role,session.central,[...(session.destinations||[])].sort(),[...(session.markets?.find(m=>m.market_code===code)?.capabilities||[])].sort()]);
    function draw(){
      const counts=reports.flatMap(r=>reportRows(r.observations));
      main.innerHTML='<div class="km-recipe-shell"><div class="km-recipe-header"><p class="km-recipe-kicker">KOMERCE · RECETTE GUIDÉE</p><h1>Bilan de recette du marché '+esc(code)+'</h1><p>Consolidation documentaire · fichiers explicitement sélectionnés · non certifiante</p><a href="/dashboards/v43/orders/index.html?v44_records=1&amp;recette=1&amp;market='+encodeURIComponent(code)+'">← Recettes du marché</a></div>'
        +'<section class="panel km-recipe-guide"><h2>Rassembler les bilans de commande</h2><p>Choisissez jusqu’à 20 bilans JSON exportés par Komerce, un par commande. Chaque référence, marché et périmètre de simulation seront relus sous vos droits actuels. Aucun fichier n’est envoyé au serveur ni conservé automatiquement.</p><label>Bilans JSON <input type="file" accept=".json,application/json" multiple data-market-report-files '+(busy?'disabled':'')+'></label><p role="status">'+esc(message)+'</p>'
        +(reports.length?'<button type="button" class="km-recipe-btn" data-market-report-clear>Effacer la sélection</button>':'')+'</section>'
        +(reports.length?'<section class="panel km-recipe-bilan"><h2>'+reports.length+' commande(s) · '+counts.length+' étapes documentaires</h2><p>Uniquement les commandes sélectionnées, pas la population du marché. Les constats importés sont déclaratifs et non authentifiés ; ils ne prouvent aucun geste. Les totaux ci-dessous mélangent les dossiers sélectionnés ; la ventilation distingue activité réelle et chaque périmètre de simulation.</p><div class="km-recipe-counts">'+[...humanVerdicts,'Non joué'].map(v=>'<div><strong>'+counts.filter(r=>r.verdict===v).length+'</strong><span>'+esc(v)+'</span></div>').join('')+'</div>'
          +'<h3>Ventilation par périmètre</h3><ul>'+[...new Set(reports.map(r=>r.scope))].map(scope=>{const group=reports.filter(r=>r.scope===scope),items=group.flatMap(r=>reportRows(r.observations));return '<li>'+esc(scope===null?'Activité réelle':'Simulation : '+scope)+' · '+group.length+' commande(s) · '+items.filter(r=>r.verdict!=='Non joué').length+' / '+items.length+' étapes constatées · '+items.filter(r=>r.verdict==='Écart constaté').length+' écart(s)</li>';}).join('')+'</ul>'
          +reports.map(r=>'<details class="km-recipe-market-order"><summary><strong>'+esc(r.reference)+'</strong> · '+esc(r.scope===null?'Activité réelle':'Simulation : '+r.scope)+' · '+reportRows(r.observations).filter(x=>x.verdict!=='Non joué').length+' / 12 constatées</summary><ol class="km-recipe-bilan-list">'+reportRows(r.observations).map(x=>'<li><span>'+esc(x.step+' · '+x.label)+'</span><span>'+esc(x.verdict)+'</span></li>').join('')+'</ol><a target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?observe='+encodeURIComponent(r.reference)+'&amp;market='+encodeURIComponent(code)+'">Reprendre cette commande ↗</a></details>').join('')+'</section>':'')+'</div>';
    }
    async function readReports(files){
      if(busy||closed)return;
      reports=[];busy=true;message='Vérification des fichiers et des droits…';draw();
      controller=new AbortController();const {signal}=controller;
      try{
        if(!files.length||files.length>20)throw Error('invalid');
        const session=await request('/api/market-delegation/session/capabilities',signal), actor=await request('/api/auth/me',signal);
        if(!permitted(session)||!allowedClientId(actor?.id)||actor.role!==session.role)throw Error('auth');
        const parsed=[],refs=new Set();
        for(const file of files){
          const report=await readHumanReport(file,code);
          if(refs.has(report.reference))throw Error('duplicate');
          refs.add(report.reference);
          const data=await request('/api/admin/entities/orders/'+encodeURIComponent(report.reference),signal);
          if(data.order?.reference!==report.reference||data.order.market?.code!==code||(data.order.simulation_scope??null)!==report.scope)throw Error('scope');
          parsed.push(report);
        }
        const end=await request('/api/market-delegation/session/capabilities',signal), finalActor=await request('/api/auth/me',signal);
        if(!permitted(end)||fingerprint(end)!==fingerprint(session)||finalActor?.id!==actor.id||finalActor.role!==end.role)throw Error('auth');
        if(closed||signal.aborted)return;
        reports=parsed;message='Bilans chargés. Les références sont autorisées ; les constats restent déclaratifs.';
      }catch{reports=[];message='Import refusé : fichier invalide, doublon, périmètre divergent ou accès indisponible. Aucun bilan affiché.';}
      finally{busy=false;if(!closed)draw();}
    }
    main.addEventListener('change',event=>{if(event.target.matches?.('[data-market-report-files]'))void readReports(Array.from(event.target.files||[]));});
    main.addEventListener('click',event=>{if(!busy&&!closed&&event.target.closest('[data-market-report-clear]')){reports=[];message='';draw();}});
    window.addEventListener('pagehide',()=>{closed=true;controller?.abort();reports=[];main.innerHTML='';});
    draw();
  }

  async function observe(reference,code,firstStep){
    let before=null,latest=null,busy=false,closed=false,controller=null,message='',verdict='',step=guideSteps.some(s=>s[0]===firstStep)?firstStep:'G01',history=[],context=null;
    const steps=guideSteps;
    const verdicts=[['partial','Concordance partielle constatée'],['gap','Écart constaté'],['inconclusive','Observation à compléter']];
    const reset=()=>{before=null;verdict='';};
    const purge=()=>{reset();history=[];context=null;};
    const maxHistory=50;
    const comparable=()=>!!before&&!!latest&&before!==latest&&!busy&&!closed;
    // Latest human verdict per stage; never equate a filled checklist to proof.
    function bilanRows(){return reportRows(history);}
    function bilan(){
      if(busy||!context||!history.length)return '';
      const rows=bilanRows(), count=label=>rows.filter(r=>r.verdict===label).length;
      return '<section class="panel km-recipe-bilan"><h2>Bilan de recette de la commande</h2><p>Dernier constat par étape. Les anomalies antérieures restent dans le fil ; la couverture ne vaut pas certification.</p>'
        +'<div class="km-recipe-counts">'+[['Concordance partielle constatée','Concordances partielles'],['Écart constaté','Écarts'],['Observation à compléter','À compléter'],['Non joué','Non jouées']].map(([value,label])=>'<div><strong>'+count(value)+'</strong><span>'+esc(label)+'</span></div>').join('')+'</div>'
        +'<ol class="km-recipe-bilan-list">'+rows.map(r=>'<li><button class="link" type="button" data-observe-stage="'+r.step+'" '+(before?'disabled':'')+'>'+esc(r.step+' · '+r.label)+'</button><span>'+esc(r.verdict+(r.source==='imported'?' · Importé':'') )+'</span></li>').join('')+'</ol>'
        +'<p class="muted">Export local volontaire : références, constats humains et horodatages uniquement, sans données client, détails de paiement ni projections techniques. Aucun enregistrement serveur.</p><button class="km-recipe-btn" type="button" data-observe-export '+(before?'disabled':'')+'>Exporter le bilan (JSON)</button></section>';
    }
    async function exportBilan(){
      if(busy||closed||before||!context||!history.length)return;
      const previous=context;
      await refresh();
      if(closed||busy||!latest||context!==previous||!history.length)return;
      const report={format:'komerce-recipe-human-v1',market:code,order_reference:reference,simulation_scope:latest.scope,exported_at:new Date().toISOString(),certification:'NOT_PROVEN',stages:bilanRows(),observations:history.map(({step,verdict,after,source})=>({step,verdict,after,...(source==='imported'?{source}:{})}))};
      if(typeof Blob!=='function'||typeof URL?.createObjectURL!=='function'||!document.createElement){message='Export indisponible dans ce navigateur.';draw();return;}
      const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)+'\n'],{type:'application/json'}));
      try{const a=document.createElement('a');a.href=url;a.download='komerce-recette-'+code+'-'+reference+'.json';document.body.appendChild(a);a.click();a.remove();message='Bilan humain exporté. Il ne contient pas les preuves techniques.';draw();}
      finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
    }
    async function importBilan(file){
      if(busy||closed||before||!context||history.length)return;
      const previous=context;
      busy=true;message='Vérification du bilan…';draw();
      try{
        const report=await readHumanReport(file,code);
        if(closed||context!==previous||history.length||before||report.reference!==reference)throw Error('scope');
        busy=false;
        await refresh();
        if(closed||busy||!latest||context!==previous||history.length||before||report.scope!==latest.scope)throw Error('scope');
        history=report.observations.map(row=>({...row,comparison:'<p>Constat humain importé. Aucun état avant/après ni preuve technique restauré.</p>'}));
        const remaining=bilanRows().find(r=>r.verdict==='Non joué'||r.verdict==='Observation à compléter'||r.verdict==='Écart constaté');
        if(remaining&&remaining.step!==step){step=remaining.step;latest=null;}
        message='Bilan importé : constats déclaratifs non authentifiés. Relisez et figez un nouvel état avant tout geste.';draw();
      }catch{busy=false;if(!closed){message='Import refusé : fichier invalide, commande, marché, simulation ou autorité divergents.';draw();}}
    }
    function trace(){
      if(busy||!context||!history.length||!latest&&history.some(entry=>entry.source!=='imported'))return '';
      return '<section class="panel"><h2>Fil de recette · '+history.length+' constat(s)</h2><p>En mémoire dans cette fenêtre uniquement. Non certifiant ; aucune attribution automatique au geste.</p>'
        +history.map((entry,i)=>'<details><summary>'+esc((i+1)+' · '+entry.step+' · '+entry.verdict+' · '+entry.after+(entry.source==='imported'?' · Importé':''))+'</summary>'+entry.comparison+'</details>').join('')
        +'<button type="button" data-observe-clear-history>Effacer le fil de recette</button></section>';
    }
    function purchaseLinks(){
      if(!latest||busy||!before||!['G02','G03','G04','G05'].includes(step))return '';
      const p=latest.order.value.purchasing;
      if(!latest.purchaseAllowed||p?.read_only!==false||!Array.isArray(p.purchase_orders))return '<p>Accès direct au dossier Achats non disponible ou non autorisé.</p>';
      const ids=[...new Set(p.purchase_orders.filter(po=>allowedClientId(po.id)).map(po=>po.id))];
      if(!ids.length)return '<p>Aucune PO exacte projetée ; aucun raccourci ouvert.</p>';
      return '<p>Ouvrir une PO liée dans le poste Achats administratif (session actuelle ; droits vérifiés par le poste). Fermez son onglet pour revenir à cette observation.</p><ul>'
        +ids.map(id=>'<li><a target="_blank" rel="noopener" href="/admin/workspaces/purchasing?po='+encodeURIComponent(id)+'">Dossier PO '+esc(id)+'</a></li>').join('')+'</ul>';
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
          // The Hub handoff post requires an exact box in an open shipment, not a historical relay projection.
          if((latest.hubUnits?.value||[]).some(pair=>pair.shipment===shipment&&pair.box===box&&pair.open===true))add('hub','Remise Hub · '+shipment+' · '+box,{shipment,box});
          add('shipping','Prise en charge Transitaire · '+shipment+' · '+box,{shipment,box});
        }
        if(step==='G08')add('shipping','Transport · '+shipment+' · '+box,{shipment,box});
        if(step==='G09')add('relay','Réception et tri · '+shipment+' · '+box,{shipment,box});
      }
      if(step==='G10'&&latest.relayOrder?.state==='read'&&latest.relayOrder.value===reference)add('relay','Retrait · '+reference);
      return links.length?'<p>Fermez le poste ouvert pour retrouver cette étape et son avant. Le poste relit le dossier dans la session courante.</p><ul>'+links.join('')+'</ul>'
        :'<p>Aucun dossier exact accessible dans les projections relues pour cette étape.</p>';
    }
    const valid=(order)=>order?.reference===reference&&order.market?.code===code;
    const field=(name,value)=>[name,value??'Non disponible'];
    const table=(rows)=>'<dl>'+rows.map(([name,value])=>'<dt>'+esc(name)+'</dt><dd>'+esc(value)+'</dd>').join('')+'</dl>';
    const lines=(rows,keys)=>rows.length?rows.map(row=>keys.map(key=>esc(row[key]??'Non disponible')).join(' · ')).map(line=>'<li>'+line+'</li>').join(''):'<li>Aucun élément dans la projection lue.</li>';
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
      relay: ['Relais · KOMBOX et articles','Uniquement les articles de cette commande dans les expéditions projetées ; absence non concluante.']
    };
    const crossSummary=(snap,key)=>{
      const r=snap[key];
      if(r?.state!=='read')return r?.state==='forbidden'?'Non autorisée':'Indisponible';
      return r.value.rows.length?r.value.rows.map(row=>row.map(v=>String(v??'Non disponible')).join(' · ')).join(' / '):'Aucune ligne correspondante dans la projection lue';
    };
    const crossCard=(key,snap)=>card(crossed[key][0],snap[key],d=>'<p class="note">'+esc(crossed[key][1])+'</p><p>Corrélation par référence exacte, pas de filtre de simulation natif.</p>'
      +(d.period?'<p>Période des encaissements : '+esc(d.period.from)+' → '+esc(d.period.to)+'</p>':'')
      +'<ul>'+(d.rows.length?d.rows.map(row=>'<li>'+row.map(v=>esc(v??'Non disponible')).join(' · ')+'</li>').join(''):'<li>Aucune ligne correspondante dans la projection lue ; aucun verdict d’absence.</li>')+'</ul>');
    const delta=()=>{
      if(!before||!latest||before===latest)return '';
      const pairs=[];
      const b=before.order.value,a=latest.order.value;
      for(const [name,x,y] of [['État commande',b.order.status,a.order.status],['Paiement',b.order.payment?.status,a.order.payment?.status],['Jalon canonique',b.control_position?.stage,a.control_position?.stage],['Santé',b.control_position?.health,a.control_position?.health]])pairs.push([name,String(x??'Non disponible')+' → '+String(y??'Non disponible')]);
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
      const linked=(rows,key)=>Array.isArray(rows)?rows.map(r=>String(r[key]??'Identifiant non disponible')+' · '+String(r.status??'Non disponible')).join(' / ')||'Aucune ligne projetée':'Non disponible';
      pairs.push(['PO liées',linked(b.purchasing?.purchase_orders,'id')+' → '+linked(a.purchasing?.purchase_orders,'id')],['Colis liés',linked(b.parcels,'reference')+' → '+linked(a.parcels,'reference')]);
      for(const key of Object.keys(crossed))pairs.push([crossed[key][0],crossSummary(before,key)+' → '+crossSummary(latest,key)]);
      return '<section class="panel"><h2>Comparaison avant / après</h2><p>Avant : '+esc(before.at)+' · Après : '+esc(latest.at)+'. Différences observées, sans attribution automatique au geste exécuté.</p>'+table(pairs)+'</section>';
    };
    function guide(){
      const selected=steps.find(s=>s[0]===step), index=steps.indexOf(selected);
      const canCompare=comparable(), lesson=guideKnowledge[step];
      const recorded=new Map(history.map(entry=>[entry.step,entry.verdict]));
      const phase=!before?0:!canCompare?1:2;
      return '<section class="panel km-recipe-guide"><div class="km-recipe-top"><div><p class="km-recipe-kicker">Parcours guidé · '+esc(step)+' · Étape '+(index+1)+' / '+steps.length+'</p><h2>'+esc(selected[1])+'</h2><p class="muted">'+esc(selected[2])+'</p><a class="km-recipe-mobile-jump" href="#recipe-action">Aller à l’action de recette ↓</a></div><div><strong>'+recorded.size+' / '+steps.length+' étapes constatées</strong><progress max="'+steps.length+'" value="'+recorded.size+'" aria-label="Étapes ayant un constat humain"></progress><small>Constats humains, non certification</small></div></div>'
        +'<nav class="km-recipe-nav" aria-label="Étapes de recette"><label for="observe-step">Choisir une étape</label><select id="observe-step" '+(busy||before?'disabled':'')+'>'+steps.map(s=>'<option value="'+s[0]+'" '+(s[0]===step?'selected':'')+'>'+esc(s[0]+' · '+s[1]+(recorded.has(s[0])?' · '+recorded.get(s[0]):''))+'</option>').join('')+'</select><button type="button" class="km-recipe-btn" data-observe-prev '+(busy||before||index===0?'disabled':'')+'>← Précédent</button><button type="button" class="km-recipe-btn" data-observe-next '+(busy||before||index===steps.length-1?'disabled':'')+'>Étape suivante →</button></nav>'
        +'<div class="km-recipe-mission"><h3>Votre mission</h3><p>'+esc(lesson[1])+'</p><h3>Avant de commencer</h3><p>'+esc(selected[3])+'</p><h3>Résultat attendu</h3><p>'+esc(selected[4])+'</p><p class="km-recipe-vigilance"><strong>Attention :</strong> '+esc(lesson[2])+'</p></div>'
        +'<ol class="km-recipe-phases" aria-label="Déroulement de l’étape">'+['Préparer','Réaliser le geste','Comparer et constater'].map((label,i)=>'<li '+(phase===i?'aria-current="step"':'')+'><span>'+(i+1)+'</span>'+esc(label)+'</li>').join('')+'</ol>'
        +'<div class="km-recipe-action" id="recipe-action" aria-label="Action de recette"><h3>'+esc(busy?'Lecture en cours…':!before?'1. Figer la situation initiale':!canCompare?'2. Ouvrir le poste et réaliser un seul geste':'3. Examiner les différences et consigner')+'</h3>'
        +'<p>'+esc(!before?'L’état initial doit être relu et figé avant toute action.':!canCompare?'Le geste est réalisé uniquement dans le poste réel, avec les droits de son acteur. Revenez ici puis relisez.':'Vérifiez les effets attendus. Une source indisponible ou incomplète ne constitue pas une preuve.')+'</p>'
        +'<div class="km-recipe-actions"><button type="button" class="km-recipe-btn '+(!before&&latest?'km-recipe-primary':'')+'" data-observe-before '+(!latest||busy||before?'disabled':'')+'>Figer l’état avant</button><button type="button" class="km-recipe-btn '+(before||!latest?'km-recipe-primary':'')+'" data-observe-refresh '+(busy?'disabled':'')+'>'+(!before?'Relire les sources':'Relire les effets')+'</button></div>'
        +(!before&&['G02','G03','G04','G05','G06','G07','G08','G09','G10'].includes(step)?'<p class="muted">Les liens exacts deviennent disponibles après avoir figé l’avant, selon vos droits et les projections serveur.</p>':'')
        +purchaseLinks()+logisticsLinks()
        +(step==='G01'?'<p><a target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?observe_checkout=1&amp;market='+encodeURIComponent(code)+'">Préparer le checkout avant création ↗</a> (parcours indépendant).</p>':'')
        +(['G11','G12'].includes(step)?'<p><a target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?v44_records=1&amp;recette=1&amp;market='+encodeURIComponent(code)+'#recipe-independent">Ouvrir les dossiers indépendants ↗</a>. Saisissez la référence exacte du '+(step==='G11'?'règlement ou dépôt':'dossier invendu')+'.</p>':'')
        +(before?'<p class="muted">Avant figé pour '+esc(step)+' : '+esc(before.at)+'</p><button class="km-recipe-btn" type="button" data-observe-reset '+(busy?'disabled':'')+'>Abandonner cette observation</button>':'')
        +'</div>'
        +(canCompare?'<div class="km-recipe-result"><h3>Résultat de la lecture</h3>'+delta()+'</div>':'')
        +'<div class="km-recipe-constat"><h3>Votre constat</h3><label for="observe-verdict">Constat humain (non certifiant)</label> <select id="observe-verdict" '+(!canCompare?'disabled':'')+'><option value="">Choisir après relecture</option>'+verdicts.map(v=>'<option value="'+v[0]+'" '+(verdict===v[0]?'selected':'')+'>'+esc(v[1])+'</option>').join('')+'</select>'
        +'<button class="km-recipe-btn km-recipe-primary" type="button" data-observe-record '+(!canCompare||!verdict||history.length>=maxHistory?'disabled':'')+'>Consigner le constat</button>'
        +(history.length>=maxHistory?'<p>Limite du fil atteinte (50 constats). Aucun ancien constat n’est écrasé.</p>':'')+'<p class="muted">Couverture de recette : À AUDITER. Aucun verdict ne vaut preuve de réception client, ni certification.</p></div>'
        +'<details><summary>Comprendre cette étape (facultatif)</summary>'+knowledgeContent(selected)+'</details></section>';
    }
    function selectStep(next){
      if(busy||before||closed||!steps.some(s=>s[0]===next)||step===next)return;
      step=next;latest=null;reset();message='Nouvelle étape : relisez les sources avant de figer l’avant.';draw();
    }
    function draw(){
      main.innerHTML='<div class="km-recipe-shell"><div class="km-recipe-header"><p class="km-recipe-kicker">KOMERCE · RECETTE GUIDÉE</p><h1>Suivre une commande</h1><p>Marché '+esc(code)+' · '+esc(reference)+' · Observation systémique en lecture seule</p><a target="_blank" rel="noopener" href="/admin/orders?market='+encodeURIComponent(code)+'">← Commandes V44</a></div>'
        +'<p class="km-recipe-status" role="status">'+esc(message)+'</p>'
        +guide()
        +(!busy&&context&&!before&&!history.length?'<section class="panel km-recipe-guide"><h2>Reprendre une recette</h2><p>Importez un bilan JSON de cette commande. Seuls les constats humains sont restaurés ; aucun état figé ni preuve serveur. Les droits et le contexte seront relus.</p><label>Importer le bilan <input type="file" accept=".json,application/json" data-observe-import></label></section>':'')
        +(latest?'<details class="panel km-recipe-proof"><summary><strong>Détails techniques et preuves · lectures réelles</strong></summary><p>Les lectures ne constituent pas une transaction atomique. Une absence dans une file bornée ne prouve pas une absence d’événement.</p><p>'+esc(latest.order.value.order.simulation_scope?'Recette : '+latest.order.value.order.simulation_scope:'Activité réelle · lecture seule')+' · '+esc(latest.at)+'</p><div class="km-recipe-proof-grid">'
        +card('Commande & paiement',latest.order,d=>table([field('État',d.order.status),field('Paiement',d.order.payment?.status),field('Relais',d.order.destination?.relais?.name),field('Jalon',d.control_position?.stage),field('Santé',d.control_position?.health),field('Dernier mouvement',d.order.updated_at)])+'<h3>Historique</h3><ul>'+lines(d.history||[],['status','created_at','note'])+'</ul>')
        +card('Notifications client · enregistrement et acquittement',latest.order,d=>notificationEvidence(d.notifications))
        +card('Hub · tableau canonique',latest.hub,d=>d?table([field('Étape',d.current_phase),field('État',d.current_status),field('Attendu',d.current_expected),field('Réception',d.reception),field('Départ',d.departure)]):'<p>Référence absente du tableau retourné.</p>')
        +card('Opérations · chaîne de contrôle',latest.ops,d=>(d.order?table([field('Jalon',d.order.stage),field('Santé',d.order.health)]):'<p>Référence non visible dans la population retournée.</p>')+table([field('Population',d.population?.total),field('Lignes projetées',d.population?.shown),field('Exhaustive',d.population?.complete===true?'Oui':d.population?.complete===false?'Non':'Non disponible')]))
        +card('Achats & colis',latest.order,d=>'<h3>PO liées</h3>'+(Array.isArray(d.purchasing?.purchase_orders)?'<ul>'+lines(d.purchasing.purchase_orders,['id','supplier_name','status','updated_at'])+'</ul>':'<p>Non disponible.</p>')+'<h3>Colis</h3><ul>'+lines(d.parcels||[],['reference','status','updated_at'])+'</ul>')
        +card('Documents & notifications · registre',latest.comms,communicationsEvidence)
         +Object.keys(crossed).filter(key=>key!=='supplier'||step==='G04').map(key=>crossCard(key,latest)).join('')+'</div></details>':'')+bilan()+trace()+'</div>';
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
          if(!Array.isArray(p.purchase_orders))throw Error('PO non disponible');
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
        const [hub,ops,comms,finance,shipping,relay,supplier,hubUnits,relayOrder]=await Promise.all([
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
              if(!Array.isArray(shipment.boxes))throw Error('KOMBOX non disponible');
              for(const box of shipment.boxes){
                if(!Array.isArray(box.orders))throw Error('Commandes non disponible');
                for(const order of box.orders.filter(o=>o?.reference===reference)){
                  if(allowedReference(shipment.reference)&&allowedReference(box.reference))targets.push({shipment:shipment.reference,box:box.reference});
                  if(!Array.isArray(order.items))throw Error('Articles non disponible');
                  for(const item of order.items)rows.push(['Expédition',shipment.reference,'Jalon',shipment.stage,'KOMBOX',box.reference,'Article',item.order_item_id,'Attendu',item.expected,'Reçu',item.received,'Écart',item.received_gap,'Remis',item.handed]);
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
              &&box.contents?.some(line=>line.order_ref===reference)).map(box=>({shipment:box.shipment_ref,box:box.reference,open:Array.isArray(detail.open_shipments)&&detail.open_shipments.some(ship=>ship.reference===box.shipment_ref)}));
          }):statusResult('skipped'),
          step==='G10'&&eligible&&session.destinations.includes('relay')?result(async()=>{
            const d=await request('/api/relay/orders?market='+marketPath+'&reference='+encodeURIComponent(reference)+'&limit=100',signal);
            if(!Array.isArray(d.orders)||!d.orders.some(row=>row.market_code===code&&row.reference===reference))throw Error('Commande non disponible au relais.');
            return reference;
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
        latest={at:new Date().toISOString(),authority,scope,order,hub,ops,comms,finance,shipping,relay,supplier,hubUnits,relayOrder,destinations:end.destinations,purchaseAllowed:end.role==='admin'&&end.central===true&&end.contextual?.includes('purchase')};
      }catch{latest=null;purge();message='Accès ou commande indisponible. Les observations précédentes ont été effacées.';}
      finally{busy=false;if(!closed)draw();}
    }
    main.addEventListener('click',event=>{
      if(closed)return;
      if(event.target.closest('[data-observe-refresh]')){void refresh();return;}
      if(event.target.closest('[data-observe-export]')){void exportBilan();return;}
      const stageButton=event.target.closest('[data-observe-stage]');if(stageButton){selectStep(stageButton.dataset.observeStage);return;}
      if(event.target.closest('[data-observe-prev]')){selectStep(steps[steps.findIndex(s=>s[0]===step)-1]?.[0]);return;}
      if(event.target.closest('[data-observe-next]')){selectStep(steps[steps.findIndex(s=>s[0]===step)+1]?.[0]);return;}
      if(event.target.closest('[data-observe-clear-history]')&&!busy){history=[];draw();return;}
      if(event.target.closest('[data-observe-record]')){
        if(comparable()&&verdict&&history.length<maxHistory){
          history.push({step,verdict:verdicts.find(v=>v[0]===verdict)[1],after:latest.at,comparison:delta()});
          reset();latest=null;
          message='Constat consigné. Consultez le bilan ou sélectionnez une étape et relisez avant de figer un nouvel état.';
          draw();
        }
        return;
      }
      if(event.target.closest('[data-observe-reset]')&&!busy){reset();latest=null;message='Observation effacée. Relisez avant de figer un nouvel état.';draw();return;}
      if(event.target.closest('[data-observe-before]')&&latest&&!busy&&!before){before=latest;verdict='';message='État avant conservé pour '+step+'. Exécutez le geste dans son poste puis relisez.';draw();}
    });
    main.addEventListener('change',event=>{
      if(busy||closed)return;
      if(event.target.matches?.('[data-observe-import]')){void importBilan(event.target.files?.[0]);return;}
      if(event.target.id==='observe-step')selectStep(event.target.value);
      if(event.target.id==='observe-verdict'&&before&&latest&&before!==latest&&(event.target.value===''||verdicts.some(v=>v[0]===event.target.value))){
        verdict=event.target.value;draw();
      }
    });
    window.addEventListener('pagehide',()=>{closed=true;controller?.abort();purge();latest=null;});
    await refresh();
  }
  const requestedRecipeMarket=recipeMode?objectParams?.get('market'):null;
  let market=marketCodes.includes(requestedRecipeMarket)?requestedRecipeMarket:central?'ALL':marketCodes[0],rows=[],page=1,totalPages=0,totalRows=0,search='',record=null,tab='Synthèse',listTab=orders?'Toutes':'Comptes',pending,searchTimer;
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
      ? allowedReference(row.reference)&&(market==='ALL'||!row.market_code||row.market_code===market)&&(central||orderDetailMarkets.has(market))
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
  // Couleur de lecture seulement : le libellé porte toujours l'état.
  const orderTones=Object.freeze({pending:'attente',pending_group_payment:'attente',available:'ok',collected:'ok',cancelled:'clos',refunded:'clos'});
  const orderLabel=value=>value==null?'Non disponible':Object.hasOwn(orderLabels,value)?orderLabels[value]:'État non reconnu ('+value+')';
  const paymentStates=Object.freeze({pending:'En attente',paid:'Payé',confirmed:'Confirmé',partially_paid:'Payé en partie',failed:'Échoué',refunded:'Remboursé',partially_refunded:'Remboursé en partie',cancelled:'Annulé'});
  const paymentModes=Object.freeze({cash_relais:'Espèces au relais',card:'Carte',stripe:'Carte',stripe_card:'Carte',paypal:'PayPal',wallet:'Portefeuille Komerce',mobile_money:'Mobile money'});
  // Un code inconnu reste visible tel quel : il n'est jamais traduit au hasard.
  const known=(labels,value)=>value==null?null:labels[value]??value;
  const orderMoment=at=>typeof at==='string'&&Number.isFinite(Date.parse(at))?new Date(at).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'}):null;
  const orderAmount=row=>row.amount!=null&&/^[A-Z]{3}$/.test(row.currency||'')&&Number.isFinite(Number(row.amount))
    ?new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(Number(row.amount))+' '+row.currency:'—';
  const orderDate=at=>typeof at==='string'&&Number.isFinite(Date.parse(at))?new Date(at).toLocaleDateString('fr-FR'):'—';
  function businessList(cols,entries,visible){
    const headers=cols.map(c=>'<th scope="col">'+esc(c)+'</th>').join('');
    const body=entries.map((cells,i)=>'<tr>'+cells.map((value,j)=>{
      const label=esc(cols[j]);
      let content=esc(value);
      if(j===0&&canOpen(i))content='<button type="button" class="open-row km-record-identity" data-b4-open="'+i+'"'+(orders?' data-record-ref="'+esc(visible[i].reference)+'"':'')+' aria-label="'+esc((orders?'Ouvrir la commande ':'Ouvrir le dossier client ')+String(value??'Non disponible'))+'">'+esc(value)+'</button>';
      if(orders&&j===2&&!(fullOrderList&&listTab==='Bloquées'))content='<span class="km-etat" data-etat="'+(orderTones[visible[i].status]||'cours')+'" title="'+esc(visible[i].status)+'">'+esc(orderLabel(visible[i].status))+'</span>';
      return '<td data-label="'+label+'"'+(orders&&j===3?' class="km-number"':'')+'>'+content+'</td>';
    }).join('')+'</tr>').join('');
    return '<div class="sheet km-business-register"><table class="table km-business-table"><thead><tr>'+headers+'</tr></thead><tbody>'+body+'</tbody></table></div>';
  }
  function listView({preserveList=false}={}){
    if(fullOrderList)main.dataset.v44MockView=listTab;
    const visible=visibleRows();
    const label=visible.length+(totalRows>visible.length?' sur '+totalRows:'')+' dossier(s) affiché(s)';
    const view=window.V43RecordsView({esc,tab:listTab,canOpen,id,search,countLabel:label,scopeLabel:market==='ALL'?'Tous les marchés autorisés':'Marché '+market});
    const cols=orders?(fullOrderList?['Référence','Marché','État','Unités','Client','Montant','Date']:['Référence','Marché','État','Unités']):['Compte','Commandes valides','Dernière commande'];
    const entries=visible.map(row=>orders?[row.reference,row.market_code??(market==='ALL'?null:market),fullOrderList&&listTab==='Bloquées'?'Bloquée · sourcing':row.status,fullOrderList?row.units:null,...(fullOrderList?[row.client_name??'—',orderAmount(row),orderDate(row.created_at)]:[])]:[row.name,row.orders_valid,orderDate(row.last_order_at)]);
    const pagination=(orders&&!fullOrderList)||totalPages<2?'':'<nav aria-label="Pagination des dossiers"><button data-record-command="previous" '+(page<=1?'disabled':'')+'>Précédent</button> Page '+page+' sur '+totalPages+' <button data-record-command="next" '+(page>=totalPages?'disabled':'')+'>Suivant</button></nav>';
    const exact=exactReference();
    const objectForms=orders?[['settlement','Règlement marché'],['deposit','Dépôt'],['unsold','Invendu']].map(([kind,label])=>{
      const scopes=(caps.markets||[]).map(m=>m.market_code).filter(code=>/^[A-Z]{2}$/.test(code)&&objectAllowed(caps,kind,code));
      return scopes.length?'<form action="/dashboards/v43/orders/index.html" target="_blank" rel="noopener" class="km-recipe-card"><input type="hidden" name="observe_object" value="'+kind+'"><strong>'+esc(label)+'</strong> <label>Marché <select name="market">'+scopes.map(code=>'<option '+(code===market?'selected':'')+'>'+esc(code)+'</option>').join('')+'</select></label> <label>Référence exacte du dossier <input name="reference" required maxlength="80"></label> <button>Observer</button></form>':'';
    }).join(''):'';
    // Ouverte depuis « Préparer une recette » ou le menu Réglages & aide ; la liste des commandes reste une liste.
    const objectGuide=objectForms&&recipeMode?'<section id="recipe-independent"><h2>Observer un règlement, un dépôt ou un invendu</h2>'+objectForms+'</section>':'';
    const direct=exact?'<p><button class="link" type="button" data-record-command="exact">Ouvrir la commande par référence exacte : '+esc(exact)+'</button></p>':'';
    const checkoutScopes=orders&&recipeMode?(caps.markets||[]).map(m=>m.market_code).filter(code=>/^[A-Z]{2}$/.test(code)&&observationAllowed(caps,code)):[];
    const checkoutGuide=checkoutScopes.length?'<form action="/dashboards/v43/orders/index.html" target="_blank" rel="noopener" class="km-recipe-card"><input type="hidden" name="observe_checkout" value="1"><strong>G01 · Observer avant création</strong> <p>Préparer une commande et figer l’état avant de la créer.</p> <label>Marché <select name="market">'+checkoutScopes.map(code=>'<option '+(code===market?'selected':'')+'>'+esc(code)+'</option>').join('')+'</select></label> <button>Ouvrir la recette checkout</button></form>':'';
    const orderNotice = fullOrderList && listTab === 'Bloquées' ? '<p class="note">Commandes payées portant un blocage sourcing.</p>' : !fullOrderList && orders && listTab === 'Toutes' ? '<p class="note">Liste complète non disponible. Le serveur fournit ici les commandes prioritaires.</p>' : '';
    const table = !fullOrderList && orders && listTab !== 'Toutes' ? '<p class="note" data-projection="non-projete">Non disponible : aucune liste dédiée fournie par le serveur pour cet onglet.</p>'
      : entries.length ? businessList(cols,entries,visible) : '<p>Aucun résultat.</p>';
    const learnScopes=orders?(caps.markets||[]).map(m=>m.market_code).filter(code=>/^[A-Z]{2}$/.test(code)&&observationAllowed(caps,code)):[];
    const learnEntry=learnScopes.length?'<form action="/dashboards/v43/orders/index.html" target="_blank" rel="noopener" class="km-recipe-card"><input type="hidden" name="learn" value="1"><strong>Découvrir Komerce · les 12 étapes métier</strong> <label>Marché <select name="market">'+learnScopes.map(code=>'<option '+(code===market?'selected':'')+'>'+esc(code)+'</option>').join('')+'</select></label> <button>Ouvrir la visite guidée</button><p>Apprendre sans commande, sans action métier ni certification.</p></form>':'';
    const recipeEntry=orders&&fullOrderList&&!recipeMode&&(caps.markets||[]).some(m=>observationAllowed(caps,m.market_code))?'<section class="panel"><h2>Recette guidée</h2><p>Ouvrez une commande pour suivre son parcours ou préparez une recette avant création, un règlement, un dépôt ou un invendu.</p><a class="link" target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?v44_records=1&amp;recette=1'+(marketCodes.includes(market)?'&amp;market='+encodeURIComponent(market):'')+'">Préparer une recette indépendante ↗</a></section>':'';
    const marketBilanEntry=orders&&recipeMode&&learnScopes.length?'<form action="/dashboards/v43/orders/index.html" target="_blank" rel="noopener" class="km-recipe-card"><input type="hidden" name="market_bilan" value="1"><strong>Bilan du marché</strong> <p>Rassembler les bilans exportés, un par commande.</p> <label>Marché <select name="market">'+learnScopes.map(code=>'<option '+(code===market?'selected':'')+'>'+esc(code)+'</option>').join('')+'</select></label> <button>Consolider les bilans JSON</button></form>':'';
    const recipeCards=recipeMode?'<div class="km-recipe-cards">'+learnEntry+checkoutGuide+marketBilanEntry+'</div>':'';
    // Le registre d'abord ; les outils de recette restent sous la liste, sauf quand la recette est l'écran.
    const listTitle=orders?(fullOrderList?({Toutes:'Toutes les commandes','Bloquées':'Commandes bloquées','Paiement en attente':'Commandes en attente de paiement',Historique:'Commandes terminées'})[listTab]||listTab:listTab==='Toutes'?'Commandes prioritaires':listTab):listTab;
    const tools=recipeEntry+objectGuide;
    const body=recipeCards+direct+(recipeMode?tools:'')+view.panel(listTitle,orderNotice+table)+pagination+(recipeMode?'':tools)+
      (!orders&&central&&market!=='ALL'?'<p class="note">Le dossier client central est accessible dans la vue tous marchés.</p>':'');
    const region=main.querySelector('[data-record-results]');
    if(preserveList&&region){
      main.querySelector('#match-count').textContent=label;
      region.innerHTML=body;
      return;
    }
    const tabs=view.tabs(orders?(view.orderTabs||[]):view.clientConfig.tabs);
    if(recipeMode){
      // Outils de recette : aucune recherche, onglet ou liste de l'écran Commandes.
      const follow=checkoutScopes.length?'<form action="/dashboards/v43/orders/index.html" target="_blank" rel="noopener" class="km-recipe-card"><strong>Suivre une commande</strong> <label>Marché <select name="market">'+checkoutScopes.map(code=>'<option '+(code===market?'selected':'')+'>'+esc(code)+'</option>').join('')+'</select></label> <label>Numéro de commande <input name="observe" required maxlength="80"></label> <button>Suivre</button></form>':'';
      main.innerHTML='<div class="km-recipe-shell"><div class="km-recipe-header"><p class="km-recipe-kicker">KOMERCE · RECETTE GUIDÉE</p><h1>Outils de recette</h1><p>Préparer, suivre et consigner une recette. Lecture seule.</p><p><a href="/dashboards/v43/orders/index.html?parcours=postes'+(marketCodes.includes(market)?'&amp;market='+encodeURIComponent(market):'')+'">← Postes et flux</a></p></div><div data-record-results>'+recipeCards+follow+objectGuide+'</div></div>';
      return;
    }
    main.innerHTML=view.heading()+tabs+view.searchToolbar()+'<div data-record-results>'+body+'</div>';
    if(fullOrderList)for(const button of main.querySelectorAll('[data-record-tab]'))if(button.dataset.recordTab===listTab)button.setAttribute('aria-current','page');
  }
  async function loadList({preserveList=false}={}){
    delete main.dataset.v44MockView;
    clearTimeout(searchTimer);
    searchTimer=undefined;
    record=null;
    rows=[];
    totalPages=0;totalRows=0;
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
    totalRows=Number.isSafeInteger(pagination?.total)?pagination.total:0;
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
    if(tab==='Paiements')return view.infoRows([['État',known(paymentStates,order.payment?.status)],['Mode',known(paymentModes,order.payment?.mode)],['Montant',order.payment?.market_total_available?orderAmount({amount:order.payment.market_total,currency:order.payment.market_currency}):null]]);
    if(tab==='Traçabilité')return view.table(['État','Date','Note'],(payload.history??[]).map(row=>[orderLabel(row.status),orderMoment(row.created_at),row.note]));
    return view.infoRows([['Référence',order.reference],['Marché',order.market?.code],['État',orderLabel(order.status)],['Relais',order.destination?.relais?.name],['Créée le',orderMoment(order.created_at)]]);
  }
  function canOpenClientOrder(row){
    const code=row?.market?.code;
    return !orders&&window.parent!==window&&allowedReference(row?.reference)&&/^[A-Z]{2}$/.test(code||'')&&
      (market==='ALL'||code===market)&&caps.destinations.includes('orders')&&
      caps.markets?.some(entry=>entry.market_code===code&&(central||
        ['client.read','dashboard.market.read','operations.read'].every(k=>entry.capabilities?.includes(k))));
  }
  function clientBody(view,payload){
    if(tab==='Commandes'){
      const rows=Array.isArray(payload.orders)?payload.orders:[];
      if(!Array.isArray(payload.orders))return notProjected;
      if(!rows.length)return '<p>Aucune commande projetée.</p>';
      return '<div class="sheet km-business-register"><table class="table km-business-table"><thead><tr><th scope="col">Référence</th><th scope="col">État</th><th scope="col">Marché</th></tr></thead><tbody>'+rows.map(row=>{
        const code=row.market?.code;
        const link=canOpenClientOrder(row)?'<button type="button" class="link km-record-identity" data-client-order-ref="'+esc(row.reference)+'" data-order-market="'+esc(code)+'">'+esc(row.reference)+'</button>':esc(row.reference);
        return '<tr><td>'+link+'</td><td>'+esc(orderLabel(row.status))+'</td><td>'+esc(code)+'</td></tr>';
      }).join('')+'</tbody></table></div>';
    }
    if(tab==='Historique')return view.table(['Événement','Date'],(payload.timeline??[]).map(row=>[row.title??row.type,orderMoment(row.at??row.created_at)]));
    return view.infoRows([['Compte',payload.client.name],['Commandes',payload.summary?.orders_total],['Première commande',orderMoment(payload.client.first_order_at)],['Dernière commande',orderMoment(payload.client.last_order_at)]]);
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
    const observation=orders&&validObservationLink(record?.order)?view.panel('Recette guidée','<p>Suivre les étapes métier, ouvrir les postes autorisés et consigner les effets avant / après.</p><a class="link" target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?observe='+encodeURIComponent(record.order.reference)+'&amp;market='+encodeURIComponent(record.order.market.code)+'">Ouvrir la recette guidée ↗</a>'):'';
    const scopeNote=!orders&&!central?'<p class="note">Fiche consolidée sur tous mes marchés autorisés. Retour à la liste du marché '+esc(market)+'.</p>':'';
    const identity=orders&&record?.order?'<div class="km-order-record-context"><strong>'+esc(record.order.reference)+'</strong><span>État : '+esc(orderLabel(record.order.status))+'</span></div>':'';
    main.innerHTML='<button class="link" data-record-command="back">Retour aux '+(orders?'commandes':'clients')+'</button><h1>'+title+'</h1>'+identity+
      observation+view.tabs(view.labels[id])+scopeNote+view.panel(esc(tab),orders?orderBody(view,record):clientBody(view,record))+communications+purchasingPanel(view);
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
    const clientOrder=event.target.closest('[data-client-order-ref]');
    if(clientOrder){
      const matches=(Array.isArray(record?.orders)?record.orders:[]).filter(row=>row.reference===clientOrder.dataset.clientOrderRef&&row.market?.code===clientOrder.dataset.orderMarket&&canOpenClientOrder(row));
      if(matches.length===1)window.parent.postMessage({type:'km-v43-order-open',reference:matches[0].reference,orderMarket:matches[0].market.code},location.origin);
      return;
    }
    const row=event.target.closest('[data-b4-open]');
    if(row){
      const index=Number(row.dataset.b4Open);
      // The reference is authoritative, not the position in a refreshed list.
      if(orders&&row.dataset.recordRef!==undefined&&visibleRows()[index]?.reference!==row.dataset.recordRef)return;
      open(index);return;
    }
    const next=event.target.closest('[data-record-tab]')?.dataset.recordTab;
    if(record&&next){if(!window.V43RecordsView({esc,tab}).labels[id].includes(next))return;tab=next;recordView();return;}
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
    if(orders&&allowedReference(reference)&&marketCodes.includes(orderMarket)&&(central||orderDetailMarkets.has(orderMarket))&&next===orderMarket){
      window.parent.postMessage({type:'km-v43-order-context-accepted',reference,orderMarket},location.origin);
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
    if(params.get('market_bilan')==='1'){
      if(!code||!/^[A-Z]{2}$/.test(code)||!observationAllowed(caps,code)||!caps.markets?.some(m=>m.market_code===code)){main.textContent='Observation non autorisée.';return;}
      await marketBilan(code);return;
    }
    if(params.has('parcours')){
      const scopes=(caps.markets||[]).map(m=>m.market_code).filter(value=>/^[A-Z]{2}$/.test(value)&&observationAllowed(caps,value));
      const chosen=code||scopes[0];
      if(!scopes.includes(chosen)){main.textContent='Accès non autorisé pour ce marché.';return;}
      await partnerGuide(chosen,params.get('parcours'),params.get('pas'),params.get('commande'));return;
    }
    if(params.get('learn')==='1'){
      if(!code||!/^[A-Z]{2}$/.test(code)||!observationAllowed(caps,code)||!caps.markets?.some(m=>m.market_code===code)){main.textContent='Observation non autorisée.';return;}
      learnGuide(code);return;
    }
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
      await observe(reference,code,params.get('etape'));return;
    }
  }
  if(window.parent===window)await loadList();
  else window.parent.postMessage({type:'km-v43-records-ready',destination:id},location.origin);
})();
