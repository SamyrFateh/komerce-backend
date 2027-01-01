/**
 * @e2e v44-visite-guidee.spec.js
 * @feature dashboard
 * @brief Visite guidée : parcourir toutes les étapes en images sans commande ni écriture, sur ordinateur et téléphone.
 */
'use strict';
const {test,expect}=require('@playwright/test');
const fs=require('node:fs'),path=require('node:path');
const PUBLIC=path.join(__dirname,'../../public'),TYPES={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.woff2':'font/woff2'};

for(const width of [1440,390])test('Visite complète sans commande '+width,async({page})=>{
 const calls=[];await page.setViewportSize({width,height:900});
 await page.route('http://visite.test/**',route=>{const url=new URL(route.request().url());
  if(url.pathname.startsWith('/api/')){calls.push(route.request().method()+' '+url.pathname);const body=url.pathname.endsWith('capabilities')?{role:'market_operator',destinations:['catalog'],markets:[{market_code:'CM',capabilities:['operations.read']}]}:url.pathname==='/api/auth/me'?{id:'u1'}:{orders:[]};return route.fulfill({json:body});}
  const file=path.join(PUBLIC,url.pathname);return fs.existsSync(file)?route.fulfill({contentType:TYPES[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)}):route.fulfill({status:404,body:''});});
 await page.goto('http://visite.test/dashboards/v44/bridge/commande-360.html');
 await expect(page.getByRole('button',{name:'Cameroun'})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:'Les deux'}).click();const before=calls.length;await page.getByRole('button',{name:'Commencer la visite'}).click();
 await expect(page.locator('#steps button')).toHaveCount(15);await expect(page.locator('#current h2')).toHaveText('Vérifier le relais');
 for(let i=2;i<=15;i++){await page.getByRole('button',{name:'Suivant'}).click();await expect(page.locator('#current')).toContainText('Étape '+i+' sur 15');
  const image=page.locator('#current .shots img').first();await image.scrollIntoViewIfNeeded();await expect.poll(()=>image.evaluate(e=>e.naturalWidth)).toBeGreaterThan(0);}
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 await page.locator('#steps button').filter({hasText:'Encaisser'}).click();await expect(page.locator('#current h2')).toHaveText('Encaisser');
 await page.getByRole('button',{name:'Quitter'}).click();await expect(page.locator('#home')).toBeVisible();await expect(page.getByRole('button',{name:/^Reprendre/})).toBeHidden();
 expect(calls.slice(before)).toEqual([]);
});

