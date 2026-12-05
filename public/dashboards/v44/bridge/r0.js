/* V44 R0: the frozen fixture script is blocked by CSP. Only server capabilities populate this shell. */
(function () {
  'use strict';

  const groups = [
    ['Travail', { action: 'Alertes & exceptions', ops: 'Opérations', hub: 'Hub', shipping: 'Expéditions & douane',
      relay: 'Relais', purchase: 'Achats fournisseurs', sourcing: 'Sourcing & import' }],
    ['Décision', { pilot: 'Pilotage', commerce: 'Commerce' }],
    ['Dossiers', { orders: 'Commandes', clients: 'Clients', catalog: 'Catalogue',
      communications: 'Documents & notifications' }],
    ['Gestion', { eco: 'Prix & économie', cash: 'Finance', stock: 'Stock local', markets: 'Marchés',
      users: 'Utilisateurs', providers: 'Prestataires', settings: 'Paramètres' }],
    ['Aide', { docs: 'Documentation' }],
  ];

  const header = document.querySelector('body > header');
  for (const selector of ['.profile', '#role', '#market', '#period', '#exception-shortcut']) {
    header.querySelector(selector)?.remove();
  }
  header.querySelector('.tag').textContent = 'BACK-OFFICE · V44';

  function element(tag, label, className) {
    const node = document.createElement(tag);
    if (label) node.textContent = label;
    if (className) node.className = className;
    return node;
  }

  function show(main, title, status) {
    const heading = element('div', null, 'heading');
    heading.append(element('h1', title));
    const message = element('section', status, 'panel');
    message.setAttribute('role', 'status');
    main.replaceChildren(heading, message);
  }

  async function boot() {
    const nav = document.getElementById('nav');
    const main = document.getElementById('main');
    show(main, 'Back-office', 'Chargement de la session…');
    try {
      const session = await fetch('/api/market-delegation/session/capabilities', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (session.status === 401) {
        window.location.replace('/login.html');
        return;
      }
      if (session.status === 403) {
        show(main, 'Back-office', 'Accès refusé.');
        return;
      }
      if (!session.ok) throw new Error('Session indisponible');
      const caps = await session.json();
      const allowed = new Set(Array.isArray(caps.destinations) ? caps.destinations : []);
      const visibleGroups = groups.map(([name, pages]) => [name,
        Object.entries(pages).filter(([key]) => allowed.has(key)),
      ]).filter(([, pages]) => pages.length);
      const initialGroup = visibleGroups.find(([, pages]) => pages.some(([key]) => key === caps.destinations?.[0]));
      if (!initialGroup) {
        show(main, 'Back-office', 'Accès refusé.');
        return;
      }

      function render(group, selected) {
        const domains = element('div', null, 'km-domains');
        for (const item of visibleGroups) {
          const button = element('button', item[0], item === group ? 'active' : '');
          button.addEventListener('click', () => render(item, item[1][0][0]));
          domains.append(button);
        }
        const destinations = element('div', null, 'km-destinations');
        for (const [key, title] of group[1]) {
          const button = element('button', title, key === selected ? 'active' : '');
          if (key === selected) button.setAttribute('aria-current', 'page');
          button.addEventListener('click', () => render(group, key));
          destinations.append(button);
        }
        nav.replaceChildren(domains, destinations);
        show(main, group[1].find(([key]) => key === selected)[1], 'En cours de raccordement');
      }

      render(initialGroup, caps.destinations[0]);
    } catch {
      show(main, 'Back-office', 'Session indisponible.');
    }
  }

  document.addEventListener('DOMContentLoaded', boot, { once: true });
})();
