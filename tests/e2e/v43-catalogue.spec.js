'use strict';
/** B4 Catalogue : lecture seule, identité du dossier, refus inter-marchés. Fixtures API, aucun serveur ni DB. */
const path=require('node:path');
const {test,expect}=require('@playwright/test');
const ORIGIN='http://komerce.test';
const V43=path.join(__dirname,'../../public/dashboards/v43');
const caps={role:'admin',destinations:['catalog'],markets:[{market_code:'KM'},{market_code:'CM'}]};
async function mount(page,session=caps,{writable=false,globalWrite=false}={}){
 const calls=[];let exposure='DISABLED',active=false,shortDescription=null,category=null,subcategory=null,hold=null,notes=[],history=[];const at='2026-12-12T12:00:00.000Z';
 const productId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 await page.route(ORIGIN+'/**',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(req.method()!=='GET'){calls.push({method:req.method(),path:u.pathname,body:req.postDataJSON()});if(writable&&req.method()==='PUT'&&u.pathname==='/api/market-delegation/markets/KM/catalog/exposure/'+productId&&req.postDataJSON()?.commercial_exposure==='ENABLED'){exposure='ENABLED';return route.fulfill({json:{success:true}});}if(globalWrite&&req.method()==='POST'&&u.pathname==='/api/admin/workspaces/catalog/products/KPR-TEST-1/update'){shortDescription=req.postDataJSON().editorial.short_description;return route.fulfill({json:{ok:true}});}if(globalWrite&&req.method()==='POST'&&u.pathname==='/api/admin/workspaces/catalog/products/KPR-TEST-1/classify'){({category,subcategory}=req.postDataJSON());return route.fulfill({json:{ok:true}});}if(globalWrite&&req.method()==='POST'&&u.pathname.endsWith('/KPR-TEST-1/quality/note')){notes=[{note:req.postDataJSON().comment,created_at:at}];return route.fulfill({json:{ok:true,result:{product_ref:'KPR-TEST-1',action:'note',noted_at:at}}});}if(globalWrite&&req.method()==='POST'&&u.pathname.endsWith('/KPR-TEST-1/quality/freeze')){hold={...req.postDataJSON(),frozen_at:at};history=[hold];return route.fulfill({json:{ok:true,result:{product_ref:'KPR-TEST-1',action:'freeze',frozen_at:at}}});}if(globalWrite&&req.method()==='POST'&&u.pathname.endsWith('/KPR-TEST-1/quality/release')){history=[{...hold,released_at:at,release_comment:req.postDataJSON().comment}];hold=null;return route.fulfill({json:{ok:true,result:{product_ref:'KPR-TEST-1',action:'release',released_at:at}}});}if(globalWrite&&req.method()==='POST'&&u.pathname==='/api/admin/workspaces/catalog/approval/KPR-TEST-1/approve'){active=true;return route.fulfill({json:{ok:true}});}return route.fulfill({status:405});}
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><iframe title="Catalogue" src="/dashboards/v43/catalog/index.html" style="width:1200px;height:900px"></iframe>'});
  if(u.pathname.startsWith('/dashboards/v43/'))return route.fulfill({path:path.join(V43,u.pathname.slice('/dashboards/v43/'.length))});
  if(u.pathname.startsWith('/dashboards/canonical/'))return route.fulfill({path:path.join(V43,'../canonical',u.pathname.slice('/dashboards/canonical/'.length))});
  calls.push({method:req.method(),path:u.pathname,query:u.search});
  if(u.pathname==='/api/auth/me')return route.fulfill({json:{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}});
  if(u.pathname.endsWith('/session/capabilities'))return route.fulfill({json:session});
  if(u.pathname.endsWith('/catalog/authorized-markets'))return route.fulfill({json:{market_codes:['KM']}});
  if(u.pathname==='/api/admin/workspaces/catalog'){
   if(u.searchParams.has('write_authority'))return route.fulfill({json:{can_write:globalWrite}});
   if(u.searchParams.has('diagnose_product_ref'))return route.fulfill({json:{product_ref:'KPR-TEST-1',phase:'catalog_approval',certification:{certified:globalWrite}}});
   if(u.searchParams.has('dossier_product_ref'))return route.fulfill({json:{product_ref:'KPR-TEST-1',identity:{title_fr:'Produit test',description_fr:'Dossier serveur',boutique_category_key:category,boutique_subcategory_key:subcategory,customs_category:'autre'},availability:{lifecycle_status:active?'active':'candidate',is_active:active},editorial:{short_description:shortDescription},catalogue_gate:{technically_certified:globalWrite},media:{gallery:[]},markets:[]}});
   if(u.searchParams.has('refinery_view'))return route.fulfill({json:{scope:{mode:'refinery_preparation'},refinery:{scope:'refinery_readonly_diagnostic',coverage:{in_approval_queue:0},unprepared:[],recheck:[]},approval:[]}});
   return route.fulfill({json:{scope:{mode:'global_catalog_registry'},products:[{product_ref:'KPR-TEST-1',candidate_ref:'KSC-TEST-1',name:'Produit test',work_status:'approval_pending',requires_arbitration:true},{candidate_ref:'KSC-TEST-2',name:'Candidat seul'}],categories:[{key:'test',label:'Catégorie test',is_active:true,subcategories:[{key:'test-sub',label:'Sous-catégorie test',is_active:true}]}],summary:{registry_total:2,operator_arbitrations:1},registry_page:{total:2}}});
  }
  if(u.pathname.endsWith('/KPR-TEST-1/quality'))return route.fulfill({json:{product_ref:'KPR-TEST-1',frozen:!!hold,active_hold:hold,hold_history:history,reports:0,active_reports:0,notes}});
  if(u.pathname.endsWith('/KM/catalog/exposure'))return route.fulfill({json:{market:{code:'KM',currency:'KMF'},actor_capabilities:session.markets.find(m=>m.market_code==='KM')?.capabilities||[],exposure:[{product_id:productId,product_ref:'KPR-TEST-1',product_name:'Assortiment KM',decision_recorded:true,quality_frozen:!!hold,commercial_exposure:exposure}],ready_to_sell:{market:{code:'KM',currency:'KMF'},items:[],summary:{total:0},pagination:{total:0}}}});
  return route.fulfill({status:404});
 });
 await page.goto(ORIGIN+'/');
 const frame=page.frameLocator('iframe');
 await expect(frame.locator('#main')).toHaveText('Périmètre en attente.');
 const send=market=>page.locator('iframe').evaluate((f,m)=>f.contentWindow.postMessage({type:'km-v43-catalog-market',market:m},location.origin),market);
 return {frame,send,calls};
}
test('registre, taxonomie, dossier produit et retour, mutations inertes',async({page})=>{
 const {frame:f,send,calls}=await mount(page);
 expect(calls).toHaveLength(0);
 await send('ALL');
 await expect(f.getByRole('heading',{name:'Registre produits'})).toBeVisible();
 await f.getByRole('button',{name:'Taxonomie boutique'}).click();
 await expect(f.getByText('Catégorie test',{exact:true})).toBeVisible();
 await expect(f.getByRole('button',{name:'Créer la catégorie'})).toBeDisabled();
 await f.getByRole('button',{name:'Registre produits'}).click();
 const product=f.locator('[data-catalog-ref="KPR-TEST-1"]');
 await expect(product).toHaveClass('km-product-link');
 await expect(product.locator('.km-product-placeholder')).toHaveText('Photo non disponible');
 await expect(product.locator('.km-product-thumbnail')).toHaveCSS('width','48px');
 await expect(product.locator('img')).toHaveCount(0);
 await expect(product.locator('b')).toHaveCSS('display','block');
 await product.focus();
 await product.press('Enter');
 await expect(f.locator('dd').filter({hasText:/^Dossier serveur$/})).toHaveCount(1);
 await expect(f.locator('dd').filter({hasText:/^Dossier serveur$/})).toBeVisible();
 await expect(f.getByRole('button',{name:'Approuver la fiche'})).toBeDisabled();
 await expect(f.getByText('Consultation uniquement : autorisation Catalogue requise.')).toBeVisible();
 await expect(f.getByRole('button',{name:'Valider le Catalogue'})).toHaveCount(0);
 await f.getByRole('button',{name:'← Registre produits'}).click();
 await expect(f.getByRole('heading',{name:'Registre produits'})).toBeVisible();
 expect(calls.some(c=>c.query.includes('dossier_product_ref=KPR-TEST-1'))).toBe(true);
 expect(calls.every(c=>c.method==='GET')).toBe(true);
});
test('marché autorisé, dossier produit, masquage explicite et refus sans repli global',async({page})=>{
 const {frame:f,send,calls}=await mount(page);
 await send('KM');await expect(f.getByText('Assortiment KM',{exact:true})).toBeVisible();
 await expect(f.locator('.km-market-product summary .km-product-placeholder')).toHaveText('Photo non disponible');
 await expect(f.locator('.km-market-product summary .km-product-link small')).toHaveText('KPR-TEST-1');
 await f.locator('.km-market-product summary').click();
 await expect(f.locator('.km-market-product[open] dd').filter({hasText:/^KPR-TEST-1$/})).toBeVisible();
 await expect(f.locator('[data-market-decision]')).toHaveCount(0);
 await f.getByRole('button',{name:'Masqués',exact:true}).click();
 await expect(f.getByText('Assortiment KM',{exact:true})).toBeVisible();
 await f.getByRole('button',{name:'Suspendus',exact:true}).click();
 await expect(f.getByText('Aucun produit dans ce périmètre.')).toBeVisible();
 await f.getByRole('button',{name:'À revoir',exact:true}).click();
 await expect(f.getByText('Aucun produit dans ce périmètre.')).toBeVisible();
 await send('CM');await expect(f.getByRole('alert')).toHaveText('Accès refusé ou lecture indisponible.');
 expect(calls.some(c=>c.path.endsWith('/CM/catalog/exposure'))).toBe(false);
 expect(calls.some(c=>c.path==='/api/admin/workspaces/catalog')).toBe(false);
});
test('absence de destination interdit toute lecture catalogue',async({page})=>{
 const {frame:f,send,calls}=await mount(page,{...caps,destinations:[]});
 await send('ALL');await expect(f.getByRole('alert')).toHaveText('Accès refusé ou lecture indisponible.');
 expect([...new Set(calls.map(c=>c.path))]).toEqual(['/api/market-delegation/session/capabilities']);
});

