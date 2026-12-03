/**
 * @brief Diff géométrique par élément clé : position, taille et styles calculés, maquette contre application.
 * Les rectangles sont relatifs à l'origine du contenu du poste (même origine des deux côtés).
 */
'use strict';
const STYLES = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color', 'backgroundColor', 'borderTopWidth', 'borderTopColor', 'borderTopLeftRadius', 'paddingTop', 'paddingLeft', 'rowGap', 'boxShadow'];
/** [rôle, sélecteur maquette, sélecteur app] */
const ROLES = [
  ['titre', 'h1.title', '.kmc-hub-po-v8-title'], ['onglet', '.tabs .tab > button:not(.x)', '.kmc-hub-po-v8-tabs .kmc-hub-po-v8-tab > button:not([aria-label^="Fermer"])'],
  ['filtre-select', '.toolbar select', '.kmc-hub-po-v8-toolbar select'], ['filtre-champ', '.toolbar input', '.kmc-hub-po-v8-toolbar input'],
  ['colonne', 'section.lane', '.kmc-hub-po-v8-lane'], ['colonne-titre', 'section.lane > h3', '.kmc-hub-po-v8-lanehead'],
  ['colonne-role', '.v14lane-owner', '.kmc-hub-po-v8-lane-role'], ['carte', 'button.ticket', '.kmc-hub-po-v8-card'], ['colonne-vide', 'section.lane .empty', '.kmc-hub-po-v8-empty'],
  ['bandeau', '.v32-banner', '[data-hub-attention]'], ['etape', '.v34-step', '[data-hub-phase]'],
  ['tuile', '.stat', '[data-hub-stat]'], ['tableau', 'table', 'table'], ['entete-tableau', 'th', 'th'], ['cellule', 'td', 'td'],
  ['bouton', '#app button:not(.ticket):not(.x):not(.tab button)', 'button:not(.kmc-hub-po-v8-card):not(.kmc-hub-po-v8-tab-ops):not([aria-label^="Fermer"]), a.kmc-hub-po-v8-manage'], ['h2', 'h2', 'h2'], ['h3', 'h3', 'h3'],
];
async function measure(page, originSel, childRoot, side) {
  return page.evaluate(({ ROLES, STYLES, childRoot, side }) => {
    const root = document.querySelector(childRoot);
    const rects = [...root.children].map(c => c.getBoundingClientRect()).filter(r => r.width && r.height);
    const ox = Math.min(...rects.map(r => r.left)), oy = Math.min(...rects.map(r => r.top));
    const out = {};
    for (const [role, sm, sa] of ROLES) {
      const els = [...root.querySelectorAll(side === 'maq' ? sm : sa)].filter(e => e.getClientRects().length).slice(0, 12);
      out[role] = els.map(e => {
        const r = e.getBoundingClientRect(), cs = getComputedStyle(e), st = {};
        for (const k of STYLES) st[k] = cs[k];
        return { x: Math.round(r.left - ox), y: Math.round(r.top - oy), w: Math.round(r.width), h: Math.round(r.height), t: (e.innerText || '').trim().slice(0, 24), st };
      });
    }
    return out;
  }, { ROLES, STYLES, childRoot, side });
}
function diff(maq, app) {
  const out = [];
  for (const role of Object.keys(maq)) {
    const a = maq[role], b = app[role] || [];
    if (a.length !== b.length) out.push({ role, prop: 'nombre', maquette: a.length, app: b.length });
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      for (const k of ['x', 'y', 'w', 'h']) if (a[i][k] !== b[i][k]) out.push({ role, i, texte: a[i].t, prop: k, maquette: a[i][k], app: b[i][k] });
      for (const k of Object.keys(a[i].st)) if (a[i].st[k] !== b[i].st[k]) out.push({ role, i, texte: a[i].t, prop: k, maquette: a[i].st[k], app: b[i].st[k] });
    }
  }
  return out;
}
module.exports = { measure, diff };
