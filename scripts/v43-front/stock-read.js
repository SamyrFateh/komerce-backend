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
  if(caps?.role!=='admin'||caps.central!==true||!caps.destinations?.includes('stock')){
    main.textContent='Accès indisponible.';
    return;
  }
  const codes=(caps.markets??[]).map(entry=>entry.market_code).filter(code=>/^[A-Z]{2}$/.test(code));
  let market='ALL';
  let tab='Disponible';
  let pending;
  async function draw(){
    pending?.abort();
    pending=new AbortController();
    const {signal}=pending;
    const scoped=market==='ALL'?codes:[market];
    const unsold=tab==='Invendus';
    let rows=null;
    let note='';
    main.textContent='Chargement…';
    try{
      if(unsold&&market==='ALL'){
        const data=await read('/api/unsold',signal);
        if(!Array.isArray(data))throw Error('Registre indisponible');
        rows=data.map(row=>[row.product_name,row.status,row.channel]);
      }else if(unsold){
        note='Le registre des invendus est disponible sur l’ensemble des marchés autorisés.';
      }else if(scoped.length){
        const pages=await Promise.all(scoped.map(async code=>{
          const page=await read('/api/markets/'+encodeURIComponent(code)+'/local-stock',signal);
          if(page?.market?.code!==code||!Array.isArray(page.stock))throw Error('Périmètre indisponible');
          return page.stock.map(row=>[row.name+' · '+code,row.commercial_exposure,row.qty_physical==null?'Non projeté':row.qty_physical+' unité(s) physiques']);
        }));
        rows=pages.flat();
        note='Jusqu’à 200 lignes par marché, selon le registre serveur.';
      }
    }catch(error){
      if(signal.aborted)return;
    }
    if(!signal.aborted)main.innerHTML=window.V43StockView({tab,esc,rows,note,scopeLabel:market==='ALL'?'Tous les marchés autorisés':'Marché '+market});
  }
  main.addEventListener('click',event=>{
    const next=event.target.closest('[data-stock-tab]')?.dataset.stockTab;
    if(!['Disponible','Invendus'].includes(next)||next===tab)return;
    tab=next;
    draw();
  });
  window.addEventListener('message',event=>{
    const next=event.data?.market;
    if(event.source!==window.parent||event.origin!==location.origin||event.data?.type!=='km-v43-stock-market')return;
    if((next!=='ALL'&&!codes.includes(next))||(market===next&&pending))return;
    market=next;
    draw();
  });
  if(window.parent===window)await draw();
  else window.parent.postMessage({type:'km-v43-stock-ready'},location.origin);
})();
