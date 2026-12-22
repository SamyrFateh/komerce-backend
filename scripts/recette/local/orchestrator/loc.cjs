/** @komerce-arch-lite
 * @role local-recipe-local-offer-judge
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose P16.4-LOC pure rules : LOC.01-12 local offer journey judged from real PG facts only (read-only), existing-capability matrix, KM pilot then CM/CG, never a PASS without evidence, nothing certified when not executed.
 * @impact-areas recette, local-offer, economic-engine
 */
'use strict';
const LOT='P16.4-LOC';
const IDS=Object.freeze(Array.from({length:12},(_,i)=>'LOC.'+String(i+1).padStart(2,'0')));
/** existing capability per control (no reconstruction) ; `qualified` = proof already acquired, never inferred */
const MATRIX=Object.freeze({
 'LOC.01':{existing:'services/sourcing-human-supplier-qualification.js ; tests/unit/v44-human-supplier-qualification.test.js ; providers',qualified:'unitaire/PG integration (C04 retiree de services/) ; P16 non requalifie',delta:'relecture PG du fournisseur du marche'},
 'LOC.02':{existing:'routes/market-delegation-local-offer.js ; services/market-delegation-local-offer-service.js ; physical_offers',qualified:'unitaire',delta:'relecture PG offre/stock local par marche'},
 'LOC.03':{existing:'local_stock / product_skus ; tests/unit/local-stock-service.test.js',qualified:'unitaire',delta:'produit actif et SKU rattache au stock local'},
 'LOC.04':{existing:'services/market-delegation-local-stock-service.js (reception attestee) ; services/sourcing-offer-continuity.js',qualified:'unitaire + G6 M02 (M06)',delta:'disponibilite physique > 0 relue en PG'},
 'LOC.05':{existing:'local_stock_economic_lots (migration 453) ; tests/unit/local-stock-economic-lots.test.js',qualified:'unitaire',delta:'cout d achat reel (lot) sans import/Hub/douane ; aucun nouveau moteur'},
 'LOC.06':{existing:'product_market_price_drafts (migration 170) ; services/market-local-price-*.js',qualified:'unitaire',delta:'prix dans la devise du marche (egalite devise brouillon/marche)'},
 'LOC.07':{existing:'pricing.activate / market_local_price_activation ; statuts LOCAL_AUTHORIZED_PENDING_CUTOVER, LOCAL_ACTIVE',qualified:'unitaire',delta:'statut different de DRAFT_PENDING_GATE'},
 'LOC.08':{existing:'commercial_exposure ENABLED ; audit LOCAL_STOCK_EXPOSED / LOCAL_PHYSICAL_OFFER_EXPOSED',qualified:'unitaire + e2e-api',delta:'exposition effective relue'},
 'LOC.09':{existing:'order_items.fulfillment_source=LOCAL_STOCK (migration 162) ; routes/orders/create.js',qualified:'G6 M02 (M06)',delta:'commande locale du marche relue, origine visible'},
 'LOC.10':{existing:'services/auto-parcel.js (local_direct, aucun colis Hub) ; local_stock_allocations consume/release',qualified:'unitaire',delta:'decrement unique : allocation jamais consommee ET liberee'},
 'LOC.11':{existing:'services refund/return generiques ; LOCAL_STOCK exclu du decrement (#5828)',qualified:'aucune preuve P16',delta:'aucune sonde PG fiable : RESERVE tant que non rejoue en recette guidee'},
 'LOC.12':{existing:'audit LOCAL_STOCK_HIDDEN / LOCAL_STOCK_EXPOSED',qualified:'unitaire',delta:'suspension puis reactivation observees en audit'}
});
const n=v=>v==null||v===''?null:Number.isFinite(Number(v))?Number(v):null;
/** facts: {probe:{key:number|null}, errors:{key:code}} ; null = probe unavailable (never zero) */
function judge(id,facts){
 const f=facts&&facts.probe||{},err=facts&&facts.errors||{};
 const need=(...keys)=>{for(const k of keys){if(err[k])return {state:'BLOCKED',reason:'P16_LOC_BLOCKED_TECH_'+k+'_'+err[k],detail:{sqlstate:err[k],technical:true}};if(n(f[k])===null)return {state:'RESERVE',reason:'P16_LOC_PROBE_UNAVAILABLE_'+k};}return null;};
 const ok=(detail)=>({state:'PASS',detail});
 const miss=(r)=>({state:'RESERVE',reason:r});
 let b;
 switch(id){
  case 'LOC.01':return (b=need('providers','unqualifiedExposed','providersActive','offersCrossMarketProvider'))||(f.unqualifiedExposed>0?{state:'FAIL',reason:'P16_LOC_EXPOSED_BY_UNQUALIFIED_SUPPLIER'}:f.offersCrossMarketProvider>0?{state:'FAIL',reason:'P16_LOC_OFFER_PROVIDER_OTHER_MARKET'}:f.providersActive>0?ok({providers:f.providers,active:f.providersActive}):miss('P16_LOC_NO_QUALIFIED_LOCAL_SUPPLIER'));
  case 'LOC.02':return (b=need('physicalOffers','stockRows','physicalOffersLinked'))||(f.physicalOffers+f.stockRows>0?ok({physicalOffers:f.physicalOffers,linkedToProduct:f.physicalOffersLinked,stockRows:f.stockRows}):miss('P16_LOC_NO_LOCAL_OFFER'));
  case 'LOC.03':return (b=need('stockProductsActive'))||(f.stockProductsActive>0?ok({products:f.stockProductsActive}):miss('P16_LOC_NO_ACTIVE_PRODUCT'));
  case 'LOC.04':return (b=need('stockAvailable'))||(f.stockAvailable>0?ok({available:f.stockAvailable}):miss('P16_LOC_NO_AVAILABILITY'));
  case 'LOC.05':return (b=need('economicLots','importLeak','customsLeak','doubleCount'))||(f.importLeak>0||f.customsLeak>0?{state:'FAIL',reason:'P16_LOC_IMPORT_HUB_OR_CUSTOMS_COST_ON_LOCAL_CIRCUIT'}:f.doubleCount>0?{state:'FAIL',reason:'P16_LOC_DOUBLE_COUNTING'}:f.economicLots>0?ok({lots:f.economicLots,importCost:'aucun (circuit local)'}):miss('P16_LOC_NO_ECONOMIC_LOT'));
  case 'LOC.06':return (b=need('priceDrafts','priceDraftsWrongCurrency'))||(f.priceDraftsWrongCurrency>0?{state:'FAIL',reason:'P16_LOC_PRICE_NOT_IN_MARKET_CURRENCY'}:f.priceDrafts>0?ok({drafts:f.priceDrafts}):miss('P16_LOC_NO_MARKET_PRICE'));
  case 'LOC.07':return (b=need('priceApproved'))||(f.priceApproved>0?ok({approved:f.priceApproved}):miss('P16_LOC_NOT_APPROVED'));
  case 'LOC.08':return (b=need('exposed'))||(f.exposed>0?ok({exposed:f.exposed}):miss('P16_LOC_NOT_PUBLISHED'));
  case 'LOC.09':return (b=need('localOrderItems','nullOrigin','localPaidOrders','localTransportLeak'))||(f.nullOrigin>0?miss('P16_LOC_ORDER_ORIGIN_UNSNAPSHOTTED'):f.localTransportLeak>0?{state:'FAIL',reason:'P16_LOC_INTERNATIONAL_TRANSPORT_ON_LOCAL_LINE'}:f.localPaidOrders>0?ok({localOrderItems:f.localOrderItems,paidOrders:f.localPaidOrders,importOrderItems:n(f.importOrderItems)}):f.localOrderItems>0?miss('P16_LOC_ORDER_NOT_PAID'):miss('P16_LOC_NO_LOCAL_ORDER'));
  case 'LOC.10':return (b=need('allocConsumed','allocDoubleState','decrementExcess','localCollected','customsLeak'))||(f.allocDoubleState>0||f.decrementExcess>0?{state:'FAIL',reason:'P16_LOC_DOUBLE_DECREMENT_OR_RELEASE'}:f.customsLeak>0?{state:'FAIL',reason:'P16_LOC_CUSTOMS_ON_LOCAL_CIRCUIT'}:f.allocConsumed>0&&f.localCollected>0?ok({consumed:f.allocConsumed,collected:f.localCollected}):f.allocConsumed>0?miss('P16_LOC_NOT_COLLECTED'):miss('P16_LOC_NO_CONSUMPTION'));
  case 'LOC.11':return (b=need('localRefundCases','refundExcess','restoreExcess','decrementExcess'))||(f.refundExcess>0?{state:'FAIL',reason:'P16_LOC_REFUND_EXCEEDS_ORDER'}:f.restoreExcess>0?{state:'FAIL',reason:'P16_LOC_STOCK_RESTORED_AFTER_PHYSICAL_EXIT'}:f.decrementExcess>0?{state:'FAIL',reason:'P16_LOC_DOUBLE_DECREMENT_OR_RELEASE'}:f.localRefundCases>0?ok({refundCases:f.localRefundCases}):miss('P16_LOC_AFTER_SALES_NOT_EXECUTED'));
  case 'LOC.12':return (b=need('auditHidden','auditExposed'))||(f.auditHidden>0&&f.auditExposed>0?ok({hidden:f.auditHidden,exposed:f.auditExposed}):miss('P16_LOC_SUSPEND_REACTIVATE_NOT_OBSERVED'));
  default:return miss('P16_LOC_CONTROL_UNKNOWN');
 }
}
/** cohabitation: local and import origins visible side by side, never NULL on local rows ; verdict only from facts */
function cohabitation(f){
 const p=f&&f.probe||{};
 if(n(p.localOrderItems)===null||n(p.importOrderItems)===null)return {state:'RESERVE',reason:'P16_LOC_COHABITATION_PROBE_UNAVAILABLE'};
 if(p.nullOrigin>0)return {state:'RESERVE',reason:'P16_LOC_ORDER_ORIGIN_UNSNAPSHOTTED'};
 return p.localOrderItems>0&&p.importOrderItems>0?{state:'PASS',detail:{local:p.localOrderItems,import:p.importOrderItems}}:{state:'RESERVE',reason:'P16_LOC_ONE_ORIGIN_ONLY'};
}
/** KM pilot first : CM/CG are only judged once every KM control is PASS/ACQUIS in this run */
function order(m){return [...m].sort((a,b)=>(a==='KM'?-1:b==='KM'?1:0)||String(a).localeCompare(String(b)));}
const score=rows=>rows.filter(r=>IDS.some(id=>r.id.endsWith('.'+id))&&['PASS','ACQUIS'].includes(r.state)).length;
/**
 * Chaine correlee UNE offre / UNE commande (LOC.09-11) : jugee sur les identifiants propages dans les checkpoints, jamais sur des agregats de marche.
 * c = {offerId, orderId, orderOfferProductMatch, qty, paid, source, stock:{before,afterPurchase,current}, alloc:{active,consumed,released,restored}, collected, refunds:{count,sum,total}}
 */
