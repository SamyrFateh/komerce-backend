/* Sourcing global: canonical GET projections only. No market fallback, no writers. */
(function(){
'use strict';
const API='/api/admin/workspaces/sourcing',CAPS='/api/market-delegation/session/capabilities',NP='Non disponible';
const main=document.getElementById('main'),esc=v=>String(v??NP).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const num=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
const str=v=>typeof v==='string'&&v.trim()?v:null;
const runRef=v=>typeof v==='string'&&/^KIR-\d{6,}$/.test(v);
const candidateRef=v=>typeof v==='string'&&/^KSC-[A-Za-z0-9_-]{1,80}$/.test(v);
const srcRef=v=>typeof v==='string'&&/^[A-Za-z0-9:_.-]{1,160}$/.test(v);
const date=v=>{const at=new Date(str(v)||NaN);return Number.isFinite(at.getTime())?at.toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short',timeZone:'UTC'})+' UTC':NP;};
// Values from services/import-runtime-runs.js, not a second certification rule.
const runtimeLabels=Object.freeze({NOT_APPLICABLE:'Non applicable',PENDING:'En attente',BLOCKED:'Bloquée',CERTIFIED:'Certifiée'});
const passageLabels=Object.freeze({DONE:'Terminé',ACTION_REQUIRED:'Action requise',RUNNING:'En cours',BLOCKED:'Bloqué',NO_RESULT:'Sans résultat'});
const stageLabels=Object.freeze({SOURCE_CONNECTED:'Connexion à la source',RAW_IMPORT:'Réception des produits',REFINERY:'Nettoyage des fiches',TAXONOMY:'Classement',CERTIFICATION:'Contrôle',CATALOGUE:'Remise au Catalogue'});
const stageStates=Object.freeze({PENDING:'En attente',RUNNING:'En cours',COMPLETED:'Terminée',FAILED:'Échouée',SKIPPED:'Non nécessaire',BLOCKED:'Bloquée'});
const reviewLabels=Object.freeze({PENDING_CLASSIFICATION:'À classer',REVIEW_BOUTIQUE_TAXONOMY:'Rayon à vérifier',REQUIRED:'À compléter',APPROVED:'Validé',NOT_REQUIRED:'Sans objet'});
const outcomeLabels=Object.freeze({catalog_imported:'Remis au Catalogue',imported_to_catalog:'Remis au Catalogue',ready_for_refinery:'À préparer',deferred:'Mis de côté',deferred_parent:'Mis de côté',quarantined:'En quarantaine',rejected:'Écarté',review_required:'À vérifier',new_canonical:'Nouvelle fiche',linked:'Rattaché à une fiche',archived:'Archivé',already_resolved:'Déjà traité',already_decided:'Déjà décidé',retry_pending:'À reprendre',failed:'Échec',imported_canonical_incomplete:'Fiche à compléter'});
const knownLabel=(labels,key)=>Object.hasOwn(labels,key)?labels[key]:str(key)?'État non reconnu':NP;
const rows=v=>Array.isArray(v)?v:[];
let serial=0, state={tab:'overview',run:null,view:null,source:null,kind:null,item:null,offset:0};
let snapshot=null;
const postLayout=window.parent!==window&&['overview','passages'].includes(new URLSearchParams(location.search).get('v44_tab'));
const passageFilters={filter:'',status:'',q:''};
async function get(url){const r=await fetch(url,{method:'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});if(!r.ok)throw Error('Lecture indisponible');return r.json();}
function counts(a){return {received:num(a?.source_total),ready:num(a?.certified),deferred:num(a?.deferred),discarded:num(a?.duplicates)!==null&&num(a?.rejected)!==null?a.duplicates+a.rejected:null,handoff:num(a?.catalogued),action:num(a?.action_required)};}
function passage(p){return {ref:p.run_ref,source:p.source_ref,provider:str(p.provider),date:date(p.started_at),status:str(p.sourcing_status),counts:{received:num(p.source_total),ready:num(p.certified),discarded:num(p.discarded),action:num(p.action_required),handoff:num(p.catalogued)}};}
function source(s){return {ref:s.source_ref,name:str(s.label)||s.source_ref,state:str(s.state),on:typeof s.autopilot_enabled==='boolean'?s.autopilot_enabled:null,ready:s.autopilot_ready===true,verified:typeof s.connection?.verified==='boolean'?s.connection.verified:null,auth:str(s.auth?.mode),last:null};}
function selected(r){
 if(!r||!runRef(r.run_ref))return null;
 const c=counts(r.accounting);
 c.action=num(r.action_required?.total)??num(r.accounting?.action_required);
 const items=rows(r.action_items).map(i=>({ref:str(i.supplier_product_id),name:str(i.product_name),reason:str(i.reason)}));
 return {ref:r.run_ref,provider:str(r.provider),source:r.source_ref,date:date(r.started_at),status:str(r.sourcing_status),runtime:knownLabel(runtimeLabels,r.diagnostics?.provider_runtime_status),counts:c,items};
}
const attrs=(fn,disabled=false)=>{
 if(disabled||typeof fn!=='string')return 'disabled';
 let m;
 if((m=fn.match(/^slSelectRun\('(KIR-\d{6,})'\)$/)))return 'data-sl="run" data-ref="'+esc(m[1])+'"';
 if((m=fn.match(/^slPush\('source',\{source:'([A-Za-z0-9:_.-]{1,160})'\}\)$/)))return 'data-sl="source" data-ref="'+esc(m[1])+'"';
 if((m=fn.match(/^slPush\('population',\{kind:'(received|ready|deferred|discarded)'\}\)$/)))return 'data-sl="population" data-ref="'+esc(m[1])+'"';
 if(fn==="sl.q=document.getElementById('sl-search').value;render()")return 'data-sl="search"';
 if(fn==="slPush('history')")return 'data-sl="history"';
 return 'disabled';
};
function flowAttrs(v,ref){if(v==='source'&&srcRef(ref))return 'data-sl="source" data-ref="'+esc(ref)+'"';if(v==='population')return 'data-sl="population" data-ref="received"';if(v==='control')return 'data-sl="history"';return 'disabled';}
function render(data){
 const c=data.cockpit,run=selected(c.selected),sources=rows(c.source_controls).filter(s=>srcRef(s.source_ref)).map(source),passages=rows(data.passages?.passages).filter(p=>runRef(p.run_ref)).map(passage);

 const e={esc,NP,attrs,flowAttrs,sl:{tab:state.tab,...passageFilters,requests:[]},slRuns:passages,slSources:sources,selected:run,source:sources.find(s=>s.ref===state.source)};

 const btn=(label,action,ref)=>'<button type="button" class="sl-btn" data-sl="'+esc(action)+'"'+(ref==null?'':' data-ref="'+esc(ref)+'"')+'>'+esc(label)+'</button>';
 e.actionLink=item=>item.ref?btn('Consulter le dossier','action-item',item.ref):'<span class="muted">Non disponible</span>';
 const v=window.V43SourcingReference(e);
 let body;
 if(state.view==='source')body=v.source();
 else if(state.view==='history')body=run?v.panel('Détail technique du passage',v.kv([['Passage',run.ref],['Source',run.provider],['Date',run.date],['État',knownLabel(passageLabels,run.status)],['Certification fournisseur',run.runtime]])+v.table(['Étape','État','Traités','Total'],rows(c.selected?.stages).map(s=>[esc(stageLabels[s.key]??s.key),esc(stageStates[s.status]??s.status),esc(num(s.processed)),esc(num(s.total))]))):'<p>Non disponible</p>';
 else if(state.view==='population'){
  const p=data.population;
  body=v.panel(({received:'Produits reçus',ready:'Retenus par Sourcing',deferred:'Mis de côté',discarded:'Écartés automatiquement'})[state.kind]+' · '+esc(num(p?.total)),v.table(['Produit','Identifiant source','Situation'],rows(p?.items).map(i=>[str(i.supplier_product_id)?btn(i.product_name??NP,'item',i.supplier_product_id):esc(i.product_name),esc(i.supplier_product_id),esc(i.issue_label)]))+rows(p?.unlisted).map(i=>'<p class="muted">'+esc(i.label)+' : '+esc(num(i.count))+'</p>').join('')+'<p class="muted">Lignes projetées : '+esc(num(p?.listed))+' / '+esc(num(p?.total))+'</p>');
 }else if(state.view==='item'){
  const i=data.item;
  body=v.panel(str(i.product_name)||NP,v.kv([['Identifiant source',i.supplier_product_id],['Candidat',i.candidate_ref],['Produit Catalogue',i.product_ref],['Classement',i.canonical_category],['Situation',knownLabel(outcomeLabels,i.certification?.outcome)],['Motif',i.certification?.reason],['Prix fournisseur',NP],['Poids',NP]])+v.kv([['Préparation',typeof i.refinery?.done==='boolean'?(i.refinery.done?'Terminée':'Non terminée'):NP],['Classement commercial',knownLabel(reviewLabels,i.commercial_review?.status)],['Douane et calcul',knownLabel(reviewLabels,i.customs_review?.status)],['Validation Sourcing',typeof i.certification?.sourcing_certified==='boolean'?(i.certification.sourcing_certified?'Certifiée':'Non certifiée'):NP],['Catalogue',knownLabel(outcomeLabels,i.catalogue_status)]]));
 }else if(state.tab==='sources')body=(sources.length?v.sources():v.panel('Sources','<p>Aucune source configurée renvoyée par le serveur.</p>'))+(rows(c.source_requests).length?'<p class="muted">Demandes de connexion : Non disponible dans cette vue.</p>':'');
 else if(state.tab==='passages')body='<p class="muted">Filtres appliqués aux passages de cette page.</p>'+v.passages()+'<div class="sl-row">'+(state.offset>0?btn('Précédent','page',Math.max(0,state.offset-30)):'')+(Number.isSafeInteger(data.passages?.next_offset)?btn('Suivant','page',data.passages.next_offset):'')+'</div>';
 else if(run){
  const count=run.counts.action;
  const listed=run.items.length;
  body=v.overview();
  if(count>0&&!listed)body+=v.panel('Actions signalées',v.kv([['Nombre',count],['Détail',NP]]));
  else if(count>listed)body+='<p class="note">'+esc(listed)+' actions affichées sur '+esc(count)+'. Le serveur borne la liste détaillée.</p>';
 }else body='<p>Aucun passage sélectionné par le serveur.</p>';
 // Preserve the full-width native overview. Split the queue and dossier only after selecting an item.
 if(postLayout&&run&&state.tab==='overview'&&state.view==='item'&&state.itemFrom===null){
  const actions=run.items.filter(item=>item.ref);
  const queue='<h2>Actions signalées · '+esc(num(run.counts.action))+'</h2><p class="muted">'+esc(actions.length)+' dossier(s) projeté(s). Consultation des qualifications et motifs réels.</p>'+(actions.length?actions.map(item=>'<button type="button" class="v44-native-record" data-sl="action-item" data-ref="'+esc(item.ref)+'"'+(state.item===item.ref&&state.view==='item'?' aria-pressed="true"':'')+'><strong>'+esc(item.name||item.ref)+'</strong><span class="muted">'+esc(item.reason)+'</span></button>').join(''):'<p>Aucun dossier détaillé dans cette lecture.</p>');
  body='<div class="v44-native-workbench"><section class="panel v44-native-queue" aria-label="File Sourcing">'+queue+'</section><div class="v44-native-detail" aria-label="Dossier sélectionné">'+body+'</div></div>';
 }
 if(postLayout)main.dataset.v44SourcingLayout='';
 main.innerHTML='<div class="sl-root"><div class="heading"><div><h1>'+(postLayout?(state.tab==='passages'?'Passages sourcing':'Suivi du sourcing'):'Sourcing Live')+'</h1><div class="sub">'+(postLayout?'Lecture des passages et qualifications projetés.':'Acquérir des produits et les remettre au Catalogue global.')+'</div></div><div class="grow"></div>' + '</div>'+(postLayout?'':'<nav class="tabs" aria-label="Rubriques Sourcing">'+[['overview','Suivi'],['sources','Sources'],['passages','Passages']].map(([k,l])=>'<button type="button" class="'+(state.tab===k?'on':'')+'" data-sl="tab" data-ref="'+k+'">'+l+'</button>').join('')+'</nav>')+(state.view?'<div class="sl-row sl-back">'+btn('← Retour','back')+'</div>':'')+body+'</div>';
 snapshot={data,run:run?.ref||null,sources,passages,actionItems:run?.items??[]};
}
async function load(next){
 const n=++serial;state=next;main.textContent='Lecture serveur…';snapshot=null;
 try{
  const caps=await get(CAPS);if(!['admin','sourcing'].includes(caps?.role)||!rows(caps.destinations).includes('sourcing'))throw Error('denied');
  const sourceView=next.tab==='sources'||next.view==='source';
  const selectedRun=sourceView?null:next.run;
  const q=runRef(selectedRun)?'?run='+encodeURIComponent(selectedRun):'';
  const cockpit=await get(API+'/import-cockpit'+q);if(!cockpit||!Array.isArray(cockpit.source_controls)||!Array.isArray(cockpit.lots))throw Error('invalid');
  if(selectedRun&&cockpit.selected?.run_ref!==selectedRun)throw Error('wrong run');
  const data={cockpit,canWrite:caps.sourcingWrite===true};
  if(next.tab==='passages')data.passages=await get(API+'/import-passages?limit=30&offset='+next.offset);
  if(next.view==='population'){if(!runRef(next.run)||!['received','ready','deferred','discarded'].includes(next.kind))throw Error('invalid population');data.population=await get(API+'/import-runs/'+next.run+'/population?kind='+next.kind);if(data.population?.kind!==next.kind)throw Error('wrong population');}
  if(next.view==='item'){if(!runRef(next.run)||!str(next.item))throw Error('invalid item');data.item=await get(API+'/import-runs/'+next.run+'/items/'+encodeURIComponent(next.item));if(data.item?.run_ref!==next.run||String(data.item?.supplier_product_id)!==next.item)throw Error('wrong item');}
  if(n===serial)render(data);
 }catch(e){if(n===serial){snapshot=null;main.innerHTML='<p role="alert">Accès refusé ou lecture indisponible.</p>';}}
}
function filterPassages(key,value){
 if(!snapshot||state.tab!=='passages'||state.view)return;
 if(key!=='q')passageFilters.q=main.querySelector('#sl-search')?.value.trim().slice(0,120)||'';
 passageFilters[key]=value;
 render(snapshot.data);
 const control=key==='q'?'#sl-search':'[data-sl-filter="'+key+'"]';
 main.querySelector(control)?.focus();
}
document.addEventListener('change',e=>{
 const field=e.target;
 if(!main.contains(field)||!['filter','status'].includes(field.dataset.slFilter))return;
 filterPassages(field.dataset.slFilter,field.value);
});
document.addEventListener('keydown',e=>{
 if(e.key==='Enter'&&e.target.id==='sl-search'&&main.contains(e.target)){
  e.preventDefault();filterPassages('q',e.target.value.trim().slice(0,120));
 }
});
document.addEventListener('click',e=>{const el=e.target.closest?.('[data-sl]');if(!el||el.disabled||!main.contains(el)||!snapshot)return;const ref=el.dataset.ref,a=el.dataset.sl;
 if(a==='search')filterPassages('q',main.querySelector('#sl-search')?.value.trim().slice(0,120)||'');
 if(a==='tab'&&['overview','sources','passages'].includes(ref))void load({...state,tab:ref,view:null,offset:0});
 if(a==='run'&&snapshot.passages.some(p=>p.ref===ref))void load({...state,tab:'overview',run:ref,view:null});
 if(a==='source'&&snapshot.sources.some(s=>s.ref===ref))void load({...state,view:'source',source:ref});
 if(a==='history'&&runRef(snapshot.run))void load({...state,view:'history',run:snapshot.run});
 if(a==='population'&&runRef(snapshot.run)&&['received','ready','deferred','discarded'].includes(ref))void load({...state,view:'population',run:snapshot.run,kind:ref});
 if(a==='item'&&state.view==='population'&&str(ref))void load({...state,view:'item',item:ref,itemFrom:'population'});
 if(a==='action-item'&&(!state.view||postLayout&&state.view==='item'&&state.itemFrom===null)&&state.tab==='overview'&&runRef(snapshot.run)&&ref&&snapshot.actionItems.some(item=>item.ref===ref))void load({...state,run:snapshot.run,view:'item',item:ref,itemFrom:null});
 if(a==='back')void load({...state,view:state.view==='item'?state.itemFrom:null});
 if(a==='page'&&state.tab==='passages'&&/^\d+$/.test(ref)&&Number.isSafeInteger(Number(ref)))void load({...state,offset:Number(ref)});
});
const requestedTab = new URLSearchParams(location.search).get('v44_tab');
if (window.parent !== window && requestedTab === 'passages') state.tab = requestedTab;
void load(state);
})();
