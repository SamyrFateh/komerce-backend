/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const {revokeScannerToken}=require('../../services/scanner-token-revocation-service');
test('révoque seulement le jeton exact, sans toucher la session parente',async()=>{
 const q={query:jest.fn().mockResolvedValue({})};
 const jti='11111111-1111-4111-8111-111111111111',expires=2000000000;
 await revokeScannerToken(q,{jti,expires});
 expect(q.query).toHaveBeenCalledTimes(1);
 expect(q.query.mock.calls[0][0]).toContain('ON CONFLICT (jti) DO NOTHING');
 expect(q.query.mock.calls[0][1]).toEqual([jti,expires]);
});
test.each([{jti:'invalid',expires:2000000000},{jti:'11111111-1111-4111-8111-111111111111',expires:null}])('refuse identité incomplète %j',async input=>{
 const q={query:jest.fn()};
 await expect(revokeScannerToken(q,input)).rejects.toThrow(TypeError);
 expect(q.query).not.toHaveBeenCalled();
});
