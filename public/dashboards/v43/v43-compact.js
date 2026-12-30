/* V43 compact chrome. Native controls remain the source of options and change events. */
(() => {
  const marketCodes = new Set(['KM', 'CG', 'CM', 'DJ', 'YT']);
  const marketControls = new WeakMap();
  const isShell = Boolean(document.getElementById('km-global-navigation'));
  const embedded = window.parent !== window;
  let context = {};
  let listId = 0;
  let lastPresentation = '';

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function marketLabel(node, code, label) {
    node.replaceChildren();
    if (marketCodes.has(code)) {
      const flag = element('img', 'km-flag');
      flag.src = '/dashboards/canonical/assets/flags/' + code + '.svg';
      flag.alt = '';
      flag.setAttribute('aria-hidden', 'true');
      node.append(flag);
    }
    node.append(document.createTextNode(code === 'ALL' ? 'Tous les pays' : window.KomercePays?.NAMES[code] || label.replace(/^Marché /, '')));
  }

  function enhanceMarket(select) {
    let control = marketControls.get(select);
    if (!control) {
      const wrapper = element('span', 'km-market');
      const trigger = element('button', 'km-market-trigger');
      trigger.type = 'button';
      trigger.setAttribute('aria-haspopup', 'listbox');
      if (select.closest('header')) trigger.setAttribute('aria-label', 'Périmètre global');
      trigger.setAttribute('aria-expanded', 'false');
      const list = element('div', 'km-market-list');
      list.id = 'km-market-options-' + (++listId);
      list.setAttribute('popover', 'auto');
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', 'Marché');
      trigger.setAttribute('aria-controls', list.id);

      function close(restoreFocus) {
        if (list.matches(':popover-open')) list.hidePopover();
        if (restoreFocus && trigger.isConnected) trigger.focus();
      }

      function open() {
        const options = [...select.options].filter(option => !option.hidden && !option.disabled);
        if (!options.length || select.matches(':disabled')) return;
        list.replaceChildren(...options.map(option => {
          const choice = element('button', 'km-market-option');
          choice.type = 'button';
          choice.tabIndex = -1;
          choice.setAttribute('role', 'option');
          choice.setAttribute('aria-selected', String(option.selected));
          marketLabel(choice, option.value, option.text);
          choice.addEventListener('click', () => {
            close(true);
            if (select.value === option.value) return;
            select.value = option.value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
          });
          return choice;
        }));
        list.showPopover();
        const rect = trigger.getBoundingClientRect();
        const below = window.innerHeight - rect.bottom;
        const above = rect.top;
        const upwards = below < list.scrollHeight + 8 && above > below;
        list.style.maxHeight = Math.max(0, (upwards ? above : below) - 8) + 'px';
        list.style.maxWidth = 'calc(100vw - 16px)';
        list.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - list.offsetWidth - 8)) + 'px';
        list.style.top = (upwards ? rect.top - list.offsetHeight - 4 : rect.bottom + 4) + 'px';
        (list.querySelector('[aria-selected="true"]') || list.firstElementChild).focus();
      }

      // Le navigateur ferme déjà la liste à l'appui : sans cette mémoire, le clic qui suit la rouvrirait.
      let openedAtPress = false;
      trigger.addEventListener('pointerdown', () => { openedAtPress = list.matches(':popover-open'); }, true);
      trigger.addEventListener('click', () => { const wasOpen = openedAtPress || list.matches(':popover-open'); openedAtPress = false; if (wasOpen) close(true); else open(); });
      // Un clic hors de cet écran (menu, fiche ouverte par-dessus) ferme aussi la liste.
      window.addEventListener('blur', () => close(false));
      trigger.addEventListener('keydown', event => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault();
        open();
      });
      list.addEventListener('keydown', event => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') event.preventDefault();
          close(true);
          return;
        }
        const keys = ['ArrowUp', 'ArrowDown', 'Home', 'End'];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        const options = [...list.children];
        const index = options.indexOf(document.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        options[next].focus();
      });
      list.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(list.matches(':popover-open'))));
      select.before(wrapper);
      wrapper.append(select, trigger, list);
      select.tabIndex = -1;
      select.setAttribute('aria-hidden', 'true');
      control = { wrapper, trigger, close, signature: '' };
      marketControls.set(select, control);
      select.addEventListener('change', refresh);
    }
    const option = select.selectedOptions[0];
    const disabled = select.matches(':disabled');
    // Le nom du pays est posé juste après l'affichage : ce n'est pas un changement de choix, la liste ouverte reste ouverte.
    const label = text => window.KomercePays?.rewrite(text || '') ?? text;
    const signature = JSON.stringify([option?.value, label(option?.text), select.hidden, disabled,
      Array.from(select.options, item => [item.value, label(item.text), item.disabled, item.hidden])]);
    if (signature === control.signature) return;
    control.signature = signature;
    control.close(false);
    control.wrapper.hidden = select.hidden || !option;
    control.trigger.disabled = disabled;
    if (option) {
      marketLabel(control.trigger, option.value, option.text);
      if (select.closest('header')) control.trigger.setAttribute('aria-label', 'Périmètre global · ' + control.trigger.textContent);
    }
  }

  function contextControl(type, spec) {
    const select = element('select', '');
    select.dataset.compact = type;
    select.setAttribute('aria-label', spec.label);
    for (const { value, text } of spec.options) select.add(new Option(text, value));
    select.value = spec.value;
    select.addEventListener('change', () => send(type, select.value));
    return select;
  }

  function send(action, value) {
    window.parent.postMessage({ type: 'km-v43-compact-action', action, value }, location.origin);
  }

  function getHero(main) {
    const declared = main.querySelector('.cg-detail-head');
    if (declared) return declared;
    const title = main.querySelector('h1');
    if (!title) {
      let header = main.querySelector(':scope > .km-compact-return');
      if (!context.back) {
        header?.remove();
        return null;
      }
      if (!header) {
        header = element('div', 'km-compact-return');
        main.prepend(header);
      }
      return header;
    }
    main.querySelector(':scope > .km-compact-return')?.remove();
    const existing = title.closest('.heading, .v41-head, .pack-head, .hub-review-header, .top, .row.spread');
    if (existing) return existing;
    const parent = title.parentElement;
    if (parent.matches('.km-compact-hero')) return parent;
    const header = element('div', 'km-compact-hero');
    title.before(header);
    const previous = header.previousElementSibling;
    if (previous?.matches('button[data-record-command="back"], .eyebrow')) header.append(previous);
    const subtitle = title.nextElementSibling;
    header.append(title);
    if (subtitle?.matches('.sub')) header.append(subtitle);
    return header;
  }

  function presentContext(market, period) {
    if (!embedded || isShell) return;
    const presentation = JSON.stringify([market, period]);
    if (presentation === lastPresentation) return;
    lastPresentation = presentation;
    window.parent.postMessage({ type: 'km-v43-compact-presentation', market, period }, location.origin);
  }

  function addContext(hero, main) {
    if (!embedded || isShell) return;
    const localMarket = main.querySelector('select:is(#market, #scope):not([data-compact])');
    const localPeriod = main.querySelector('select#period');
    const returnOnly = hero.classList.contains('km-compact-return');
    // Pilotage V44 has persistent, authoritative controls in the shell.
    // Standalone V43 and other embedded readers retain their native controls.
    const shellPilot = context.shellOwnsContext === true && !returnOnly &&
      location.pathname === '/dashboards/v43/pilot/index.html' && !!context.market && !!context.period;
    main.toggleAttribute('data-pilot-shell-context', shellPilot);
    const data = { back: context.back, label: localMarket || returnOnly || shellPilot ? '' : context.label,
      market: localMarket || returnOnly || shellPilot ? null : context.market, period: localPeriod || returnOnly || shellPilot ? null : context.period };
    let slot = hero.querySelector(':scope > .km-compact-context');
    const signature = JSON.stringify(data);
    presentContext(Boolean(data.market), Boolean(data.period));
    if (slot?.dataset.context === signature) return;
    if (!slot) {
      slot = element('div', 'km-compact-context');
      hero.append(slot);
    }
    slot.dataset.context = signature;
    slot.replaceChildren();
    hero.querySelector(':scope > [data-compact-back]')?.remove();
    if (data.back) {
      const back = element('button', 'back', '←');
      back.type = 'button';
      back.dataset.compactBack = '';
      back.title = 'Retour à ' + data.back;
      back.setAttribute('aria-label', back.title);
      back.addEventListener('click', () => send('back'));
      hero.prepend(back);
    }
    if (data.market) slot.append(contextControl('market', data.market));
    else if (data.label && !hero.querySelector('.pill')) slot.append(element('span', 'pill', data.label));
    for (const pill of hero.querySelectorAll(':scope > span.pill')) {
      pill.toggleAttribute('data-compact-period-label', pill.textContent === data.period?.value);
    }
    if (data.period) slot.append(contextControl('period', data.period));
  }

  function updateMarketLabels() {
    document.querySelectorAll('#market-label, .km-compact-hero .pill').forEach(label => {
      if (label.childElementCount) return;
      const text = label.textContent.trim();
      const hero = label.closest('.km-compact-hero');
      const code = /^Marché ([A-Z]{2})$/.exec(text)?.[1] ||
        (hero?.querySelector(':scope > .pill') === label ? hero.closest('main')?.dataset.compactMarket : '');
      if (!marketCodes.has(code)) return;
      label.classList.add('km-market-label');
      marketLabel(label, code, text);
    });
  }

  // Common product presentation. It consumes only already-projected media;
  // never builds an image URL or changes the exact dossier action.
  function enhanceProductIdentities() {
    for (const identity of document.querySelectorAll('.km-product-link')) {
      if (identity.querySelector(':scope > .km-product-thumbnail')) continue;
      const image = identity.querySelector(':scope > img');
      const slot = element('span', 'km-product-thumbnail');
      slot.setAttribute('aria-hidden', 'true');
      identity.prepend(slot);
      const fallback = () => {
        slot.replaceChildren(element('span', 'km-product-placeholder', 'Sans photo'));
      };
      if (!image) { fallback(); continue; }
      // Retain the reader's existing URL policy, request and lazy loading.
      slot.append(image);
      image.addEventListener('error', fallback, { once: true });
      if (image.complete && !image.naturalWidth) fallback();
    }
  }

  function refresh() {
    const main = document.querySelector('main');
    const hero = !isShell && main ? getHero(main) : null;
    if (!isShell && main) {
      document.body.classList.add('km-compact-module');
      if (window.parent !== window) document.body.classList.add('km-embedded');
      if (hero) {
        if (!hero.classList.contains('km-compact-return')) {
          hero.classList.add('km-compact-hero');
        }
        addContext(hero, main);
      }
    }
    if (!hero) presentContext(false, false);
    document.querySelectorAll('select:is(#market, #scope, [data-compact="market"], [data-b5-market-filter-select], [data-market-selector])').forEach(select => {
      if ([...select.options].some(option => marketCodes.has(option.value)) || marketControls.has(select)) enhanceMarket(select);
    });
    updateMarketLabels();
    enhanceProductIdentities();
  }

  if (embedded && !isShell) {
    window.addEventListener('message', event => {
      if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== 'km-v43-compact-context') return;
      context = event.data;
      lastPresentation = '';
      refresh();
    });
    window.parent.postMessage({ type: 'km-v43-compact-ready' }, location.origin);
  }
  new MutationObserver(refresh).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled', 'hidden'],
  });
  refresh();
})();
