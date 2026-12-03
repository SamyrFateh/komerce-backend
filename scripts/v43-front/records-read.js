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
  if(caps?.role!=='admin'||caps.central!==true||!caps.destinations?.includes(id)){
    main.textContent='Accès indisponible.';
    return;
  }
  const marketCodes=(caps.markets??[]).map(entry=>entry.market_code).filter(code=>/^[A-Z]{2}$/.test(code));
  const indexEndpoint=orders?'/api/admin/dashboard/orders':'/api/admin/entities/clients';
  const allowedReference=ref=>typeof ref==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(ref);
  const allowedClientId=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
  let market='ALL',rows=[],page=1,totalPages=0,search='',record=null,tab='Synthèse',pending;
  const notProjected='<p class="note">Lecture indisponible pour ce périmètre.</p>';
  async function load(path){
    pending?.abort();
    pending=new AbortController();
    const {signal}=pending;
    main.textContent='Chargement…';
    try{
      const payload=await request(path,signal);
      return signal.aborted?undefined:payload;
    }catch(error){
      if(!signal.aborted)main.innerHTML=notProjected+'<button class="link" data-record-command="retry">Réessayer</button>';
    }
  }
  function canOpen(i){
    const row=rows[i];
    return !!row&&(orders?allowedReference(row.reference):market==='ALL'&&typeof row.phone==='string'&&/^\+?[0-9]{6,20}$/.test(row.phone));
  }
  function listView(){
    const view=window.V43RecordsView({esc,list:true,canOpen,id,scopeLabel:market==='ALL'?'Tous les marchés autorisés':'Marché '+market});
    const cols=orders?['Commande','État','Paiement','Action']:['Compte','Commandes','Dernière activité','Action'];
    const entries=rows.map(row=>orders?[row.reference,row.status,row.payment_status]:[row.name,row.orders_total,row.last_order_at]);
    const searchForm=orders?'':'<form data-record-search><label>Rechercher un client <input name="search" value="'+esc(search)+'" maxlength="120"></label> <button type="submit">Rechercher</button></form>';
    const pagination=orders||totalPages<2?'':'<nav aria-label="Pagination clients"><button data-record-command="previous" '+(page<=1?'disabled':'')+'>Précédent</button> Page '+page+' sur '+totalPages+' <button data-record-command="next" '+(page>=totalPages?'disabled':'')+'>Suivant</button></nav>';
    main.innerHTML=view.heading()+searchForm+view.panel(orders?'Commandes prioritaires':'Comptes',entries.length?view.table(cols,entries):'<p>Aucun résultat.</p>')+pagination+
      (!orders&&market!=='ALL'?'<p class="note">Le dossier client central est accessible dans la vue tous marchés.</p>':'');
  }
  async function loadList(){
    record=null;
    const suffix=market==='ALL'?'':'/market/'+encodeURIComponent(market);
    const query=orders?'':'?'+new URLSearchParams({page:String(page),search});
    const result=await load(indexEndpoint+suffix+query);
    if(!result)return;
    const correctScope=market==='ALL'?result.scope?.mode==='global':result.scope?.mode==='market'&&result.scope.market?.code===market;
    const entries=orders?result.priority_orders:result.clients;
    if(!correctScope||!Array.isArray(entries)){
      main.innerHTML=notProjected;
      return;
    }
    rows=entries;
    totalPages=Number.isSafeInteger(result.pagination?.total_pages)?result.pagination.total_pages:0;
    listView();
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
  function recordView(){
    const view=window.V43RecordsView({esc,tab,list:false});
    const title=orders?'Commande 360':'Client 360';
    const communications=communicationsContext()&&caps.destinations.includes('communications')&&window.parent!==window
      ?view.panel('Documents & notifications','<button class="link" data-record-command="communications">Ouvrir le registre</button>'):'';
    main.innerHTML='<button class="link" data-record-command="back">Retour aux '+(orders?'commandes':'clients')+'</button><h1>'+title+'</h1>'+
      view.tabs(view.labels[id])+view.panel(esc(tab),orders?orderBody(view,record):clientBody(view,record))+communications;
  }
  async function open(i){
    if(!canOpen(i))return;
    const key=orders?rows[i].reference:rows[i].phone;
    const contextQuery=!orders&&window.parent!==window&&caps.destinations.includes('communications')?'?include_communications_context=1':'';
    const result=await load('/api/admin/entities/'+id+'/'+encodeURIComponent(key)+contextQuery);
    if(!result)return;
    const valid=orders?result.order?.reference===key&&(market==='ALL'||result.order.market?.code===market):result.client?.phone===key&&result.scope?.mode==='global';
    if(!valid){main.innerHTML=notProjected+'<button class="link" data-record-command="back">Retour à la liste</button>';return;}
    record=result;
    tab='Synthèse';
    recordView();
  }
  main.addEventListener('click',event=>{
    const row=event.target.closest('[data-record-row]');
    if(row){open(Number(row.dataset.recordRow));return;}
    const next=event.target.closest('[data-record-tab]')?.dataset.recordTab;
    if(record&&next){tab=next;recordView();return;}
    const action=event.target.closest('[data-record-command]')?.dataset.recordCommand;
    if(action==='retry')loadList();
    if(action==='back'){pending?.abort();record=null;listView();}
    if(action==='previous'&&page>1){page--;loadList();}
    if(action==='next'&&page<totalPages){page++;loadList();}
    if(action==='communications'){
      const context=communicationsContext();
      if(context)window.parent.postMessage({type:'km-v43-record-communications',...context},location.origin);
    }
  });
  main.addEventListener('submit',event=>{
    if(!event.target.matches('[data-record-search]'))return;
    event.preventDefault();
    search=String(new FormData(event.target).get('search')??'').trim();
    page=1;
    loadList();
  });
  window.addEventListener('message',event=>{
    const next=event.data?.market;
    if(event.source!==window.parent||event.origin!==location.origin||event.data?.type!=='km-v43-records-market')return;
    if((next!=='ALL'&&!marketCodes.includes(next))||(market===next&&pending))return;
    market=next;
    page=1;
    loadList();
  });
  if(window.parent===window)await loadList();
  else window.parent.postMessage({type:'km-v43-records-ready',destination:id},location.origin);
})();
