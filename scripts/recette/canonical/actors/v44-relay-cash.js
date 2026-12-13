'use strict';

const {humanGoto,humanClick,humanCheck}=require('./human-gestures');
const check=(condition,code)=>{if(!condition)throw Error(code);};

async function v44CashAction(page,{base,order,actor,resume=false,market='KM'}){
  check(['KM','CM','CG'].includes(market),'G6_V44_CASH_MARKET_INVALID');
  const response=await humanGoto(page,base+'/admin',{waitUntil:'domcontentloaded'});
  check(response?.headers()['x-admin-generation']==='v44-r0','G6_V44_CASH_GENERATION_REQUIRED');
  const [identity,caps]=await page.evaluate(async()=>{
    const read=async url=>{
      const response=await fetch(url,{credentials:'same-origin',cache:'no-store'});
      if(!response.ok)throw Error('G6_V44_CASH_READ_FAILED_'+response.status);
      return response.json();
    };
    return Promise.all([read('/api/auth/me'),read('/api/market-delegation/session/capabilities')]);
  });
  check(identity.id===actor.id&&identity.role==='agent_relais','G6_V44_CASH_ACTOR_MISMATCH');
  check(caps.role==='agent_relais'&&caps.relay?.market_code===market&&caps.relay?.relais_id===order.relais_id&&
    caps.destinations?.includes('relay'),'G6_V44_CASH_CAPABILITIES_MISMATCH');
  if(resume){
    const readback=await page.evaluate(async ({reference,market})=>{
      const response=await fetch('/api/relay/orders?view=counter&market='+encodeURIComponent(market)+'&reference='+encodeURIComponent(reference)+'&limit=100',
        {credentials:'same-origin',cache:'no-store'});
      return {ok:response.ok,data:response.ok?await response.json():null};
    },{reference:order.reference,market});
    check(readback.ok,'V44_FRESH_RESUME_RELAY_READ_FAILED');
    const matches=readback.data?.orders?.filter(row=>row.id===order.id&&row.reference===order.reference);
    check(matches?.length===1&&matches[0].payment_status==='pending','V44_FRESH_RESUME_RELAY_NOT_PENDING');
  }
  const frame=page.frameLocator('#integrated-host iframe:visible');
  await humanClick(page,frame.getByRole('navigation',{name:'Espaces relais'}).getByRole('button',{name:/^Encaissements/}));
  const row=frame.locator('[data-do="v43-cash-open"][data-id='+JSON.stringify(order.reference)+']');
  await row.first().waitFor({state:'visible'});
  check(await row.count()===1,'G6_V44_CASH_ORDER_CARD_NOT_UNIQUE');
  await humanClick(page,row);
  const action=frame.locator('[data-do="v43-confirm-cash"][data-id='+JSON.stringify(order.reference)+']');
  check(await action.count()===1,'G6_V44_CASH_ACTION_NOT_UNIQUE');
  await humanCheck(page,frame.locator('#v43CashConfirmed'));
  return action;
}

module.exports={v44CashAction};
