/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const css = fs.readFileSync(
  path.join(ROOT, 'public/dashboards/canonical/css/hero-first-shell-conformance-v1.css'),
  'utf8'
);
const html = fs.readFileSync(
  path.join(ROOT, 'public/dashboards/canonical/index.html'),
  'utf8'
);

describe('Hero-first shell conformance v1', () => {
  test('les dashboards overview ont une rangée de recherche au-dessus du Hero, sans onglets N2', () => {
    expect(css).toContain('body.kmc-shell-v4.kmc-hero-first');
    expect(css).not.toContain(':is([data-kmc-surface=');
    expect(css).toContain('> .kmc-admin-domain-tabs');
    expect(css).toContain('display: none');
    expect(css).toContain('> .kmc-admin-topbar');
    expect(css).toMatch(/> \.kmc-admin-topbar \{\s*position: relative;/);
    expect(css).not.toMatch(/> \.kmc-admin-topbar \{\s*position: absolute;/);
  });

  test('la recherche et le marché restent visibles et séparés du Hero', () => {
    expect(css).toContain('--kmc-hero-search-w: 280px');
    expect(css).toContain('--kmc-hero-market-w: 240px');
    expect(css).toContain('> .kmc-admin-topbar .kmc-admin-market-select');
    expect(css).toContain('height: 46px');
    expect(css).toContain('margin: 0 auto');
    expect(css).toContain('width: min(100%, var(--kmc-layout-max, 100%))');
    expect(css).toContain('[data-dashboard-role="hero"]');
  });

  test('la période Commerce rejoint la rangée de contrôles et un feedback vide ne décentre pas le Hero', () => {
    expect(css).toContain('[data-dashboard-role="hero"] > .kmc-decision-toolbar');
    expect(css).toContain('.kmc-workspace-feedback:empty');
    expect(css).toContain('.kmc-cockpit-decisions');
  });

  test('la couche est chargée après le Visual Canon et le Layout Canon', () => {
    const visual = html.indexOf('/dashboards/canonical/css/komerce-visual-canon-v1.css');
    const layout = html.indexOf('/dashboards/canonical/css/komerce-layout-canon-v1.css');
    const shell = html.indexOf('/dashboards/canonical/css/hero-first-shell-conformance-v1.css');
    expect(visual).toBeGreaterThan(-1);
    expect(layout).toBeGreaterThan(visual);
    expect(shell).toBeGreaterThan(layout);
  });

  test('le mobile revient au flux naturel', () => {
    expect(css).toContain('@media (max-width: 760px)');
    expect(css).toContain('position: static');
  });
});

describe('Hero-first shell conformance v1 — Commandes', () => {
  test('Commandes (decision dashboard sans classe cockpit) reçoit le même cadre de page', () => {
    expect(css).toContain('[data-kmc-surface="orders"] .kmc-dashboard.kmc-decision-dashboard');
    expect(css).toContain('padding: var(--kmc-layout-page-pad-top, 18px)');
  });
});

describe('Hero-first shell conformance v1 — cadre des contrôles', () => {
  test('les contrôles suivent le cadre de page centré du Hero (écran large) sans capter les clics', () => {
    expect(css).toContain('--kmc-hero-sidebar-w: var(--kmc-shell-sidebar-width, 260px)');
    expect(css).toContain('pointer-events: none');
    expect(css).toContain('flex-wrap: nowrap');
  });
});

describe('Hero-first shell conformance v1 — cadre commun Action Center / Commandes', () => {
  test('Action Center et Commandes plafonnent leur cadre au Layout Canon (comme les cockpits)', () => {
    expect(css).toContain('width: min(100%, var(--kmc-layout-max, 100%))');
    expect(css).toContain('max-width: none;');
    expect(css).toContain('[data-kmc-surface="action-center"] #canonical-admin-root {\n  box-sizing: border-box;');
  });
});

describe('Hero-first shell conformance v1 — workspaces', () => {
  test('les workspaces partagent le cadre de page des overviews', () => {
    expect(css).toContain('[data-kmc-surface$="-workspace"], [data-kmc-surface="client-index"], [data-kmc-surface="users-admin"], [data-kmc-surface="providers-admin"]) #canonical-admin-root {');
    expect(css).toContain('#canonical-admin-root .kmc-dashboard.kmc-decision-dashboard');
    expect(css).toContain('#canonical-admin-root > div');
  });

  test('le second en-tête legacy du Catalogue est rétrogradé en liens rapides', () => {
    expect(css).toContain('.kmc-catalog-decision-overview ~ .kmc-workspace-header');
    expect(css).toContain('.kmc-workspace-header > div:first-child');
  });

  test('les kickers des workspaces reprennent la pastille champagne des overviews', () => {
    expect(css).toMatch(/\[data-dashboard-role="hero"\] \.kmc-workspace-kicker \{[^}]*color: var\(--kmc-brand-navy, #071A3D\)/);
    expect(css).toMatch(/\.kmc-workspace-kicker::before \{\s*display: none;/);
  });
});

describe('Hero-first shell conformance v1 — Clients', () => {
  test('la page Clients reçoit le cadre des workspaces', () => {
    expect(css).toContain('[data-kmc-surface="client-index"]');
    expect(css).toContain('[data-kmc-surface="users-admin"]');
    expect(css).toContain('[data-kmc-surface="providers-admin"]');
  });
});

test('hero-first-shell-conformance-v1.css : plancher typographique (aucun texte sous 10 px)', () => {
  expect(require('../helpers/fontFloor').tinyFonts('hero-first-shell-conformance-v1.css')).toEqual([]);
});

test('hero-first-shell-conformance-v1.css : gouttière du drapeau préservée sur le sélecteur de marché', () => {
  const css = require('fs').readFileSync(require('path').join(__dirname, '../../public/dashboards/canonical/css/hero-first-shell-conformance-v1.css'), 'utf8');
  expect(css).toContain('.kmc-admin-market-select.has-flag { padding-left: 40px; }');
});

test('hero illustration lane adapts instead of consuming a fixed 560px at every width', () => {
  expect(css).toContain('--kmc-hero-lane: clamp(280px, 34%, 560px)');
  expect(css).not.toContain('--kmc-hero-lane: 560px;');
});
