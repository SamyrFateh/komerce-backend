'use strict';
// Pure view projection; no local aggregation of paginated business data.
const NP='Non disponible';
const selectable=new Set(['all','work','approved']);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statusLabels={catalog_approved:'Approuvé Catalogue',catalog_approved_inactive:'Approuvé · inactif',taxonomy_to_confirm:'Classement Boutique à confirmer',editorial_to_complete:'FR à compléter',approval_pending:'Prêt à valider',processing:'Préparation automatique',source_to_normalize:'Fait fournisseur manquant',sourcing_deferred:'Surveillance Sourcing',excluded:'Écarté',sourcing_category_review:'Famille de calcul à déterminer',sourcing_review:'Revue Sourcing',rejected:'Rejeté'};
function make(s,ui={}){
 if(!s||s.denied||!s.available||s.scope!=='global')throw Error('Catalogue global indisponible ou interdit');
 const counts=s.counts||{},groups=counts.groups||{};
 // registry_total is the population of current status filter, not an unconditional global total.
 const population=s.page?.total;
 const total=(ui.status||'all')==='all'?counts.total:null;
 const cgTax=(s.categories||[]).map(t=>({name:t.label??NP,key:t.key,active:t.is_active,rail:null,children:(t.subcategories||[]).map(x=>x.label??NP),subKeys:Object.fromEntries((t.subcategories||[]).map(x=>[x.label??NP,x.key]))}));
 return {esc,cgTax,statusAttrs:(status,option=false)=>selectable.has(status)?(option?'':`data-catalog-read="status" data-catalog-status="${esc(status)}"`):'disabled',
 buttonAttrs(fn,disabled){
  if(disabled||!fn)return 'disabled';
  if(fn.read==='product'&&typeof fn.ref==='string'&&fn.ref)return `data-catalog-read="product" data-catalog-ref="${esc(fn.ref)}"`;
  if(['search','reset'].includes(fn.read))return `data-catalog-read="${fn.read}"`;
  if(fn.read==='status'&&selectable.has(fn.status))return `data-catalog-read="status" data-catalog-status="${esc(fn.status)}"`;
  return 'disabled';
 },cg:{filter:ui.status||'all',q:ui.q||'',cat:ui.cat||'',sub:ui.sub||''},
 count:k=>({total,arbitrations:counts.arbitrations,classification:null,editorial:null,approval:null,approved:groups.validated,population})[k]??NP,
 rows:()=> (s.rows||[]).map(p=>({ref:p.candidate_ref||p.product_ref,product:p.product_ref,title:p.name??NP,name:p.name,cat:p.boutique_category_label,sub:p.boutique_subcategory_label,status:p.work_status,requiresArbitration:p.requires_arbitration})),
 status:p=>(Object.hasOwn(statusLabels,p.status)?statusLabels[p.status]:p.status)||NP,
 arbitration:p=>p.requiresArbitration===true,
 tone:p=>p.status==='catalog_approved'?'good':p.requiresArbitration===true?'warn':p.status==='rejected'?'bad':'',
 actionLabel:p=>p.requiresArbitration===true?(p.status==='approval_pending'?'Contrôler':'Corriger'):'Consulter',
 emptyRow:()=>'<tr><td colspan="4" class="cg-empty">'+(Array.isArray(s.rows)?'Aucune fiche dans ce périmètre.':NP)+'</td></tr>'};
}
module.exports={make,NP,esc};
