'use strict';
const {NP,esc}=require('./catalog-reference-reader');
const phase={catalog_approved:'approved',catalog_approved_inactive:'inactive',taxonomy_to_confirm:'taxonomy',editorial_to_complete:'editorial',approval_pending:'approval',source_to_normalize:'source',sourcing_deferred:'watch',processing:'processing',rejected:'rejected',sourcing_category_review:'family'};
const labels={approved:'Approuvé Catalogue',inactive:'Approuvé · inactif',taxonomy:'Classement Boutique à confirmer',editorial:'FR à compléter',approval:'Approbation à décider',source:'Fait fournisseur à qualifier',watch:'Surveillance Sourcing',processing:'Préparation automatique',rejected:'Rejeté',family:'Famille de calcul à déterminer',media:'Médias à contrôler'};
const val=v=>v==null||v===''?NP:v;
const yes=v=>v===true?'Oui':v===false?'Non':NP;
const arr=v=>Array.isArray(v)?v:[];
const secureUrl=v=>{try {const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}};
function make(registry,dossier,ref,ui={}){
 if(!registry||registry.denied||!registry.available||registry.scope!=='global'||!dossier||dossier.denied||!dossier.available||dossier.productRef!==ref)throw Error('Dossier global indisponible ou interdit');
 const row=arr(registry.rows).find(r=>r.product_ref===ref);if(!row)throw Error('Produit hors projection du registre');
 const i=dossier.identity||{},s=dossier.supplier||{},a=dossier.availability||{},g=dossier.gate||{},q=dossier.quality;
 const gallery=arr(dossier.media?.gallery),variants=arr(dossier.variants?.rows);
 const cgTax=arr(registry.categories).map(t=>({name:t.label??NP,active:t.is_active===true}));
 const p={ref:row.candidate_ref||NP,product:ref,title:val(i.title_fr),name:val(row.name),desc:val(i.description_fr),original:row.name_source??row.supplier_name_original,originalDesc:row.description_source??row.supplier_description,
  status:Object.hasOwn(phase,row.work_status)?phase[row.work_status]:'unknown',requiresArbitration:row.requires_arbitration,source:s.reference,price:null,weight:a.weight_kg==null?null:a.weight_kg+' kg',sku:variants.length===1?variants[0].sku:null,family:row.economic_category_key,cat:row.boutique_category_label,sub:row.boutique_subcategory_label,stock:a.stock_is_authoritative===true?a.stock:null,dimensions:null,sourceContract:yes(s.source_contract_v2),history:[],media:gallery,
  quality:q&&q.product_ref===ref?{frozen:q.frozen,reports:q.reports,activeReports:q.active_reports,notes:arr(q.notes).map(n=>({action:'Remarque qualité',comment:val(n.note),at:val(n.created_at)}))}:null};
 const mediaIndex=Number.isSafeInteger(ui.media)&&ui.media>=0&&ui.media<gallery.length?ui.media:0;
 return {p,esc,NP,buttonAttrs:(fn,disabled)=>!disabled&&fn==='cgClose()'?'data-catalog-read="back"':'disabled',cg:{media:mediaIndex,origin:ui.origin===true},cgTax,
  tone:p=>p.status==='approved'?'good':p.status==='rejected'?'bad':p.requiresArbitration===true?'warn':'',status:p=>labels[p.status]??NP,
  source:()=>s.name||s.internal_source_label?{provider:s.name||s.internal_source_label,ref:null}:null,
  image:m=>{const url=secureUrl(m.url);return url?'<img src="'+esc(url)+'" alt="'+esc(m.alt??'Média catalogue')+'" loading="lazy" referrerpolicy="no-referrer">':'<p>Non disponible</p>';},
  mediaProof:m=>{const r=m.review;if(!r)return NP;return esc(val(r.text_presence))+' · '+esc(val(r.reviewed_at))+(r.source_transcription?' · '+esc(r.source_transcription):'')+(r.french_translation?' · '+esc(r.french_translation):'');},
  families:()=>[], // no canonical family list wired in this partial candidate
  frenchProof:()=>NP,galleryProof:()=>NP, // no complete certification aggregate projected
  gate:()=>g.technically_certified===true?'Certifié techniquement':g.technically_certified===false?'Non certifié techniquement':NP};
}
module.exports={make,secureUrl};
