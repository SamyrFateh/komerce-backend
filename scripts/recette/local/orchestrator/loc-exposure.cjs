'use strict';
const ACTIONS=['LOCAL_STOCK_EXPOSED','LOCAL_STOCK_HIDDEN','LOCAL_STOCK_EXPOSED'];
const STATES=['ENABLED','DISABLED','ENABLED'];
// Fail closed if there are extra, out-of-order or uncorrelated events, or
// if the actual stock exposure is inconsistent with the persisted history.
function exposureHistory({receiptAt,activationAt,events,state,actorId}){
 const r=Date.parse(receiptAt),a=Date.parse(activationAt);
 if(!Number.isFinite(r)||!Number.isFinite(a)||a<r||!actorId||!Array.isArray(events))throw Error('P16_LOC_EXPOSURE_ANCHOR_INVALID');
 const rows=events.filter(e=>Date.parse(e.occurred_at)>a).sort((x,y)=>Date.parse(x.occurred_at)-Date.parse(y.occurred_at));
 if(events.some(e=>!Number.isFinite(Date.parse(e.occurred_at))))throw Error('P16_LOC_EXPOSURE_TIME_INVALID');
 if(rows.length>3||rows.some((e,i)=>!e.id||e.actor_id!==actorId||e.action!==ACTIONS[i]||(i&&Date.parse(e.occurred_at)<=Date.parse(rows[i-1].occurred_at))))throw Error('P16_LOC_EXPOSURE_HISTORY_AMBIGUOUS');
 if(state!==(rows.length?STATES[rows.length-1]:'DISABLED'))throw Error('P16_LOC_EXPOSURE_STATE_DRIFT');
 return rows;
}
function consumeTicket(t,{method,pathname,search,body,request,market,actorId,armed,enabled}){
 if(!t||!enabled||!armed||t.used||t.market!==market||t.actorId!==actorId||t.method!==method||t.path!==pathname||search)return false;
 try{if(t.match(body,request)!==true)return false;}catch{return false;}
 t.used=true;return true;
}
function exactExposureBody(body,want){return !!body&&typeof body==='object'&&!Array.isArray(body)&&Object.keys(body).length===1&&body.commercial_exposure===want;}
module.exports={exposureHistory,consumeTicket,exactExposureBody,STATES};
