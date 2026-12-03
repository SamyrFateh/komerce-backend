'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../services/market-delegation-service',()=>({audit:jest.fn(async()=>{}),resolveAuthorization:jest.fn()}));
const service=require('../../services/cash-custody-service');
const {audit}=require('../../services/market-delegation-service');
const actor='00000000-0000-4000-8000-000000000001',holder='00000000-0000-4000-8000-000000000002',loss='00000000-0000-4000-8000-000000000003',key='00000000-0000-4000-8000-000000000004';
const args={actorId:actor,marketId:'market',holderId:holder,amountKmf:'25.00',reason:'Perte documentée',operationKey:key,expectedActor:actor};
const proof={loss_id:loss,holder_id:holder,actor_id:actor,kind:'LOSS',deposit_ref:null,amount_kmf:'25.00',reason:args.reason};
test('déclaration : un seul fait et une preuve exacte dans l’audit',async()=>{
 audit.mockClear();const calls=[];
 const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('INSERT INTO')?[{id:loss}]:[]};}};
 expect(await service.decideLoss(db,args)).toEqual({loss_id:loss,holder_id:holder,amount_kmf:25});
 expect(calls.filter(x=>x.sql.includes('INSERT INTO')).length).toBe(1);
 expect(audit.mock.calls.length).toBe(1);const after=audit.mock.calls[0][1].after;
 expect(after.loss_operation_key).toBe(key);expect(after.loss_request).toEqual({actor,market:'market',action:'CASH_LOSS_DECIDED',target:holder,deposit_ref:null,amount_kmf:'25.00',reason:args.reason});
});
test('reprise : perte originale relue même après contre-écriture, aucun nouvel INSERT',async()=>{
 audit.mockClear();const calls=[];
 const db={query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('pg_advisory')?[]:sql.includes('FROM market_delegation_audit')?[{same_request:true,reversal_id:loss}]:[proof]};}};
 expect(await service.decideLoss(db,args)).toEqual({loss_id:loss,holder_id:holder,amount_kmf:25});
 expect(calls.length).toBe(3);expect(calls[2].params).toEqual(['market',loss]);expect(audit.mock.calls.length).toBe(0);
});
test('conflit de clé inter-gestes, motif différent, acteur changé, précision interdite',async()=>{
 audit.mockClear();let calls=0;
 const db={query:async(sql)=>{calls++;return {rows:sql.includes('pg_advisory')?[]:[{same_request:false,reversal_id:loss}]};}};
 for(const [change,code] of [[{expectedActor:holder},'custody_actor_changed'],[{amountKmf:'25.001'},'custody_reversal_payload_invalid'],[{reason:'court'},'custody_reversal_payload_invalid'],[{},'custody_operation_conflict']]){
  let err;try{await service.decideLoss(db,{...args,...change});}catch(e){err=e;}expect(err.code).toBe(code);
 }
 expect(calls).toBe(2);expect(audit.mock.calls.length).toBe(0);
});
test('preuve de perte : montant, motif et acteur exacts ; marché et identifiant obligatoires',async()=>{
 let calls=0;const db={query:async()=>{calls++;return {rows:[{...proof,reason:'Autre motif'}]};}};
 expect((await service.lossProof(db,'market',loss)).reason).toBe('Autre motif');
 for(const [m,id,code] of [[null,loss,'custody_market_required'],['market','bad','custody_loss_id_invalid']]){
  let err;try{await service.lossProof(db,m,id);}catch(e){err=e;}expect(err.code).toBe(code);
 }
 expect(calls).toBe(1);
 const replayDb={query:async(sql)=>({rows:sql.includes('pg_advisory')?[]:sql.includes('FROM market_delegation_audit')?[{same_request:true,reversal_id:loss}]:[{...proof,reason:'Autre motif'}]})};
 let err;try{await service.decideLoss(replayDb,args);}catch(e){err=e;}expect(err.code).toBe('custody_operation_proof_mismatch');
});
