/**
 * @komerce-arch-lite
 * @role rm5712-dry-run-config
 * @domain recette
 * @layer test-config
 * @owner backend-core
 * @purpose Tir à blanc LOCAL RM5712 : refuse toute cible non locale ; jamais dans les suites CI par défaut (le spec dépend d'un seed local).
 * @impact-areas recette
 */
'use strict';
const { defineConfig } = require('@playwright/test');
const BASE = process.env.RM5712_BASE_URL || 'http://localhost:3912';
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE) ||
    !/(localhost|127\.0\.0\.1)/.test(String(process.env.DATABASE_URL || ''))) {
  throw new Error('RM5712_LOCAL_TARGET_ONLY');
}
module.exports = defineConfig({
  testDir: './tests/e2e',
  testMatch: 'rm5712-partner-dry-run.spec.js',
  outputDir: 'test-results/rm5712-dry-run-raw',
  timeout: 90000, retries: 0, workers: 1, fullyParallel: false,
  reporter: [['line']],
  use: { baseURL: BASE, browserName: 'chromium', headless: true },
});
