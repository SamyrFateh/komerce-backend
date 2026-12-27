'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../js/b-identity.js',()=>({requireIdentity:jest.fn()}));
jest.mock('../../js/b-bus.js',()=>({bus:{on:jest.fn()}}));
const {setupOnDemand}=require('../../js/b-on-demand.js');
const rect=(left,top,w,h)=>({left,top,width:w,height:h,right:left+w,bottom:top+h});

test('la bulle conseiller s’écarte des boutons de carte puis revient à sa place',async()=>{
  document.body.innerHTML='<div id="k-grid"></div><button id="k-wa-fab"></button><div class="k-card-add"></div><button class="k-card-fav"></button>';
  const fab=document.getElementById('k-wa-fab'),lift=()=>parseInt(fab.style.marginBottom||'0',10);
  let add=rect(317,570,32,32),fav=rect(315,520,34,34);
  fab.getBoundingClientRect=()=>rect(319,561-lift(),40,40);
  document.querySelector('.k-card-add').getBoundingClientRect=()=>add;
  document.querySelector('.k-card-fav').getBoundingClientRect=()=>fav;
  window.requestAnimationFrame=global.requestAnimationFrame=run=>{run();return 1;};
  setupOnDemand();
  // Le « + » est évité, puis le cœur placé juste au-dessus aussi.
  expect(fab.getBoundingClientRect().bottom).toBeLessThanOrEqual(520);
  add=rect(141,570,32,32);fav=rect(139,520,34,34);
  window.dispatchEvent(new Event('scroll'));
  expect(lift()).toBe(0);
  // Un nouveau rendu de la grille suffit à replacer la bulle, sans défilement.
  add=rect(317,570,44,44);
  document.getElementById('k-grid').appendChild(document.createElement('div'));
  await new Promise(done=>setTimeout(done));
  expect(lift()).toBeGreaterThan(0);
});