for(const width of [1440])test('Recette du responsable : constat, problème expliqué, reprise et bilan '+width,async({page})=>{
 const writes=[];await page.setViewportSize({width,height:900});let team=2;
 await page.route('http://visite.test/**',route=>{const req=route.request(),url=new URL(req.url());
  if(url.pathname.startsWith('/api/')){if(req.method()!=='GET')writes.push(url.pathname);
   if(url.pathname.endsWith('capabilities'))return route.fulfill({json:{role:'market_operator',destinations:['pilot','markets','catalog'],markets:[{market_code:'CM',capabilities:['operations.read','dashboard.market.read','team.read','catalog.expose']}]}});
   if(url.pathname.endsWith('/auth/me'))return route.fulfill({json:{id:'u1'}});
   if(url.pathname.endsWith('/team'))return route.fulfill({json:{members:Array.from({length:team},()=>({status:'active'}))}});
   if(url.pathname.endsWith('/guided-journey/orders/CM-CM01-AB12CD'))return route.fulfill({json:{reference:'CM-CM01-AB12CD',market:{code:'CM'},circuit:'local',payment_status:'paid',status:'confirmed',facts:{local_units:1,local_received:0}}});
   return route.fulfill({status:404,json:{}});}
  const file=path.join(PUBLIC,url.pathname);return fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({contentType:TYPES[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)}):route.fulfill({contentType:'text/html; charset=utf-8',body:'<main>écran</main>'});});
 const url='http://visite.test/dashboards/v44/bridge/commande-360.html?recette=1&market=CM';await page.goto(url);
 const box=page.locator('#recipe'),card=box.locator('[data-mission]');
 await expect(page.locator('#title')).toHaveText('Ma recette de responsable');await expect(card.locator('h2')).toHaveText('Commander dans ma boutique');
 await box.getByRole('button',{name:'Voir une commande complète'}).click();const film=page.locator('dialog.film');await expect(film.getByRole('button',{name:'Le client commande'})).toBeVisible();await expect(film.locator('ol button')).toHaveCount(14);
 await film.getByRole('button',{name:'Fermer'}).click();await expect(film).toHaveCount(0);
 // La recette part d'une vraie commande : référence contrôlée, puis étapes de son circuit seulement.
 const ref=card.getByLabel('Référence de votre commande'),go=card.getByRole('button',{name:'Suivre cette commande'});
 await ref.fill('KM-KM01-AB12CD');await go.click();await expect(card).toContainText('Indiquez une référence de ce pays');await ref.fill('cm-cm01-ab12cd');await go.click();
 await expect(card.locator('h2')).toHaveText('Lire la situation de mon marché');await expect(box.locator('nav button').filter({hasText:'La dédouaner'})).toContainText('Sans objet');
 await expect.poll(()=>card.locator('img').evaluate(e=>{e.scrollIntoView();return e.naturalWidth;})).toBeGreaterThan(0);
 // « Ça marche » suffit ; la mission suivante s'ouvre avec le relevé du serveur.
 await card.getByRole('button',{name:'Ça marche'}).click();await expect(card.locator('h2')).toHaveText('Vérifier mon équipe');await expect(card).toContainText('Personnes dans l’équipe : 2');
 await card.getByRole('button',{name:'Problème'}).click();const keep=card.getByRole('button',{name:'Enregistrer et continuer'});await expect(keep).toBeDisabled();
 await card.getByRole('textbox',{name:'Qu’est-ce qui ne va pas ?'}).fill('Il manque un agent');await keep.click();
 // Droit absent : la mission le dit et n'offre aucun geste.
 await box.locator('nav button').filter({hasText:'Vérifier mes relais'}).click();await expect(card).toContainText('n’a pas ce droit');await expect(card.getByRole('link',{name:'Ouvrir l’écran'})).toHaveCount(0);
 // Reprise après rechargement, puis bilan.
 await page.goto(url);await expect(box.locator('nav [data-verdict=ok]')).toHaveCount(2);await box.getByRole('button',{name:'Mon bilan'}).click();
 await expect(card).toContainText('Il manque un agent');expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 // La barre suit la mission ouverte dans l'écran natif.
 await box.locator('nav button').filter({hasText:'Vérifier mon équipe'}).click();await expect(card).toContainText('Personnes dans l’équipe : 2');await card.getByRole('link',{name:'Ouvrir l’écran'}).click();await page.waitForURL('**/admin#page=markets&market=CM');team=3;
 await page.addScriptTag({url:'/dashboards/v44/bridge/manager-recipe.js'});
 await page.evaluate(()=>{const json=u=>fetch(u).then(r=>r.json());return json('/api/market-delegation/session/capabilities').then(caps=>window.V44ManagerRecipe.mountBar({caps,json,owner:'u1',page:()=>'markets'}));});
 const bar=page.locator('[data-v44-guide=marche]');await expect(bar).toContainText('Vérifier mon équipe');await bar.getByRole('button',{name:'Ça marche'}).click();
 await expect(bar.locator('.v44-guide-said')).toContainText('Personnes dans l’équipe : 2 → 3');expect(writes).toEqual([]);
});

test('Responsable réel : sa recette seule, sans la commande de recette',async({page})=>{
 await page.route('http://visite.test/**',route=>{const url=new URL(route.request().url());
  if(url.pathname.startsWith('/api/'))return url.pathname.endsWith('capabilities')?route.fulfill({json:{role:'market_operator',guidedRecipe:false,managerRecipe:true,destinations:['orders','pilot'],markets:[{market_code:'CG',capabilities:['operations.read','dashboard.market.read']}]}}):url.pathname.endsWith('/auth/me')?route.fulfill({json:{id:'u2'}}):route.fulfill({status:404,json:{}});
  const file=path.join(PUBLIC,url.pathname);return fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({contentType:TYPES[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)}):route.fulfill({contentType:'text/html; charset=utf-8',body:'<main>poste</main>'});});
 await page.goto('http://visite.test/dashboards/v44/bridge/commande-360.html');
 await expect(page.locator('#title')).toHaveText('Ma recette de responsable');await expect(page.locator('#home')).toBeHidden();await expect(page.locator('#recipe')).toContainText('Congo');
 await page.getByRole('button',{name:'Quitter'}).click();await page.waitForURL('**/admin**');
});

test('Ma recette sur téléphone : explication claire, aucune mission, puis ouverture sur grand écran',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await page.route('http://visite.test/**',route=>{const url=new URL(route.request().url());
  if(url.pathname.startsWith('/api/'))return url.pathname.endsWith('capabilities')?route.fulfill({json:{role:'market_operator',guidedRecipe:false,managerRecipe:true,destinations:['orders','pilot'],markets:[{market_code:'CG',capabilities:['operations.read','dashboard.market.read']}]}}):url.pathname.endsWith('/auth/me')?route.fulfill({json:{id:'u2'}}):route.fulfill({status:404,json:{}});
  const file=path.join(PUBLIC,url.pathname);return fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({contentType:TYPES[path.extname(file)]||'application/octet-stream',body:fs.readFileSync(file)}):route.fulfill({status:404,body:''});});
 await page.goto('http://visite.test/dashboards/v44/bridge/commande-360.html');const box=page.locator('#recipe');
 await expect(box.locator('h2')).toHaveText('La recette se fait sur un ordinateur');await expect(box.locator('nav')).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 await page.setViewportSize({width:1280,height:800});await expect(box.locator('nav')).toHaveCount(1);
});
