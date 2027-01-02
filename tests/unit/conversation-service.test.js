'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const svc=require('../../services/conversation-service');
const request={id:'11111111-1111-4111-8111-111111111111',status:'new'};
const actorId='22222222-2222-4222-8222-222222222222';
describe('conversation channel policy',()=>{
  test.each([['client','internal'],['hub','client'],['unknown','client']])('refuses scope %s on %s',(scope,visibility)=>{
    expect(()=>svc.prepare({scope,visibility,body:'test'})).toThrow();
  });
  test.each([['client','client'],['hub','internal'],['market','client'],['market','internal']])('permits authorized scope %s on %s',(scope,visibility)=>{
    expect(svc.prepare({scope,visibility,body:'message'})).toMatchObject({body:'message',visibility});
  });
  test('accepts six photos per message and rejects empty message, seventh file and oversized text',()=>{
    expect(()=>svc.prepare({scope:'client',visibility:'client',body:' '})).toThrow('CONVERSATION_MESSAGE_EMPTY');
    expect(()=>svc.prepare({scope:'client',visibility:'client',body:'a'.repeat(2001)})).toThrow('CONVERSATION_TEXT_INVALID');
    expect(()=>svc.prepare({scope:'client',visibility:'client',files:Array(7).fill({})})).toThrow('CONVERSATION_TOO_MANY_PHOTOS');
  });
  test('only a supplier answer may carry photos among internal events, and only from the market',()=>{
    const files=[{}],event=(scope,visibility,eventType)=>()=>svc.prepare({scope,visibility,eventType,files,body:'x'});
    expect(event('market','internal','forwarded')).toThrow('CONVERSATION_EVENT_FORBIDDEN');
    expect(event('market','client','supplier_reply')).toThrow('CONVERSATION_EVENT_FORBIDDEN');
    expect(event('hub','internal','supplier_reply')).toThrow('CONVERSATION_EVENT_FORBIDDEN');
    expect(event('market','internal','supplier_reply')).not.toThrow('CONVERSATION_EVENT_FORBIDDEN');
  });
  test('closed dossier fails before any write',async()=>{
    const q={query:jest.fn()};
    await expect(svc.append(q,{request:{...request,status:'closed'},actorId,scope:'client',visibility:'client',body:'test'})).rejects.toMatchObject({status:409});
    expect(q.query).not.toHaveBeenCalled();
  });
  test('Hub cannot send client-visible messages and client cannot write internal events',async()=>{
    const q={query:jest.fn()};
    await expect(svc.append(q,{request,actorId,scope:'hub',visibility:'client',body:'test'})).rejects.toMatchObject({status:403});
    await expect(svc.append(q,{request,actorId,scope:'client',visibility:'client',eventType:'closed',body:'test'})).rejects.toMatchObject({status:403});
    expect(q.query).not.toHaveBeenCalled();
  });
  test.each([['client',['client']],['hub',['internal']],['market',['client','internal']]])('list and attachment query both enforce SQL scope %s',async(scope,channels)=>{
    const q={query:jest.fn().mockResolvedValue({rows:[]})};
    await svc.list(q,{requestId:request.id,scope});
    expect(q.query.mock.calls[0][0]).toMatch(/visibility=ANY/);
    expect(q.query.mock.calls[0][1][1]).toEqual(channels);
    await expect(svc.attachment(q,{requestId:request.id,attachmentId:actorId,scope})).rejects.toMatchObject({status:404});
    expect(q.query.mock.calls[1][0]).toMatch(/visibility=ANY/);
    expect(q.query.mock.calls[1][1][2]).toEqual(channels);
  });
});
test('retention uses the persisted SQL timestamp without a JS date round trip',async()=>{
  const q={query:jest.fn().mockResolvedValue({rowCount:2})};
  await svc.setRetention(q,{requestId:request.id});
  expect(q.query).toHaveBeenCalledTimes(1);
  expect(q.query.mock.calls[0][0]).toContain("r.closed_at+interval '180 days'");
  expect(q.query.mock.calls[0][0]).toContain('JOIN client_requests r ON r.id=m.subject_id');
  expect(q.query.mock.calls[0][1]).toEqual([request.id]);
  await svc.setRetention(q,{requestId:request.id,reopening:true});
  expect(q.query.mock.calls[1][0]).toContain('a.purge_after<=now()');
  expect(q.query.mock.calls[2][1]).toEqual([request.id]);
});
