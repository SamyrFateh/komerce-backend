/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const {canOperate,scopedFetch,toolDestination}=require('../../public/dashboards/v43/sourcing/sourcing-tools');
const origin='https://komerce.test';
const source='/api/admin/workspaces/sourcing/sources/SRC-TEST';
const authority=(role='sourcing',grant=true)=>Response.json({role,destinations:['sourcing'],sourcingWrite:grant});
const post={method:'POST',body:'{}'};

test('le grant est explicite et borné aux rôles canoniques',()=>{
 expect(canOperate({role:'sourcing',destinations:['sourcing'],sourcingWrite:true})).toBe(true);
 expect(canOperate({role:'admin',destinations:['sourcing']})).toBe(false);
 expect(canOperate({role:'market_operator',destinations:['sourcing'],sourcingWrite:true})).toBe(false);
});

test('la révocation et les secrets sont refusés avant tout envoi métier',async()=>{
 const fetch=jest.fn().mockResolvedValue(authority('sourcing',false));
 const send=scopedFetch(fetch,origin,'sourcing');
 expect((await send(source+'/credentials/rotate',post)).status).toBe(403);
 expect(fetch).not.toHaveBeenCalled();
 expect((await send(source+'/activate',post)).status).toBe(403);
 expect(fetch).toHaveBeenCalledTimes(1);
});

test('un accusé perdu verrouille les mutations de la page et laisse les lectures disponibles',async()=>{
 const fetch=jest.fn().mockResolvedValueOnce(authority()).mockRejectedValueOnce(Error('connection'))
  .mockResolvedValueOnce(Response.json({source_controls:[]}));
 const send=scopedFetch(fetch,origin,'sourcing');
 expect((await send(source+'/import-now',post)).status).toBe(502);
 expect((await send(source+'/import-now',post)).status).toBe(409);
 expect((await send('/api/admin/workspaces/sourcing/import-cockpit')).ok).toBe(true);
 expect(fetch.mock.calls.filter(([url])=>url.endsWith('/import-now'))).toHaveLength(1);
});

test('l’admin avec grant envoie son geste au writer canonique et le premier refus reste lisible',async()=>{
 const fetch=jest.fn().mockResolvedValueOnce(authority('admin'))
  .mockResolvedValueOnce(Response.json({error:'Refus canonique'},{status:403}))
  .mockResolvedValueOnce(authority('admin')).mockResolvedValueOnce(Response.json({ok:true,result:{}}));
 const send=scopedFetch(fetch,origin,'admin');
 await expect((await send(source+'/credentials/revoke',post)).json()).resolves.toEqual({error:'Refus canonique'});
 expect((await send(source+'/credentials/revoke',post)).ok).toBe(true);
 expect(fetch.mock.calls[3][0]).toBe(origin+source+'/credentials/revoke');
});

test('les liens des deux contrôleurs restent dans le cadre Sourcing',()=>{
 expect(toolDestination('/admin/import-runtime?run=KIR-000123#source',origin))
  .toBe('/dashboards/v43/sourcing/tools.html?run=KIR-000123#source');
 expect(toolDestination('/admin/workspaces/sourcing?candidate_ref=KSC-01',origin))
  .toBe('/dashboards/v43/sourcing/tools.html?candidate_ref=KSC-01');
 expect(toolDestination('https://outside.test/admin/import-runtime',origin)).toBeNull();
});

test('un accusé perdu laisse une trace de blocage sans contenu métier après remontage',async()=>{
 const {mutationJournal}=require('../../public/dashboards/v43/sourcing/sourcing-tools');
 const values=new Map();
 const storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 const fetch=jest.fn().mockResolvedValueOnce(authority()).mockRejectedValueOnce(Error('connection'));
 await scopedFetch(fetch,origin,'sourcing',mutationJournal(storage))(source+'/activate',post);
 const remounted=mutationJournal(storage);
 expect([...values.values()]).toEqual(['1']);
 expect((await scopedFetch(fetch,origin,'sourcing',remounted)(source+'/activate',post)).status).toBe(409);
 expect(fetch).toHaveBeenCalledTimes(2);
 remounted.clear();
 expect(values.size).toBe(0);
});
