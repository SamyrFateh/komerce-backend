/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const { build } = require('../../public/dashboards/v43/v43-data');

test('la session Support ouvre la documentation projetée et conserve le rôle serveur', () => {
  const caps = { role: 'support', central: false, markets: [], destinations: ['docs'] };
  expect(build({ me: { full_name: 'Support' }, caps })).toMatchObject({
    denied: false, role: 'support', serverRole: 'support', central: false,
    destinations: ['docs'], page: 'docs', rights: { support: ['docs'] },
  });
  expect(build({ caps: { ...caps, destinations: [] } })).toEqual({ denied: true, role: 'support' });
});

test.each([['agent_relais','relay'],['finance','cash'],['sourcing','sourcing']])('le poste métier historique reste initial pour %s', (role, destination) => {
  expect(build({caps:{role,destinations:['hub',destination,'docs']}}).page).toBe(destination);
});

test('les Achats restent hors du menu et sont autorisés comme destination contextuelle', () => {
 const result=build({caps:{role:'admin',destinations:['ops'],contextual:['purchase']}});
 expect(result.destinations).toEqual(['ops']);
 expect(result.contextual).toEqual(['purchase']);
 expect(result.rights.admin).toEqual(['ops','purchase']);
});

test('le profil Sourcing ouvre seulement les destinations émises par le serveur',()=>{
 expect(build({caps:{role:'sourcing',destinations:['sourcing'],markets:[]}}))
  .toMatchObject({role:'sourcing',page:'sourcing',destinations:['sourcing']});
 expect(build({caps:{role:'sourcing',destinations:[]}}).denied).toBe(true);
});
