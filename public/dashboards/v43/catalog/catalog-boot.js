/** Read-only catalogue iframe. Shell scope is a selection, never an authorization. */
(function () {
  'use strict';
  const main=document.getElementById('main'), others=document.getElementById('other-actions');
  const surface=window.V43CatalogSurface;
  let generation=0, scope=null, view={};
  const fetchJson=async url=>{
    const r=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json'},cache:'no-store'});
    if(!r.ok){const e=new Error('Lecture indisponible');e.status=r.status;throw e;}
    return r.json();
  };
  async function show(market,nextView={}){
    const current=++generation;
    // Clear previous scope before any async request. Ignore stale responses.
    main.textContent='Lecture serveur…';others.textContent='';
    if(typeof market!=='string'||(!/^[A-Z]{2}$/.test(market)&&market!=='ALL')){scope=null;view={};main.textContent='Périmètre non disponible.';return;}
    try{
      scope=market;view=nextView;
      const req=market==='ALL'?{mode:'global',refinery:true,ui:{tab:view.tab},productRef:view.productRef}:{mode:'market',market,ui:{tab:view.tab}};
      const r=await surface.load(fetchJson,req);
      if(current!==generation)return;
      main.innerHTML=r.body;others.innerHTML=r.others;
    }catch(e){if(current===generation){main.textContent='Lecture impossible ou accès refusé.';others.textContent='';}}
  }
  window.addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==window.parent||e.data?.type!=='km-v43-catalog-market')return;
    void show(e.data.market,e.data.market===scope?view:{});
  });
  document.addEventListener('click',e=>{
    const el=e.target.closest?.('[data-catalog-read]');
    if(!el||el.disabled||!main.contains(el)||!scope)return;
    const action=el.getAttribute('data-catalog-read');
    if(scope==='ALL'){
      if(action==='registry'||action==='taxonomy')void show(scope,{tab:action});
      else if(action==='back')void show(scope,{tab:'registry'});
      else if(action==='product'){const ref=el.getAttribute('data-catalog-ref');if(ref)void show(scope,{tab:'registry',productRef:ref});}
    }else if(action==='market-tab'){
      const tab=el.getAttribute('data-catalog-tab');
      if(['Assortiment','Marchés & prix','En observation','Suspendus'].includes(tab))void show(scope,{tab});
    }
  });
  // No default market, no implicit global read. Wait for trusted shell selection.
  main.textContent='Périmètre en attente.';
  window.parent.postMessage({type:'km-v43-catalog-ready'},location.origin);
})();
