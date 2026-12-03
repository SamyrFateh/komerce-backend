/** Read-only catalogue iframe. Shell scope is a selection, never an authorization. */
(function () {
  'use strict';
  const main=document.getElementById('main'), others=document.getElementById('other-actions');
  const surface=window.V43CatalogSurface;
  let generation=0, scope=null, view={}, shellMarket=null;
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
      const statuses={work:'arbitration',approved:'validated'};
      const req=market==='ALL'?{mode:'global',refinery:true,ui:{tab:view.tab,status:view.status,q:view.q},filters:{status:statuses[view.status],search:view.q},productRef:view.productRef}:{mode:'market',market,ui:{tab:view.tab}};
      const r=await surface.load(fetchJson,req);
      if(current!==generation)return;
      main.innerHTML=r.body;others.innerHTML=r.others;
    }catch(e){if(current===generation){main.textContent='Lecture impossible ou accès refusé.';others.textContent='';}}
  }
  window.addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==window.parent||e.data?.type!=='km-v43-catalog-market')return;
    const requested=e.data.market;
    const current=++generation;
    const previous=shellMarket;
    shellMarket=requested;
    if(requested!=='ALL'){void show(requested,requested===scope?view:{});return;}
    main.textContent='Lecture serveur…';others.textContent='';
    fetchJson('/api/market-delegation/session/capabilities').then(caps=>{
      if(current!==generation)return;
      const codes=window.V43CatalogAdapter.scopes(caps);
      const market=caps.role==='admin'?'ALL':previous===requested&&codes.includes(scope)?scope:codes[0];
      return show(market,market===scope?view:{});
    }).catch(()=>{if(current===generation){scope=null;main.textContent='Lecture impossible ou accès refusé.';}});
  });
  document.addEventListener('click',e=>{
    const el=e.target.closest?.('[data-catalog-read]');
    if(!el||el.disabled||!main.contains(el)||!scope)return;
    const action=el.getAttribute('data-catalog-read');
    if(scope==='ALL'){
      if(action==='registry'||action==='taxonomy')void show(scope,{...view,tab:action,productRef:null});
      else if(action==='back')void show(scope,{...view,tab:'registry',productRef:null});
      else if(action==='search')search();
      else if(action==='reset')void show(scope,{tab:'registry',q:'',status:'all'});
      else if(action==='status')setStatus(el.dataset.catalogStatus);
      else if(action==='product'){const ref=el.getAttribute('data-catalog-ref');if(ref)void show(scope,{...view,tab:'registry',productRef:ref});}
    }else if(action==='market-tab'){
      const tab=el.getAttribute('data-catalog-tab');
      if(['Assortiment','Marchés & prix','En observation','Suspendus'].includes(tab))void show(scope,{tab});
    }
  });
  function search(){
    if(scope!=='ALL'||!main.querySelector('#cg-q'))return;
    void show(scope,{...view,tab:'registry',productRef:null,q:main.querySelector('#cg-q').value.trim()});
  }
  function setStatus(status){
    if(scope!=='ALL'||!['all','work','approved'].includes(status))return;
    void show(scope,{...view,tab:'registry',productRef:null,status});
  }
  main.addEventListener('keydown',e=>{if(e.target.id==='cg-q'&&e.key==='Enter'){e.preventDefault();search();}});
  main.addEventListener('change',e=>{if(e.target.matches('select[data-catalog-status]'))setStatus(e.target.value);});
  // No default market, no implicit global read. Wait for trusted shell selection.
  main.textContent='Périmètre en attente.';
  window.parent.postMessage({type:'km-v43-catalog-ready'},location.origin);
})();
