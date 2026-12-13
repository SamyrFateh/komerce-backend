'use strict';
const { postContext } = require('../../scripts/v43-front/finance-views');
describe('V44 finance functional post', () => {
  const state = role => ({role,caps:{destinations:['cash']}});
  test('uses the role and native tab, not a new authorization', () => {
    expect(postContext(state('finance'),'À valider').title).toBe('Poste finance');
    expect(postContext(state('agent_relais'),'Garde cash').title).toBe('Caisse relais');
    expect(postContext(state('admin'),'Garde cash')).toBeNull();
    expect(postContext({role:'finance',caps:{destinations:[]}},'À valider')).toBeNull();
  });
  test('cash custody and closing are explicitly distinct', () => {
    expect(postContext(state('finance'),'Garde cash').description).toContain('ne vaut pas contrôle final');
    expect(postContext(state('finance'),'Clôtures & exports').description).toContain('preuves de clôture');
  });
});
