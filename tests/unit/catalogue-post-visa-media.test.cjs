'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),skuId='bd9981e4-e584-47c9-82cc-d619bf9ce155',photoId='c4092559-abe9-4c0c-bd88-f45d1c5fbabc';
const bytes=Buffer.from('test-validated-image'),hash=crypto.createHash('sha256').update(bytes).digest('hex');
const photo={id:photoId,sku_id:skuId,option_values:{Couleur:'Rouge'},mime_type:'image/png',file_name:'photo.png',sha256:hash,content:bytes};
function harness({foreign=false,duplicate=false,drift=false,reviewFail=false,env="test",runtimeEnv={}}={}){
 const calls=[];const q={query:async(sql,params)=>{calls.push(['sql',sql,params]);if(sql.includes('SELECT id,sku_id'))return {rows:duplicate?[photo]:[]};if(sql.includes('SELECT variant_combo'))return {rows:foreign?[]:[{variant_combo:{Couleur:drift?'Bleu':'Rouge'}}]};if(sql.includes('SELECT mime_type,content'))return {rows:foreign?[]:[photo]};return {rowCount:1};}};
 const m={exports:{}},mods={'../middleware/require-non-production':{resolveRuntimeEnvironment:()=>({env})},'node:crypto':crypto,'./product-media-storage':{uploadProductImage:async(...a)=>{calls.push(['upload',...a]);return {url:'https://ik.imagekit.io/test/photo.png',fileId:'remote-id'};},deleteProductImage:async(id)=>calls.push(['delete',id])},'./catalog-visual-fr-human-review-write':{recordVisualFrReview:async(q,p)=>{calls.push(['review',p]);return {status:reviewFail?409:200,code:'visual_conflict'};}}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'services/catalog-sheet-revision-media.js'),'utf8'),{module:m,exports:m.exports,require:n=>mods[n]||{},Buffer,console,process:{env:runtimeEnv}});
 return {q,svc:m.exports,calls};
}
const file={buffer:bytes,detectedMimeType:'image/png',originalname:'photo.png'};
test('média post-visa : stockage strictement privé des octets, même SKU et hash, aucun upload',async()=>{
 const h=harness();const out=await h.svc.stage(h.q,{draftId:1,productId:'p',skuId,file,actorId:'u'});assert(out.id);const write=h.calls.find(x=>x[0]==='sql'&&x[1].startsWith('INSERT INTO catalog_sheet_revision_media'));
 assert.equal(write[2][2],skuId);assert.equal(write[2][6],hash);assert.equal(write[2][7],bytes);assert(!h.calls.some(x=>x[0]==='upload'));assert(!h.calls.some(x=>x[0]==='sql'&&x[1].includes('INSERT INTO catalog_media ')));
});
test('média post-visa : format, doublon et variante étrangère refusés avant écriture',async()=>{for(const [opts,f,code] of [[{}, {...file,detectedMimeType:'image/svg+xml'},'revision_photo_invalid'],[{duplicate:true},file,'revision_photo_duplicate'],[{foreign:true},file,'revision_photo_sku_invalid']]){
 const h=harness(opts);await assert.rejects(h.svc.stage(h.q,{draftId:1,productId:'p',skuId,file:f,actorId:'u'}),{code});assert(!h.calls.some(x=>x[0]==='sql'&&x[1].startsWith('INSERT')));assert(!h.calls.some(x=>x[0]==='upload'));}});
test('média post-visa : lecture attachée au brouillon et échec fermé pour référence étrangère',async()=>{const h=harness();assert.equal((await h.svc.read(h.q,1,photoId)).content,bytes);assert.deepEqual(Array.from(h.calls[0][2]),[1,photoId]);const f=harness({foreign:true});await assert.rejects(f.svc.read(f.q,1,photoId),{code:'revision_photo_not_found'});});
test('média post-visa : hash et variante contrôlés avant téléversement',async()=>{for(const [opts,p,code] of [[{}, {...photo,sha256:'bad'},'revision_photo_drift'],[{drift:true},photo,'revision_photo_sku_drift']]){const h=harness(opts);await assert.rejects(h.svc.publish(h.q,{draftId:1,productId:'p',photos:[p],name:'Panier',actorId:'u',uploaded:[]}),{code});assert(!h.calls.some(x=>x[0]==='upload'));}});
test('média post-visa : nouveau média, lien SKU existant et preuve humaine exacte avant nettoyage des octets',async()=>{
 const h=harness(),uploaded=[];await h.svc.publish(h.q,{draftId:1,productId:'p',photos:[photo],name:'Panier',actorId:'u',uploaded});
 assert.equal(uploaded[0].fileId,'remote-id');const insert=h.calls.find(x=>x[0]==='sql'&&x[1].startsWith('INSERT INTO catalog_media'));assert.equal(insert[2][0],photoId);assert.equal(insert[2][2],'manual-revision:'+photoId);
 assert.equal(h.calls.find(x=>x[0]==='review')[1].review.text_presence,'NONE');assert.equal(h.calls.find(x=>x[0]==='review')[1].reviewerId,'u');
 assert(h.calls.some(x=>x[0]==='sql'&&x[1].startsWith('INSERT INTO product_sku_media')));await h.svc.finish(h.q,1);assert(h.calls.some(x=>x[0]==='sql'&&x[1].includes('SET content=NULL')));
 assert(!h.calls.some(x=>x[0]==='sql'&&/UPDATE product_skus|DELETE FROM product_skus|INSERT INTO product_skus/.test(x[1])));
});
test('média post-visa : échec de preuve conserve le fichier dans la liste de compensation',async()=>{const h=harness({reviewFail:true}),uploaded=[];await assert.rejects(h.svc.publish(h.q,{draftId:1,productId:'p',photos:[photo],name:'Panier',actorId:'u',uploaded}),{code:'visual_conflict'});assert.equal(uploaded.length,1);await h.svc.cleanup(uploaded);assert(h.calls.some(x=>x[0]==='delete'&&x[1]==='remote-id'));});

test('factory local uniquement : purge média autorisée avant les révisions, jamais hors périmètre',async()=>{
 const actor={role:'admin',id:skuId},h=harness();
 assert.equal(await h.svc.purgeLocalFactoryRevisionMedia(h.q,{mode:'factory',actor}),1);
 assert.equal(h.calls[0][1],'DELETE FROM catalog_sheet_revision_media');
 for(const [opts,mode,a] of [[{},'users',actor],[{},'factory',{...actor,role:'agent_hub'}],[{},'factory',{...actor,id:'bad'}],[{env:'production'},'factory',actor],[{env:'staging'},'factory',actor],[{runtimeEnv:{RAILWAY_ENVIRONMENT_ID:'remote'}},'factory',actor]]){
  const blocked=harness(opts);
  await assert.rejects(blocked.svc.purgeLocalFactoryRevisionMedia(blocked.q,{mode,actor:a}),{status:403,code:'LOCAL_FACTORY_RESET_REQUIRED'});
  assert.equal(blocked.calls.length,0);
 }
});
