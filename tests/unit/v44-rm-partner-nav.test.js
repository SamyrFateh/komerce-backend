/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V44 responsable de marché : menu Administration (Utilisateurs, Paramètres, Certifications, Documentation) selon les capabilities effectives, profil limité aux marchés délégués, bandeau du Hub et du poste Relais sans « consultation seule » pour un détenteur de gestes.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { destinationsFor } = require('../../services/session-capabilities-service');
const root = path.join(__dirname, '../..');
const src = f => fs.readFileSync(path.join(root, f), 'utf8');

describe('RM5712 : menu et profil du responsable de marché', () => {
  test('le serveur offre Utilisateurs, Paramètres, Certifications et Documentation selon les capabilities détenues (lecture)', () => {
    const held = ['team.read', 'market_config.read', 'network.read'];
    const all = destinationsFor({ role: 'market_operator', markets: [{ market_code: 'KM', capabilities: held }] });
    expect(all).toEqual(expect.arrayContaining(['users', 'settings', 'providers', 'docs']));
    const none = destinationsFor({ role: 'market_operator', markets: [{ market_code: 'KM', capabilities: ['dashboard.market.read'] }] });
    expect(none).toContain('docs');
    for (const hidden of ['users', 'settings', 'providers']) expect(none).not.toContain(hidden);
  });

  test('Expéditions & douane reste offerte avec hub.supervise (décision du 09/12)', () => {
    expect(destinationsFor({ role: 'market_operator', markets: [{ market_code: 'KM', capabilities: ['hub.supervise'] }] })).toContain('shipping');
    expect(destinationsFor({ role: 'market_operator', markets: [{ market_code: 'KM', capabilities: ['team.read'] }] })).not.toContain('shipping');
  });

  test('le pont V44 range ces rubriques sous « Administration » et libelle le profil avec les seuls marchés délégués', () => {
    const r0 = src('public/dashboards/v44/bridge/r0.js');
    expect(r0).toContain("const adminPages = ['users', 'settings', 'providers', 'docs'];");
    expect(r0).toContain("kmDomainOf = () => (isMarketRole() && adminPages.includes(page) ? 'administration' : baseDomainOf());");
    expect(r0).toContain("roles[profile] = 'Responsable ' + codes.join(' + ');");
    expect(r0).not.toMatch(/Responsable CM \+ CG/);
  });

  test('le bandeau « Consultation · lecture seule » est remplacé pour un détenteur de gestes (Hub et poste Relais)', () => {
    expect(src('public/dashboards/v44/bridge/hub.js')).toContain("Gestes d’exécution délégués · ");
    expect(src('scripts/v43-front/relay-boot.js')).toContain("Gestes d’exécution délégués · ");
    expect(src('public/dashboards/v43/relay/relay-boot.js')).toContain("Gestes d’exécution délégués · ");
  });

  test('sans cible à traiter, un détenteur du geste ne lit plus « Poste en consultation »', () => {
    expect(src('scripts/v43-front/relay-boot.js')).toContain('Aucune cible à traiter : la lecture serveur est vide.');
  });
});
