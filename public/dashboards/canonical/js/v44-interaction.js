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
    if (excludedDraft(f)) return false;
    if (!f.hasAttribute('data-v44-touched') || (f.hasAttribute('data-v44-search') || f.hasAttribute('data-hub-box-scan') || f.hasAttribute('data-hub-workshop-item-scan'))) return false;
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
  // UI06 : restauration uniquement dans un contexte metier explicite.
  const excludedDraft = f => f.type === 'password' ||
    f.type === 'search' ||
    f.matches('[data-v44-search],[data-hub-box-scan],[data-hub-workshop-item-scan],[data-hub-final-box-scan],[data-relay-box-scan],.kmc-hub-scanner-input,[name="scan"]');

  const draftKey = f => {
    if (excludedDraft(f)) return null;
    const context = f.closest('[data-v44-draft-context]');
    const identity = context && context.getAttribute('data-v44-draft-context');
    const field = f.name || f.id;
    if (!identity || !identity.trim() || !field) return null;
    return JSON.stringify([identity, f.tagName, f.type || '', field]);
  };
  function rememberDraft(f) {
    if (!TEXTY(f) || (f.hasAttribute('data-v44-search') || f.hasAttribute('data-hub-box-scan') || f.hasAttribute('data-hub-workshop-item-scan')) || f.type === 'password') return;
    const key = draftKey(f);
    if (!key) return;
    if (f.value !== f.defaultValue) drafts.set(key, f.value);
    else drafts.delete(key);
  }
  function restoreDrafts(root) {
    if (!drafts.size || !root || !root.querySelectorAll) return;
    root.querySelectorAll('[data-v44-grammar] ' + FIELD.split(',').join(', [data-v44-grammar] ')).forEach(f => {
      if (!TEXTY(f) || f.hasAttribute('data-v44-touched') || (f.hasAttribute('data-v44-search') || f.hasAttribute('data-hub-box-scan') || f.hasAttribute('data-hub-workshop-item-scan')) || f.value !== f.defaultValue) return;
      const key = draftKey(f);
      if (!key) return;
      const v = drafts.get(key);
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
    const d = el('details', 'kmc-v44-collapse kmc-v44-secondary');
    d.append(el('summary', '', summaryText), content);
    return d;
  }

  // --- repliables : UN composant partage (details + chevron) reserve au secondaire. Une action principale (formulaire, champ, bouton metier)
  // n'est jamais cachee derriere un repli : repli ferme -> bouton nomme qui ouvre l'atelier contextuel ; repli ouvert, imbrique ou generique (« Autres actions ») -> section visible.
  // Les noeuds natifs sont DEPLACES (jamais clones) : gestionnaires, routes et habilitations restent intacts. Perimetre : pages recomposees [data-v44-grammar].
  const PRIMARY = 'form,input:not([type=hidden]):not([data-v44-search]),select,textarea,button,input[type=submit],a.kmc-workspace-action';
  const summaryOf = d => d.querySelector(':scope > summary');
  const labelOf = d => { const s = summaryOf(d); return s ? s.textContent.replace(/\s+/g, ' ').trim() : ''; };
  const hasPrimary = d => { const s = summaryOf(d); return [...d.querySelectorAll(PRIMARY)].some(e => !(s && s.contains(e))); };
  const bodyOf = d => [...d.childNodes].filter(n => n !== summaryOf(d));
  // Un bloc converti RESTE un <details> (meme balise, meme <summary>, memes attributs data-*) : les selecteurs natifs, closest('details') et .open=true
  // du code natif continuent de fonctionner. Bloc souleve : .open (accesseur d'instance) ouvre/ferme l'atelier equivalent. Bloc a action principale ouvert : maintenu ouvert.
  const NATIVE_OPEN = global.HTMLDetailsElement ? Object.getOwnPropertyDescriptor(global.HTMLDetailsElement.prototype, 'open') : null;
  const nativeOpenGet = d => (NATIVE_OPEN ? NATIVE_OPEN.get.call(d) : d.hasAttribute('open'));
  const nativeOpenSet = (d, v) => { if (NATIVE_OPEN) NATIVE_OPEN.set.call(d, !!v); else if (v) d.setAttribute('open', ''); else d.removeAttribute('open'); };
  let lifted = null; // un seul bloc souleve actif a la fois
  const isActive = holder => !!lifted && lifted.holder === holder;
  function closeLifted() {
    if (!lifted) return true;
    const { d, btn, holder, box, hid, title, closeBtn, inline } = lifted;
    if (isDirty(box || holder) && !confirmLeave()) return false;
    markClean(box || holder);
    if (title) title.remove();
    if (closeBtn) closeBtn.remove();
    holder.append(...(inline ? [] : [...box.childNodes].filter(n => n !== title && n !== closeBtn)));
    if (box) box.remove();
    if (inline) { holder.classList.remove('kmc-v44-lifted-inline'); nativeOpenSet(d, false); }
    holder.hidden = true;
    (hid || []).forEach(c => { c.hidden = false; c.removeAttribute('data-v44-lift-hid'); });
    btn.removeAttribute('aria-pressed');
    btn.classList.add('is-secondary');
    lifted = null;
    return true;
  }
  function openLifted(d, btn, holder, label) {
    if (isActive(holder)) { closeLifted(); return; }
    if (!closeLifted()) return;
    const owner = btn.closest('[data-v44-bench]') || btn.closest('.kmc-market-workbench');
    const slots = owner ? [...owner.querySelectorAll('.kmc-market-atelier-slot')]
      .filter(candidate => candidate.closest('[data-v44-bench], .kmc-market-workbench') === owner) : [];
    const slot = slots.length === 1 ? slots[0] : null;
    const title = el('h4', 'kmc-v44-lifted-title', label), closeBtn = actionButton('Fermer', () => closeLifted(), { secondary: true });
    closeBtn.classList.add('kmc-v44-lifted-close');
    if (slot && !slot.contains(btn)) {
      if (isDirty(slot) && !confirmLeave()) return;
      const box = el('section', 'kmc-v44-lifted');
      box.setAttribute('data-v44-lifted', '1');
      box.append(title, ...holder.childNodes, closeBtn);
      const hid = [...slot.children].filter(c => !c.hidden);
      hid.forEach(c => { c.hidden = true; c.setAttribute('data-v44-lift-hid', '1'); });
      slot.prepend(box);
      lifted = { d, btn, holder, box, slot, hid, title, closeBtn, inline: false };
      enhanceSelects(box);
    } else {
      holder.classList.add('kmc-v44-lifted-inline');
      holder.prepend(title);
      holder.append(closeBtn);
      holder.hidden = false;
      nativeOpenSet(d, true);
      lifted = { d, btn, holder, box: null, slot: null, hid: [], title, closeBtn, inline: true };
      enhanceSelects(holder);
    }
    btn.setAttribute('aria-pressed', 'true');
    btn.classList.remove('is-secondary');
    const first = (lifted.box || holder).querySelector('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([data-v44-search]),textarea,select');
    if (first && first.focus) first.focus();
  }
  function unwrapDetails(d) {
    const label = labelOf(d);
    d.classList.add('kmc-v44-section');
    d.setAttribute('data-v44-collapse', 'unwrapped');
    if (!label || /^autres actions$/i.test(label)) d.setAttribute('data-v44-untitled', '1');
    nativeOpenSet(d, true);
    const s = summaryOf(d);
    if (s) s.addEventListener('click', e => e.preventDefault());
    d.addEventListener('toggle', () => { if (!nativeOpenGet(d)) nativeOpenSet(d, true); });
  }
  function liftDetails(d) {
    const label = labelOf(d) || 'Ouvrir', holder = el('div', 'kmc-v44-parked');
    const sum = summaryOf(d) || d.insertBefore(el('summary', '', label), d.firstChild);
    const body = bodyOf(d);
    d.classList.add('kmc-v44-lift');
    d.setAttribute('data-v44-collapse', 'lifted');
    holder.hidden = true;
    holder.append(...body);
    d.append(holder);
    nativeOpenSet(d, false);
    sum.classList.add('kmc-workspace-action', 'is-secondary');
    sum.setAttribute('data-v44-lift', '1');
    sum.addEventListener('click', e => { e.preventDefault(); openLifted(d, sum, holder, label); });
    Object.defineProperty(d, 'open', {
      configurable: true,
      get: () => isActive(holder) || nativeOpenGet(d),
      set: v => { if (v) { if (!isActive(holder)) openLifted(d, sum, holder, label); } else if (isActive(holder)) closeLifted(); else nativeOpenSet(d, false); }
    });
  }
  function upgradeCollapses(root) {
    if (!root || !root.querySelectorAll) return;
    const list = root.matches && root.matches('details') ? [root] : [];
    list.push(...root.querySelectorAll('details'));
    for (const d of list) {
      if (d.closest('[data-v44-native-details], [data-eco-open], .kmc-economic-cockpit, [data-hub-inline-box], [data-relay-loss-details]') || !d.isConnected || d.getAttribute('data-v44-collapse') || !d.closest('[data-v44-grammar]')) continue;
      if (hasPrimary(d)) {
        const nested = d.parentElement && d.parentElement.closest('.kmc-v44-parked,.kmc-v44-lifted,.kmc-v44-lifted-inline,.kmc-market-atelier-slot,details');
        if (d.open || nested || /^autres actions$/i.test(labelOf(d))) unwrapDetails(d); else liftDetails(d);
      } else {
        d.classList.add('kmc-v44-collapse');
        d.setAttribute('data-v44-collapse', 'secondary');
      }
    }
  }
  function installCollapseModel() {
    if (global.__v44CollapseInstalled || !global.document || !global.MutationObserver) return;
    global.__v44CollapseInstalled = true;
    let queued = false;
    const run = () => { queued = false; upgradeCollapses(doc().body); };
    const schedule = () => { if (!queued) { queued = true; (global.requestAnimationFrame || global.setTimeout)(run); } };
    new global.MutationObserver(schedule).observe(doc().documentElement, { childList: true, subtree: true });
    schedule();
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
  installCollapseModel();
  global.KomerceV44Interaction = Object.freeze({ bench, actionButton, createAtelier, enhanceSelect, enhanceSelects, secondarySection, upgradeCollapses, installCollapseModel, isDirty, markClean, restoreDrafts, confirmLeave, installGlobalGuard });
})(typeof window !== 'undefined' ? window : globalThis);
