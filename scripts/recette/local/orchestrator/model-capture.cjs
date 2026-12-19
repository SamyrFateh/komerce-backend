/** @komerce-arch-lite
 * @role local-recipe-model-capture
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Capture the exact HTTP model response of one perimeter (path + GET + 200), registered before the UI action, explicit timeout, no shared state.
 * @impact-areas recette, safety
 */
'use strict';
const modelPath=m=>'/api/admin/workspaces/pricing'+(m?'/market/'+m:'')+'/cost-centers';
const blocked=c=>Object.assign(new Error(c),{p16:c,blocked:true});
/** act() performs the UI navigation ; the waiter exists before it runs, so no response can be missed. */
async function captureModel({page,market,act,timeoutMs=30000}){
 const want=modelPath(market);
 const w=page.waitForResponse(r=>{let u;try{u=new URL(r.url());}catch(e){return false;}return r.request().method()==='GET'&&u.pathname===want&&r.status()===200;},{timeout:timeoutMs});
 w.catch(()=>{});
 const value=await act();
 let resp;try{resp=await w;}catch(e){throw blocked('P16_MODEL_RESPONSE_TIMEOUT:'+want);}
 let model;try{model=await resp.json();}catch(e){throw blocked('P16_MODEL_JSON_UNREADABLE:'+want);}
 if(!model||typeof model!=='object')throw blocked('P16_MODEL_NOT_CAPTURED');
 return {model,value,path:want};
}
module.exports={modelPath,captureModel};
