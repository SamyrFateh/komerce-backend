/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Démarrage de Prix & économie V43 (eco-boot.js) : refus = message neutre sans donnée ni écouteur, échec = « Lecture impossible », succès = rendu, GET seuls.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot, ecoCfg } = require('./v43-boot-harness');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');
const file = 'eco/eco-boot.js', cfg = ecoCfg, deniedText = 'Prix & économie non disponible';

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
  test('RM06 : gestes du responsable de marché montés sur le marché courant avec les capabilities de la session ; aucun montage sur le périmètre Groupe refusé', async () => {
    const mount = jest.fn(async () => null); const caps = { markets: [{ market_code: 'KM', capabilities: ['pricing.simulate'] }] };
    await boot(file, { ...cfg(async () => ({ denied: false, scope: 'KM', caps, period: '2026-11-01', periods: ['2026-11-01'] })), extra: { V43EcoPricingActions: { mount } } });
    expect(mount).toHaveBeenCalledWith(expect.objectContaining({ market: 'KM', caps }));
    const denied = jest.fn(async () => null);
    await boot(file, { ...cfg(async () => ({ denied: true, periods: [] })), extra: { V43EcoPricingActions: { mount: denied } } });
    expect(denied).not.toHaveBeenCalled();
  });
  test('GET same-origin uniquement, aucun stockage navigateur', () => {
    const t = read(file);
    expect(t).toMatch(/credentials: 'same-origin'/); expect(t).not.toMatch(/method:|localStorage|sessionStorage|indexedDB/);
  });
