/** @komerce-arch-lite
 * @role g6-local-import-vendor-contract-tests
 * @domain recette
 * @layer test
 * @owner backend-core
 * @purpose Check supplier simulation proof payloads and exact PO quote.
 * @impact-areas recette, purchasing
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const {quoteFor,simulatedPayload,matchesSimulation}=require('../../scripts/recette/local/campaign-import-vendor');
const po={id:'po',trigger_mode:'manual',lines:[{id:'b',quantity:2,unit_price:12.5,currency:'AED'},{id:'a',quantity:1,unit_price:5,currency:'AED'}]};
test('grouped quote and local simulation proof exact',()=>{
 expect(quoteFor(po)).toEqual({amount:30,currency:'AED'});
 const sent=simulatedPayload(po,false),confirm=simulatedPayload(po,true);
 expect(sent).toEqual({simulated:true,channel:'other',supplier_order_id:'SIM-LOCAL-po'});
 expect(confirm.purchase_proof_ref).toBe('SIM-LOCAL-ACHAT-po');
 expect(matchesSimulation({...confirm,lines:[...confirm.lines].reverse()},po,true)).toBe(true);
 expect(matchesSimulation({...sent,channel:'api'},po,false)).toBe(false);
 expect(matchesSimulation({...sent,supplier_order_id:'SIM-STAGING-po'},po,false)).toBe(false);
 expect(matchesSimulation({...confirm,lines:confirm.lines.slice(0,1)},po,true)).toBe(false);
 expect(matchesSimulation({...confirm,tracking_number:'real'},po,true)).toBe(false);
});
test('automatic or mixed currency PO refused',()=>{
 expect(()=>quoteFor({...po,trigger_mode:'auto'})).toThrow('LOCAL_IMPORT_PO_QUOTE_INVALID');
 expect(()=>quoteFor({...po,lines:[po.lines[0],{...po.lines[1],currency:'USD'}]})).toThrow('LOCAL_IMPORT_PO_QUOTE_INVALID');
});

test('supplier negative payload keeps simulation proof and exact line identities',()=>{
 const one={...po,lines:[po.lines[1]]},body=simulatedPayload(one,true);
 body.lines[0].confirmed_quantity=0;
 expect(body.lines).toEqual([{purchase_line_id:'a',confirmed_quantity:0}]);
 expect(body.supplier_order_id).toBe('SIM-LOCAL-po');
 const {acceptRefusal}=require('../../scripts/recette/local/campaign-import-purchasing-edge');
 expect(acceptRefusal('confirm',409,'G6_SUPPLIER_SIMULATED_CONFIRMATION_PROOF_INVALID')).toBe(true);
 expect(acceptRefusal('confirm',200,'G6_SUPPLIER_SIMULATED_CONFIRMATION_PROOF_INVALID')).toBe(false);
});
