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
 const wrap=shell({esc,cg:{tab:ui.tab==='taxonomy'?'taxonomy':'registry'},registry:g.registry,taxonomy:g.taxonomy,dossier:()=>rendered});return {body:wrap.global(),others:refineryData?details(refinery(refineryData)):'',productImages:(s.rows||[]).filter(r=>r.product_ref&&r.image_url).map(r=>({ref:r.product_ref,url:r.image_url}))};}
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
function renderMarket(s,ui={}){if(!s||s.denied||!s.available||s.scope!=='market')return {body:refuse(),others:''};const E=M.make(s,ui),m=shell(E),d=E.other();return {body:m.back()+m.market(),others:details(marketDecisions(s)+panel('Prix proposés · distincts des prix actifs',queueControls(d.readyPage,ui.priceSearch,'price','Rechercher un prix')+table(['Référence','Proposition','Statut prix local','Prix actif','Décision'],d.prices))+panel('Produits entrants',queueControls(d.incomingPage,ui.reviewSearch,'review','Rechercher un produit entrant')+table(['Référence','Produit'],d.incoming?.map(r=>[r.product_ref,r.product_name]))+ '<p>Total de la file : '+v(d.incomingTotal)+'</p>')+panel('Pagination de la lecture des prix',table(['Indicateur','Valeur'],[['Population totale',d.readyPage?.total],['Lignes de cette page',d.readyCounts?.total],['Prêts sur cette page',d.readyCounts?.ready],['À revoir sur cette page',d.readyCounts?.review],['Bloqués sur cette page',d.readyCounts?.blocked]])),ui.priceOpen===true)};}
async function load(fetchJson,req={}){
 if(req.mode==='market'){const s=await A.loadMarket(fetchJson,req.market,req.filters);return renderMarket(s,{...req.ui,canGlobal:false});}
 const s=await A.loadGlobal(fetchJson,req.filters);if(s.denied||!s.available)return {body:refuse(),others:''};
 const p=req.productRef?(s.rows?.some(r=>r.product_ref===req.productRef)?await A.loadDossier(fetchJson,req.productRef):{denied:true}):null;
 const rd=req.refinery===true?await A.loadRefinery(fetchJson,req.refineryFilters):null;return renderGlobal(s,{ui:req.ui,product:p,refineryData:rd});
}
module.exports={renderGlobal,renderMarket,load,refinery};
