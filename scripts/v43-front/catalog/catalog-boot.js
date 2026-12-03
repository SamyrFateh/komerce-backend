/** Read-only catalogue iframe. Shell scope is a selection, never an authorization. */
(function () {
  'use strict';
  const main=document.getElementById('main'), others=document.getElementById('other-actions');
  const surface=window.V43CatalogSurface;
  let generation=0;
  const fetchJson=async url=>{
    const r=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json'},cache:'no-store'});
    if(!r.ok){const e=new Error('Lecture indisponible');e.status=r.status;throw e;}
    return r.json();
  };
  async function show(market){
    const current=++generation;
    // Clear previous scope before any async request. Ignore stale responses.
    main.textContent='Lecture serveur…';others.textContent='';
    if(typeof market!=='string'||(!/^[A-Z]{2}$/.test(market)&&market!=='ALL')){main.textContent='Périmètre non disponible.';return;}
    try{
      const req=market==='ALL'?{mode:'global',refinery:true}:{mode:'market',market};
      const r=await surface.load(fetchJson,req);
      if(current!==generation)return;
      main.innerHTML=r.body;others.innerHTML=r.others;
    }catch(e){if(current===generation){main.textContent='Lecture impossible ou accès refusé.';others.textContent='';}}
  }
  window.addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==window.parent||e.data?.type!=='km-v43-catalog-market')return;
    void show(e.data.market);
  });
  // No default market, no implicit global read. Wait for trusted shell selection.
  main.textContent='Périmètre en attente.';
  window.parent.postMessage({type:'km-v43-catalog-ready'},location.origin);
})();
