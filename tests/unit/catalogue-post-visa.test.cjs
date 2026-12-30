'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const row={id:'p',product_ref:'KPR-1',edit_version:'1',name:'Panier',description:'Panier en fibres.',boutique_category_key:'maison',boutique_subcategory_key:'deco'};
const media=[{id:'m',url:'https://test/photo',source_media_id:'src',option_values:{},reviewed_at:'date',text_presence:'NONE'}],facts=[{key:'sun',label:'Soleil'}];
function token(video=null){return crypto.createHash('sha256').update(JSON.stringify({edit_version:row.edit_version,name:row.name,description:row.description,category:row.boutique_category_key,subcategory:row.boutique_subcategory_key,media:media.map(m=>({id:m.id,url:m.url,source_media_id:m.source_media_id,option_values:m.option_values,reviewed_at:m.reviewed_at,text_presence:m.text_presence})),facts,...(video?{video}:{})})).digest('hex');}
const body={base_token:token(),version:0,name:'Panier tressé',description:'Panier en fibres naturelles.',category:'maison',subcategory:'deco',facts:['sun'],cover_media_id:'m',removed_photos:[],photos_without_text:true},actor={id:'u',role:'admin'};
function load(file,mods){const m={exports:{}};vm.runInNewContext(fs.readFileSync(path.join(root,'services',file),'utf8'),{module:m,exports:m.exports,require:n=>mods[n]||{},console,URL});return m.exports;}
function harness({foreign=false,badCert=false,badMedia=false,fault=false,draft=null,staged=[],video=null,badVideo=false,variantMock=null}={}){
 const calls=[];let committed=false,currentVideo=video;const record=n=>async(...args)=>{calls.push([n,...args]);};
 const q={query:async(sql,params)=>{calls.push(['sql',sql,params]);
  if(sql.includes('FROM products p')&&sql.includes('FOR UPDATE OF p'))return {rows:foreign?[]:[row]};
  if(sql.includes('FOR UPDATE'))return {rows:[]};
  if(sql.includes('FROM catalog_media cm'))return {rows:media};
  if(sql.startsWith('SELECT url FROM catalog_media'))return {rows:[{url:media[0].url}]};
  if(sql.includes('SELECT attribute_key AS key'))return {rows:facts};
  if(sql.includes('SELECT id,version,base_token'))return {rows:draft?[draft]:[]};
  if(sql.includes('catalog_sheet_revisions')){if(fault)throw Error('journal fault');return {rowCount:1};}throw Error(sql);
 }};
 const svc=load('catalog-to-validate.js',{'node:crypto':crypto,'../db':{withTransaction:async f=>{try{const r=await f(q);committed=true;return r;}catch(e){calls.push(['rollback']);throw e;}}},
 './catalog-market-exposure-service':{localSourceSql:(a,m)=>m?'FOREIGN_SCOPE':'LOCAL_SCOPE'},'./market-supplier-service':{authorize:async()=>({market_id:'cg'})},
 './catalog-workspace':{CatalogWorkspaceError:class extends Error{constructor(code,msg,status){super(msg);this.code=code;this.status=status;}}},
 './catalog-simple-sheet':{NAME_MAX:40,FACT_MAX:3,loadRules:async()=>({facts:[{icon:'sun',label:'Soleil'}]})},
 './catalog-fr-quality':{frenchLanguageProblems:()=>[]},'./catalog-overrides':{upsertOverrides:record('overrides')},
 './catalog-product-mutation-service':{assignBoutiqueTaxonomy:record('taxonomy'),saveSimpleSheet:record('facts'),saveEditorial:record('cover')},
 './catalog-media-visual-fr-proof':{localVisualReplaySql:()=>'FALSE',inspectOne:()=>({state:badMedia?'NOT_INSPECTED':'NO_RELEVANT_TEXT_REVIEWED'})},
 './catalog-sheet-revision-media':{list:async()=>staged,stage:async(q,p)=>{calls.push(['stage',p]);return {id:'newPhoto'};},publish:async(q,p)=>{calls.push(['publish',p]);p.uploaded.push({fileId:'new'});},finish:record('finish'),cleanup:record('cleanup')},
 './catalog-sheet-revision-variants':variantMock?{state:async()=>({token:'vt'}),plan:()=>({next:{schema_version:2}}),checkRetirements:record('variantCheck'),apply:record('variantApply')}: {},
 './catalog-promotion':{validateForPromotion:()=>{}},
 './catalog-supplier-video':{videoForReview:async()=>currentVideo,promoteVideo:async(q,p,v)=>{calls.push(['promoteVideo',v]);currentVideo={media_id:'video1',url:v.url,poster_url:v.poster_url,state:'PENDING'};},reviewVideo:async(q,v)=>{calls.push(['reviewVideo',v]);return {status:badVideo?409:200,code:'VIDEO_CHANGED_OR_MISSING'};}},
 './catalog-certification':{certifyCatalogProduct:async(q,p,o)=>{calls.push(['certify',o]);return {certification:{certified:!badCert,reasons:badCert?['decision_not_accepted']:[]}};}},
 './catalog-visual-fr-evidence-read':{inspectCatalogVisualFrEvidence:async()=>({ready:true})}});
 return {svc,calls,get committed(){return committed;}};
}
test('post-visa : brouillon privé, aucun changement de produit, photo, visa, prix ni stock',async()=>{const h=harness();const out=await h.svc.writeSheetRevision('KPR-1',body,actor);assert.equal(out.version,1);assert.equal(out.requalified,false);assert(h.committed);
 assert(!h.calls.some(x=>['overrides','facts','taxonomy','cover','certify'].includes(x[0])));
 const write=h.calls.find(x=>x[0]==='sql'&&x[1].startsWith('INSERT INTO catalog_sheet_revisions'));assert.equal(write[2][6],false);assert.equal(JSON.parse(write[2][4]).name,body.name);assert.match(h.calls[0][1],/quality_validated=TRUE.*NOT LOCAL_SCOPE.*FOR UPDATE OF p/s);});
