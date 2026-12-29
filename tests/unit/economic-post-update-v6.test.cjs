const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const id='11111111-1111-4111-8111-111111111111';
const family='22222222-2222-4222-8222-222222222222';
const market='33333333-3333-4333-8333-333333333333';
const actor={id};
const post={id,center_id:id,family_id:family,code:'FRET',label:'Fret',economic_nature:'VARIABLE',allocation_perimeter:'DIRECT',allocation_basis:'kg',resource_id:null,structure_charge_id:null};
const input={id,marketCode:'KM',familyId:family,code:'FRET',label:'Transport',economicNature:'VARIABLE',allocationPerimeter:'DIRECT',allocationBasis:'kg',source:'CANONICAL_SOURCE',reason:'Motif valide',expectedLabel:'Fret',expectedNature:'VARIABLE',expectedPerimeter:'DIRECT',expectedBasis:'kg',expectedResourceId:null};
function fixture({used=false,missing=false,denied=false}={}){
 const calls=[],audits=[];
 const client={async query(sql,args){calls.push([sql,args]);
  if(sql.startsWith('SELECT id FROM markets'))return {rows:[{id:market}]};
  if(sql.startsWith('SELECT p.*')){assert.deepEqual(Array.from(args),[id,market]);return {rows:missing?[]:[post]};}
  if(sql.startsWith('SELECT EXISTS'))return {rows:[{used}]};
  if(sql.startsWith('UPDATE economic_cost_posts'))return {rows:[{...post,label:args[1]}]};
  return {rows:[]};
 },release(){calls.push(['release']);}};
 const module={exports:{}};
 const deps={'../db':{getClient:async()=>client},'./economic-cost-write-authority':{classifyActor:async()=>false,check:async()=>{if(denied)throw Error('forbidden');}},'./market-structure-charge-reference':{},'./market-delegation-service':{audit:async(c,a)=>audits.push(a)}};
 const src=fs.readFileSync(path.join(__dirname,'../../services/economic-cost-reference-service.js'),'utf8');
 vm.runInNewContext('(function(require,module,exports){'+src+'\n})')(p=>{if(!(p in deps))throw Error(p);return deps[p];},module,module.exports);
 return {api:module.exports,calls,audits};
}
test('modification d’un poste sans fait financier',async()=>{
 const f=fixture();assert.equal((await f.api.updateCostPost(actor,input)).post.label,'Transport');
 assert.equal(f.audits.length,1);assert.ok(f.calls.some(([s])=>s==='COMMIT'));
});
test('poste déjà utilisé ou version obsolète refusés',async()=>{
 for(const [options,body] of [[{used:true},input],[{}, {...input,expectedLabel:'Ancien'}]]){
  const f=fixture(options);await assert.rejects(f.api.updateCostPost(actor,body));
  assert.equal(f.audits.length,0);assert.ok(f.calls.some(([s])=>s==='ROLLBACK'));
  assert.ok(!f.calls.some(([s])=>s.startsWith('UPDATE ')));
 }
});
test('refus de périmètre et d’habilitation sans écriture',async()=>{
 for(const options of [{missing:true},{denied:true}]){
  const f=fixture(options);await assert.rejects(f.api.updateCostPost(actor,input));
  assert.equal(f.audits.length,0);assert.ok(f.calls.some(([s])=>s==='ROLLBACK'));
  assert.ok(!f.calls.some(([s])=>s.startsWith('UPDATE ')));
 }
});
