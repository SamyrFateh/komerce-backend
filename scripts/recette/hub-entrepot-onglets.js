/**
 * @komerce-arch-lite
 * @role          recette-hub-entrepot-onglets
 * @domain        logistics
 * @layer         script
 * @owner         backend-core
 * @purpose       Recettes Chromium : ouvrir la rubrique de l'écran Entrepôt par un vrai clic avant d'agir sur un élément qu'elle contient.
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @impact-areas  hub
 */
'use strict';

const ACTIONS = ['click', 'fill', 'selectOption', 'check', 'uncheck', 'setChecked', 'setInputFiles', 'waitForSelector'];

/** Clique l'onglet de l'élément visé, s'il en a un et qu'il n'est pas déjà ouvert. */
async function ouvrir(page, first) {
  const key = await first.evaluate((n) => { const p = n.closest('[data-panneau]'); return p && p.hidden ? p.dataset.panneau : null; });
  if (key) await page.click(`[data-onglet="${key}"]`);
}

/** Même page Playwright ; les gestes passent d'abord par l'onglet, comme une personne. */
function avecOnglets(page) {
  return new Proxy(page, { get(target, name) {
    const value = target[name];
    if (typeof value !== 'function') return value;
    if (!ACTIONS.includes(name)) return value.bind(target);
    return async (selector, ...rest) => {
      const first = target.locator(selector).first();
      await first.waitFor({ state: 'attached', timeout: rest.at(-1)?.timeout || 30000 });
      await ouvrir(target, first);
      return value.call(target, selector, ...rest);
    };
  } });
}

module.exports = { avecOnglets, ouvrir };