test('post-visa : version périmée, périmètre étranger, champs métier et confirmation refusés',async()=>{
 for(const [opts,b,a,m,code] of [[{}, {...body,version:2},actor,null,'revision_conflict'],[{}, {...body,base_token:'old'},actor,null,'revision_conflict'],[{foreign:true},body,actor,{actorUserId:'u',marketCode:'CG'},'catalog_candidate_not_found'],[{}, {...body,stock:10},actor,null,'revision_fields_forbidden'],[{}, {...body,photos_without_text:false},actor,null,'revision_media_not_qualified'],[{badMedia:true},body,actor,null,'revision_media_not_qualified']]){
  const h=harness(opts);await assert.rejects(h.svc.writeSheetRevision('KPR-1',b,a,m,true),{code});assert(!h.committed);assert(!h.calls.some(x=>x[0]==='overrides'));}});
test('post-visa : requalification atomique du même produit, édition et audit avant commit',async()=>{
 const h=harness({draft:{id:1,version:2,base_token:token()}});const out=await h.svc.writeSheetRevision('KPR-1',{...body,version:2},actor,null,true);
 assert(h.committed);assert.equal(out.requalified,true);assert.equal(out.stock_changed,false);assert.equal(h.calls.find(x=>x[0]==='certify')[1].requalification,true);
 const update=h.calls.find(x=>x[0]==='sql'&&x[1].startsWith('UPDATE catalog_sheet_revisions'));assert.equal(update[2][6],true);assert.equal(h.calls.find(x=>x[0]==='overrides')[2],'p');
 assert(!h.calls.some(x=>x[0]==='sql'&&/UPDATE products|UPDATE product_skus|product_market_exposure SET|local_stock SET/.test(x[1])));});
test('post-visa : certification ou journal en échec entraîne rollback intégral',async()=>{for(const opts of [{badCert:true},{fault:true}]){const h=harness(opts);await assert.rejects(h.svc.writeSheetRevision('KPR-1',body,actor,null,true));assert(!h.committed);assert(h.calls.some(x=>x[0]==='rollback'));assert(h.calls.some(x=>x[0]==='overrides'));}});
test('certification : requalification active ne neutralise que les deux conditions de première publication',()=>{
 const svc=load('catalog-certification.js',{'./product-publication-guard':{validatePublicationUpdate:()=>({ok:true})},'./catalog-qualified-supplier-offer':{evaluateQualifiedSupplierOffer:()=>[]}});
 const r={has_sourcing_candidate:true,supplier_name:'S',supplier_product_id:'P',normalized_source_contract:{schema_version:2},sourcing_decision:'TEST',name:'Panier',description:'En fibres',content_source:'manual',needs_review:false,category:'x',boutique_category_key:'x',boutique_subcategory_key:'y',taxonomy_active:true,active_media:1,active_supplier_skus:1,complete_supplier_skus:1,lifecycle_status:'active',is_active:true,enabled_markets:2};
 assert(svc.evaluateCatalogProductCertification(r).reasons.includes('not_inactive_candidate'));assert(svc.evaluateCatalogProductCertification(r).reasons.includes('market_exposure_enabled'));
 assert.equal(svc.evaluateCatalogProductCertification(r,{requalification:true}).certified,true);
 for(const patch of [{sourcing_decision:'WATCH'},{active_media:0},{taxonomy_active:false},{needs_review:true},{is_active:false}])assert.equal(svc.evaluateCatalogProductCertification({...r,...patch},{requalification:true}).certified,false);
});

