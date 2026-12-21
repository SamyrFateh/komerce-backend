'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const fs = require('fs');
const path = require('path');

jest.mock('../../utils/logger', () => ({ child: () => ({ error: jest.fn(), warn: jest.fn(), info: jest.fn() }) }));

const { mountHtmlRoutes } = require('../../bootstrap/html-routes');
const ROOT = path.join(__dirname, '..', '..');
const CANONICAL = path.join(ROOT, 'public', 'dashboards', 'canonical');

function fakeApp() {
  const routes = {};
  return { get: jest.fn((routePath, handler) => { routes[routePath] = handler; }), _routes: routes };
}
function fakeRes() {
  return {
    headersSent: false,
    setHeader: jest.fn(), sendFile: jest.fn(), redirect: jest.fn(),
    status: jest.fn().mockReturnThis(), send: jest.fn(), json: jest.fn(),
  };
}

test('import runtime stable URL is served by Canonical generation', () => {
  const app = fakeApp();
  mountHtmlRoutes(app, ROOT);
  const res = fakeRes();
  app._routes['/admin/import-runtime']({ query: {} }, res);
  expect(res.setHeader).toHaveBeenCalledWith('X-Admin-Generation', 'canonical');
});

test('canonical import runtime is loaded without legacy dependency', () => {
  const index = fs.readFileSync(path.join(CANONICAL, 'index.html'), 'utf8');
  const source = fs.readFileSync(path.join(CANONICAL, 'js', 'import-runtime.js'), 'utf8');
  expect(index).toContain('/dashboards/canonical/js/import-runtime.js?v=261031-tabs-1');
  expect(index).toContain('/dashboards/canonical/css/import-runtime.css?v=261031-tabs-1');
  expect(index).toContain('/dashboards/canonical/css/canonical-legacy-theme-v1.css?v=261221-canon-final-1');
  expect(source).toContain('/api/admin/workspaces/sourcing/import-cockpit');
  expect(source).not.toMatch(/\/dashboards\/admin(?:-legacy)?\//);
  expect(source).not.toMatch(/\b(?:ImportRuntimeView|KmcApi|ApiClient)\b/);
});

test('canonical app and navigation expose import runtime under the Live domain', () => {
  const app = fs.readFileSync(path.join(CANONICAL, 'js', 'app.js'), 'utf8');
  const nav = fs.readFileSync(path.join(CANONICAL, 'js', 'navigation-policy-v4.js'), 'utf8');
  expect(app).toContain("IMPORT_RUNTIME: 'import-runtime'");
  expect(app).toContain("path === '/admin/import-runtime'");
  expect(app).toContain('KomerceCanonicalImportRuntime');
  expect(nav).toContain("id: 'import-runtime'");
  expect(nav).toContain("href: '/admin/import-runtime'");
  expect(nav).toContain("'import-runtime': 'live'");
});


test('import cockpit montre les décisions et délègue les détails aux pages dédiées', () => {
  const source = fs.readFileSync(path.join(CANONICAL, 'js', 'import-runtime.js'), 'utf8');
  const css = fs.readFileSync(path.join(CANONICAL, 'css', 'import-runtime.css'), 'utf8');
  expect(source).toContain('Action requise');
  expect(source).toContain('PASSAGE AU CATALOGUE');
  expect(source).toContain('Remise automatique en cours');
  expect(source).toContain('Détail technique du passage');
  expect(source).toContain('Historique des passages');
  expect(source).not.toContain('Clôture du lot');
  expect(source).not.toContain('Approuvés vente');
  expect(source).toContain('Catalogue →');
  expect(source).toContain('withReturnTo');
  expect(source).toContain('return_to');
  expect(source).toContain("q.set('view', 'item')");
  expect(source).toContain('/items/');
  expect(source).toContain('Retour au suivi');
  expect(source).not.toContain('Retour au passage');
  expect(source).toContain('Alimentation automatique');
  expect(source).toContain('Préparez et certifiez');
  expect(source).toContain('data-add-source');
  expect(source).toContain('CONNECTEUR REQUIS');
  expect(source).toContain('activation_ready');
  expect(source).toContain('data-source-toggle');
  expect(source).toContain("role=\"switch\"");
  expect(source).toContain("/api/admin/workspaces/sourcing/sources/");
  expect(source).toContain("const action = enabled ? 'deactivate' : 'activate'");
  expect(source).toContain('Passage en direct');
  expect(source).toContain('le même passage avance de bout en bout');
  expect(source).toContain('persistentRunFlow');
  expect(source).toContain('Remise au Catalogue en cours');
  expect(source).toContain('Import automatique terminé');
  expect(source).toContain('parcours conservé à l’écran');
  expect(source).toContain('automatic_catalogue_handoff_pending');
  expect(source).not.toContain('awaiting_explicit_operator_promotion');
  expect(source).toContain('à remettre');
  expect(source).toContain('ACTIVATION_POLL_MS = 900');
  expect(source).toContain("NO_RESULT:'Sans résultat'");
  expect(source).toContain('Passage terminé sans résultat');
  expect(source).toContain('sourcing_source_certification_incomplete');
  expect(source).toContain('Production reste OFF');
  expect(source).toContain('runtimeCertificationBlocked');
  expect(source).toContain('runtimeCertificationBlockMessage');
  expect(source).toContain('runtimeCertificationBlockTitle');
  expect(source).toContain('non activé automatiquement');
  expect(source).toContain('variantes en double');
  expect(source).toContain('Corrigez le produit en erreur puis relancez l’activation automatique');
  expect(source).toContain('Voir le détail →');
  expect(source).toContain('RÉSULTAT DU PASSAGE');
  expect(source).toContain("['Écartés automatiquement'");
  expect(source).toContain('PASSAGE AU CATALOGUE');
  expect(source).not.toContain('PARCOURS MÉTIER');
  expect(source).toContain('provider_runtime_status');
  expect(source).toContain('preuve fournisseur non acquise. Consultez le diagnostic du passage.');
  expect(css).toContain('Legacy Admin visual parity');
  expect(css).toContain('--kir-orange:var(--kmc-legacy-orange');
  expect(source).toContain('/api/admin/workspaces/sourcing/import-runs/');
  expect(css).toContain('.kir-run-flow');
  expect(css).toContain('.kir-run-flow-progress');
  expect(css).toContain('.kir-run-flow-step.is-running');
  expect(css).toContain('two-line mini cards');
  expect(css).toContain('Real-run accounting');
  expect(css).toContain('@keyframes kir-live-ring');
  expect(css).toContain('--kir-bg:#fff');
  expect(css).toContain('Legacy cockpit parity — typography');
  expect(css).toContain('font-weight:700');
  expect(css).toContain('font-size:24px');
  expect(css).toContain('.kir-run-flow.is-certification-blocked');
  expect(css).toContain('.kir-run-flow-step.is-blocked');
  expect(css).toContain('Legacy dashboard exact presentation');
  expect(css).toContain('--kir-bg:#F8FAFC');
  expect(css).toContain('grid-template-columns:repeat(4,minmax(0,1fr))');
  expect(css).toContain('border-radius:12px');
  expect(css).toContain('Signal hierarchy V2');
  expect(css).toContain('V2 semantic signal hierarchy');
  expect(css).toContain('.kir-runtime-alert');
  expect(css).toContain('--kir-bg:#fff');
  expect(css).toContain('border-left:4px solid #16A34A');
  expect(css).toContain('border-left:4px solid #DC2626');
  expect(css).toContain('V3 Legacy clean authority');
  expect(css).toContain('V4 FINAL — automatic pipeline');
  expect(css).toContain('V5 FINAL interaction authority');
  expect(css).toContain('.kir-run-flow.is-live .kir-run-flow-marker');
  expect(css).toContain('animation:none !important');
  expect(source).toContain('automaticPipelineDone');
  expect(source).toContain('le traitement automatique a atteint le Catalogue');
    expect(css).toContain('grid-template-columns:repeat(6,minmax(0,1fr))');
  expect(css).toContain('animation:none !important');
        expect(source).toContain('<em>${progress}%</em>');
  expect(css).toContain('font-size:16px');
  expect(css).toContain('padding:20px 24px 32px !important');
  expect(css).toContain('.kir-source-pill.is-prep');
  expect(css).toContain('background:#fff !important');
  expect(source).toContain('kir-empty-launch');
  expect(source).toContain('Lancez un premier passage ponctuel depuis une source prête');
  expect(css).toContain('border-left:4px solid #16A34A');
  expect(css).toContain('background:#FFFFFF');
  expect(css).toContain('border-left:4px solid #DC2626');
  expect(source).not.toContain("api('/api/admin/workspaces/sourcing')");
  expect(source).not.toContain("'/capabilities/'");
  expect(source).not.toContain("'/import-now'");
  expect(source).not.toContain('sourceCanStartAutopilot');
  expect(css).toContain('.kir-lot-strip');
  expect(css).toContain('.kir-action-card');
  expect(css).toContain('.kir-source-switch');
  expect(css).not.toContain('.kir-source-panel');
});
