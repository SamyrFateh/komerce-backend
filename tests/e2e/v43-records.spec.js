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
    if(p==='/api/admin/dashboard/orders/index'||p==='/api/admin/dashboard/orders/index/market/KM'){
      const tab=url.searchParams.get('tab'), search=url.searchParams.get('search')||'', n=Number(url.searchParams.get('page'));
      const references={all:ref,blocked:'KBLOCK1',pending_payment:'KPEND01',history:'KHIST01'};
      const reference=references[tab];
      const entries=reference&&reference.includes(search)?[{reference,market_code:'KM',status:tab==='history'?'collected':tab==='pending_payment'?'pending':'available',ordered_units:3}]:[];
      return route.fulfill({json:{scope:p.endsWith('/KM')?{mode:'market',market:{code:'KM'}}:{mode:'global',market:null},simulation:null,data_quality:{scope_enforced:true},query:{tab,search},pagination:{page:n,page_size:25,total:entries.length,total_pages:entries.length?1:0},orders:entries}});
    }
    if(p==='/api/admin/entities/orders/'+ref)return route.fulfill({json:{order:{reference:ref,status:'available',market:{code:'KM'}},items:[{product_name:'Article A',quantity:1}]}});
    if(p==='/api/admin/communications')return route.fulfill({json:{market_code:url.searchParams.get('market'),records:[],total:0}});
    if(p==='/api/admin/entities/clients'){
      const active=url.searchParams.get('sort')==='recent';
      const name=url.searchParams.get('page')==='2'?'Client B':'Client A';
      const clients=name.includes(url.searchParams.get('search')||'')?[{name,phone:'+2693210000',orders_total:1,last_order_at:active?'2026-12-01T10:00:00Z':null}]:[];
      return route.fulfill({json:{scope:{mode:'global'},pagination:{total_pages:2},clients}});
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
  await orders.getByRole('button',{name:'Ouvrir ↗'}).click();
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
  await page.getByRole('button',{name:'Ouvrir ↗'}).click();
  await expect(page.getByRole('heading',{name:'Client 360'})).toBeVisible();
  await page.getByRole('button',{name:'Retour aux clients'}).click();
  await expect(page.getByText('Page 2 sur 2')).toBeVisible();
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
  await clients.getByRole('button',{name:'Ouvrir ↗'}).click();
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
  await expect(page.getByText('2026-12-01T10:00:00Z',{exact:true})).toBeVisible();
  const search=page.getByRole('searchbox',{name:'Rechercher dans les dossiers'});
  await search.fill('Aucun');
  await expect(page.getByText('Aucun résultat.',{exact:true})).toBeVisible();
  await expect(search).toHaveValue('Aucun');
  const last=queries.filter(url=>url.pathname==='/api/admin/entities/clients').at(-1);
  expect(last.searchParams.get('search')).toBe('Aucun');
  expect(last.searchParams.get('sort')).toBe('recent');
});

test('l’entrée standard des commandes masque le contrôle G01, la recette le conserve',async({page})=>{
  const orders='/dashboards/v43/orders/index.html';
  await mount(page,core,orders);
  await expect(page.getByText(ref,{exact:true})).toBeVisible();
  for(const [name,reference] of [['Bloquées','KBLOCK1'],['Paiement en attente','KPEND01'],['Historique','KHIST01']]){
    await page.getByRole('button',{name,exact:true}).click();
    await expect(page.getByText(reference,{exact:true})).toBeVisible();
    await expect(page.getByText(ref,{exact:true})).toHaveCount(0);
  }
  await page.getByRole('button',{name:'Toutes',exact:true}).click();
  await expect(page.getByText(ref,{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Ouvrir la recette checkout'})).toHaveCount(0);
  await page.goto(origin+orders+'?recette=1');
  await expect(page.getByRole('button',{name:'Ouvrir la recette checkout'})).toBeVisible();
});

test('Commandes : recherche serveur et population de chaque onglet',async({page})=>{
  const queries=await mount(page,core,'/dashboards/v43/orders/index.html');
  await expect(page.getByText(ref,{exact:true})).toBeVisible();
  await expect(page.locator('[data-record-results] tbody tr')).toHaveCount(1);
  const search=page.getByRole('searchbox',{name:'Rechercher dans les dossiers'});
  await search.fill('ABSENT');
  await expect(page.getByText('Aucun résultat.',{exact:true})).toBeVisible();
  const last=queries.filter(x=>x.pathname==='/api/admin/dashboard/orders/index').at(-1);
  expect(last.searchParams.get('search')).toBe('ABSENT');
  expect(last.searchParams.get('tab')).toBe('all');
});
