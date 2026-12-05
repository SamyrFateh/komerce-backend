/* V44 R0 — session projection for the frozen shell. Domain data is unavailable until its reader is connected. */
(function () {
  'use strict';

  const pending = 'En cours de raccordement';
  if (window.parent !== window) {
    document.documentElement.style.visibility = 'hidden';
    // The frozen module runs, but it gets no persistent demo storage or live actions in R0.
    Object.defineProperty(window, 'localStorage', {
      value: Object.freeze({ getItem: () => null, setItem: () => {}, removeItem: () => {} }),
    });
    window.addEventListener('message', event => event.stopImmediatePropagation(), true);
    document.addEventListener('DOMContentLoaded', () => {
      if (typeof save === 'function') save = () => {};
      if (typeof S === 'object') {
        for (const value of Object.values(S)) if (Array.isArray(value)) value.length = 0;
      }
      if (typeof data === 'object') {
        for (const value of Object.values(data)) if (Array.isArray(value)) value.length = 0;
      }
      const notice = document.createElement('p');
      notice.setAttribute('role', 'status');
      notice.textContent = pending;
      document.body.replaceChildren(notice);
      document.documentElement.style.visibility = '';
    }, { once: true });
    return;
  }

  const profiles = {
    admin: 'admin', market_operator: 'multi', agent_hub: 'agent', agent_relais: 'relay',
    agent_transitaire: 'transit', finance: 'financeGroup', sourcing: 'sourcing', support: 'support',
  };
  const curtain = document.getElementById('v44-r0-curtain');
  const main = document.getElementById('main');

  function suppressUnavailableData() {
    const heading = main.querySelector('.heading h1');
    const status = main.querySelector('[data-v44-pending]');
    if (!status || main.children.length !== 2 || !heading) {
      const title = document.createElement('h1');
      title.textContent = kmNavLabel(page);
      const head = document.createElement('div');
      head.className = 'heading';
      head.append(title);
      const notice = document.createElement('section');
      notice.className = 'panel';
      notice.dataset.v44Pending = '';
      notice.setAttribute('role', 'status');
      notice.textContent = pending;
      main.replaceChildren(head, notice);
    }
    const header = document.querySelector('body > header');
    header.querySelector('.tag').textContent = 'BACK-OFFICE · V44';
    header.querySelector('.profile').textContent = 'Profil connecté';
    const selector = document.getElementById('role');
    selector.disabled = true;
    selector.onchange = null;
    selector.replaceChildren(new Option(roles[role], role));
    document.getElementById('period').hidden = true;
    document.getElementById('exception-shortcut').hidden = true;
    document.querySelectorAll('.km-context-links').forEach(element => element.remove());
  }

  async function connectSession() {
    const response = await fetch('/api/market-delegation/session/capabilities', {
      credentials: 'same-origin', cache: 'no-store',
    });
    if (response.status === 401) {
      window.location.replace('/login.html');
      return;
    }
    if (!response.ok) throw new Error(response.status === 403 ? 'Accès refusé.' : 'Session indisponible.');
    const caps = await response.json();
    const profile = profiles[caps.role];
    const destinations = Array.isArray(caps.destinations)
      ? caps.destinations.filter(key => Object.hasOwn(pages, key)) : [];
    if (!profile || !destinations.length) throw new Error('Accès refusé.');

    for (const key of Object.keys(rights)) rights[key] = [];
    rights[profile] = destinations;
    role = profile;
    const codes = [...new Set((caps.markets || []).map(entry => entry.market_code))]
      .filter(code => code !== 'ALL' && Object.hasOwn(markets, code));
    const scopes = codes.length > 1 || !codes.length ? ['ALL', ...codes] : codes;
    allowedMarkets = () => scopes.slice();
    kmNavAllowed = key => destinations.includes(key);
    market = scopes[0];
    page = destinations[0];
    tab = '';
    record = null;

    for (const rows of [exceptions, refundRequests, workObjects, workEvents, control52, slSources, slRuns, cgFixtures, ccRows, v44Ledger]) {
      rows.length = 0;
    }
    simAction = kcFinAction = requestSupport = launchDemoRole = () => {};
    slContent = () => panel(pending, '');
    // Install the same empty data adapter before either srcdoc module starts.
    const decodeModule = decoded;
    decoded = source => decodeModule(source).replace('<script>',
      '<script src="/dashboards/v44/bridge/r0.js"></script><script>');
    render();
    suppressUnavailableData();
    new MutationObserver(suppressUnavailableData).observe(main, { childList: true });
    curtain.remove();
  }

  connectSession().catch(error => {
    document.getElementById('nav').replaceChildren();
    document.querySelector('body > header').hidden = true;
    document.getElementById('integrated-stage').hidden = true;
    main.hidden = false;
    main.textContent = error.message === 'Accès refusé.' ? error.message : 'Session indisponible.';
    curtain.remove();
  });
})();
