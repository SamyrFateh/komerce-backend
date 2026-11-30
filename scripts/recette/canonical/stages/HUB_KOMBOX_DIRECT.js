/** @komerce-arch-lite
 * @role g6-canonical-stage-hub-kombox-direct
 * @domain orders
 * @layer test
 * @owner backend-core
 * @purpose V35 stage contract: the KOMBOX is created with its QR, filled unit by unit by scan from the received units, weighed and closed (replaces HUB_CUSTOMER_BAG + HUB_KOM_BOX); business execution stays in the certified Chromium runner.
 * @impact-areas staging-only
 */
'use strict';
const id="HUB_KOMBOX_DIRECT";
const requires=Object.freeze(["HUB_RECEIVING_READBACK"]);
const produces=Object.freeze(["kom_box"]);
const roles=Object.freeze(["agent_hub"]);
async function run(ctx){
 if(!ctx || typeof ctx.runCertifiedStage!=='function')throw Error('G6_STAGE_EXECUTOR_NOT_BOUND_'+id);
 return ctx.runCertifiedStage(id);
}
function validate(ctx,proof){
 if(!ctx || typeof ctx.validateCertifiedStage!=='function')throw Error('G6_STAGE_VALIDATOR_NOT_BOUND_'+id);
 return ctx.validateCertifiedStage(id,proof);
}
module.exports=Object.freeze({id,requires,produces,roles,run,validate});
