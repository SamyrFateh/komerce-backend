/** @komerce-arch-lite
 * @role g6-local-import-purchasing-edge
 * @domain purchasing
 * @layer script
 * @owner backend-core
 * @purpose Native purchasing action survey, scoped negative probes, and canonical PostgreSQL refusal oracles.
 * @impact-areas recette, purchasing, safety
 */
'use strict';
const {quoteFor,simulatedPayload}=require('./campaign-import-vendor');
const check=(v,c)=>{if(!v)throw Error(c)};
const REFUSALS=Object.freeze({
 submit:'PURCHASE_COMMITMENT_NOT_AUTHORIZED',
 sent:'PURCHASE_ORDER_NOT_SUBMITTED',
 confirm:'G6_SUPPLIER_SIMULATED_CONFIRMATION_PROOF_INVALID',
 'authorize-payment':'AUTHORIZATION_GRANT_REQUIRED'
});
function acceptRefusal(tail,status,code){
 return Object.hasOwn(REFUSALS,tail)&&status===(tail==='authorize-payment'?403:409)&&code===REFUSALS[tail];
}
function singlePo(pos){
 check(Array.isArray(pos)&&pos.length===1&&pos[0].trigger_mode==='manual'&&pos[0].lines?.length===1&&pos[0].lines[0].quantity===1,'LOCAL_PURCHASING_EDGE_SINGLE_PO_REQUIRED');
 return pos[0];
}
function probePlan(scenario,po,reference){
 const money=quoteFor(po);
 if(scenario==='N11')return [
  {tail:'submit',body:{}},
  {tail:'sent',body:simulatedPayload(po,false)},
  {tail:'confirm',body:simulatedPayload(po,true)}
 ];
 if(scenario==='N12')return [{tail:'authorize-payment',body:{proof_ref:'SIM-LOCAL-N12-'+reference,amount:money.amount,currency:money.currency}}];
 throw Error('LOCAL_PURCHASING_EDGE_SCENARIO_INVALID');
}
async function run({scenario,req,db,order,pos,director,restricted,open,read,stage,pass,probe,post,attest,shot,humanClick,oracles}){
 const po=singlePo(pos),negative=req('./scripts/recette/canonical/negative-scenarios');
 const one=scenario==='N11',id=one?'N11_PO_NO_COMMITMENT_ATTEMPT':'N12_PAYMENT_SINGLE_VALIDATOR';
 const proof='SIM-LOCAL-COMMIT-'+po.id;
 const oracle=()=>one?negative.oracleN11(db,{orderId:order.id,poId:po.id}):negative.oracleN12(db,{orderId:order.id,poId:po.id,commitmentProof:proof});
 await attest();await read(po,one?'draft':'confirmed');await oracle();
 const actor=one?director:restricted;
 check(actor?.identity?.role==='agent_hub'&&(one||actor.identity.id!==director.identity.id),'LOCAL_PURCHASING_EDGE_ACTOR_SCOPE');
 const grants=async a=>{
  const r=await a.page.request.get('/api/hub/administration',{maxRedirects:0}),b=await r.json();
  check(r.ok()&&b.viewer_grants,'LOCAL_PURCHASING_EDGE_GRANTS_UNPROVEN');return b.viewer_grants;
 };
 if(!one)check((await grants(actor)).supplier_payment!==true,'LOCAL_N12_PREREQ_MISSING_RESTRICTED_HUB');
 stage(id);
 const panel=await open(actor.page),screen=[];
 for(const selector of ['[data-do="v4-launch"]','[data-do="engage"]','[data-v44-vendor-simulation="sent"]','[data-v44-vendor-simulation="confirm"]']){
  const l=panel.locator(selector),count=await l.count();check(count<=1,'LOCAL_PURCHASING_EDGE_ACTION_AMBIGUOUS');
  screen.push({selector,present:count===1,enabled:count===1&&await l.isVisible()&&await l.isEnabled()});
 }
 const attempts=[];
 if(one&&screen[0].enabled){
  const r=await post(actor,'n11-screen-submit','/api/purchasing/po/'+po.id+'/submit',b=>b!=null&&Object.keys(b).length===0,()=>humanClick(actor.page,panel.locator(screen[0].selector)),[409]);
  check(acceptRefusal('submit',409,r.code||r.error?.code),'LOCAL_N11_SCREEN_REFUSAL_WRONG_REASON');await oracle();
  attempts.push({tail:'submit',http:409,code:r.code||r.error?.code,via:'CHROMIUM'});
 }
 if(!one){
  const frame=actor.page.frameLocator('iframe:visible'),payment=frame.getByRole('button',{name:'Achat · règlement à autoriser',exact:true});
  check(await payment.count()<=1,'LOCAL_N12_PAYMENT_ACTION_AMBIGUOUS');
  // The actual authorization control is inspected, not just the dossier tab.
  if(await payment.count()===1&&await payment.isVisible()&&await payment.isEnabled()){
   const p=await open(actor.page,{payment:true});
   const action=p.locator('[data-do="authorize-payment"],[data-do="pay"],[data-do="payment-authorize"],[data-do="engage"]');
   check(await action.count()<=1,'LOCAL_N12_PAYMENT_CONTROL_AMBIGUOUS');
   if(await action.count()===1)check(!await action.isEnabled(),'LOCAL_N12_PAYMENT_ENABLED_WITHOUT_GRANT');
   // The server probe is decisive; unknown UI markup is not claimed as a refusal.
   screen.push({payment_form_open:true,authorization_control_detected:await action.count()===1});
  }else screen.push({payment_navigation_available:false});
 }
 for(const p of probePlan(scenario,po,order.reference)){
  if(p.tail==='submit'&&attempts.some(x=>x.tail==='submit'))continue;
  await attest();await oracle();
  const r=await probe(actor,'negative-'+scenario+'-'+p.tail,'/api/purchasing/po/'+po.id+'/'+p.tail,p.body);
  check(acceptRefusal(p.tail,r.http,r.code),'LOCAL_'+scenario+'_REFUSAL_NOT_PROVEN');
  attempts.push({...r,tail:p.tail,via:'API_PROBE_NO_SCREEN_GESTURE'});
  await oracle();
 }
 let directorCheck=null;
 if(!one){
  const g=await grants(director);directorCheck={commitment_grant:g.purchase_commitment===true,payment_grant:g.supplier_payment===true};
  if(!directorCheck.payment_grant){
   const p=probePlan(scenario,po,order.reference)[0];const r=await probe(director,'negative-N12-director','/api/purchasing/po/'+po.id+'/'+p.tail,{...p.body,proof_ref:p.body.proof_ref+'-D'});
   check(acceptRefusal(p.tail,r.http,r.code),'LOCAL_N12_DIRECTOR_REFUSAL_NOT_PROVEN');
   attempts.push({...r,tail:p.tail,via:'API_PROBE_NO_SCREEN_GESTURE',actor:'director'});await oracle();
  }else directorCheck.limit='DIRECTOR_HOLDS_BOTH_GRANTS';
 }
 check(actor.blocked.length===0&&director.blocked.length===0,'LOCAL_PURCHASING_EDGE_UNEXPECTED_WRITE');
 pass(id,{screen,attempts,directorCheck,screenshot:await shot(actor,'negative-'+scenario)});
 const oracleId=one?'N11_NO_ENGAGEMENT_ORACLE':'N12_NO_PAYMENT_ORACLE';stage(oracleId);
 const facts=await oracle(),finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
 const {rows:[external]}=await db.query('SELECT count(*)::int AS n FROM supplier_execution_orders WHERE purchase_order_id=$1',[po.id]);
 check(external?.n===0,'LOCAL_PURCHASING_EDGE_EXTERNAL_EXECUTION');
 pass(oracleId,{oracle:facts,finance,external_supplier_orders:0});
 return {scenario,attempts,oracle:facts};
}
module.exports={acceptRefusal,singlePo,probePlan,run};
