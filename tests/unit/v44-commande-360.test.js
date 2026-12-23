/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {guidedRecipeUrl} = require('../../public/dashboards/v44/bridge/post-navigation');
const page = fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/commande-360.html'),'utf8');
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
 test('no business writer, fake PASS, or declared certification',()=>{
  expect(page).not.toMatch(/fetch\([^)]*,\s*\{[^}]*method:\s*['"]POST['"]/);
  expect(page).toContain('non vérifiée');
  expect(page).toContain('Aucune validation fictive');
  expect(page).toContain('Ce guide n’ajoute pas d’articles au panier');
  expect(page).toContain('aucun statut PASS');
 });
});
