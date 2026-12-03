/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/purchase/purchase-boot.js'),'utf8');

test.each([
 ['admin',['purchase'],true],
 ['market_operator',[],false],
 ['admin',[],false],
])('l’entrée Achats exige la projection contextuelle et l’administration (%s)', async (role, contextual, allowed) => {
 const main={};
 const mount=jest.fn().mockResolvedValue({});
 const window={KomerceCanonicalUI:{},KomerceCanonicalPurchasingWorkspace:{mount}};
 const fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>({role,contextual})});
 window.fetch=fetch;
 await vm.runInNewContext(code,{window,document:{getElementById:()=>main},fetch});
 expect(mount).toHaveBeenCalledTimes(allowed?1:0);
 expect(fetch).toHaveBeenCalledTimes(allowed?2:1);
});
