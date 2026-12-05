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
 const slot={innerHTML:'',setAttribute:jest.fn(),remove:jest.fn()};
 const panel={querySelector:()=>null,insertBefore:jest.fn()};
 const document={getElementById:()=>main,addEventListener:jest.fn(),querySelector:()=>panel,createElement:()=>slot};
 const window={V43SourcingReference:()=>({button:()=>'<button disabled>Import manuel</button>'})};
 vm.runInNewContext(source,{window,document,fetch});
 await new Promise(setImmediate);
 expect(main.innerHTML).not.toContain('href="./tools.html?view=sources"');
 expect(slot.innerHTML.includes('href="./tools.html?view=sources"')).toBe(sourcingWrite);
 expect(main.innerHTML.includes('<button disabled>Import manuel')).toBe(!sourcingWrite);
});

test('Sources affiche un registre serveur vide sans extrapoler une connexion',async()=>{
 const main={contains:()=>true};
 const listeners={};
 const fetch=jest.fn(async url=>Response.json(url.endsWith('/session/capabilities')
   ? {role:'sourcing',destinations:['sourcing']} : {source_controls:[],lots:[]}));
 const document={getElementById:()=>main,addEventListener:(key,handler)=>{listeners[key]=handler;}};
 const window={V43SourcingReference:()=>({button:()=>'',panel:(_,body)=>body})};
 vm.runInNewContext(source,{window,document,fetch});
 await new Promise(setImmediate);
 listeners.click({target:{closest:()=>({dataset:{sl:'tab',ref:'sources'}})}});
 await new Promise(setImmediate);
 expect(main.innerHTML).toContain('Aucune source configurée renvoyée par le serveur.');
 expect(fetch.mock.calls.at(-1)[0]).toBe('/api/admin/workspaces/sourcing/import-cockpit');
});
