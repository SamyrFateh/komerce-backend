'use strict';
const path=require('node:path');
const {test,expect}=require('@playwright/test');
const ORIGIN='https://komerce.test', V43=path.join(__dirname,'../../public/dashboards/v43');
const API='/api/admin/workspaces/sourcing',RUN='KIR-000123';
const caps={role:'admin',destinations:['sourcing'],markets:[{market_code:'KM'}]};
const selected={run_ref:RUN,provider:'Fournisseur test',source_ref:'SRC-TEST',started_at:'2026-12-01',sourcing_status:'DONE',accounting:{source_total:7,certified:3,deferred:2,duplicates:1,rejected:1,catalogued:2,action_required:3},action_items:[{supplier_product_id:'ART-TEST',product_name:'Article à examiner',reason:'Donnée fournisseur manquante'}],diagnostics:{provider_runtime_status:'CERTIFIED'},stages:[{key:'SOURCE_CONNECTED',status:'COMPLETED',processed:1,total:1}]};
const source={source_ref:'SRC-TEST',label:'Source test',state:'ready',autopilot_enabled:false,autopilot_ready:true,connection:{verified:true},auth:{mode:'api_key'}};
async function mount(page,session=caps,deny=false,writeFixture=null,entry='/'){
 const calls=[];
 await page.route(ORIGIN+'/**',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.pathname==='/admin')return route.fulfill({contentType:'text/html',path:path.join(V43,'index.html')});
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><iframe src="/dashboards/v43/sourcing/index.html" style="width:1200px;height:900px"></iframe>'});
  if(u.pathname.startsWith('/dashboards/v43/'))return route.fulfill({path:path.join(V43,u.pathname.slice('/dashboards/v43/'.length))});
  if(u.pathname.startsWith('/dashboards/canonical/'))return route.fulfill({
    path:path.join(V43,'../canonical',u.pathname.slice('/dashboards/canonical/'.length)),
  });
  calls.push({method:req.method(),path:u.pathname,query:u.search});
  if(req.method()!=='GET'){
   if(writeFixture?.candidate&&u.pathname===API+'/candidates/KSC-TEST/confirm-boutique-category'){
    const pair=req.postDataJSON();
    writeFixture.candidate.commercial_taxonomy_review={...pair,status:'CONFIRMED'};
    return route.fulfill({json:{ok:true,action:'confirm_candidate_boutique_category',result:{confirmed:true,draft_created:false,next_step:'Compléter la Raffinerie'}}});
   }
   if(writeFixture&&u.pathname===API+'/import-runs/replay'){
    writeFixture.body=req.postDataJSON();
    if (writeFixture.hold) await writeFixture.hold;
    return route.fulfill({json:{ok:true,action:'replay_import',result:{import_ref:'KSI-000123'}}});
   }
   return route.fulfill({status:405});
  }
  if(u.pathname==='/api/auth/me')return route.fulfill({json:{role:session.role,full_name:'Session Sourcing'}});
  if(u.pathname.endsWith('/session/capabilities'))return route.fulfill({json:session});
  if(deny)return route.fulfill({status:403});
  if(u.pathname===API+'/operation-actor')return session.sourcingWrite
   ? route.fulfill({json:{role:session.role,actor:session.actor || 'actor-1'}})
   : route.fulfill({status:403});
  if(u.pathname===API+'/import-cockpit')return route.fulfill({json:{source_controls:[source],source_requests:[],lots:[{run_ref:RUN}],selected}});
  if(u.pathname===API+'/catalog-suppliers')return route.fulfill({json:[{id:'supplier-1',name:'Central Hub',system_key:'central_hub'}]});
  if(u.pathname===API+'/candidates/KSC-TEST/boutique-category-options')return route.fulfill({json:{
   candidate_ref:'KSC-TEST',categories:[{category:'maison',subcategory:'luminaires',category_label:'Maison',subcategory_label:'Luminaires'}],
  }});
  if(u.pathname===API)return route.fulfill({json:{summary:{},imports:writeFixture?.body?[{import_ref:'KSI-000123'}]:[],candidates:writeFixture?.candidate?[writeFixture.candidate]:[],suppliers:[],portfolio:{products:[]}}});
  if(u.pathname===API+'/import-passages')return route.fulfill({json:{passages:[{run_ref:RUN,source_ref:'SRC-TEST',provider:'Fournisseur test',started_at:'2026-12-01',sourcing_status:'DONE',source_total:7,certified:3,discarded:2,action_required:1,catalogued:2}],offset:0,next_offset:null}});
  if(u.pathname===API+'/import-runs/'+RUN+'/population')return route.fulfill({json:{kind:'received',total:7,listed:1,items:[{supplier_product_id:'ART-TEST',product_name:'Article test',issue_label:'Retenu'}],unlisted:[{label:'Écartés dès la réception',count:6}]}});
  if(u.pathname===API+'/import-runs/'+RUN+'/items/ART-TEST')return route.fulfill({json:{run_ref:RUN,supplier_product_id:'ART-TEST',product_name:'Article test',candidate_ref:'KSC-TEST',product_ref:'KPR-TEST',certification:{outcome:'catalog_imported',sourcing_certified:true}}});
  return route.fulfill({status:404});
 });
 await page.goto(ORIGIN+entry);return {f:page.frameLocator('iframe'),calls};
}
test('suivi, population, détail, sources, passages; GET uniquement',async({page})=>{
 const {f,calls}=await mount(page);
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.getByText('Certifiée',{exact:true})).toBeVisible();
 await expect(f.getByText('CERTIFIED',{exact:true})).toHaveCount(0);
 await expect(f.getByRole('button',{name:'Import manuel'})).toHaveCount(0);
 await f.getByRole('button',{name:/Produits reçus.*7|7.*Produits reçus/}).click();
 await expect(f.getByRole('heading',{name:'Produits reçus · 7'})).toBeVisible();
 await f.getByRole('button',{name:'Article test'}).click();
 await expect(f.getByText('KSC-TEST',{exact:true})).toBeVisible();
 await f.getByRole('button',{name:'Sources',exact:true}).click();
 await expect(f.getByRole('heading',{name:'Source test'})).toBeVisible();
 await expect(f.getByRole('button',{name:'OFF · Activer'})).toBeDisabled();
 await f.getByRole('button',{name:'Gérer',exact:true}).click();
 await expect(f.getByText('SRC-TEST',{exact:true})).toBeVisible();
 await f.getByRole('button',{name:'Passages',exact:true}).click();
 await f.getByRole('button',{name:RUN,exact:true}).click();
 await expect(f.getByRole('heading',{name:RUN+' · Fournisseur test'})).toBeVisible();
 await f.getByRole('button',{name:'Sources',exact:true}).click();
 await expect(f.getByRole('heading',{name:'Source test'})).toBeVisible();
 expect(calls.filter(c=>c.path===API+'/import-cockpit').at(-1).query).toBe('');

 expect(calls.every(c=>c.method==='GET'&&!/market_(code|id)|marketCode|marketId/.test(c.query))).toBe(true);
});
test('Passages : recherche et états filtrent uniquement la page serveur relue',async({page})=>{
 const {f,calls}=await mount(page);
 await f.getByRole('button',{name:'Passages',exact:true}).click();
 await expect(f.getByRole('button',{name:RUN,exact:true})).toBeVisible();
 await expect(f.getByText('Filtres appliqués aux passages de cette page.')).toBeVisible();
 const initial=calls.length;
 await f.getByRole('combobox',{name:'Source',exact:true}).selectOption('SRC-TEST');
 await f.getByRole('combobox',{name:'État',exact:true}).selectOption('RUNNING');
 await expect(f.getByRole('button',{name:RUN,exact:true})).toHaveCount(0);
 await f.getByRole('combobox',{name:'État',exact:true}).selectOption('DONE');
 await expect(f.getByRole('button',{name:RUN,exact:true})).toBeVisible();
 const search=f.getByRole('textbox',{name:'Rechercher un passage'});
 await search.fill('absent');await search.press('Enter');
 await expect(f.getByRole('button',{name:RUN,exact:true})).toHaveCount(0);
 await search.fill(RUN);await f.getByRole('button',{name:'Rechercher',exact:true}).click();
 await expect(f.getByRole('button',{name:RUN,exact:true})).toBeVisible();
 expect(calls).toHaveLength(initial);
});
test('destination absente : aucun GET sourcing',async({page})=>{
 const {f,calls}=await mount(page,{...caps,destinations:[]});
 await expect(f.getByRole('alert')).toBeVisible();
 expect(calls.map(c=>c.path)).toEqual(['/api/market-delegation/session/capabilities']);
});
test('403 serveur : refus opaque sans repli',async({page})=>{
 const {f,calls}=await mount(page,caps,true);
 await expect(f.getByRole('alert')).toBeVisible();
 expect(calls.map(c=>c.path)).toEqual(['/api/market-delegation/session/capabilities',API+'/import-cockpit']);
});

