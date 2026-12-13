'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {listPage,parsePage}=require('../../services/sourcing-qualified-continuity-worklist');
const rows=[{product_ref:'KPR-A',sku:'A',supplier_name:'A'},{product_ref:'KPR-B',sku:'B',supplier_name:'B'},{product_ref:'KPR-C',sku:'C',supplier_name:'A'}];
const client={query:async()=>({rows})};
let n=0;async function ok(name,f){await f();console.log('[VERT] '+name);n++;}
(async()=>{
await ok('Pagination bornee',()=>{assert.equal(parsePage({}).limit,25);assert.throws(()=>parsePage({limit:51}),{code:'CONTINUITY_PAGE_LIMIT_INVALID'});});
await ok('Curseur incomplet refuse',()=>assert.throws(()=>parsePage({after_sku:'A'}),{code:'CONTINUITY_PAGE_CURSOR_INVALID'}));
await ok('Page et curseur sans identifiants internes',async()=>{const r=await listPage(client,{limit:2},{inspectFn:async()=>({state:'VALID',sellable:true,alert:false})});assert.equal(r.items.length,2);assert.deepEqual(r.next_cursor,{after_product_ref:'KPR-B',after_sku:'B'});assert.equal(r.summary_scope,'page_only');});
await ok('Alertes et suspensions distinguees',async()=>{const r=await listPage(client,{limit:3},{inspectFn:async(c,row)=>row.sku==='A'?{state:'VALID',sellable:true,alert:false}:row.sku==='B'?{state:'RENEW',sellable:true,alert:true}:{state:'SUSPENDED',sellable:false,alert:true}});assert.deepEqual(r.summary,{total:3,alerts:2,suspended:1});assert.equal(r.next_cursor,null);});
await ok('Refus metier visible dans liste',async()=>{const r=await listPage(client,{limit:1},{inspectFn:async()=>{throw Object.assign(Error('no'),{status:409,code:'CONTINUITY_MANUAL_IDENTITY_REQUIRED'});}});assert.equal(r.items[0].reason,'CONTINUITY_MANUAL_IDENTITY_REQUIRED');assert.equal(r.items[0].sellable,false);});
await ok('Erreur SQL non masquee',async()=>assert.rejects(listPage(client,{limit:1},{inspectFn:async()=>{throw Object.assign(Error('SQL'),{code:'42703'});}}),{code:'42703'}));
await ok('Parametres SQL et lecture uniquement',async()=>{await listPage({query:async(sql,params)=>{assert.match(sql,/^SELECT /);assert.deepEqual(params,['KPR-A','A',3]);return{rows:[]};}},{after_product_ref:'KPR-A',after_sku:'A',limit:2});});
await ok('Liste sous habilitation Sourcing',()=>{const s=fs.readFileSync(path.resolve(__dirname,'../../routes/admin-sourcing-workspace.js'),'utf8');assert(s.indexOf('router.use(...guard')<s.indexOf("router.get('/offer-continuity'"));assert(s.includes('offerContinuityWorklist.list(req.query)'));});
console.log('CONTINUITY_WORKLIST_TESTS_PASS='+n);
})().catch(e=>{console.error(e);process.exitCode=1;});
