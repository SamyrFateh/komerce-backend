const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const id='11111111-1111-4111-8111-111111111111';
function fixture(label){
 const calls=[],audits=[];
 const client={async query(sql,args){calls.push([sql,args]);
  if(sql.startsWith('SELECT c.id,c.label')||sql.startsWith('SELECT p.id,p.label'))return {rows:label?[{id,label}]:[]};
  if(sql.startsWith('UPDATE economic_cost_'))return {rows:[{id,label:args[1]}]};
  return {rows:[]};
 },release(){calls.push(['release']);}};
 const module={exports:{}};
 const deps={'../db':{getClient:async()=>client},'./economic-cost-write-authority':{classifyActor:async()=>false,check:async()=>true},
 './market-structure-charge-reference':{},'./market-delegation-service':{audit:async(c,a)=>audits.push(a)}};
 const src=fs.readFileSync(path.join(__dirname,'../../services/economic-cost-reference-service.js'),'utf8');
 vm.runInNewContext('(function(require,module,exports){'+src+'\n})')(p=>{if(!(p in deps))throw Error(p);return deps[p];},module,module.exports);
 return {api:module.exports,calls,audits};
}
const input={marketCode:null,kind:'CENTER',id,expectedLabel:'Fret',label:'Transport',reason:'Libellé clarifié'};
test('renommage conserve identité et trace la modification',async()=>{
 const f=fixture('Fret');const result=await f.api.renameCostReference({id},input);
 assert.equal(result.outcome,'updated');assert.equal(f.audits[0].before.label,'Fret');
 assert.ok(f.calls.some(([s])=>s==='COMMIT'));assert.equal(f.calls.at(-1)[0],'release');
});
test('conflit de libellé et périmètre absent refusés',async()=>{
 for(const label of ['Autre',null]){
  const f=fixture(label);
  await assert.rejects(f.api.renameCostReference({id},input));
  assert.ok(f.calls.some(([s])=>s==='ROLLBACK'));assert.equal(f.audits.length,0);
 }
});
test('rejeu sans nouvelle écriture et validation des entrées',async()=>{
 const f=fixture('Transport');assert.equal((await f.api.renameCostReference({id},input)).outcome,'replayed');
 assert.equal(f.audits.length,0);
 for(const change of [{kind:'DELETE'},{id:'bad'},{reason:'x'},{marketCode:'bad'}])assert.throws(()=>f.api.parseReferenceLabel({...input,...change}));
});
