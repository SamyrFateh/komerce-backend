'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../../public/dashboards/canonical/js/market-team.js'), 'utf8');

describe('market-team — libellés des capacités', () => {
  test('l\'habilitation à recevoir des espèces est libellée avec son plafond par personne', () => {
    expect(src).toContain("'cash.custody.receive': 'Recevoir des espèces en garde (plafond par personne)'");
  });

  test('le contrôle des encaissements reste libellé', () => {
    expect(src).toContain("'cash_control.policy.manage': 'Gérer le contrôle des encaissements'");
  });

  test('l’ancre Équipe reste présente sur la section montée', () => {
    expect(src).toContain("section.id = 'market-team'");
  });
});

require('../helpers/canon-market-domain-modules').proveDeniedModule('market-team','KomerceMarketTeam');
test('le poste équipe embarqué résout son marché puis respecte le refus du transport canonique',async()=>{
 const source=require('node:fs').readFileSync(require.resolve('../../public/dashboards/canonical/js/market-team.js'),'utf8');
 const resolveExplicitMarket=jest.fn(()=>({marketCode:'KM'}));
 const window={document:{getElementById:()=>null},KomerceAdminContext:{resolveExplicitMarket}};
 require('node:vm').runInNewContext(source,{window});
 const root={querySelector:()=>null,classList:{contains:()=>true},appendChild:jest.fn()};
 const transport=jest.fn().mockResolvedValueOnce({markets:[{code:'KM'}]})
  .mockRejectedValueOnce(Object.assign(Error('Refus'),{status:403}));
 await window.KomerceMarketTeam.mount({root,marketCode:'KM',requestImpl:transport});
 expect(resolveExplicitMarket).toHaveBeenCalledWith({markets:[{code:'KM'}]},'?market=KM');
 expect(transport.mock.calls.map(([url])=>url)).toEqual(['/api/admin/dashboard/context','/api/market-delegation/markets/KM/team']);
 expect(root.appendChild).not.toHaveBeenCalled();
});

describe('libellés métier des droits (affichage seulement)', () => {
  test('toute capability du référentiel a un libellé métier dans market-team.js', () => {
    const fs = require('fs');
    const path = require('path');
    const { CAPABILITIES } = require('../../config/market-delegation-capabilities');
    const src = fs.readFileSync(path.join(__dirname, '../../public/dashboards/canonical/js/market-team.js'), 'utf8');
    const labelled = new Set([...src.matchAll(/^\s+'([a-z_.]+)': '([^']+)'/gm)].map(m => m[1]));
    const missing = CAPABILITIES.map(c => c.capability).filter(c => !labelled.has(c));
    expect(missing).toEqual([]);
  });
});
