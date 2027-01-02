/* V44 R0 — session projection for the frozen shell. Domain data is unavailable until its reader is connected. */
(function () {
  'use strict';

  const pending = 'En cours de raccordement';
  const font = document.createElement('link');
  font.rel = 'stylesheet';
  font.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
  document.head.append(font);
  document.documentElement.style.setProperty('font-family', 'Inter, system-ui, sans-serif');
  if (window.parent !== window) {
    const liveHub = document.currentScript.dataset.liveHub === 'true';
    const liveRelay = document.currentScript.dataset.liveRelay === 'true';
    if (liveHub || liveRelay) document.documentElement.dataset.v44PhysicalPost = liveHub ? 'hub' : 'relay';
    document.documentElement.style.visibility = 'hidden';
    if (liveHub) {
      try { window.localStorage.removeItem('komerce-hub-v43-comptoir-local'); } catch { /* Storage may be disabled. */ }
    }
    // The frozen module runs, but it gets no persistent demo storage or live actions in R0.
    Object.defineProperty(window, 'localStorage', {
      value: Object.freeze({ getItem: () => null, setItem: () => {}, removeItem: () => {} }),
    });
    window.addEventListener('message', event => {
      if (liveHub && event.source === window.parent && event.origin === window.parent.location.origin) {
        window.dispatchEvent(new CustomEvent('v44-hub-context', { detail: event.data }));
      }
      event.stopImmediatePropagation();
    }, true);
    document.addEventListener('DOMContentLoaded', async () => {
      if (liveRelay) return;
      let message = pending;
      if (liveHub) {
        try {
          await window.KomerceV44Hub();
          document.documentElement.style.visibility = '';
          return;
        } catch (error) {
          message = error.message || 'Lecture Hub indisponible.';
        }
      }
      if (typeof save === 'function') save = () => {};
      if (typeof S === 'object') {
        for (const value of Object.values(S)) if (Array.isArray(value)) value.length = 0;
      }
      if (typeof data === 'object') {
        for (const value of Object.values(data)) if (Array.isArray(value)) value.length = 0;
      }
      const notice = document.createElement('p');
      notice.setAttribute('role', 'status');
      notice.textContent = message;
      document.body.replaceChildren(notice);
      document.documentElement.style.visibility = '';
    }, { once: true });
    return;
  }

  const profiles = {
    admin: 'admin', market_operator: 'multi', agent_hub: 'agent', agent_relais: 'relay',
    agent_transitaire: 'transit', finance: 'financeGroup', sourcing: 'sourcing', support: 'support',
  };
  const transactionStyles = document.createElement('link');
  transactionStyles.rel = 'stylesheet';
  transactionStyles.href = '/dashboards/v44/bridge/transaction-forms.css';
  document.head.append(transactionStyles);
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
    suppressProfilePreview();
  }

  function suppressProfilePreview() {
    const header = document.querySelector('body > header');
    header.querySelector('.tag').hidden = true;
    const brand = header.querySelector('.brand'); if (brand && brand.tagName !== 'IMG') { brand.setAttribute('role', 'img'); brand.setAttribute('aria-label', 'Komerce'); }
    header.querySelector('.profile').hidden = true;
    const selector = document.getElementById('role');
    selector.disabled = true;
    selector.onchange = null;
    selector.replaceChildren(new Option(role === 'relay' ? 'Agent relais' : roles[role], role));
    document.getElementById('period').hidden = true;
    document.getElementById('exception-shortcut').hidden = true;
    document.querySelectorAll('.km-context-links').forEach(element => element.remove());
    mountLogout(header);
  }

  function mountLogout(header) {
    if (header.querySelector('[data-v44-logout]')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.v44Logout = '';
    button.textContent = 'Déconnexion';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const response = await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
        if (!response.ok) throw new Error('logout');
        window.location.replace('/login.html');
      } catch {
        // La session reste ouverte : le dire plutôt que d'afficher la page de connexion.
        button.disabled = false;
        button.textContent = 'Échec, réessayer';
      }
    });
    header.append(button);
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
    // L'agent Hub travaille à la douchette : il arrive sur son poste. Le responsable Hub garde ce bureau (achats, dossiers, exceptions).
    const hubFiles = window.location.hash === '#dossiers-hub';
    if (caps.role === 'agent_hub' && !hubFiles) {
      const posts = await fetch('/api/hub-station/stations', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
      if (posts?.stations?.length && posts.responsible === false) { window.location.replace('/admin/hub-poste'); return; }
    }
    const profile = profiles[caps.role];
    // Un seul Atelier économique (V12d), réservé par la politique de navigation à la Direction et aux responsables de marché.
    const atelierOnly = key => key !== 'eco' || ['admin', 'market_operator'].includes(caps.role);
    const destinations = ( Array.isArray(caps.destinations)
      ? caps.destinations.filter(key => Object.hasOwn(pages, key)) : []).filter(atelierOnly);
    if (!profile || !destinations.length) throw new Error('Accès refusé.');
    // Presentation only; a failed optional asset leaves the existing shell intact.
    let postNavigation;
    try {
      await loadScript('/dashboards/v44/bridge/post-navigation.js');
      void loadScript('/dashboards/v43/komerce-pays.js').catch(() => {}); // Affichage des pays : jamais bloquant.
      postNavigation = window.KomerceV44PostNavigation.compose(caps.role, destinations);
    } catch { /* Preserve the native authorized navigation. */ }
    const home = (hubFiles && destinations.includes('hub') ? 'hub' : null) || postNavigation?.home || (caps.role === 'agent_relais' && destinations.includes('relay') ? 'relay' : destinations[0]);

    for (const key of Object.keys(rights)) rights[key] = [];
    // Contextual destinations remain outside the main navigation.
    const contextual = caps.role === 'admin' && caps.contextual?.includes('purchase') &&
      Object.hasOwn(pages,'purchase') ? ['purchase'] : [];
    const canNavigate = key => destinations.includes(key) || contextual.includes(key);
    rights[profile] = [...destinations, ...contextual];
    role = profile;
    const marketCodes = caps.role === 'agent_relais'
      ? [caps.relay?.market_code] : (caps.markets || []).map(entry => entry.market_code);
    // Register only server-issued market codes, using the canonical read context.
    const unknownCodes = [...new Set(marketCodes)].filter(code => typeof code === 'string' && /^[A-Z]{2}$/.test(code) && code !== 'ALL' && !Object.hasOwn(markets,code));
    if (unknownCodes.length) {
      const metadataResponse = await fetch('/api/admin/dashboard/context',{credentials:'same-origin',cache:'no-store'});
      if (metadataResponse.ok) {
        const metadata = await metadataResponse.json();
        const permitted = metadata?.access?.allowedMarkets || [];
        for (const code of unknownCodes) {
          const currency = metadata?.access?.marketCurrencies?.[code];
          if (metadata?.actor?.role === caps.role && permitted.includes(code) && typeof currency === 'string' && /^[A-Z]{3}$/.test(currency)) markets[code] = [code,currency];
        }
      }
      // un marche non resolu (ex. en preparation sans contexte) est ecarte ; la session n'est refusee que si aucun marche n'est resolu
      if (['market_operator','agent_relais'].includes(caps.role) && unknownCodes.some(code => !Object.hasOwn(markets,code)) && !marketCodes.some(code => Object.hasOwn(markets,code))) throw new Error('Contexte marche incomplet.');
    }
    const codes = [...new Set(marketCodes)]
      .filter(code => code !== 'ALL' && Object.hasOwn(markets, code));
    const scopes = codes.length > 1 || !codes.length ? ['ALL', ...codes] : codes;
    // The frozen Hub iframe has no allow-popups. Open only its exact label GET
    // in the parent, synchronously within the original click, without changing its sandbox.
    document.addEventListener('v44-hub-print', event => {
      if (!frames.hub || event.target !== frames.hub || page !== 'hub' ||
          !destinations.includes('hub') || !['admin', 'agent_hub', 'market_operator'].includes(caps.role) ||
          typeof event.detail !== 'string') return;
      const match = /^\/api\/admin\/workspaces\/operations\/market\/([A-Z]{2})\/labels\/(?:boxes|articles)\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\/print(?:\?format=thermal)?$/i.exec(event.detail);
      if (!match || !codes.includes(match[1]) || (market !== 'ALL' && market !== match[1])) return;
      window.open(event.detail, '_blank', 'noopener');
    });
    allowedMarkets = () => scopes.slice();
    kmNavAllowed = key => destinations.includes(key);
    // Responsable de marché : la maquette gelée range Paramètres, Utilisateurs et Certifications sous « Gestion » sans les y lister, et
    // n'offre qu'« Aide ». Ces rubriques, déjà autorisées par les capabilities effectives (lecture), sont listées sous un domaine unique.
    const adminPages = ['users', 'settings', 'providers', 'docs'];
    const baseDomainOf = kmDomainOf;
    kmDomainOf = () => (isMarketRole() && adminPages.includes(page) ? 'administration' : baseDomainOf());
    const baseNavGroups = kmNavGroups;
    kmNavGroups = () => baseNavGroups().map(group => (group.id === 'administration' && group.keys.some(key => key !== 'docs')
      ? { ...group, label: 'Administration' } : group));
    if (postNavigation) {
      const nativeDomainOf = kmDomainOf;
      const nativeNavLabel = kmNavLabel;
      kmNavGroups = () => postNavigation.groups;
      kmDomainOf = () => postNavigation.groups.find(group => group.keys.includes(page))?.id || nativeDomainOf();
      kmNavLabel = key => postNavigation.labels[key] || nativeNavLabel(key);
    }
    // The existing shell measures #nav, so the reference strip does not cover the workspace.
    const nativeNavRender = kmNavRender;
    let activeMockEntry = 'post', mockMessage = '', mockRequest = 0;
    let shippingStation='transport';
    const nativeChangePage = changePage;
    function openShippingStation(station){
      if(caps.role!=='admin'||!destinations.includes('shipping')||!['transport','customs'].includes(station))return;
      ++mockRequest;activeMockEntry=null;mockMessage='';shippingStation=station;hubHandover=false;
      // The frozen changePage deliberately does nothing when already on this
      // destination. Stations share shipping, so switch the native tab/render
      // explicitly without changing the existing authorization or history.
      if(page==='shipping'&&!record){chooseTab('');return;}
      nativeChangePage('shipping');
    }
    function relayNavigationAllowed(key) {
      if (caps.role !== 'agent_relais' || page === key) return true;
      const doc = visibleFrame(page);
      const guard = page === 'relay' ? doc?.defaultView?.KomerceV44RelayCanLeave
        : page === 'cash' ? doc?.defaultView?.KomerceV44FinanceCanLeave : null;
      if (typeof guard === 'function' && !guard()) {
        mockFeedback('Terminez ou quittez le contrôle en cours avant de changer de poste.');
        return false;
      }
      return true;
    }
    // Une entrée du menu n'est pas un sous-dossier : aucun « Retour à » hérité de l'écran précédent.
    function independentPage(){
      if(record)return;
      trail.length=0;
      main.querySelector(':scope > .nav-return')?.remove();
    }
    changePage = key => {
      if (!canNavigate(key) || !relayNavigationAllowed(key)) return;
      if(key==='shipping'&&caps.role==='admin'){openShippingStation('transport');return;}
      ++mockRequest;
      activeMockEntry = null;
      mockMessage = '';
      nativeChangePage(key);
    };
    // These are exact existing UI controls, not endpoints or writer commands.
    // The native actor and busy/recovery guards still decide whether to switch.
    const mockSelectors = Object.freeze({
      'hub-work':'[data-hub-post-view="work"]',
      'hub-operations':'[data-hub-post-view="operations"]',
      'hub-exceptions':'[data-v44-hub-native-navigation] [data-do="view"][data-id="exceptions"]',
      'hub-history':'[data-v44-hub-native-navigation] [data-do="view"][data-id="archive"]',
      'relay-tracking':'[data-do="v43-tab"][data-id="tracking"]',
      'relay-pickup':'[data-do="v43-tab"][data-id="pickup"]',
      'relay-tri':'[data-do="v43-tab"][data-id="tri"]',
      'relay-funds':'[data-do="v43-tab"][data-id="funds"]',
      'relay-sav':'[data-do="v43-tab"][data-id="sav"]',
      'relay-history':'[data-do="v43-tab"][data-id="history"]',
      'finance-validate':'[data-tab="À valider"]',
      'finance-summary':'[data-tab="Synthèse"]',
      'finance-custody':'[data-tab="Garde cash"]',
      'finance-reconciliation':'[data-tab="Rapprochements"]',
      'finance-journal':'[data-tab="Journal & pièces"]',
      'orders-all':'[data-record-tab="Toutes"]',
      'orders-history':'[data-record-tab="Historique"]',
    });
    const mockViews=Object.freeze({
      'hub-work':'work','hub-operations':'operations','hub-exceptions':'exceptions','hub-history':'archive',
      'relay-tracking':'tracking','relay-pickup':'pickup','relay-tri':'tri','relay-funds':'funds','relay-sav':'sav','relay-history':'history',
      'finance-validate':'À valider','finance-summary':'Synthèse','finance-custody':'Garde cash',
      'finance-reconciliation':'Rapprochements','finance-journal':'Journal & pièces',
      'orders-all':'Toutes','orders-history':'Historique',
    });
    function visibleFrame(key) {
      const frame = key==='hub'||key==='relay' ? frames.hub : workspaceFrame();
      try {
        if(!frame?.isConnected||!frame.getClientRects().length||!frame.contentDocument||frame.contentDocument.documentElement.style.visibility==='hidden')return null;
        return frame.contentDocument;
      } catch { return null; }
    }
    function mockFeedback(message) {
      mockMessage=message;
      const status=document.querySelector('[data-v44-mock-menu-status]');
      if(status)status.textContent=message;
    }
    async function openMockEntry(entry) {
      if(!entry.page||!destinations.includes(entry.page)||!relayNavigationAllowed(entry.page))return;
      const request=++mockRequest;
      activeMockEntry=null;mockMessage='';
      document.querySelectorAll('[data-v44-mock-entry][aria-current]').forEach(node=>node.removeAttribute('aria-current'));
      if(page!==entry.page){
        nativeChangePage(entry.page);
        // V44_MARKET_PRIMARY_POST_CONTEXT: independent primary menu, not a dossier drill-down.
        if(page===entry.page)independentPage();
      }
      const live=()=>request===mockRequest&&page===entry.page;
      if(entry.view?.startsWith('sourcing-')){
        const target={ 'sourcing-work':'work','sourcing-overview':'overview','sourcing-exceptions':'exceptions','sourcing-portfolio':'portfolio','sourcing-passages':'passages','sourcing-candidates':'candidates','sourcing-sources':'sources' }[entry.view];
        if(!target||!live())return;
        activeMockEntry=entry.id;slTab(target);kmNavRender();return;
      }
      if(entry.view?.startsWith('transport-')&&caps.role==='agent_transitaire'){
        const mode=entry.view.slice('transport-'.length);
        if(!['work','operations','history'].includes(mode))return;
        if(market==='ALL'&&codes.length){
          const select=document.getElementById('market');select.value=codes[0];select.dispatchEvent(new Event('change',{bubbles:true}));
        }
        mockFeedback('Ouverture du lecteur métier…');
        let clicked=false;
        for(let attempt=0;attempt<80&&live();attempt++){
          const host=main.querySelector('[data-v44-transport-current]');
          if(host?.dataset.v44TransportCurrent===mode){activeMockEntry=entry.id;mockMessage='';kmNavRender();return;}
          if(!clicked){
            const control=host?.querySelector('[data-v44-transport-view="'+mode+'"]');
            if(control&&!control.disabled){clicked=true;control.click();}
          }
          await new Promise(resolve=>setTimeout(resolve,100));
        }
        if(live())mockFeedback('Vue transport non confirmée. Aucun geste effectué.');
        return;
      }
      if(!entry.view){
        if(live()){activeMockEntry=entry.id;kmNavRender();}
        return;
      }
      const selector=mockSelectors[entry.view];
      if(!selector){mockFeedback('Lecteur non raccordé.');return;}
      mockFeedback('Ouverture du lecteur métier…');
      let boardOpened=false, clicked=false;
      for(let attempt=0;attempt<80&&live();attempt++){
        const doc=visibleFrame(entry.page);
        if(doc){
          const actual=doc.querySelector(entry.page==='hub'||entry.page==='relay'?'#app':'#main')?.dataset.v44MockView;
          const filteredHub=entry.view==='hub-work'&&Boolean(doc.querySelector('#app')?.dataset.v44HubFilter);
          if(actual===mockViews[entry.view]&&!filteredHub){
            activeMockEntry=entry.id;mockMessage='';kmNavRender();return;
          }
          if(clicked){await new Promise(resolve=>setTimeout(resolve,100));continue;}
          // A native board or a list may need to be reopened first. These
          // commands only navigate; they do not submit a business action.
          let control=doc.querySelector(selector);
          if(entry.page==='orders'&&doc.querySelector('[data-record-command="back"]')){
            if(!boardOpened){boardOpened=true;doc.querySelector('[data-record-command="back"]').click();}
            control=null;
          }
          if(!control&&entry.page==='hub'&&!boardOpened){
            const board=doc.querySelector('.v22nav [data-do="view"][data-id="board"]') || doc.querySelector('[data-do="view"][data-id="board"]');
            if(board&&!board.disabled){boardOpened=true;board.click();}
          }
          if(control&&!control.disabled&&control.isConnected){
            const details=control.closest('details');if(details)details.open=true;
            clicked=true;
            control.click();
            // One click, followed only by readback of the native render state.
            // Refusal or a pending business gesture must not be bypassed.
          }
        }
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      if(live())mockFeedback('Vue non confirmée : lecteur indisponible ou opération en cours. Aucun geste effectué.');
    }
    kmNavRender = () => {
      if (postNavigation) {
        window.KomerceV44PostNavigation.mountShell(document.getElementById('nav'), postNavigation,
          caps.role, destinations, page, kmNavLabel, key => { if (destinations.includes(key)) { changePage(key); if(page===key)independentPage(); } },
          {caps,active:activeMockEntry,message:mockMessage,open:openMockEntry,shippingStation,openShipping:station=>{openShippingStation(station);if(page==='shipping')independentPage();},market:()=>market});
      } else nativeNavRender();
    };
    // Recette guidée en cours : la barre d'accompagnement suit la personne dans ses écrans natifs. Rien n'est chargé sinon.
    try{
      const guided=prefix=>Object.keys(window.localStorage).some(key=>key.startsWith(prefix)),lead=['admin','market_operator'].includes(caps.role)&&(caps.guidedRecipe!==false||caps.managerRecipe===true)&&guided('km-v44-recette-marche:');
      if(lead||['admin','market_operator','agent_hub','agent_relais','agent_transitaire'].includes(caps.role)&&guided('km-v44-recette:'))
        void loadScript('/dashboards/v44/bridge/guided-journey.js').then(async()=>{
          const J=window.V44GuidedJourney,where=()=>page;
          // Une seule barre à la fois : la mission ouverte du responsable passe devant le suivi de commande.
          if(lead){await loadScript('/dashboards/v44/bridge/manager-recipe.js');const read=url=>J.json(window.fetch.bind(window),url);
            if(await window.V44ManagerRecipe.mountBar({caps,page:where,json:read,owner:await J.owner(window.fetch.bind(window))}))return;}
          await J.mountBar({caps,page:where});
        }).catch(()=>{});
    }catch{/* Stockage refusé : les écrans restent utilisables sans accompagnement. */}
    // Reflect the confirmed native view when an agent navigates inside a
    // dossier (e.g. pickup from the counter, finance contextual tabs).
    let observedPost=null,postObserver=null;
    const currentPostPage=()=>caps.role==='agent_relais'&&page==='cash'?'cash':({agent_hub:'hub',agent_relais:'relay',finance:'cash'}[caps.role]);
    function reflectPost(){
      if(mockMessage||!['agent_hub','agent_relais','finance'].includes(caps.role))return;
      const expected=currentPostPage();
      if(page!==expected)return;
      const doc=visibleFrame(expected);
      const native=doc?.querySelector(expected==='cash'?'#main':'#app');
      if(!native)return;
      const entry=caps.role==='agent_relais'&&expected==='cash'&&native.hasAttribute('data-v44-finance')
        ? 'funds' : window.KomerceV44PostNavigation?.contextualEntry(caps.role,native.dataset.v44MockView,native.dataset.v44FinanceGroup);
      const controls=[...document.querySelectorAll('[data-v44-mock-entry]')];
      if(!entry||!controls.some(c=>c.dataset.v44MockEntry===entry&&!c.disabled))return;
      activeMockEntry=entry;
      for(const control of controls){
        const active=control.dataset.v44MockEntry===entry;
        if(active&&control.getAttribute('aria-current')!=='page')control.setAttribute('aria-current','page');
        else if(!active&&control.hasAttribute('aria-current'))control.removeAttribute('aria-current');
      }
    }
    function bindPostView(){
      const expected=currentPostPage();
      const native=expected&&page===expected?visibleFrame(expected)?.querySelector(expected==='cash'?'#main':'#app'):null;
      if(native!==observedPost){
        postObserver?.disconnect();observedPost=native;
        if(native){postObserver=new MutationObserver(reflectPost);postObserver.observe(native,{attributes:true,attributeFilter:['data-v44-mock-view','data-v44-finance-group']});}
      }
      reflectPost();
    }
    // Libellé du profil : les marchés réellement délégués au compte (jamais le profil figé « CM + CG » de la maquette).
    if (caps.role === 'market_operator' && codes.length) roles[profile] = 'Responsable ' + codes.join(' + ');
    market = caps.role==='agent_transitaire'&&codes.length?codes[0]:scopes[0];
    page = home;
    tab = '';
    record = null;
    const entry = new URLSearchParams(location.hash.slice(1));
    const requestedPage = entry.get('page');
    const entryMarket = entry.get('market');
    const entryPeriod = entry.get('period');
    // Entry intent cannot expand server-issued destinations or market rights.
    if (canNavigate(requestedPage)) {
      page = requestedPage;
      if (scopes.includes(entryMarket)) market = entryMarket;
      if (['7','30','90'].includes(entryPeriod)) {
        period = entryPeriod + ' jours';
        document.getElementById('period').value = period;
      }
    }
    const requestedMarket = entry.get('shippingMarket');
    const requestedShipment = entry.get('shipment');
    let hubHandover = ['admin', 'agent_hub'].includes(caps.role) && destinations.includes('hub') &&
      codes.includes(requestedMarket) && /^[A-Za-z0-9_-]{1,96}$/.test(requestedShipment || '');
    if (hubHandover) {
      market = requestedMarket;
      page = 'shipping';
    }

    if (location.hash === '#cash' && destinations.includes('cash')) {
      page = 'cash';
      tab = 'Garde cash';
    }

    for (const rows of [exceptions, refundRequests, workObjects, workEvents, control52, slSources, slRuns, cgFixtures, ccRows, v44Ledger]) {
      rows.length = 0;
    }
    simAction = kcFinAction = requestSupport = launchDemoRole = () => {};
    slContent = () => '<div data-v44-sourcing></div>';
    // The delegated shipping destination is the customs station, not the
    // transitaire's transport tabs. The frozen engine remains the renderer.
    const customsMarkets = (caps.markets || []).filter(entry =>
      codes.includes(entry.market_code) && ['hub.supervise','customs.clear'].some(key => entry.capabilities?.includes(key))).map(entry => entry.market_code);
    const clearsCustoms = code => caps.role === 'admin' || (caps.markets || []).some(entry => entry.market_code === code && entry.capabilities?.includes('customs.clear'));
    const delegatedCustoms = caps.role === 'market_operator' && destinations.includes('shipping') && customsMarkets.length > 0;
    const nativeShipping = shippingV4;
    shippingV4 = () => {
      if (delegatedCustoms || caps.role==='admin'&&shippingStation==='customs'&&!hubHandover) tab = 'En douane';
      else if(caps.role==='admin'||caps.role==='agent_transitaire')tab='À recevoir';
      return nativeShipping();
    };
    const nativeFinance = financeV4;
    financeV4 = () => {
      if (!tab) tab = 'Garde cash';
      return nativeFinance();
    };
    kcFinView = () => panel('Garde cash', '<div data-v44-custody></div>');
    // Install the same empty data adapter before either srcdoc module starts.
    const decodeModule = decoded;
    const showFrame = showIntegrated;
    let hubMode;
    showIntegrated = context => {
      if (context.kind === 'hub') {
        const mode = page === 'relay' && caps.role === 'agent_relais' ? 'relay'
          : page === 'hub' && ['admin', 'agent_hub', 'market_operator'].includes(caps.role) ? 'hub' : null;
        if (frames.hub && hubMode !== mode) {
          frames.hub.remove();
          delete frames.hub;
        }
        hubMode = mode;
        showFrame(context);
        frames.hub.dataset.hubMarket = market;
        if (mode) frames.hub.dataset.v44MobilePost = mode;
        else delete frames.hub.dataset.v44MobilePost;
        if (mode === 'relay') {
          document.getElementById('integrated-label').textContent = 'Comptoir Relais';
          document.getElementById('integrated-description').textContent = '';
        }
      } else {
        showFrame(context);
      }
    };
    decoded = source => {
      if (source === integratedHubHtml && hubMode === 'relay') {
        const dependencies = ['relay-writer', 'relay-session', 'relay-adapter']
          .map(name => '<script src="/dashboards/v43/relay/' + name + '.js"></script>').join('');
        return decodeModule(source)
          .replace('</head>', '<link rel="stylesheet" href="/dashboards/canonical/css/operations-workspace.css">' +
            '<link rel="stylesheet" href="/dashboards/v44/bridge/transaction-forms.css"></head>')
          .replace('<script>', '<script src="/dashboards/v44/bridge/r0.js" data-live-relay="true"></script><script>')
          .replace('</body>', '<div id="other-actions"></div>' + dependencies +
            '<script src="/dashboards/canonical/js/primitives.js"></script>' +
            '<script src="/dashboards/canonical/js/operations-workspace.js"></script>' +
            '<script src="/dashboards/v44/bridge/logistics-presentation.js"></script>' +
            '<script src="/dashboards/v44/bridge/relay.js"></script>' +
            '<script src="/dashboards/v43/relay/relay-boot.js" data-v44-embedded="true"></script></body>');
      }
      const live = source === integratedHubHtml && hubMode === 'hub';
      const dependencies = live
        ? ['v42-adapter', 'hub-adapter', 'hub-writer', 'hub-gestures', 'hub-views'].map(name =>
          '<script src="/dashboards/v43/hub/' + name + '.js"></script>').join('') +
          '<script src="/dashboards/canonical/js/purchasing-workspace.js"></script>' +
          '<script src="/dashboards/v44/bridge/logistics-presentation.js"></script>' +
          '<script src="/dashboards/v44/bridge/hub-post.js"></script>' +
          '<script src="/dashboards/v44/bridge/hub.js"></script>' : '';
      const documentHtml = live ? decodeModule(source).replace('</head>',
        '<link rel="stylesheet" href="/dashboards/canonical/css/purchasing-workspace.css">' +
        '<link rel="stylesheet" href="/dashboards/v44/bridge/transaction-forms.css"></head>') : decodeModule(source);
      return documentHtml.replace('<script>', dependencies +
        '<script src="/dashboards/v44/bridge/r0.js" data-live-hub="' + Boolean(live) + '"></script><script>');
    };
    const workspaces = {
      orders: { directory: 'orders', context: 'records' },
      clients: { directory: 'clients', context: 'records' },
      action: { directory: 'action', context: 'compact', localScope: true },
      ops: { directory: 'ops', ownTitle: true, context: 'compact', localScope: true },
      purchase: { directory: 'purchase', ownTitle: true, localScope: true },
      // Existing V43 board-only reader, with role and scope rechecked by its adapter.
      hub: { directory: 'hub', localScope: true, available: () =>
        ['agent_relais','finance','sourcing','support'].includes(caps.role), context: 'hub' },
      catalog: { directory: 'catalog', context: 'catalog' },
      stock: { directory: 'stock', ownTitle: true, context: 'stock' },
      cash: { directory: 'finance', localScope: true, available: () => location.hash !== '#cash' },
      eco: { directory: 'eco', localScope: true, pricingAtelier: ['market_operator','admin'].includes(caps.role) },
      pilot: { directory: 'pilot', context: 'compact', period: true },
      commerce: { directory: 'commerce', context: 'compact', period: true },
      markets: { directory: 'markets', context: 'b5' },
      users: { directory: 'users', ownTitle: true, context: 'b5' },
      providers: { directory: 'providers', context: 'b5' },
      settings: { directory: 'settings', context: 'b5' },
      docs: { directory: 'docs', context: 'b5' },
      communications: { directory: 'communications', ownTitle: true, context: 'b5' },


      relay: { directory: 'relay', localScope: true, available: () => caps.role !== 'agent_relais' },
    };
    const activeWorkspace = () => !record && canNavigate(page) && Object.hasOwn(workspaces, page)
      && (workspaces[page].available?.() ?? true)
      ? workspaces[page] : null;
    const integratedRoute = routeIntegrated;
    // Bureau Hub (achats, suivi, historique). « ?hub=ancien » garde l'ancien tableau le temps de la recette, sans autre droit.
    const hubDesk = () => page === 'hub' && !record && canNavigate('hub') && ['admin','agent_hub','market_operator'].includes(caps.role) &&
      new URLSearchParams(location.search).get('hub') !== 'ancien';
    routeIntegrated = () => {
      if (page === 'shipping' || hubDesk() || activeWorkspace()) return null;
      if (page === 'relay' && caps.role === 'agent_relais' && !record && caps.relay?.market_code) {
        return { kind: 'hub', actor: 'relay', market: caps.relay.market_code, label: 'Comptoir Relais', description: '' };
      }
      // The frozen renderer only knows ALL/KM/CM/CG. Reuse its native Hub
      // frame for additional server-authorized markets, never grant access.
      if (page === 'hub' && caps.role === 'agent_hub' && canNavigate('hub') && !record && !summaryOnly &&
          market !== 'ALL' && codes.includes(market) && !['KM','CM','CG'].includes(market)) {
        return { kind:'hub', actor:'amina', market, label:'Agent Hub', description:'Poste Hub' };
      }
      return integratedRoute();
    };

    const shippingPanels = new Map();
    function loadScript(src, embedded = false) {
      return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        if (embedded) script.dataset.embedded = 'true';
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
    }

    let journeyLabels;
    let logisticsPresentation;
    let shippingContracts;
    let transportAsset;
    let stepsAsset;
    function loadShippingAssets(customs) {
      shippingContracts ||= Promise.all(['shipping-adapter', 'shipping-writer', 'shipping-boot'].map(name =>
        loadScript('/dashboards/v43/shipping/' + name + '.js', true)));
      const controls = customs
        ? (customsAsset ||= loadScript('/dashboards/v44/bridge/customs.js'))
        : (transportAsset ||= loadScript('/dashboards/v44/bridge/transport.js'));
      stepsAsset ||= loadScript('/dashboards/v44/bridge/shipment-steps.js');
      journeyLabels ||= loadScript('/dashboards/canonical/js/international-journey-panel.js');
      logisticsPresentation ||= loadScript('/dashboards/v44/bridge/logistics-presentation.js');
      return Promise.all([shippingContracts, controls, stepsAsset, journeyLabels, logisticsPresentation]);
    }

    let customsAsset;
    let custodyAsset;
    function projectCustody() {
      const root = main.querySelector('[data-v44-custody]');
      if (!root || root.dataset.mounted) return;
      root.dataset.mounted = 'true';
      main.querySelectorAll(':scope > .notice, :scope > .footer, [data-v44="A5"]').forEach(node => node.remove());
      suppressProfilePreview();

      const code = market;
      if (!codes.includes(code)) {
        root.textContent = 'Sélectionnez un marché pour consulter la garde.';
        return;
      }
      root.textContent = 'Lecture de la garde…';
      custodyAsset ||= loadScript('/dashboards/canonical/js/finance-accounting-workspace.js');
      custodyAsset.then(() => {
        if (!root.isConnected) return;
        return window.KomerceCanonicalFinanceAccountingWorkspace.mountCustodyActions({
          root, document, fetch, marketCode: code,
          confirm: window.confirm.bind(window), prompt: window.prompt.bind(window),
          recoveryOptions: { storage: window.localStorage, locks: navigator.locks, uuid: () => crypto.randomUUID() },
          onBusyChange: busy => {
            if (!root.isConnected) return;
            document.getElementById('market').disabled = busy;
            document.getElementById('nav').inert = busy;
            const tabs = main.querySelector('.tabs');
            if (tabs) tabs.inert = busy;
          },
        });
      }).catch(() => { if (root.isConnected) root.textContent = 'Garde indisponible ou accès refusé.'; });
    }

    function mountCandidateRegistry(root) {
      const labels = Object.freeze({
        all:'Tous les états',raw_imported:'Reçu brut',normalized:'Normalisé',scanned:'Contrôlé',
        test_ready:'Prêt pour test',watchlist:'Sous surveillance',imported_to_catalog:'Importé au Catalogue',
        quarantined:'En quarantaine',rejected:'Écarté',archived:'Archivé'
      });
      const node=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
      const toolbar=node('div');toolbar.className='v44-candidate-toolbar';
      const label=node('label','État '),select=node('select');select.setAttribute('aria-label','État du candidat');
      for(const [key,value] of Object.entries(labels)){const option=node('option',value);option.value=key;select.append(option);}
      label.append(select);toolbar.append(label);
      const status=node('p');status.setAttribute('role','status');
      const table=node('table');table.className='v44-business-table';table.dataset.v44SourcingRegistry='candidates';
      const columns=['Référence','Produit','Fournisseur','État','Produit Catalogue'];
      const head=node('thead'),hr=node('tr');for(const col of columns){const th=node('th',col);th.scope='col';hr.append(th);}head.append(hr);
      const body=node('tbody');table.append(head,body);
      const pager=node('div');pager.className='v44-candidate-toolbar';
      const prev=node('button','Précédent'),next=node('button','Suivant');prev.type=next.type='button';pager.append(prev,next);
      toolbar.append(status);root.replaceChildren(toolbar,table,pager);
      let offset=0,revision=0;
      async function load(){
        const n=++revision,state=select.value,requested=offset;
        status.textContent='Lecture serveur…';body.replaceChildren();prev.disabled=next.disabled=true;
        try{
          const q=new URLSearchParams({state,offset:String(requested)});
          const res=await fetch('/api/admin/workspaces/sourcing/candidate-registry?'+q,{credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json'}});
          if(!res.ok)throw Error('Lecture indisponible');
          const data=await res.json();
          if(!root.isConnected||n!==revision)return;
          if(data?.scope?.mode!=='global_sourcing'||data.state!==state||data.offset!==requested||data.limit!==50||
            typeof data.has_more!=='boolean'||!Array.isArray(data.candidates)||data.candidates.length>50||
            data.candidates.some(row=>!row||typeof row.candidate_ref!=='string'||(state!=='all'&&row.state!==state)))throw Error('Lecture incohérente');
          for(const row of data.candidates){
            const tr=node('tr'),values=[row.candidate_ref,row.product_name,row.supplier_name,
              Object.hasOwn(labels,row.state)&&row.state!=='all'?labels[row.state]:row.state?'État non reconnu ('+row.state+')':'Non disponible',row.product_ref];
            values.forEach((v,i)=>{const td=node('td',v??'Non disponible');td.dataset.label=columns[i];if(i===3&&row.state){td.title=row.state;const chip=node('span',v);chip.className='km-etat';chip.dataset.etat=({imported_to_catalog:'ok',quarantined:'alerte',rejected:'clos',archived:'clos',watchlist:'attente'})[row.state]||'cours';td.replaceChildren(chip);}tr.append(td);});body.append(tr);
          }
          status.textContent=data.candidates.length?'Lignes '+(requested+1)+'–'+(requested+data.candidates.length)+' · '+labels[state]:'Aucun candidat dans ce filtre.';
          prev.disabled=requested===0;next.disabled=!data.has_more;
        }catch(error){if(root.isConnected&&n===revision){body.replaceChildren();status.textContent='Lecture indisponible ou incohérente. Aucun résultat attesté.';prev.disabled=requested===0;}}
      }
      select.addEventListener('change',()=>{offset=0;void load();});
      prev.addEventListener('click',()=>{offset=Math.max(0,offset-50);void load();});
      next.addEventListener('click',()=>{offset+=50;void load();});
      void load();
    }
    // Importer et traiter les candidats sans quitter le poste : écran canonique et journal d'opérations existants.
    function mountSourcingIntake(root,registry){
      const details=document.createElement('details'),summary=document.createElement('summary'),warning=document.createElement('p'),recheck=document.createElement('button'),host=document.createElement('div');
      details.dataset.v44SourcingIntake='';summary.textContent='Importer et traiter des produits';
      warning.setAttribute('role','status');recheck.type='button';recheck.textContent='Relire la preuve serveur';recheck.hidden=true;
      details.append(summary,warning,recheck,host);root.prepend(details);
      let started=false;
      details.addEventListener('toggle',async()=>{
        if(!details.open||started)return;started=true;warning.textContent='Chargement…';
        try{
          if(!window.KomerceSourcingOperationTools)await loadScript('/dashboards/v43/sourcing/sourcing-tools.js');
          await loadScript('/dashboards/v44/bridge/offer-approval.js');
          if(!window.KomerceCanonicalUI)await loadScript('/dashboards/canonical/js/primitives.js');
          await loadScript('/dashboards/canonical/js/sourcing-workspace.js');
          const tools=window.KomerceSourcingOperationTools,fetcher=window.fetch.bind(window);
          const user=await window.V44QualifiedOfferApproval.authority(fetcher,tools);
          if(!root.isConnected)return;
          if(!user||!window.navigator?.locks)throw Error('Accès aux actions Sourcing indisponible.');
          const journal=tools.mutationJournal(window.localStorage);
          const notify=entry=>{
            warning.textContent=entry?'Une opération Sourcing reste à vérifier. Aucun nouvel envoi automatique.':'';
            recheck.hidden=!entry||entry.actor!==user.actor||entry.state!=='acknowledged';recheck.dataset.operationId=entry?.id||'';
          };
          const request=tools.scopedFetch(fetcher,location.origin,user,journal,window.navigator.locks,notify);
          recheck.addEventListener('click',async()=>{if(!await request.recheck(recheck.dataset.operationId))warning.textContent='La preuve exacte reste indisponible.';});
          await window.KomerceCanonicalSourcingWorkspace.mountIntake({root:host,document,ui:window.KomerceCanonicalUI,fetch:request,user,confirm:window.confirm.bind(window),
            // Même registre et mêmes contrôles que l'espace Fournisseurs.
            createSupplier:async name=>{
              const res=await request('/api/admin/workspaces/sourcing/suppliers',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,platform:'local'})});
              const body=await res.json().catch(()=>null);if(!res.ok)throw Error(body?.error||'Création du fournisseur refusée.');return {id:body.result.supplier_id,name:body.result.name};
            }});
          notify(journal.get());
        }catch(error){started=false;if(root.isConnected)warning.textContent=error.message||'Actions Sourcing indisponibles.';}
      });
    }
    function projectSourcing() {
      const root = main.querySelector('[data-v44-sourcing]');
      if (!root || root.dataset.mounted) return;
      root.dataset.mounted = 'true';
      main.querySelectorAll('.sl-root > p.muted, .sl-root > .heading button[onclick^="v44Open"], [data-v44]').forEach(element => element.remove());
      suppressProfilePreview();
      main.querySelectorAll('.sl-root .tabs button').forEach(tab=>{if(tab.textContent.trim()==='Portefeuille')tab.textContent='Fournisseurs';});
      // Keep the context outside the reader: async data rendering may replace
      // its contents. No additional reader, state or writer is introduced.
      const functionalSourcing=caps.role==='sourcing';
      if(functionalSourcing && activeMockEntry==='post' && sl.tab==='overview' && !sl.view)sl.tab='work';
      // The parent menu owns navigation for this role. Preserve other roles.
      if(functionalSourcing)main.querySelectorAll('.sl-root > .tabs, .sl-root > nav, .sl-root > .heading').forEach(node=>{if(!node.contains(root))node.remove();});
      const context = window.KomerceV44PostNavigation?.sourcingContext(sl.tab);
      if (context && !sl.view && !root.previousElementSibling?.hasAttribute('data-v44-sourcing-post')) {
        const panel = document.createElement('section');
        panel.dataset.v44SourcingPost = '';
        const name = document.createElement('strong');
        name.textContent = context[0];
        const description = document.createElement('span');
        description.textContent = context[1];
        panel.append(name, description);
        root.before(panel);
      }

      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      root.append(status);
      if(functionalSourcing && ['work','exceptions'].includes(sl.tab) && !sl.view){
        const body=document.createElement('div');
        const mountOffers=async (host,exceptionsOnly=false)=>{
          await loadScript('/dashboards/v44/bridge/offer-continuity.js');
          if(!exceptionsOnly){
            if(!window.KomerceSourcingOperationTools)await loadScript('/dashboards/v43/sourcing/sourcing-tools.js');
            await loadScript('/dashboards/v44/bridge/offer-approval.js');
          }
          if(host.isConnected)return window.V44QualifiedOfferContinuity.mount(host,{exceptionsOnly,readOnly:exceptionsOnly,postLayout:true});
        };
        const failure=host=>{if(host.isConnected)host.textContent='Lecture Sourcing indisponible ou accès refusé.';};
        if(sl.tab==='exceptions'){
          root.replaceChildren(body);
          void mountOffers(body,true).catch(()=>failure(body));
          return;
        }
        // Confirmer une offre se fait depuis l'espace Fournisseurs, sur la variante concernée.
        root.replaceChildren(body);
        void mountOffers(body).catch(()=>failure(body));
        return;
      }
      if (['overview', 'passages'].includes(sl.tab) && !sl.view) {
        const frame = document.createElement('iframe');
        frame.title = sl.tab === 'overview' ? 'Suivi du sourcing' : 'Passages du sourcing';
        frame.className = 'integrated-frame';
        frame.src = '/dashboards/v43/sourcing/index.html?v44_tab=' + sl.tab;
        root.replaceChildren(frame);
        return;
      }
      if (['candidates', 'portfolio'].includes(sl.tab) && !sl.view) {
        if(sl.tab === 'candidates'){
          const registry=document.createElement('div');root.replaceChildren(registry);mountCandidateRegistry(registry);
          if(['admin','sourcing'].includes(caps.role)&&caps.sourcingWrite===true&&destinations.includes('sourcing'))mountSourcingIntake(root,registry);
          return;
        }
        // Espace Fournisseurs : registre unique `suppliers`, lecture seule sans autorité d'écriture.
        status.textContent='Chargement des fournisseurs…';
        void (async()=>{
          const {request,user,host}=await sourcingTransport(root);
          await loadScript('/dashboards/v44/bridge/human-supplier-qualification.js');
          await loadScript('/dashboards/v44/bridge/suppliers-cockpit.js');
          if(!root.isConnected)return;
          status.remove();
          const watch=document.createElement('details'),watchTitle=document.createElement('summary');
          watchTitle.textContent='Surveillance de toutes les offres';watch.append(watchTitle);watch.hidden=true;
          await window.V44SuppliersCockpit.mount(host,{request,actor:user?.actor,isAdmin:caps.role==='admin',onView:view=>{watch.hidden=functionalSourcing||view!=='list';}});
          // Surveillance centrale des offres, conservée sous la liste pour la Direction.
          if(!functionalSourcing&&root.isConnected){
            root.append(watch);
            await loadScript('/dashboards/v44/bridge/offer-continuity.js');
            if(root.isConnected)await window.V44QualifiedOfferContinuity.mount(watch);
          }
        })().catch(()=>{if(root.isConnected){status.textContent='Fournisseurs indisponibles ou accès refusé.';if(!status.isConnected)root.append(status);}});
        return;
      }
      if (sl.tab !== 'sources' || sl.view) {
        status.textContent = pending;
        return;
      }

      // PR #5581 avait raccordé une consultation seule : les gestes reviennent par le même
      // transport vérifié (acteur, verrou, relecture) que le reste du poste Sourcing.
      status.textContent = 'Chargement des sources…';
      void (async()=>{
        const {request,user,host}=await sourcingTransport(root);
        await loadScript('/dashboards/v44/bridge/sourcing-sources.js');
        if(!root.isConnected)return;
        status.remove();
        await window.V44SourcingSources.mount(host,{request,canWrite:Boolean(user),isAdmin:caps.role==='admin'});
      })().catch(() => {
        if (root.isConnected) { status.textContent = 'Sources indisponibles ou accès refusé.'; if(!status.isConnected)root.append(status); }
      });
    }

    // Transport commun aux espaces Sources et Fournisseurs. Sans autorité relue, il ne sait que lire.
    async function sourcingTransport(root){
      const warning=document.createElement('p'),recheck=document.createElement('button'),host=document.createElement('div');
      warning.setAttribute('role','status');warning.hidden=true;recheck.type='button';recheck.hidden=true;
      root.append(warning,recheck,host);
      if(!window.KomerceSourcingOperationTools)await loadScript('/dashboards/v43/sourcing/sourcing-tools.js');
      await loadScript('/dashboards/v44/bridge/offer-approval.js');
      const tools=window.KomerceSourcingOperationTools,fetcher=window.fetch.bind(window);
      const canWrite=['admin','sourcing'].includes(caps.role)&&caps.sourcingWrite===true && destinations.includes('sourcing') && Boolean(window.navigator?.locks);
      const user=canWrite?await window.V44QualifiedOfferApproval.authority(fetcher,tools).catch(()=>null):null;
      if(!user)return {request:(url,options)=>fetcher(url,{...options,credentials:'same-origin',cache:'no-store'}),user:null,host};
      const journal=tools.mutationJournal(window.localStorage);let request=null;
      const notify=entry=>{
        const release=Boolean(entry&&request?.canRelease(entry)),proof=Boolean(entry)&&entry.actor===user.actor&&entry.state==='acknowledged';
        warning.hidden=!entry;
        warning.textContent=!entry?'':release?'Le dernier geste sur '+entry.target+' a été refusé par le serveur. Vérifiez l’état affiché, puis libérez le poste.'
          :'Une opération Sourcing reste à vérifier'+(entry.target?' · '+entry.target:'')+'. Aucun nouvel envoi automatique.';
        recheck.hidden=!release&&!proof;recheck.textContent=release?'J’ai vérifié, libérer le poste':'Relire la preuve serveur';
        recheck.dataset.operationId=entry?.id||'';recheck.dataset.release=String(release);
      };
      request=tools.scopedFetch(fetcher,location.origin,user,journal,window.navigator.locks,notify);
      recheck.addEventListener('click',async()=>{
        const id=recheck.dataset.operationId;
        if(!await (recheck.dataset.release==='true'?request.release(id):request.recheck(id)))warning.textContent='La preuve exacte reste indisponible.';
      });
      notify(journal.get());
      return {request,user,host};
    }

    const workspacesByPage = new Map();
    const workspaceFrame = () => workspacesByPage.get(page)?.frame;
    let orderContext;
    let communicationsContext;

    function sendWorkspaceContext() {
      const module = activeWorkspace();
      const receiver = workspaceFrame()?.contentWindow;
      if (!module || !receiver) return;
      const selectOptions = id => {
        const select = document.getElementById(id);
        return { value: select.value, options: [...select.options].map(({ value, text }) => ({ value, text })) };
      };
      if (module.context === 'hub') {
        // Existing consultation reader contract. Scope is presentation only;
        // the reader independently validates it against the server board.
        receiver.postMessage({ type: 'km-v43-market', market }, location.origin);
      } else if (module.context === 'compact') {
        receiver.postMessage({
          type: 'km-v43-compact-context', market: module.localScope ? null : selectOptions('market'),
          period: module.period ? selectOptions('period') : null, back: '',
          shellOwnsContext: page === 'pilot',
        }, location.origin);
      } else if (module.context) {
        const context = page === 'orders' ? orderContext : page === 'communications' ? communicationsContext : undefined;
        receiver.postMessage({ type: 'km-v43-' + module.context + '-market', market, ...context }, location.origin);
      }
    }

    window.addEventListener('message', event => {
      const message = event.data;
      if (event.origin !== location.origin || !message || !activeWorkspace() ||
          event.source !== workspaceFrame()?.contentWindow || !workspaceFrame()?.isConnected) return;
      const ready = ['compact', 'records', 'stock', 'catalog', 'b5', 'hub']
        .some(context => message.type === 'km-v43-' + context + '-ready');
      if (ready) { sendWorkspaceContext(); return; }
      if (message.type === 'km-v43-action-market' && page === 'action') {
        const requested = message.market;
        if (typeof requested === 'string' && (codes.includes(requested) || requested === 'ALL' && caps.role === 'admin') &&
            (caps.central === true || (caps.role === 'market_operator' && caps.markets?.some(row =>
              row.market_code === requested && row.capabilities?.includes('dashboard.market.read'))))) {
          market = requested;
          document.getElementById('market').value = requested;
          const cached = workspacesByPage.get(page);
          if(cached)cached.actionScope=requested;
        }
        return;
      }
      if ((page==='ops'&&message.type==='km-v43-ops-market')||(page==='cash'&&message.type==='km-v43-finance-market')) {
        const requested=message.market;
        const entry=caps.markets?.find(row=>row.market_code===requested);
        const permitted=caps.central===true||
          caps.role==='market_operator'&&entry?.capabilities?.includes(page==='ops'?'operations.read':'finance.read')||
          page==='cash'&&(caps.role==='agent_relais'&&caps.relay?.market_code===requested||
            caps.role==='finance'&&caps.financeMarkets?.includes(requested));
        if(typeof requested==='string'&&permitted&&(codes.includes(requested)||requested==='ALL'&&caps.role==='admin'&&caps.central===true)){
          market=requested;
          document.getElementById('market').value=requested;
          const cached=workspacesByPage.get(page);
          if(cached)cached.actionScope=requested;
        }
        return;
      }
      if (message.type === 'km-v44-atelier-market' && activeWorkspace()?.pricingAtelier &&
          ['market_operator','admin'].includes(caps.role)) {
        const requested = message.market;
        const select = document.getElementById('market');
        const allowed = requested === 'ALL' ? caps.role === 'admin' : codes.includes(requested) &&
          (caps.role === 'admin' || caps.markets?.some(row => row.market_code === requested && row.capabilities?.includes('pricing.read')));
        if (allowed && select && [...select.options].some(option => option.value === requested && !option.disabled)) {
          market = requested;
          select.value = requested;
        }
        return;
      }

      if (message.type === 'km-v43-compact-action' && ['market', 'period'].includes(message.action)) {
        const select = document.getElementById(message.action);
        if (select.hidden || ![...select.options].some(option => option.value === message.value && !option.disabled)) return;
        select.value = message.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (message.type === 'km-v43-navigate' && canNavigate(message.page)) changePage(message.page);
      const fromClientContext = ['clients','communications'].includes(page) && destinations.includes(page) &&
        (caps.central === true || (caps.role === 'market_operator' && caps.markets?.some(entry =>
          entry.market_code === message.orderMarket && ['client.read','dashboard.market.read','operations.read'].every(key => entry.capabilities?.includes(key)))));
      const fromOperationalContext = ['ops','cash','relay'].includes(page) && destinations.includes(page) &&
        (caps.central===true || (caps.role==='market_operator' && caps.markets?.some(entry =>
          entry.market_code===message.orderMarket &&
          ['dashboard.market.read','operations.read',...(page==='cash'?['finance.read']:[])].every(key=>entry.capabilities?.includes(key)))));
      if ((page === 'action' || fromClientContext || fromOperationalContext) && (market === 'ALL' || market === message.orderMarket) &&
          message.type === 'km-v43-order-open' && destinations.includes('orders') &&
          typeof message.reference === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(message.reference) &&
          codes.includes(message.orderMarket) && (caps.central === true || caps.markets?.some(entry =>
            entry.market_code === message.orderMarket && entry.capabilities?.includes('operations.read')))) {
        orderContext = { reference: message.reference, orderMarket: message.orderMarket };
        market = message.orderMarket;
        changePage('orders');
      }
      // Consume a contextual opening once the authorized reader accepted it.
      // Subsequent ready/load messages must not reopen an old record.
      if (page === 'orders' && message.type === 'km-v43-order-context-accepted' &&
          orderContext?.reference === message.reference && orderContext?.orderMarket === message.orderMarket) {
        orderContext = undefined;
        return;
      }
      if (message.type === 'km-v43-record-communications' && destinations.includes('communications')) {
        const { orderReference, clientId } = message;
        if (page === 'orders' && typeof orderReference === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(orderReference)) {
          communicationsContext = { orderReference };
        } else if (page === 'clients' && typeof clientId === 'string' &&
                   /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(clientId)) {
          communicationsContext = { clientId };
        } else return;
        changePage('communications');
      }
    });

    // A reader with a local scope owns its displayed market and period.
    // The frozen shell may still hold the previous navigation context; do
    // not present it as if it were the active reader's data authority.
    function projectWorkspaceControls(heading, config, controls, scopeText, periodText) {
      const local = config.localScope === true;
      const single = controls.market.options.length <= 1;
      controls.market.hidden = local || single;
      controls.marketLabel.hidden = local || !single;
      controls.period.hidden = !config.period;
      if (!heading || (!local && page !== 'pilot')) return;
      const contextLabels = new Set([scopeText, periodText, 'Maintenant']);
      for (const pill of heading.querySelectorAll(':scope > span.pill')) {
        if (contextLabels.has(pill.textContent.trim()) &&
            !pill.querySelector('button,a[href],input,select,textarea,[role=button]')) pill.remove();
      }
    }

    function projectWorkspace(config) {
      if (main.querySelector('[data-v44-workspace]')) return;
      const heading = main.querySelector('.heading');
      let previous = workspacesByPage.get(page);
      const host = document.createElement('section');
      host.dataset.v44Workspace = page;
      let atelierUrl = null;
      const actionScope = ['action','ops','cash','relay'].includes(page)&&!(page==='cash'&&caps.role==='finance'&&!caps.financeMarkets?.length)?market:null;
      if(actionScope&&previous?.actionScope!==actionScope)previous=null;
      if (config.pricingAtelier) {
        const target = window.KomerceV44PostNavigation?.marketAtelierUrl(caps.role,destinations,caps,market);
        const url = target ? new URL(target,location.origin) : null;
        if (!url || (market !== 'ALL' && url.searchParams.get('market') !== market)) {
          const status = document.createElement('p');
          status.setAttribute('role','status');
          status.textContent = 'Atelier économique indisponible sur ce marché.';
          host.append(status);
          main.replaceChildren(...(heading ? [heading] : []), host);
          return;
        }
        url.searchParams.set('v44_embed','1');
        atelierUrl = url.pathname + url.search;
        if (previous?.atelierUrl !== atelierUrl) previous = null;
      }
      const frame = previous?.frame || document.createElement('iframe');
      if (!previous) {
        frame.title = kmNavLabel(page);
        frame.className = 'integrated-frame';
        frame.src = atelierUrl || '/dashboards/v43/' + config.directory + '/index.html' + (page === 'hub' && config.context === 'hub'
          ? '?v44_scope=' + encodeURIComponent(market)
          : actionScope ? '?v44_shell=1&v44_scope=' + encodeURIComponent(actionScope)
          : page === 'orders' ? '?v44_records=1' : ['pilot','commerce','cash','ops','action','catalog'].includes(page) ? '?v44_shell=1' : '');
        frame.addEventListener('load', sendWorkspaceContext);
        workspacesByPage.set(page, { frame, atelierUrl, actionScope });
      }
      // Move only the verified workspace into the shell. Remove the frozen
      // demonstration payload and retain the V44 heading and role navigation.
      host.append(frame);
      main.replaceChildren(...(heading ? [heading] : []), host);
      // Fournisseurs locaux du responsable : même registre que la Direction, borné par le serveur à son pays.
      const supplierMarket = page === 'stock' && caps.role === 'market_operator'
        ? caps.markets?.find(row => (market === 'ALL' || row.market_code === market) && row.capabilities?.includes('local_offer.manage'))?.market_code : null;
      if (supplierMarket) {
        const suppliersPane = document.createElement('div'), suppliersHost = document.createElement('div');
        suppliersPane.append(suppliersHost);
        suppliersHost.dataset.v44MarketSuppliers = supplierMarket;
        // Deux registres du même métier : deux onglets, jamais deux écrans empilés.
        const registers = document.createElement('nav');
        registers.className = 'tabs';
        registers.dataset.v44StockRegisters = '';
        registers.setAttribute('aria-label', 'Stock et fournisseurs');
        const showRegister = suppliers => {
          host.hidden = suppliers;
          suppliersPane.hidden = !suppliers;
          for (const button of registers.children) button.setAttribute('aria-pressed', String((button.dataset.geste === 'stock.onglet.fournisseurs') === suppliers));
        };
        for (const [geste, label] of [['stock.onglet.stock', 'Stock local'], ['stock.onglet.fournisseurs', 'Fournisseurs locaux']]) {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.geste = geste;
          button.textContent = label;
          button.addEventListener('click', () => showRegister(geste === 'stock.onglet.fournisseurs'));
          registers.append(button);
        }
        host.before(registers, suppliersPane);
        showRegister(false);
        loadScript('/dashboards/v44/bridge/suppliers-cockpit.js')
          .then(() => { if (suppliersHost.isConnected) return window.V44SuppliersCockpit.mount(suppliersHost, { market: supplierMarket, actor: 'market', request: (url, options) => window.fetch(url, { ...options, credentials: 'same-origin', cache: 'no-store' }) }); })
          .catch(() => { suppliersHost.textContent = 'Fournisseurs indisponibles ou accès refusé.'; });
      }
      const sellingMarket = page === 'catalog' && caps.role === 'market_operator'
        ? caps.markets?.find(row => (market === 'ALL' || row.market_code === market) && row.capabilities?.includes('pricing.decide'))?.market_code : null;
      if (page === 'hub' && caps.role === 'agent_hub') {
        const hubSheetHost = document.createElement('div'); host.before(hubSheetHost);
        loadScript('/dashboards/v44/bridge/to-validate.js').then(()=>window.V44ToValidate.mountHub(hubSheetHost)).then(ok=>{if(!ok)hubSheetHost.remove();}).catch(()=>hubSheetHost.remove());
      }
      if (page === 'catalog' && (caps.role === 'admin' || sellingMarket)) {
        // L'Atelier d'abord ; le Catalogue complet reste à un clic. Sans autorité Catalogue, l'écran historique s'affiche seul.
        const validateHost = document.createElement('div');
        delete frame.__v44OpenCatalogueProduct;
        host.before(validateHost);
        const showCatalogue = visible => { host.hidden = !visible; };
        loadScript('/dashboards/v44/bridge/to-validate.js')
          .then(() => !validateHost.isConnected ? true : sellingMarket ? window.V44ToValidate.mountMarket(validateHost, { market: sellingMarket, start: 'board', onCatalogue: showCatalogue }) : window.V44ToValidate.mount(validateHost, { start: 'board', onCatalogue: showCatalogue, onRegistryReady: open => { if (validateHost.isConnected && caps.role === 'admin') frame.__v44OpenCatalogueProduct = (ref, callbacks) => page === 'catalog' && caps.role === 'admin' && workspaceFrame() === frame && frame.isConnected && validateHost.isConnected && !host.hidden && open(ref, callbacks); } }))
          .then(ready => { if (!ready) { validateHost.remove(); showCatalogue(true); } })
          .catch(error => {
            // Une vraie panne se voit : le registre reste utilisable, la cause est affichée et journalisée.
            console.error('[Fiche produit]', error);
            const alert = document.createElement('p'); alert.setAttribute('role', 'alert'); alert.className = 'v44-sheet-failure';
            alert.textContent = 'La fiche produit n’a pas démarré (' + (error?.message || 'erreur inconnue') + '). Rechargez la page ; le registre reste disponible.';
            validateHost.replaceWith(alert); showCatalogue(true);
          });
      }
      if (page === 'users' && caps.role === 'admin') {
        // Accès global (5 domaines) : action admin sous la liste des identités (liste de choix, motif, relecture serveur).
        const accessHost = document.createElement('div');
        main.append(accessHost);
        const onSheet = event => { if (accessHost.isConnected) { accessHost.hidden = event.detail?.open === true; host.toggleAttribute('data-v44-user-sheet', accessHost.hidden); } else window.removeEventListener('km-v44-user-sheet', onSheet); };
        window.addEventListener('km-v44-user-sheet', onSheet);
        loadScript('/dashboards/v44/bridge/global-access-admin.js')
          .then(() => { if (accessHost.isConnected) return window.V44GlobalAccessAdmin.mount(accessHost); })
          .catch(() => { accessHost.textContent = 'Accès Sourcing indisponible.'; });
      }
      suppressProfilePreview();
      projectWorkspaceControls(heading, config, {
        market: document.getElementById('market'),
        marketLabel: document.getElementById('market-label'),
        period: document.getElementById('period'),
      }, scopeName(), period);
      if (config.pricingAtelier || config.ownTitle || (page==='pilot'&&['admin','market_operator'].includes(caps.role))) heading?.remove(); // the verified reader supplies its contextual title and scope
      if (page !== 'orders') orderContext = undefined;
      if (page !== 'communications') communicationsContext = undefined;
      sendWorkspaceContext();
    }

    // Le titre de l'écran reprend le mot du menu.
    const SCREEN_TITLES={commerce:['Commerce','Ventes'],sourcing:['Sourcing Live','Sourcing & import'],relay:['Comptoir Relais',['admin','market_operator'].includes(caps.role)?'Relais':'Comptoir Relais']};
    function alignTitle() {
      const [native,label]=SCREEN_TITLES[page]||[],title=label&&main.querySelector('.heading h1');
      if(title&&title.textContent===native&&native!==label)title.textContent=label;
    }
    function syncDashboardEntry() {
      if (hubHandover || location.hash === '#cash') return;
      // Finance and Relay own their reader scope, but a document reload must
      // retain the authorized shell entry intent instead of falling back to
      // the first available market. Do not persist a record or special flow.
      const indexPages = ['pilot','commerce','ops','orders','clients','action','cash','relay'];
      if (!record && indexPages.includes(page) && destinations.includes(page)) {
        const target = new URLSearchParams({ page, market, period: String(parseInt(period, 10)) });
        const hash = '#' + target.toString();
        if (location.hash !== hash) history.replaceState(history.state, '', location.pathname + location.search + hash);
      } else if (new URLSearchParams(location.hash.slice(1)).has('page')) {
        history.replaceState(history.state, '', location.pathname + location.search);
      }
    }

    let hubTab = null;
    function projectHubDesk() {
      if (main.querySelector('[data-v44-hub-desk]')) return;
      const host = document.createElement('section');
      host.dataset.v44HubDesk = '';
      main.replaceChildren(host);
      const openTab = hubTab; hubTab = null;
      const openOrder = destinations.includes('orders') && typeof changePage === 'function'
        ? order => { orderContext = { reference: order.reference, orderMarket: order.market }; market = order.market; changePage('orders'); } : null;
      loadScript('/dashboards/v44/bridge/hub-desk.js')
        .then(() => host.isConnected && window.V44HubDesk.mount(host, { market, role: caps.role, openTab, openOrder, loadScript: src => loadScript(src) }))
        .catch(() => { host.textContent = 'Hub indisponible. Rechargez la page.'; });
    }

    // Signalements sur commande : même panneau au Relais, au Hub et chez les Clients, au-dessus de l'écran.
    let reportsHost = null, reportsKey = '';
    function syncOrderReports() {
      const shown = ['relay','hub','clients'].includes(page) && !record && ['admin','market_operator','agent_relais','agent_hub'].includes(caps.role);
      const key = shown ? page + ':' + market : '';
      if (key === reportsKey && (!shown || reportsHost?.isConnected)) return;
      reportsKey = key; reportsHost?.remove(); reportsHost = null;
      if (!shown) return;
      const host = reportsHost = document.createElement('section');
      host.hidden = true; host.dataset.v44OrderReports = '';
      main.before(host);
      loadScript('/dashboards/v44/bridge/order-reports.js')
        .then(() => { if (host.isConnected) window.V44OrderReportsPanel = window.V44OrderReports.mount(host, { market: /^[A-Z]{2}$/.test(market) ? market : null }); })
        .catch(() => { /* panneau absent : l'écran reste utilisable */ });
    }

    function projectSessionData() {
      syncDashboardEntry();
      alignTitle();
      syncOrderReports();
      if (hubDesk()) {
        projectHubDesk();
        suppressProfilePreview();
        return;
      }
      const workspace = activeWorkspace();
      if (workspace) {
        projectWorkspace(workspace);
        return;
      }
      if (page === 'sourcing' && !record && destinations.includes('sourcing') && ['admin', 'sourcing'].includes(caps.role)) {
        projectSourcing();
        return;
      }
      if (page === 'relay') stage.querySelector('[data-v44="A5"]')?.remove();
      if (page === 'cash' && tab === 'Garde cash' && !record && destinations.includes('cash')) {
        projectCustody();
        return;
      }
      // Responsable de marché : uniquement l'onglet En douane, sur un marché où il détient la supervision ou le dédouanement.
      const customsSupervisor = delegatedCustoms && tab === 'En douane' && customsMarkets.includes(market);
      if (page !== 'shipping' || record || (!['admin', 'agent_hub', 'agent_transitaire'].includes(caps.role) && !delegatedCustoms)) {
        suppressUnavailableData();
        return;
      }

      // Keep the native heading and tabs. Replace the demonstration panel contents.
      const nativePanel = main.querySelector('.tabs + .panel');
      if (!nativePanel || nativePanel.dataset.v44ShippingMounted) return;
      nativePanel.dataset.v44ShippingMounted = 'true';
      if (['admin','agent_transitaire'].includes(caps.role)||delegatedCustoms) {
        nativePanel.previousElementSibling.hidden=true;
        nativePanel.previousElementSibling.style.setProperty('display','none','important');
      }
      if (delegatedCustoms) {
        const tabs = nativePanel.previousElementSibling;
        for (const control of tabs?.querySelectorAll('button') || []) {
          if (control.textContent.trim() !== 'En douane') control.remove();
        }
      }
      main.querySelectorAll(':scope > p.muted, :scope > .notice, :scope > .footer, :scope > .integrated-launch').forEach(element => element.remove());
      for (const element of [...nativePanel.children]) {
        if (element.tagName !== 'H2') element.remove();
      }
      suppressProfilePreview();

      const reference = hubHandover && market === requestedMarket ? requestedShipment : undefined;
      if (caps.role === 'agent_hub' && !reference) {
        suppressUnavailableData();
        return;
      }
      const customs = !reference&&(delegatedCustoms||caps.role==='admin'&&shippingStation==='customs');
      // The visible title describes the mounted reader, never the frozen mock's
      // unrelated tab title (e.g. cost entry while displaying transport).
      const shippingHeading = nativePanel.querySelector(':scope > h2');
      const station=customs?'customs':reference?'handover':'transport';
      nativePanel.dataset.v44ShippingStation=station;
      const outerTitle=main.querySelector(':scope > .heading h1');
      if(outerTitle)outerTitle.textContent=customs?(clearsCustoms(market)?'Douane & logistique locale':'Retenues douanières'):'Expéditions internationales';
      if(shippingHeading && (caps.role==='agent_transitaire'||customs))shippingHeading.hidden=true;
      if (shippingHeading) shippingHeading.textContent = customs
        ? (clearsCustoms(market) ? 'Douane & logistique locale' : 'Retenues douanières')
        : (reference ? 'Expédition · dossier international' : caps.role === 'agent_transitaire'
          ? 'Poste transitaire' : 'Dossiers internationaux');
      if (market === 'ALL' || !codes.includes(market) || (delegatedCustoms && !customsSupervisor)) {
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        status.textContent = delegatedCustoms ? 'Sélectionnez un marché où vous disposez de la supervision douane.' :
          'Choisissez un marché.';
        nativePanel.append(status);
        // Vue Groupe : le choix du marché se fait ici, sans aller chercher le sélecteur du haut.
        const selector = document.getElementById('market');
        const choices = document.createElement('div');
        choices.className = 'km-rubrics';
        for (const code of (delegatedCustoms ? customsMarkets : codes)) {
          if (![...(selector?.options || [])].some(option => option.value === code)) continue;
          const choice = document.createElement('button');
          choice.type = 'button';
          choice.textContent = selector.querySelector('option[value="' + code + '"]').textContent.trim();
          choice.addEventListener('click', () => { selector.value = code; selector.dispatchEvent(new Event('change', { bubbles: true })); });
          choices.append(choice);
        }
        if (choices.childElementCount) nativePanel.append(choices);
        return;
      }
      const panelKey = market+':'+station+(reference?':'+reference:'');
      if (!shippingPanels.has(panelKey)) {
        const root = document.createElement('div');
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        status.textContent = 'Chargement des expéditions…';
        root.append(status);
        const code = market;
        root.dataset.v44TransactionForms = '';
        root.dataset.v44ShippingReader=station;
        shippingPanels.set(panelKey, root);
        loadShippingAssets(customs)
          .then(() => window.V43ShippingBoot.mount({
            main: root, market: code, embedded: true, reference, transportPost:!customs&&!reference&&['admin','agent_transitaire'].includes(caps.role),customsPost:customs&&clearsCustoms(code),
            renderEmbedded: customs ? window.KomerceV44Customs : (state,presentation) => window.KomerceV44Transport(state, reference,presentation,{localInCustoms:caps.role==='admin'&&!reference}),
          }))
          .catch(() => { status.textContent = 'Poste Expéditions indisponible.'; });
      }
      nativePanel.append(shippingPanels.get(panelKey));
    }

    render();
    projectSessionData();
    new MutationObserver(projectSessionData).observe(main, { childList: true });
    const postBinding=new MutationObserver(bindPostView);
    postBinding.observe(main,{childList:true,subtree:true});
    postBinding.observe(document.getElementById('integrated-host'),{childList:true,subtree:true});
    document.addEventListener('load',event=>{if(event.target?.tagName==='IFRAME')bindPostView();},true);
    bindPostView();
    // Mobile is a presentation adapter; its failure leaves the authorized desktop navigation available.
    loadScript('/dashboards/v44/bridge/mobile.js').then(() => window.KomerceV44Mobile({
      groups: kmNavGroups, destinations, actor: caps.role,
      home,
      current: () => page, label: kmNavLabel, navigate: key => changePage(key),
      shippingStation:()=>shippingStation,openShipping:openShippingStation,
    })).catch(() => { /* Preserve the original authorized navigation. */ });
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
