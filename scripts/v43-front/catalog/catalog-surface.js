'use strict';
// Composition of extracted modules with the market catalogue decisions under Autres actions.
const A=require('./catalog-adapter');const R=require('./catalog-reference-reader');
const D=require('./catalog-dossier-reader');const M=require('./catalog-market-reader');
const registry=require('./catalog-reference.generated');const dossier=require('./catalog-dossier.generated');const shell=require('./catalog-market.generated');
const {esc,NP}=R;const v=x=>esc(x==null||x===''?NP:x);
function table(head,rows){return '<div class="sheet"><table class="table"><thead><tr>'+head.map(c=>'<th>'+esc(c)+'</th>').join('')+'</tr></thead><tbody>'+(Array.isArray(rows)?rows.map(r=>'<tr>'+r.map(c=>'<td>'+v(c)+'</td>').join('')+'</tr>').join('')||'<tr><td colspan="'+head.length+'">Aucun résultat</td></tr>':'<tr><td colspan="'+head.length+'">'+NP+'</td></tr>')+'</tbody></table></div>';}
const panel=(title,body)=>'<section class="panel"><h2>'+esc(title)+'</h2>'+body+'</section>';
const refuse=()=>'<div class="note" role="alert">Accès refusé ou lecture indisponible.</div>';
const details=(x,open=false)=>'<details'+(open?' open':'')+'><summary>Autres actions</summary>'+x+'</details>';
function refinery(s){if(!s||s.denied||!s.available||s.scope!=='refinery')return panel('Raffinerie · diagnostic',refuse());const c=s.coverage||{};return panel('Raffinerie · diagnostic en lecture seule',table(['Indicateur','Population'],[['File de préparation',c.in_approval_queue],['Brouillons non préparés',c.unprepared_candidates],['Produits actifs à revoir',c.active_recheck]])+table(['Référence','Produit','Motif'],s.unprepared?.map(r=>[r.product_ref,r.name,r.reason?.label]))+table(['Référence','Produit','État'],s.recheck?.map(r=>[r.product_ref,r.name,r.work_status]))+table(['Référence','Produit','Certifié techniquement'],s.approval?.map(r=>[r.product_ref,r.name,r.certification?.certified===true?'Oui':r.certification?.certified===false?'Non':null])));}
function renderGlobal(s,{ui={},product=null,refineryData=null}={}){if(!s||s.denied||!s.available||s.scope!=='global')return {body:refuse(),others:''};const E=R.make(s,ui), g=registry(E);let rendered=null;
 if(product){try{const e=D.make(s,product,product.productRef,ui);rendered=dossier(e).dossier(e.p);}catch{return {body:refuse(),others:''};}}
 const wrap=shell({esc,cg:{tab:ui.tab==='taxonomy'?'taxonomy':'registry'},registry:g.registry,taxonomy:g.taxonomy,dossier:()=>rendered});return {body:wrap.global(),others:refineryData?details(refinery(refineryData)):'',productImages:(s.rows||[]).filter(r=>r.product_ref&&r.image_url).map(r=>({ref:r.product_ref,url:r.image_url})),globalProduct:product||null,globalCategories:s.categories||[]};}
