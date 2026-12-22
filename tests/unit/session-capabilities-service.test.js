'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const s=require('../../services/session-capabilities-service');
test('client receives no backoffice destinations even with capabilities',()=>expect(s.destinationsFor({role:'client',markets:[{capabilities:['dashboard.market.read']}]})).toEqual([]));
test('finance without authority cannot see cash',()=>expect(s.destinationsFor({role:'finance',markets:[],financeMarkets:[]})).not.toContain('cash'));
test('purchase context is reserved to admin',()=>{expect(s.contextualFor({role:'admin'})).toContain('purchase');expect(s.contextualFor({role:'market_operator'})).not.toContain('purchase');});
