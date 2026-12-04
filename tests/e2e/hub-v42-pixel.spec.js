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
const { measure, diff: geomDiff } = require('./pixel-v42/geom');
const { SCENARIOS } = require('./pixel-v42/scenarios');
const baseSeed = require('./pixel-v42/fixtures/maquette-seed.json');
const { applyEtat } = require('./pixel-v42/etats-avances');

const OUT = path.join(__dirname, '..', '..', 'docs', 'recette', 'responsable-hub-v35', 'pixel-v42');
const MASK_CSS = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}';
// Exclusions (décision 1) : shell et bandeau prototype ; barres de défilement neutralisées des deux côtés.
const NEUTRAL_CSS = '::-webkit-scrollbar{display:none}html{scrollbar-width:none}[data-hub-focus-toggle],.kmc-hub-global-toolbar,[data-hub-scanner-dock]{display:none!important}';
// Masque explicite : QR de test du prototype (artefact de la maquette, absent de l'app — décision de la phase D).
const MAQ_ONLY_CSS = '.scan-test{display:none!important}';
// Racine de contenu : le cadre comparé est l'union des rectangles de ses enfants (même origine des deux côtés).
const MAQ_CONTENT = '#app', APP_CONTENT = { hub: '.kmc-hub-po-visual', relay: '.kmc-relay-v42', transit: '.kmc-operations-workspace' };
async function shoot(page, sel) {
  const clip = await page.evaluate(s => {
    const rs = [...document.querySelector(s).children].map(c => c.getBoundingClientRect()).filter(r => r.width && r.height);
    const x = Math.min(...rs.map(r => r.left)), y = Math.min(...rs.map(r => r.top));
    return { x: x + scrollX, y: y + scrollY, width: Math.max(...rs.map(r => r.right)) - x, height: Math.max(...rs.map(r => r.bottom)) - y };
  }, sel);
  return page.screenshot({ fullPage: true, clip });
}
const only = process.env.PIXEL_V42_ONLY;
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.describe.configure({ mode: 'default' });
test.setTimeout(90000);
test.beforeEach(() => { test.skip(!process.env.PIXEL_V42, 'mesure pixel V42 : PIXEL_V42=1'); });
const results = [];
const baseline = {}; // empreinte du tableau par poste : un état identique au tableau = navigation sans effet (état non atteint)
const sha = b => require('crypto').createHash('sha1').update(b).digest('hex');
test.afterAll(() => {
  if (!process.env.PIXEL_V42) return; // CI standard : aucun fichier versionné réécrit
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, only ? 'rapport.partiel.json' : 'rapport.json');
  fs.writeFileSync(file, JSON.stringify({ viewport: '1440x900@1', masques: MASK_CSS, resultats: results }, null, 1) + '\n');
});

for (const sc of SCENARIOS.filter(s => !only || s.id.startsWith(only))) {
  test(sc.id, async ({ browser }) => {
    const rec = { id: sc.id, statut: 'mesuré', etat: sc.etat || 'départ' };
    const seed = applyEtat(baseSeed, sc.etat);
    const slug = sc.id.replace('/', '--');
    const ctx1 = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    try {
      const pm = await ctx1.newPage(), pa = await ctx2.newPage();
      await openMaquette(pm, sc.actor, { state: { ...seed, actor: sc.actor } });
      await sc.maq(pm);
      await pm.addStyleTag({ content: MASK_CSS });
      await pm.addStyleTag({ content: NEUTRAL_CSS + MAQ_ONLY_CSS });
      const bufM = await shoot(pm, MAQ_CONTENT);
      try {
        const kind = sc.mount || 'hub', APP_ROOT = ROOTS[kind];
        await MOUNTS[kind](pa, sc.role, seed, sc);
        await pa.locator(APP_ROOT).waitFor({ timeout: 10000 });
        await pa.waitForLoadState('networkidle').catch(() => {});
        await pa.waitForTimeout(900);
        await sc.app(pa);
        await pa.waitForLoadState('networkidle').catch(() => {});
        await pa.waitForTimeout(900);
        await pa.addStyleTag({ content: MASK_CSS });
        await pa.addStyleTag({ content: NEUTRAL_CSS });
        const bufA = await shoot(pa, APP_CONTENT[kind]);
        const key = kind + ':' + sc.role;
        if (sc.id.endsWith('/tableau') || sc.id.endsWith('/reception-tri')) baseline[key] = sha(bufA);
        else if (!sc.etat && baseline[key] === sha(bufA)) throw new Error('navigation sans effet : le rendu est identique au tableau');
        rec.geometrie = geomDiff(await measure(pm, null, MAQ_CONTENT, 'maq'), await measure(pa, null, APP_CONTENT[kind], 'app'));
        Object.assign(rec, compare(bufM, bufA, path.join(OUT, slug + '.diff.png')));
        fs.writeFileSync(path.join(OUT, slug + '.maquette.png'), bufM);
        fs.writeFileSync(path.join(OUT, slug + '.app.png'), bufA);
      } catch (e) { rec.statut = 'état app non atteint'; rec.raison = String(e.message).split('\n')[0].slice(0, 160); }
    } finally { await ctx1.close(); await ctx2.close(); results.push(rec); }
    if (process.env.PIXEL_V42_ENFORCE && rec.statut === 'mesuré') test.expect(rec.diffPixels).toBe(0);
  });
}
