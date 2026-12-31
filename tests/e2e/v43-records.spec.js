'use strict';
/** @e2e v43-records.spec.js — Dossiers, autorité de lecture et retour depuis Communications. */
const path=require('node:path');
const {test,expect}=require('@playwright/test');
const origin='http://komerce.test';
const files=path.join(__dirname,'../../public/dashboards/v43');
const core={role:'admin',central:true,destinations:['pilot','orders','clients','communications'],markets:[{market_code:'KM',capabilities:[]},{market_code:'CG',capabilities:[]}]};
const ref='K000001';
const clientId='11111111-1111-4111-8111-111111111111';

async function mount(page,session=core,open='/admin/v43'){
  const queries=[];
  await page.route(origin+'/**',async route=>{
    const url=new URL(route.request().url());
    const p=url.pathname;
    if(route.request().method()!=='GET')return route.fulfill({status:405});
    if(p==='/admin/v43')return route.fulfill({path:path.join(files,'index.html')});
    if(p.startsWith('/dashboards/v43/'))return route.fulfill({path:path.join(files,p.slice('/dashboards/v43/'.length))});
    queries.push(url);
    if(p==='/api/auth/me')return route.fulfill({json:{role:'admin',full_name:'Compte test'}});
    if(p==='/api/market-delegation/session/capabilities')return route.fulfill({json:session});
    if(p==='/api/admin/dashboard/orders')return route.fulfill({json:{scope:{mode:'global'},priority_orders:[{reference:ref,status:'available',market_code:'KM'}]}});
    if(p==='/api/admin/dashboard/orders/market/KM')return route.fulfill({json:{scope:{mode:'market',market:{code:'KM'}},priority_orders:[{reference:ref,status:'available',payment_status:'paid'}]}});
    if(p==='/api/admin/entities/orders/'+ref)return route.fulfill({json:{order:{reference:ref,status:'available',market:{code:'KM'}},items:[{product_name:'Article A',quantity:1}]}});
    if(p==='/api/admin/communications')return route.fulfill({json:{market_code:url.searchParams.get('market'),records:[],total:0}});
    if(p==='/api/admin/entities/clients'){
      const active=url.searchParams.get('sort')==='recent';
      const name=url.searchParams.get('page')==='2'?'Client B':'Client A';
      const clients=name.includes(url.searchParams.get('search')||'')?[{name,phone:'+2693210000',orders_total:1,last_order_at:active?'2026-12-01T10:00:00Z':null}]:[];
      const page=Number(url.searchParams.get('page')||'1');
      const total=clients.length?26:0;
      return route.fulfill({json:{scope:{mode:'global'},pagination:{page,page_size:25,total,total_pages:Math.ceil(total/25)},clients}});
    }
    if(p==='/api/admin/entities/clients/%2B2693210000')return route.fulfill({json:{scope:{mode:'global'},client:{name:'Client B',phone:'+2693210000'},summary:{orders_total:1},orders:[],...(url.searchParams.get('include_communications_context')==='1'?{communications:{client_id:clientId}}:{})}});
    return route.fulfill({status:404});
  });
  await page.goto(origin+open);
  return queries;
}

test('Commande 360 vers le registre exact et retour au même dossier',async({page})=>{
  const queries=await mount(page);
  await page.locator('#market').selectOption('KM');
  await page.locator('#km-global-navigation .km-domains').getByRole('button',{name:'Dossiers'}).click();
  const orders=page.frameLocator('iframe[title="Commandes"]');
  await orders.getByRole('button',{name:'Ouvrir la commande '+ref}).click();
  await orders.getByRole('button',{name:'Articles',exact:true}).click();
  await expect(orders.getByText('Article A')).toBeVisible();
  await orders.getByRole('button',{name:'Ouvrir le registre'}).click();
  const comm=page.frameLocator('iframe[title="Documents & notifications"]');
  await expect(comm.getByText('Commande '+ref,{exact:true})).toBeVisible();
  const request=queries.find(url=>url.pathname==='/api/admin/communications');
  expect(request.searchParams.get('market')).toBe('KM');
  expect(request.searchParams.get('order_reference')).toBe(ref);
  await comm.getByRole('button', { name: /^Retour à / }).click();
  await expect(orders.getByText('Article A')).toBeVisible();
  await expect(page.locator('#market')).toHaveValue('KM');
});

test('Annuaire clients : pagination, dossier central, retour à la même page',async({page})=>{
  await mount(page,core,'/dashboards/v43/clients/index.html');
  await expect(page.getByText('Client A')).toBeVisible();
  await page.getByRole('button',{name:'Suivant'}).click();
  await expect(page.getByText('Client B')).toBeVisible();
  await page.getByRole('button',{name:'Ouvrir le dossier client Client B'}).click();
  await expect(page.getByRole('heading',{name:'Client 360'})).toBeVisible();
  await page.getByRole('button',{name:'Retour aux clients'}).click();
  await expect(page.getByText('Page 2 sur 2')).toBeVisible();
  await expect(page.getByRole('button',{name:'Ouvrir le dossier client Client B'})).toBeFocused();
});