test('la recherche et les états disponibles interrogent le registre canonique',async({page})=>{
 const {frame:f,send,calls}=await mount(page);
 await send('ALL');
 await f.getByLabel('Recherche',{exact:true}).fill('Produit test');
 await f.getByRole('button',{name:'Rechercher',exact:true}).click();
 await expect(f.getByLabel('Recherche',{exact:true})).toHaveValue('Produit test');
 await f.locator('select[data-catalog-status]').selectOption('approved');
 await expect(f.locator('select[data-catalog-status]')).toHaveValue('approved');
 const reads=calls.filter(c=>c.path==='/api/admin/workspaces/catalog'&&!c.query.includes('refinery_view'));
 expect(new URLSearchParams(reads.at(-1).query).get('search')).toBe('Produit test');
 expect(new URLSearchParams(reads.at(-1).query).get('status')).toBe('validated');
 expect(calls.every(c=>c.method==='GET')).toBe(true);
});

test('Catalogue ne monte aucun cadre historique dans Autres actions',async({page})=>{
 const assets=[];page.on('request',req=>{if(req.url().includes('/dashboards/canonical/'))assets.push(req.url());});
 const {frame:f,send,calls}=await mount(page);
 await send('KM');await expect(f.getByText('Assortiment KM',{exact:true})).toBeVisible();
 await f.locator('#other-actions summary').click();
 await expect(f.locator('iframe')).toHaveCount(0);
 await expect(f.getByRole('button',{name:'Offres et stock locaux'})).toHaveCount(0);
 expect(assets).toEqual([]);
 expect(calls.every(call=>call.method==='GET')).toBe(true);
});

