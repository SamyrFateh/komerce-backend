const test=require('node:test');
const assert=require('node:assert/strict');
const {forecast}=require('../../services/economic-cost-forecast');
const f=(nature,raw,perimeter='DIRECT',currency='EUR',digits=2)=>forecast(raw,{economic_nature:nature,allocation_perimeter:perimeter},currency,digits);
test('fixe mensualisé et quote-part',()=>{
 assert.equal(f('FIXED',{fixedAmount:'1200',frequency:'YEAR',sharePercent:'50'},'MUTUALIZED').amountNative,'50.00');
 assert.equal(f('FIXED',{fixedAmount:'1',frequency:'QUARTER',sharePercent:'100'}).amountNative,'0.33');
});
test('variable en volume, montant, et pourcentage',()=>{
 for(const basis of ['KG','UNIT','ORDER'])assert.equal(f('VARIABLE',{variableRate:'2.5',variableBasis:basis,volume:'12',sharePercent:'100'}).amountNative,'30.00');
 assert.equal(f('VARIABLE',{variableRate:'125.25',variableBasis:'AMOUNT',sharePercent:'100'}).amountNative,'125.25');
 assert.equal(f('VARIABLE',{variableRate:'7.5',variableBasis:'PERCENT',volume:'1000',sharePercent:'100'}).amountNative,'75.00');
});
test('mixte, devise sans décimales et arrondi pair',()=>{
 assert.equal(f('MIXED',{fixedAmount:'1200',frequency:'YEAR',variableRate:'5',variableBasis:'PERCENT',volume:'1000',sharePercent:'50'},'MUTUALIZED').amountNative,'75.00');
 assert.equal(f('VARIABLE',{variableRate:'12.5',variableBasis:'AMOUNT',sharePercent:'100'},'DIRECT','KMF',0).amountNative,'12');
 assert.equal(f('VARIABLE',{variableRate:'13.5',variableBasis:'AMOUNT',sharePercent:'100'},'DIRECT','KMF',0).amountNative,'14');
});
test('refuse hypothèses incorrectes et laisse une prévision absente inconnue',()=>{
 const raw={fixedAmount:'100',frequency:'MONTH',sharePercent:'100'};
 for(const patch of [{fixedAmount:'-1'},{frequency:'__proto__'},{sharePercent:'101'},{sharePercent:'20'}])assert.throws(()=>f('FIXED',{...raw,...patch}));
 assert.throws(()=>f('VARIABLE',{variableRate:'101',variableBasis:'PERCENT',volume:'100',sharePercent:'100'}));
 assert.equal(f('FIXED',null),null);
});
test('révision conserve un budget autorisé distinct de la prévision',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
 const id='11111111-1111-4111-8111-111111111111';
 const calls=[];
 const client={async query(sql,args){calls.push([sql,args]);
  if(sql.startsWith('SELECT p.id'))return {rows:[{id,economic_nature:'FIXED',allocation_perimeter:'DIRECT'}]};
  if(sql.startsWith('SELECT now()'))return {rows:[{as_of:new Date()}]};
  if(sql.startsWith('INSERT INTO'))return {rows:[{forecast:JSON.parse(args[12]),amount_native:args[5]}]};
  return {rows:[]};
 },release(){}};
 const mod={exports:{}};
 const deps={'../db':{getClient:async()=>client},'./fx-authority':{MINOR_UNITS:{EUR:2},convert:async()=>({amount_text:'150.00',legs:[]})},'./economic-cost-write-authority':{classifyActor:async()=>true,check:async()=>true},'./economic-cost-forecast':{forecast},'node:util':require('node:util')};
 const src=fs.readFileSync(path.join(__dirname,'../../services/economic-cost-budget-service.js'),'utf8');
 vm.runInNewContext('(function(require,module,exports){'+src+'\n})')(p=>deps[p],mod,mod.exports);
 const result=await mod.exports.reviseBudget({id},{postId:id,marketCode:null,periodStart:'2026-12-01',expectedRevision:0,currency:'EUR',amountNative:'150',reason:'Budget validé',requestKey:'forecast-test-1',forecast:{fixedAmount:'1200',frequency:'YEAR',sharePercent:'100'}});
 assert.equal(result.revision.amount_native,'150.0000');
 assert.equal(result.revision.forecast.amountNative,'100.00');
 assert.ok(calls.some(([s])=>s==='COMMIT'));
 assert.equal(calls.filter(([s])=>s.startsWith('INSERT')).length,1);
});
