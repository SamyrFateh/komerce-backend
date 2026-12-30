/**
 * @komerce-arch
 * @role          canonical-admin-entrypoint
 * @domain        admin-dashboard
 * @layer         ui-entrypoint
 * @criticality   medium
 * @inputs        user_session, server_resolved_admin_context, url_path, requested_market_view
 * @outputs       canonical_admin_boot_state, canonical_market_selection
 * @depends       canonical admin-context, pilotage, commerce, operations, finance, operations-workspace, shipping-customs-workspace, catalog-workspace, finance-accounting-workspace, sourcing-workspace, purchasing-workspace, pricing-workspace, action-center, order-360, client-index, client-360, product-360, supplier-360, demo-order-flow
 * @used-by       /admin, /admin/pilotage, /admin/commerce, /admin/operations, /admin/finance, /admin/workspaces/operations, /admin/workspaces/shipping-customs, /admin/workspaces/catalog, /admin/workspaces/accounting, /admin/workspaces/sourcing, /admin/workspaces/purchasing, /admin/workspaces/pricing, /admin/action-center, /admin/orders/:reference, /admin/clients, /admin/clients/:phone, /admin/products/:productRef, /admin/demo, /admin-next aliases
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      canonical_admin_no_legacy_imports, server_market_scope_is_authority
 * @impact-areas  admin-dashboard, market-authorization
 * @version       2026-08
 */

'use strict';

