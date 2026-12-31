/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const store = require('../../services/credential-action-store');
test('invalid token is rejected without database access', async () => {
  const db = { query: jest.fn() };
  expect(await store.consumeActionToken(db, {token: 'invalid', purpose: 'password_reset'})).toBeNull();
  expect(db.query).not.toHaveBeenCalled();
});
test('tokens are represented by hashes in persistence', async () => {
  const db = {query: jest.fn().mockResolvedValue({rows: []})};
  const issued = await store.createActionToken(db, {userId: 'test-user', purpose: 'account_activation'});
  expect(db.query).toHaveBeenCalledTimes(2);
  expect(db.query.mock.calls[1][1][1]).not.toEqual(issued.token);
});

test('révocation des liens d’un compte sans lecture ni stockage de secret',async()=>{
 const db={query:jest.fn().mockResolvedValue({rowCount:2})};
 await store.revokeUserActionTokens(db,'target');
 expect(db.query).toHaveBeenCalledWith(expect.stringContaining('consumed_at IS NULL'),['target']);
});

test('sans expiration : seulement l’activation, seulement sur le site de recette',()=>{
  const {withoutExpiry}=require('../../services/credential-action-store');
  expect([['account_activation','staging'],['account_activation','production'],['account_activation',undefined],['password_reset','staging']].map(([p,e])=>withoutExpiry(p,{KOMERCE_ENV:e}))).toEqual([true,false,false,false]);
});