function judgeChain(id,c){
 if(!c||!c.offerId)return {state:'RESERVE',reason:'P16_LOC_NO_CORRELATED_OFFER'};
 if(!c.orderId)return {state:'RESERVE',reason:'P16_LOC_NO_CORRELATED_ORDER'};
 if(c.orderOfferProductMatch!==true)return {state:'FAIL',reason:'P16_LOC_ORDER_NOT_ON_CORRELATED_OFFER'};
 if(c.source!=='LOCAL_STOCK')return {state:'FAIL',reason:'P16_LOC_ORDER_ORIGIN_NOT_LOCAL'};
 const q=Number(c.qty),st=c.stock||{},al=c.alloc||{};
 if(!(q>0))return {state:'RESERVE',reason:'P16_LOC_ORDER_QTY_UNKNOWN'};
 if(id==='LOC.09'){
  if(c.paid!==true)return {state:'RESERVE',reason:'P16_LOC_ORDER_NOT_PAID'};
  if(st.before==null||st.afterPurchase==null)return {state:'RESERVE',reason:'P16_LOC_STOCK_BEFORE_AFTER_NOT_OBSERVED'};
  // reservation : l'allocation couvre la quantite sans decrementer le physique ; apres retrait elle est consommee
  const reserved=Number(al.active)===q||Number(al.consumed)===q;
  if(!reserved)return {state:'RESERVE',reason:'P16_LOC_RESERVATION_NOT_OBSERVED'};
  if(Number(st.afterPurchase)!==Number(st.before)&&Number(al.consumed)!==q)return {state:'FAIL',reason:'P16_LOC_PHYSICAL_DECREMENTED_AT_RESERVATION'};
  return {state:'PASS',detail:{offerId:c.offerId,orderId:c.orderId,qty:q,reservation:'allocation active='+Number(al.active)+', physique '+st.before+' -> '+st.afterPurchase}};
 }
 if(id==='LOC.10'){
  if(Number(c.collected)!==q)return {state:'RESERVE',reason:'P16_LOC_PICKUP_NOT_OBSERVED'};
  if(st.before==null||st.current==null)return {state:'RESERVE',reason:'P16_LOC_STOCK_BEFORE_AFTER_NOT_OBSERVED'};
  if(Number(al.consumed)!==q||Number(al.released)>0)return {state:'FAIL',reason:'P16_LOC_DOUBLE_DECREMENT_OR_RELEASE'};
  const restored=Number(al.restored||0);
  if(Number(st.current)!==Number(st.before)-q+restored)return {state:'FAIL',reason:'P16_LOC_DECREMENT_NOT_EXACT',detail:{before:st.before,current:st.current,qty:q,restored}};
  return {state:'PASS',detail:{offerId:c.offerId,orderId:c.orderId,decrement:'physique '+st.before+' -> '+st.current+' (exactement '+q+')'}};
 }
 if(id==='LOC.11'){
  const r=c.refunds||{};
  if(!(Number(r.count)>0))return {state:'RESERVE',reason:'P16_LOC_SAV_NOT_OBSERVED_ON_ORDER'};
  if(Number(r.sum)>Number(r.total))return {state:'FAIL',reason:'P16_LOC_REFUND_EXCEEDS_ORDER'};
  if(Number(al.restored||0)>q)return {state:'FAIL',reason:'P16_LOC_STOCK_RESTORED_EXCEEDS_ORDER'};
  return {state:'PASS',detail:{offerId:c.offerId,orderId:c.orderId,refunds:Number(r.count),restored:Number(al.restored||0)}};
 }
 return {state:'RESERVE',reason:'P16_LOC_CHAIN_CONTROL_UNKNOWN'};
}
/** LOC.05 : lot economique local rattache a l'offre correlee, sans cout d'import/Hub/douane. */
function judgeLot(c){
 if(!c||!c.offerId)return {state:'RESERVE',reason:'P16_LOC_NO_CORRELATED_OFFER'};
 if(!c.lot)return {state:'RESERVE',reason:'P16_LOC_NO_ECONOMIC_LOT_ON_OFFER'};
 if(c.importLeak||c.customsLeak||c.hubLeak)return {state:'FAIL',reason:'P16_LOC_IMPORT_HUB_OR_CUSTOMS_COST_ON_LOCAL_CIRCUIT'};
 return {state:'PASS',detail:{offerId:c.offerId,lot:c.lot,importCost:'aucun (circuit local)'}};
}
/** Stock decremente UNE seule fois : mouvements de stock correles a la commande (concurrence, rejeu, annulation). m = [{orderId,offerId,kind:'DECREMENT'|'RESTORE',qty,key}] ; observed = false => RESERVE (aucun faux PASS). */
function judgeStockOnce({orderId,offerId,qty,movements,observed=true,cancelled=false}){
 if(!observed||!Array.isArray(movements))return {state:'RESERVE',reason:'P16_LOC_STOCK_MOVEMENTS_NOT_OBSERVED'};
 const mine=movements.filter(m=>String(m.orderId)===String(orderId)&&String(m.offerId)===String(offerId));
 if(movements.some(m=>String(m.orderId)===String(orderId)&&String(m.offerId)!==String(offerId)))return {state:'FAIL',reason:'P16_LOC_MOVEMENT_ON_UNCORRELATED_OFFER'};
 const dec=mine.filter(m=>m.kind==='DECREMENT'),res=mine.filter(m=>m.kind==='RESTORE');
 const keys=dec.map(m=>m.key).filter(k=>k!=null);
 if(new Set(keys).size<keys.length)return {state:'FAIL',reason:'P16_LOC_REPLAY_DOUBLE_DECREMENT'};
 const d=dec.reduce((a,m)=>a+Number(m.qty),0),r=res.reduce((a,m)=>a+Number(m.qty),0);
 if(d>Number(qty))return {state:'FAIL',reason:'P16_LOC_CONCURRENT_DOUBLE_DECREMENT',detail:{decremented:d,qty:Number(qty)}};
 if(r>d)return {state:'FAIL',reason:'P16_LOC_RESTORE_EXCEEDS_DECREMENT'};
 if(cancelled&&d-r!==0&&d>0)return {state:'FAIL',reason:'P16_LOC_CANCEL_NOT_RESTORED_EXACTLY',detail:{decremented:d,restored:r}};
 if(d===0)return {state:'RESERVE',reason:'P16_LOC_NO_DECREMENT_OBSERVED'};
 return {state:'PASS',detail:{orderId,offerId,decremented:d,restored:r}};
}
/** LOC.12 : suspension PUIS reactivation de LA MEME offre, ordre chronologique observe (audit). a = [{offerId,action:'LOCAL_STOCK_HIDDEN'|'LOCAL_STOCK_EXPOSED',at}] */
function judgeSuspension(offerId,a){
 const x=(a||[]).filter(e=>String(e.offerId)===String(offerId)).sort((p,q)=>Date.parse(p.at)-Date.parse(q.at));
 const h=x.find(e=>e.action==='LOCAL_STOCK_HIDDEN');
 if(!h)return {state:'RESERVE',reason:'P16_LOC_SUSPEND_NOT_OBSERVED'};
 const e=x.find(y=>y.action==='LOCAL_STOCK_EXPOSED'&&Date.parse(y.at)>Date.parse(h.at));
 return e?{state:'PASS',detail:{offerId,hiddenAt:h.at,exposedAt:e.at}}:{state:'RESERVE',reason:'P16_LOC_REACTIVATE_NOT_OBSERVED'};
}
/** Jugement combine : chaine correlee + stock decremente une seule fois (mouvements correles a la commande). LOC.09 : seul un FAIL de decrement exces est retenu (rien n'est encore consomme). */
function judgeLoc(id,c){
 const v=judgeChain(id,c);if(v.state!=='PASS')return v;
 const s=judgeStockOnce({orderId:c.orderId,offerId:c.offerId,qty:c.qty,movements:c.movements,observed:Array.isArray(c.movements),cancelled:Boolean(c.cancelled)});
 if(s.state==='FAIL')return s;
 if(id==='LOC.10'&&s.state!=='PASS')return s;
 return {...v,detail:{...v.detail,stockOnce:s.state==='PASS'?s.detail:'non observe'}};
}
module.exports={judgeLoc,judgeStockOnce,judgeSuspension,LOT,IDS,MATRIX,judge,judgeChain,judgeLot,cohabitation,order,score};