(function (global) {
  'use strict';

  const ALLOWED_ROLES = new Set(['admin', 'market_operator', 'finance', 'sourcing', 'agent_hub', 'agent_relais', 'agent_transitaire', 'support']);
  const SURFACES = Object.freeze({
    PILOTAGE: 'pilotage',
    COMMERCE: 'commerce',
    ORDERS: 'orders',
    OPERATIONS: 'operations',
    FINANCE: 'finance',
    OPERATIONS_WORKSPACE: 'operations-workspace',
    SHIPPING_CUSTOMS_WORKSPACE: 'shipping-customs-workspace',
    CATALOG_WORKSPACE: 'catalog-workspace',
    ACCOUNTING_WORKSPACE: 'accounting-workspace',
    SOURCING_WORKSPACE: 'sourcing-workspace',
    PURCHASING_WORKSPACE: 'purchasing-workspace',
    IMPORT_RUNTIME: 'import-runtime',
    HUB_LIVE: 'hub-live',
    HUB_WORKSTATION: 'hub-workstation',
    HUB_V42: 'hub-v42',
    RELAIS_LIVE: 'relais-live',
    PRICING_WORKSPACE: 'pricing-workspace',
    ACTION_CENTER: 'action-center',
    ORDER_360: 'order-360',
    CLIENT_INDEX: 'client-index',
    CLIENT_360: 'client-360',
    PRODUCT_360: 'product-360',
    SUPPLIER_360: 'supplier-360',
    DEMO: 'demo',
    SETTINGS: 'settings',
    PROVIDERS_ADMIN: 'providers-admin',
    USERS_ADMIN: 'users-admin',
  });

  // Encadré « À quoi sert cet écran ? » — mots simples, une seule source.
  // Texte volontairement court et sans jargon ; uniquement ce qui est vérifié dans le code.
  // Une surface absente de cette table n'affiche pas d'encadré (pas de texte inventé).
  const SCREEN_PURPOSE = Object.freeze({
    [SURFACES.PILOTAGE]: 'Cet écran montre en un coup d’œil si l’activité va bien : ventes encaissées, commandes en cours, alertes. Il indique aussi quoi regarder en premier.',
    [SURFACES.ORDERS]: 'Cet écran liste les commandes qui attendent une action : paiement à confirmer, colis à créer, commandes à suivre ou bloquées.',
    [SURFACES.COMMERCE]: 'Cet écran montre ce qui se vend, combien ça rapporte, et à quelle étape des commandes se perdent.',
    [SURFACES.OPERATIONS]: 'Cet écran suit les commandes en route : celles qui avancent, celles qui sont en retard et celles qui sont bloquées.',
    [SURFACES.FINANCE]: 'Cet écran montre où en est l’argent : ce qui est encaissé, ce que ça a coûté et ce qu’il reste en marge. Un chiffre « estimé » n’est pas un chiffre « réel ».',
    [SURFACES.OPERATIONS_WORKSPACE]: 'Le travail du Hub et des Relais : les colis à recevoir, à préparer et à remettre aux clients.',
    [SURFACES.SHIPPING_CUSTOMS_WORKSPACE]: 'Le suivi des envois et de la douane : quels colis voyagent et lesquels attendent d’être dédouanés.',
    [SURFACES.CATALOG_WORKSPACE]: 'Ici, on choisit les produits qui entrent au catalogue et ceux à corriger. Un produit sans prix reste en brouillon : les clients ne le voient pas.',
    [SURFACES.ACCOUNTING_WORKSPACE]: 'Le suivi de l’argent liquide et des paiements : ce qui est encaissé, ce qui est déposé, et ce qu’il reste à vérifier.',
    [SURFACES.SOURCING_WORKSPACE]: 'Ici, on choisit parmi les produits trouvés chez les fournisseurs ceux à envoyer au catalogue.',
    [SURFACES.PURCHASING_WORKSPACE]: 'Les achats faits aux fournisseurs : ce qui est commandé, payé et expédié.',
    [SURFACES.IMPORT_RUNTIME]: 'Le suivi en direct des produits qui arrivent des fournisseurs : où en est chaque lot et ce qui le bloque.',
    [SURFACES.HUB_LIVE]: 'L’écran de travail du Hub, en direct : les colis attendus, reçus et à traiter.',
    [SURFACES.HUB_V42]: 'Pilote : la maquette V42 du poste Hub, alimentée par les lectures du serveur.',
    [SURFACES.HUB_WORKSTATION]: 'Le Hub comporte deux branches reliées par un dossier unique : administration des achats et opérations physiques.',
    [SURFACES.RELAIS_LIVE]: 'L’écran de travail du Relais, en direct : les colis arrivés et ceux à remettre aux clients.',
    [SURFACES.PRICING_WORKSPACE]: 'Ici, on fixe les prix de vente. Un bon prix couvre ce que le produit coûte et laisse une marge. Tant qu’un coût réel n’existe pas, on utilise un coût estimé, indiqué comme tel.',
    [SURFACES.ACTION_CENTER]: 'La liste de ce qui demande une action maintenant. Chaque ligne dit qui doit agir et pourquoi.',
    [SURFACES.ORDER_360]: 'Tout sur une commande au même endroit : le client, le paiement, le colis et les étapes déjà faites.',
    [SURFACES.CLIENT_INDEX]: 'La liste des clients, pour retrouver quelqu’un vite et ouvrir sa fiche.',
    [SURFACES.CLIENT_360]: 'La fiche d’un client : ses commandes et son historique.',
    [SURFACES.USERS_ADMIN]: 'Qui a accès à Komerce, et avec quel rôle.',
  });

  // Ancre : uniquement là où la mise en page est connue et testée (canon de layout).
  //  - dashboards à hiérarchie : bloc « attention » (le CSS lui donne `order: 25`, entre attention et primary) ;
  //  - Action Center : bande de métriques.
  // Ailleurs : pas d'encadré, plutôt que de risquer de décaler le hero (la topbar est superposée au hero).
  function purposeAnchor(root) {
    if (!root || typeof root.querySelector !== 'function') return null;
    const attention = root.querySelector('[data-dashboard-role="attention"]');
    const holder = attention && attention.parentNode;
    if (holder && typeof holder.getAttribute === 'function' && holder.getAttribute('data-dashboard-hierarchy')) return attention;
    return root.querySelector('.kmc-action-center > .kmc-metric-strip');
  }

  function mountPurposeBox(root, surface) {
    const text = SCREEN_PURPOSE[surface];
    const anchor = text ? purposeAnchor(root) : null;
    const doc = root && root.ownerDocument;
    if (!anchor || !doc || typeof doc.createElement !== 'function' || !anchor.parentNode
      || typeof anchor.parentNode.insertBefore !== 'function') return null;
    if (typeof root.querySelectorAll === 'function') {
      root.querySelectorAll('.kmc-purpose-box').forEach(old => { if (old.parentNode) old.parentNode.removeChild(old); });
    }
    const box = doc.createElement('details');
    box.className = 'kmc-purpose-box';
    box.open = false; // replié par défaut : l’aide ne pousse pas le contenu métier sous la ligne de flottaison
    box.setAttribute('data-purpose-surface', surface);
    const title = doc.createElement('summary');
    title.textContent = 'À quoi sert cet écran ?';
    const body = doc.createElement('p');
    body.textContent = text;
    box.appendChild(title);
    box.appendChild(body);
    anchor.parentNode.insertBefore(box, anchor.nextSibling);
    return box;
  }

  // Les écrans se rendent de façon asynchrone et peuvent effacer la racine (changement de marché) :
  // on (ré)insère l'encadré dès que l'ancre existe, sans jamais boucler (no-op s'il est déjà en place).
  function watchPurposeBox(root, surface) {
    if (!SCREEN_PURPOSE[surface]) return;
    const ensure = () => {
      const anchor = purposeAnchor(root);
      if (!anchor) return;
      const next = anchor.nextSibling;
      if (next && next.className === 'kmc-purpose-box' && next.getAttribute('data-purpose-surface') === surface) return;
      mountPurposeBox(root, surface);
    };
    ensure();
    if (typeof global.MutationObserver !== 'function' || !root || typeof root.nodeType !== 'number') return;
    let queued = false;
    new global.MutationObserver(() => {
      if (queued) return;
      queued = true;
      Promise.resolve().then(() => { queued = false; ensure(); });
    }).observe(root, { childList: true, subtree: true });
  }

  // Landing par défaut par rôle — voir docs/admin-nav-capability-map.md.
  // Chaque rôle atterrit sur le premier onglet qu'il peut réellement charger
  // côté serveur ; aujourd'hui seuls admin et market_operator ont des
  // onglets primaires au-delà de Dashboard.
  // Landing par défaut par rôle — voir docs/admin-nav-capability-map.md §9.
  // Chaque rôle atterrit directement sur son onglet primaire pertinent,
  // pas sur un Dashboard générique qui ne reflète pas son métier.
  const ROLE_DEFAULT_LANDING = Object.freeze({
    admin:              '/admin/pilotage',
    market_operator:    '/admin/pilotage',
    finance:            '/admin/workspaces/accounting',
    sourcing:           '/admin/import-runtime',
    agent_hub:          '/admin/hub',
    agent_relais:       '/admin/relais-live',
    agent_transitaire:  '/admin/workspaces/shipping-customs',
    support:            '/admin/pilotage',
  });

  function defaultLandingSurface(user) {
    const role = (user && user.role) || '';
    return ROLE_DEFAULT_LANDING[role] || '/admin/pilotage';
  }

  function loginUrl() {
    const next = global.location.pathname + global.location.search + global.location.hash;
    return '/login.html?next=' + encodeURIComponent(next);
  }

  async function resolveDelegatedPortalUser(user) {
    if (!user || ALLOWED_ROLES.has(user.role)) return user || null;

    try {
      const response = await global.fetch('/api/admin/dashboard/context', {
        method: 'GET',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return null;

      const context = await response.json();
      const access = context && context.access;
      if (!context || !context.actor || context.actor.role !== 'market_operator') return null;
      if (!access || access.mode !== 'market' || !Array.isArray(access.allowedMarkets) || !access.allowedMarkets.length) return null;

      return {
        ...user,
        persisted_role: user.role,
        role: 'market_operator',
        role_source: 'market_delegation_context',
      };
    } catch (_) {
      return null;
    }
  }

  async function requireSession() {
    const response = await global.fetch('/api/auth/me', {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });

    if (!response.ok) {
      global.location.replace(loginUrl());
      throw new Error('unauthorized');
    }

    const user = await response.json();
    const effectiveUser = await resolveDelegatedPortalUser(user);
    if (!effectiveUser) {
      global.location.replace('/');
      throw new Error('forbidden');
    }

    return effectiveUser;
  }

  async function requireAdminContext() {
    const response = await global.fetch('/api/admin/dashboard/context', {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });

    if (response.status === 401) {
      global.location.replace(loginUrl());
      throw new Error('unauthorized');
    }
    if (!response.ok) {
      if (response.status === 403) global.location.replace('/');
      throw new Error(response.status === 403 ? 'forbidden' : 'admin_context_unavailable');
    }

    if (!global.KomerceAdminContext || typeof global.KomerceAdminContext.validateAdminContext !== 'function') {
      throw new Error('canonical_admin_context_contract_missing');
    }

    const rawContext = await response.json();
    return global.KomerceAdminContext.validateAdminContext(rawContext);
  }

  function surfaceForPath(pathname) {
    const path = String(pathname || '');
    if (path === '/admin/orders' || path === '/admin-next/orders') return SURFACES.ORDERS;
    if (/^\/admin\/orders\/[^/]+$/.test(path)) return SURFACES.ORDER_360;
    if (path === '/admin/clients' || path === '/admin-next/clients') return SURFACES.CLIENT_INDEX;
    if (/^\/admin\/clients\/[^/]+$/.test(path)) return SURFACES.CLIENT_360;
    if (/^\/admin\/products\/[^/]+$/.test(path)) return SURFACES.PRODUCT_360;
    if (/^\/admin\/suppliers\/[^/]+$/.test(path)) return SURFACES.SUPPLIER_360;
    if (path === '/admin/workspaces/operations' || path === '/admin-next/workspaces/operations') {
      return SURFACES.OPERATIONS_WORKSPACE;
    }
    if (path === '/admin/workspaces/shipping-customs' || path === '/admin-next/workspaces/shipping-customs') {
      return SURFACES.SHIPPING_CUSTOMS_WORKSPACE;
    }
    if (path === '/admin/workspaces/catalog' || path === '/admin-next/workspaces/catalog') {
      return SURFACES.CATALOG_WORKSPACE;
    }
    if (path === '/admin/workspaces/accounting' || path === '/admin-next/workspaces/accounting') {
      return SURFACES.ACCOUNTING_WORKSPACE;
    }
    if (path === '/admin/workspaces/sourcing' || path === '/admin-next/workspaces/sourcing') {
      return SURFACES.SOURCING_WORKSPACE;
    }
    if (path === '/admin/workspaces/purchasing') return SURFACES.PURCHASING_WORKSPACE;
    if (path === '/admin/import-runtime') return SURFACES.IMPORT_RUNTIME;
    if (path === '/admin/hub-live') return SURFACES.HUB_LIVE;
    if (path === '/admin/hub') return SURFACES.HUB_WORKSTATION;
    if (path === '/admin/hub-v42') return SURFACES.HUB_V42;
    if (path === '/admin/relais-live') return SURFACES.RELAIS_LIVE;
    if (path === '/admin/workspaces/pricing' || path === '/admin-next/workspaces/pricing') {
      return SURFACES.PRICING_WORKSPACE;
    }
    if (path === '/admin/action-center' || path === '/admin-next/action-center') {
      return SURFACES.ACTION_CENTER;
    }
    if (path === '/admin/demo' || path === '/admin-next/demo') return SURFACES.DEMO;
    if (path === '/admin/settings') return SURFACES.SETTINGS;
    if (path === '/admin/providers') return SURFACES.PROVIDERS_ADMIN;
    if (path === '/admin/users') return SURFACES.USERS_ADMIN;
    if (path === '/admin/commerce' || path === '/admin-next/commerce') return SURFACES.COMMERCE;
    if (path === '/admin/operations' || path === '/admin-next/operations') return SURFACES.OPERATIONS;
    if (path === '/admin/finance' || path === '/admin-next/finance') return SURFACES.FINANCE;
    return SURFACES.PILOTAGE;
  }

  function marketDisplayName(code) {
    const known = global.KomercePays?.NAMES[code];
    if (known) return known;
    try {
      if (global.Intl && typeof global.Intl.DisplayNames === 'function') {
        const displayNames = new global.Intl.DisplayNames(['fr'], { type: 'region' });
        const name = displayNames.of(code);
        if (name && name !== code) return name;
      }
    } catch (_) {
      // Le code ISO reste une représentation stable si Intl.DisplayNames est indisponible.
    }
    return code;
  }

  // Convertit un code ISO 3166-1 alpha-2 en emoji drapeau via les Regional
  // Indicator Symbols (U+1F1E6..U+1F1FF, un par lettre A-Z). Fonctionne pour
  // tout code à 2 lettres sans table de correspondance à maintenir.
  function regionFlagEmoji(code) {
    const normalized = String(code || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized)) return '';
    const base = 0x1f1e6;
    const codePoints = [...normalized].map(letter => base + (letter.charCodeAt(0) - 65));
    return String.fromCodePoint(...codePoints);
  }

  function marketCurrencyLabel(label, adminContext, code) {
    return global.KomerceAdminContext?.withMarketCurrencyLabel?.(label, adminContext, code) ?? label;
  }

  function marketChoices(adminContext, options = {}) {
    const access = adminContext && adminContext.access;
    if (!access || !Array.isArray(access.allowedMarkets)) {
      throw new Error('canonical_market_selector_context_missing');
    }

    const choices = [];
    if ((access.mode === 'global' && (!options.requireMarket || options.allowGlobalOverview)) ||
        (access.mode === 'hub' && options.allowHubOverview)) {
      choices.push(Object.freeze({ value: '', marketCode: null,
        label: marketCurrencyLabel('Global · Tous les marchés', adminContext, null) }));
    }
    if (options.requireMarket && options.withPlaceholder) {
      choices.push(Object.freeze({ value: '', marketCode: null, label: 'Choisir un marché…', placeholder: true }));
    }
    access.allowedMarkets.forEach(code => {
      const flag = regionFlagEmoji(code);
      const label = flag ? `${flag} ${marketDisplayName(code)}` : marketDisplayName(code);
      choices.push(Object.freeze({ value: code, marketCode: code, label: marketCurrencyLabel(label, adminContext, code) }));
    });
    return Object.freeze(choices);
  }

  function explicitMarketState(adminContext, contextContract) {
    if (!contextContract || typeof contextContract.resolveExplicitMarket !== 'function') {
      throw new Error('canonical_market_selector_contract_missing');
    }
    return contextContract.resolveExplicitMarket(adminContext, String(global.location?.search || ''));
  }

  function initialRequestedMarket(adminContext, contextContract, options = {}) {
    if (!contextContract || typeof contextContract.resolveMarketView !== 'function') {
      throw new Error('canonical_market_selector_contract_missing');
    }

    if (options.requireMarket) {
      // Une lecture Hub centrale demeure globale même si un seul marché est
      // actif ; aucune action physique n'est déduite d'un premier pays arbitraire.
      const explicit = explicitMarketState(adminContext, contextContract);
      if (options.allowHubOverview && adminContext?.access?.mode === 'hub' &&
          !explicit.requested) return null;
      // Les écrans de mutation sans vue globale conservent L1 : marché
      // explicitement autorisé, ou scope mono-marché résolu par le serveur.
      return explicit.marketCode
        ? contextContract.resolveMarketView(adminContext, explicit.marketCode).marketCode
        : null;
    }

    // Contexte transporté par l'URL (?market=) : retenu seulement s'il fait partie des marchés autorisés par le serveur.
    try {
      const requested = String(new URLSearchParams(String(global.location?.search || '')).get('market') || '').toUpperCase();
      const allowed = adminContext && adminContext.access && adminContext.access.allowedMarkets;
      if (requested && Array.isArray(allowed) && allowed.includes(requested)) {
        return contextContract.resolveMarketView(adminContext, requested).marketCode;
      }
    } catch (_) { /* repli sur le défaut serveur */ }

    return contextContract.resolveMarketView(adminContext).marketCode;
  }

  function textNode(doc, tagName, className, value) {
    const node = doc.createElement(tagName);
    if (className) node.className = className;
    node.textContent = value;
    return node;
  }

  function scopeDescription(marketCode) {
    return marketCode === null
      ? 'Tous les pays réunis'
      : `Chiffres du marché ${marketDisplayName(marketCode)}`;
  }

  function mountMarketSelector(options) {
    const doc = options.document;
    const container = options.container;
    const adminContext = options.adminContext;
    const contextContract = options.contextContract;
    const onChange = options.onChange;

    if (!doc || typeof doc.createElement !== 'function') throw new Error('canonical_market_selector_document_missing');
    if (!container || typeof container.appendChild !== 'function') throw new Error('canonical_market_selector_container_missing');
    if (typeof onChange !== 'function') throw new Error('canonical_market_selector_onchange_missing');

    const initialMarket = initialRequestedMarket(adminContext, contextContract, {
      requireMarket: Boolean(options.requireMarket),
      allowHubOverview: Boolean(options.allowHubOverview),
    });
    const choices = marketChoices(adminContext, {
      requireMarket: Boolean(options.requireMarket),
      allowGlobalOverview: Boolean(options.allowGlobalOverview),
      allowHubOverview: Boolean(options.allowHubOverview),
      withPlaceholder: Boolean(options.requireMarket) && !initialMarket &&
        !options.allowGlobalOverview && !options.allowHubOverview,
    });
    let selectedMarket = initialMarket;
    let placeholderOption = null;

    const bar = doc.createElement('section');
    bar.className = 'kmc-market-context';
    bar.setAttribute('aria-label', 'Périmètre de données');

    const copy = doc.createElement('div');
    copy.className = 'kmc-market-context-copy';
    copy.appendChild(textNode(doc, 'span', 'kmc-market-context-kicker', options.requireMarket ? 'CONTEXTE D’ACTION' : 'PÉRIMÈTRE'));
    copy.appendChild(textNode(doc, 'strong', 'kmc-market-context-title', options.title || 'Vue de pilotage'));
    const description = textNode(doc, 'span', 'kmc-market-context-description',
      options.requireMarket && !initialMarket && !options.allowGlobalOverview && !options.allowHubOverview
        ? 'Aucun marché sélectionné'
        : scopeDescription(initialMarket));
    copy.appendChild(description);

    const fixed = adminContext?.access?.mode === 'market'
      && adminContext.access.allowedMarkets.length === 1
      && initialMarket === adminContext.access.allowedMarkets[0];
    const field = doc.createElement(fixed ? 'div' : 'label');
    field.className = 'kmc-market-context-field';
    field.appendChild(textNode(doc, 'span', 'kmc-market-context-label',
      options.allowGlobalOverview || options.allowHubOverview ? 'Vue / marché d’action' : 'Marché'));

    if (fixed) {
      bar.setAttribute('data-fixed-market', initialMarket);
      const label = textNode(doc, 'strong', 'kmc-market-context-fixed',
        marketCurrencyLabel(marketDisplayName(initialMarket), adminContext, initialMarket));
      label.setAttribute('data-fixed-market', initialMarket);
      field.appendChild(label);
      bar.appendChild(copy);
      bar.appendChild(field);
      container.appendChild(bar);
      return Object.freeze({ element: bar, select: null, initialMarket, choices });
    }

    const select = doc.createElement('select');
    select.className = 'kmc-market-context-select';
    select.setAttribute('aria-label', 'Sélectionner le périmètre marché');

    choices.forEach(choice => {
      const option = doc.createElement('option');
      option.value = choice.value;
      option.textContent = choice.label;
      if (choice.placeholder) placeholderOption = option;
      select.appendChild(option);
    });
    select.value = initialMarket || '';

    select.addEventListener('change', async () => {
      const previousMarket = selectedMarket;
      let resolved;
      try {
        const requestedMarket = select.value || null;
        if (options.requireMarket && !requestedMarket && !options.allowGlobalOverview && !options.allowHubOverview)
          throw new Error('canonical_workspace_market_required');
        // Seul le contexte global explicitement autorisé, ou la lecture Hub
        // centrale, peut utiliser la valeur nulle. Aucun writer ne reçoit null.
        resolved = requestedMarket
          ? contextContract.resolveMarketView(adminContext, requestedMarket)
          : { marketCode: null };
      } catch (error) {
        select.value = previousMarket || '';
        console.error('[canonical-admin] market selection rejected', error);
        return;
      }

      select.disabled = true;
      try {
        await onChange(resolved.marketCode);
        if (global.KomerceCanonicalNavigation && typeof global.KomerceCanonicalNavigation.syncContext === 'function') {
          global.KomerceCanonicalNavigation.syncContext({ market: resolved.marketCode });
        }
        selectedMarket = resolved.marketCode;
        if (isV44PricingEmbedded() && (selectedMarket === null || /^[A-Z]{2}$/.test(selectedMarket || ''))) {
          global.parent.postMessage({type:'km-v44-atelier-market',market:selectedMarket || 'ALL'},global.location.origin);
        }
        description.textContent = scopeDescription(selectedMarket);
        if (placeholderOption && typeof select.removeChild === 'function') {
          select.removeChild(placeholderOption);
          placeholderOption = null;
        }
      } catch (error) {
        select.value = previousMarket || '';
        console.error('[canonical-admin] market reload failed', error);
      } finally {
        select.disabled = false;
      }
    });

    field.appendChild(select);
    bar.appendChild(copy);
    bar.appendChild(field);
    container.appendChild(bar);

    return Object.freeze({
      element: bar,
      select,
      initialMarket,
      choices,
    });
  }

  function canonicalMount(moduleApi, errorCode, root, user, adminContext, requestedMarket) {
    if (!moduleApi) throw new Error(errorCode);
    return moduleApi.mount({
      root,
      user,
      adminContext,
      requestedMarket,
      contextContract: global.KomerceAdminContext,
      document: global.document,
      fetch: global.fetch.bind(global),
      renderer: global.KomerceDashboardRenderer,
      ui: global.KomerceCanonicalUI,
    });
  }

  function renderPilotage(root, user, adminContext, requestedMarket) {
    return canonicalMount(global.KomerceCanonicalPilotage, 'canonical_pilotage_module_missing', root, user, adminContext, requestedMarket);
  }

  // The host of each delegated module belongs to one workspace render and
  // one explicitly resolved market. A previous asynchronous mount may only
  // finish inside its detached host, never in the newly selected market.
  async function mountDomainModules(root, marketCode, modules) {
    if (!marketCode) return;
    await Promise.all(modules.filter(entry => entry.api?.mount).map(async entry => {
      const host = global.document.createElement('div');
      host.className = 'kmc-workspace';
      host.setAttribute('data-market-domain-module', entry.key);
      root.appendChild(host);
      try {
        await entry.api.mount({ root: host, marketCode, ...(entry.options || {}) });
        if (!host.children.length) host.remove();
      } catch (error) {
        host.replaceChildren();
        const notice = global.document.createElement('p');
        notice.setAttribute('role', 'status');
        notice.textContent = 'Module indisponible : ' + error.message;
        host.appendChild(notice);
      }
    }));
  }

  async function withMarketDomainModules(root, user, marketCode, render, modules) {
    const active = modules.filter(entry => entry.api?.mount);
    if (!marketCode || !['admin', 'market_operator'].includes(user?.role) || !active.length) return render(root);
    root.replaceChildren();
    const primary = global.document.createElement('div');
    primary.setAttribute('data-canonical-domain-primary', '');
    const secondary = global.document.createElement('div');
    secondary.setAttribute('data-canonical-domain-secondary', '');
    root.appendChild(primary);
    root.appendChild(secondary);
    const result = await render(primary);
    await mountDomainModules(secondary, marketCode, active);
    return result;
  }

  function renderCommerce(root, user, adminContext, requestedMarket) {
    return withMarketDomainModules(root, user, requestedMarket,
      host => canonicalMount(global.KomerceCanonicalCommerce, 'canonical_commerce_module_missing', host, user, adminContext, requestedMarket),
      [{ key: 'performance', api: global.KomerceMarketReadonlyViews, options: { viewKeys: ['performance'] } }]);
  }

  function renderOrders(root, user, adminContext, requestedMarket) {
    return canonicalMount(global.KomerceCanonicalOrders, 'canonical_orders_module_missing', root, user, adminContext, requestedMarket);
  }

  function renderOperations(root, user, adminContext, requestedMarket) {
    return canonicalMount(global.KomerceCanonicalOperations, 'canonical_operations_module_missing', root, user, adminContext, requestedMarket);
  }

  function renderFinance(root, user, adminContext, requestedMarket) {
    return withMarketDomainModules(root, user, requestedMarket,
      host => canonicalMount(global.KomerceCanonicalFinance, 'canonical_finance_module_missing', host, user, adminContext, requestedMarket),
      [
        { key: 'settlements', api: global.KomerceMarketSettlement },
        { key: 'cash-control', api: global.KomerceMarketCashControl },
        { key: 'payment-accounts', api: global.KomerceMarketReadonlyViews, options: { viewKeys: ['payment-accounts'] } },
      ]);
  }

  function renderOperationsWorkspace(root, user, adminContext, requestedMarket) {
    return canonicalMount(
      global.KomerceCanonicalOperationsWorkspace,
      'canonical_operations_workspace_module_missing',
      root,
      user,
      adminContext,
      requestedMarket
    );
  }

  // Hub live · Exécution : même module d'exécution canonique que le Workspace, restreint aux actions Hub.
  function renderHubExecution(root, user, adminContext, requestedMarket) {
    const moduleApi = global.KomerceCanonicalOperationsWorkspace;
    if (!moduleApi) throw new Error('canonical_operations_workspace_module_missing');
    return moduleApi.mount({
      root,
      user,
      adminContext,
      requestedMarket,
      mode: 'execution',
      contextContract: global.KomerceAdminContext,
      document: global.document,
      fetch: global.fetch.bind(global),
      renderer: global.KomerceDashboardRenderer,
      ui: global.KomerceCanonicalUI,
    });
  }

  function isHubExecutionRequest() {
    return new URLSearchParams(String(global.location?.search || '')).get('view') === 'execute';
  }

  function renderHubExecutionShell(root, user, adminContext) {
    const fromOperations = ['operations','direction'].includes(new URLSearchParams(String(global.location?.search || '')).get('entry'));
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'hub-live-execution',
      title: 'Hub live · Exécution',
      requireMarket: true,
      render: renderHubExecution,
      allowHubOverview: !fromOperations,
      renderGlobalOverview: fromOperations ? null : (host, actor) => {
        const api = global.KomerceCanonicalHubWorkstation;
        if (!api || typeof api.renderGlobalBoard !== 'function') {
          throw new Error('canonical_hub_global_board_module_missing');
        }
        return api.renderGlobalBoard(host, {
          document: global.document, fetch: global.fetch.bind(global), user: actor,
        });
      },
    });
  }

  function renderShippingCustomsWorkspace(root, user, adminContext, requestedMarket) {
    return withMarketDomainModules(root, user, requestedMarket,
      host => canonicalMount(global.KomerceCanonicalShippingCustomsWorkspace,
        'canonical_shipping_customs_workspace_module_missing', host, user, adminContext, requestedMarket),
      [{ key: 'customs', api: global.KomerceMarketReadonlyViews, options: { viewKeys: ['customs'] } }]);
  }

  function renderFinanceAccountingWorkspace(root, user, adminContext, requestedMarket) {
    return canonicalMount(
      global.KomerceCanonicalFinanceJournalWorkspace || global.KomerceCanonicalFinanceAccountingWorkspace,
      'canonical_accounting_workspace_module_missing',
      root,
      user,
      adminContext,
      requestedMarket
    );
  }
  function isMarketCatalogLens(user, search = global.location?.search) {
    const params = new URLSearchParams(String(search || ''));
    return user?.role === 'market_operator' || params.has('market') || params.get('lens') === 'market';
  }

  function renderCatalogWorkspace(root, user, adminContext) {
    if (isMarketCatalogLens(user)) {
      global.document.body?.classList?.remove('kmc-catalog-live-mode');
      if (!global.KomerceMarketCatalog?.mount) throw new Error('market_catalog_module_missing');
      return global.KomerceMarketCatalog.mount({ root });
    }
    if (!global.KomerceCanonicalCatalogWorkspace) throw new Error('canonical_catalog_workspace_module_missing');
    return global.KomerceCanonicalCatalogWorkspace.mount({
      root,
      user,
      adminContext,
      document: global.document,
      fetch: global.fetch.bind(global),
      ui: global.KomerceCanonicalUI,
      afterRender: () => {
        if (user?.role !== 'admin') return;
        const link = global.document.createElement('a');
        link.className = 'kmc-workspace-action is-secondary';
        link.textContent = 'Catalogue · Décisions marché';
        link.href = '/admin/workspaces/catalog?lens=market';
        link.setAttribute('data-catalog-market-lens', '');
        root.insertBefore(link, root.firstChild);
      },
    });
  }

  function renderSourcingWorkspace(root, user) {
    if (!global.KomerceCanonicalSourcingWorkspace) throw new Error('canonical_sourcing_workspace_module_missing');
    return global.KomerceCanonicalSourcingWorkspace.mount({
      root,
      user,
      document: global.document,
      fetch: global.fetch.bind(global),
      ui: global.KomerceCanonicalUI,
    });
  }

  function renderPurchasingWorkspace(root, user) {
    if (!global.KomerceCanonicalPurchasingWorkspace) throw new Error('canonical_purchasing_workspace_module_missing');
    return global.KomerceCanonicalPurchasingWorkspace.mount({
      root,
      user,
      document: global.document,
      fetch: global.fetch.bind(global),
      ui: global.KomerceCanonicalUI,
    });
  }

  function renderImportRuntime(root, user) {
    if (!global.KomerceCanonicalImportRuntime) throw new Error('canonical_import_runtime_module_missing');
    return global.KomerceCanonicalImportRuntime.mount({
      root,
      user,
      document: global.document,
      fetch: global.fetch.bind(global),
    });
  }

  // Mini-app intégrée : deux branches, writers existants, même coque Canonical.
  // Pilote V42 : la maquette tourne dans un cadre isolé (CSS et DOM propres), même origine donc même session.
  function renderHubV42(root) {
    root.innerHTML = '';
    const frame = global.document.createElement('iframe');
    frame.src = '/dashboards/v42/index.html';
    frame.title = 'Hub V42';
    frame.setAttribute('data-hub-v42-frame', '');
    frame.style.cssText = 'width:100%;height:calc(100vh - 120px);min-height:640px;border:0;display:block';
    root.appendChild(frame);
  }

  async function renderHubWorkstation(root, user, adminContext) {
    const moduleApi = global.KomerceCanonicalHubWorkstation;
    if (!moduleApi) throw new Error('canonical_hub_workstation_module_missing');
    const result = await moduleApi.mount({
      root, user, document: global.document, location: global.location,
      history: global.history, fetch: global.fetch.bind(global), adminContext,
      renderAdministrative: host => moduleApi.renderAdministrationBoard(host, {
        document: global.document, fetch: global.fetch.bind(global), user,
      }),
      renderOperations: host => moduleApi.renderGlobalBoard(host, {
        document: global.document, fetch: global.fetch.bind(global), user,
      }),
      renderRequests: global.KomerceClientRequests ? host=>global.KomerceClientRequests.mount({root:host,hub:true}) : undefined,
      renderEconomy: user?.role==='admin'&&global.KomercePricingEconomicCockpit?.mountV13HubManagement
        ? host=>global.KomercePricingEconomicCockpit.mountV13HubManagement({root:host,document:global.document,user,adminContext,
          fetch:global.fetch.bind(global),workspace:global.KomerceCanonicalPricingWorkspace,
          mountRefacturation:global.KomerceMarketReadonlyViews?.mount
            ? (root,marketCode,periodStart)=>global.KomerceMarketReadonlyViews.mount({root,marketCode,periodStart,viewKeys:['cost-statement'],readOnly:true}) : null})
        : undefined,
    });
    return result;
  }

  function renderHubLive(root, user, adminContext) {
    const params=new URLSearchParams(String(global.location?.search||''));
    const sel=params.get('sel')||'';
    // Anciennes URL Direction : ouvrir la PO V8, jamais le cockpit générique.
    // Le type historique n'étant pas précisé, le moteur expose uniquement les
    // décisions encore applicables, sans déduire l'engagement ni le paiement.
    if(params.get('entry')==='direction'&&params.get('view')==='execute'&&(!params.has('decision')||['commitment','payment','review','variance'].includes(params.get('decision')))&&/^po:[A-Za-z0-9-]{1,128}$/.test(sel)&&['admin','agent_hub'].includes(user?.role)){
      const market=params.get('market');
      global.location.replace('/admin/hub?branch=operations&sel='+encodeURIComponent(sel)+'&decision='+(params.get('decision')||'review')+(market?'&market='+encodeURIComponent(market):''));
      return;
    }
    if(params.get('view')==='execute'&&params.get('entry')==='operations'&&params.get('atelier')==='purchasing'&&/^po:[A-Za-z0-9-]{1,128}$/.test(sel)&&['admin','agent_hub'].includes(user?.role)){
      const market=params.get('market');
      global.location.replace('/admin/hub?branch=operations&sel='+encodeURIComponent(sel)+(market?'&market='+encodeURIComponent(market):''));
      return;
    }
    if (isHubExecutionRequest()) return renderHubExecutionShell(root, user, adminContext);
    if (!global.KomerceCanonicalHubLive) throw new Error('canonical_hub_live_module_missing');
    return global.KomerceCanonicalHubLive.mount({ root, user, document: global.document, fetch: global.fetch.bind(global) });
  }

  // Relais live · Exécution : même module d'exécution canonique, restreint aux actions Relais.
  function renderRelayExecution(root, user, adminContext, requestedMarket, executionOptions = {}) {
    const moduleApi = global.KomerceCanonicalOperationsWorkspace;
    if (!moduleApi) throw new Error('canonical_operations_workspace_module_missing');
    return moduleApi.mount({
      root, user, adminContext, requestedMarket, mode: 'relay-execution',
      focusOnly: Boolean(executionOptions.focusOnly),
      forcedRelayFocus: executionOptions.focusOnly ? 'collect' : null,
      contextContract: global.KomerceAdminContext, document: global.document, fetch: global.fetch.bind(global),
      renderer: global.KomerceDashboardRenderer, ui: global.KomerceCanonicalUI,
    });
  }

  function renderRelayLive(root, user, adminContext) {
    // Le comptoir de remise est une surface métier autonome mais réutilise
    // exactement le writer canonique /collect et ses autorisations serveur.
    const relayParams=new URLSearchParams(String(global.location?.search||''));
    const relayView=relayParams.get('view');
    if (user?.role === 'market_operator' && ['remises','execute','overview'].includes(relayView)) {
      relayParams.delete('view'); relayParams.delete('focus');
      global.location.replace('/admin/relais-live'+(relayParams.toString()?'?'+relayParams.toString():''));
      return;
    }
    if (relayView === 'remises') {
      return renderMarketSurfaceShell(root, user, adminContext, {
        surface: 'relais-live-remises',
        title: 'Relais · Comptoir des remises',
        requireMarket: true,
        render: (surface, actor, context, market) =>
          renderRelayExecution(surface, actor, context, market, { focusOnly:true }),
      });
    }
    if (isHubExecutionRequest()) {
      return renderMarketSurfaceShell(root, user, adminContext, {
        surface: 'relais-live-execution',
        title: 'Relais live · Exécution',
        requireMarket: true,
        render: renderRelayExecution,
      });
    }
    if (!global.KomerceCanonicalRelayLive) throw new Error('canonical_relay_live_module_missing');
    return global.KomerceCanonicalRelayLive.mount({ root, user, adminContext, document: global.document, fetch: global.fetch.bind(global) });
  }

  async function renderPricingWorkspace(root, user, adminContext, requestedMarket) {
    if (user?.role === 'market_operator' && adminContext?.access?.preparation?.[requestedMarket]) {
      const doc = global.document;
      root.replaceChildren();
      root.appendChild(textNode(doc,'h1','','Préparation commerciale et économique · '+requestedMarket));
      root.appendChild(textNode(doc,'p','kmc-workspace-note','Brouillons uniquement. Le contrôle économique et la mise en vente suivent leurs gardes habituelles.'));
      const back = doc.createElement('a');
      back.href='/admin/pilotage?market='+encodeURIComponent(requestedMarket);
      back.textContent='Retour à Préparer mon marché';
      root.appendChild(back);
      await mountDomainModules(root, requestedMarket, [{key:'local-prices',api:global.KomerceMarketLocalPrices}]);
      const economic=doc.createElement('div');economic.id='cost-centers';root.appendChild(economic);
      return canonicalMount(global.KomerceCanonicalPricingWorkspace,'canonical_pricing_workspace_module_missing',economic,user,adminContext,requestedMarket);
    }
    return withMarketDomainModules(root, user, requestedMarket,
      host => canonicalMount(global.KomerceCanonicalPricingWorkspace,
        'canonical_pricing_workspace_module_missing', host, user, adminContext, requestedMarket),
      [
        { key: 'local-prices', api: global.KomerceMarketLocalPrices },
      ]);
  }

  function renderActionCenter(root, user) {
    if (!global.KomerceCanonicalActionCenter) throw new Error('canonical_action_center_module_missing');
    return global.KomerceCanonicalActionCenter.mount({
      root,
      user,
      document: global.document,
      fetch: global.fetch.bind(global),
      ui: global.KomerceCanonicalUI,
    });
  }

  function renderOrder360(root, user) {
    if (!global.KomerceCanonicalOrder360) throw new Error('canonical_order_360_module_missing');
    return global.KomerceCanonicalOrder360.mount({
      root,
      user,
      pathname: global.location.pathname,
      document: global.document,
      fetch: global.fetch.bind(global),
      ui: global.KomerceCanonicalUI,
    });
  }

  function renderClientIndex(root, user, adminContext, requestedMarket) {
    if (!global.KomerceCanonicalClientIndex) throw new Error('canonical_client_index_module_missing');
    return withMarketDomainModules(root, user, requestedMarket,
      host => global.KomerceCanonicalClientIndex.mount({
        root: host, user, adminContext, requestedMarket,
        contextContract: global.KomerceAdminContext,
        document: global.document, fetch: global.fetch.bind(global),
        ui: global.KomerceCanonicalUI,
      }),
      [{ key: 'client-cases', api: global.KomerceMarketClientCase }, { key: 'client-requests', api: global.KomerceClientRequests }]);
  }

  function renderClient360(root, user, adminContext) {
    if (!global.KomerceCanonicalClient360) throw new Error('canonical_client_360_module_missing');
    return global.KomerceCanonicalClient360.mount({
      root,
      user,
      adminContext,
      contextContract: global.KomerceAdminContext,
      pathname: global.location.pathname,
      document: global.document,
      fetch: global.fetch.bind(global),
      ui: global.KomerceCanonicalUI,
    });
  }

  function renderProduct360(root, user, adminContext) {
    if (!global.KomerceCanonicalProduct360) throw new Error('canonical_product_360_module_missing');
    return global.KomerceCanonicalProduct360.mount({
      root,
      user,
      adminContext: adminContext || null,
      pathname: global.location.pathname,
      document: global.document,
      fetch: global.fetch.bind(global),
      ui: global.KomerceCanonicalUI,
    });
  }

  function renderSupplier360(root, user) {
    if (!global.KomerceCanonicalSupplier360) throw new Error('canonical_supplier_360_module_missing');
    return global.KomerceCanonicalSupplier360.mount({
      root,
      user,
      pathname: global.location.pathname,
      document: global.document,
      fetch: global.fetch.bind(global),
      ui: global.KomerceCanonicalUI,
    });
  }

  function renderMarketSurfaceShell(root, user, adminContext, options) {
    if (!root || typeof root.replaceChildren !== 'function' || typeof root.appendChild !== 'function') {
      throw new Error('canonical_admin_shell_root_missing');
    }
    if (!options || typeof options.render !== 'function' || !options.surface) {
      throw new Error('canonical_admin_shell_surface_missing');
    }

    root.className = 'kmc-admin-shell';
    root.replaceChildren();

    const surface = global.document.createElement('div');
    surface.setAttribute('data-canonical-surface', options.surface);

    const accessMode = adminContext?.access?.mode;
    const allowGlobalOverview = (typeof options.renderGlobalOverview === 'function' &&
      (accessMode === 'global' || (accessMode === 'hub' && options.allowHubOverview === true))) ||
      (options.allowGlobalScope === true && accessMode === 'global');
    let promptShown = false;
    let overviewShown = false;
    const renderCurrent = requestedMarket => {
      if (requestedMarket === null && allowGlobalOverview && typeof options.renderGlobalOverview === 'function') {
        // Jamais de writer actionnel avec marketCode=null. La projection
        // consolidée appelle une route GET déjà autorisée côté serveur.
        surface.replaceChildren();
        promptShown = false;
        overviewShown = true;
        const banner = global.document.createElement('section');
        banner.className = 'kmc-market-global-overview';
        banner.setAttribute('data-market-global-overview', '');
        const heading = global.document.createElement('strong');
        heading.textContent = 'Vue consolidée · Tous les marchés autorisés';
        banner.appendChild(heading);
        const note = global.document.createElement('p');
        note.textContent = 'Pour exécuter une opération, choisissez son marché. La sélection ne modifie pas vos habilitations.';
        banner.appendChild(note);
        const host = global.document.createElement('div');
        host.setAttribute('data-market-global-body', '');
        surface.appendChild(banner);
        surface.appendChild(host);
        return options.renderGlobalOverview(host, user, adminContext);
      }
      if (promptShown || overviewShown) {
        surface.replaceChildren();
        promptShown = false;
        overviewShown = false;
      }
      return options.render(surface, user, adminContext, requestedMarket);
    };
    const renderAtomically = async requestedMarket => {
      // Pricing garde l'Atelier courant visible pendant que le marché suivant
      // se construit hors DOM. Le swap n'arrive qu'après un rendu réussi :
      // aucun flash du workspace historique, aucun écran blanc en cas d'échec.
      const stage = global.document.createElement('div');
      stage.className = 'kmc-market-surface-stage';
      stage.dataset.marketSurfaceStage = '';
      await options.render(stage, user, adminContext, requestedMarket);
      surface.replaceChildren(stage);
      promptShown = false;
      return stage;
    };

    const selector = mountMarketSelector({
      document: global.document,
      container: root,
      adminContext,
      contextContract: global.KomerceAdminContext,
      title: options.title,
      requireMarket: Boolean(options.requireMarket),
      allowGlobalOverview,
      allowHubOverview: allowGlobalOverview && accessMode === 'hub',
      onChange: requestedMarket => options.atomicSwap
        ? renderAtomically(requestedMarket)
        : renderCurrent(requestedMarket),
    });

    root.appendChild(surface);
    if (options.requireMarket && !selector.initialMarket) {
      // Une URL demandant un marché interdit ne devient pas une lecture globale.
      // Même un admin global doit corriger explicitement le mauvais paramètre.
      const explicit = explicitMarketState(adminContext, global.KomerceAdminContext);
      if (allowGlobalOverview && explicit.state === 'prompt') {
        return renderCurrent(null);
      }
      promptShown = true;
      if (global.KomerceMarketPrompt) {
        global.KomerceMarketPrompt.render(global.document, surface, {
          state: explicit.state,
          requested: explicit.requested,
        });
      }
      return Promise.resolve(null);
    }
    return renderCurrent(selector.initialMarket);
  }

  function renderPilotageShell(root, user, adminContext) {
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'pilotage',
      title: 'Vue de pilotage',
      render: renderPilotage,
    });
  }

  function renderCommerceShell(root, user, adminContext) {
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'commerce',
      title: 'Vue Commerce',
      render: renderCommerce,
    });
  }

  function renderOrdersShell(root, user, adminContext) {
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'orders',
      title: 'Commandes',
      render: renderOrders,
    });
  }

  function renderClientIndexShell(root, user, adminContext) {
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'client-index',
      title: 'Clients visibles',
      render: renderClientIndex,
    });
  }

  function renderOperationsShell(root, user, adminContext) {
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'operations',
      title: 'Vue Opérations',
      render: renderOperations,
    });
  }

  function renderFinanceShell(root, user, adminContext) {
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'finance',
      title: 'Vue Finance',
      render: renderFinance,
    });
  }

  // L'ancien écran Hub & Relais est retiré : l'URL redirige vers l'exécution Hub live / Relais live.
  function operationsWorkspaceTarget(user) {
    const role = (user && user.role) || '';
    const base = role === 'agent_relais' ? '/admin/relais-live' : '/admin/hub-live';
    const market = new URLSearchParams(String(global.location?.search || '')).get('market');
    return base + '?view=execute' + (market ? '&market=' + encodeURIComponent(market) : '');
  }

  function renderOperationsWorkspaceShell(root, user, adminContext) {
    if (global.location && typeof global.location.replace === 'function') {
      global.location.replace(operationsWorkspaceTarget(user));
      return undefined;
    }
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'operations-workspace',
      title: 'Workspace Operations / Hub-Relais',
      requireMarket: true,
      render: renderOperationsWorkspace,
    });
  }

  function renderShippingCustomsWorkspaceShell(root, user, adminContext) {
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'shipping-customs-workspace',
      title: 'Workspace Expéditions & Douane',
      requireMarket: true,
      render: renderShippingCustomsWorkspace,
      // GET /api/admin/dashboard/unified en scope global serveur :
      // aucune expédition ni acte de douane exécuté sans marché ciblé.
      renderGlobalOverview: (host, actor, ctx) => renderOperations(host, actor, ctx, null),
    });
  }

  function renderFinanceAccountingWorkspaceShell(root, user, adminContext) {
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'accounting-workspace',
      title: 'Workspace Finance / Comptabilité',
      requireMarket: true,
      render: renderFinanceAccountingWorkspace,
      // Central supplier posting has an explicit PO identity, never an implicit market.
      renderGlobalOverview: async (host, actor, ctx) => {
        if(actor?.role!=='finance'||!global.KomerceCanonicalFinanceJournalWorkspace?.mountSupplierPayments)return renderFinance(host,actor,ctx,null);
        const queue=global.document.createElement('div');const overview=global.document.createElement('div');
        host.appendChild(queue);host.appendChild(overview);
        await global.KomerceCanonicalFinanceJournalWorkspace.mountSupplierPayments({root:queue,document:global.document,fetch:global.fetch.bind(global),user:actor});
        return renderFinance(overview,actor,ctx,null);
      },
    });
  }

  // A standalone canonical page must never lose its own navigation.
  function isV44PricingEmbedded() {
    try {
      return global.location.pathname === '/admin/workspaces/pricing' &&
        new URLSearchParams(global.location.search || '').get('v44_embed') === '1' &&
        global.parent !== global && global.parent.location.origin === global.location.origin &&
        global.parent.location.pathname === '/admin';
    } catch { return false; }
  }

  function wireV44PricingLinks(doc) {
    // Other canonical pages retain their anti-framing policy. An intentional
    // dossier link opens separately instead of replacing the V44 workspace.
    doc.addEventListener('click', event => {
      const link = event.target?.closest?.('a[href]');
      if (!link || link.hasAttribute('download') || link.getAttribute('target')) return;
      const raw = link.getAttribute('href');
      if (!raw || raw.startsWith('#')) return;
      let url;
      try { url = new URL(link.href, global.location.href); } catch { return; }
      if (url.origin !== global.location.origin) return;
      if (url.pathname === '/admin/workspaces/pricing') {
        url.searchParams.set('v44_embed','1');
        link.href = url.href;
      } else if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) {
        link.target = '_blank';
        link.rel = 'noopener';
      }
    }, true);
  }

  function renderPricingWorkspaceShell(root, user, adminContext) {
    const rendered=renderMarketSurfaceShell(root, user, adminContext, {
      surface: 'pricing-workspace',
      title: 'Atelier économique',
      requireMarket: true,
      // The group is a real economic scope, not an implicit market or a second cockpit.
      // All group reads/writes keep the existing server-side pricing authority.
      allowGlobalScope: true,
      atomicSwap: true,
      render: renderPricingWorkspace,
    });
    if(user?.role==='market_operator'&&new URLSearchParams(global.location?.search||'').get('v44_return')==='1'){
      const back=global.document.createElement('a');back.className='kmc-workspace-action';back.dataset.v44Return='';back.textContent='← Retour à mon marché';
      const allowed=adminContext?.access?.allowedMarkets||[];
      function updateBack(){
        const selected=root.querySelector('.kmc-market-context-select')?.value||root.querySelector('[data-fixed-market]')?.getAttribute('data-fixed-market');
        const params=new URLSearchParams({page:'pilot'});
        if(allowed.includes(selected)&&/^[A-Z]{2}$/.test(selected))params.set('market',selected);
        back.href='/admin#'+params.toString();
      }
      updateBack();back.addEventListener('click',updateBack);root.prepend(back);
    }
    return rendered;
  }
  function renderDemo(root, user) {
    if (!global.KomerceDemoOrderFlow) throw new Error('demo_order_flow_module_missing');
    return global.KomerceDemoOrderFlow.mount({
      root,
      user,
      document: global.document,
      fetch: global.fetch.bind(global),
    });
  }

  // Paramètres migré dans le shell Canonical : KomerceCanonicalSettingsWorkspace
  // (public/dashboards/canonical/js/settings-workspace.js) est un module
  // Canonical natif — fetch direct, zéro dépendance au shell Legacy.
  function isMarketAdministrationLens(user, adminContext, search = global.location?.search) {
    return user?.role === 'market_operator' || (user?.role === 'admin'
      && (adminContext?.access?.mode === 'market' || new URLSearchParams(String(search||'')).has('market')));
  }

  async function renderSettingsWorkspace(root, user, adminContext) {
    if (isMarketAdministrationLens(user, adminContext)) {
      return renderDelegatedAdministration(root, user, adminContext, 'settings', 'Paramètres du marché', [
        { key: 'market-config', api: global.KomerceMarketReadonlyViews, options: { viewKeys: ['market-config'] } },
        { key: 'cash-control', api: global.KomerceMarketCashControl },
      ]);
    }
    root.innerHTML = '';
    if (!global.KomerceCanonicalSettingsWorkspace || typeof global.KomerceCanonicalSettingsWorkspace.render !== 'function') {
      root.innerHTML = '<p style="padding:40px;text-align:center;color:#dc2626">'
        + '❌ KomerceCanonicalSettingsWorkspace indisponible — script non chargé</p>';
      return;
    }
    await global.KomerceCanonicalSettingsWorkspace.render(root);
  }

  // Users/providers use their existing owner modules, with the same route
  // and a market lens for delegated actors. No call to the central writer.
  function renderDelegatedAdministration(root, user, adminContext, surface, title, modules) {
    return renderMarketSurfaceShell(root, user, adminContext, {
      surface, title, requireMarket: true,
      render: async (host, _user, _context, marketCode) => {
        host.replaceChildren();
        const heading = global.document.createElement('h1');
        heading.textContent = title;
        host.appendChild(heading);
        const modulesHost = global.document.createElement('div');
        host.appendChild(modulesHost);
        await mountDomainModules(modulesHost, marketCode, modules);
        if (!modulesHost.children.length) {
          const note = global.document.createElement('p');
          note.setAttribute('role', 'status');
          note.textContent = 'Aucun accès métier sur ce marché.';
          host.appendChild(note);
        }
      },
    });
  }

  // Utilisateurs (Administration) : module Canonical natif, lecture seule.
  async function renderUsersAdmin(root, user, adminContext) {
    if (isMarketAdministrationLens(user, adminContext)) {
      return renderDelegatedAdministration(root, user, adminContext, 'users-admin', 'Utilisateurs & équipe',
        [{ key: 'team', api: global.KomerceMarketTeam }]);
    }
    root.innerHTML = '';
    if (!global.KomerceCanonicalUsersAdmin || typeof global.KomerceCanonicalUsersAdmin.render !== 'function') {
      root.textContent = 'KomerceCanonicalUsersAdmin indisponible — script non chargé';
      return;
    }
    await global.KomerceCanonicalUsersAdmin.render(root);
  }

  // Providers & certifications : module Canonical natif, lecture seule.
  async function renderProvidersAdmin(root, user, adminContext) {
    if (isMarketAdministrationLens(user, adminContext)) {
      return renderDelegatedAdministration(root, user, adminContext, 'providers-admin', 'Relais & prestataires',
        [{ key: 'network', api: global.KomerceMarketNetwork }]);
    }
    root.innerHTML = '';
    if (!global.KomerceCanonicalProvidersAdmin || typeof global.KomerceCanonicalProvidersAdmin.render !== 'function') {
      root.textContent = 'KomerceCanonicalProvidersAdmin indisponible — script non chargé';
      return;
    }
    await global.KomerceCanonicalProvidersAdmin.render(root);
  }

  function selectedPreparationMarket(adminContext) {
    const access = adminContext?.access;
    if (!access?.preparation || adminContext.actor?.role !== 'market_operator') return null;
    const requested = new URLSearchParams(String(global.location?.search || '')).get('market');
    const code = requested ? requested.trim().toUpperCase() : access.defaultMarket;
    return access.allowedMarkets.includes(code) && access.preparation[code] ? code : null;
  }

  function renderMarketPreparation(root, adminContext, code) {
    const doc = global.document;
    const data = adminContext.access.preparation[code];
    const section = doc.createElement('section');
    section.className = 'kmc-workspace';
    section.appendChild(textNode(doc,'h1','','Préparer mon marché · '+code));
    section.appendChild(textNode(doc,'p','kmc-workspace-note','La boutique reste fermée. Configurez votre marché, puis le central contrôlera les prérequis et décidera de l’ouverture.'));
    const done = data.items.filter(item => item.status === 'ready').length;
    section.appendChild(textNode(doc,'p','',''+done+' / '+data.items.length+' domaines vérifiés'));
    const destinations = { team: '/admin/users', network: '/admin/providers', commerce:'/admin/workspaces/pricing', economic:'/admin/workspaces/pricing' };
    const caps = adminContext.access.delegatedCapabilities[code] || [];
    const rights = { team:'team.read',network:'network.read',commerce:'pricing.read', economic:'pricing.read' };
    for (const item of data.items) {
      const row = doc.createElement('section');
      row.className = 'kmc-workspace';
      row.appendChild(textNode(doc,'h3','',item.label));
      const label = item.status === 'ready' ? 'Vérifié' : item.status === 'blocked' ? 'À corriger' : 'À vérifier';
      row.appendChild(textNode(doc,'p','',label+' · '+(item.owner==='central'?'Central':'Responsable marché')));
      for (const reason of item.blockers) row.appendChild(textNode(doc,'p','kmc-workspace-note',reason));
      if (destinations[item.id] && caps.includes(rights[item.id])) {
        const link = doc.createElement('a');
        link.href = destinations[item.id]+'?market='+encodeURIComponent(code)+(item.id==='economic'?'#cost-centers':'');
        link.textContent = item.status === 'ready' ? 'Consulter' : 'Configurer';
        row.appendChild(link);
      }
      section.appendChild(row);
    }
    const refresh = doc.createElement('button');
    refresh.type = 'button'; refresh.textContent = 'Actualiser les prérequis';
    refresh.addEventListener('click',()=>global.location.reload());
    section.appendChild(refresh);
    root.replaceChildren(section);
  }

  // V44 ERGO : famille de composition du poste (affichage seulement). Les regles de v44-ergo-postes.css exigent cet attribut.
  const POSTE_GRAMMAR = {
    [SURFACES.PRICING_WORKSPACE]: 'gestion',
    [SURFACES.ACCOUNTING_WORKSPACE]: 'gestion', [SURFACES.SOURCING_WORKSPACE]: 'gestion', [SURFACES.PURCHASING_WORKSPACE]: 'gestion',
    [SURFACES.SETTINGS]: 'gestion', [SURFACES.USERS_ADMIN]: 'gestion', [SURFACES.PROVIDERS_ADMIN]: 'gestion',
    [SURFACES.HUB_WORKSTATION]: 'operations', [SURFACES.HUB_V42]: 'operations', [SURFACES.RELAIS_LIVE]: 'operations',
    [SURFACES.SHIPPING_CUSTOMS_WORKSPACE]: 'operations', [SURFACES.IMPORT_RUNTIME]: 'operations',
    [SURFACES.HUB_LIVE]: 'pilotage', [SURFACES.FINANCE]: 'pilotage', [SURFACES.PILOTAGE]: 'pilotage',
  };
  function markPoste(root, surface) {
    if (root && root.dataset) {
      if (POSTE_GRAMMAR[surface]) root.dataset.v44Grammar = POSTE_GRAMMAR[surface];
      else delete root.dataset.v44Grammar;
    }
  }

  function renderReady(root, user, adminContext) {
    const surface = surfaceForPath(global.location.pathname);
    if (surface === SURFACES.PILOTAGE) {
      const code = selectedPreparationMarket(adminContext);
      if (code) return renderMarketPreparation(root, adminContext, code);
    }
    watchPurposeBox(root, surface);
    markPoste(root, surface);
    if (surface === SURFACES.SETTINGS) return renderSettingsWorkspace(root, user, adminContext);
    if (surface === SURFACES.PROVIDERS_ADMIN) return renderProvidersAdmin(root, user, adminContext);
    if (surface === SURFACES.USERS_ADMIN) return renderUsersAdmin(root, user, adminContext);
    if (surface === SURFACES.ORDER_360) return renderOrder360(root, user);
    if (surface === SURFACES.CLIENT_INDEX) return renderClientIndexShell(root, user, adminContext);
    if (surface === SURFACES.CLIENT_360) return renderClient360(root, user, adminContext);
    if (surface === SURFACES.PRODUCT_360) return renderProduct360(root, user, adminContext);
    if (surface === SURFACES.SUPPLIER_360) return renderSupplier360(root, user);
    if (surface === SURFACES.OPERATIONS_WORKSPACE) return renderOperationsWorkspaceShell(root, user, adminContext);
    if (surface === SURFACES.SHIPPING_CUSTOMS_WORKSPACE) return renderShippingCustomsWorkspaceShell(root, user, adminContext);
    if (surface === SURFACES.CATALOG_WORKSPACE) return renderCatalogWorkspace(root, user, adminContext);
    if (surface === SURFACES.ACCOUNTING_WORKSPACE) return renderFinanceAccountingWorkspaceShell(root, user, adminContext);
    if (surface === SURFACES.SOURCING_WORKSPACE) return renderSourcingWorkspace(root, user);
    if (surface === SURFACES.PURCHASING_WORKSPACE) return renderPurchasingWorkspace(root, user);
    if (surface === SURFACES.IMPORT_RUNTIME) return renderImportRuntime(root, user);
    if (surface === SURFACES.HUB_LIVE) return renderHubLive(root, user, adminContext);
    if (surface === SURFACES.HUB_V42) return renderHubV42(root);
    if (surface === SURFACES.HUB_WORKSTATION) return renderHubWorkstation(root, user, adminContext);
    if (surface === SURFACES.RELAIS_LIVE) return renderRelayLive(root, user, adminContext);
    if (surface === SURFACES.PRICING_WORKSPACE) return renderPricingWorkspaceShell(root, user, adminContext);
    if (surface === SURFACES.ACTION_CENTER) return renderActionCenter(root, user);
    if (surface === SURFACES.DEMO) return renderDemo(root, user);
    if (surface === SURFACES.COMMERCE) return renderCommerceShell(root, user, adminContext);
    if (surface === SURFACES.ORDERS) return renderOrdersShell(root, user, adminContext);
    if (surface === SURFACES.OPERATIONS) return renderOperationsShell(root, user, adminContext);
    if (surface === SURFACES.FINANCE) return renderFinanceShell(root, user, adminContext);
    return renderPilotageShell(root, user, adminContext);
  }

  function legacyMarketAutonomyTarget(user, adminContext, search, hash) {
    const params=new URLSearchParams(String(search||''));
    if(params.get('legacy_market_autonomy')!=='1') return null;
    params.delete('legacy_market_autonomy');
    const anchor=String(hash||'').replace(/^#/,'');
    const routes={
      'market-team':'/admin/users',
      'market-network':'/admin/providers','market-providers':'/admin/providers',
      'market-cash-control':'/admin/settings',
      'market-local-offer':'/admin/workspaces/catalog',
      'market-local-prices':'/admin/workspaces/pricing',
      'market-settlement':'/admin/finance',
    };
    const requested=params.get('market');
    const access=adminContext?.access;
    const code=requested||access?.defaultMarket;
    const allowed=code&&access?.allowedMarkets?.includes(code);
    const caps=allowed?(access?.delegatedCapabilities?.[code]||[]):[];
    let destination=routes[anchor]||'/admin/workspaces/pricing';
    if(!routes[anchor]&&user?.role==='market_operator'&&allowed&&!caps.includes('pricing.read')) {
      const choices=[
        ['network.read','/admin/providers'],['provider.manage','/admin/providers'],
        ['team.read','/admin/users'],['catalog.read','/admin/workspaces/catalog'],
        ['finance.read','/admin/finance'],['market_config.read','/admin/settings'],
        ['client.read','/admin/clients'],['operations.read','/admin/operations'],
        ['dashboard.market.read','/admin/pilotage'],
      ];
      destination=choices.find(([cap])=>caps.includes(cap))?.[1]||destination;
    }
    return destination+(params.toString()?'?'+params.toString():'')+(routes[anchor]?'#'+anchor:'');
  }

  async function boot() {
    const root = document.getElementById('canonical-admin-root');
    if (!root) throw new Error('canonical_admin_root_missing');
    const user = await requireSession();
    const embeddedPricing = isV44PricingEmbedded();
    if (embeddedPricing && !['admin','market_operator'].includes(user?.role)) {
      root.replaceChildren(textNode(global.document,'p','kmc-workspace-note','Atelier économique indisponible pour ce profil.'));
      return user;
    }

    // `/admin` est l'unique porte d'entrée interne. Une session déjà ouverte
    // doit obtenir exactement la même landing métier qu'une session qui vient
    // de passer par /login.html, avant tout chargement d'un AdminContext qui
    // pourrait ne pas appartenir au rôle (Hub, Relais, Finance, etc.).
    const entryPath = String(global.location.pathname || '');
    if (entryPath === '/admin' || entryPath === '/admin/') {
      const landing = defaultLandingSurface(user);
      if (landing !== entryPath) {
        global.location.replace(landing);
        return user;
      }
    }

    const surface = surfaceForPath(global.location.pathname);
    // Ancien écran Hub & Relais retiré : l'URL historique mène à l'exécution Hub live / Relais live.
    if (surface === SURFACES.OPERATIONS_WORKSPACE) {
      global.location.replace(operationsWorkspaceTarget(user));
      return user;
    }
    const adminContext = ((surface === SURFACES.CATALOG_WORKSPACE && !isMarketCatalogLens(user)) || surface === SURFACES.SOURCING_WORKSPACE || surface === SURFACES.PURCHASING_WORKSPACE || surface === SURFACES.IMPORT_RUNTIME || (surface === SURFACES.HUB_WORKSTATION && user?.role !== 'market_operator') || (surface === SURFACES.ACTION_CENTER && user?.role !== 'market_operator') || (surface === SURFACES.SETTINGS && !isMarketAdministrationLens(user, null)))
      ? null
      : await requireAdminContext();
    global.KOMERCE_CANONICAL_AUTH_USER = user;
    global.KOMERCE_CANONICAL_ADMIN_CONTEXT = adminContext;
    const legacyTarget=legacyMarketAutonomyTarget(user,adminContext,global.location.search,global.location.hash);
    if(legacyTarget){global.location.replace(legacyTarget);return user;}

    // La navigation se monte automatiquement sur DOMContentLoaded mais le
    // user n'est pas encore résolu à ce moment (session asynchrone). On la
    // remonte ici avec le user authentifié pour que le filtrage par rôle
    // (masquage des utilités admin-only pour market_operator) s'applique.
    if (global.KomerceCanonicalNavigation && !embeddedPricing) {
      const navEl = global.document.getElementById('canonical-admin-navigation');
      if (navEl && navEl.parentNode) navEl.parentNode.removeChild(navEl);
      global.KomerceCanonicalNavigation.mount({ user, surface, adminContext });
    }

    // Landing intelligente : si la surface courante appartient à un domaine
    // N1 (docs/doctrine/ADMIN_NAVIGATION_DOCTRINE_V2.md) que ce rôle ne peut
    // pas voir, ou à un espace N2 non autorisé au sein d'un domaine par
    // ailleurs visible (ex. agent_relais sur Expéditions & Douane), on
    // redirige vers sa landing plutôt que de rendre une vue qui va 403.
    // Dashboard est toujours autorisé pour tout rôle connu de ALLOWED_ROLES,
    // donc la landing elle-même ne peut jamais redéclencher cette redirection.
    if (global.KomerceCanonicalNavigation
      && typeof global.KomerceCanonicalNavigation.visibleNavigationFor === 'function'
      && typeof global.KomerceCanonicalNavigation.activePrimarySurface === 'function') {
      const nav = global.KomerceCanonicalNavigation;
      const visibleDomains = nav.visibleNavigationFor(user, adminContext);
      const visibleDomainIds = visibleDomains.map(domain => domain.id);
      const activeDomainId = nav.activePrimarySurface(surface);
      let authorized = visibleDomainIds.includes(activeDomainId);

      if (authorized && typeof nav.activeSpaceFor === 'function' && typeof nav.visibleSpacesFor === 'function') {
        const activeSpaceId = nav.activeSpaceFor(surface);
        if (activeSpaceId) {
          const activeDomain = visibleDomains.find(domain => domain.id === activeDomainId);
          const visibleSpaceIds = nav.visibleSpacesFor(activeDomain, user && user.role).map(space => space.id);
          authorized = visibleSpaceIds.includes(activeSpaceId);
        }
      }

      // The agent Action Center is an explicit role-scoped workspace, not
      // a Dashboard N1 grant. Its visible sidebar link must not bounce back
      // to Hub/Relais landing. All API authority remains server-side.
      if (!authorized && surface === SURFACES.ACTION_CENTER
        && typeof nav.canAccessSurface === 'function') {
        authorized = nav.canAccessSurface(user, surface);
      }
      if (user?.role === 'market_operator' && typeof nav.canAccessSurface === 'function') {
        authorized = nav.canAccessSurface(user, surface, adminContext);
      }
      if (!authorized) {
        if (embeddedPricing) {
          root.replaceChildren(textNode(global.document,'p','kmc-workspace-note','Aucun accès autorisé à cet atelier.'));
          return user;
        }
        const landing = user?.role === 'market_operator'
          ? nav.sidebarGroupsFor?.(user,adminContext).flatMap(group=>group.items)
              .find(item=>item.href!==global.location.pathname && (item.capability||item.capabilitiesAny))?.href
          : defaultLandingSurface(user);
        if (landing && landing !== global.location.pathname) global.location.replace(landing);
        else { root.replaceChildren(textNode(global.document,'p','kmc-workspace-note','Aucun accès autorisé à cette rubrique.')); }
        return user;
      }
    }

    if (embeddedPricing) {
      global.document.body.setAttribute('data-v44-atelier-embedded','1');
      wireV44PricingLinks(global.document);
    }
    await renderReady(root, user, adminContext);
    return user;
  }

  /** Une panne au démarrage se voit : jamais « Chargement… » sans fin. */
  function showBootFailure() {
    const root = global.document?.getElementById('canonical-admin-root');
    // Un écran qui a déjà expliqué sa propre panne garde son message, plus précis.
    if (!root || !/Vérification de votre session/.test(root.textContent || '')) return;
    const note = textNode(global.document, 'p', 'kmc-workspace-note', 'Votre espace n’a pas pu s’ouvrir. Rechargez la page ; si le problème continue, prévenez votre responsable.');
    note.setAttribute('role', 'alert');
    root.replaceChildren(note);
  }

  global.KomerceCanonicalAdmin = {
    SURFACES,
    boot,
    requireSession,
    resolveDelegatedPortalUser,
    requireAdminContext,
    surfaceForPath,
    marketDisplayName,
    regionFlagEmoji,
    marketChoices,
    initialRequestedMarket,
    explicitMarketState,
    mountMarketSelector,
    renderPilotage,
    renderCommerce,
    renderOperations,
    renderFinance,
    renderOperationsWorkspace,
    renderShippingCustomsWorkspace,
    renderCatalogWorkspace,
    isMarketCatalogLens,
    isMarketAdministrationLens,
    legacyMarketAutonomyTarget,
    renderSourcingWorkspace,
    renderImportRuntime,
    renderHubLive,
    renderHubExecution,
    renderRelayLive,
    renderPricingWorkspace,
    renderActionCenter,
    renderFinanceAccountingWorkspace,
    renderOrder360,
    renderClientIndex,
    renderClient360,
    renderProduct360,
    renderMarketSurfaceShell,
    renderPilotageShell,
    renderCommerceShell,
    renderClientIndexShell,
    renderOperationsShell,
    renderFinanceShell,
    renderOperationsWorkspaceShell,
    operationsWorkspaceTarget,
    renderShippingCustomsWorkspaceShell,
    renderFinanceAccountingWorkspaceShell,
    renderPricingWorkspaceShell,
    isV44PricingEmbedded,
    renderDemo,
    renderReady,
    renderMarketPreparation,
    mountPurposeBox,
    watchPurposeBox,
    SCREEN_PURPOSE,
    ROLE_DEFAULT_LANDING,
    defaultLandingSurface,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      boot().catch(err => {
        if (err.message !== 'unauthorized' && err.message !== 'forbidden') {
          console.error('[canonical-admin] bootstrap failed', err);
          showBootFailure();
        }
      });
    }, { once: true });
  } else {
    boot().catch(err => {
      if (err.message !== 'unauthorized' && err.message !== 'forbidden') {
        console.error('[canonical-admin] bootstrap failed', err);
        showBootFailure();
      }
    });
  }
})(window);