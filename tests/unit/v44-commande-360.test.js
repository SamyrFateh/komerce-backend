/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {guidedRecipeUrl} = require('../../public/dashboards/v44/bridge/post-navigation');
const html = fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/commande-360.html'),'utf8');
const script = fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/commande-360.js'),'utf8');
const page = html + script;
const menu = fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/post-navigation.js'),'utf8');
const staticGuard = fs.readFileSync(path.resolve(__dirname,'../../middleware/internal-static-guard.js'),'utf8');

describe('V44 Commande 360 — staged read-only entry',()=>{
 test('menu is mounted only behind the existing guide authorization',()=>{
  expect(menu).toContain("const recipe=guidedRecipeUrl(role,destinations,contract.caps,contract.market?.())");
  expect(menu).toMatch(/if \(recipe\) \{[\s\S]*?data?set\.v44Order360/);
  expect(menu).toContain('/dashboards/v44/bridge/commande-360.html');
  const op={markets:[{market_code:'KM',capabilities:['operations.read']}]};
  expect(guidedRecipeUrl('market_operator',['orders'],op,'KM')).toBeTruthy();
  expect(guidedRecipeUrl('market_operator',['orders'],{markets:[{market_code:'KM',capabilities:['pricing.read']}]},'KM')).toBeNull();
  expect(guidedRecipeUrl('finance',['orders'],op,'KM')).toBeNull();
 });
 test('the native order follows market, ECO, checkout, logistics and pickup',()=>{
  for (const stage of ['Responsable de marché','Moteur ECO','Passer la commande','Parcours Local / Hub','Retrait et SAV']) expect(page).toContain(stage);
  expect(page).toContain('/api/market-delegation/session/capabilities');
  expect(page).toContain('/admin/workspaces/pricing?market=');
  expect(page).toContain('/boutique/?market=');
  expect(page).toContain('/dashboards/v43/orders/index.html?market=');
 });
 test('new V44 HTML remains behind the existing static asset gate',()=>{
  expect(staticGuard).toContain('/dashboards/v44/bridge/commande-360.html');
  expect(staticGuard).toContain('v44Enabled()');
  expect(staticGuard).toContain('return res.status(404).end()');
 });
 test('external script and fail closed initialization',()=>{
  expect(html).toContain('src="/dashboards/v44/bridge/commande-360.js"');
  expect(html).not.toMatch(/<script>/);
  expect(script).toContain('!codes.includes(requested)');
  expect(script).toContain('controller.abort()');
  expect(script).toContain('parcours=commande&market=');
 });
 test('real order reader verifies exact reference and market before linking observations',()=>{
  expect(script).toContain("'/api/admin/entities/orders/'+encodeURIComponent(ref)");
  expect(script).toContain("method:'GET'");
  expect(script).toContain('data.order?.reference!==ref||data.order?.market?.code!==market');
  expect(script).toContain('epoch!==proofEpoch');
  expect(script).toContain('index.html?observe=');
 });
 test('no business writer, fake PASS, or declared certification',()=>{
  expect(page).not.toMatch(/fetch\([^)]*,\s*\{[^}]*method:\s*['"]POST['"]/);
  expect(page).toContain('non vérifiée');
  expect(page).toContain('Aucune validation fictive');
  expect(page).toContain('Ce guide n’ajoute pas d’articles au panier');
  expect(page).toContain('aucun statut PASS');
 });
});

test('guide uses canonical logo and light header',()=>{
 const html=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../../public/dashboards/v44/bridge/commande-360.html'),'utf8');
 expect(html).toContain('src="/images/Logo_Komerce.png"');
 expect(html).toContain('header{background:#fff;color:#102143');
});

test('chaque script chargé par la page est réellement servi par le garde statique',()=>{
 const page=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../../public/dashboards/v44/bridge/commande-360.html'),'utf8');
 const scripts=[...page.matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]);expect(scripts).toContain('/dashboards/v44/bridge/commande-360.js');
 jest.isolateModules(()=>{
  jest.doMock('../../bootstrap/v44-front',()=>({v44Enabled:()=>true}));
  const {internalStaticGuard}=require('../../middleware/internal-static-guard');
  const served=path=>{const next=jest.fn(),res={status:jest.fn(()=>res),end:jest.fn()};internalStaticGuard({method:'GET',path},res,next);return next.mock.calls.length===1;};
  for(const path of scripts)expect([path,served(path)]).toEqual([path,true]);
  expect(served('/dashboards/v44/bridge/inconnu.js')).toBe(false);
 });
 jest.dontMock('../../bootstrap/v44-front');
});