test('les actions signalées ouvrent le dossier source et reviennent au suivi',async({page})=>{
 const {f,calls}=await mount(page);
 await expect(f.getByText('Donnée fournisseur manquante',{exact:true})).toBeVisible();
 await expect(f.getByText('1 actions affichées sur 3. Le serveur borne la liste détaillée.')).toBeVisible();
 await f.getByRole('button',{name:'Consulter le dossier',exact:true}).click();
 await expect(f.getByText('KSC-TEST',{exact:true})).toBeVisible();
 await f.getByRole('button',{name:'← Retour',exact:true}).click();
 await expect(f.getByText('Donnée fournisseur manquante',{exact:true})).toBeVisible();
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});

test('aucune ressource Canonical par l’entrée standard',async({page})=>{
 const assets=[];
 page.on('request',req=>{if(/\/dashboards\/canonical\/(?:css|js)\//.test(new URL(req.url()).pathname)) assets.push(req.url());});
 const {f,calls}=await mount(page,{role:'sourcing',destinations:['sourcing'],markets:[],sourcingWrite:true},false,null,'/admin');
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 const target='/dashboards/v43/sourcing/index.html';
 if(target!=='/admin')await page.frames().find(frame=>frame!==page.mainFrame()).goto(ORIGIN+target);
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.locator('iframe,details[data-v43-sourcing-panel],#sourcing-tools')).toHaveCount(0);
 await expect(f.locator('script[src*="legacy-panel"]')).toHaveCount(0);
 expect(assets).toEqual([]);
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});

test('un grant Sourcing ne réactive pas le montage',async({page})=>{
 const assets=[];
 page.on('request',req=>{if(/\/dashboards\/canonical\/(?:css|js)\//.test(new URL(req.url()).pathname)) assets.push(req.url());});
 const {f,calls}=await mount(page,{role:'sourcing',destinations:['sourcing'],markets:[],sourcingWrite:true},false,null,'/admin');
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 const target='/admin';
 if(target!=='/admin')await page.frames().find(frame=>frame!==page.mainFrame()).goto(ORIGIN+target);
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.locator('iframe,details[data-v43-sourcing-panel],#sourcing-tools')).toHaveCount(0);
 await expect(f.locator('script[src*="legacy-panel"]')).toHaveCount(0);
 expect(assets).toEqual([]);
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});

test('un lien Sources ouvre la vue native uniquement',async({page})=>{
 const assets=[];
 page.on('request',req=>{if(/\/dashboards\/canonical\/(?:css|js)\//.test(new URL(req.url()).pathname)) assets.push(req.url());});
 const {f,calls}=await mount(page,{role:'sourcing',destinations:['sourcing'],markets:[],sourcingWrite:true},false,null,'/admin');
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 const target='/dashboards/v43/sourcing/tools.html?view=sources';
 if(target!=='/admin')await page.frames().find(frame=>frame!==page.mainFrame()).goto(ORIGIN+target);
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.locator('iframe,details[data-v43-sourcing-panel],#sourcing-tools')).toHaveCount(0);
 await expect(f.locator('script[src*="legacy-panel"]')).toHaveCount(0);
 expect(assets).toEqual([]);
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});

test('le lien de replay ne réactive pas le writer historique',async({page})=>{
 const assets=[];
 page.on('request',req=>{if(/\/dashboards\/canonical\/(?:css|js)\//.test(new URL(req.url()).pathname)) assets.push(req.url());});
 const {f,calls}=await mount(page,{role:'sourcing',destinations:['sourcing'],markets:[],sourcingWrite:true},false,null,'/admin');
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 const target='/dashboards/v43/sourcing/tools.html?mode=manual';
 if(target!=='/admin')await page.frames().find(frame=>frame!==page.mainFrame()).goto(ORIGIN+target);
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.locator('iframe,details[data-v43-sourcing-panel],#sourcing-tools')).toHaveCount(0);
 await expect(f.locator('script[src*="legacy-panel"]')).toHaveCount(0);
 expect(assets).toEqual([]);
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});

test('la référence de passage ne monte pas la page historique',async({page})=>{
 const assets=[];
 page.on('request',req=>{if(/\/dashboards\/canonical\/(?:css|js)\//.test(new URL(req.url()).pathname)) assets.push(req.url());});
 const {f,calls}=await mount(page,{role:'sourcing',destinations:['sourcing'],markets:[],sourcingWrite:true},false,null,'/admin');
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 const target='/dashboards/v43/sourcing/tools.html?run=KIR-000123';
 if(target!=='/admin')await page.frames().find(frame=>frame!==page.mainFrame()).goto(ORIGIN+target);
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.locator('iframe,details[data-v43-sourcing-panel],#sourcing-tools')).toHaveCount(0);
 await expect(f.locator('script[src*="legacy-panel"]')).toHaveCount(0);
 expect(assets).toEqual([]);
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});

test('le candidat fourni en URL ne monte aucun contrôleur',async({page})=>{
 const assets=[];
 page.on('request',req=>{if(/\/dashboards\/canonical\/(?:css|js)\//.test(new URL(req.url()).pathname)) assets.push(req.url());});
 const {f,calls}=await mount(page,{role:'sourcing',destinations:['sourcing'],markets:[],sourcingWrite:true},false,null,'/admin');
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 const target='/dashboards/v43/sourcing/tools.html?tab=candidates&candidate_ref=KSC-TEST';
 if(target!=='/admin')await page.frames().find(frame=>frame!==page.mainFrame()).goto(ORIGIN+target);
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.locator('iframe,details[data-v43-sourcing-panel],#sourcing-tools')).toHaveCount(0);
 await expect(f.locator('script[src*="legacy-panel"]')).toHaveCount(0);
 expect(assets).toEqual([]);
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});

test('le panneau reste absent lors de la navigation Fournisseurs',async({page})=>{
 const assets=[];
 page.on('request',req=>{if(/\/dashboards\/canonical\/(?:css|js)\//.test(new URL(req.url()).pathname)) assets.push(req.url());});
 const {f,calls}=await mount(page,{role:'sourcing',destinations:['sourcing'],markets:[],sourcingWrite:true},false,null,'/admin');
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 const target='/dashboards/v43/sourcing/tools.html?mode=partners';
 if(target!=='/admin')await page.frames().find(frame=>frame!==page.mainFrame()).goto(ORIGIN+target);
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.locator('iframe,details[data-v43-sourcing-panel],#sourcing-tools')).toHaveCount(0);
 await expect(f.locator('script[src*="legacy-panel"]')).toHaveCount(0);
 expect(assets).toEqual([]);
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});
