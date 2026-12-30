/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');

// Un poste chargé à la demande sans son module commun s'ouvre sur « Gestion indisponible » : panne vue le 30/12 sur l'équipe et le réseau.
test('postes Équipe et Réseau : le module d’interaction est chargé avant eux', () => {
  const boot = read('scripts/v43-front/b5-boot.js');
  const needs = ['market-team', 'market-network'].filter(name => /KomerceV44Interaction/.test(read(`public/dashboards/canonical/js/${name}.js`)));
  expect(needs).toEqual(['market-team', 'market-network']);
  expect(boot).toContain("v44MarketInlineLoad(root,['admin-context','v44-interaction',kind==='team'?'market-team':'market-network'])");
  expect(boot).toMatch(/\['admin-context','v44-interaction',[^\]]*'market-team','market-network'/);
});
// « context » est le contrat reçu par mount() : le masquer localement faisait planter la vue Opérations dès qu'une KOMBOX était en cours.
test('poste Hub : aucune variable locale ne masque le contexte des dossiers liés', () => {
  expect(read('public/dashboards/v44/bridge/hub-post.js')).not.toMatch(/\b(?:const|let|var)\s+context\b/);
});
