/** @komerce-arch-lite
 * @role          v44-post-audit-contract
 * @domain        recette
 * @layer         script
 * @owner         backend-core
 * @purpose       Independent expected menu inventory for read-only V44 Chromium, including native subviews and scoped shipping stations.
 * @impact-areas  recette, dashboard, permissions
 */
'use strict';
const assert=require('node:assert/strict');
const {compose,mockMenu,shippingStations}=require('../../public/dashboards/v44/bridge/post-navigation');
function expectedEntries(role,caps,labels={}){
  const model=compose(role,caps.destinations);
  assert.ok(model,'POST_CONTRACT_MISSING');
  const primary=mockMenu(role,caps.destinations,caps).filter(e=>e.page);
  const covered=new Set(primary.map(e=>e.page));
  const groups=model.groups;
  const direction=['admin','market_operator'].includes(role);
  const secondary=key=>role==='admin'&&key==='shipping'
    ? shippingStations(role,caps.destinations).map(s=>({id:'shipping-'+s.id,page:key,label:s.label,station:s.id}))
    : [{id:'destination-'+key,page:key,label:model.labels[key]||labels[key]}];
  const entries=direction?groups.flatMap(g=>g.keys.flatMap(key=>{
    const e=primary.find(x=>x.page===key);
    return e?[{...e,primary:true}]:secondary(key);
  })):[...primary.map(e=>({...e,primary:true})),...groups.flatMap(g=>g.keys.filter(k=>!covered.has(k)).flatMap(secondary))];
  assert.ok(entries.every(e=>caps.destinations.includes(e.page)),'UNAUTHORIZED_NAVIGATION_CONTRACT');
  assert.equal(new Set(entries.map(e=>e.id)).size,entries.length,'DUPLICATE_CONTRACT_ENTRY');
  assert.ok(entries.every(e=>typeof e.label==='string'&&e.label.trim()),'POST_ENTRY_LABEL_MISSING');
  return entries;
}
// The desktop sidebar is fixed-position: its parent landmark can have zero geometry.
function viewportNavigationSelector(width){
  assert.ok(Number.isInteger(width)&&width>0,'INVALID_VIEWPORT_WIDTH');
  return width<768?'.km-mobile-bar':'#nav[aria-label="Navigation principale"] > [data-v44-post-sidebar]';
}
module.exports={expectedEntries,viewportNavigationSelector};
