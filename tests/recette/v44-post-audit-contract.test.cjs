/** @test-kind unit @test-runner node @test-requires none */
'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {expectedEntries,viewportNavigationSelector}=require('../../scripts/recette/v44-post-audit-contract.cjs');
const rows=(role,destinations,extra={})=>expectedEntries(role,{destinations,...extra},Object.fromEntries(destinations.map(k=>[k,k])));
test('Hub: one post, exceptions and archive are separate cells on the same authorized destination',()=>{
 const r=rows('agent_hub',['hub','action','docs']);
 assert.deepEqual(r.filter(e=>e.page==='hub').map(e=>[e.id,e.label,e.view]),[
 ['post','Mon poste','hub-work'],['exceptions','Mes exceptions','hub-exceptions'],['history','Mon historique','hub-history']]);
 assert.equal(r.filter(e=>e.page==='action').length,1);
});
test('RM: local authorized menu and no central surfaces',()=>{
 const r=rows('market_operator',['pilot','ops','action','eco','commerce','cash','shipping','docs']);
 assert.deepEqual(r.slice(0,7).map(e=>e.label),['Mon marché','Chaîne opérationnelle','Alertes & exceptions','Atelier économique','Commerce & clients','Finance & caisse','Retenues douanières']);
 assert.equal(r.some(e=>['hub','users','sourcing'].includes(e.page)),false);
});
test('direction: independent transport and customs, only for the existing shipping grant',()=>{
 const r=rows('admin',['pilot','shipping','docs']);
 assert.deepEqual(r.filter(e=>e.page==='shipping').map(e=>e.station),['transport','customs']);
 assert.equal(rows('admin',['pilot','docs']).some(e=>e.station),false);
});
test('relay, sourcing, finance and forwarder retain distinct native subviews; no invented scope',()=>{
 for(const [role,destinations,extra,n] of [
 ['agent_relais',['relay','cash'],{},5],
 ['sourcing',['sourcing'],{},7],
 ['finance',['cash'],{financeMarkets:['KM']},4],
 ['agent_transitaire',['shipping'],{},2],
 ]) {
  const r=rows(role,destinations,extra);
  assert.equal(r.length,n,role);
  assert.equal(new Set(r.map(e=>e.id)).size,n);
  assert.ok(r.every(e=>destinations.includes(e.page)));
 }
 assert.deepEqual(rows('agent_hub',['docs']).map(e=>e.page),['docs']);
});

test('inspect the rendered desktop sidebar rather than its zero-height parent landmark',()=>{
 for(const width of [768,900,1440,1920])assert.equal(viewportNavigationSelector(width),'#nav[aria-label="Navigation principale"] > [data-v44-post-sidebar]');
 for(const width of [320,390,767])assert.equal(viewportNavigationSelector(width),'.km-mobile-bar');
 assert.throws(()=>viewportNavigationSelector(0),/INVALID_VIEWPORT_WIDTH/);
});
