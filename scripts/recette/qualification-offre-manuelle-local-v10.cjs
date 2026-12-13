'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');const path=require('node:path');
const {validatePolicy,reviewToken,candidateVerdict,approve,savePolicy}=require('../../services/sourcing-qualified-continuity-write');
const supplier='11111111-1111-4111-8111-111111111111',actor={id:'22222222-2222-4222-8222-222222222222'};
const identity={provider:'local',version:1,payload:{supplier_id:supplier,reference:'L1'}};
const row={id:'sku1',supplier_id:supplier,canonical_unit_id:'unit1',supplier_unit_ref:'L1',supplier_order_identity:identity};
const policy={max_age_ms:3600000,renew_before_ms:600000};
const obs={observation_id:'obs1',observed_at:'2026-12-08T10:00:00Z',principal_ref:'seller1',source_id:'src1',capture_status:'complete',normalized:{supplier_unit_ref:'L1',supplier_order_identity:identity,purchase_price:10,currency:'EUR',stock_available:3}};
const now='2026-12-08T10:10:00Z';
function fixture({observation=obs,p=policy,existing=null,active=true}={}){const calls=[];return {calls,client:{query:async(sql,params)=>{calls.push({sql,params});if(sql.includes('FROM suppliers'))return {rows:active?[{id:supplier}]:[]};if(sql.includes('FROM sourcing_resolution_bindings'))return {rows:observation?[observation]:[]};if(sql.startsWith('SELECT max_age_ms'))return {rows:p?[p]:[]};if(sql.startsWith('SELECT observation_id'))return {rows:existing?[existing]:[]};if(sql.startsWith('INSERT INTO'))return {rows:[]};throw Error('Unexpected SQL '+sql);}}};}
let n=0;async function ok(name,fn){await fn();n++;console.log('[VERT] '+name);}
(async()=>{
await ok('Politique explicite valide',()=>assert.deepEqual(validatePolicy(policy),policy));
await ok('Politique sans duree refusee',()=>assert.throws(()=>validatePolicy({}),{code:'CONTINUITY_POLICY_INVALID'}));
await ok('Politique renouvellement invalide refusee',()=>assert.throws(()=>validatePolicy({...policy,renew_before_ms:policy.max_age_ms}),{code:'CONTINUITY_POLICY_INVALID'}));
await ok('Token lie observation et politique',()=>{assert.notEqual(reviewToken(row,obs,policy),reviewToken(row,{...obs,observation_id:'obs2'},policy));assert.notEqual(reviewToken(row,obs,policy),reviewToken(row,obs,{...policy,max_age_ms:7200000}));});
await ok('Observation fraiche approuvable',()=>assert(candidateVerdict(obs,policy,now).sellable));
await ok('Observation expiree non approuvable',()=>assert.equal(candidateVerdict(obs,policy,'2026-12-08T11:00:00Z').sellable,false));
await ok('Approbation rattache preuve et acteur',async()=>{const f=fixture();assert.deepEqual(await approve(f.client,row,{review_token:reviewToken(row,obs,policy),purchase_price:999},actor,now),{approved:true,reused:false});const insert=f.calls.find(c=>c.sql.startsWith('INSERT INTO'));assert.deepEqual(insert.params,[row.id,supplier,row.canonical_unit_id,obs.observation_id,actor.id]);});
await ok('Rejeu sans doublon',async()=>{const f=fixture({existing:{observation_id:obs.observation_id}});assert((await approve(f.client,row,{review_token:reviewToken(row,obs,policy)},actor,now)).reused);assert(!f.calls.some(c=>c.sql.startsWith('INSERT INTO')));});
await ok('Observation changee impose nouvelle revue',async()=>{const f=fixture({observation:{...obs,observation_id:'obs2'}});await assert.rejects(approve(f.client,row,{review_token:reviewToken(row,obs,policy)},actor,now),{code:'CONTINUITY_REVIEW_CHANGED'});assert(!f.calls.some(c=>c.sql.startsWith('INSERT INTO')));});
await ok('Fournisseur inactif refuse',async()=>{const f=fixture({active:false});await assert.rejects(savePolicy(f.client,row,policy,actor),{code:'CONTINUITY_SUPPLIER_INACTIVE'});});
await ok('Acteur absent refuse sans SQL',async()=>{const f=fixture();await assert.rejects(approve(f.client,row,{},null,now),{code:'CONTINUITY_ACTOR_REQUIRED'});assert.equal(f.calls.length,0);});
await ok('Politique liee au fournisseur et acteur',async()=>{const f=fixture();await savePolicy(f.client,row,policy,actor);assert.deepEqual(f.calls.at(-1).params,[supplier,policy.max_age_ms,policy.renew_before_ms,actor.id]);});
await ok('API sous autorite sourcing existante',()=>{const s=fs.readFileSync(path.resolve(__dirname,'../../routes/admin-sourcing-workspace.js'),'utf8');assert(s.indexOf('router.use(...guard')<s.indexOf("router.get('/offer-continuity/"));assert(s.includes('actor:req.user'));assert(s.includes("action:'approve'"));});
console.log('CONTINUITY_APPROVAL_TESTS_PASS='+n);
})().catch(e=>{console.error(e);process.exitCode=1;});
