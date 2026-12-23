/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const nav=require('../../public/dashboards/v44/bridge/post-navigation');
const source=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/post-navigation.js'),'utf8');
const css=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/transaction-forms.css'),'utf8');
describe('V44 sidebar hierarchy: all posts, same grants',()=>{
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
  expect(source).toContain("order360.dataset.v44Order360=''");
  expect(source).toContain("order360.textContent='Commande 360°'");
  expect(source).toContain('mainMenu.prepend(section)');
  expect(source).toContain("section.append(more)");
  expect(css).toContain('--v44-post-sidebar-width:260px');
  expect(css).toContain('--v44-nav-navy:var(--kmc-brand-navy,#071A3D)');
  expect(css).toContain('--v44-nav-blue:var(--kmc-brand-gold,#3B82F6)');
  expect(css).toContain('--v44-nav-blue-strong:var(--kmc-brand-gold-strong,#1D5CD6)');
  expect(css).not.toContain('background:#087965');
  expect(css).toContain('[data-v44-direction-links]');
  expect(css).toContain('[data-v44-partner-journeys]');
  expect(css).toContain('summary:focus-visible');
  expect(source).toContain('sidebar.dataset.v44SidebarRole = role');
  expect(css).toContain('[data-v44-post-sidebar]');
  expect(css).not.toContain('[data-v44-sidebar-role="market_operator"]');
  expect(css).toContain('content:url("/images/Logo_Komerce.png")');
  expect(css).toContain('--v44-market-canvas:var(--kmc-canon-bg,#f8fbff)');
  expect(css).toContain('--v44-domain-accent:var(--kmc-canon-green,#18b86a)');
  expect(css).toContain('--v44-domain-accent:var(--kmc-canon-orange,#fb7a24)');
  expect(css).toContain('--v44-domain-accent:var(--kmc-canon-violet,#7b61ff)');
  expect(css).toContain('km-mobile-m1');
 });
});

test('light finish uses shared sidebar and soft orange journey accent',()=>{
 expect(css).toContain('a[data-v44-order360]{background:#fff0e5;color:#9a3412');
 expect(css).toContain('[data-v44-sidebar-identity]{background:#f0f5fc');
 expect(css).toContain('[data-v44-authorized-access]>summary{color:#536781');
});

test('static sidebar section headings are bold without targeting clickable summaries',()=>{
 expect(css).toContain('div.v44-post-sidebar-title{font-weight:700;color:#102143;}');
});
