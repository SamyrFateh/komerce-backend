/** @test-kind e2e @test-runner playwright @test-requires none */
const {test,expect}=require('@playwright/test');const path=require('node:path');
const bridge=file=>path.join(__dirname,'../../public/dashboards/v44/bridge',file);
const ALL=['pilot','ops','action','commerce','orders','clients','communications','catalog','stock','cash','eco','markets','sourcing','hub','shipping','relay','users','providers','settings','docs'];
async function mount(page,role,keys=ALL,width=1440){
 await page.setViewportSize({width,height:800});
 await page.setContent('<body><header><span class="brand">komerce</span><span class="tag">BACK-OFFICE</span><div class="grow"></div><button>Déconnexion</button></header><aside id="nav"></aside><main id="main"></main></body>');
 await page.addStyleTag({path:bridge('transaction-forms.css')});await page.addStyleTag({content:'body{margin:0}body>header{display:flex;align-items:center}.grow{flex:1}'});await page.addScriptTag({path:bridge('post-navigation.js')});
 await page.evaluate(({role,keys})=>{
  const N=window.KomerceV44PostNavigation,model=N.compose(role,keys),caps={central:role==='admin',markets:[{market_code:'KM',capabilities:['operations.read']}]};window.visites=[];let page='pilot',station=null;
  if(!keys.includes(page))page=model.home;
  const draw=()=>N.mountShell(document.getElementById('nav'),model,role,keys,page,key=>model.labels[key]||key,key=>{page=key;station=null;window.visites.push(key);draw();},{caps,active:'post',shippingStation:station,open:entry=>{page=entry.page;window.visites.push(entry.page);draw();},openShipping:id=>{page='shipping';station=id;window.visites.push('shipping:'+id);draw();},market:()=>'KM',openAssistant:()=>{}});draw();
 },{role,keys});
}
const row=page=>page.locator('[data-v44-direction-links]:visible');
test('Direction : une rubrique ouvre son premier écran, ses entrées restent dessous, sans volet à déplier',async({page})=>{
 await mount(page,'admin');
 await expect(page.locator('[data-v44-domain]')).toHaveText(['Accueil','Commandes','Produits','Logistique','Argent','Réseau','Réglages & aide']);
 await expect(row(page).locator('button,a')).toHaveText(['Pilotage global','Alertes & exceptions','Chaîne opérationnelle']);
 await page.getByRole('button',{name:'Logistique',exact:true}).click();
 await expect(row(page).locator('button,a')).toHaveText(['Hub','Entrepôt','Écran mural','Poste de scan','Expéditions internationales','Douane & logistique locale','Relais']);
 await page.getByRole('button',{name:'Douane & logistique locale'}).click();
 await expect(page.locator('[data-v44-shipping-entry=customs]')).toHaveAttribute('aria-current','page');
 await expect(page.locator('[data-v44-domain=logistics]')).toHaveAttribute('aria-current','true');
 expect(await page.evaluate(()=>window.visites)).toEqual(['hub','shipping:customs']);
 await page.getByRole('button',{name:'Commandes',exact:true}).first().click();
 await expect(page.getByRole('link',{name:'Commande 360°'})).toHaveAttribute('href','/dashboards/v44/bridge/commande-360.html?market=KM');
 await expect(page.locator('#nav details')).toHaveCount(0);
});
test('Poste d’exécution : une seule ligne, aucune rubrique, seulement ses entrées',async({page})=>{
 await mount(page,'agent_hub',['hub','action','docs']);
 await expect(page.locator('[data-v44-domains]')).toHaveCount(0);
 await expect(row(page).locator('button,a')).toHaveText(['Bureau du responsable','Entrepôt','Écran mural','Poste de scan','Commande 360°','Alertes transversales','docs']);
});
test('Écran étroit : les rubriques passent dessous, rien ne déborde ; téléphone : le menu mobile seul',async({page})=>{
 for(const width of [1240,900,600]){await mount(page,'market_operator',ALL,width);expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(0);await expect(page.locator('[data-v44-domain=settings]')).toBeAttached();}
 await page.evaluate(()=>document.body.classList.add('km-mobile-m1'));
 await expect(page.locator('[data-v44-domains]')).toBeHidden();await expect(page.locator('[data-v44-post-sidebar]')).toBeHidden();
});
