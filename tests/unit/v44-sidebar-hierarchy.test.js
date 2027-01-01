/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const nav=require('../../public/dashboards/v44/bridge/post-navigation');
const css=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/transaction-forms.css'),'utf8');
const ALL=['pilot','ops','action','commerce','orders','clients','communications','catalog','stock','cash','eco','markets','sourcing','hub','shipping','relay','users','providers','settings','docs'];
describe('Menu horizontal V44 : sept rubriques, mêmes droits',()=>{
 test.each(['admin','market_operator'])('%s : mêmes rubriques, chaque destination autorisée exactement une fois',role=>{
  const model=nav.compose(role,ALL);
  expect(model.groups.map(g=>g.label)).toEqual(['Accueil','Commandes','Produits','Logistique','Argent','Réseau','Réglages & aide']);
  expect(model.groups.flatMap(g=>g.keys).sort()).toEqual(ALL.slice().sort());
  expect(nav.compose(role,['docs']).groups.flatMap(g=>g.keys)).toEqual(['docs']);
  expect(model.labels.catalog).toBe('Atelier produits');
  // Une destination future n'est jamais perdue.
  expect(nav.compose(role,['docs','nouveau']).groups.at(-1).keys).toEqual(['nouveau']);
 });
 test('no new route or authorization: 360 remains behind delegated recipe capability',()=>{
  const d=['orders'],good={markets:[{market_code:'CM',capabilities:['operations.read']}]};
  expect(nav.guidedRecipeUrl('market_operator',d,good,'CM')).toContain('market=CM');
  expect(nav.guidedRecipeUrl('market_operator',d,{markets:[{market_code:'CG',capabilities:['team.read']}]},'CG')).toBeNull();
  expect(nav.guidedRecipeUrl('finance',d,good,'CM')).toBeNull();
 });
 test('la colonne latérale et ses volets ont disparu de la feuille de style',()=>{
  expect(css).not.toMatch(/post-sidebar-width|details\[data-v44-direction-group\]|v44-post-sidebar-title/);
  expect(css).toContain('content:url("/images/Logo_Komerce.svg")');
  expect(css).toContain('--v44-market-canvas:var(--kmc-canon-bg,');
 });
});
