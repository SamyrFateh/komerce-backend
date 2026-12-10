'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'../..',p),'utf8');
const source=read('public/dashboards/v43/relay/relay-boot.js');
function gesture({proof=true,note='preuve',ref='CMD1',tab='tri',active=false}={}){
 const rows=[{id:'o1',ref:'CMD1'}];
 const state={_relay:{marketCodes:['KM'],workspace:{markets:{KM:{localReceiptPending:rows}}}}};
 const writer={receiveLocalOrder:jest.fn((id,note)=>({id,note}))};
 const start=source.indexOf("      'relay-local-receipt':"),end=source.indexOf("      'relay-finish':",start);
 const fn=new Function('state','currentTab','SES','W0','return ({'+source.slice(start,end)+'})["relay-local-receipt"];')(state,()=>tab,{active:()=>active},()=>writer);
 const card={dataset:{v44LocalReceipt:ref},querySelector:s=>s==='[data-local-proof]'?{checked:proof}:{value:note}};
 return {run:()=>fn({},ref,{closest:()=>card}),rows,writer,state};
}
test('réception locale : attestation, référence et relecture obligatoire',()=>{
 const x=gesture();const g=x.run();
 expect(g.req).toEqual({id:'o1',note:'preuve'});expect(g.verify()).toBe(false);
 x.rows.length=0;expect(g.verify()).toBe(true);
 x.state._relay.workspace.markets.KM.localReceiptPending=null;expect(g.verify()).toBe(false);
});
test.each([{proof:false},{note:''},{note:'a'.repeat(501)},{ref:'HORS'},{tab:'cash'},{active:true}])('refus avant mutation %j',opts=>{
 const x=gesture(opts);expect(x.run).toThrow();expect(x.writer.receiveLocalOrder).not.toHaveBeenCalled();
});
