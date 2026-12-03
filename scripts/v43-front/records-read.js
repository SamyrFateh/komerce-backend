'use strict';

(async function(){
  const main=document.getElementById('main');
  const id=document.body.dataset.destination;
  const orders=id==='orders';
  const esc=value=>String(value??'Non projeté').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const request=async(url,signal)=>{
    const response=await fetch(url,{headers:{Accept:'application/json'},credentials:'same-origin',signal});
    if(!response.ok)throw Error('Lecture indisponible');
    return response.json();
  };
  const caps=await request('/api/market-delegation/session/capabilities').catch(()=>null);
  const central=caps?.role==='admin'&&caps.central===true;
  if((!central&&caps?.role!=='market_operator')||!caps.destinations?.includes(id)){
    main.textContent='Accès indisponible.';
    return;
  }
  const readCapability=orders?'dashboard.market.read':'client.read';
  const marketCodes=(caps.markets??[])
    .filter(entry=>central||entry.capabilities?.includes(readCapability))
    .map(entry=>entry.market_code).filter(code=>/^[A-Z]{2}$/.test(code));
  const orderDetailMarkets=new Set((caps.markets??[])
    .filter(entry=>entry.capabilities?.includes('operations.read')).map(entry=>entry.market_code));
  const indexEndpoint=orders?'/api/admin/dashboard/orders':'/api/admin/entities/clients';
  const allowedReference=ref=>typeof ref==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(ref);
  const allowedClientId=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
  let market=central?'ALL':marketCodes[0],rows=[],page=1,totalPages=0,search='',record=null,tab='Synthèse',listTab='Comptes',pending,searchTimer;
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
  const visibleRows=()=>orders&&search.trim()?rows.filter(row=>[row.reference,row.status,row.market_code].some(value=>String(value??'').toLocaleLowerCase('fr').includes(search.trim().toLocaleLowerCase('fr')))):rows;
  function canOpen(i){
    const row=visibleRows()[i];
    return !!row&&(orders
      ? allowedReference(row.reference)&&(central||orderDetailMarkets.has(market))
      : (central?market==='ALL':marketCodes.includes(market))&&typeof row.phone==='string'&&/^\+?[0-9]{6,20}$/.test(row.phone));
  }
  function listView({preserveList=false}={}){
    const visible=visibleRows();
    const label=visible.length+' dossier(s) affiché(s)';
    const view=window.V43RecordsView({esc,tab:listTab,canOpen,id,search,countLabel:label,scopeLabel:market==='ALL'?'Tous les marchés autorisés':'Marché '+market});
    const cols=orders?['Référence','Marché','État','Unités']:view.clientConfig.cols;
    const entries=visible.map(row=>orders?[row.reference,row.market_code??(market==='ALL'?null:market),row.status,null]:[row.name,null,row.last_order_at]);
    const pagination=orders||totalPages<2?'':'<nav aria-label="Pagination clients"><button data-record-command="previous" '+(page<=1?'disabled':'')+'>Précédent</button> Page '+page+' sur '+totalPages+' <button data-record-command="next" '+(page>=totalPages?'disabled':'')+'>Suivant</button></nav>';
    const body=view.panel(orders?'Commandes prioritaires':listTab,entries.length?view.listTable(cols,entries):'<p>Aucun résultat.</p>')+pagination+
      (!orders&&central&&market!=='ALL'?'<p class="note">Le dossier client central est accessible dans la vue tous marchés.</p>':'');
    const region=main.querySelector('[data-record-results]');
    if(preserveList&&region){
      main.querySelector('#match-count').textContent=label;
      region.innerHTML=body;
      return;
    }
    const tabs=orders?'':view.tabs(view.clientConfig.tabs);
    main.innerHTML=view.heading()+view.searchToolbar()+tabs+'<div data-record-results>'+body+'</div>';
  }
  async function loadList({preserveList=false}={}){
    record=null;
    if((!central||market!=='ALL')&&!marketCodes.includes(market)){
      pending?.abort();
      rows=[];
      main.innerHTML=notProjected;
      return;
    }
    const suffix=market==='ALL'?'':'/market/'+encodeURIComponent(market);
    const query=orders?'':'?'+new URLSearchParams({page:String(page),search,...(listTab==='Activité récente'?{sort:'recent'}:{})});
    if(preserveList){
      rows=[];
      main.querySelector('#match-count').textContent='';
      main.querySelector('[data-record-results]').textContent='Chargement…';
    }
    const result=await load(indexEndpoint+suffix+query,{preserveList});
    if(!result)return;
    const correctScope=market==='ALL'?result.scope?.mode==='global':result.scope?.mode==='market'&&result.scope.market?.code===market;
    const entries=orders?result.priority_orders:result.clients;
    if(!correctScope||!Array.isArray(entries)){
      const target=preserveList?main.querySelector('[data-record-results]'):main;
      target.innerHTML=notProjected;
      return;
    }
    rows=entries;
    totalPages=Number.isSafeInteger(result.pagination?.total_pages)?result.pagination.total_pages:0;
    listView({preserveList});
  }
  function orderBody(view,payload){
    const order=payload.order;
    if(tab==='Articles')return view.table(['Article','Quantité'],(payload.items??[]).map(row=>[row.product_name,row.quantity]));
    if(tab==='Paiements')return view.infoRows([['État',order.payment?.status],['Mode',order.payment?.mode],['Montant',order.payment?.market_total_available?order.payment.market_total+' '+order.payment.market_currency:null]]);
    if(tab==='Traçabilité')return view.table(['État','Date','Note'],(payload.history??[]).map(row=>[row.status,row.created_at,row.note]));
    return view.infoRows([['Référence',order.reference],['Marché',order.market?.code],['État',order.status],['Relais',order.destination?.relais?.name],['Créée le',order.created_at]]);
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
  function recordView(){
    const view=window.V43RecordsView({esc,tab,list:false});
    const title=orders?'Commande 360':'Client 360';
    const communications=communicationsContext()&&caps.destinations.includes('communications')&&window.parent!==window
      ?view.panel('Documents & notifications','<button class="link" data-record-command="communications">Ouvrir le registre</button>'):'';
    const scopeNote=!orders&&!central?'<p class="note">Fiche consolidée sur tous mes marchés autorisés. Retour à la liste du marché '+esc(market)+'.</p>':'';
    main.innerHTML='<button class="link" data-record-command="back">Retour aux '+(orders?'commandes':'clients')+'</button><h1>'+title+'</h1>'+
      view.tabs(view.labels[id])+scopeNote+view.panel(esc(tab),orders?orderBody(view,record):clientBody(view,record))+communications+purchasingPanel(view);
  }
  async function open(i){
    if(!canOpen(i))return;
    const row=visibleRows()[i];
    return openRecord(orders?row.reference:row.phone);
  }
  async function openRecord(key){
    const contextQuery=!orders&&window.parent!==window&&caps.destinations.includes('communications')?'?include_communications_context=1':'';
    const result=await load('/api/admin/entities/'+id+'/'+encodeURIComponent(key)+contextQuery);
    if(!result)return;
    const valid=orders?result.order?.reference===key&&(market==='ALL'||result.order.market?.code===market):result.client?.phone===key&&result.scope?.mode===(central?'global':'market');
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
    if(!orders&&next&&next!==listTab){
      clearTimeout(searchTimer);
      listTab=next;page=1;loadList();return;
    }
    const action=event.target.closest('[data-record-command]')?.dataset.recordCommand;
    if(action==='retry')loadList();
    if(action==='back'){pending?.abort();record=null;loadList();}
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
    if(orders){listView({preserveList:true});return;}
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
    market=selected;
    page=1;
    loadList();
  });
  if(window.parent===window)await loadList();
  else window.parent.postMessage({type:'km-v43-records-ready',destination:id},location.origin);
})();
