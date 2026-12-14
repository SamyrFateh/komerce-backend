/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.resolve(__dirname,'../../',p),'utf8');
test('pilot KMF display removes only insignificant trailing zeros',()=>{
 const window={V43PilotReader:{fmt:(v,u)=>v+' '+u,utc:v=>v}};
 vm.runInNewContext(read('public/dashboards/v43/pilot/pilot-views.js'),{window});
 const s={role:'admin',market:'KM',period:'30 jours',scope:{name:'Comores',currency:'KMF'},caps:{destinations:[]},kpis:{}};
 const E={metric:k=>({alerts:'3',delays:'1',paid:'9 970,0000 KMF',cash:'9 970,1200 KMF',result:'1,0000 EUR'})[k],kpiFreshness:()=>'',resultSub:()=>'',closureTitle:()=>'',closureNote:()=>''};
 const h=window.V43PilotViews.direction(s,E);
 expect(h).toContain('9 970 KMF');expect(h).toContain('9 970,12 KMF');
 expect(h).not.toContain('9 970,0000 KMF');expect(h).toContain('1,0000 EUR');
});
test('relay cash shows only projected session amounts and retains movement evidence',()=>{
 const window={parent:{},location:{search:'?v44_shell=1'},V43Components:{FINANCE_TABS:[],panel:(title,body)=>'<section><h2>'+title+'</h2>'+body+'</section>'}};
 vm.runInNewContext(read('public/dashboards/v43/finance/finance-views.js'),{window,URLSearchParams,Intl});
 const f=window.V43FinanceViews;
 const s={role:'agent_relais',market:'KM',workspace:{market:'KM',relayScoped:true,summary:{held:{amount:'45000',currency:'KMF'}},transfers:[{ref:'KDP-000009',status:'CLOSED',at:'2026-12-14',amount:{amount:'5990',currency:'KMF'},received:{amount:'5990',currency:'KMF'},proof:'<proof>',from:'Agent',to:'Collecteur'}]}};
 const h=f.relayCustody(s);
 expect(h).toContain('Solde de ma session');expect(h).toContain('KDP-000009');
 expect(h).toContain('Réception finale contrôlée');expect(h).toContain('&lt;proof&gt;');expect(h).not.toContain('<proof>');
 expect(h).toContain('Périmètre et limites de lecture');
 expect(f.relayCustody({...s,market:'CM'})).toContain('Non projeté');
 expect(f.relayCustody({...s,workspace:{...s.workspace,relayScoped:false}})).not.toContain('KDP-000009');
});

test('Finance and Relay document reload preserves only authorized navigation intent',()=>{
 const source=read('public/dashboards/v44/bridge/r0.js');
 const start=source.indexOf('    function syncDashboardEntry()'),end=source.indexOf('    function projectSessionData()',start);
 const run=new Function('page','market','period','record','destinations','hubHandover','location','history','URLSearchParams',source.slice(start,end)+'\nsyncDashboardEntry();');
 for(const [page,hash,record,allowed,handover,expected] of [
  ['cash','',null,true,false,'/admin#page=cash&market=KM&period=30'],
  ['relay','',null,true,false,'/admin#page=relay&market=KM&period=30'],
  ['cash','#cash',null,true,false,null],['relay','',{},true,false,null],
  ['cash','',null,false,false,null],['shipping','#shipment=ABC',null,true,true,null]
 ]){
  const calls=[];run(page,'KM','30 jours',record,allowed?[page]:[],handover,{hash,pathname:'/admin',search:''},{replaceState:(_,__,url)=>calls.push(url)},URLSearchParams);
  expect(calls).toEqual(expected?[expected]:[]);
 }
});
