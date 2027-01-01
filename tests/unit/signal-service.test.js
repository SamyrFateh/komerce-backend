/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const mockQuery = jest.fn(async sql => (String(sql).includes('FROM markets') ? { rows: [{ id: 'm-cg', code: 'CG', currency: 'XAF' }] } : { rows: [], rowCount: 0 }));
jest.mock('../../db', () => ({ query: (...args) => mockQuery(...args) }));
const mockReporting = {
  reconcileWithSources: jest.fn(async () => ({ ok: false, checks: [{ name: 'order_payments_origin_kmf', label: 'Encaissements (KMF)', ok: false }] })),
  localizeChecks: jest.fn(async (recon, currency) => ({ ...recon, checks: recon.checks.map(c => ({ ...c, label: c.label.replace('KMF', currency) })) })),
  summarize: jest.fn(async () => ({ eur_unavailable_movements: 0 })),
};
jest.mock('../../services/financial-journal-reporting', () => mockReporting);
const signals = require('../../services/signal-service');

test('signal d’écart du journal : le libellé suit la monnaie du marché', async () => {
  await signals.GENERATORS.financial_journal_gap();
  expect(mockReporting.localizeChecks).toHaveBeenCalledWith(expect.anything(), 'XAF');
  const written = mockQuery.mock.calls.map(([, params]) => JSON.stringify(params || [])).join(' ');
  expect(written).toContain('Encaissements (XAF)');
  expect(written).not.toContain('Encaissements (KMF)');
});
