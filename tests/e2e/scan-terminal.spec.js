/**
 * @test-kind e2e
 * @test-runner playwright
 * @test-requires none
 * @feature logistics
 * @brief Terminal autonome : HID, session de retrait V35, refus des autres gestes, aucun réseau tiers.
 */
'use strict';
const path=require('node:path');
const {test,expect}=require('@playwright/test');
const ORIGIN='https://scanner.test',API='/api/scan-terminal';
const SESSION='11111111-1111-4111-8111-111111111111';
test('page autonome : appairage, saisie HID, remise et révocation, réseau exclusivement Komerce',async({page})=>{
 const requests=[],external=[],token='fixture-scanner-only',orders=[{reference:'K000001',scanned:0,available:1}];
 await page.route('**/*',async r=>{
   const u=new URL(r.request().url()),method=r.request().method();
   if(u.origin!==ORIGIN){external.push(u.origin);return r.abort();}
   if(u.pathname==='/scan/'||u.pathname==='/scan/index.html')return r.fulfill({path:path.join(__dirname,'../../public/scan/index.html')});
   if(['/scan/scan.css','/scan/scan.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'../../public',u.pathname)});
   if(!u.pathname.startsWith(API))return r.fulfill({status:404});
   const body=r.request().postDataJSON();
   requests.push({path:u.pathname,method,body,authorization:r.request().headers().authorization});
   if(u.pathname===API+'/pair')return r.fulfill({status:201,json:{token,role:'agent_relais',expires_at:'2030-01-01T00:00:00Z'}});
   if(r.request().headers().authorization!=='Bearer '+token)return r.fulfill({status:401,json:{code:'SCAN_TERMINAL_TOKEN_REQUIRED'}});
   if(u.pathname===API&&method==='GET')return r.fulfill({json:{role:'agent_relais',mode:'operational',operations:['inspect_label','pickup_open','pickup_scan','pickup_confirm','pickup_cancel'],custody_steps:[],expires_at:'2030-01-01T00:00:00Z'}});
   if(u.pathname===API+'/logout')return r.fulfill({status:204});
   if(body?.action==='pickup_open')return r.fulfill({json:{sessionId:SESSION,orders}});
   if(body?.action==='pickup_scan')return r.fulfill({json:{orders:[{...orders[0],scanned:1}]}});
   if(body?.action==='pickup_confirm')return r.fulfill({json:{success:true,orders:[]}});
   return r.fulfill({status:403,json:{code:'SCAN_TERMINAL_OPERATION_FORBIDDEN'}});
 });
 await page.goto(ORIGIN+'/scan/');
 await page.locator('#pairing > summary').click();
 await page.locator('#pair').click();
 await expect(page.locator('#pair-token')).toHaveValue(token);
 await page.locator('#token').fill(token);
 await page.locator('#connect-form button').click();
 await expect(page.locator('#station')).toBeVisible();
 await expect(page.locator('#pair-token')).toHaveValue('');
 await expect(page.locator('#custody')).toBeHidden();
 await page.locator('#code').fill('CLIENT123');await page.locator('#code').press('Enter');
 await expect(page.locator('#counts')).toContainText('0 / 1');
 await page.locator('#code').fill('ARTICLE123');await page.locator('#code').press('Enter');
 await expect(page.locator('#counts')).toContainText('1 / 1');
 expect(requests.filter(r=>r.path===API&&r.method==='POST').map(r=>r.body)).toEqual([
  {action:'pickup_open',credential:'CLIENT123'},
  {action:'pickup_scan',session_id:SESSION,code:'ARTICLE123'},
 ]);
 page.once('dialog',d=>d.accept());await page.locator('#confirm').click();
 await expect(page.locator('#pickup')).toBeHidden();
 expect(requests.find(r=>r.body?.action==='pickup_confirm').body).toEqual({action:'pickup_confirm',session_id:SESSION,confirmed:true});
 await page.locator('#disconnect').click();
 await expect(page.locator('#connect')).toBeVisible();
 expect(requests.at(-1).path).toBe(API+'/logout');
 expect(await page.evaluate(()=>[localStorage.length,sessionStorage.length])).toEqual([0,0]);
 expect(external).toEqual([]);
});

test('essai HID : seule la lecture de label est envoyée, aucun writer',async({page})=>{
 const requests=[],external=[],token='fixture-read-only';
 await page.route('**/*',async r=>{
   const u=new URL(r.request().url()),method=r.request().method();
   if(u.origin!==ORIGIN){external.push(u.origin);return r.abort();}
   if(u.pathname==='/scan/')return r.fulfill({path:path.join(__dirname,'../../public/scan/index.html')});
   if(['/scan/scan.css','/scan/scan.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'../../public',u.pathname)});
   if(u.pathname!==API)return r.fulfill({status:404});
   if(r.request().headers().authorization!=='Bearer '+token)return r.fulfill({status:401,json:{code:'SCAN_TERMINAL_TOKEN_REQUIRED'}});
   if(method==='GET')return r.fulfill({json:{role:'agent_relais',mode:'read_only',operations:['inspect_label'],custody_steps:[],expires_at:'2030-01-01T00:00:00Z'}});
   const body=r.request().postDataJSON();requests.push(body);
   if(body?.action!=='inspect_label')return r.fulfill({status:403,json:{code:'SCAN_TERMINAL_OPERATION_FORBIDDEN'}});
   return r.fulfill({json:{ok:true,read_only:true,label:{type:'ARTICLE',alias:'ABCDEFGH',market:'KM'}}});
 });
 await page.goto(ORIGIN+'/scan/');
 await page.locator('#token').fill(token);await page.locator('#connect-form button').click();
 await expect(page.locator('#mode')).toContainText('MODE ESSAI');
 await expect(page.locator('#pickup')).toBeHidden();await expect(page.locator('#custody')).toBeHidden();
 await page.locator('#code').fill('ABCDEFGH');await page.locator('#code').press('Enter');
 await expect(page.locator('#feedback')).toContainText('Article ABCDEFGH · KM · reconnu, aucune modification.');
 expect(requests).toEqual([{action:'inspect_label',code:'ABCDEFGH'}]);
 expect(external).toEqual([]);
});

test('admin : scan direct sans sélectionner de marché, deux marchés successifs',async({page})=>{
 const requests=[],token='fixture-admin-read-only';
 await page.route('**/*',async r=>{
  const u=new URL(r.request().url()),method=r.request().method();
  if(u.origin!==ORIGIN)return r.abort();
  if(u.pathname==='/scan/')return r.fulfill({path:path.join(__dirname,'../../public/scan/index.html')});
  if(['/scan/scan.css','/scan/scan.js'].includes(u.pathname))return r.fulfill({path:path.join(__dirname,'../../public',u.pathname)});
  if(u.pathname!==API||r.request().headers().authorization!=='Bearer '+token)return r.fulfill({status:401});
  if(method==='GET')return r.fulfill({json:{role:'admin',mode:'read_only',operations:['inspect_label'],custody_steps:[],expires_at:'2030-01-01T00:00:00Z'}});
  const body=r.request().postDataJSON();requests.push(body);
  return r.fulfill({json:{ok:true,read_only:true,label:{type:requests.length===1?'ARTICLE':'COMBOX',alias:body.code,market:requests.length===1?'KM':'CG'}}});
 });
 await page.goto(ORIGIN+'/scan/');await page.locator('#token').fill(token);await page.locator('#connect-form button').click();
 await expect(page.locator('#mode')).toContainText('MODE ESSAI');
 await expect(page.locator('#market-field')).toBeHidden();await expect(page.locator('#custody')).toBeHidden();await expect(page.locator('#pickup')).toBeHidden();
 await page.locator('#code').fill('ABCDEFGH');await page.locator('#code').press('Enter');
 await expect(page.locator('#feedback')).toContainText('Article ABCDEFGH · KM');
 await page.locator('#code').fill('JKLMNPQR');await page.locator('#code').press('Enter');
 await expect(page.locator('#feedback')).toContainText('KOMBOX JKLMNPQR · CG');
 expect(requests).toEqual([{action:'inspect_label',code:'ABCDEFGH'},{action:'inspect_label',code:'JKLMNPQR'}]);
});
