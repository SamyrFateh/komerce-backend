'use strict';
// Shared native storefront navigation; no request, no business write, no simulated DOM click.
const CART={side:'#k-side-cart.has-items #k-sc-checkout',drawer:'#k-cart-drawer.open #k-cart-checkout',header:'#k-cart-btn',close:'#k-modal-close',checkout:'#k-order-modal.open'};
async function openStorefrontCheckout({page,click,sleep,log=()=>{}}){
 const active=async selector=>{const x=page.locator(selector);return (await x.count())===1&&await x.isVisible()&&await x.isEnabled()&&await x.evaluate(e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return s.display!=='none'&&s.visibility!=='hidden'&&s.opacity!=='0'&&r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight;});};
 const opened=()=>page.locator(CART.checkout).isVisible();
 const choose=async()=>await active(CART.drawer)?CART.drawer:await active(CART.side)?CART.side:null;
 let target=await choose();
 if(!target){
  if(await active(CART.close)){log('fermeture fiche (panier non visible)');await click(null,page.locator(CART.close));}
  target=await choose();
 }
 if(!target){
  log('acces global panier');if(!await active(CART.header))throw Error('P16_STOREFRONT_CART_ACCESS_UNAVAILABLE');
  await click(null,page.locator(CART.header));
  for(let i=0;i<50;i++){if(await opened()){log('checkout ouvert par acces global');return 'header';}target=await choose();if(target)break;await sleep(100);}
 }
 if(!target)throw Error('P16_STOREFRONT_CHECKOUT_CTA_UNAVAILABLE');
 log('checkout natif '+(target===CART.drawer?'drawer':'side-cart'));await click(null,page.locator(target));
 await page.locator(CART.checkout).waitFor({state:'visible',timeout:15000});return target===CART.drawer?'drawer':'side';
}
// Exact storefront display projection (b-checkout.js getRelayDisplayName). It is
// never a business identifier: require one unique public row with the pinned UUID.
function relayDisplayName(value){const raw=String(value||'').trim();return raw.replace(/\s+\d{10,}(?:-[a-z0-9-]+)?$/i,'').trim()||raw;}
function verifiedRelayLabel(rows,{id,name,market}){
 const label=relayDisplayName(name);if(!Array.isArray(rows)||!label)return null;
 const matching=rows.filter(r=>relayDisplayName(r.name||r.nom)===label);
 return matching.length===1&&matching[0].id===id&&matching[0].market_code===market&&String(matching[0].name||matching[0].nom||'').trim()===String(name||'').trim()?label:null;
}
module.exports={openStorefrontCheckout,CART,relayDisplayName,verifiedRelayLabel};
