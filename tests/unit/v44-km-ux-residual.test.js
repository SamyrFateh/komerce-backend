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
 expect(f.relayCustody({...s,market:'CM'})).toContain('Non disponible');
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

test('Relay history uses complete scoped list + cash collections, never per-order detail requests',async()=>{
 const adapter=require('../../scripts/v43-front/relay-adapter');
 const row=i=>({id:'id-'+i,reference:'KM-IT01-HIST'+i,market_code:'KM',relais_nom:'Relais A',status:'collected',payment_status:'paid',relay_ready_units:0,relay_handed_units:2});
 const rows=Array.from({length:101},(_,i)=>row(i));
 const caps={role:'agent_relais',destinations:['relay'],relay:{relais_id:'r1',name:'Relais A',market_code:'KM'},markets:[]};
 const calls=[];
 const fetchJson=async url=>{
  calls.push(url);
  if(url.endsWith('/session/capabilities'))return caps;
  if(url.includes('view=counter'))return {orders:url.endsWith('offset=0')?rows.slice(0,100):[rows[100],{...row(999),relais_nom:'Autre relais',market_code:'CM'}]};
  if(url==='/api/cash/collections')return {collections:[{id:'p1',order_reference:rows[100].reference,amount_kmf:'1000'},{id:'p2',order_reference:'KM-IT01-HIST999',amount_kmf:'2000'}]};
  throw Error('Unexpected read: '+url);
 };
 const state=await adapter.load(fetchJson,null,{operational:true,historyOnly:true});
 expect(calls).toHaveLength(4);
 expect(state._relay.historyOnly).toBe(true);
 expect(state._relay.orders).toHaveLength(101);
 expect(state._relay.orders[100].facts).toMatchObject({total:null,ready:0,handed:2});
 expect(state.v43.cash.map(r=>r.ref)).toEqual([rows[100].reference]);
 expect(state._relay.reads.collections).toBe(true);
 expect(state._relay.kombox.read).toBe(false);
 await expect(adapter.load(fetchJson,null,{historyOnly:true})).rejects.toThrow('historique');
});
test('History snapshot cannot drive writers; next operational tab re-reads in full',()=>{
 const source=read('public/dashboards/v44/bridge/relay.js');
 const boot=read('public/dashboards/v43/relay/relay-boot.js');
 expect(source).toContain("if(state._relay.historyOnly&&name!=='v43-tab'&&name!=='v43-back-client')return");
 expect(source).toContain("if(tab()==='tracking'||state._relay.historyOnly)");
 expect(source).toContain("trackingAccess.load(id)");
 expect(boot).toContain("historyOnly:targetTab==='history'");
 expect(boot).toBe(read('scripts/v43-front/relay-boot.js'));
 expect(read('public/dashboards/v43/relay/relay-adapter.js')).toBe(read('scripts/v43-front/relay-adapter.js'));
});
