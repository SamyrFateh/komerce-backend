/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../../public/dashboards/v43/sourcing/sourcing-read'),'utf8');

test.each([true,false])('le suivi ne remonte pas les entrées historiques même avec grant (%s)',async sourcingWrite=>{
 const main={};
 const caps={role:'admin',destinations:['sourcing'],sourcingWrite};
 const fetch=jest.fn().mockResolvedValueOnce(Response.json(caps))
   .mockResolvedValueOnce(Response.json({source_controls:[],lots:[]}));
 const document={getElementById:()=>main,addEventListener:jest.fn()};
 const window={V43SourcingReference:()=>({button:()=>'<button disabled>Import manuel</button>'})};
 vm.runInNewContext(source,{window,document,fetch,URLSearchParams,location:{search:''}});
 await new Promise(setImmediate);
 expect(main.innerHTML.includes('href="./tools.html?view=sources"')).toBe(false);
 expect(main.innerHTML.includes('<button disabled>Import manuel')).toBe(false);
});

test('Sources affiche un registre serveur vide sans extrapoler une connexion',async()=>{
 const main={contains:()=>true};
 const listeners={};
 const fetch=jest.fn(async url=>Response.json(url.endsWith('/session/capabilities')
   ? {role:'sourcing',destinations:['sourcing']} : {source_controls:[],lots:[]}));
 const document={getElementById:()=>main,addEventListener:(key,handler)=>{listeners[key]=handler;}};
 const window={V43SourcingReference:()=>({button:()=>'',panel:(_,body)=>body})};
 vm.runInNewContext(source,{window,document,fetch,URLSearchParams,location:{search:''}});
 await new Promise(setImmediate);
 listeners.click({target:{closest:()=>({dataset:{sl:'tab',ref:'sources'}})}});
 await new Promise(setImmediate);
 expect(main.innerHTML).toContain('Aucune source configurée renvoyée par le serveur.');
 expect(fetch.mock.calls.at(-1)[0]).toBe('/api/admin/workspaces/sourcing/import-cockpit');
});