test('Catalogue pays : geste depuis la fiche, relecture exacte, prix natif sur action explicite',async({page})=>{
 const grants={role:'market_operator',destinations:['catalog'],markets:[{market_code:'KM',capabilities:['catalog.read','catalog.expose','pricing.decide','pricing.activate']}]};
 const {frame:f,send,calls}=await mount(page,grants,{writable:true});
 await send('KM');await f.locator('.km-market-product summary').click();
 page.once('dialog',d=>d.accept());
 await f.getByRole('button',{name:'Exposer',exact:true}).click();
 await expect(f.getByText('État relu sur le marché.',{exact:true})).toBeVisible();
 await expect(f.locator('[data-label="Exposition"]')).toHaveText('Exposé');
 expect(calls.filter(c=>c.method!=='GET')).toEqual([{method:'PUT',path:'/api/market-delegation/markets/KM/catalog/exposure/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',body:{commercial_exposure:'ENABLED'}}]);
 await f.getByRole('button',{name:'Marchés & prix',exact:true}).click();
 await f.getByRole('button',{name:'Décider les prix pays',exact:true}).click();
 await expect(f.getByRole('heading',{name:'Catalogue des prix'})).toBeVisible();
 await expect(f.locator('iframe')).toHaveCount(0);
 await f.getByRole('button',{name:'Fermer',exact:true}).click();
 expect(calls.filter(c=>c.method!=='GET')).toHaveLength(1);
});

