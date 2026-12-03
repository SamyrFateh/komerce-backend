'use strict';

(async function(){
  const main=document.getElementById('main');
  const esc=value=>String(value??'Non projeté').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const read=async(url,signal)=>{
    const response=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json'},signal});
    if(!response.ok)throw Error('Lecture indisponible');
    return response.json();
  };
  const caps=await read('/api/market-delegation/session/capabilities').catch(()=>null);
  const central=caps?.role==='admin'&&caps.central===true;
  if((!central&&caps?.role!=='market_operator')||!caps.destinations?.includes('stock')){
    main.textContent='Accès indisponible.';
    return;
  }
  const codes=(caps.markets??[]).map(entry=>entry.market_code).filter(code=>/^[A-Z]{2}$/.test(code));
  const stockCodes=(caps.markets??[]).filter(entry=>central||entry.capabilities?.includes('local_offer.manage')).map(entry=>entry.market_code);
  let market='ALL',tab=central?'Disponible':'Invendus',search='',entries=null,note='',pending;
  const filtered=()=>entries?.filter(entry=>entry.cells.some(cell=>String(cell??'').toLocaleLowerCase('fr').includes(search.trim().toLocaleLowerCase('fr'))))??null;
  const countLabel=rows=>rows?rows.length+' dossier(s) affiché(s)':'';
  function view(rows){
    return window.V43StockView({tab,esc,rows:rows?.map(entry=>entry.cells)??null,note,search,countLabel:countLabel(rows),
      canOpen:index=>Boolean(rows?.[index]),scopeLabel:market==='ALL'||(!central&&tab==='Invendus')?'Tous les marchés autorisés':'Marché '+market});
  }
  function renderList(){main.innerHTML=view(filtered()).list();}
  async function draw(){
    pending?.abort();
    pending=new AbortController();
    const {signal}=pending;
    const scoped=(market==='ALL'?codes:[market]).filter(code=>stockCodes.includes(code));
    const unsold=tab==='Invendus';
    let rows=null;
    let message='';
    entries=null;
    main.textContent='Chargement…';
    try{
      if(unsold&&(market==='ALL'||!central)){
        const data=await read('/api/unsold',signal);
        if(!Array.isArray(data))throw Error('Registre indisponible');
        if(!central)message='Invendus de tous les marchés autorisés par le serveur.';
        rows=data.map(row=>({cells:[row.product_name,row.status,row.channel],detail:[
          ['Produit',row.product_name],['État',row.status],['Canal',row.channel],
          ['Référence commande',row.order_ref],['Prix proposé (KMF)',row.unsold_price_kmf]
        ]}));
      }else if(unsold){
        message='Le registre des invendus est disponible sur l’ensemble des marchés autorisés.';
      }else if(scoped.length){
        const pages=await Promise.all(scoped.map(async code=>{
          const page=await read('/api/markets/'+encodeURIComponent(code)+'/local-stock',signal);
          if(page?.market?.code!==code||!Array.isArray(page.stock))throw Error('Périmètre indisponible');
          return page.stock.map(row=>({cells:[row.name+' · '+code,row.commercial_exposure,row.qty_physical==null?'Non projeté':row.qty_physical+' unité(s) physiques'],detail:[
            ['Produit',row.name],['Marché',code],['État commercial',row.commercial_exposure],
            ['Unités physiques',row.qty_physical],['Lieu',row.location]
          ]}));
        }));
        rows=pages.flat();
        message='Jusqu’à 200 lignes par marché, selon le registre serveur.';
      }
    }catch(error){
      if(signal.aborted)return;
    }
    if(!signal.aborted){entries=rows;note=message;renderList();}
  }
  main.addEventListener('input',event=>{
    if(event.target.id!=='list-search')return;
    search=event.target.value;
    const rows=filtered();
    main.querySelector('#match-count').textContent=countLabel(rows);
    main.querySelector('[data-stock-results]').innerHTML=view(rows).rows();
  });
  main.addEventListener('click',event=>{
    const row=event.target.closest('[data-b4-open]');
    if(row){
      const entry=filtered()?.[Number(row.dataset.b4Open)];
      if(!entry)return;
      const detail=window.V43StockView({tab,esc,detailTitle:entry.cells[0],detail:entry.detail});
      main.innerHTML='<button class="link" data-stock-back>Retour au stock</button>'+detail.detail();
      main.querySelector('[data-stock-back]').focus();
      return;
    }
    if(event.target.closest('[data-stock-back]')){renderList();main.querySelector('#list-search')?.focus();return;}
    const next=event.target.closest('[data-stock-tab]')?.dataset.stockTab;
    if(!['Disponible','Invendus'].includes(next)||next===tab)return;
    tab=next;search='';
    draw();
  });
  window.addEventListener('message',event=>{
    const next=event.data?.market;
    if(event.source!==window.parent||event.origin!==location.origin||event.data?.type!=='km-v43-stock-market')return;
    if((next!=='ALL'&&!codes.includes(next))||(market===next&&pending))return;
    market=next;search='';
    draw();
  });
  if(window.parent===window)await draw();
  else window.parent.postMessage({type:'km-v43-stock-ready'},location.origin);
})();
