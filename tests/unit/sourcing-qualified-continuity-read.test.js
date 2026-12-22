/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const {evaluateApprovedContinuity,readQualifiedContinuity}=require('../../services/sourcing-qualified-continuity-read');
test('missing approval suspends sale',()=>expect(evaluateApprovedContinuity({})).toMatchObject({sellable:false,alert:true,reason:'MANUAL_OFFER_APPROVAL_REQUIRED'}));
test('foreign supplier approval is refused',()=>expect(evaluateApprovedContinuity({row:{supplier_id:'foreign'},supplierId:'local'})).toMatchObject({sellable:false,reason:'MANUAL_OFFER_APPROVAL_SCOPE_INVALID'}));
test('missing canonical unit prevents query',async()=>{const query=jest.fn();expect(await readQualifiedContinuity({query})).toMatchObject({sellable:false,reason:'MANUAL_OFFER_CANONICAL_UNIT_REQUIRED'});expect(query).not.toHaveBeenCalled();});