test('Catalogue global : accroche et approbation relues, aucun writer marché',async({page})=>{
 const {frame:f,send,calls}=await mount(page,caps,{globalWrite:true});
 await send('ALL');await f.locator('[data-catalog-ref="KPR-TEST-1"]').click();
 const actions=f.locator('[data-global-catalog-actions]');
 await actions.getByText('Présentation éditoriale',{exact:true}).click();
 await actions.getByLabel('Accroche boutique (240 caractères)').fill('Une présentation utile.');
 await actions.getByRole('button',{name:'Enregistrer l’accroche'}).click();
 await expect(actions.getByText('État enregistré et relu.')).toBeVisible();
 await actions.getByRole('button',{name:'Actualiser la fiche'}).click();
 await actions.getByText('Approbation Catalogue',{exact:true}).click();
 await expect(actions.getByRole('button',{name:'Valider le Catalogue'})).toBeDisabled();
 await actions.getByRole('button',{name:'Contrôler les prérequis'}).click();
 await expect(actions.getByText('Prérequis techniques satisfaits.')).toBeVisible();
 await actions.getByLabel('Je confirme avoir relu le titre, la description, les médias et le classement.').check();
 await actions.getByRole('button',{name:'Valider le Catalogue'}).click();
 await expect(actions.getByText('État enregistré et relu.')).toBeVisible();
 expect(calls.filter(c=>c.method!=='GET').map(c=>c.path)).toEqual(['/api/admin/workspaces/catalog/products/KPR-TEST-1/update','/api/admin/workspaces/catalog/approval/KPR-TEST-1/approve']);
});

test('Catalogue global : classement et qualité relus sans écrire un marché',async({page})=>{
 const {frame:f,send,calls}=await mount(page,caps,{globalWrite:true});
 await send('ALL');await f.locator('[data-catalog-ref="KPR-TEST-1"]').click();
 const a=f.locator('[data-global-catalog-actions]');
 const reload=()=>a.getByRole('button',{name:'Actualiser la fiche'}).click();
 await a.getByText('Classement boutique',{exact:true}).click();
 await a.getByLabel('Catégorie boutique',{exact:true}).selectOption('test');
 await a.getByLabel('Sous-catégorie boutique',{exact:true}).selectOption('test-sub');
 await a.getByRole('button',{name:'Enregistrer le classement'}).click();
 await expect(a.getByText('État enregistré et relu.')).toBeVisible();await reload();
 await a.getByText('Qualité et gel des ventes',{exact:true}).click();
 await a.getByLabel('Remarque qualité',{exact:true}).fill('Contrôle qualité demandé.');
 await a.getByRole('button',{name:'Enregistrer la remarque'}).click();
 await expect(a.getByText('État enregistré et relu.')).toBeVisible();await reload();
 await a.getByText('Qualité et gel des ventes',{exact:true}).click();
 await a.getByLabel('Motif de gel',{exact:true}).selectOption('quality_review');
 await a.getByLabel('Justification du gel',{exact:true}).fill('Contrôle qualité nécessaire.');
 await a.getByLabel('Je confirme le gel des ventes sur tous les marchés.').check();
 await a.getByRole('button',{name:'Geler les ventes',exact:true}).click();
 await expect(a.getByText('État enregistré et relu.')).toBeVisible();await reload();
 await a.getByText('Qualité et gel des ventes',{exact:true}).click();
 await expect(a.getByText('Ventes gelées globalement',{exact:true})).toBeVisible();
 await a.getByLabel('Motif de levée du gel',{exact:true}).fill('Contrôle qualité terminé.');
 await a.getByLabel('Je confirme la levée du gel global.').check();
 await a.getByRole('button',{name:'Lever le gel',exact:true}).click();
 await expect(a.getByText('État enregistré et relu.')).toBeVisible();
 expect(calls.filter(c=>c.method!=='GET').map(c=>c.path)).toEqual(['classify','quality/note','quality/freeze','quality/release'].map(x=>'/api/admin/workspaces/catalog/products/KPR-TEST-1/'+x));
});
