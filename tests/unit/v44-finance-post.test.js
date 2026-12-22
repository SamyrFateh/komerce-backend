/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const { postContext, financePostGroups } = require('../../scripts/v43-front/finance-views');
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

describe('Finance: functional navigation without duplicate tabs',()=>{
  const state=(posting,markets)=>({role:'finance',market:markets.length?'KM':'ALL',caps:{role:'finance',destinations:['cash'],financePosting:posting,financeMarkets:markets},rights:{central:!!markets.length,journal:!!markets.length},workspace:markets.length?{}:null});
  test('each native reader belongs to only one section',()=>{
    const groups=financePostGroups(state(true,['KM']));
    const tabs=groups.flatMap(g=>g.tabs);
    expect(new Set(tabs).size).toBe(tabs.length);
    expect(groups.map(g=>g.tabs[0])).toEqual(['À valider','Garde cash','Rapprochements','Journal & pièces']);
    expect(tabs).not.toContain('Gérer les remboursements');
  });
  test('queue-only finance receives no market reader',()=>{
    expect(financePostGroups(state(true,[])).map(g=>g.tabs)).toEqual([['À valider'],[],[],[]]);
  });
  test('read-only finance does not receive payment writers',()=>{
    const groups=financePostGroups(state(false,['KM']));
    expect(groups[0].tabs[0]).toBe('Synthèse');
    expect(groups.flatMap(g=>g.tabs)).not.toContain('Gérer les factures Hub');
  });
});
