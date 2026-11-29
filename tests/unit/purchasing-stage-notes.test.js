/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
jest.mock('../../db',()=>({}));
const notes=require('../../services/purchasing-stage-notes');
const po='11111111-1111-1111-1111-111111111111';
const actor={id:'22222222-2222-2222-2222-222222222222',role:'agent_hub',full_name:'Hub'};
test('notes: reads only the selected PO and stage',async()=>{
 const q={query:jest.fn().mockResolvedValue({rows:[{id:po,notes:[{body:'Relance'}]}]})};
 await expect(notes.list(po,'confirmation',actor,q)).resolves.toEqual([{body:'Relance'}]);
 expect(q.query.mock.calls[0][1]).toEqual([po,'confirmation']);
});
test('notes: author is authenticated and insert only',async()=>{
 const q={query:jest.fn().mockResolvedValue({rows:[{body:'Relance'}]})};
 await expect(notes.add(po,'confirmation',actor,' Relance ',q)).resolves.toEqual({body:'Relance'});
 expect(q.query.mock.calls[0][0]).toContain('INSERT INTO purchase_order_stage_notes');
 expect(q.query.mock.calls[0][1]).toEqual([po,'confirmation',actor.id,'Hub','Relance']);
});
test.each([['bad', 'confirmation',actor,'Relance',400],[po,'invalid',actor,'Relance',400],[po,'confirmation',{...actor,role:'market_operator'},'Relance',403],[po,'confirmation',actor,' ',400]])('invalid notes refused',async(id,stage,user,body,status)=>{
 const q={query:jest.fn()};
 await expect(notes.add(id,stage,user,body,q)).rejects.toMatchObject({status});
 expect(q.query).not.toHaveBeenCalled();
});
test('missing PO fails closed',async()=>{
 const q={query:jest.fn().mockResolvedValue({rows:[]})};
 await expect(notes.list(po,'reception',actor,q)).rejects.toMatchObject({status:404});
 await expect(notes.add(po,'reception',actor,'Contrôle',q)).rejects.toMatchObject({status:404});
});