test('post-visa : nouvelles photos privées sans publication avant attestation explicite',async()=>{
 const staged=[{id:'newPhoto'}],draft={id:1,version:2,base_token:token()};
 const h=harness({draft,staged});await h.svc.writeSheetRevision('KPR-1',{...body,version:2,cover_media_id:'newPhoto'},actor);
 assert(!h.calls.some(x=>x[0]==='publish'));const write=h.calls.find(x=>x[0]==='sql'&&x[1].startsWith('UPDATE catalog_sheet_revisions'));assert.deepEqual(JSON.parse(write[2][4]).new_photo_ids,['newPhoto']);
 const h2=harness({draft,staged});await assert.rejects(h2.svc.writeSheetRevision('KPR-1',{...body,version:2},actor,null,true),{code:'revision_new_photos_confirmation'});assert(!h2.calls.some(x=>x[0]==='publish'));
 const h3=harness({draft,staged});await h3.svc.writeSheetRevision('KPR-1',{...body,version:2,new_photos_without_text:true,cover_media_id:'newPhoto'},actor,null,true);
 assert(h3.committed);assert(h3.calls.some(x=>x[0]==='publish'));assert(h3.calls.some(x=>x[0]==='finish'));assert.equal(h3.calls.find(x=>x[0]==='cover')[3].coverMediaId,'newPhoto');
});
test('post-visa : photo exclue non téléversée, échec après téléversement nettoie le fichier',async()=>{
 const draft={id:1,version:2,base_token:token()},staged=[{id:'newPhoto'}];
 const h=harness({draft,staged});await h.svc.writeSheetRevision('KPR-1',{...body,version:2,removed_photos:['newPhoto']},actor,null,true);
 assert(!h.calls.some(x=>x[0]==='publish'));assert(h.calls.some(x=>x[0]==='finish'));
 const bad=harness({draft,staged,badCert:true});await assert.rejects(bad.svc.writeSheetRevision('KPR-1',{...body,version:2,new_photos_without_text:true},actor,null,true),{code:'revision_certification_failed'});
 assert(!bad.committed);assert(bad.calls.some(x=>x[0]==='cleanup'));assert(!bad.calls.some(x=>x[0]==='finish'));
});
test('post-visa : ajout photo exige le brouillon ouvert à sa version actuelle et le même propriétaire',async()=>{
 const draft={id:1,version:2,base_token:token()},input={base_token:token(),version:'2',sku_id:'sku'},file={};
 const h=harness({draft});assert.equal((await h.svc.stageRevisionPhoto('KPR-1',input,file,actor)).version,3);assert.equal(h.calls.find(x=>x[0]==='stage')[1].productId,'p');
 for(const [opts,b,m,code] of [[{},input,null,'revision_conflict'],[{draft},{...input,version:'1'},null,'revision_conflict'],[{draft,foreign:true},input,{marketCode:'CG',actorUserId:'u'},'catalog_candidate_not_found']]){
  const h=harness(opts);await assert.rejects(h.svc.stageRevisionPhoto('KPR-1',b,file,actor,m),{code});assert(!h.calls.some(x=>x[0]==='stage'));
 }
});
test('post-visa : modification structurelle de variante interdite dans la révision éditoriale',async()=>{
 for(const patch of [{variants:[{id:'sku',label:'autre'}]},{sku_id:'sku'},{supplier_sku:'ref'},{sku:'new'},{variant_combo:{Couleur:'Bleu'}},{stock:5}]){
  const h=harness();await assert.rejects(h.svc.writeSheetRevision('KPR-1',{...body,...patch},actor,null,true),{code:'revision_fields_forbidden'});assert.equal(h.calls.length,0);
 }
});

