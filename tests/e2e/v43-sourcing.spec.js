'use strict';
const path=require('node:path');
const {test,expect}=require('@playwright/test');
const ORIGIN='https://komerce.test', V43=path.join(__dirname,'../../public/dashboards/v43');
const API='/api/admin/workspaces/sourcing',RUN='KIR-000123';
const caps={role:'admin',destinations:['sourcing'],markets:[{market_code:'KM'}]};
const selected={run_ref:RUN,provider:'Fournisseur test',source_ref:'SRC-TEST',started_at:'2026-12-01',sourcing_status:'DONE',accounting:{source_total:7,certified:3,deferred:2,duplicates:1,rejected:1,catalogued:2,action_required:3},action_items:[{supplier_product_id:'ART-TEST',product_name:'Article à examiner',reason:'Donnée fournisseur manquante'}],diagnostics:{provider_runtime_status:'CERTIFIED'},stages:[{key:'SOURCE_CONNECTED',status:'COMPLETED',processed:1,total:1}]};
const source={source_ref:'SRC-TEST',label:'Source test',state:'ready',autopilot_enabled:false,autopilot_ready:true,connection:{verified:true},auth:{mode:'api_key'}};
async function mount(page,session=caps,deny=false,writeFixture=null,entry='/',registry=[source]){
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
  if(u.pathname===API+'/import-cockpit')return route.fulfill({json:{source_controls:registry,source_requests:[],lots:[{run_ref:RUN}],selected}});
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
 await expect(f.getByRole('button',{name:'Import manuel'})).toBeDisabled();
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
test('Sources : toutes les références opaques du registre, y compris séparateurs et guillemets, sont visibles et consultables',async({page})=>{
 const registry=Array.from({length:62},(_,i)=>({...source,source_ref:'provider:catalog/'+i+'.v1',label:'Source réelle '+i}));
 registry[61]={...registry[61],source_ref:"supplier:quote'\"<tag>",label:'Source opaque'};
 const {f,calls}=await mount(page,caps,false,null,'/',registry);
 await f.getByRole('button',{name:'Sources',exact:true}).click();
 await expect(f.locator('.sl-source')).toHaveCount(registry.length);
 const refs=await f.locator('.sl-source [data-sl="source"]').evaluateAll(es=>es.map(e=>e.dataset.ref));
 expect(refs).toEqual(registry.map(s=>s.source_ref));
 const card=f.locator('.sl-source').filter({has:f.getByRole('heading',{name:'Source opaque',exact:true})});
 await expect(card).toContainText(registry[61].source_ref);
 await expect(card.locator('tag')).toHaveCount(0);
 await card.getByRole('button',{name:'Gérer',exact:true}).click();
 await expect(f.locator('.sl-kv dd').filter({hasText:registry[61].source_ref})).toBeVisible();
 expect(calls.every(c=>c.method==='GET')).toBe(true);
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

const historical=f=>f.frameLocator('iframe[data-v43-legacy-panel="sourcing"]');
const openPanel=f=>f.locator('details[data-v43-sourcing-panel] > summary').click();
test('Sourcing : aucun CSS/JS historique avant ouverture et aucune écriture à la fermeture',async({page})=>{
 const assets=[];
 page.on('request',req=>{if(/\/dashboards\/canonical\/(?:css|js)\//.test(new URL(req.url()).pathname)) assets.push(req.url());});
 const {f,calls}=await mount(page,{role:'sourcing',destinations:['sourcing'],markets:[],sourcingWrite:true});
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.locator('iframe[data-v43-legacy-panel="sourcing"]')).toHaveCount(0);
 expect(assets).toHaveLength(0);
 await expect(f.getByRole('link',{name:'Gérer les sources'})).toBeHidden();
 await openPanel(f);
 await f.getByRole('link',{name:'Gérer les sources'}).click();
 const child=historical(f);
 await expect(child.locator('[data-sourcing-active-view="sources"]')).toBeVisible();
 expect(assets.length).toBeGreaterThan(0);
 const outer=page.frames().find(frame=>frame!==page.mainFrame()&&frame.url().includes('/sourcing/index.html'));
 expect(await outer.evaluate(()=>Array.from(document.styleSheets,s=>s.href).filter(h=>h?.includes('/dashboards/canonical/')))).toEqual([]);
 const count=assets.length;
 await child.getByRole('button',{name:'Retour à Sourcing Live'}).click();
 await expect(f.locator('details[data-v43-sourcing-panel]')).not.toHaveAttribute('open','');
 await openPanel(f);
 await expect(child.locator('[data-sourcing-active-view="sources"]')).toBeVisible();
 expect(assets).toHaveLength(count);
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});
test('Sourcing avec grant ouvre les contrôleurs métier depuis /admin',async({page})=>{
 const session={role:'sourcing',destinations:['sourcing'],markets:[],sourcingWrite:true};
 const {f,calls}=await mount(page,session,false,null,'/admin');
 await expect(page).toHaveURL(ORIGIN+'/admin');
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.getByRole('link',{name:'Gérer les sources'})).toBeHidden();
 await openPanel(f);
 await f.getByRole('link',{name:'Gérer les sources'}).click();
 const child=historical(f);
 await expect(child.locator('[data-sourcing-active-view="sources"]')).toBeVisible();
 await expect(child.getByRole('button',{name:'Retour à Sourcing Live'})).toBeVisible();
 await expect(child.locator('[data-credential-field]')).toHaveCount(0);
 await child.getByRole('navigation',{name:'Actions Sourcing'}).getByRole('link',{name:'Candidats'}).click();
 await expect(child.getByRole('tab',{name:/Candidats Sourcing/})).toHaveAttribute('aria-selected','true');
 await child.getByRole('navigation',{name:'Actions Sourcing'}).getByRole('link',{name:'Fournisseurs'}).click();
 await expect(child.getByRole('button',{name:'Nouveau fournisseur'})).toBeVisible();
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});

test('accès direct aux outils : un admin sans grant ne monte aucun contrôleur',async({page})=>{
 const {f,calls}=await mount(page);
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 const frame=page.frames().find(frame=>frame!==page.mainFrame());
 await frame.goto(ORIGIN+'/dashboards/v43/sourcing/tools.html?view=sources');
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await expect(f.locator('iframe[data-v43-legacy-panel="sourcing"]')).toHaveCount(0);
 const count=calls.length;
 await openPanel(f);
 await expect(historical(f).getByRole('alert')).toHaveText('Accès aux actions Sourcing indisponible.');
 expect(calls.slice(count).map(call=>call.path)).toEqual(['/api/market-delegation/session/capabilities']);
});

test('le replay confirmé envoie les données au writer canonique puis relit le poste',async({page})=>{
 const write={};
 const session={role:'sourcing',destinations:['sourcing'],markets:[],sourcingWrite:true};
 const {f,calls}=await mount(page,session,false,write,'/admin');
 await f.getByRole('link',{name:'Import manuel'}).click();
 const child=historical(f);
 const pane=child.locator('#kmc-sourcing-panel-imports');
 await pane.getByRole('button',{name:'Import manuel'}).click();
 await pane.getByLabel('Données produit').fill('[{"supplier_product_id":"ART-TEST","product_name":"Lampe","purchase_price":10,"currency":"EUR"}]');
 await pane.getByLabel('Rejouer les données fournies').check();
 page.once('dialog',dialog=>dialog.accept());
 const reply=page.waitForResponse(response=>response.url().endsWith('/import-runs/replay'));
 await pane.getByRole('button',{name:'Vérifier et importer'}).click();
 await reply;
 expect(write.body).toMatchObject({supplier_id:'supplier-1',source_type:'manual',items:[{supplier_product_id:'ART-TEST'}]});
 await expect(child.locator('[data-workspace-feedback]')).toContainText('Import manuel lancé');
 const mutation=calls.findIndex(call=>call.method==='POST');
 expect(calls.slice(mutation+1).some(call=>call.method==='GET'&&call.path===API)).toBe(true);
});

test('la révocation après ouverture interrompt un import avant le POST',async({page})=>{
 const session={role:'sourcing',destinations:['sourcing'],sourcingWrite:true};
 const {f,calls}=await mount(page,session);
 await f.getByRole('link',{name:'Import manuel'}).click();
 const child=historical(f);
 const pane=child.locator('#kmc-sourcing-panel-imports');
 await pane.getByRole('button',{name:'Import manuel'}).click();
 await pane.getByLabel('Données produit').fill('[{"supplier_product_id":"ART-TEST"}]');
 session.sourcingWrite=false;
 await pane.getByRole('button',{name:'Vérifier et importer'}).click();
 await expect(child.locator('[data-workspace-feedback]')).toContainText('révoquée');
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});

test('le classement boutique relit la paire exacte et expose la remise partielle',async({page})=>{
 const write={candidate:{candidate_ref:'KSC-TEST',product_name:'Lampe',supplier_category:'Lights',state:'watchlist'}};
 const {f,calls}=await mount(page,{role:'sourcing',destinations:['sourcing'],sourcingWrite:true},false,write);
 await expect(f.getByRole('link',{name:'Traiter les candidats'})).toBeHidden();
 await expect(f.locator('[data-v43-sourcing-links]')).toBeAttached();
 const frame=page.frames().find(frame=>frame!==page.mainFrame());
 await frame.goto(ORIGIN+'/dashboards/v43/sourcing/tools.html?candidate_ref=KSC-TEST');
 await expect(f.getByRole('heading',{name:'Sourcing Live'})).toBeVisible();
 await openPanel(f);
 const child=historical(f);
 await child.getByRole('button',{name:'Classer en boutique'}).click();
 await child.getByLabel('Catégorie et sous-catégorie').selectOption({label:'Maison · Luminaires'});
 await child.locator('[data-sourcing-editor-overlay] button[type="submit"]').click();
 await expect(child.locator('[data-workspace-feedback]')).toContainText('Classification relue · Compléter la Raffinerie');
 const mutation=calls.findIndex(call=>call.method==='POST');
 expect(calls[mutation].path).toBe(API+'/candidates/KSC-TEST/confirm-boutique-category');
 expect(calls.slice(mutation+1).some(call=>call.method==='GET'&&call.query==='?candidate_ref=KSC-TEST')).toBe(true);
});

test('deux onglets Chromium partagent le verrou et le dossier incertain du replay', async ({page,context}) => {
 const session={role:'sourcing',destinations:['sourcing'],sourcingWrite:true};
 let release;
 const first=await mount(page,session,false,{hold:new Promise(resolve=>{release=resolve;})});
 const secondPage=await context.newPage();
 const second=await mount(secondPage,session,false,{});
 async function prepare(frame) {
  await frame.getByRole('link',{name:'Import manuel'}).click();
  const panel=historical(frame).locator('#kmc-sourcing-panel-imports');
  await panel.getByRole('button',{name:'Import manuel'}).click();
  await panel.getByLabel('Données produit').fill('[{"supplier_product_id":"ART-TEST"}]');
  await panel.getByLabel('Rejouer les données fournies').check();
  return panel.getByRole('button',{name:'Vérifier et importer'});
 }
 const firstButton=await prepare(first.f);
 const secondButton=await prepare(second.f);
 page.once('dialog',dialog=>dialog.accept());
 const sent=page.waitForRequest(request=>request.url().endsWith('/import-runs/replay'));
 await firstButton.click();
 await sent;
 try {
  secondPage.once('dialog',dialog=>dialog.accept());
  await secondButton.click();
  await expect(historical(second.f).locator('[data-workspace-feedback]')).toContainText('opération Sourcing est en cours');
  expect(second.calls.every(call=>call.method==='GET')).toBe(true);
 } finally {
  release();
 }
 await expect(historical(first.f).locator('[data-workspace-feedback]')).toContainText('Import manuel lancé');
});
