#!/usr/bin/env node
/**
 * @brief Inventaire par script de la référence gelée V43 R1 : écrans, onglets et gestes (une ligne par geste) -> docs/recette/v43-r1/MATRICE_PREUVE.md.
 * Parcours Chromium de la référence (file://) : chaque destination, chaque onglet, puis le premier dossier ouvrable ; les modules Hub/ECO embarqués
 * (iframes srcdoc) sont inventoriés statiquement (actions du dispatcher). Les colonnes de raccordement restent à remplir lot par lot ; verdict initial « à inventorier ».
 * Usage : node scripts/v43-matrix-extract.js   (déterministe : même référence, même sortie)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'docs', 'recette', 'v43-r1');
const REF = path.join(DIR, 'Komerce_V43_R1_centre_documents_notifications.html');
const OUT = process.env.V43_MATRIX_OUT || path.join(DIR, 'MATRICE_PREUVE.md');
const SHA = '0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98';

// Famille API candidate par destination : lue dans le tableau du contrat (§3), pas saisie à la main.
function contractFamilies() {
  const md = fs.readFileSync(path.join(DIR, 'Komerce_V43_R1_CONTRAT_RACCORDEMENT.md'), 'utf8');
  const map = {};
  for (const l of md.split('\n')) { const c = l.split('|').map(x => x.trim()); if (c.length >= 5 && c[1] && !/^[-:]+$/.test(c[1]) && c[1] !== 'Destination V43 R1') map[c[1].replace(/\s*\(.*\)$/, '')] = c[2].replace(/`/g, ''); }
  return map;
}
const clean = s => String(s || '').replace(/\s+/g, ' ').trim().replace(/\|/g, '/');

async function main() {
  if (require('crypto').createHash('sha256').update(fs.readFileSync(REF)).digest('hex') !== SHA) throw new Error('référence modifiée');
  const fam = contractFamilies();
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {});
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.clock.setFixedTime(new Date('2026-11-30T09:00:00.000Z'));
  await page.goto('file://' + REF);
  await page.waitForFunction(() => typeof kmDomains !== 'undefined' && document.querySelector('#nav .km-domains'));
  const meta = await page.evaluate(() => ({
    dests: kmDomains.flatMap(d => d[2].map(k => ({ key: k, domain: d[1], label: kmLabel[k] }))),
    roles: Object.fromEntries(Object.keys(rights).map(r => [r, rights[r]])),
  }));
  // Gestes visibles de la zone de travail courante.
  const gestures = () => page.evaluate(() => {
    const root = document.querySelector('#main');
    const out = [];
    for (const el of root.querySelectorAll('button, a[href], input, select, textarea, [data-km-click], [onclick]')) {
      if (el.closest('.tabs') && el.tagName === 'BUTTON') continue;
      if (!el.offsetParent && el.type !== 'hidden') continue;
      const label = ((el.innerText || '').split('\n').map(x => x.trim()).find(Boolean) || el.getAttribute('aria-label') || el.placeholder || el.title || el.id || el.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const h = (el.getAttribute('onclick') || '').match(/^\s*(?:event\.stopPropagation\(\);)?\s*([\w.]+)\(/);
      out.push({ kind: el.tagName.toLowerCase() + (el.type && el.tagName === 'INPUT' ? ':' + el.type : ''), label: label || '(sans libellé)', handler: h ? h[1] : (el.getAttribute('data-do') || '') });
    }
    return out;
  });
  const tabsOf = () => page.evaluate(() => [...document.querySelectorAll('#main .tabs')].map(t => [...t.querySelectorAll('button')].map(b => b.textContent.trim())));
  const rows = [];
  const add = (screen, tab, list) => {
    const seen = new Set();
    for (const g of list) { const k = g.kind + '|' + g.label + '|' + g.handler; if (seen.has(k)) continue; seen.add(k); rows.push({ screen, tab, ...g }); }
  };
  for (const d of meta.dests) {
    await page.evaluate(k => { role = 'admin'; market = 'ALL'; trail.length = 0; record = null; changePage(k); }, d.key);
    await page.evaluate(k => { if (page !== k) { page = k; tab = ''; record = null; render(); } }, d.key);
    const groups = await tabsOf();
    const screen = d.domain + ' › ' + d.label;
    if (!groups.length) add(screen, '—', await gestures());
    for (let gi = 0; gi < groups.length; gi++) for (const t of groups[gi]) {
      await page.evaluate(([gi, t]) => { [...document.querySelectorAll('#main .tabs')][gi]?.querySelectorAll('button').forEach(b => { if (b.textContent.trim() === t) b.click(); }); }, [gi, t]);
      add(screen, t, await gestures());
    }
    // Premier dossier ouvrable : onglets de dossier et gestes.
    const opened = await page.evaluate(() => { const b = document.querySelector('#main tr[data-index] button, #main tr[data-index]'); if (!b) return false; b.click(); return !!record; });
    if (opened) {
      const rg = await tabsOf();
      if (!rg.length) add(screen + ' › dossier', '—', await gestures());
      for (let gi = 0; gi < rg.length; gi++) for (const t of rg[gi]) {
        await page.evaluate(([gi, t]) => { [...document.querySelectorAll('#main .tabs')][gi]?.querySelectorAll('button').forEach(b => { if (b.textContent.trim() === t) b.click(); }); }, [gi, t]);
        add(screen + ' › dossier', t, await gestures());
      }
    }
  }
  await browser.close();
  // Modules embarqués (Hub/Relais, ECO) : actions du dispatcher, inventaire statique.
  const src = fs.readFileSync(REF, 'utf8');
  const embeds = [...src.matchAll(/const (\w+)="([A-Za-z0-9+\/=]+)";/g)].map(m => [m[1], Buffer.from(m[2], 'base64').toString('utf8')]);
  const embedRows = [];
  for (const [name, h] of embeds) {
    const title = (/<title>([^<]*)/.exec(h) || [])[1] || name;
    const acts = new Set([...h.matchAll(/case'([\w-]+)':/g)].map(m => m[1]).concat([...h.matchAll(/data-(?:do|act|action)="([\w-]+)"/g)].map(m => m[1])));
    for (const a of [...acts].sort()) embedRows.push({ screen: 'Module embarqué › ' + clean(title), tab: '—', kind: 'action', label: a, handler: 'action(' + a + ')' });
  }
  const all = [...rows, ...embedRows];
  const famOf = screen => { const lab = screen.split(' › ')[1]; return Object.entries(fam).find(([k]) => lab && (k === lab || k.startsWith(lab) || lab.startsWith(k)))?.[1] || '—'; };
  const roleOf = screen => { const e = meta.dests.find(d => screen.split(' › ')[1] === d.label); return e ? Object.keys(meta.roles).filter(r => meta.roles[r].includes(e.key)).join(', ') : '—'; };
  const L = [];
  L.push('# V43 R1 — Matrice de preuve (inventaire par script)', '');
  L.push(`Source : \`Komerce_V43_R1_centre_documents_notifications.html\` (SHA-256 \`${SHA}\`). Généré par \`scripts/v43-matrix-extract.js\` (parcours Chromium de la référence gelée ; modules embarqués par analyse statique). Ne pas éditer l'inventaire à la main : régénérer, puis renseigner les colonnes de raccordement dans la PR du lot concerné.`, '');
  L.push(`Verdicts : à inventorier / lecture raccordée / écriture raccordée / écart / certifié. Aucun geste de démonstration ne reçoit « certifié ». ${all.length} gestes.`, '');
  L.push('| ID | Écran | Onglet | Geste (type) | Handler maquette | Famille API candidate (contrat §3) | Endpoint · méthode · payload · champs | Service propriétaire | Rôles de la maquette | Refus attendu | État avant/après | Test / preuve (SHA + env) | Verdict |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  all.forEach((r, i) => L.push(`| G${String(i + 1).padStart(4, '0')} | ${clean(r.screen)} | ${clean(r.tab)} | ${clean(r.label)} (${r.kind}) | ${clean(r.handler) || '—'} | ${clean(famOf(r.screen))} | — | — | ${roleOf(r.screen)} | — | — | — | à inventorier |`));
  fs.writeFileSync(OUT, L.join('\n') + '\n');
  console.log('matrice :', all.length, 'gestes (', rows.length, 'écran,', embedRows.length, 'modules embarqués )');
}
main().catch(e => { console.error(e); process.exit(1); });
