'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const a=require('../../public/dashboards/v44/bridge/offer-approval');
const item={product_ref:'KPR-A',sku:'A / B'},r={...item,supplier_unit_ref:'L1',review_token:'a'.repeat(64),approved_current_observation:false,candidate_verdict:{sellable:true}};
let n=0;async function ok(t,f){await f();n++;console.log('[VERT] '+t);}
(async()=>{
await ok('Route produit SKU encodee',()=>{assert.equal(a.offerPath(item),'/api/admin/workspaces/sourcing/offer-continuity/KPR-A/A%20%2F%20B');assert.throws(()=>a.offerPath({...item,sku:'..'}));});
await ok('Politique en heures convertie sans arrondi',()=>assert.deepEqual(a.policyFromHours('48','12'),{max_age_ms:172800000,renew_before_ms:43200000}));
await ok('Politique vide ou incoherente refusee',()=>{for(const args of [['','0'],['24','24'],['1','-1'],['x','1']])assert.throws(()=>a.policyFromHours(...args));});
await ok('Relecture de la bonne unite',()=>{assert.equal(a.verifiedReview(r,item),r);assert.throws(()=>a.verifiedReview({...r,sku:'other'},item));});
await ok('Approbation uniquement sur observation valide non approuvee',()=>{assert(a.canApprove(r));assert(!a.canApprove({...r,approved_current_observation:true}));assert(!a.canApprove({...r,candidate_verdict:{sellable:false}}));});
await ok('Autorite refusee sans acces ecriture',async()=>{let calls=0;assert.equal(await a.authority(async()=>{calls++;return {ok:true,json:async()=>({role:'admin',sourcingWrite:false})};},{canOperate:c=>c.sourcingWrite}),null);assert.equal(calls,1);});
await ok('Session revalidee pour acteur sourcing',async()=>{const responses=[{role:'sourcing',sourcingWrite:true},{role:'sourcing',actor:'a'}];assert.deepEqual(await a.authority(async()=>({ok:true,json:async()=>responses.shift()}),{canOperate:c=>c.sourcingWrite}),{role:'sourcing',actor:'a'});});
await ok('Session divergente refusee',async()=>{const responses=[{role:'sourcing',sourcingWrite:true},{role:'admin',actor:'a'}];assert.equal(await a.authority(async()=>({ok:true,json:async()=>responses.shift()}),{canOperate:c=>c.sourcingWrite}),null);});
const base=path.resolve(__dirname,'../..');const read=p=>fs.readFileSync(path.join(base,p),'utf8');
await ok('Contrat de preuve commun aux deux fichiers Sourcing',()=>{const src=read('scripts/v43-front/sourcing-tools.js'),pub=read('public/dashboards/v43/sourcing/sourcing-tools.js');assert.equal(src,pub);assert(src.includes('approved_current_observation: true'));assert(src.includes("'policy.max_age_ms': body.max_age_ms"));assert(src.includes('review_token: body.review_token'));});
await ok('Preuve serveur compare observation exacte et non simple statut',()=>{const s=read('services/sourcing-qualified-continuity-write.js');assert(s.includes('approved_current_observation:latestApproval?.observation_id===obs.observation_id'));assert(s.includes('ORDER BY approved_at DESC,id DESC LIMIT 1'));});
await ok('Panneau ecriture reutilise journal et verrou existants',()=>{const s=read('public/dashboards/v44/bridge/offer-approval.js');assert(s.includes('tools.scopedFetch('));assert(s.includes('tools.mutationJournal('));assert(s.includes('win.navigator.locks'));assert(s.includes('request.recheck('));});
await ok('Actions branchees sur portefeuille existant',()=>{const s=read('public/dashboards/v44/bridge/offer-continuity.js'),b=read('public/dashboards/v44/bridge/r0.js');assert(s.includes('V44QualifiedOfferApproval.mount'));assert(b.includes("loadScript('/dashboards/v44/bridge/offer-approval.js')"));assert(b.includes('V44QualifiedOfferContinuity.mount(root)'));});
console.log('CONTINUITY_APPROVAL_UI_TESTS_PASS='+n);
})().catch(e=>{console.error(e);process.exitCode=1;});
