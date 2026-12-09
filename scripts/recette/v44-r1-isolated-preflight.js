/** @komerce-arch-lite
 * @role v44-r1-isolated-preflight
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Rehearse native M01 fill/close/departure with archived GET projections and exact in-memory mock writes, no staging connectivity or DB.
 * @impact-areas hub, staging-only
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {isDeepStrictEqual}=require('node:util');
const {chromium}=require('playwright');
const {manualScan,nativeDossier,nativePack}=require('./v44-r1-browser-controls');
const {humanClick,humanFill,humanSelect,humanCheck}=require('./canonical/actors/human-gestures');
const OUT=path.resolve('test-results/v44-r1-isolated-preflight');
const ORIGIN='https://v44-preflight.invalid',RUNTIME='c990826fcfc0036d94cc56f92a68c823e5ac903b';
const BOX='9056224a-b533-4246-8cb6-20cf9a5274b2',BOXREF='KOM-BOX-F3CC53A186D8D7573E';
const ORDER='7051eb1c-1949-497e-85df-ad5e00b5dbc4',PO='030d87e1-ff8d-499d-9242-1def598a659c';
const ALLOC='71d47f7e-96a8-4d3a-9b6a-a9e6e1111aae',UNIT='81f6a8e7-34f5-4897-8cc6-b252f596e2f9';
const LINE='d9017034-3702-4c60-8c68-e26306e587c9',SHIP='EXP-2026-0001'/* référence générée par le serveur simulé */,GROUP='KM|IT01|SEA';
const BOXQR='KQ1_'+'B'.repeat(32),ARTICLEQR='KQ1_'+'A'.repeat(32),API='/api/admin/workspaces/operations/market/KM';
const check=(ok,code)=>{if(!ok)throw Error(code);};
const report={schema:'komerce-v44-r1-isolated-preflight/1',verdict:'BLOCKED',source_run:47559255806,artifact:15949022634,runtime:RUNTIME,network:'ALL_REQUESTS_INTERCEPTED',db_write:false,staging_write:false,steps:[]};
const save=()=>{fs.mkdirSync(OUT,{recursive:true});fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2)+'\n');};
async function main(){
 save();
 check(!process.env.DATABASE_URL&&!process.env.E2E_AGENT_HUB_PASSWORD,'V44_PREFLIGHT_NO_CREDENTIALS');
 const zip=process.argv[2];check(zip==='/tmp/v44-r1-replay-trace.zip','V44_PREFLIGHT_INPUT');
 const changed=execFileSync('git',['diff','--name-only',RUNTIME,'HEAD'],{encoding:'utf8'}).trim().split('\n').filter(Boolean);
 const allowed=new Set(['.github/workflows/staging-v44-r1-proof.yml','docs/recette/v44/STATUS.md','scripts/recette/v44-r1-m01-proof.js','scripts/recette/g6-hub-kombox-direct-chromium.js','scripts/recette/g6-hub-shipment-chromium.js','scripts/recette/v44-r1-browser-controls.js','scripts/recette/v44-r1-isolated-preflight.js']);
 check(changed.every(f=>allowed.has(f)),'V44_PREFLIGHT_RUNTIME_DRIFT');
 const unzip=name=>execFileSync('unzip',['-p',zip,name],{maxBuffer:20*1024*1024});
 const records=new Map();
 for(const line of unzip('trace.network').toString('utf8').trim().split('\n')){
  const s=JSON.parse(line).snapshot,req=s?.request,res=s?.response,sha=res?.content?._sha1;
  if(req?.method!=='GET'||res?.status!==200||!/^([a-f0-9]{40})\.[a-z0-9]+$/i.test(sha||''))continue;
  const u=new URL(req.url);
  if(u.origin!=='https://komerce-backend-production.up.railway.app')continue;
  records.set(u.pathname+u.search,{sha,contentType:res.content.mimeType,headers:res.headers});
 }
 const body=key=>{const r=records.get(key);check(r,'V44_PREFLIGHT_MISSING_GET_'+key);return unzip('resources/'+r.sha);};
 const read=key=>JSON.parse(body(key));
 const d=read('/api/hub/dossier?market=KM'),board=read('/api/hub/board?view=po');
 const matches=d.fillable.filter(x=>x.allocation_id===ALLOC&&x.purchase_order_id===PO&&x.from_unit_id===UNIT&&x.order_id===ORDER);
 const found=d.boxes.filter(x=>x.unit_id===BOX&&x.reference===BOXREF);
 check(matches.length===1&&matches[0].quantity===1&&matches[0].issued_label_count===1&&matches[0].effective_transport_rail==='SEA_STANDARD'&&matches[0].relais_code==='IT01'&&found.length===1&&found[0].state==='RECEIVED'&&found[0].contents.length===0,'V44_PREFLIGHT_FIXTURE_DRIFT');
 const source=matches[0],box=found[0];
 check(board.purchase_orders.filter(x=>x.id===PO).length===1&&!d.open_shipments.some(x=>x.reference===SHIP),'V44_PREFLIGHT_FIXTURE_SHIPMENT');
 const expected=[
  {key:'fill',url:API+'/boxes/'+BOX+'/fill',payload:{allocation_id:ALLOC,box_reference_scan:BOXQR,evidence_method:'SCAN',evidence_code:ARTICLEQR,quantity:1,from_unit_id:UNIT},status:200,apply:()=>{
   d.fillable=d.fillable.filter(x=>x.allocation_id!==ALLOC);
   box.contents=[{...source,line_id:LINE,qty:1,bag_unit_id:null}];box.state='PICKED';return {ok:true};
  }},
  {key:'close',url:API+'/boxes/'+BOX+'/close',payload:{box_reference_scan:BOXQR,weight_kg:1.5},status:200,apply:()=>{
   box.state='PACKED';box.gross_weight_kg=1.5;return {id:BOX,state:'PACKED'};
  }},
  {key:'open-shipment',url:API+'/boxes/shipment',payload:{hub_unit_ids:[]},status:201,apply:()=>{
   d.open_shipments.push({reference:SHIP,forwarder_name:null,transport_mode:null,box_count:0});return {ok:true,result:{reference:SHIP,stage:'hub_ready',hub_units:0}};
  }},
  {key:'attach',url:API+'/boxes/'+BOX+'/shipment',payload:{shipment_reference:SHIP},status:200,apply:()=>{
   box.shipment_ref=SHIP;box.shipment_stage='hub_ready';d.open_shipments.find(x=>x.reference===SHIP).box_count=1;return {unit_id:BOX,shipment_reference:SHIP,shipment_id:'00000000-0000-4000-8000-000000000001',already_attached:false};
  }},
  {key:'dispatch',url:API+'/boxes/'+BOX+'/advance',payload:{box_qr_scan:BOXQR,label_applied_confirmed:true,to_state:'DISPATCHED'},status:200,apply:()=>{box.state='DISPATCHED';return {state:'DISPATCHED'};}}
 ];
 let writes=0,unexpected=0;
 const browser=await chromium.launch({headless:true});
 try{
  const open=async()=>{
   const ctx=await browser.newContext({baseURL:ORIGIN,viewport:{width:1440,height:900},serviceWorkers:'block'});
   await ctx.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url()),key=u.pathname+u.search;
    if(u.origin!==ORIGIN){
     // The frozen HTML includes cosmetic Google fonts. Abort them locally;
     // never allow an external request and never count a font GET as a business mutation.
     const cosmetic=req.method()==='GET'&&(
       (u.origin==='https://fonts.googleapis.com'&&u.pathname==='/css2'&&req.resourceType()==='stylesheet')||
       (u.origin==='https://fonts.gstatic.com'&&req.resourceType()==='font'));
     if(!cosmetic)unexpected++;
     return route.abort();
    }
    if(req.method()==='POST'){
     const e=expected[writes];let payload;try{payload=req.postDataJSON();}catch{}
     if(!e||u.pathname!==e.url||!isDeepStrictEqual(payload,e.payload)){unexpected++;return route.fulfill({status:409,json:{code:'PREFLIGHT_UNEXPECTED_POST'}});}
     writes++;const result=e.apply();report.steps.push({key:e.key,http:e.status,payload_exact:true,simulated:true});save();
     return route.fulfill({status:e.status,json:result});
    }
    if(req.method()!=='GET'){unexpected++;return route.abort();}
    if(u.pathname===API+'/labels/resolve'){
     const code=u.searchParams.get('code');
     return route.fulfill({status:code===BOXQR||code===ARTICLEQR?200:404,json:{label:code===BOXQR?{target_type:'COMBOX',physical_unit_id:BOX}:code===ARTICLEQR?{target_type:'ARTICLE',allocation_id:ALLOC}:null}});
    }
    if(key==='/api/hub/dossier?market=KM')return route.fulfill({json:d});
    if(/^\/dashboards\/(v44\/bridge\/(r0|hub)|v43\/hub\/(v42-adapter|hub-adapter|hub-writer|hub-gestures|hub-views))\.js$/.test(u.pathname))
     return route.fulfill({contentType:'application/javascript',body:fs.readFileSync(path.join('public',u.pathname.slice(1)))});
    const rec=records.get(key);
    if(rec){
     const headers=Object.fromEntries((rec.headers||[]).filter(x=>['content-security-policy','x-admin-generation','cross-origin-opener-policy','cross-origin-resource-policy'].includes(x.name.toLowerCase())).map(x=>[x.name,x.value]));
     return route.fulfill({status:200,contentType:rec.contentType,headers,body:body(key)});
    }
    return route.fulfill({status:404,body:''});
   });
   const page=await ctx.newPage();
   await page.goto('/admin',{waitUntil:'domcontentloaded'});
   const market=page.locator('#market');
   await page.getByRole('navigation',{name:'Domaines'}).waitFor({state:'visible',timeout:25000});
   await market.waitFor({state:'attached'});
   if(await market.isVisible()&&await market.inputValue()!=='KM')await humanSelect(page,market,'KM');
   await humanClick(page,page.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:'Opérations',exact:true}));
   await humanClick(page,page.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:'Hub',exact:true}));
   const frame=page.frameLocator('iframe:visible');
   await frame.getByRole('navigation',{name:'Dossiers ouverts'}).getByRole('button',{name:'Tableau',exact:true}).waitFor({timeout:25000});
   return {page,frame,ctx};
  };
  const submit=async(page,button,n)=>{
   const e=expected[n];
   check(await button.count()===1,'V44_PREFLIGHT_CONTROL_'+e.key);
   await button.waitFor({state:'visible'});check(await button.isEnabled(),'V44_PREFLIGHT_DISABLED_'+e.key);
   const response=page.waitForResponse(r=>new URL(r.url()).pathname===e.url&&r.request().method()==='POST',{timeout:20000});
   const [r]=await Promise.all([response,humanClick(page,button)]);
   check(r.status()===e.status&&writes===n+1&&unexpected===0,'V44_PREFLIGHT_POST_'+e.key);
  };
  const identify=async(page,frame)=>{
   await manualScan(frame,page);
   await humanFill(page,frame.locator('#boxScan'),BOXQR);
   await humanClick(page,frame.locator('[data-do="identify-box"]'));
   await frame.locator('#toast').filter({hasText:'KOMBOX reconnue'}).waitFor({state:'visible',timeout:15000});
  };
  const refreshed=async frame=>frame.locator('#toast').filter({hasText:'Enregistré par le serveur ; lecture rafraîchie.'}).waitFor({state:'visible',timeout:20000});
  let {page,frame,ctx}=await open();
  await nativePack(frame,page,GROUP);
  await identify(page,frame);
  await manualScan(frame,page,'#unitScan');
  await humanFill(page,frame.locator('#unitScan'),ARTICLEQR);
  await submit(page,frame.locator('[data-do="scan-unit"][data-id='+JSON.stringify(BOXREF)+']'),0);
  await refreshed(frame);
  await identify(page,frame);
  await humanFill(page,frame.locator('#weight'),'1.5');
  await humanCheck(page,frame.locator('#sealChecked'));
  await submit(page,frame.locator('[data-do="seal"][data-id='+JSON.stringify(BOXREF)+']'),1);
  await frame.locator('#toast').filter({hasText:'KOMBOX fermée'}).waitFor({state:'visible',timeout:20000});
  await ctx.close();
  ({page,frame,ctx}=await open());
  await nativeDossier(frame,page,'ship:'+GROUP);
  check(await frame.locator('[data-c14-reference]').count()===0,'V44_PREFLIGHT_NO_REFERENCE_FIELD');
  await submit(page,frame.locator('[data-c14="shipment-open"]'),2);
  const selected=frame.locator('[data-c14-select]');
  await selected.locator('option[value='+JSON.stringify(SHIP)+']').waitFor({state:'attached'});
  check(await selected.inputValue()===SHIP,'V44_PREFLIGHT_GENERATED_REFERENCE_SELECTED');
  await humanFill(page,frame.locator('[data-c14-scan]'),BOXQR);
  await submit(page,frame.locator('[data-c14="shipment-attach"]'),3);
  await frame.locator('.dispatch-panel').first().getByText(BOXREF,{exact:true}).waitFor({state:'visible',timeout:20000});
  await nativeDossier(frame,page,'pack:all');
  await manualScan(frame,page);await humanFill(page,frame.locator('#boxScan'),BOXQR);
  await submit(page,frame.locator('[data-do="verify-box"][data-id='+JSON.stringify(BOXREF)+']'),4);
  await refreshed(frame);
  check(writes===expected.length&&unexpected===0&&box.state==='DISPATCHED'&&box.shipment_ref===SHIP,'V44_PREFLIGHT_FINAL');
  report.verdict='V44_R1_ISOLATED_NATIVE_PRECHECK_PASS';save();
  await ctx.close();
 }finally{await browser.close();}
}
main().catch(e=>{report.error=String(e.message||e).slice(0,1000);save();process.exitCode=2;}).finally(()=>console.log(JSON.stringify(report)));
