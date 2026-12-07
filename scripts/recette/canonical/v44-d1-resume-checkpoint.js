'use strict';
/**
 * @komerce-arch-lite
 * @role v44-d1-resume-checkpoint
 * @domain infrastructure
 * @layer test
 * @owner backend-core
 * @purpose Reattest completed relay receipts and respect credential-change second boundary in staging recipes.
 * @impact-areas staging-only, auth-identity, logistics
 */
const assert=require('node:assert/strict');
const {sessionPredatesCredentials}=require('../../../utils/credential-session-guard');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitForCredentialBoundary(read, pause=sleep){
 // A reset revokes sessions issued in its own second, including fresh logins.
 // No authentication attempt until after that boundary; bounded read-only polling.
 await pause(1100);
 for(let i=0;i<5;i++){
  const row=await read();
  assert.ok(row?.credentials_changed_at,'CREDENTIAL_CHANGE_TIMESTAMP_REQUIRED');
  const now=Math.floor(new Date(row.db_now).getTime()/1000);
  assert.ok(Number.isSafeInteger(now)&&now>0,'CREDENTIAL_DB_CLOCK_INVALID');
  if(!sessionPredatesCredentials(now,row.credentials_changed_at))return;
  if(i<4)await pause(300);
 }
 throw Error('CREDENTIAL_SECOND_BOUNDARY_NOT_REACHED');
}
function assertReceivedCheckpoint(y,relay,receipts,parcel){
 assert.ok(receipts.length>0,'PREVIOUS_RELAY_RECEIPT_REQUIRED');
 assert.ok(receipts.every(z=>z.box_unit_id===y.box&&z.relais_id===y.buyer.relais_id&&z.received_by===relay.id&&z.proof_ref==='SIM-STAGING-D1-'+y.ref+'-relay-receipt'&&z.incident_id===null&&Number(z.expected_qty)===Number(z.received_qty)),'EXACT_PREVIOUS_RELAY_RECEIPT_REQUIRED');
 assert.equal(receipts.reduce((n,z)=>n+Number(z.received_qty),0),y.qty,'RECEIPT_QUANTITY_DRIFT');
 assert.equal(parcel.status,'available','PARCEL_NOT_AVAILABLE');
 assert.equal(parcel.shipped,y.qty,'PARCEL_SHIPPED_QUANTITY_DRIFT');
 assert.equal(parcel.collected,0,'PARCEL_ALREADY_COLLECTED');
}
module.exports={waitForCredentialBoundary,assertReceivedCheckpoint};
