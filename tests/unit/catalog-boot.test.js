'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'../..',p),'utf8');
const source=read('public/dashboards/v43/catalog/catalog-boot.js');
const caps=['pricing.decide','pricing.activate','catalog.expose'];
async function mount(held,current=1,market='KM',existing=false){
 const details={isConnected:true,querySelector:()=>existing?{}:null,append:jest.fn()};
 const others={innerHTML:'catalog',querySelector:()=>details};
 const document={createElement:()=>({setAttribute:jest.fn(),addEventListener:jest.fn()})};
 const start=source.indexOf('  async function appendPriceEntry('),end=source.indexOf('  async function openPricing()',start);
 const fn=new Function('scope','generation','others','fetchJson','document','openPricing',source.slice(start,end)+';return appendPriceEntry;')('KM',1,others,async()=>({markets:[{market_code:'KM',capabilities:held}]}),document,()=>{});
 await fn(current,market);return details.append;
}
test('entrée prix restaurée seulement pour acteur capable et contexte courant',async()=>{
 expect(await mount(caps)).toHaveBeenCalledTimes(1);
 expect(await mount(caps.slice(0,2))).not.toHaveBeenCalled();
 expect(await mount(caps,2)).not.toHaveBeenCalled();
 expect(await mount(caps,1,'CM')).not.toHaveBeenCalled();
 expect(await mount(caps,1,'KM',true)).not.toHaveBeenCalled();
});
