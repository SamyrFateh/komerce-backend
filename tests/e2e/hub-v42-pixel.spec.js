/**
 * @e2e hub-v42-pixel.spec.js
 * @feature dashboard + logistics
 * @brief Niveau 1 : comparaison pixel maquette V42 / application avec le même jeu de données (seed versionné), 1440x900.
 * Mode mesure (défaut) : écrit docs/recette/responsable-hub-v35/pixel-v42/rapport.json sans échouer.
 * PIXEL_V42_ENFORCE=1 : échoue si des pixels diffèrent hors masques. PIXEL_V42_ONLY=<préfixe> : sous-ensemble.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test } = require('@playwright/test');
const { openMaquette } = require('./pixel-v42/maquette');
const { MOUNTS, ROOTS } = require('./pixel-v42/app');
const { compare } = require('./pixel-v42/diff');
const { SCENARIOS } = require('./pixel-v42/scenarios');
const seed = require('./pixel-v42/fixtures/maquette-seed.json');

const OUT = path.join(__dirname, '..', '..', 'docs', 'recette', 'responsable-hub-v35', 'pixel-v42');
const MASK_CSS = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}';
const only = process.env.PIXEL_V42_ONLY;
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.describe.configure({ mode: 'serial' });
test.beforeEach(() => { test.skip(!process.env.PIXEL_V42, 'mesure pixel V42 : PIXEL_V42=1'); });
const results = [];
const baseline = {}; // empreinte du tableau par poste : un état identique au tableau = navigation sans effet (état non atteint)
const sha = b => require('crypto').createHash('sha1').update(b).digest('hex');
test.afterAll(() => {
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, only ? 'rapport.partiel.json' : 'rapport.json');
  fs.writeFileSync(file, JSON.stringify({ viewport: '1440x900@1', masques: MASK_CSS, resultats: results }, null, 1) + '\n');
});

for (const sc of SCENARIOS.filter(s => !only || s.id.startsWith(only))) {
  test(sc.id, async ({ browser }) => {
    const rec = { id: sc.id, statut: 'mesuré' };
    const slug = sc.id.replace('/', '--');
    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    try {
      const pm = await ctx1.newPage(), pa = await ctx2.newPage();
      const root = await openMaquette(pm, sc.actor, { state: { ...seed, actor: sc.actor } });
      await sc.maq(pm);
      await pm.addStyleTag({ content: MASK_CSS });
      const bufM = await root.screenshot();
      try {
        const kind = sc.mount || 'hub', APP_ROOT = ROOTS[kind];
        await MOUNTS[kind](pa, sc.role, seed, sc);
        await pa.locator(APP_ROOT).waitFor({ timeout: 10000 });
        await pa.waitForTimeout(400);
        await sc.app(pa);
        await pa.waitForTimeout(500);
        await pa.addStyleTag({ content: MASK_CSS });
        const bufA = await pa.locator(APP_ROOT).screenshot();
        const key = kind + ':' + sc.role;
        if (sc.id.endsWith('/tableau') || sc.id.endsWith('/reception-tri')) baseline[key] = sha(bufA);
        else if (baseline[key] === sha(bufA)) throw new Error('navigation sans effet : le rendu est identique au tableau');
        Object.assign(rec, compare(bufM, bufA, path.join(OUT, slug + '.diff.png')));
        fs.writeFileSync(path.join(OUT, slug + '.maquette.png'), bufM);
        fs.writeFileSync(path.join(OUT, slug + '.app.png'), bufA);
      } catch (e) { rec.statut = 'état app non atteint'; rec.raison = String(e.message).split('\n')[0].slice(0, 160); }
    } finally { await ctx1.close(); await ctx2.close(); results.push(rec); }
    if (process.env.PIXEL_V42_ENFORCE && rec.statut === 'mesuré') test.expect(rec.diffPixels).toBe(0);
  });
}
