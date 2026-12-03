/** Read-only catalogue iframe. Shell scope is a selection, never an authorization. */
(function () {
  'use strict';
  const main=document.getElementById('main'), others=document.getElementById('other-actions');
  const surface=window.V43CatalogSurface;
  let generation=0, scope=null, view={}, shellMarket=null, deciding=false;
  const fetchJson=async url=>{
    const r=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json'},cache:'no-store'});
    if(!r.ok){const e=new Error('Lecture indisponible');e.status=r.status;throw e;}
    return r.json();
  };
  function marketFilters(){
    return {page:view.pricePage,search:view.priceSearch,reviewPage:view.reviewPage,reviewSearch:view.reviewSearch};
  }
  async function show(market,nextView={}){
    const current=++generation;
    // Clear previous scope before any async request. Ignore stale responses.
    main.textContent='Lecture serveur…';others.textContent='';
    if(typeof market!=='string'||(!/^[A-Z]{2}$/.test(market)&&market!=='ALL')){scope=null;view={};main.textContent='Périmètre non disponible.';return;}
    try{
      scope=market;view=nextView;
      const statuses={work:'arbitration',approved:'validated'};
      const req=market==='ALL'?{mode:'global',refinery:true,ui:{tab:view.tab,status:view.status,q:view.q},filters:{status:statuses[view.status],search:view.q},productRef:view.productRef}:{mode:'market',market,ui:{tab:view.tab,priceSearch:view.priceSearch,priceOpen:view.priceOpen,reviewSearch:view.reviewSearch},filters:marketFilters()};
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
  async function decide(button){
    if(deciding||!scope||scope==='ALL'||!others.contains(button))return;
    const { marketDecision:action, productId:id }=button.dataset;
    const message={enable:'Exposer ce produit sur le marché ?',disable:'Masquer ce produit sur le marché ?',
      validate:'Valider et exposer ce produit sur le marché ? La première validation peut aussi publier sa fiche globale.'}[action];
    if(!message||!window.confirm(message))return;
    const selected=scope;
    const current=generation;
    const adapter=window.V43CatalogAdapter;
    const requests=others.querySelectorAll('[data-market-decision]');
    requests.forEach(control=>{control.disabled=true;});
    deciding=true;
    const requestJson=async(url,method,body)=>{
      if(current!==generation)throw Error('Périmètre modifié');
      const response=await fetch(url,{method,credentials:'same-origin',headers:{
        Accept:'application/json','Content-Type':'application/json',
      },body:JSON.stringify(body)});
      const payload=await response.json();
      if(!response.ok||payload?.success!==true){
        const error=new Error(payload?.error||'Accusé de réception indisponible.');
        error.status=response.status;
        throw error;
      }
    };
    let feedback;
    try{
      const result=await adapter.decide(fetchJson,requestJson,{market:selected,id,action,filters:marketFilters()});
      if(current!==generation)return;
      const rendered=surface.renderMarket(result.current,view);
      main.innerHTML=rendered.body;others.innerHTML=rendered.others;
      feedback=result.refused?'Ce geste est indisponible sur ce produit.'
        :[result.feedback,result.confirmed?'État relu sur le marché.':'État attendu non confirmé par la relecture.'].filter(Boolean).join(' ');
    }catch{
      if(current!==generation)return;
      feedback='Relecture impossible. Actualisez le catalogue avant de reprendre.';
    }finally{
      deciding=false;
      if(current===generation&&feedback){
        const status=document.createElement('p');
        status.className='note';status.setAttribute('role','status');status.textContent=feedback;
        others.prepend(status);
      }
    }
  }
  others.addEventListener('click',event=>{
    const button=event.target.closest?.('[data-market-decision]');
    if(button&&!button.disabled){void decide(button);return;}
    const pageButton=event.target.closest?.('[data-catalog-queue-page]');
    if(!pageButton||pageButton.disabled||deciding||!scope||scope==='ALL')return;
    const {catalogQueue:kind,catalogQueuePage}=pageButton.dataset;
    if(!['price','review'].includes(kind))return;
    const page=Number(catalogQueuePage);
    if(Number.isSafeInteger(page)&&page>=1&&page<=10000)
      void show(scope,{...view,[kind+'Page']:page,priceOpen:true});
  });
  others.addEventListener('submit',event=>{
    if(!event.target.matches('[data-catalog-queue-search]'))return;
    event.preventDefault();
    if(deciding||!scope||scope==='ALL')return;
    const kind=event.target.dataset.catalogQueueSearch;
    if(!['price','review'].includes(kind))return;
    const search=event.target.elements.namedItem('search').value.trim().slice(0,120);
    void show(scope,{...view,[kind+'Search']:search,[kind+'Page']:1,priceOpen:true});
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
      if(['Assortiment','Marchés & prix','En observation','Suspendus'].includes(tab))void show(scope,{...view,tab});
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
