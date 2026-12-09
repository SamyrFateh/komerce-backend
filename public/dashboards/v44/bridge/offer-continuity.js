(function(root){
  'use strict';
  const API='/api/admin/workspaces/sourcing/offer-continuity';
  function pageUrl(cursor){
    const p=new URLSearchParams({limit:'25'});
    if(cursor){if(typeof cursor.after_product_ref!=='string'||!cursor.after_product_ref||typeof cursor.after_sku!=='string'||!cursor.after_sku)throw Error('Curseur invalide');p.set('after_product_ref',cursor.after_product_ref);p.set('after_sku',cursor.after_sku);}
    return API+'?'+p.toString();
  }
  function statusLabel(item){return !item.sellable?'Suspendue':item.alert?'À renouveler':'Valide';}
  function facts(item){return [item.supplier_name||'Non identifié',item.product_ref,item.sku,statusLabel(item),item.purchase_price==null?'Non renseigné':String(item.purchase_price)+' '+(item.currency||''),item.stock_available==null?'Non renseignée':String(item.stock_available),item.expires_at||'Non renseignée',item.reason||'—'];}
  async function fetchPage(fetcher,cursor){
    const res=await fetcher(pageUrl(cursor),{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
    if(!res.ok)throw Error('Surveillance indisponible ('+res.status+')');
    const data=await res.json();
    if(data.scope!=='local_whatsapp_sourcing_offers'||!Array.isArray(data.items)||data.items.some(x=>typeof x.product_ref!=='string'||typeof x.sku!=='string'||typeof x.sellable!=='boolean'))throw Error('Projection invalide');
    if(data.next_cursor)pageUrl(data.next_cursor);
    return data;
  }
  function mount(host,{fetcher=root.fetch.bind(root)}={}){
    const doc=host.ownerDocument;
    function el(tag,text,parent){const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(parent)parent.append(n);return n;}
    const section=el('section',null,host);section.className='panel';section.dataset.qualifiedOfferContinuity='true';
    el('h2','Surveillance des offres fournisseurs',section);
    el('p','Conditions négociées · Fournisseurs locaux et WhatsApp',section);
    const status=el('p','Chargement…',section);status.setAttribute('role','status');
    const box=el('div',null,section);box.style.overflowX='auto';
    const table=el('table',null,box);const head=el('thead',null,table);const hr=el('tr',null,head);
    for(const label of ['Fournisseur','Produit','SKU','État','Coût observé','Disponibilité observée','Échéance','Motif','Revue'])el('th',label,hr).scope='col';
    const body=el('tbody',null,table);
    const reviewHost=el('div',null,section);
    const prev=el('button','Précédent',section), next=el('button','Suivant',section), refresh=el('button','Actualiser',section);
    for(const b of [prev,next,refresh])b.type='button';
    let history=[null],index=0,following=null,busy=false;
    function controls(){prev.disabled=busy||index===0;next.disabled=busy||!following;refresh.disabled=busy;}
    async function load(target,change){
      if(busy||!section.isConnected)return;
      busy=true;controls();status.textContent='Chargement…';
      try{
        const data=await fetchPage(fetcher,target);
        if(!section.isConnected)return;
        change();following=data.next_cursor;body.replaceChildren();
        for(const item of data.items){const tr=el('tr',null,body);for(const value of facts(item))el('td',value,tr);const td=el('td',null,tr),b=el('button','Examiner',td);b.type='button';b.addEventListener('click',()=>{if(root.V44QualifiedOfferApproval)void root.V44QualifiedOfferApproval.mount(reviewHost,item);else reviewHost.textContent='Revue indisponible.';});}
        const alerts=data.items.filter(x=>x.alert).length,suspended=data.items.filter(x=>!x.sellable).length;
        status.textContent='Page '+(index+1)+' · '+data.items.length+' offres · '+alerts+' alertes · '+suspended+' suspendues'+(data.items.length?'':' · Aucune offre sur cette page');
      }catch(e){if(section.isConnected){body.replaceChildren();following=null;status.textContent='Lecture indisponible ou accès refusé. Actualisez pour réessayer.';}}
      finally{busy=false;controls();}
    }
    prev.addEventListener('click',()=>{if(index>0)load(history[index-1],()=>{index--;});});
    next.addEventListener('click',()=>{if(following){const target=following;load(target,()=>{history=history.slice(0,index+1);history.push(target);index++;});}});
    refresh.addEventListener('click',()=>load(history[index],()=>{}));
    controls();return load(null,()=>{});
  }
  const api={pageUrl,statusLabel,facts,fetchPage,mount};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44QualifiedOfferContinuity=api;
})(typeof window!=='undefined'?window:globalThis);
