'use strict';
const path=require('node:path');
const {test,expect}=require('@playwright/test');
const ORIGIN='http://komerce.test', V43=path.join(__dirname,'../../public/dashboards/v43');
const API='/api/admin/workspaces/sourcing',RUN='KIR-000123';
const caps={role:'admin',destinations:['sourcing'],markets:[{market_code:'KM'}]};
const selected={run_ref:RUN,provider:'Fournisseur test',source_ref:'SRC-TEST',started_at:'2026-12-01',sourcing_status:'DONE',accounting:{source_total:7,certified:3,deferred:2,duplicates:1,rejected:1,catalogued:2,action_required:3},action_items:[{supplier_product_id:'ART-TEST',product_name:'Article à examiner',reason:'Donnée fournisseur manquante'}],diagnostics:{provider_runtime_status:'CERTIFIED'},stages:[{key:'SOURCE_CONNECTED',status:'COMPLETED',processed:1,total:1}]};
const source={source_ref:'SRC-TEST',label:'Source test',state:'ready',autopilot_enabled:false,autopilot_ready:true,connection:{verified:true},auth:{mode:'api_key'}};
async function mount(page,session=caps,deny=false){
 const calls=[];
 await page.route(ORIGIN+'/**',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><iframe src="/dashboards/v43/sourcing/index.html" style="width:1200px;height:900px"></iframe>'});
  if(u.pathname.startsWith('/dashboards/v43/'))return route.fulfill({path:path.join(V43,u.pathname.slice('/dashboards/v43/'.length))});
  calls.push({method:req.method(),path:u.pathname,query:u.search});
  if(req.method()!=='GET')return route.fulfill({status:405});
  if(u.pathname.endsWith('/session/capabilities'))return route.fulfill({json:session});
  if(deny)return route.fulfill({status:403});
  if(u.pathname===API+'/import-cockpit')return route.fulfill({json:{source_controls:[source],source_requests:[{provider_name:'Fournisseur <test>',requested_label:'Connecteur souhaité',status:'connector_required'},{provider_name:'Ne pas présenter',requested_label:'Invalide',status:'active'}],lots:[{run_ref:RUN}],selected}});
  if(u.pathname===API+'/import-passages')return route.fulfill({json:{passages:[{run_ref:RUN,source_ref:'SRC-TEST',provider:'Fournisseur test',started_at:'2026-12-01',sourcing_status:'DONE',source_total:7,certified:3,discarded:2,action_required:1,catalogued:2}],offset:0,next_offset:null}});
  if(u.pathname===API+'/import-runs/'+RUN+'/population')return route.fulfill({json:{kind:'received',total:7,listed:1,items:[{supplier_product_id:'ART-TEST',product_name:'Article test',issue_label:'Retenu'}],unlisted:[{label:'Écartés dès la réception',count:6}]}});
  if(u.pathname===API+'/import-runs/'+RUN+'/items/ART-TEST')return route.fulfill({json:{run_ref:RUN,supplier_product_id:'ART-TEST',product_name:'Article test',candidate_ref:'KSC-TEST',product_ref:'KPR-TEST',certification:{outcome:'catalog_imported',sourcing_certified:true}}});
  return route.fulfill({status:404});
 });
 await page.goto(ORIGIN+'/');return {f:page.frameLocator('iframe'),calls};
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
 expect(calls.every(c=>c.method==='GET'&&!/market_(code|id)|marketCode|marketId/.test(c.query))).toBe(true);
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

test('Sources : demandes de connexion projetées sans les convertir en sources',async({page})=>{
 const {f,calls}=await mount(page);
 await f.getByRole('button',{name:'Sources',exact:true}).click();
 await expect(f.getByRole('heading',{name:'Demandes de connexion'})).toBeVisible();
 const row=f.getByRole('row').filter({hasText:'Fournisseur <test>'});
 await expect(row.getByText('Connecteur souhaité',{exact:true})).toBeVisible();
 await expect(row.getByText('À étudier · connecteur requis',{exact:true})).toBeVisible();
 await expect(f.getByText('Ne pas présenter',{exact:true})).toHaveCount(0);
 await expect(f.getByRole('heading',{name:'Fournisseur <test>'})).toHaveCount(0);
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});
