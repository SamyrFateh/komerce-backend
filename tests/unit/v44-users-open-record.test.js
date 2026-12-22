'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { readFileSync } = require('fs');
const { join } = require('path');
const src = readFileSync(join(__dirname, '../../public/dashboards/v43/b5-boot.js'), 'utf8');
const block = src.slice(src.indexOf('function mountNativeUserEntries(){'), src.indexOf('async function mountNativeCentralUser('));

test('Utilisateurs : chaque ligne ouvre la fiche, le lien Marchés est nommé comme tel', () => {
  expect(block).toContain("open.textContent='Ouvrir la fiche'");
  expect(block).toContain('open.dataset.b5CentralUsers=u.id');
  expect(block).toContain('Aller à la page Marchés →');
  expect(block).not.toContain('Consulter la fiche');
});
test('Équipes locales : fiche liée seulement si une seule identité correspond', () => {
  expect(block).toContain('u.scopes?.includes(market.textContent)');
  expect(block).toContain('if(matches.length!==1)continue;');
});
