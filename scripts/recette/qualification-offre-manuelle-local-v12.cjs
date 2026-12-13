'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const ui=require('../../public/dashboards/v44/bridge/offer-continuity');
let n=0;async function ok(name,f){await f();console.log('[VERT] '+name);n++;}
(async()=>{
await ok('Vue distingue les trois etats',()=>{assert.equal(ui.statusLabel({sellable:true,alert:false}),'Valide');assert.equal(ui.statusLabel({sellable:true,alert:true}),'À renouveler');assert.equal(ui.statusLabel({sellable:false,alert:true}),'Suspendue');});
await ok('Valeurs inconnues non inventees',()=>{const f=ui.facts({product_ref:'KPR-A',sku:'A',sellable:false});assert.equal(f[4],'Non renseigné');assert.equal(f[5],'Non renseignée');});
await ok('Curseur encode et scope fixe',()=>{assert.equal(ui.pageUrl({after_product_ref:'A&x=1',after_sku:'B / C'}),'/api/admin/workspaces/sourcing/offer-continuity?limit=25&after_product_ref=A%26x%3D1&after_sku=B+%2F+C');assert.throws(()=>ui.pageUrl({after_sku:'X'}));});
await ok('Lecture authentifiee sans cache ni mutation',async()=>{const result=await ui.fetchPage(async(url,opts)=>{assert.equal(opts.credentials,'same-origin');assert.equal(opts.cache,'no-store');assert.equal(opts.method,undefined);return{ok:true,json:async()=>({scope:'local_whatsapp_sourcing_offers',items:[],next_cursor:null})};});assert.deepEqual(result.items,[]);});
await ok('Refus HTTP et projection invalide visibles',async()=>{await assert.rejects(ui.fetchPage(async()=>({ok:false,status:403})));await assert.rejects(ui.fetchPage(async()=>({ok:true,json:async()=>({scope:'other',items:[]})})));});
await ok('Projection sans verdict refusee',async()=>assert.rejects(ui.fetchPage(async()=>({ok:true,json:async()=>({scope:'local_whatsapp_sourcing_offers',items:[{product_ref:'A',sku:'B'}]})}))));
await ok('Raccordement dans portefeuille V44 uniquement',()=>{const s=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/r0.js'),'utf8');assert(s.includes('if (!candidates) {'));assert(s.includes("loadScript('/dashboards/v44/bridge/offer-continuity.js')"));assert(s.includes('window.V44QualifiedOfferContinuity.mount(root)'));});
await ok('Aucun writer ni HTML de donnees dans le panneau',()=>{const s=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/offer-continuity.js'),'utf8');assert(!/innerHTML|insertAdjacentHTML|method\s*:\s*[\x27\x22]POST/.test(s));assert(s.includes('n.textContent=text'));});
console.log('CONTINUITY_PORTFOLIO_UI_TESTS_PASS='+n);
})().catch(e=>{console.error(e);process.exitCode=1;});