test('Dossiers : accès refusé sans capacité, aucune lecture métier',async({page})=>{
  const queries=await mount(page,{...core,destinations:[]},'/dashboards/v43/clients/index.html');
  await expect(page.getByText('Accès indisponible.')).toBeVisible();
  expect(queries.map(url=>url.pathname)).toEqual(['/api/market-delegation/session/capabilities']);
});

test('Client 360 ouvre les émissions du compte et conserve le dossier au retour',async({page})=>{
  const queries=await mount(page);
  await page.locator('#km-global-navigation .km-domains').getByRole('button',{name:'Dossiers'}).click();
  await page.locator('#nav .km-destinations').getByRole('button',{name:'Clients',exact:true}).click();
  const clients=page.frameLocator('iframe[title="Clients"]');
  await clients.getByRole('button',{name:'Ouvrir le dossier client Client A'}).click();
  await clients.getByRole('button',{name:'Historique',exact:true}).click();
  await clients.getByRole('button',{name:'Ouvrir le registre'}).click();
  const comm=page.frameLocator('iframe[title="Documents & notifications"]');
  await expect(comm.getByText('Client sélectionné',{exact:true})).toBeVisible();
  const request=queries.find(url=>url.pathname==='/api/admin/communications');
  expect(Object.fromEntries(request.searchParams)).toEqual({limit:'200',offset:'0',client_id:clientId});
  await comm.getByRole('button', { name: /^Retour à / }).click();
  await expect(clients.getByRole('heading',{name:'Client 360'})).toBeVisible();
  await expect(clients.getByRole('button',{name:'Historique',exact:true})).toHaveClass('on');
});

test('Clients : onglet Activité récente et recherche envoyés au lecteur canonique',async({page})=>{
  const queries=await mount(page,core,'/dashboards/v43/clients/index.html');
  await page.getByRole('button',{name:'Activité récente',exact:true}).click();
  await expect(page.getByText('01/12/2026',{exact:true})).toBeVisible();
  const search=page.getByRole('searchbox',{name:'Rechercher dans les dossiers'});
  await search.fill('Aucun');
  await expect(page.getByText('Aucun résultat.',{exact:true})).toBeVisible();
  await expect(search).toHaveValue('Aucun');
  const last=queries.filter(url=>url.pathname==='/api/admin/entities/clients').at(-1);
  expect(last.searchParams.get('search')).toBe('Aucun');
  expect(last.searchParams.get('sort')).toBe('recent');
});

test('l’entrée standard des commandes n’offre aucun ancien outil de recette',async({page})=>{
  const orders='/dashboards/v43/orders/index.html';
  await mount(page,core,orders);
  await expect(page.getByText(ref,{exact:true})).toBeVisible();
  for(const name of ['Bloquées','Paiement en attente','Historique']){
    await page.getByRole('button',{name,exact:true}).click();
    await expect(page.locator('[data-projection="non-projete"]')).toBeVisible();
    await expect(page.getByText(ref,{exact:true})).toHaveCount(0);
  }
  await page.getByRole('button',{name:'Toutes',exact:true}).click();
  await expect(page.getByText(ref,{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Ouvrir la recette checkout'})).toHaveCount(0);
  // Les anciens outils de recette n'existent plus : l'adresse ouvre la liste ordinaire.
  await page.goto(origin+orders+'?recette=1');
  await expect(page.getByText(ref,{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Ouvrir la recette checkout'})).toHaveCount(0);
});

test('registre Commandes : identité, statut exact et reflow aux trois résolutions',async({page})=>{
  const queries=await mount(page,core,'/dashboards/v43/orders/index.html');
  const identity=page.getByRole('button',{name:'Ouvrir la commande '+ref});
  await expect(identity).toBeVisible();
  await expect(page.locator('.km-business-register')).toContainText('Disponible au relais');
  await expect(page.locator('.km-business-register [title="available"]')).toHaveCount(1);
  await expect(page.locator('.km-business-register thead th')).toHaveCount(4);
  for(const width of [1440,900,390]){
    await page.setViewportSize({width,height:900});
    const table=page.locator('.km-business-register table');
    await expect(table).toBeVisible();
    await expect(table.locator('tbody tr').first()).toHaveCSS('display',width===390?'grid':'table-row');
    expect(await table.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  }
  await identity.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading',{name:'Commande 360'})).toBeVisible();
  await expect(page.getByText('Disponible au relais',{exact:true})).toBeVisible();
  await expect(page.getByText('available',{exact:true})).toHaveCount(0);
  expect(queries.filter(u=>u.pathname==='/api/admin/entities/orders/'+ref)).toHaveLength(1);
  await page.getByRole('button',{name:'Retour aux commandes'}).click();
  await expect(identity).toBeVisible();
  await expect(identity).toBeFocused();
});