function marketDecisions(state){
 if(!state.canExpose)return '';
 const button=(row,action,label)=>A.decisionTarget(state,row.product_id,action)
   ? '<button class="link" data-market-decision="'+action+'" data-product-id="'+esc(row.product_id)+'">'+label+'</button>' : '';
 const rows=(state.exposure||[]).flatMap(row=>row.decision_recorded===false?[[row,'enable'],[row,'disable']]:[[row,row.commercial_exposure==='ENABLED'?'disable':'enable']])
   .map(([row,action])=>[row,button(row,action,action==='enable'?'Exposer':'Masquer')]).filter(([,control])=>control);
 const incoming=(state.review?.items||[]).map(row=>[row,button(row,'validate','Valider pour le marché')]).filter(([,control])=>control);
 const items=(entries)=>entries.map(([row,control])=>'<li>'+v(row.product_name)+' · '+v(row.product_ref)+' '+control+'</li>').join('');
 if(!rows.length&&!incoming.length)return '';
 return panel('Décisions du catalogue marché','<p role="status" data-catalog-decision-feedback></p><ul>'+items(incoming)+items(rows)+'</ul>');
}
function queueControls(page,search,kind,label){
 if(!page||!Number.isSafeInteger(page.limit)||page.limit<1||!Number.isSafeInteger(page.offset)
    ||page.offset<0||page.offset%page.limit)return '';
 const current=page.offset/page.limit+1;
 return '<form data-catalog-queue-search="'+kind+'"><label>'+label+' <input name="search" maxlength="120" value="'+esc(search||'')+'"></label><button type="submit">Rechercher</button></form>'
   +'<div aria-label="Pagination">'
   +(current>1?'<button type="button" data-catalog-queue="'+kind+'" data-catalog-queue-page="'+(current-1)+'">Précédente</button>':'')
   +'<span>Page '+current+'</span>'
   +(page.has_more===true&&current<10000?'<button type="button" data-catalog-queue="'+kind+'" data-catalog-queue-page="'+(current+1)+'">Suivante</button>':'')
   +'</div>';
}
const marketTabs=['Assortiment','Marchés & prix','Produits entrants','À revoir','Masqués','Suspendus'];
const exposureLabel=r=>r.decision_recorded===false?'À décider':r.commercial_exposure==='ENABLED'?'Exposé':r.commercial_exposure==='DISABLED'&&r.decision_recorded===true?'Masqué':NP;
const safeImage=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}};
function marketIdentity(s,r,tab){
 const url=safeImage(r.image_url),title=r.product_name||r.product_ref||NP;
 const facts=[['Référence',r.product_ref],['SKU',r.sku],['Catégorie',r.category],['Sous-catégorie',r.subcategory],['Disponibilité',r.is_available===true?'Disponible':r.is_available===false?'Indisponible':null],['Gel qualité global',r.quality_frozen===true?'Ventes suspendues':r.quality_frozen===false?'Aucun gel actif':null]];
 const controls=['enable','disable','validate'].filter(a=>(tab==='Produits entrants'?a==='validate':a!=='validate')&&A.decisionTarget(s,r.product_id,a)).map(a=>'<button type="button" class="button" data-market-decision="'+a+'" data-product-id="'+esc(r.product_id)+'">'+({enable:'Exposer',disable:'Masquer',validate:'Valider pour le marché'})[a]+'</button>').join('');
 return '<details class="km-market-product"><summary><span class="km-product-link">'+(url?'<img loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="" src="'+esc(url)+'">':'')+'<span><strong>'+v(title)+'</strong><small>'+v(r.product_ref)+'</small></span></span></summary><dl>'+facts.map(([k,x])=>'<dt>'+esc(k)+'</dt><dd>'+v(x)+'</dd>').join('')+'</dl>'+(r.description?'<p>'+v(r.description)+'</p>':'')+(controls?'<div class="km-market-actions">'+controls+'</div>':'')+'</details>';
}
function renderMarket(s,ui={}){
 if(!s||s.denied||!s.available||s.scope!=='market')return {body:refuse(),others:''};
 const tab=marketTabs.includes(ui.tab)?ui.tab:marketTabs[0],summary=s.summary||{},market=s.market;
 const metrics=[['Assortiment',summary.catalog_products],['Exposés',summary.exposed_products],['À décider',summary.undecided_products],['Masqués explicitement',summary.explicit_hidden_products],['Produits entrants',summary.incoming_products],['Suspendus',Array.isArray(s.exposure)&&s.exposure.every(r=>typeof r.quality_frozen==='boolean')?s.exposure.filter(r=>r.quality_frozen).length:null]];
 const head='<div class="km-market-catalog-context"><div class="heading"><div><h1>Catalogue pays · '+v(market.name||market.code)+'</h1><p class="muted">Devise : '+v(market.currency)+' · Décisions commerciales du marché</p></div></div><div class="km-market-metrics">'+metrics.map(([k,n])=>'<div><small>'+esc(k)+'</small><strong>'+v(n)+'</strong></div>').join('')+'</div><nav class="tabs" aria-label="Rubriques du catalogue pays">'+marketTabs.map(t=>'<button type="button" class="'+(t===tab?'on':'')+'" aria-current="'+(t===tab?'page':'false')+'" data-catalog-read="market-tab" data-catalog-tab="'+esc(t)+'">'+esc(t)+'</button>').join('')+'</nav></div>';
 const diagnostics=details(panel('Périmètre des données','<p>Le masquage commercial est distinct d’une suspension. La suspension correspond au gel qualité global ; le registre de surveillance fournisseur reste distinct.</p><p>Les indicateurs proviennent du serveur. Les prix proposés ne sont pas des prix actifs.</p>'));
 let rows=null,tools='',columns=[];
 if(tab==='Marchés & prix'){
  rows=s.ready?.items;columns=['Produit','Prix proposé','Prix actif','Décision'];
  tools='<div data-market-price-entry-host></div>'+queueControls(s.ready?.page,ui.priceSearch,'price','Rechercher un prix');
 }else if(tab==='Produits entrants'){
  rows=s.review?.items;columns=['Produit','Catégorie','Disponibilité'];
  tools=queueControls(s.review?.page,ui.reviewSearch,'review','Rechercher un produit entrant')+'<p class="muted">Total de la file : '+v(s.review?.total)+'</p>';
 }else{
  rows=s.exposure;
  if(Array.isArray(rows)){
   if(tab==='À revoir')rows=rows.filter(r=>r.needs_review===true);
   if(tab==='Suspendus')rows=rows.every(r=>typeof r.quality_frozen==='boolean')?rows.filter(r=>r.quality_frozen===true):null;
   if(tab==='Masqués')rows=rows.filter(r=>r.decision_recorded===true&&r.commercial_exposure==='DISABLED');
   if(rows){const search=String(ui.assortmentSearch||'').trim().toLocaleLowerCase('fr');
   if(search)rows=rows.filter(r=>[r.product_ref,r.product_name,r.sku,r.category].some(x=>String(x||'').toLocaleLowerCase('fr').includes(search)));
   const total=rows.length,page=Math.min(Math.max(1,Number.isSafeInteger(ui.assortmentPage)?ui.assortmentPage:1),Math.max(1,Math.ceil(total/50)));
   rows=rows.slice((page-1)*50,page*50);
   tools='<form data-catalog-queue-search="assortment"><label>Rechercher un produit <input name="search" maxlength="120" value="'+esc(ui.assortmentSearch||'')+'"></label><button type="submit">Rechercher</button></form><div class="km-market-pager">'+(page>1?'<button type="button" data-catalog-queue="assortment" data-catalog-queue-page="'+(page-1)+'">Précédente</button>':'')+'<span>'+total+' résultat(s) · Page '+page+' / '+Math.max(1,Math.ceil(total/50))+'</span>'+(page*50<total?'<button type="button" data-catalog-queue="assortment" data-catalog-queue-page="'+(page+1)+'">Suivante</button>':'')+'</div>';
  }
  }
  columns=['Produit','Classement','Exposition','Disponibilité / qualité'];
 }
 const list=Array.isArray(rows)?rows.map(r=>{
  const cells=tab==='Marchés & prix'?[r.proposed?.currency===market.currency&&r.proposed.amount!=null?r.proposed.amount+' '+market.currency:NP,r.local_price_active===true?'Oui':r.local_price_active===false?'Non':NP,r.decision?.label]:tab==='Produits entrants'?[r.category,r.is_available===true?'Disponible':r.is_available===false?'Indisponible':NP]:[[r.category,r.subcategory].filter(Boolean).join(' · '),exposureLabel(r),r.quality_frozen===true?'Suspendu · gel global':r.is_available===true?'Disponible':r.is_available===false?'Indisponible':NP];
  return '<tr><td data-label="Produit">'+marketIdentity(s,r,tab)+'</td>'+cells.map((x,i)=>'<td data-label="'+esc(columns[i+1])+'">'+v(x)+'</td>').join('')+'</tr>';
 }).join(''):'';
 const register='<div class="km-market-register"><table class="table km-business-table"><thead><tr>'+columns.map(c=>'<th scope="col">'+esc(c)+'</th>').join('')+'</tr></thead><tbody>'+(list||'<tr><td colspan="'+columns.length+'">'+(Array.isArray(rows)?'Aucun produit dans ce périmètre.':NP+' : lecture indisponible.')+'</td></tr>')+'</tbody></table></div>';
 return {body:head+panel(tab,tools+register),others:diagnostics};
}
async function load(fetchJson,req={}){
 if(req.mode==='market'){const s=await A.loadMarket(fetchJson,req.market,req.filters);return renderMarket(s,{...req.ui,canGlobal:false});}
 const s=await A.loadGlobal(fetchJson,req.filters);if(s.denied||!s.available)return {body:refuse(),others:''};
 const p=req.productRef?(s.rows?.some(r=>r.product_ref===req.productRef)?await A.loadDossier(fetchJson,req.productRef):{denied:true}):null;
 const rd=req.refinery===true?await A.loadRefinery(fetchJson,req.refineryFilters):null;return renderGlobal(s,{ui:req.ui,product:p,refineryData:rd});
}
module.exports={renderGlobal,renderMarket,load,refinery};
