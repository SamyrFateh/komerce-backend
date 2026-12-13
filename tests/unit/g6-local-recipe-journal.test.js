/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {create,inspect,prepare,recordReadback}=require('../../scripts/recette/local/recipe-journal');
const context={scenario_id:'M06',market:'KM',run_id:'11111111-1111-4111-8111-111111111111',
 sha:'a'.repeat(40),db_fingerprint:'b'.repeat(24),environment:'LOCAL_TEST_ONLY',production_permitted:false};
const order={order_id:'22222222-2222-4222-8222-222222222222',order_reference:'KM-MO01-B7Q4X00'};
let root,dir;
beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'g6-journal-'));dir=path.join(root,'run');create(dir,context);});
afterEach(()=>fs.rmSync(root,{recursive:true,force:true}));
function readback(intent,overrides={}){return recordReadback(dir,context,{stage_id:intent.stage_id,intent_id:intent.intent_id,order,evidence_sha256:'c'.repeat(64),...overrides});}
test('intent persists across read and blocks every further mutation until reconciliation',()=>{
 const intent=prepare(dir,context,'BUYER');
 expect(inspect(dir,context)).toMatchObject({pending:intent,next_action:'RECONCILE_REQUIRED',execution_authorized:false});
 expect(()=>prepare(dir,context,'BUYER')).toThrow('LOCAL_RECONCILIATION_REQUIRED');
 expect(()=>prepare(dir,context,'RELAY_CASH')).toThrow('LOCAL_RECONCILIATION_REQUIRED');
 expect(()=>readback(intent,{intent_id:'different'})).toThrow('LOCAL_READBACK_INTENT_MISMATCH');
 expect(()=>readback(intent,{evidence_sha256:''})).toThrow('LOCAL_READBACK_EVIDENCE_REQUIRED');
 expect(inspect(dir,context).pending).toEqual(intent);
});
test('readback binds a single order and permits only the next canonical stage',()=>{
 expect(()=>prepare(dir,context,'RELAY_CASH')).toThrow('LOCAL_STAGE_REPLAY_OR_OUT_OF_ORDER');
 const buyer=prepare(dir,context,'BUYER');expect(readback(buyer)).toMatchObject({order,next_stage:'RELAY_CASH',pending:null,verdict:'NOT_PROVEN'});
 expect(()=>prepare(dir,context,'BUYER')).toThrow('LOCAL_STAGE_REPLAY_OR_OUT_OF_ORDER');
 expect(()=>readback(buyer)).toThrow('LOCAL_READBACK_INTENT_MISMATCH');
 const cash=prepare(dir,context,'RELAY_CASH');
 expect(()=>readback(cash,{order:{...order,order_reference:'KM-MO01-Z123400'}})).toThrow('LOCAL_JOURNAL_ORDER_DRIFT');
 expect(inspect(dir,context).pending).toEqual(cash);
 expect(readback(cash)).toMatchObject({next_stage:'HUB_PO',order,execution_authorized:false});
});
test('drift, unregistered profiles, tampered or incomplete events fail closed',()=>{
 expect(()=>inspect(dir,{...context,sha:'d'.repeat(40)})).toThrow('LOCAL_JOURNAL_TARGET_DRIFT');
 expect(()=>inspect(dir,{...context,db_fingerprint:'e'.repeat(24)})).toThrow('LOCAL_JOURNAL_TARGET_DRIFT');
 expect(()=>inspect(dir,{...context,scenario_id:'M01'})).toThrow('LOCAL_JOURNAL_PROFILE_NOT_BOUND');
 const buyer=prepare(dir,context,'BUYER');readback(buyer);
 fs.unlinkSync(path.join(dir,'000001.json'));
 expect(()=>inspect(dir,context)).toThrow('LOCAL_JOURNAL_GAP_OR_FOREIGN_FILE');
});
test('partial write is never silently discarded',()=>{
 fs.writeFileSync(path.join(dir,'000001.json'),'{');
 expect(()=>prepare(dir,context,'BUYER')).toThrow('LOCAL_JOURNAL_CORRUPT');
});
test('a modified record digest cannot be accepted',()=>{
 const file=path.join(dir,'000000.json');
 const e=JSON.parse(fs.readFileSync(file,'utf8'));e.digest='f'.repeat(64);
 fs.writeFileSync(file,JSON.stringify(e));
 expect(()=>inspect(dir,context)).toThrow('LOCAL_JOURNAL_CHAIN_INVALID');
});
