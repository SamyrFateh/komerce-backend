/* V44 Hub: server projection and action dispatch for the frozen embedded engine. */
(function () {
  'use strict';

  const READ_ONLY = new Set([
    'view', 'open', 'close-tab', 'dir-back', 'dir-jump', 'drawer', 'drawer-mode', 'close-drawer',
    'search', 'choice', 'v12-panel', 'v14-physical', 'v14-purchase', 'v21-management', 'v19-follow',
    'dispatch-mode', 'pack-withdraw-mode', 'phone-toggle', 'phone-resume', 'hub-tab-focus',
    'hub-tab-close', 'hub-tab-others', 'v44-hub-alerts',
  ]);

  async function fetchJson(url) {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      throw new Error(problem.error || problem.message || 'Lecture Hub indisponible (' + response.status + ').');
    }
    return response.json();
  }

  function replaceObject(target, source) {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, source);
  }

  window.KomerceV44Hub = async function connect() {
    const G = window.V43HubGestures;
    const W = window.V43HubWriter;
    const adapter = window.V43HubAdapter;
    const load = () => adapter.load(fetchJson, window.V42Adapter);
    let blocked = true;
    let requested = null;
    let hydrated = false;

    function applyScope(scope) {
      if (scope === 'ALL' || S._hub.markets.includes(scope)) filter = scope;
      if (filter !== 'ALL' && !S._hub.markets.includes(filter)) filter = S._context.market;
    }

    function project(fresh) {
      if (!fresh._hub || fresh.denied || fresh.boardOnly) throw new Error('Dossier Hub indisponible pour cette session.');
      replaceObject(product, fresh._product);
      v36Orders.splice(0, v36Orders.length, ...fresh._upstream.orders);
      replaceObject(v37Details, fresh._upstream.details);
      S = fresh;
      hubConsultation = fresh._context.consultation;
      applyScope(requested || filter);
      if (!hydrated) {
        integratedHubScope = 'server|' + fresh.actor + '|' + filter;
        hubTabRestore(integratedHubScope);
        hydrated = true;
      }
      tabs = tabs.filter(hubTabAllowed);
      if (view !== 'board' && !tabs.includes(view) && view !== 'management') view = 'board';
      render();
      const actorControl = $('#actor');
      actorControl.replaceChildren(new Option(fresh._session.label || 'Profil connecté', S.actor));
      actorControl.disabled = true;
      document.querySelectorAll('[data-do="reset"], .demo').forEach(element => { element.hidden = true; });
      const marketControl = $('#market');
      if (marketControl) marketControl.disabled = true;
    }

    const reread = async () => project(await load());
    const report = (message, error) => {
      tell(message, error);
    };
    G.configure({
      W, send: fetch.bind(window), reread, hub: () => S._hub,
      invalidate: () => { blocked = true; },
      otherBusy: () => blocked,
    });

    dirSeed = () => {};
    save = () => {};
    const nativeOpen = open;
    open = id => { if (hubTabAllowed(id)) return nativeOpen(id); };
    const nativeAction = action;
    action = (name, id, button) => {
      if (READ_ONLY.has(name)) return nativeAction(name, id, button);
      if (!G.has(name)) return report('Geste en cours de raccordement.', true);
      if (blocked || !S._hub?.canWrite || hubConsultation) return report('Écriture indisponible dans cette session.', true);
      const target = po(id);
      if (target && !marketOK(target.market)) return report('PO hors du marché courant.', true);
      return G.run(name, id, button, {
        po, box, unit, $, tell: report, activeBox,
        select: box => { activeByActor[S.actor] = box.id; packFilter = box.group; render(); },
      });
    };
    processPhoneScan = raw => {
      if (!scannerEnabled || blocked || !S._hub?.canWrite || !isAgent()) return;
      const code = String(raw || '').trim();
      if (!code || !view.startsWith('pack:')) return report('Ouvrez l’atelier KOMBOX pour scanner.', true);
      const current = activeBox();
      if (!current || box(code)) {
        const input = $('#boxScan');
        if (!input) return report('Champ KOMBOX indisponible.', true);
        input.value = code;
        return action('identify-box', '');
      }
      const input = $('#unitScan');
      if (!input) return report('Champ article indisponible.', true);
      input.value = code;
      return action(scannerMode === 'remove' ? 'scan-remove' : 'scan-unit', current.id);
    };

    window.addEventListener('v44-hub-context', event => {
      if (event.detail?.type !== 'komerce-mock-context' || !S._hub) return;
      requested = event.detail.market;
      const previous = filter;
      applyScope(requested);
      if (previous !== filter) {
        integratedHubScope = 'server|' + S.actor + '|' + filter;
        hubTabRestore(integratedHubScope);
      }
      if (event.detail.hubDossier && hubTabAllowed(event.detail.hubDossier)) action('open', event.detail.hubDossier);
      else {
        tabs = tabs.filter(hubTabAllowed);
        if (!tabs.includes(view)) view = 'board';
        render();
        if ($('#market')) $('#market').disabled = true;
      }
    });
    requested = window.frameElement.dataset.hubMarket;
    tabs = [];
    view = 'board';
    activeByActor = {};
    packFilter = 'ALL';
    await reread();
    blocked = !S._hub.canWrite;
  };
})();
