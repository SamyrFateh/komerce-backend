const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const id='11111111-1111-4111-8111-111111111111',target='22222222-2222-4222-8222-222222222222',family='33333333-3333-4333-8333-333333333333',postId='44444444-4444-4444-8444-444444444444';
const input={marketCode:null,kind:'CENTER',id,targetCenterId:target,reason:'Organisation du centre'};
function fixture({used=false,linked=false,pending=false,foreign=false,denied=false,canonical=false}={}){
 const calls=[],audits=[];
 const post={id:postId,center_id:id,center_code:'CUSTOM_A',family_code:'F',family_id:family,code:'CUSTOM_POST',label:'Ligne',structure_charge_id:linked?postId:null,has_financial:used,pending,archived_at:null};
 const client={async query(sql,args){calls.push([sql,args]);
  if(sql.startsWith('SELECT * FROM economic_cost_centers WHERE id=ANY'))return {rows:[{id,code:canonical?'LOG':'CUSTOM_A',label:'Source'},...(foreign?[]:[{id:target,code:'CUSTOM_B',label:'Destination'}])]};
  if(sql.startsWith('SELECT p.*,c.code'))return {rows:foreign?[]:[post]};
  if(sql.startsWith('SELECT p.*,EXISTS'))return {rows:[post]};
  if(sql.startsWith('SELECT EXISTS'))return {rows:[{pending}]};
  if(sql.startsWith('SELECT id,code,label FROM economic_cost_families'))return {rows:[{id:family,code:'F',label:'Famille'}]};
  if(sql.startsWith('SELECT id,label FROM economic_cost_families'))return {rows:[{id:target,label:'Famille'}]};
  if(sql.startsWith('UPDATE economic_cost_centers'))return {rows:[{id,archived_at:'now',successor_center_id:target}]};
  if(sql.startsWith('UPDATE economic_cost_posts SET archived_at'))return {rows:[{id:postId,archived_at:'now'}]};
  return {rows:[]};
 },release(){}};
 const mod={exports:{}};
 const deps={'../db':{getClient:async()=>client},'./economic-cost-write-authority':{classifyActor:async()=>true,check:async()=>{if(denied)throw Error('forbidden');}},'./market-structure-charge-reference':{},'./market-delegation-service':{audit:async(c,a)=>audits.push(a)}};
 const src=fs.readFileSync(path.join(__dirname,'../../services/economic-cost-reference-service.js'),'utf8');
 vm.runInNewContext('(function(require,module,exports){'+src+'\n})')(p=>deps[p],mod,mod.exports);
 return {api:mod.exports,calls,audits};
}
test('transfert libre: identité du poste et trace conservées',async()=>{
 const f=fixture();assert.equal((await f.api.changeCostReferenceLifecycle({id},input)).moved,1);
 const move=f.calls.find(([sql])=>sql.startsWith('UPDATE economic_cost_posts SET center_id'));
 assert.deepEqual(Array.from(move[1]),[postId,target,target,null]);
 assert.equal(f.audits[0].after.movedPostIds[0],postId);
 assert.ok(f.calls.some(([s])=>s==='COMMIT'));
});
test('refus transfert déjà utilisé, source liée, engagement, centre étranger, droits',async()=>{
 for(const option of ['used','linked','pending','foreign','denied','canonical']){
  const f=fixture({[option]:true});
  await assert.rejects(f.api.changeCostReferenceLifecycle({id},input));
  assert.ok(f.calls.some(([s])=>s==='ROLLBACK'));
  assert.ok(!f.calls.some(([s])=>s.startsWith('UPDATE ')||s.startsWith('INSERT ')));
 }
});
test('archivage poste utilisé sans engagement ouvert: aucune mutation financière',async()=>{
 const f=fixture({used:true});const result=await f.api.changeCostReferenceLifecycle({id},{...input,kind:'POST',id:postId,targetCenterId:null});
 assert.equal(result.reference.archived_at,'now');
 assert.equal(f.calls.filter(([s])=>s.startsWith('UPDATE ')).length,1);
 assert.ok(f.calls.some(([s])=>s==='COMMIT'));
});
test('archivage centre historique conserve les postes et refuse les sources actives',async()=>{
 const f=fixture({used:true});await f.api.changeCostReferenceLifecycle({id},{...input,targetCenterId:null});
 assert.ok(f.calls.some(([s])=>s.startsWith('UPDATE economic_cost_posts SET archived_at')));
 assert.ok(!f.calls.some(([s])=>s.startsWith('DELETE ')||s.startsWith('UPDATE economic_cost_posts SET center_id')));
 const linked=fixture({linked:true});await assert.rejects(linked.api.changeCostReferenceLifecycle({id},{...input,targetCenterId:null}));
});
