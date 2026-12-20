/**
 * @komerce-arch-lite
 * @role          canonical-v44-interaction-model
 * @domain        admin-dashboard
 * @layer         ui
 * @owner         backend-core
 * @purpose       Modele d'interaction commun V44 (affichage seulement) : boutons d'action explicites, un seul atelier contextuel actif, selects natifs enrichis d'une recherche, garde de brouillon au changement d'atelier. Aucune route, aucun droit, aucune regle metier.
 * @impact-areas  admin-dashboard, ergonomie
 * @version       2026-12
 */
(function (global) {
  'use strict';
  const MSG = 'Des saisies non enregistrées seront perdues. Quitter cet atelier ?';
  const FIELD = 'input,textarea,select';
  const doc = () => global.document;

  function el(tag, cls, text) {
    const n = doc().createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // --- garde de brouillon : un champ est « sale » s'il a ete touche ET differe de sa valeur initiale ---
  function fieldDirty(f) {
    if (!f.hasAttribute('data-v44-touched') || f.hasAttribute('data-v44-search')) return false;
    if (f.type === 'checkbox' || f.type === 'radio') return f.checked !== f.defaultChecked;
    if (f.tagName === 'SELECT') return [...f.options].findIndex(o => o.selected) !== [...f.options].findIndex(o => o.defaultSelected) && f.value !== '';
    return f.value !== f.defaultValue;
  }
  function isDirty(root) {
    return !!root && [...root.querySelectorAll(FIELD)].some(fieldDirty);
  }
  // brouillons conserves : certains postes natifs reconstruisent leur page a chaque lecture ; une saisie non enregistree est restituee dans le champ equivalent
  const drafts = new Map();
  const TEXTY = f => f.tagName === 'TEXTAREA' || (f.tagName === 'INPUT' && /^(text|search|email|tel|url|number|password|date)?$/.test(f.type || ''));
  const draftKey = f => [f.tagName, f.type || '', f.name || '', f.placeholder || '', f.getAttribute('aria-label') || '', (f.closest('[data-v44-grammar]') || {}).getAttribute ? f.closest('[data-v44-grammar]').getAttribute('data-v44-grammar') : ''].join('|');
  function rememberDraft(f) {
    if (!TEXTY(f) || f.hasAttribute('data-v44-search') || f.type === 'password') return;
    if (f.value && f.value !== f.defaultValue) drafts.set(draftKey(f), f.value); else drafts.delete(draftKey(f));
  }
  function restoreDrafts(root) {
    if (!drafts.size || !root || !root.querySelectorAll) return;
    root.querySelectorAll('[data-v44-grammar] ' + FIELD.split(',').join(', [data-v44-grammar] ')).forEach(f => {
      if (!TEXTY(f) || f.hasAttribute('data-v44-touched') || f.hasAttribute('data-v44-search') || f.value !== f.defaultValue) return;
      const v = drafts.get(draftKey(f));
      if (v == null || v === f.defaultValue) return;
      f.value = v;
      f.setAttribute('data-v44-touched', '1');
    });
  }
  function markClean(root) {
    if (!root) return;
    root.querySelectorAll('[data-v44-touched]').forEach(f => { drafts.delete(draftKey(f)); f.removeAttribute('data-v44-touched'); });
  }
  function confirmLeave() {
    const ok = typeof global.confirm === 'function' ? global.confirm(MSG) : true;
    if (ok) drafts.clear();
    return ok;
  }
  function installGlobalGuard() {
    if (global.__v44GuardInstalled || !global.document) return;
    global.__v44GuardInstalled = true;
    const touch = e => {
      const t = e.target;
      if (t && t.matches && t.matches(FIELD) && t.closest('[data-v44-grammar]')) { t.setAttribute('data-v44-touched', '1'); rememberDraft(t); }
    };
    doc().addEventListener('input', touch, true);
    doc().addEventListener('change', touch, true);
    // formulaire soumis (simulation comprise) : la saisie est consommee, la garde est desarmee
    doc().addEventListener('submit', e => { const f = e.target; if (f && f.closest && f.closest('[data-v44-grammar]')) markClean(f); });
    global.addEventListener('beforeunload', e => {
      const roots = doc().querySelectorAll('[data-v44-grammar]');
      if ([...roots].some(isDirty)) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  // --- bouton d'action explicite ---
  function actionButton(label, onClick, { secondary = false } = {}) {
    const b = el('button', 'kmc-workspace-action' + (secondary ? ' is-secondary' : ''), label);
    b.type = 'button';
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  // --- un seul atelier actif ; ouvrir un autre atelier (ou fermer) passe par la garde de brouillon ---
  function createAtelier({ title, emptyText = 'Choisissez une action pour ouvrir son atelier ici.' } = {}) {
    const element = el('aside', 'kmc-market-atelier');
    element.setAttribute('aria-label', 'Atelier actif');
    const heading = el('h3', 'kmc-market-atelier-title', title || 'Atelier');
    const slot = el('div', 'kmc-market-atelier-slot');
    element.append(heading, slot);
    let current = null;
    const idle = () => { slot.replaceChildren(el('p', 'kmc-team-help', emptyText)); current = null; };
    idle();
    function close() {
      if (isDirty(slot) && !confirmLeave()) return false;
      idle();
      return true;
    }
    function open(id, build, { heading: h } = {}) {
      if (current === id) return true;
      if (current && isDirty(slot) && !confirmLeave()) return false;
      const content = build();
      const closeBtn = actionButton('Fermer l’atelier', close, { secondary: true });
      slot.replaceChildren(content, closeBtn);
      if (h) heading.textContent = h;
      current = id;
      enhanceSelects(slot);
      const first = slot.querySelector('input:not([type=checkbox]):not([type=radio]):not([data-v44-search]),textarea,select');
      if (first) first.focus();
      return true;
    }
    return { element, open, close, slot, isDirty: () => isDirty(slot), get current() { return current; } };
  }

  // --- select natif conserve (donnees existantes), enrichi d'un champ de recherche qui filtre les options ---
  function enhanceSelect(select, { min = 8 } = {}) {
    if (!select || select.dataset.v44Search || select.multiple || select.options.length < min) return;
    select.dataset.v44Search = '1';
    const search = el('input', 'kmc-v44-select-search');
    search.type = 'search';
    search.placeholder = 'Rechercher dans la liste';
    search.setAttribute('aria-label', 'Rechercher : ' + (select.getAttribute('aria-label') || 'liste'));
    search.setAttribute('data-v44-search', '1');
    search.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
    search.addEventListener('input', () => {
      const q = search.value.trim().toLocaleLowerCase('fr');
      [...select.options].forEach(o => { o.hidden = !!q && !!o.value && !o.textContent.toLocaleLowerCase('fr').includes(q); });
    });
    select.parentNode.insertBefore(search, select);
  }
  function enhanceSelects(root, opts) {
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('form select').forEach(s => enhanceSelect(s, opts));
  }

  // --- section depliable reservee au secondaire (historique, details facultatifs) ---
  function secondarySection(summaryText, content) {
    const d = el('details', 'kmc-v44-secondary');
    d.append(el('summary', '', summaryText), content);
    return d;
  }


  // --- poste natif recompose : registre / file a gauche, atelier unique a droite. Les noeuds natifs sont DEPLACES (jamais clones) :
  // leurs gestionnaires, routes et habilitations restent intacts. Les declencheurs natifs (onglets, boutons) passent par la garde de brouillon.
  function bench({ family = 'operations', title = 'Atelier', left = [], right = [], triggers = '', headingOf = null, narrow = false } = {}) {
    const el0 = el('div', 'kmc-market-workbench');
    el0.setAttribute('data-v44-grammar', family);
    el0.setAttribute('data-v44-bench', '1');
    if (!narrow) el0.setAttribute('data-v44-wide', '1');
    const registry = el('div', 'kmc-market-registry');
    registry.append(...left);
    const aside = el('aside', 'kmc-market-atelier');
    aside.setAttribute('aria-label', 'Atelier actif');
    const heading = el('h3', 'kmc-market-atelier-title', title);
    const slot = el('div', 'kmc-market-atelier-slot');
    slot.append(...right);
    aside.append(heading, slot);
    el0.append(registry, aside);
    const refresh = () => {
      if (!headingOf) return;
      const label = headingOf(slot);
      heading.textContent = label ? title + ' · ' + label : title;
    };
    if (headingOf && global.MutationObserver) {
      new global.MutationObserver(refresh).observe(slot, { attributes: true, attributeFilter: ['hidden'], subtree: true, childList: true });
    }
    refresh();
    if (triggers) {
      // capture : un changement d'atelier avec saisie non enregistree demande confirmation ; refus = rien ne bouge.
      // ecoute au niveau du document : certains declencheurs natifs (onglets du poste) sont hors du banc mais sur la meme page
      doc().addEventListener('click', e => {
        if (!el0.isConnected) return;
        const t = e.target && e.target.closest ? e.target.closest(triggers) : null;
        if (!t || slot.contains(t)) return;
        if (isDirty(slot) && !confirmLeave()) { e.preventDefault(); e.stopImmediatePropagation(); return; }
        markClean(slot);
      }, true);
    }
    enhanceSelects(slot);
    return { element: el0, registry, slot, heading, refresh, isDirty: () => isDirty(slot) };
  }

  installGlobalGuard();
  global.KomerceV44Interaction = Object.freeze({ bench, actionButton, createAtelier, enhanceSelect, enhanceSelects, secondarySection, isDirty, markClean, restoreDrafts, confirmLeave, installGlobalGuard });
})(typeof window !== 'undefined' ? window : globalThis);
