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
 await expect(page.locator('#steps button')).toHaveCount(16);await expect(page.locator('#current h2')).toHaveText('Vérifier le relais');
 for(let i=2;i<=16;i++){await page.getByRole('button',{name:'Suivant'}).click();await expect(page.locator('#current')).toContainText('Étape '+i+' sur 16');
  const image=page.locator('#current .shots img').first();await image.scrollIntoViewIfNeeded();await expect.poll(()=>image.evaluate(e=>e.naturalWidth)).toBeGreaterThan(0);}
 expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBe(0);
 await page.locator('#steps button').filter({hasText:'Encaisser'}).click();await expect(page.locator('#current h2')).toHaveText('Encaisser');
 await page.getByRole('button',{name:'Quitter'}).click();await expect(page.locator('#home')).toBeVisible();await expect(page.getByRole('button',{name:/^Reprendre/})).toBeHidden();
 expect(calls.slice(before)).toEqual([]);
});
