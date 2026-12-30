'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../..');
function harness({foreign=false,flag=false}={}){
 const calls=[],q={query:async(sql,params)=>{calls.push(['query',sql,params]);if(sql.includes('FROM products p')&&sql.includes('FOR UPDATE OF p'))return {rows:foreign?[]:[{id:'p',product_ref:'KPR-1',french_source:false}]};if(sql.includes('FROM catalog_media cm'))return {rows:[{id:'m',text_presence:flag?'PRESENT':null,url:'https://test/photo'}]};throw Error(sql);}};
 const record=name=>async(...args)=>{calls.push([name,...args]);};
 const mods={'../db':{withTransaction:async cb=>cb(q)},'./catalog-market-exposure-service':{localSourceSql:(a,m)=>m?'FOREIGN_SCOPE':'LOCAL_SCOPE'},'./market-supplier-service':{authorize:async(...a)=>{calls.push(['authorize',...a]);return {market_id:'km'};}},
 './catalog-workspace':{CatalogWorkspaceError:class extends Error{constructor(code,msg,status){super(msg);this.code=code;this.status=status;}},approveCandidate:record('approve')},
 './catalog-simple-sheet':{NAME_MAX:40,FACT_MAX:3,loadRules:async()=>({facts:[{icon:'sun',label:'Soleil'}]})},
 './catalog-fr-quality':{frenchLanguageProblems:()=>[],describeFrenchProblems:()=>''},
 './catalog-overrides':{upsertOverrides:record('overrides'),finalizeReviewedManualPreparation:record('finalize')},
 './catalog-product-mutation-service':{assignBoutiqueTaxonomy:record('taxonomy'),saveSimpleSheet:record('facts'),saveEditorial:record('cover')},
 './catalog-media-visual-fr-proof':{localVisualReplaySql:()=>'FALSE',inspectOne:()=>({state:'NOT_INSPECTED'})}};
 const m={exports:{}};vm.runInNewContext(fs.readFileSync(path.join(root,'services/catalog-to-validate.js'),'utf8'),{module:m,exports:m.exports,require:n=>mods[n]||{},console});
 return {calls,svc:m.exports};
}
const body={name:'Lampe solaire',description:'Lampe solaire rechargeable.',category:'maison',subcategory:'lumiere',facts:['sun'],cover_media_id:'m'};
test('enregistrement sous verrou : auteur, texte, rayon, dessins, couverture, aucun visa/stock/publication',async()=>{
 const {calls,svc}=harness();const out=await svc.saveDraftProduct('KPR-1',body,{id:'user'});
 assert.equal(out.saved,true);assert.equal(out.approved,false);assert.equal(out.market_exposure_changed,false);
 assert.equal(calls.find(x=>x[0]==='overrides')[3].description,body.description);
 assert.equal(calls.find(x=>x[0]==='overrides')[4].setBy,'user');
 assert.equal(calls.find(x=>x[0]==='cover')[3].coverMediaId,'m');
 assert.equal(calls.find(x=>x[0]==='facts')[3].removedMediaIds,undefined);
 assert(!calls.some(x=>x[0]==='approve'));assert.match(calls[0][1],/NOT LOCAL_SCOPE.*FOR UPDATE OF p/s);
});
test('marché étranger refusé avant mutation ; marché propriétaire contrôlé',async()=>{
 const actor={marketCode:'KM',actorUserId:'user'};
 for(const foreign of [true,false]){const {calls,svc}=harness({foreign});if(foreign)await assert.rejects(()=>svc.saveDraftProduct('KPR-1',body,{id:'user'},actor),e=>e.code==='catalog_candidate_not_found');else await svc.saveDraftProduct('KPR-1',body,{id:'user'},actor);
  assert.equal(calls[0][0],'authorize');assert.match(calls[1][1],/LOCAL_SCOPE AND NOT FOREIGN_SCOPE/);if(foreign)assert(!calls.some(x=>x[0]==='overrides'));
 }
});
test('photo principale signalée, description vide et pictogramme inconnu bloqués avant mutation',async()=>{
 for(const [input,flag,code] of [[body,true,'simple_cover_invalid'],[{...body,description:''},false,'simple_description_invalid'],[{...body,facts:['unknown']},false,'simple_facts_invalid']]){
  const {calls,svc}=harness({flag});await assert.rejects(()=>svc.saveDraftProduct('KPR-1',input,{id:'user'}),e=>e.code===code);assert(!calls.some(x=>x[0]==='overrides'));
 }
});
test('deux routes avec les gardes existants et UI distincte du visa',()=>{
 const admin=fs.readFileSync(path.join(root,'routes/admin-catalog-workspace.js'),'utf8'),market=fs.readFileSync(path.join(root,'routes/market-delegation-supplier.js'),'utf8'),ui=fs.readFileSync(path.join(root,'public/dashboards/v44/bridge/to-validate.js'),'utf8');
 assert.match(admin,/router\.use\(\.\.\.guard, rejectMarketDimension\)/);assert.match(admin,/to-validate\/:productRef\/save/);
 assert.match(market,/review\/:productRef\/save', authenticate, direct/);assert.match(ui,/btn\(\['Enregistrer','fiche\.enregistrer'\],actions/);assert.match(ui,/\/save',editorialPayload\(\)/);
 assert.match(ui,/\/validate',\{\.\.\.editorialPayload/);assert.match(ui,/description:description.value/);
});
