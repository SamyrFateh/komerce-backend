'use strict';
// Read-only composition of extracted body modules. No business mutations, no
// storage and no dependency on legacy dashboards. Non-mock projections are
// collected separately under Autres actions, not inserted as extra nav tabs.
const A=require('./catalog-adapter');const R=require('./catalog-reference-reader');
const D=require('./catalog-dossier-reader');const M=require('./catalog-market-reader');
const registry=require('./catalog-reference.generated');const dossier=require('./catalog-dossier.generated');const shell=require('./catalog-market.generated');
const {esc,NP}=R;const v=x=>esc(x==null||x===''?NP:x);
function table(head,rows){return '<div class="sheet"><table class="table"><thead><tr>'+head.map(c=>'<th>'+esc(c)+'</th>').join('')+'</tr></thead><tbody>'+(Array.isArray(rows)?rows.map(r=>'<tr>'+r.map(c=>'<td>'+v(c)+'</td>').join('')+'</tr>').join('')||'<tr><td colspan="'+head.length+'">Aucun résultat</td></tr>':'<tr><td colspan="'+head.length+'">'+NP+'</td></tr>')+'</tbody></table></div>';}
const panel=(title,body)=>'<section class="panel"><h2>'+esc(title)+'</h2>'+body+'</section>';
const refuse=()=>'<div class="note" role="alert">Accès refusé ou lecture indisponible.</div>';
const details=x=>'<details><summary>Autres actions</summary>'+x+'</details>';
function refinery(s){if(!s||s.denied||!s.available||s.scope!=='refinery')return panel('Raffinerie · diagnostic',refuse());const c=s.coverage||{};return panel('Raffinerie · diagnostic en lecture seule',table(['Indicateur','Population'],[['File de préparation',c.in_approval_queue],['Brouillons non préparés',c.unprepared_candidates],['Produits actifs à revoir',c.active_recheck]])+table(['Référence','Produit','Motif'],s.unprepared?.map(r=>[r.product_ref,r.name,r.reason?.label]))+table(['Référence','Produit','État'],s.recheck?.map(r=>[r.product_ref,r.name,r.work_status]))+table(['Référence','Produit','Certifié techniquement'],s.approval?.map(r=>[r.product_ref,r.name,r.certification?.certified===true?'Oui':r.certification?.certified===false?'Non':null])));}
function renderGlobal(s,{ui={},product=null,refineryData=null}={}){if(!s||s.denied||!s.available||s.scope!=='global')return {body:refuse(),others:''};const E=R.make(s,ui), g=registry(E);let rendered=null;
 if(product){try{const e=D.make(s,product,product.productRef,ui);rendered=dossier(e).dossier(e.p);}catch{return {body:refuse(),others:''};}}
 const wrap=shell({esc,cg:{tab:ui.tab==='taxonomy'?'taxonomy':'registry'},registry:g.registry,taxonomy:g.taxonomy,dossier:()=>rendered});return {body:wrap.global(),others:refineryData?details(refinery(refineryData)):''};}
function renderMarket(s,ui={}){if(!s||s.denied||!s.available||s.scope!=='market')return {body:refuse(),others:''};const E=M.make(s,ui),m=shell(E),d=E.other();return {body:m.back()+m.market(),others:details(panel('Prix proposés · distincts des prix actifs',table(['Référence','Proposition','Statut prix local','Prix actif','Décision'],d.prices))+panel('Produits entrants',table(['Référence','Produit'],d.incoming?.map(r=>[r.product_ref,r.product_name]))+ '<p>Total de la file : '+v(d.incomingTotal)+'</p>')+panel('Pagination de la lecture des prix',table(['Indicateur','Valeur'],[['Population totale',d.readyPage?.total],['Lignes de cette page',d.readyCounts?.total],['Prêts sur cette page',d.readyCounts?.ready],['À revoir sur cette page',d.readyCounts?.review],['Bloqués sur cette page',d.readyCounts?.blocked]])))};}
async function load(fetchJson,req={}){
 if(req.mode==='market'){const s=await A.loadMarket(fetchJson,req.market,req.filters);return renderMarket(s,{...req.ui,canGlobal:false});}
 const s=await A.loadGlobal(fetchJson,req.filters);if(s.denied||!s.available)return {body:refuse(),others:''};
 const p=req.productRef?(s.rows?.some(r=>r.product_ref===req.productRef)?await A.loadDossier(fetchJson,req.productRef):{denied:true}):null;
 const rd=req.refinery===true?await A.loadRefinery(fetchJson,req.refineryFilters):null;return renderGlobal(s,{ui:req.ui,product:p,refineryData:rd});
}
module.exports={renderGlobal,renderMarket,load,refinery};
