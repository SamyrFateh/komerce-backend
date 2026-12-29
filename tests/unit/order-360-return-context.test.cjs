const test=require('node:test');
const assert=require('node:assert/strict');
require('../../public/dashboards/canonical/js/navigation-policy-v4.js');
const nav=globalThis.KomerceCanonicalNavigation;
const {orderReturnTarget}=require('../../public/dashboards/canonical/js/order-360.js');
test('retour conserve le marché et le périmètre du dossier ouvert',()=>{
 const old=globalThis.KomerceCanonicalNavigation;globalThis.KomerceCanonicalNavigation=nav;
 try{
  const loc={pathname:'/admin/orders/KM-123',search:'?market=KM&relay_code=R1',hash:'#parcours'};
  assert.equal(orderReturnTarget('KM-123','',loc),'/admin/orders/KM-123?market=KM&relay_code=R1#parcours');
  assert.equal(orderReturnTarget('KM-123','couts',loc),'/admin/orders/KM-123?market=KM&relay_code=R1#couts');
  assert.equal(orderReturnTarget('OTHER','',loc),'/admin/orders/OTHER');
 }finally{globalThis.KomerceCanonicalNavigation=old;}
});
