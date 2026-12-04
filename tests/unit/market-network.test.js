'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const fs = require('fs');
const path = require('path');

const ui = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical', 'js', 'market-network.js'), 'utf8');

describe('market-network (Réseau local) — île et rattachement agent', () => {
  test('résolution du Market ID identique à Autonomie pays, sans fallback silencieux', () => {
    expect(ui).toContain('KomerceAdminContext');
    expect(ui).toContain('contract.resolveExplicitMarket(context, search).marketCode');
    expect(ui).not.toContain('return allowed[0] || null');
  });
  test('marché insulaire : sélecteur d\'île alimenté par island_options du serveur, obligatoire, remplace le champ libre', () => {
    expect(ui).toContain('relaisData.island_options || []');
    expect(ui).toContain('islandOptions.forEach((code)');
    expect(ui).toContain('islandSelect.required = true');
    expect(ui).toContain("L’île du relais est obligatoire.");
    expect(ui).toContain('island_code: islandSelect.value');
    expect(ui).toContain('...(islandOptions.length ? [] : [[\'island\'');
  });
  test('rattachement : geste réservé à network.update, agents issus du serveur, POST sur la route gouvernée', () => {
    expect(ui).toContain("relais.is_active && canUpdate && agents.length");
    expect(ui).toContain('/network/relais-agents');
    expect(ui).toContain('/network/relais/${encodeURIComponent(relais.id)}/agents');
    expect(ui).toContain('body: { user_id: select.value }');
    expect(ui).not.toMatch(/market_id|marketId/);
  });
  test('le lien de l’équipe pointe sur la section Réseau Local', () => {
    expect(ui).toContain("section.id = 'market-network'");
    expect(ui).toContain("summary.id = 'market-providers'");
  });
});

require('../helpers/canon-market-domain-modules').proveDeniedModule('market-network','KomerceMarketNetwork');

test('modification des coordonnées sur les writers existants et isolation du poste prestataires',()=>{
 expect(ui).toContain("method: existing?'PUT':'POST'");
 expect(ui).toContain('if(!providersOnly)try');
 expect(ui).toContain("renderProviderCreateForm(marketCode,true,refresh,provider)");
 expect(ui).toContain("renderRelaisCreateForm(marketCode,true,refresh,islandOptions,relais)");
});
