/**
 * @komerce-arch
 * @role          playwright-dashboard-e2e-config
 * @domain        dashboard
 * @layer         test-config
 * @criticality   medium
 * @inputs        tests/e2e dashboard specs (API simulée), PLAYWRIGHT_CHROMIUM_EXECUTABLE optionnel
 * @outputs       dashboard_e2e_gate
 * @depends       @playwright/test
 * @used-by       npm run test:e2e:dashboards, .github/workflows/pr-enforcement.yml
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      deterministic_no_retry, simulated_api_no_server_no_db, chromium_only_official_gate, no_screenshot_baseline_before_theme_consolidation
 * @impact-areas  dashboard
 * @version       2026-10
 */

'use strict';

const { defineConfig } = require('@playwright/test');

// Gate officiel : specs du dashboard canonique, API simulée (aucun serveur, aucune base).
// Les specs boutique historiques de tests/e2e (dépendent d'un helper absent) n'en font pas partie.
const DASHBOARD_SPECS = [
  // B2/B4 #3721 — vrai Chromium, DOM malveillant et politique CSP navigateur.
  'b2-b4-surface-security',
  'live-ops-shell',
  'dashboards-consolidation',
  'context-return-links',
  'hub-live-cockpit',
  'hub-live-flux-cockpit',
  'relais-live-execution',
  'live-simulation-toggle',
  'finance-journal-workspace',
  'relais-live-cockpit',
  'import-runtime-cockpit',
  'sourcing-live-single-screen',
  'sourcing-candidate-promote',
  'sourcing-watch-actions',
  'catalog-central-hub-media',
  'import-runtime-credentials',
  'import-runtime-source-registry',
  'purchasing-workspace',
  'pricing-atelier-mock',
  'pricing-atelier-views',
  'v44-finance-canon',
  'hub-live-execution',
  'hub-global-board',
  'hub-v42-direction-form',
  'hub-v42-pixel',
  'hub-v42-pilot',
  'v43-shell',
  'v43-shell-pixel',
  'v43-hub',
  'v43-relay',
  'v43-eco',
  'v44-rm06-pricing',
  'v44-rm-case-structure',
  'v44-rm-partners-cash', 'refund-desk', 'shipment-steps',
  'v43-finance',
  // B5
  'v43-b5',
  'v43-ops',
  'v43-action',
  'v43-shipping',
  'v43-shipping-write',
  'v44-r4-shipping',
  'v44-r4-relay',
  'v44-r4-cash',
  'v43-c24-cash',
  'v43-hub-write',
  'v43-pilot',
  'v43-commerce',
  'v43-b4-pixel',
  'v43-catalogue',
  'v43-sourcing', 'v44-sourcing-sources', 'v44-suppliers-cockpit', 'v44-to-validate', 'v44-visite-guidee', 'v44-douane-retenue',
  'v43-stock',
  'v43-records',
  'relay-pickup-session',
  'relay-spaces',
  'hub-context-actions',
  'hub-administration-board',
  'hub-label-center',
  'hub-live-supply',
  'hub-opaque-labels',
  'dashboard-role-matrix',
  'order-360-lineage',
  'b9-ui-truth-paths',
  'control-tower-visual',
  'layout-canon-conformance',
  'admin-menu-navigation',
  'legacy-theme-audit',
  'operations-control-board',
  'market-readonly-views',
  'finance-accounting-workspace',
  'golden-cockpit-browser-flow',
  'market-context-explicit',
  'market-catalog-pricing-list',
  'market-team-desktop-directory',
];

module.exports = defineConfig({
  testDir: './tests/e2e',
  testMatch: DASHBOARD_SPECS.map(name => `${name}.spec.js`),
  outputDir: './.playwright-output',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  // Aucun retry : un test instable est un défaut à corriger, pas à masquer.
  retries: 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['list']] : [['list']],
  timeout: 30000,
  expect: { timeout: 5000 },
  use: {
    browserName: 'chromium',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {},
  },
});
