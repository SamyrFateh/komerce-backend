#!/usr/bin/env node
/**
 * @brief Inventaire par script de la référence gelée V43 R1 : écrans, onglets et gestes (une ligne par geste) -> docs/recette/v43-r1/MATRICE_PREUVE.md.
 * Parcours Chromium de la référence (file://) : chaque destination, chaque onglet, puis le premier dossier ouvrable ; les modules Hub/ECO embarqués
 * (iframes srcdoc) sont inventoriés statiquement (actions du dispatcher). Les colonnes de raccordement restent à remplir lot par lot ; verdict initial « à inventorier ».
 * Module ECO V13 (iframe srcdoc) : inventaire DYNAMIQUE (Chromium : chaque onglet, puis premier centre > famille > poste et première expédition), colonnes de raccordement
 * renseignées par ECO_WIRING ci-dessous. V43_MATRIX_MERGE=1 : réinsère les seules lignes ECO dans la matrice existante (les lignes déjà renseignées à la main sont conservées).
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

const PROOF = process.env.V43_PROOF_SHA || require('child_process').execSync('git rev-parse --short HEAD', { cwd: ROOT }).toString().trim();
const ECO_SCREEN = 'Gestion › Prix & économie (ECO V13)';
const ECO_READ = 'GET /api/admin/workspaces/pricing/cost-centers?periodStart= (groupe) ; /market/:code/cost-centers?periodStart= (marché)';
const ECO_TESTS = `tests/unit/v43-eco-adapter-contract.test.js, tests/unit/v43-eco-boot.test.js, tests/e2e/v43-eco.spec.js · SHA ${PROOF}`;
const ECO_SVC = 'economic-cost-center-read-model.readCostCenters (moteur ECO V13, non modifié)';
const ECO_ROLES = 'admin (groupe + marchés) ; market_operator avec pricing.read sur le marché ; agent_hub/relais/transitaire/client : jamais';
const ECO_DENY = '401 ; 403 = Non projeté (jamais zéro) ; marché hors délégation : aucun appel';
/** Renseignement des colonnes de raccordement des lignes ECO : lecture (onglets) ou écart (écritures, non projeté). */
function ecoWiring(tab, g) {
  const write = g.form || /^(Nouvelle opération|Enregistrer|Valider|Ajouter|Corriger|Annuler|Réinitialiser)/i.test(g.label) || g.kind === 'input:number' || g.kind === 'textarea' || /^button/.test(g.kind) && /opSubmit|opClear|^lab$|^reset$/.test(g.handler);
  if (write) return { ep: '— (aucune écriture)', svc: '—', roles: ECO_ROLES, deny: '—', state: 'Non projeté : opération budgétaire/engagement/charge = écriture (lot C) ; aucune valeur simulée', test: `tests/e2e/v43-eco.spec.js (aucune écriture : GET seuls) · SHA ${PROOF}`, verdict: 'écart : écriture (lot C)' };
  if (/Refacturation/.test(tab)) return { ep: 'GET /api/admin/market-settlements/markets/:code/hub-invoices?from&to (champs : statement{total_kmf, informational_totals{EUR.amount, XAF.amount}, coverage.status, lines}, invoice{status, amount_kmf, balance})', svc: 'hub-internal-invoice-service.preview ; market-delegation-cost-statement-service', roles: 'admin (finance centrale) ; responsable marché : Non projeté (aucune lecture marché délégué)', deny: '403 = Non projeté ; aucun appel hors admin', state: 'Lecture seule : relevé EUR/XAF fourni par le serveur', test: ECO_TESTS, verdict: 'lecture raccordée' };
  const f = { 'Vue d’ensemble': 'profitability.*PeriodResult.display{netSales, contribution, structure, result}, fixedCoveragePercent, recordedBalance, activity', 'Centres de coûts': 'analyticalCenters, centers[budgetSummary, commitmentSummary, recordedBalance, structureEvidence], posts[budget, commitments, recordedBalance], hubActivity', 'Activité': 'activity{boxCount, expectedArticles, receivedArticles, weightKg, shipments[]}, activityCurrencyProjection.amounts', 'Rentabilité': 'profitability.*PeriodResult{status, reasons, display{fxStatus, fxLegs}}, consolidatedReferences', 'Règles d’imputation': 'allocationReference{version, status, rules[centerCode, family, post, mode, target, basis, source]}' };
  const key = Object.keys(f).find(k => tab.startsWith(k.split(' ')[0])) || null;
  return { ep: ECO_READ + (key ? ' (champs : ' + f[key] + ')' : ''), svc: ECO_SVC, roles: ECO_ROLES, deny: ECO_DENY, state: 'Lecture seule : valeurs serveur ou « Non projeté »', test: ECO_TESTS, verdict: 'lecture raccordée' };
}
/** Inventaire dynamique du module ECO V13 embarqué (décodé de la référence) : une ligne par geste, par onglet et par vue de détail. */
async function ecoInventory(browser, src) {
  const b64 = /const integratedEcoHtml="([A-Za-z0-9+\/=]+)"/.exec(src)[1];
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.clock.setFixedTime(new Date('2026-11-30T09:00:00.000Z'));
  await page.setContent(Buffer.from(b64, 'base64').toString('utf8'));
  await page.waitForSelector('#tabs button');
  const gest = () => page.evaluate(() => [...document.querySelectorAll('#tabs button, #extra button, #scope, #period, #context button, #root button, #root a[href], #root select, #root input, #root textarea')].filter(el => el.offsetParent).map(el => {
    const label = ((el.innerText || '').split('\n').map(x => x.trim()).find(Boolean) || el.getAttribute('aria-label') || el.title || el.id || el.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    return { form: !!el.closest('form'), nav: !!el.closest('#tabs, #extra') || el.id === 'scope' || el.id === 'period', kind: el.tagName.toLowerCase() + (el.type && el.tagName === 'INPUT' ? ':' + el.type : ''), label: label || '(sans libellé)', handler: el.dataset.act || el.dataset.op || el.dataset.lot3Market || el.id || '' };
  }));
  const out = [], seen = new Set(); let navSeen = false;
  const add = async tab => { for (const g of await gest()) { if (g.nav) { if (navSeen) continue; g.label = g.label.replace(/^(décembre|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre) \d{4}$/, 'Période (sélecteur)'); } const k = tab + '|' + g.kind + '|' + g.label + '|' + g.handler; if (!seen.has(k)) { seen.add(k); out.push({ ...g, tab: g.nav ? '— (navigation)' : tab }); } } navSeen = true; };
  const tabs = await page.locator('#tabs button, #extra button').evaluateAll(bs => bs.map(b => b.dataset.act));
  const uniq = [...new Set(tabs)];
  for (const act of uniq) {
    await page.evaluate(a => document.querySelector('#tabs button[data-act="' + a + '"], #extra button[data-act="' + a + '"]').click(), act);
    const name = act.replace(/^tab:/, '');
    await add(name);
    if (name === 'Centres de coûts') for (const kind of ['center', 'family', 'post']) { const ok = await page.evaluate(k => { const bs = [...document.querySelectorAll('#root [data-act^="' + k + ':"]')]; const b = k === 'post' ? bs[bs.length - 1] : bs[0]; if (b) b.click(); return !!b; }, kind); if (ok) await add(name + ' › ' + kind); }
    if (name === 'Activité économique' || name === 'Activité') { const ok = await page.evaluate(() => { const b = document.querySelector('#root [data-act^="ship:"]'); if (b) b.click(); return !!b; }); if (ok) await add(name + ' › expédition'); }
  }
  await page.close();
  return out;
}
const rowLine = (id, r) => { const w = ecoWiring(r.tab, r); return `| ${id} | ${ECO_SCREEN} | ${clean(r.tab)} | ${clean(r.label)} (${r.kind}) | ${clean(r.handler) || '—'} | /api/admin/workspaces/pricing (lecture V13 ; /api/admin/economic non utilisé) | ${clean(w.ep)} | ${clean(w.svc)} | ${clean(w.roles)} | ${clean(w.deny)} | ${clean(w.state)} | ${clean(w.test)} | ${w.verdict} |`; };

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
  const eco = await ecoInventory(browser, fs.readFileSync(REF, 'utf8'));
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
  if (process.env.V43_MATRIX_MERGE) {
    // Fusion : on ne réécrit que les lignes ECO ; le reste de la matrice (colonnes renseignées à la main, sections de lots) est conservé.
    const lines = fs.readFileSync(OUT, 'utf8').split('\n').filter(l => !l.includes('| ' + ECO_SCREEN + ' |'));
    const gi = lines.map((l, i) => /^\| G\d{4} \|/.test(l) ? i : -1).filter(i => i >= 0), last = gi[gi.length - 1];
    const max = Math.max(...gi.map(i => +/^\| G(\d{4})/.exec(lines[i])[1]));
    const add = eco.map((r, i) => rowLine('G' + String(max + 1 + i).padStart(4, '0'), r));
    lines.splice(last + 1, 0, ...add);
    const total = gi.length + add.length;
    fs.writeFileSync(OUT, lines.join('\n').replace(/\d+ gestes\./, total + ' gestes.'));
    console.log('matrice (fusion ECO) :', add.length, 'gestes ECO ;', total, 'au total');
    return;
  }
  eco.forEach(r => all.push({ screen: ECO_SCREEN, tab: r.tab, kind: r.kind, label: r.label, handler: r.handler, eco: true }));
  const famOf = screen => { const lab = screen.split(' › ')[1]; return Object.entries(fam).find(([k]) => lab && (k === lab || k.startsWith(lab) || lab.startsWith(k)))?.[1] || '—'; };
  const roleOf = screen => { const e = meta.dests.find(d => screen.split(' › ')[1] === d.label); return e ? Object.keys(meta.roles).filter(r => meta.roles[r].includes(e.key)).join(', ') : '—'; };
  const L = [];
  L.push('# V43 R1 — Matrice de preuve (inventaire par script)', '');
  L.push(`Source : \`Komerce_V43_R1_centre_documents_notifications.html\` (SHA-256 \`${SHA}\`). Généré par \`scripts/v43-matrix-extract.js\` (parcours Chromium de la référence gelée ; modules embarqués par analyse statique). Ne pas éditer l'inventaire à la main : régénérer, puis renseigner les colonnes de raccordement dans la PR du lot concerné.`, '');
  L.push(`Verdicts : à inventorier / lecture raccordée / écriture raccordée / écart / certifié. Aucun geste de démonstration ne reçoit « certifié ». ${all.length} gestes.`, '');
  L.push('| ID | Écran | Onglet | Geste (type) | Handler maquette | Famille API candidate (contrat §3) | Endpoint · méthode · payload · champs | Service propriétaire | Rôles de la maquette | Refus attendu | État avant/après | Test / preuve (SHA + env) | Verdict |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  all.forEach((r, i) => L.push(r.eco ? rowLine('G' + String(i + 1).padStart(4, '0'), r) : `| G${String(i + 1).padStart(4, '0')} | ${clean(r.screen)} | ${clean(r.tab)} | ${clean(r.label)} (${r.kind}) | ${clean(r.handler) || '—'} | ${clean(famOf(r.screen))} | — | — | ${roleOf(r.screen)} | — | — | — | à inventorier |`));
  fs.writeFileSync(OUT, L.join('\n') + '\n');
  console.log('matrice :', all.length, 'gestes (', rows.length, 'écran,', embedRows.length, 'modules embarqués )');
}
main().catch(e => { console.error(e); process.exit(1); });
