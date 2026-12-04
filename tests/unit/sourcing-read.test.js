/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../../public/dashboards/v43/sourcing/sourcing-read'),'utf8');

test.each([true,false])('le suivi affiche les entrées opérateur uniquement avec grant (%s)',async sourcingWrite=>{
 const main={};
 const caps={role:'admin',destinations:['sourcing'],sourcingWrite};
 const fetch=jest.fn().mockResolvedValueOnce(Response.json(caps))
   .mockResolvedValueOnce(Response.json({source_controls:[],lots:[]}));
 const document={getElementById:()=>main,addEventListener:jest.fn()};
 const window={V43SourcingReference:()=>({button:()=>'<button disabled>Import manuel</button>'})};
 vm.runInNewContext(source,{window,document,fetch});
 await new Promise(setImmediate);
 expect(main.innerHTML.includes('href="./tools.html?view=sources"')).toBe(sourcingWrite);
 expect(main.innerHTML.includes('<button disabled>Import manuel')).toBe(!sourcingWrite);
});
