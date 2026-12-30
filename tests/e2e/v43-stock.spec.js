'use strict';
/** @e2e v43-stock.spec.js — scope marché, familles de lecture, refus. */
const path=require('node:path');
const {test,expect}=require('@playwright/test');
const origin='http://komerce.test';
const files=path.join(__dirname,'../../public/dashboards/v43');

async function mount(page,session,reads){
  await page.route(origin+'/**',async route=>{
    const {pathname}=new URL(route.request().url());
    if(route.request().method()!=='GET')return route.fulfill({status:405});
    if(pathname.startsWith('/dashboards/v43/'))return route.fulfill({path:path.join(files,pathname.slice('/dashboards/v43/'.length))});
    if (!pathname.includes('/assets/flags/')) reads.push(pathname);
    if(pathname==='/api/market-delegation/session/capabilities')return route.fulfill({json:session});
    if(pathname==='/api/markets/KM/local-stock')return route.fulfill({json:{market:{code:'KM'},stock:[{name:'Casque',commercial_exposure:'ENABLED',qty_physical:3}]}});
    if(pathname==='/api/markets/CG/local-stock')return route.fulfill({json:{market:{code:'CG'},stock:[{name:'Lampe',commercial_exposure:'ENABLED',qty_physical:1}]}});
    if(pathname==='/api/unsold')return route.fulfill({json:[{product_name:'Câble',status:'available',channel:'reseller',client_phone:'information non disponible'}]});
    return route.fulfill({status:404});
  });
  await page.goto(origin+'/dashboards/v43/stock/index.html');
}
const central={role:'admin',central:true,destinations:['stock'],markets:[{market_code:'KM'},{market_code:'CG'}]};
async function selectMarket(page,market){
  await page.evaluate(code=>window.postMessage({type:'km-v43-stock-market',market:code},location.origin),market);
}

test('Stock local : un seul marché après sélection et registre invendus borné',async({page})=>{
  const reads=[];
  await mount(page,central,reads);
  await expect(page.getByRole('button',{name:'Lampe',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Lampe',exact:true}).locator('.km-product-placeholder')).toHaveText('Sans photo');
  await expect(page.getByRole('button',{name:'Lampe',exact:true}).locator('.km-product-thumbnail')).toHaveCSS('width','48px');
  await expect(page.locator('tr').filter({has:page.getByRole('button',{name:'Lampe',exact:true})}).locator('[data-label="Marché"]')).toHaveText('Congo');
  await selectMarket(page,'KM');
  await expect(page.getByRole('button',{name:'Lampe',exact:true})).toHaveCount(0);
  await expect(page.locator('tr').filter({has:page.getByRole('button',{name:'Casque',exact:true})}).locator('[data-label="Stock physique"]')).toHaveText('3');
  await page.getByRole('button',{name:'Invendus'}).click();
  await expect(page.getByText('Registre de tous les marchés autorisés.',{exact:false})).toBeVisible();
  expect(reads).toContain('/api/unsold');
  await selectMarket(page,'ALL');
  await expect(page.getByText('Câble')).toBeVisible();
  await expect(page.getByText('information non disponible')).toHaveCount(0);
  expect(reads.at(-1)).toBe('/api/unsold');
});

test('Stock local : un rôle non ouvert ne déclenche aucune lecture de données',async({page})=>{
  const reads=[];
  await mount(page,{...central,role:'support',central:false},reads);
  await expect(page.getByText('Accès indisponible.')).toBeVisible();
  expect(reads).toEqual(['/api/market-delegation/session/capabilities']);
});

test('Stock local : recherche et retour du détail sur la même liste',async({page})=>{
  const reads=[];
  await mount(page,central,reads);
  const search=page.getByRole('searchbox',{name:'Rechercher dans les dossiers'});
  await search.fill('Casque');
  await expect(page.getByRole('button',{name:'Lampe',exact:true})).toHaveCount(0);
  await expect(page.getByText('1 dossier(s) affiché(s)')).toBeVisible();
  const before=reads.length;
  await page.getByRole('button',{name:'Casque',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Casque · Comores'})).toBeVisible();
  await expect(page.getByText('Unités physiques',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Retour au stock'}).click();
  await expect(search).toHaveValue('Casque');
  expect(reads).toHaveLength(before);
});


test('Stock local : un média projeté en erreur garde une identité utilisable',async({page})=>{
 const reads=[];
 // A server-projected URL is not proof of an available image.
 await page.route('https://media.example.test/stock-broken.jpg',route=>route.fulfill({status:404}));
 await mount(page,central,reads);
 await page.route(origin+'/api/markets/KM/local-stock',route=>route.fulfill({json:{market:{code:'KM'},stock:[{name:'Casque',commercial_exposure:'ENABLED',qty_physical:3,image_url:'https://media.example.test/stock-broken.jpg'}]}}));
 await selectMarket(page,'KM');
 const link=page.getByRole('button',{name:'Casque',exact:true});
 await expect(link.locator('.km-product-placeholder')).toHaveText('Sans photo');
 await expect(link.locator('img')).toHaveCount(0);
 await link.click();
 await expect(page.getByRole('heading',{name:'Casque · Comores'})).toBeVisible();
});
