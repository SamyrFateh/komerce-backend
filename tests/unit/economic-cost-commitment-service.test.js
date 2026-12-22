'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({getClient:jest.fn()}));
jest.mock('../../services/fx-authority',()=>({MINOR_UNITS:{USD:2}}));
jest.mock('../../services/economic-cost-write-authority',()=>({}));
const s=require('../../services/economic-cost-commitment-service');
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', raw={marketCode:'CM',periodStart:'2026-12-01',evidenceRef:'proof',requestKey:'request-1',postId:id,currency:'USD',amountNative:'12.34'};
test('native amount remains exact',()=>expect(s.parseOpen(raw).amountNative).toBe('12.3400'));
test.each(['0','1.001',12.34])('invalid amount %p',amountNative=>expect(()=>s.parseOpen({...raw,amountNative})).toThrow());
test('release cannot carry consumption evidence',()=>expect(()=>s.parseMovement({...raw,kind:'RELEASE',commitmentId:id,structureEventId:id})).toThrow());
