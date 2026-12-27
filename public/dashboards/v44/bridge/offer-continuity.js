(function(root){
  'use strict';
  const API='/api/admin/workspaces/sourcing/offer-continuity';
  function pageUrl(cursor){
    const p=new URLSearchParams({limit:'25'});
    if(cursor){if(typeof cursor.after_product_ref!=='string'||!cursor.after_product_ref||typeof cursor.after_sku!=='string'||!cursor.after_sku)throw Error('Curseur invalide');p.set('after_product_ref',cursor.after_product_ref);p.set('after_sku',cursor.after_sku);}
    return API+'?'+p.toString();
  }
  function statusLabel(item){return !item.sellable?'Suspendue':item.alert?'À renouveler':'Valide';}
  const REASONS={CONTINUITY_MANUAL_IDENTITY_REQUIRED:'Identité à vérifier manuellement',CONTINUITY_SUPPLIER_NOT_QUALIFIED:'Offre à confirmer',CONTINUITY_CANONICAL_UNIT_INVALID:'Offre à confirmer',CONTINUITY_OBSERVATION_UNVERIFIED:'Offre à confirmer',CONTINUITY_SUPPLIER_INACTIVE:'Fournisseur inactif',MANUAL_OFFER_APPROVAL_REQUIRED:'À approuver',MANUAL_OFFER_APPROVAL_PRICE_MISMATCH:'Prix changé, à approuver',PRICE_REVIEW_REQUIRED:'Prix changé, à approuver',POLICY_MISSING_OR_INVALID:'Durée de validité à définir',OBSERVATION_EXPIRED:'Prix et stock à actualiser',RENEW_BEFORE_EXPIRY:'Échéance proche'};
  function reasonLabel(reason){return REASONS[reason]||reason||'—';}
  function facts(item){return [item.supplier_name||'Non identifié',item.product_ref,item.sku,statusLabel(item),item.purchase_price==null?'Non renseigné':String(item.purchase_price)+' '+(item.currency||''),item.stock_available==null?'Non renseignée':String(item.stock_available),item.expires_at||'Non renseignée',item.reason||'—'];}
  async function fetchPage(fetcher,cursor){
    const res=await fetcher(pageUrl(cursor),{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
    if(!res.ok)throw Error('Surveillance indisponible ('+res.status+')');
    const data=await res.json();
    if(data.scope!=='local_whatsapp_sourcing_offers'||!Array.isArray(data.items)||data.items.some(x=>typeof x.product_ref!=='string'||typeof x.sku!=='string'||typeof x.sellable!=='boolean'))throw Error('Projection invalide');
    if(data.next_cursor)pageUrl(data.next_cursor);
    return data;
  }
  function mount(host,{fetcher=root.fetch.bind(root),exceptionsOnly=false,readOnly=false,postLayout=false}={}){
    const doc=host.ownerDocument;
    function el(tag,text,parent){const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(parent)parent.append(n);return n;}
    const section=el('section',null,host);section.className='panel';section.dataset.qualifiedOfferContinuity='true';
    el('h2',exceptionsOnly?'Offres à renouveler ou suspendues':'Surveillance des offres fournisseurs',section);
    el('p','Conditions négociées · Fournisseurs locaux et WhatsApp',section);
    const status=el('p','Chargement…',section);status.setAttribute('role','status');
    const box=el('div',null,section);box.style.overflowX='auto';
    const table=el('table',null,box);table.className='v44-business-table';const head=el('thead',null,table);const hr=el('tr',null,head);
    const labels=['Fournisseur','Produit','SKU','État','Coût observé','Disponibilité observée','Échéance','Motif'];
    for(const label of labels)el('th',label,hr).scope='col';
    const body=el('tbody',null,table);
    const reviewHost=el('div',null,section);reviewHost.className='v44-offer-review';
    if(postLayout){section.dataset.v44OfferPost='';box.classList.add('v44-offer-queue');table.dataset.v44SourcingRegistry='offers';reviewHost.setAttribute('aria-label','Offre sélectionnée');if(!readOnly)reviewHost.textContent='Sélectionnez une référence pour examiner l’offre.';else reviewHost.hidden=true;}
    const pager=el('div',null,section);pager.className='v44-table-pager';
    const prev=el('button','Précédent',pager), next=el('button','Suivant',pager), refresh=el('button','Actualiser',pager);
    for(const b of [prev,next,refresh])b.type='button';
    let history=[null],index=0,following=null,busy=false;
    function controls(){prev.disabled=busy||index===0;next.disabled=busy||!following;refresh.disabled=busy;prev.hidden=next.hidden=!busy&&index===0&&!following;}
    async function load(target,change){
      if(busy||!section.isConnected)return;
      busy=true;controls();status.textContent='Chargement…';
      try{
        const data=await fetchPage(fetcher,target);
        if(!section.isConnected)return;
        change();following=data.next_cursor;body.replaceChildren();
        const visibleItems=exceptionsOnly?data.items.filter(item=>item.alert||!item.sellable):data.items;
        for(const item of visibleItems){
          const tr=el('tr',null,body),values=facts(item);
          values.forEach((value,i)=>{
            const td=el('td',null,tr);td.dataset.label=labels[i];
            if(i===1&&!readOnly){const b=el('button',value,td);b.type='button';b.className='v44-object-link';b.setAttribute('aria-label','Examiner '+item.product_ref+' / '+item.sku);b.addEventListener('click',()=>{if(root.V44QualifiedOfferApproval)void root.V44QualifiedOfferApproval.mount(reviewHost,item);else reviewHost.textContent='Revue indisponible.';reviewHost.scrollIntoView?.({block:'nearest'});});}
            else {td.textContent=i===7?reasonLabel(item.reason):value;if(i===7&&item.reason)td.title=item.reason;if(i===3)td.className='v44-business-status '+(!item.sellable?'is-suspended':item.alert?'is-warning':'is-valid');if(i===4||i===5)td.classList.add('v44-numeric');}
          });
        }
        if(!visibleItems.length){const tr=el('tr',null,body);const td=el('td',exceptionsOnly?'Aucune exception sur cette page.':'Aucune offre sur cette page.',tr);td.colSpan=8;td.className='v44-empty';}
        const alerts=data.items.filter(x=>x.alert).length,suspended=data.items.filter(x=>!x.sellable).length;
        status.textContent='Page '+(index+1)+' · '+(exceptionsOnly?visibleItems.length+' exceptions sur '+data.items.length+' offres lues':data.items.length+' offres · '+alerts+' alertes · '+suspended+' suspendues');
      }catch(e){if(section.isConnected){body.replaceChildren();following=null;status.textContent='Lecture indisponible ou accès refusé. Actualisez pour réessayer.';}}
      finally{busy=false;controls();}
    }
    prev.addEventListener('click',()=>{if(index>0)load(history[index-1],()=>{index--;});});
    next.addEventListener('click',()=>{if(following){const target=following;load(target,()=>{history=history.slice(0,index+1);history.push(target);index++;});}});
    refresh.addEventListener('click',()=>load(history[index],()=>{}));
    controls();return load(null,()=>{});
  }
  const api={pageUrl,statusLabel,reasonLabel,facts,fetchPage,mount};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44QualifiedOfferContinuity=api;
})(typeof window!=='undefined'?window:globalThis);
