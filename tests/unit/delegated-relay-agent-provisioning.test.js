'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../services/market-delegation-service',()=>({
 resolveAuthorization:jest.fn(),assertGrantAllowed:jest.fn(),addMembership:jest.fn(),audit:jest.fn(),
 delegationError:(code,message,status)=>Object.assign(new Error(message),{code,status})
}));
jest.mock('../../services/relais-mutation-service',()=>({getOwnedRelais:jest.fn()}));
jest.mock('../../services/user-mutation-service',()=>({createAdminUser:jest.fn(),markUserPendingActivation:jest.fn(),assignAgentRelais:jest.fn()}));
jest.mock('../../services/credential-action-store',()=>({createActionToken:jest.fn()}));
jest.mock('bcryptjs',()=>({hash:jest.fn(async()=> 'hashed-random-password')}));
const d=require('../../services/market-delegation-service'),r=require('../../services/relais-mutation-service'),u=require('../../services/user-mutation-service'),c=require('../../services/credential-action-store');
const {provisionRelayAgent}=require('../../services/delegated-relay-agent-provisioning');
const id='22222222-2222-4222-8222-222222222222';
const input={marketCode:'KM',relaisId:id,actorRole:'market_operator',actorUserId:'actor',identity:{full_name:'Agent test',email:' Agent@Example.test '}};
let db;
beforeEach(()=>{
 jest.resetAllMocks();require('bcryptjs').hash.mockResolvedValue('hashed-random-password');
 db={query:jest.fn().mockResolvedValue({rows:[]})};
 d.resolveAuthorization.mockResolvedValue({market_id:'market-km',assignment_id:'assignment-km',membership_id:'grantor',currency:'KMF'});
 r.getOwnedRelais.mockResolvedValue({id,is_active:true});
 u.createAdminUser.mockResolvedValue({rows:[{id:'new-user',full_name:'Agent test',email:'agent@example.test'}]});
 d.addMembership.mockResolvedValue({id:'new-membership'});
 u.assignAgentRelais.mockResolvedValue({status:'assigned'});
 c.createActionToken.mockResolvedValue({token:'internal-secret'});
});
test('fixed new relay profile, exact three authorities, existing grant ceiling, activation and audit',async()=>{
 const result=await provisionRelayAgent(db,input);
 expect(d.resolveAuthorization.mock.calls.map(([,x])=>x.requiredCapability)).toEqual(['network.update','team.invite','team.grant']);
 expect(r.getOwnedRelais).toHaveBeenCalledWith(db,{marketId:'market-km',relaisId:id});
 expect(d.assertGrantAllowed).toHaveBeenCalledWith(db,{assignmentId:'assignment-km',actorUserId:'actor',actorIsCentral:false,capabilities:['execution.parcel.receive','execution.parcel.collect']});
 expect(u.createAdminUser).toHaveBeenCalledWith(db,{fullName:'Agent test',email:'agent@example.test',role:'agent_relais',currencyPref:'KMF',passwordHash:'hashed-random-password'});
 expect(u.markUserPendingActivation).toHaveBeenCalledWith(db,'new-user');
 expect(d.addMembership).toHaveBeenCalledWith(db,expect.objectContaining({assignmentId:'assignment-km',actorIsCentral:false,capabilities:['execution.parcel.receive','execution.parcel.collect']}));
 expect(u.assignAgentRelais).toHaveBeenCalledWith(db,{userId:'new-user',relaisId:id});
 expect(c.createActionToken).toHaveBeenCalledWith(db,{userId:'new-user',purpose:'account_activation'});
 expect(result.user).toMatchObject({role:'agent_relais',relais_id:id,account_activation_required:true});
 expect(JSON.stringify(result.user)).not.toContain('internal-secret');
 expect(JSON.stringify(d.audit.mock.calls)).not.toContain('internal-secret');
});
test.each(['agent_hub','agent_relais','client','admin'])('reject actor %s before any read or mutation',async role=>{
 await expect(provisionRelayAgent(db,{...input,actorRole:role})).rejects.toMatchObject({status:403});
 expect(d.resolveAuthorization).not.toHaveBeenCalled();expect(u.createAdminUser).not.toHaveBeenCalled();
});
test.each([{role:'admin'},{market_id:'foreign'},{capabilities:['team.grant']},{password:'123'},{user_id:'existing'}])('reject injected identity fields %j',async extra=>{
 await expect(provisionRelayAgent(db,{...input,identity:{...input.identity,...extra}})).rejects.toMatchObject({status:400});expect(d.resolveAuthorization).not.toHaveBeenCalled();
});
test('missing team.invite or team.grant blocks before user creation',async()=>{
 d.resolveAuthorization.mockResolvedValueOnce({market_id:'market-km',assignment_id:'assignment-km',membership_id:'grantor'}).mockRejectedValueOnce(Object.assign(new Error('denied'),{status:403}));
 await expect(provisionRelayAgent(db,input)).rejects.toMatchObject({status:403});expect(u.createAdminUser).not.toHaveBeenCalled();
});
test('foreign relay is not disclosed, inactive relay cannot provision',async()=>{
 r.getOwnedRelais.mockRejectedValueOnce(Object.assign(new Error('not found'),{status:404}));
 await expect(provisionRelayAgent(db,input)).rejects.toMatchObject({status:404});
 r.getOwnedRelais.mockResolvedValueOnce({id,is_active:false});
 await expect(provisionRelayAgent(db,input)).rejects.toMatchObject({status:409});
 expect(u.createAdminUser).not.toHaveBeenCalled();
});
test('existing identity never converted or assigned',async()=>{
 db.query.mockResolvedValue({rows:[{id:'existing'}]});
 await expect(provisionRelayAgent(db,input)).rejects.toMatchObject({status:409});
 expect(u.createAdminUser).not.toHaveBeenCalled();expect(u.assignAgentRelais).not.toHaveBeenCalled();
});
test('failed relay binding prevents token issuance and leaves caller transaction to roll back',async()=>{
 u.assignAgentRelais.mockResolvedValue({status:'relais_not_found'});
 await expect(provisionRelayAgent(db,input)).rejects.toMatchObject({status:409});
 expect(c.createActionToken).not.toHaveBeenCalled();
});
