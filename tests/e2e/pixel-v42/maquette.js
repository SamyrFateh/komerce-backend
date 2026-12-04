/**
 * @brief Pilote de la maquette V42 (rendue localement) pour les comparaisons pixel. Lecture seule, hors shell prototype.
 */
'use strict';
const path = require('path');
const MAQUETTE = path.join(__dirname, '..', '..', '..', 'docs', 'recette', 'responsable-hub-v35', 'komerce-hub-kanban-unique-v42.html');
const SEED = path.join(__dirname, 'fixtures', 'maquette-seed.json');

/** Fige l'horloge de la maquette pour que les dates relatives soient reproductibles. */
const FROZEN = '2026-11-30T09:00:00.000Z';

async function openMaquette(page, actor, { state } = {}) {
  await page.clock.setFixedTime(new Date(FROZEN));
  await page.addInitScript(() => { try { localStorage.clear(); } catch {} });
  await page.goto('file://' + MAQUETTE);
  if (state) await page.evaluate(s => { localStorage.setItem('komerce-hub-unified-v14-local', JSON.stringify(s)); }, state), await page.reload();
  await page.selectOption('#actor', actor, { force: true });
  // Exclusion décision 1 : bandeau prototype masqué ; le contenu du poste (#app) est seul capturé.
  await page.addStyleTag({ content: 'header,#scanDock{display:none!important}' });
  return page.locator('#app');
}
module.exports = { MAQUETTE, SEED, FROZEN, openMaquette };
