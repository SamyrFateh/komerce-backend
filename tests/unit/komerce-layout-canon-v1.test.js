/** @test-kind unit @test-runner jest @test-requires none */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const css = fs.readFileSync(path.join(ROOT, 'public/dashboards/canonical/css/komerce-layout-canon-v1.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public/dashboards/canonical/index.html'), 'utf8');
const doctrine = fs.readFileSync(path.join(ROOT, 'docs/doctrine/KOMERCE_LAYOUT_CANON_V1.md'), 'utf8');

describe('Komerce layout canon v1', () => {
  test('fige la géométrie desktop issue des mocks', () => {
    expect(css).toContain('--kmc-layout-page-pad-x: 24px');
    expect(css).toContain('--kmc-layout-page-pad-top: 18px');
    expect(css).toContain('--kmc-layout-gap: 12px');
    expect(css).toContain('--kmc-layout-hero-h: 112px');
    expect(css).toContain('--kmc-layout-attention-h: 96px');
  });

  test('impose Hero puis Attention puis Primary puis Secondary', () => {
    expect(doctrine).toContain('Hero → Attention/KPI → Primary → Secondary');
    expect(css).toContain('[data-dashboard-role="hero"]');
    expect(css).toContain('[data-dashboard-role="attention"]');
    expect(css).toContain('[data-dashboard-role="primary"]');
  });

  test('le sélecteur marché appartient visuellement au Hero', () => {
    expect(css).toContain('.kmc-admin-shell > .kmc-market-context');
    expect(doctrine).toContain('carte Périmètre séparée au-dessus du Hero');
  });

  test('la couche layout est chargée après le visual canon', () => {
    const visual = html.indexOf('/dashboards/canonical/css/komerce-visual-canon-v1.css');
    const layout = html.indexOf('/dashboards/canonical/css/komerce-layout-canon-v1.css');
    expect(visual).toBeGreaterThan(-1);
    expect(layout).toBeGreaterThan(visual);
  });

  test('préserve le responsive sans imposer le viewport desktop au mobile', () => {
    expect(css).toContain('@media (max-width: 1180px)');
    expect(css).toContain('@media (max-width: 760px)');
    expect(css).toContain('max-height: none');
  });

  test('Opérations garde ses huit KPI lisibles en quatre, deux puis une colonne', () => {
    expect(css).toContain('[data-dashboard-id="operations"] .kmc-metric-strip');
    expect(css).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))');
    expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
  });
});

describe('komerce-layout-canon-v1 — canon visuel validé (parité mocks)', () => {
  test('contrat de la feuille', () => {
    const css = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public/dashboards/canonical/css/komerce-layout-canon-v1.css'), 'utf8');
    expect(css).toContain('grid-auto-flow: column');
    expect(css).toContain('--kmc-layout-hero-h: 112px');
  });
});

test('V5.4 occupation : largeur utile complète, aucune hauteur artificielle, contenu non tronqué', () => {
  expect(css).toContain('--kmc-layout-max: 100%');
  expect(css).not.toContain('min-height: calc(100vh - 1px)');
  expect(css).not.toContain('max-height: var(--kmc-layout-hero-h)');
  expect(css).not.toMatch(/\n  height: var\(--kmc-layout-(hero|attention)-h\);/);
});
