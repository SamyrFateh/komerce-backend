'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {desired,sweep,run}=require('../../services/sourcing-qualified-continuity-alerts');
const {syncContinuityAlert}=require('../../utils/alerts');
const base={product_ref:'KPR-A',sku:'A',supplier_name:'A',state:'RENEW',reason:'RENEW',expires_at:'2026-12-09T00:00:00Z',sellable:true,alert:true};
let n=0;async function ok(t,f){await f();n++;console.log('[VERT] '+t);}
const scope='local_whatsapp_sourcing_offers';
const client={query:async(sql)=>({rows:sql.includes('pg_try')?[{locked:true}]:[{id:'sku-id'}]})};
(async()=>{
await ok('Offre valide sans alerte',()=>assert.equal(desired({...base,alert:false}),null));
await ok('Alerte preventive et suspension distingues',()=>{assert.equal(desired(base).severity,'medium');assert.equal(desired({...base,sellable:false}).severity,'high');});
await ok('Verdict incomplet refuse',()=>assert.throws(()=>desired({sellable:true}),/VERDICT_INVALID/));
await ok('Creation via boundary canonique',async()=>{let calls=0;const r=await syncContinuityAlert({query:async()=>({rows:[]})},{entityId:'id',type:'supplier_offer_continuity',desired:desired(base),create:async(q,a)=>{calls++;assert.equal(a.entityType,'product_sku');assert.equal(a.entityId,'id');}});assert.equal(r,'created');assert.equal(calls,1);});
await ok('Rejeu sans doublon',async()=>{let calls=0;const r=await syncContinuityAlert({query:async()=>{calls++;return {rows:[{id:'a',...desired(base)}]};}},{entityId:'id',type:'supplier_offer_continuity',desired:desired(base)});assert.equal(r,'unchanged');assert.equal(calls,1);});
await ok('Aggravation actualise alerte ouverte',async()=>{const sqls=[];const r=await syncContinuityAlert({query:async(sql,p)=>{sqls.push([sql,p]);return {rows:[{id:'a',...desired(base)}]};}},{entityId:'id',type:'supplier_offer_continuity',desired:desired({...base,sellable:false})});assert.equal(r,'updated');assert.equal(sqls[1][1][1],'high');});
await ok('Revalidation cloture uniquement alertes scopees',async()=>{const sqls=[];const r=await syncContinuityAlert({query:async(sql,p)=>{sqls.push([sql,p]);return {rows:[{id:'a'}]};}},{entityId:'id',type:'supplier_offer_continuity',desired:null});assert.equal(r,'resolved');assert.deepEqual(sqls[1][1],[['a']]);});
await ok('Passage concurrent ignore sans lecture',async()=>{const r=await sweep({query:async()=>({rows:[{locked:false}]})},{page:async()=>{throw Error('unexpected');}});assert.equal(r.status,'already_running');});
await ok('Pages parcourues et horloge commune',async()=>{let calls=0;const now='2026-12-08T22:00:00Z';const r=await sweep(client,{now,page:async(c,q,o)=>{assert.equal(o.now,now);calls++;if(calls===1)return{scope,items:[base],next_cursor:{after_product_ref:'KPR-A',after_sku:'A'}};assert.equal(q.after_sku,'A');return{scope,items:[base],next_cursor:null};},sync:async()=> 'created'});assert.equal(r.scanned,2);assert.equal(r.created,2);});
await ok('Plafond de parcours ne produit pas de faux succes',async()=>assert.rejects(sweep(client,{maxPages:1,page:async()=>({scope,items:[],next_cursor:{after_sku:'A'}})}),/PAGE_CAP_REACHED/));
await ok('Erreur SQL propagee et transaction annulee',async()=>{const sqls=[];const c={query:async(s)=>{sqls.push(s);if(s.includes('pg_try'))throw Error('DB');return {rows:[]};},release:()=>sqls.push('release')};await assert.rejects(run({getClient:async()=>c}),/DB/);assert.deepEqual(sqls.slice(-2),['ROLLBACK','release']);});
await ok('Cron existant seulement et interrupteur conserve',()=>{const s=fs.readFileSync(path.resolve(__dirname,'../sourcing-source-autopilot.js'),'utf8');assert(s.includes("outcome.task.kind === 'autopilot' && outcome.result.status !== 'disabled'"));assert(s.includes("require('../services/sourcing-qualified-continuity-alerts').run(db)"));});
console.log('CONTINUITY_ALERTS_TESTS_PASS='+n);
})().catch(e=>{console.error(e);process.exitCode=1;});
