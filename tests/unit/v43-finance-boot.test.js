/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Démarrage de Finance V43 (finance-boot.js) : refus = message neutre sans donnée ni écouteur, échec = « Lecture impossible », succès = rendu, GET seuls.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot, finCfg } = require('./v43-boot-harness');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');
const file = 'finance/finance-boot.js', cfg = finCfg, deniedText = 'Finance non disponible';

  test('accès refusé : message neutre, aucun rendu ni écouteur', async () => {
    const views = { render: jest.fn() };
    const r = await boot(file, cfg(async () => ({ denied: true, periods: [] }), views));
    expect(r.main.innerHTML).toContain('data-v43-denied'); expect(r.main.innerHTML).toContain(deniedText);
    expect(views.render).not.toHaveBeenCalled(); expect(r.document.addEventListener).not.toHaveBeenCalled(); expect(r.parent.postMessage).not.toHaveBeenCalled();
  });
  test('403 du serveur : même refus ; autre échec : « Lecture impossible », aucune valeur', async () => {
    const forbidden = await boot(file, cfg(async () => { const e = new Error('403'); e.status = 403; throw e; }));
    expect(forbidden.main.innerHTML).toContain('data-v43-denied');
    const down = await boot(file, cfg(async () => { throw new Error('503'); }));
    expect(down.main.innerHTML).toContain('Lecture impossible'); expect(down.main.innerHTML).not.toContain('data-v43-denied');
  });
  test('succès : rendu depuis l\'état de l\'adaptateur, prêt signalé au shell same-origin', async () => {
    const views = { render: jest.fn() };
    const r = await boot(file, cfg(async () => ({ denied: false, scope: 'GROUP', market: 'KM', period: '2026-11-01', periods: ['2026-11-01'] }), views));
    expect(views.render).toHaveBeenCalled(); expect(r.parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: expect.stringMatching(/^km-v43-/) }), 'http://x');
  });
  test('RM07 : politique de caisse montée une fois pour le marché courant avec les capabilities de la session', async () => {
    const mount = jest.fn(async () => null); const caps = { markets: [{ market_code: 'KM', capabilities: ['cash_control.policy.manage'] }] };
    await boot(file, { ...cfg(async () => ({ denied: false, scope: 'GROUP', market: 'KM', caps, period: '2026-11-01', periods: ['2026-11-01'] })), extra: { V44CashPolicyActions: { mount } } });
    expect(mount).toHaveBeenCalledWith(expect.objectContaining({ market: 'KM', caps })); expect(mount).toHaveBeenCalledTimes(1);
  });
  test('lectures GET same-origin ; stockage délégué exclusivement aux contrôleurs de reprise financière (y compris les deux entrées ciblées), jamais lu ni écrit par le boot', () => {
    const t = read(file);
    expect(t).toMatch(/credentials: 'same-origin'/);
    const allowed = /storage:\s*window\.localStorage/g;
    expect(t.match(allowed)).toHaveLength(7);
    expect(t.replace(allowed, '')).not.toMatch(/method:|localStorage|sessionStorage|indexedDB|\.getItem\(|\.setItem\(|\.removeItem\(/);
    for (const owner of ['V43CustodyReversalActions','V43MarketSettlementActions','V43FinanceInvoiceActions','mountCustodyActions','mountSupplierPayments']) expect(t).toContain(owner);
  });
