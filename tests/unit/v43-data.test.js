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
