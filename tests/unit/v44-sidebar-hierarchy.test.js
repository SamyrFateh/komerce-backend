/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const nav=require('../../public/dashboards/v44/bridge/post-navigation');
const source=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/post-navigation.js'),'utf8');
const css=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/transaction-forms.css'),'utf8');
describe('V44 sidebar hierarchy: market managers, same grants',()=>{
 test('market operator sees domain ordering while preserving exact authorized destinations',()=>{
  const keys=['pilot','ops','action','eco','commerce','orders','hub','relay','shipping','markets','users','docs'];
  const model=nav.compose('market_operator',keys);
  expect(model.groups.map(g=>g.id)).toEqual(['decision','economy','commerce','posts','team','administration']);
  expect(model.groups.flatMap(g=>g.keys).sort()).toEqual(keys.slice().sort());
  expect(nav.compose('market_operator',['docs']).groups.flatMap(g=>g.keys)).toEqual(['docs']);
 });
 test('no new route or authorization: 360 remains behind delegated recipe capability',()=>{
  const d=['orders'],good={markets:[{market_code:'CM',capabilities:['operations.read']}]};
  expect(nav.guidedRecipeUrl('market_operator',d,good,'CM')).toContain('market=CM');
  expect(nav.guidedRecipeUrl('market_operator',d,{markets:[{market_code:'CG',capabilities:['team.read']}]},'CG')).toBeNull();
  expect(nav.guidedRecipeUrl('finance',d,good,'CM')).toBeNull();
 });
 test('native menu has semantic grouped disclosures, active signal, and guided priority',()=>{
  expect(source).toContain("doc.createElement('details')");
  expect(source).toContain("doc.createElement('summary')");
  expect(source).toContain('sidebarGroupState');
  expect(source).toContain('data-v44-order360');
  expect(source).toContain('Commande 360° — Démarrer le parcours');
  expect(source).toContain("section.append(more)");
  expect(css).toContain('--v44-post-sidebar-width:260px');
  expect(css).toContain('--v44-nav-navy:var(--kmc-brand-navy,#071A3D)');
  expect(css).toContain('--v44-nav-blue:var(--kmc-brand-gold,#3B82F6)');
  expect(css).toContain('--v44-nav-blue-strong:var(--kmc-brand-gold-strong,#1D5CD6)');
  expect(css).not.toContain('background:#087965');
  expect(css).toContain('[data-v44-direction-links]');
  expect(css).toContain('[data-v44-partner-journeys]');
  expect(css).toContain('summary:focus-visible');
  expect(css).toContain('km-mobile-m1');
 });
});
