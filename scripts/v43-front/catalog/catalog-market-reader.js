'use strict';
const {NP,esc}=require('./catalog-reference-reader');
const tabs=['Assortiment','Marchés & prix','En observation','Suspendus'];
const val=v=>v==null||v===''?NP:v;
const label=v=>v==='ENABLED'?'Exposé':v==='DISABLED'?'Masqué':val(v);
const price=v=>v&&v.amount!=null&&v.currency!=null?`${v.amount} ${v.currency}`:NP;
const yes=v=>v===true?'Oui':v===false?'Non':NP;
function make(s,{tab,canGlobal=false}={}) {
 if(!s||s.denied||!s.available||s.scope!=='market'||!s.market?.code)throw Error('Catalogue pays indisponible ou interdit');
 const code=s.market.code;
 const list=t=>t==='Assortiment'?s.exposure:t==='Marchés & prix'?s.ready?.items:null;
 const state=(r,t)=>t==='Assortiment'?(r.decision_recorded===false?'Décision non enregistrée':label(r.commercial_exposure)):(r.local_price_status==null?NP:r.local_price_status)+' · '+val(r.decision?.label);
 return {esc,canGlobal:canGlobal===true,cg:{},tab:tabs.includes(tab)?tab:tabs[0],
 rows:t=>Array.isArray(list(t))?list(t).map(r=>[val(r.product_ref),val(r.product_name),code,state(r,t)]):[],
 empty:t=>Array.isArray(list(t))?'Aucun dossier dans ce périmètre.':NP+' : lecture indisponible pour cet onglet.',
 // The additional server facts are outside the mock. No relabelling a proposal as an active price.
 other:()=>({currency:s.market.currency,summary:s.summary,readyPage:s.ready?.page,readyCounts:s.ready?.pageCounts,prices:Array.isArray(s.ready?.items)?s.ready.items.map(r=>[val(r.product_ref),price(r.proposed),val(r.local_price_status),yes(r.local_price_active),val(r.decision?.label)]):null,incomingPage:s.review?.page,incoming:s.review?.items,incomingTotal:s.review?.total})};
}
module.exports={make,NP,esc,tabs};
