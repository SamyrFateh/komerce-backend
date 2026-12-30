/**
 * Un pays s'affiche toujours pareil : son drapeau et son nom, jamais son code en plus.
 * Affichage seulement : les valeurs des champs, les références (KM-RM01-…) et les droits ne changent pas.
 * Les drapeaux emoji sont remplacés par une image : Windows les écrit en deux lettres.
 */
(function (root) {
  'use strict';
  const NAMES = { KM: 'Comores', CG: 'Congo', CM: 'Cameroun', DJ: 'Djibouti' };
  const CODE_OF = Object.fromEntries(Object.entries(NAMES).map(([code, name]) => [name, code]));
  const EMOJI = /[\u{1F1E6}-\u{1F1FF}]{2}/gu;
  const SKIP = 'script,style,textarea,input,code,pre,[data-pays-brut]';
  const name = code => NAMES[code] || code;
  /** « Marché CG · XAF » devient « Congo · XAF » ; « Cameroun · CM » devient « Cameroun ». Rend null si rien ne change. */
  function rewrite(text, around = '') {
    const source = text.replace(EMOJI, '').trim(), out = [];
    for (const part of source.split(' · ')) {
      const list = /^(.*\/ )([A-Z]{2})$/.exec(part);
      if (list && NAMES[list[2]]) { out.push(list[1] + NAMES[list[2]]); continue; }
      const code = /^(?:Marché )?([A-Z]{2})$/.exec(part)?.[1], label = NAMES[code];
      if (!label) { out.push(part); continue; }
      if (!out.includes(label) && !source.split(' · ').includes(label) && !around.includes(label)) out.push(label);
    }
    const result = out.join(' · ');
    return result === text.trim() ? null : result;
  }
  function flag(doc, code) {
    const img = doc.createElement('img');
    img.className = 'km-flag'; img.alt = ''; img.src = '/dashboards/canonical/assets/flags/' + code + '.svg';
    img.setAttribute('aria-hidden', 'true');
    return img;
  }
  function decorate(host) {
    const doc = host.ownerDocument || host, walker = doc.createTreeWalker(host, 4), nodes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if (node.data.trim()) nodes.push(node);
    for (const node of nodes) {
      const parent = node.parentElement;
      if (!parent || parent.closest(SKIP)) continue;
      // Une colonne « Code » garde son code : c'est son objet.
      const cell = parent.closest('td'), heading = cell && cell.closest('table')?.querySelectorAll('thead th')[cell.cellIndex]?.textContent.trim();
      if (heading === 'Code') continue;
      const option = parent.tagName === 'OPTION', before = parent.previousElementSibling?.textContent || '';
      const next = rewrite(node.data, option ? '' : before);
      if (next !== null) {
        if (option && !parent.hasAttribute('value')) parent.setAttribute('value', parent.value);
        node.data = next;
      }
      const code = CODE_OF[node.data.trim().split(' · ')[0]];
      if (code && !option && !parent.querySelector(':scope > .km-flag') && !/^H[1-6]$/.test(parent.tagName) && !parent.closest('.market-name, td, tr > *')?.querySelector('.flag, .km-flag'))
        node.before(flag(doc, code));
    }
    // Un emoji seul dans son emplacement : on y met l'image du pays, ou rien si on ne l'a pas.
    for (const slot of host.querySelectorAll?.('.flag') || []) {
      const label = slot.nextElementSibling?.textContent || '', known = Object.keys(CODE_OF).find(item => label.includes(item));
      if (known && !slot.querySelector('.km-flag')) slot.replaceChildren(flag(doc, CODE_OF[known]));
    }
  }
  let queued = false;
  function watch(doc) {
    const run = () => { queued = false; decorate(doc.body); };
    new MutationObserver(() => { if (!queued) { queued = true; root.requestAnimationFrame(run); } }).observe(doc.body, { childList: true, subtree: true, characterData: true });
    run();
  }
  const api = { NAMES, name, rewrite, decorate, watch };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (!root.KomercePays) { root.KomercePays = Object.freeze(api); root.document.body ? watch(root.document) : root.document.addEventListener('DOMContentLoaded', () => watch(root.document)); }
})(typeof window !== 'undefined' ? window : globalThis);
