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

// Native lease ticket: strict path/body/actor/market/step, bounded counts, claim before release, never a bypass.
test('DRY lease ticket: exact claim/release only, bounded, actor/market bound',()=>{
 const NL=require('../../scripts/recette/local/orchestrator/native-lease.cjs');
 a.throws(()=>NL.makeLeaseTicket({kind:'relay_hub',reference:ref,actorId:'u',market:'KM',stepId:'s'}));
 a.throws(()=>NL.makeLeaseTicket({kind:'relay_cash',reference:ref,actorId:'u',market:'KM'}));
 const t=NL.makeLeaseTicket({kind:'relay_cash',reference:ref,actorId:'u',market:'KM',stepId:'s'});
 const req=(o={})=>({method:'POST',pathname:'/api/relay/task-leases/relay_cash/'+ref,search:'',body:{operation:'claim'},actorId:'u',market:'KM',...o});
 a.equal(NL.allowLease(t,req({body:{operation:'release'}})),false,'release before claim');
 a.equal(NL.allowLease(t,req({actorId:'x'})),false);a.equal(NL.allowLease(t,req({market:'CM'})),false);
 a.equal(NL.allowLease(t,req({pathname:'/api/relay/task-leases/relay_sav/'+ref})),false);
 a.equal(NL.allowLease(t,req({search:'?x=1'})),false);a.equal(NL.allowLease(t,req({body:{operation:'claim',force:true}})),false);
 a.equal(NL.allowLease(t,req({method:'DELETE'})),false);
 a.equal(NL.allowLease(t,req()),true);a.equal(NL.allowLease(t,req()),false,'single claim');
 a.equal(NL.allowLease(t,req({body:{operation:'release'}})),true);a.equal(NL.allowLease(t,req({body:{operation:'release'}})),false);
 t.active=false;a.equal(NL.allowLease(NL.makeLeaseTicket({kind:'relay_sav',reference:ref,actorId:'u',market:'KM',stepId:'s'}),req({pathname:'/api/relay/task-leases/relay_sav/'+ref})),true);
});
test('DRY driver: cash/SAV writes go through native claim; native V44 menu; no header injection; lease tables net-zero',()=>{
 for(const k of ['relay_cash','relay_sav'])a.match(driver,new RegExp("leased\\(\\{kind:'"+k+"'"));
 a.equal((driver.match(/leased\(\{kind:'relay_sav'/g)||[]).length,2,'return + intake');
 a.doesNotMatch(driver,/X-Hub-Task-Session|setExtraHTTPHeaders|DELETE FROM hub_task_leases|relais-live\?view=execute/);
 a.match(driver,/relayPost\(page,'receipt','tri'\)/);
 a.match(driver,/relayPost\(page,'post','tracking'\)/);a.match(driver,/\[data-relay-return-search\]/);a.doesNotMatch(section(driver,'const open=async page=>','await write(\'LOC_RETURN\''),/button\[type="submit"\]/,'embedded SAV buttons are type=button');a.doesNotMatch(driver,/waitPickupOrderCard/,'pickup opens from the V44 counter, never the hidden internal tab');a.match(driver,/relayPost\(page,'exceptions','sav'\)/);
 a.match(src('public/dashboards/v44/bridge/post-navigation.js'),/\['receipt','Réception & tri','relay-tri'\],\s*\['exceptions','Retours & SAV','relay-sav'\]/);
 const WL=src('scripts/recette/local/orchestrator/write-allowlist.cjs');
 for(const k of ['LOC_CASH','LOC_RETURN','LOC_INTAKE'])a.match(WL,new RegExp(k+":R\\([^\\n]*hub_task_lease_events:\\{insert:\\[2,8\\]\\}"));
 a.match(WL,/LOC_CASH:R\([^\n]*pickup_reveal_codes:\{insert:ONE\}/,'cash issues exactly one reveal code');
 a.doesNotMatch(WL,/hub_task_leases:/,'lease rows must net to zero (released before snapshot)');
 const run=src('scripts/recette/local/p16/Run-P16.cjs');
 a.match(run,/cur\.locLease&&!!G\.cur&&G\.cur\.id===cur\.locLease\.stepId/);
});
test('DRY pending LOC_CASH: abandon only on exact PG absence proof, otherwise blocked',async()=>{
 const {runNativeStep}=require('../../scripts/recette/local/orchestrator/native-checkpoint.cjs');
 a.match(driver,/r\.ps==='pending'&&r\.cc===0&&r\.ctl===0&&r\.inv===0/);
 class Blocked extends Error{}
 const mk=absent=>{const st={logs:[],cancelled:0,wrote:0,pending:{runId:'r'},entries:{}};let intent={id:prefix+'LOC_CASH',role:'agent_relais'};
  const H={log:(...x)=>st.logs.push(x.join(' ')),Blocked,check:(v,m)=>{if(!v)throw Error(m);},store:()=>({entries:st.entries}),pendingOf:()=>st.pending,cur:{},sleep:async()=>{},sha:()=>'h',mkCp:()=>({}),
   G:{cur:null,cancel:async()=>{throw Error('journal must not be erased');},reconcileAbsent:async(id,proof)=>{a.ok(proof);st.cancelled++;st.pending=null;},begin:async()=>{H.G.cur={before:{}};},end:async(id,f)=>f()},
   locNativeWrite:async()=>{st.wrote++;return {json:async()=>({})};}};
  st.args={id:prefix+'LOC_CASH',kind:'LOC_CASH',role:'agent_relais',perim:'KM',ref,H,
  prepare:async()=>({path:'/api/admin/workspaces/operations/market/KM/orders/'+ref+'/confirm-cash',match:()=>true,gesture:()=>{}}),read:async()=>st.wrote?{ok:1}:null,switchTo:async()=>({}),allowedTransition:()=>true,
  getIntent:()=>intent,saveIntent:x=>{intent=x;},validateTarget:async()=>true,provenAbsent:async()=>absent};return st;};
 const no=mk({ok:false});await a.rejects(runNativeStep(no.args),/PENDING_RECONCILIATION_REQUIRED/);a.equal(no.cancelled,0);a.equal(no.wrote,0);
 const yes=mk({ok:true,proof:{ps:'pending',cc:0,ctl:0,inv:0}});a.deepEqual(await runNativeStep(yes.args),{ok:1});a.equal(yes.cancelled,1);a.equal(yes.wrote,1,'exactly one fresh native gesture');
});
test('DRY credential reissue on resume: explicit, journaled, bounded, never silent',()=>{
 const WLm=require('../../scripts/recette/local/orchestrator/write-allowlist.cjs');
 a.equal(WLm.kindOf(prefix+'LOC_CREDENTIAL_REISSUE_2'),'LOC_CREDENTIAL_REISSUE');
 a.deepEqual(WLm.RULES.LOC_CREDENTIAL_REISSUE.tables,{pickup_client_sessions:{insert:[1,1],update:true},pickup_client_session_items:{release:[0,1]}});
 a.equal(allowedTransition(prefix+'LOC_CREDENTIAL_REISSUE_1','client','POST','/api/pickup/client-session/credential'),true);
 a.equal(allowedTransition(prefix+'LOC_CREDENTIAL_REISSUE_1','agent_relais','POST','/api/pickup/client-session/credential'),false);
 a.equal(allowedTransition(prefix+'LOC_CREDENTIAL_REISSUE_x','client','POST','/api/pickup/client-session/credential'),false);
 a.match(driver,/for\(let n=1;!code&&!done\(OPEN\)&&!pend\(OPEN\);n\+\+\)/);
 a.match(driver,/need\(n<=5,'CREDENTIAL_REISSUE_LIMIT'\)/);a.match(driver,/credPrepare\(key\)/);a.doesNotMatch(driver,/set\(\{loc_sid:/,'write-once state: each reissue has its own key');
 a.doesNotMatch(driver,/writeFileSync[^;]*code|loc_code|set\(\{[^}]*code:/,'clear code never persisted');
});
test('DRY pickup cycle: lost page session -> explicit new cycle; only declared bounded release',()=>{
 const WLm=require('../../scripts/recette/local/orchestrator/write-allowlist.cjs');
 a.equal(WLm.kindOf(prefix+'LOC_OPEN_R1'),'LOC_OPEN');a.equal(WLm.kindOf(prefix+'LOC_SCAN_R2'),'LOC_SCAN');
 a.equal(allowedTransition(prefix+'LOC_OPEN_R1','agent_relais','POST','/api/pickup/client-session/open'),true);
 a.equal(allowedTransition(prefix+'LOC_HANDOFF_R1','agent_relais','POST','/api/pickup/client-session/'+sid+'/confirm'),false);
 const snap=(n)=>({pickup_client_sessions:{count:'2',hash:'a'+n},pickup_client_session_items:{count:String(n),hash:'b'+n}});
 const ev=(id,b,af)=>WLm.evaluateStep({id,perim:'KM',actorRole:'client',objectRef:'P16_KM_'+id.split('.').pop(),before:b,after:af});
 const before=snap(1),after={pickup_client_sessions:{count:'3',hash:'z'},pickup_client_session_items:{count:'0',hash:'y'}};
 a.equal(ev(prefix+'LOC_CREDENTIAL_REISSUE_3',before,after).ok,true,'reissue may release one scan reservation');
 a.equal(ev(prefix+'LOC_CREDENTIAL_REISSUE_3',snap(2),after).ok,false,'never more than one');
 a.equal(WLm.evaluateStep({id:prefix+'LOC_CREDENTIAL',perim:'KM',actorRole:'client',objectRef:'P16_KM_LOC_CREDENTIAL',before,after}).ok,false,'release only on reissue');
 a.match(src('scripts/recette/local/orchestrator/write-allowlist.cjs'),/LOC_HANDOFF:R\([^\n]*parcel_events:\{insert:\[0,2\]\},parcel_items:\{update:true\},pickup_reveal_codes:\{release:\[0,1\]\}/);
 a.match(driver,/need\(cy<=3,'PICKUP_CYCLE_LIMIT'\)/);a.match(driver,/write\(OPEN,'agent_relais'/);a.match(driver,/write\(SCAN,'agent_relais'/);
});