test('post-visa : nouvelle vidéo HTTPS sur le brouillon uniquement, lien exact et aucune validation implicite',async()=>{
 const b={...body,video_action:'REPLACE',video_url:'https://example.test/clip.mp4'};
 const h=harness();await h.svc.writeSheetRevision('KPR-1',b,actor);
 assert(!h.calls.some(x=>x[0]==='promoteVideo'||x[0]==='reviewVideo'));const write=h.calls.find(x=>x[0]==='sql'&&x[1].startsWith('INSERT INTO catalog_sheet_revisions'));
 assert.equal(JSON.parse(write[2][4]).video_url,b.video_url);
 for(const url of ['http://example.test/clip.mp4','javascript:alert(1)','https://user:pass@example.test/v']){const h=harness();await assert.rejects(h.svc.writeSheetRevision('KPR-1',{...b,video_url:url},actor),{code:'revision_video_url'});assert(!h.committed);}
 const no=harness();await assert.rejects(no.svc.writeSheetRevision('KPR-1',b,actor,null,true),{code:'revision_video_confirmation'});assert(!no.calls.some(x=>x[0]==='promoteVideo'));
 const ok=harness();await ok.svc.writeSheetRevision('KPR-1',{...b,video_confirmed:true},actor,null,true);
 const rev=ok.calls.find(x=>x[0]==='reviewVideo')[1];assert.equal(rev.videoUrl,b.video_url);assert.equal(rev.reviewerId,'u');assert.equal(rev.decision,'APPROVED');assert.equal(rev.confirmed,true);assert(ok.committed);
});
test('post-visa : vidéo concurrente refuse la version, retrait sans suppression et rollback si contrôle en échec',async()=>{
 const video={media_id:'video0',url:'https://example.test/old.mp4',poster_url:'https://test/photo',state:'APPROVED'};
 const stale=harness({video});await assert.rejects(stale.svc.writeSheetRevision('KPR-1',body,actor,null,true),{code:'revision_conflict'});
 const b={...body,base_token:token(video),video_action:'REMOVE'};
 const h=harness({video});await h.svc.writeSheetRevision('KPR-1',b,actor,null,true);assert(!h.calls.some(x=>x[0]==='promoteVideo'));assert.equal(h.calls.find(x=>x[0]==='reviewVideo')[1].decision,'REJECTED');
 const bad=harness({video,badVideo:true});await assert.rejects(bad.svc.writeSheetRevision('KPR-1',b,actor,null,true),{code:'VIDEO_CHANGED_OR_MISSING'});assert(!bad.committed);assert(bad.calls.some(x=>x[0]==='rollback'));
});

test('post-visa : structure dans le brouillon, aucun writer avant confirmation et requalification atomique',async()=>{
 const b={...body,variant_token:'vt',variant_changes:[{action:'RETIRE',sku_id:'s'}]};
 const draft=harness({variantMock:true});await draft.svc.writeSheetRevision('KPR-1',b,actor);
 assert(!draft.calls.some(x=>x[0]==='variantApply'));const write=draft.calls.find(x=>x[0]==='sql'&&x[1].startsWith('INSERT INTO catalog_sheet_revisions'));assert.equal(JSON.parse(write[2][4]).variant_token,'vt');
 const denied=harness({variantMock:true});await assert.rejects(denied.svc.writeSheetRevision('KPR-1',b,actor,null,true),{code:'revision_variants_confirmation'});assert(!denied.calls.some(x=>x[0]==='variantApply'));
 const ok=harness({variantMock:true});const out=await ok.svc.writeSheetRevision('KPR-1',{...b,variants_confirmed:true},actor,null,true);assert.equal(out.variants_changed,true);assert(ok.committed);assert(ok.calls.findIndex(x=>x[0]==='variantApply')<ok.calls.findIndex(x=>x[0]==='certify'));
 const bad=harness({variantMock:true,badCert:true});await assert.rejects(bad.svc.writeSheetRevision('KPR-1',{...b,variants_confirmed:true},actor,null,true),{code:'revision_certification_failed'});assert(!bad.committed);assert(bad.calls.some(x=>x[0]==='rollback'));
});
