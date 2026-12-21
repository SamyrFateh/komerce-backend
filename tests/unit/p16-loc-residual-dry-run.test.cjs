'use strict';
// Offline rehearsal: run the existing UI contract against intercepted, in-memory
// responses. No browser, database, network, or permanent checkpoint is written.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../..'),src=p=>fs.readFileSync(path.join(root,p),'utf8');
const W=require('../../public/dashboards/v43/relay/relay-writer.js');
const {allowedTransition}=require('../../scripts/recette/local/orchestrator/loc-native.cjs');
const {canResume}=require('../../scripts/recette/local/orchestrator/native-checkpoint.cjs');
const prefix='P16.4-LOC.KM.',ref='KM-IT01-ABCD100',id='11111111-1111-4111-8111-111111111111',sid='22222222-2222-4222-8222-222222222222',rid='33333333-3333-4333-8333-333333333333',item='44444444-4444-4444-8444-444444444444';
const bridge=src('public/dashboards/v44/bridge/relay.js'),driver=src('scripts/recette/local/orchestrator/loc-native.cjs');
const clone=x=>JSON.parse(JSON.stringify(x));
const response=(body={})=>({ok:true,status:200,json:async()=>body});
function check(kind,role,url,opts,body){
 a.equal(allowedTransition(prefix+kind,role,opts.method,url),true);
 a.equal(allowedTransition(prefix+kind,'market_operator',opts.method,url),false);
 a.deepEqual(typeof opts.body==='string'?JSON.parse(opts.body):clone(opts.body),body);
}
function section(s,start,end){const i=s.indexOf(start),j=s.indexOf(end,i+start.length);a.ok(i>=0&&j>i,'Native source contract changed: '+start);return s.slice(i,j);}
test('DRY cash: native lease refuses unclaimed action; claim, header, cash, release in memory',async()=>{
 const code=section(bridge,'const orderLeaseToken=','    setInterval(');
 const calls=[];let lease=null;
 const sandbox={crypto:{randomUUID:()=>sid},Headers,fetch:async(url,opts)=>{
  const op=opts.body?JSON.parse(opts.body).operation:'read';calls.push(op);
  a.equal(url,'/api/relay/task-leases/relay_cash/'+ref);a.equal(opts.headers['X-Hub-Task-Session'],sid);
  if(op==='claim')lease={mine:true,expires_at:new Date(Date.now()+60000).toISOString()};
  if(op==='release')lease=null;return response({lease});
 }};
 const ctx=vm.createContext(sandbox);
 const api=vm.runInContext(code+'\n({orderViews,refreshOrder,orderLeaseSend,orderOwn})',ctx);
 const el=()=>({dataset:{},disabled:false,hasAttribute:()=>false});
 const v={kind:'relay_cash',ref,known:true,row:null,bar:{...el(),isConnected:true},status:el(),claim:el(),release:el(),controls:()=>[],renewed:0};api.orderViews.add(v);
 const req=W.confirmCash('KM',ref),send=async(url,opts)=>{calls.push('cash');a.equal(opts.headers.get('X-Hub-Task-Session'),sid);check('LOC_CASH','agent_relais',url,opts,{});return response();};
 const perform=()=>W.run((u,o)=>api.orderLeaseSend('relay_cash',ref,send,u,o),req);
 a.equal((await perform()).ok,false);a.deepEqual(calls,[]);
 await api.refreshOrder(v,'claim');a.ok(api.orderOwn(v));
 a.equal((await perform()).ok,true);a.deepEqual(calls.slice(0,4),['claim','read','cash','release']);
});
test('DRY relay receipt then withdrawal open, article scan, handoff: native request contracts',async()=>{
 const note='SIMULATED-LOCAL-P16-'+ref,credential='ABCD2345',article='ARTICLE:KM-IT01-ABCD101';
 for(const [kind,req,body] of [
  ['LOC_DELIVER',W.receiveLocalOrder(id,note),{physical_received:true,note}],
  ['LOC_OPEN',W.sessionOpen({credential}),{credential}],
  ['LOC_SCAN',W.sessionScan(sid,{code:article}),{code:article}],
  ['LOC_HANDOFF',W.sessionConfirm(sid),{}]
 ]){let n=0;const r=await W.run(async(url,opts)=>{n++;check(kind,'agent_relais',url,opts,body);return response();},req);a.equal(r.ok,true);a.equal(n,1);}
});
test('DRY client credential: real withdrawal renderer invokes exact native request once',async()=>{
 const E=()=>({children:[],listeners:{},append(...x){this.children.push(...x)},setAttribute(){},addEventListener(k,f){this.listeners[k]=f}});
 const s=src('public/boutique/js/b-withdrawals.js').replace(/^import .*;$/m,'').replace('export async function','async function');
 let calls=0;const box=E();box.querySelector=()=>null;box.prepend=x=>box.children.unshift(x);
 const render=vm.runInNewContext(s+'\nrenderWithdrawals',{document:{createElement:E},apiGet:async u=>{a.equal(u,'/api/pickup/client-session/relays');return {relays:[{relais_id:rid,available:1,orders:1}]}},apiPost:async(u,b,o)=>{calls++;check('LOC_CREDENTIAL','client',u,{method:'POST',body:b},{relais_id:rid});a.equal(o.retries,0);return {code:'ABCD2345',qr_data_url:'mock'};}});
 await render(box);const button=box.children[0].children[1].children.find(x=>x.className==='k-withdrawal-action');await button.listeners.click();a.equal(calls,1);
});
test('DRY return and intake: execute native handlers with isolated in-memory form data',async()=>{
 const s=src('public/dashboards/canonical/js/operations-workspace.js'),calls=[];
 const field=value=>({value,disabled:false}),form=()=>({hidden:false});
 const ctx=vm.createContext({create:field(''),product:field(item),qty:field('1'),reason:field('defective'),note:field(''),order:{reference:ref},items:[{id:item,remaining_returnable:1}],selection:form(),result:{},intakeSubmit:field(''),intakeRequest:field(rid),intakeNote:field('SIMULATED-LOCAL-SAV '+ref),intakeCondition:field('opened'),intakeZone:field('A'),intake:form(),context:{fetch:()=>{throw Error('network forbidden')}},jsonRequest:async(_,u,o)=>{calls.push(u);if(u.endsWith('/intake'))check('LOC_INTAKE','agent_relais',u,o,{request_id:rid,condition_code:'opened',storage_zone:'A',observation:'SIMULATED-LOCAL-SAV '+ref});else check('LOC_RETURN','agent_relais',u,o,{order_reference:ref,order_item_id:item,quantity:1,reason:'defective',note:''});return {};},loadRequests:async()=>{}});
 const extract=(start)=>section(s,start,'\n    };')+'\n    };';
 const run=vm.runInContext(extract('const runCreate = async event =>')+'\n'+extract('const runIntake = async event =>')+'\n({runCreate,runIntake})',ctx);
 await run.runCreate({preventDefault(){}});await run.runIntake({preventDefault(){}});
 a.deepEqual(calls,['/api/relay/returns','/api/relay/returns/intake']);
});
test('DRY wallet: genuine decision handler, cancellation sends nothing, confirmation sends exact wallet body',async()=>{
 const elements=new Map(),$=k=>{if(!elements.has(k))elements.set(k,{value:'',listeners:{},addEventListener(n,f){this.listeners[n]=f}});return elements.get(k)};
 const events=[];let allow=false;
 const s=src('public/js/g6-sav-compensation.js');
 vm.runInNewContext(s,{document:{getElementById:$},window:{confirm:()=>allow},fetch:async(u,o)=>{
  if(u==='/api/auth/me')return response({role:'admin'});
  if(u.endsWith('/compensation-proposal'))return response({request_id:rid,order_reference:ref,line_value:10000,currency:'KMF',scale_pct:100,suggested_amount:10000,scale_code:'MOCK'});
  events.push(u);check('LOC_WALLET','admin',u,o,{movement:'wallet_credit',amount:10000,reason:'SIMULATED LOCAL WALLET',scale_code:'MOCK'});return response();
 }});
 $('sav-id').value=rid;await $('sav-lookup').listeners.submit({preventDefault(){}});$('sav-reason').value='SIMULATED LOCAL WALLET';
 await $('sav-decision').listeners.submit({preventDefault(){}});a.equal(events.length,0);
 allow=true;await $('sav-decision').listeners.submit({preventDefault(){}});a.deepEqual(events,['/api/relay/returns/'+rid+'/compensation']);
});
test('DRY resume: unconfirmed payment is read-only, never rearmed',()=>a.equal(canResume(null,true),'RECONCILE_ONLY'));
test('DRY readiness audit: report actual source blockers without declaring certification',t=>{
 const cash=src('scripts/recette/canonical/actors/v44-relay-cash.js');
 const leaseInDriver=/data-v44-order-claim/.test(driver+cash);
 const cashLease=/mountOrderLease\(host,'relay_cash'/.test(bridge);
 const hiddenTri=/postNav\.hidden=true;postNav\.style\.setProperty\('display','none','important'\)/.test(bridge)&&/data-id="tri"/.test(driver);
 if(cashLease&&!leaseInDriver)t.diagnostic('BLOCKED LOC_CASH: no native claim in existing adapter; release/renew also must be ticketed.');
 if(hiddenTri)t.diagnostic('RISK LOC_DELIVER: native tab may be hidden in V44 tracking; use exact outer navigation, verify live.');
 if(/orderLease:\(host,ref,controls\)=>mountOrderLease\(host,'relay_sav'/.test(bridge))t.diagnostic('RISK SAV integrated: requires relay_sav lease; standalone route must be verified.');
 t.diagnostic('OFFLINE_ONLY: contract checks are not PG/Chromium certification; no permanent checkpoint changed.');
});
