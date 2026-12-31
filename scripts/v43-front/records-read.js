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
  if(!caps||(!central&&caps.role!=='market_operator')||!caps.destinations?.includes(id)){
    main.textContent='Accès indisponible.';
    return;
  }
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
  let market=central?'ALL':marketCodes[0],rows=[],page=1,totalPages=0,totalRows=0,search='',record=null,tab='Synthèse',listTab=orders?'Toutes':'Comptes',pending,searchTimer;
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
    const direct=exact?'<p><button class="link" type="button" data-record-command="exact">Ouvrir la commande par référence exacte : '+esc(exact)+'</button></p>':'';
    const orderNotice = fullOrderList && listTab === 'Bloquées' ? '<p class="note">Commandes payées portant un blocage sourcing.</p>' : !fullOrderList && orders && listTab === 'Toutes' ? '<p class="note">Liste complète non disponible. Le serveur fournit ici les commandes prioritaires.</p>' : '';
    const table = !fullOrderList && orders && listTab !== 'Toutes' ? '<p class="note" data-projection="non-projete">Non disponible : aucune liste dédiée fournie par le serveur pour cet onglet.</p>'
      : entries.length ? businessList(cols,entries,visible) : '<p>Aucun résultat.</p>';
    const listTitle=orders?(fullOrderList?({Toutes:'Toutes les commandes','Bloquées':'Commandes bloquées','Paiement en attente':'Commandes en attente de paiement',Historique:'Commandes terminées'})[listTab]||listTab:listTab==='Toutes'?'Commandes prioritaires':listTab):listTab;
    const body=direct+view.panel(listTitle,orderNotice+table)+pagination+
      (!orders&&central&&market!=='ALL'?'<p class="note">Le dossier client central est accessible dans la vue tous marchés.</p>':'');
    const region=main.querySelector('[data-record-results]');
    if(preserveList&&region){
      main.querySelector('#match-count').textContent=label;
      region.innerHTML=body;
      return;
    }
    const tabs=view.tabs(orders?(view.orderTabs||[]):view.clientConfig.tabs);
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
  const PO_STATUS=Object.freeze({draft:'Brouillon',pending:'En attente',notified:'Envoyé',confirmed:'Confirmé',shipped:'Expédié',hub_received:'Reçu au Hub',cancelled:'Annulé'});
  function purchasingPanel(view){
    const projections=record?.purchasing;
    if(!orders||!Array.isArray(projections?.purchase_orders)||!projections.purchase_orders.length)return '';
    const canOpenPurchase=central&&caps.contextual?.includes('purchase')&&projections.read_only===false&&window.parent!==window;
    return view.panel('Achats administratifs',projections.purchase_orders.map(po=>'<div class="line"><span>'
      +esc(po.supplier_name)+' · '+esc(PO_STATUS[po.status]||'État à vérifier')+'</span>'
      +(canOpenPurchase&&allowedClientId(po.id)?'<button class="link" data-record-po="'+esc(po.id)+'">Ouvrir le dossier fournisseur</button>':'')
      +'</div>').join(''));
  }
  function recordView(){
    delete main.dataset.v44MockView;
    const view=window.V43RecordsView({esc,tab,list:false});
    const title=orders?'Commande 360':'Client 360';
    const communications=communicationsContext()&&caps.destinations.includes('communications')&&window.parent!==window
      ?view.panel('Documents & notifications','<button class="link" data-record-command="communications">Ouvrir le registre</button>'):'';
    const scopeNote=!orders&&!central?'<p class="note">Fiche consolidée sur tous mes marchés autorisés. Retour à la liste du marché '+esc(market)+'.</p>':'';
    const identity=orders&&record?.order?'<div class="km-order-record-context"><strong>'+esc(record.order.reference)+'</strong><span>État : '+esc(orderLabel(record.order.status))+'</span></div>':'';
    main.innerHTML='<button class="link" data-record-command="back">Retour aux '+(orders?'commandes':'clients')+'</button><h1>'+title+'</h1>'+identity+
      view.tabs(view.labels[id])+scopeNote+view.panel(esc(tab),orders?orderBody(view,record):clientBody(view,record))+communications+purchasingPanel(view);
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
  if(window.parent===window)await loadList();
  else window.parent.postMessage({type:'km-v43-records-ready',destination:id},location.origin);
})();
