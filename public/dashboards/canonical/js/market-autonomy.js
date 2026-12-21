/**
 * @komerce-arch
 * @role          market-country-autonomy-test-ui
 * @domain        admin-dashboard
 * @layer         ui-workspace
 * @criticality   medium
 * @inputs        server_admin_context, market_pricing_projection, market_price_decisions, activation_preview
 * @outputs       local_price_decision_ui, activation_ui, capability_evidence
 * @depends       /api/admin/dashboard/context, /api/admin/workspaces/pricing/market/:marketCode
 * @used-by       /dashboards/canonical/market-autonomy.html
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      server_scope_is_authority, country_manager_owns_local_strategy, local_active_implies_market_catalog_entry
 * @impact-areas  admin-dashboard, market, pricing
 * @version       2026-09
 */

'use strict';

(function bootMarketAutonomy(global) {
  function createInstance(root, { embedded = false, selectedMarket = null } = {}) {

  function el(tag, className, value) {
    const node = global.document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = String(value);
    return node;
  }

  function fmt(value, currency) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    try {
      return new Intl.NumberFormat('fr-FR', {
        style: 'currency',
        currency,
        maximumFractionDigits: currency === 'KMF' || currency === 'XAF' ? 0 : 2,
      }).format(n);
    } catch (_) {
      return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n)} ${currency || ''}`.trim();
    }
  }

  async function request(url, options = {}) {
    const response = await global.fetch(url, {
      method: options.method || 'GET',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(options.body == null ? {} : { 'Content-Type': 'application/json' }),
      },
      body: options.body == null ? undefined : JSON.stringify(options.body),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.error || `HTTP ${response.status}`);
      error.status = response.status;
      error.code = body.code || null;
      throw error;
    }
    return body;
  }

  // L1 : aucun repli sur le premier marché autorisé (CG pour un admin global).
  function explicitMarket(context) {
    const contract = global.KomerceAdminContext;
    if (!contract || typeof contract.resolveExplicitMarket !== 'function') throw new Error('Contrat de contexte marché indisponible.');
    return contract.resolveExplicitMarket(context, embedded ? '?market=' + encodeURIComponent(selectedMarket || '') : global.location.search);
  }

  function marketFromContext(context) {
    return explicitMarket(context).marketCode;
  }

  function renderMarketPrompt(explicit) {
    root.className = 'canonical-boot';
    root.replaceChildren();
    root.appendChild(el('p', 'canonical-eyebrow', 'KOMERCE · AUTONOMIE PAYS'));
    root.appendChild(el('h1', '', 'Autonomie pays'));
    global.KomerceMarketPrompt.render(global.document, root, {
      state: explicit.state,
      requested: explicit.requested,
    });
  }

  function feedback(message, tone) {
    const node = root.querySelector('[data-autonomy-feedback]');
    if (!node) return;
    node.className = `kmc-workspace-feedback${tone ? ` is-${tone}` : ''}`;
    node.textContent = message || '';
  }

  function capabilityCard(label, available, detail) {
    const card = el('article', 'kmc-workspace-action-card');
    card.appendChild(el('strong', '', label));
    card.appendChild(el('span', '', available ? 'Disponible ✓' : 'Bloqué / non livré'));
    if (detail) card.appendChild(el('small', '', detail));
    return card;
  }

  function renderHeader(context, marketCode, workspace) {
    const access = workspace.access || {};
    const scope = workspace.scope || {};
    const header = el('header', 'kmc-workspace-header');
    const copy = el('div');
    copy.appendChild(el('span', 'kmc-workspace-kicker', 'GESTION DU MARCHÉ'));
    copy.appendChild(el('h1', 'kmc-workspace-title', `${scope.market_name || marketCode}`));
    copy.appendChild(el('p', 'kmc-workspace-subtitle', `Prix et décisions commerciales · ${scope.market_currency || '—'}${access.read_only ? ' · Consultation' : ''}`));
    header.appendChild(copy);

    const nav = el('nav', 'kmc-workspace-nav');
    const dashboard = el('a', 'kmc-workspace-nav-link', 'Vue d’ensemble');
    dashboard.href = '/admin/pilotage';
    nav.appendChild(dashboard);
    const workshop = el('a', 'kmc-workspace-nav-link', 'Atelier des coûts');
    workshop.href = `/admin/workspaces/pricing?market=${encodeURIComponent(marketCode)}`;
    nav.appendChild(workshop);
    const buyer = el('a', 'kmc-workspace-nav-link', 'Voir la boutique');
    buyer.href = `/?market=${encodeURIComponent(marketCode)}`;
    buyer.target = '_blank';
    nav.appendChild(buyer);
    header.appendChild(nav);

    const status = el('div', 'kmc-workspace-feedback', '');
    status.dataset.autonomyFeedback = '';
    status.setAttribute('role', 'status');
    header.appendChild(status);
    root.appendChild(header);
  }

  function renderCapabilities(workspace) {
    const access = workspace.access || {};
    const caps = workspace.capabilities || {};
    const section = el('details', 'kmc-section kmc-autonomy-access');
    section.appendChild(el('summary', 'kmc-section-title', 'Autorisations et accès'));
    const grid = el('div', 'kmc-workspace-actions-grid');
    grid.appendChild(capabilityCard('Lire le modèle pays', true, `scope ${workspace.scope && workspace.scope.market_code || '—'}`));
    grid.appendChild(capabilityCard('Simuler l’impact', Boolean(caps.simulation), 'Viewer et manager · lecture seule.'));
    grid.appendChild(capabilityCard('Modifier les coûts locaux', Boolean(caps.cost_overrides), access.read_only ? 'Viewer : refus serveur.' : 'Manager : override marché audité.'));
    grid.appendChild(capabilityCard('Décider un prix local', Boolean(caps.local_price_drafts), 'La décision reste locale au marché.'));
    grid.appendChild(capabilityCard('Prévisualiser le gate', Boolean(caps.local_price_activation_preview), 'CDR + position + couverture marché.'));
    grid.appendChild(capabilityCard('Activer le prix acheteur', Boolean(caps.local_price_buyer_activation), caps.local_price_buyer_activation ? 'LOCAL_ACTIVE est consommé par catalogue, liste et commande.' : 'Cutover fermé.'));
    section.appendChild(grid);
    root.appendChild(section);
  }

  function previewSummary(preview) {
    const economics = preview.economics || {};
    const gate = preview.market_gate || {};
    const activation = preview.activation || {};
    const ratio = gate.coverage_ratio == null ? '—' : Number(gate.coverage_ratio).toFixed(3);
    return [
      `Prix projeté : ${fmt(economics.projected_price_kmf, 'KMF')}`,
      `Coût rendu : ${fmt(economics.cdr_complete_kmf, 'KMF')}`,
      `Niveau de risque : ${economics.strategy_risk || '—'}`,
      `Couverture économique : ${gate.decision_status || '—'} (${ratio})`,
      activation.allowed ? `Activation possible · ${activation.reason}` : `Activation impossible · ${activation.reason}`,
    ].join(' · ');
  }

  function renderPrices(marketCode, workspace, pricePayload) {
    const section = el('section', 'kmc-section kmc-autonomy-prices');
    section.id = 'market-local-prices';
    section.appendChild(el('h2', 'kmc-section-title', 'Prix des produits'));
    section.appendChild(el('p', 'kmc-workspace-note', 'Définissez le prix de vente sur ce marché. Le prix global reste inchangé.'));
    const catalog = el('a', 'kmc-autonomy-catalog-link', 'Gérer les produits en vente');
    catalog.href = '/admin/workspaces/catalog?market=' + encodeURIComponent(marketCode);
    if (!workspace.preparation_only) section.appendChild(catalog);

    const toolbar = el('div', 'kmc-autonomy-toolbar');
    const search = global.document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Rechercher un produit ou une référence';
    search.setAttribute('aria-label', 'Rechercher un produit');
    const filter = global.document.createElement('select');
    filter.setAttribute('aria-label', 'Filtrer les décisions de prix');
    [['all', 'Tous les produits'], ['missing', 'Prix à définir'], ['draft', 'À activer'], ['active', 'Prix actifs']].forEach(pair => {
      const option = el('option', '', pair[1]);
      option.value = pair[0];
      filter.appendChild(option);
    });
    const count = el('span', 'kmc-autonomy-count', '');
    toolbar.appendChild(search);
    toolbar.appendChild(filter);
    toolbar.appendChild(count);
    section.appendChild(toolbar);
    const entries = [];
    function applyFilter() {
      const term = String(search.value || '').trim().toLocaleLowerCase('fr');
      // Au-dela des 100 premiers produits charges, une recherche rend les produits correspondants (50 max) :
      // un produit du marche reste atteignable depuis l'ecran, sans nouvelle lecture serveur.
      if (term && allProducts.length > 100) {
        allProducts.slice(100).filter(row => [row.product_ref, row.name, row.category].join(' ').toLocaleLowerCase('fr').includes(term)).slice(0, 50).forEach(addRow);
      }
      let visible = 0;
      entries.forEach(entry => {
        const found = !term || entry.text.includes(term);
        const show = found && (filter.value === 'all' || filter.value === entry.state);
        entry.node.hidden = !show;
        if (show) visible += 1;
      });
      count.textContent = visible + ' produit' + (visible > 1 ? 's' : '') + ' affiché' + (visible > 1 ? 's' : '') + ((pricePayload.products || []).length > 100 ? ' · 100 premiers produits chargés' : '');
    }
    search.addEventListener('input', applyFilter);
    filter.addEventListener('change', applyFilter);

    const tableWrap = el('div', 'kmc-workspace-table-wrap kmc-autonomy-list');
    const table = el('table', 'kmc-workspace-table kmc-autonomy-table');
    table.innerHTML = '<thead><tr><th>Produit</th><th>Prix global</th><th>Prix du marché</th><th>Situation</th><th>Motif</th><th>Actions</th></tr></thead>';
    const tbody = global.document.createElement('tbody');
    const canManage = Boolean(workspace.capabilities && workspace.capabilities.local_price_drafts);

    const allProducts = pricePayload.products || [];
    const rendered = new Set();
    const addRow = row => {
      if (rendered.has(row.product_ref)) return;
      rendered.add(row.product_ref);
      const tr = global.document.createElement('tr');
      tr.className = 'kmc-autonomy-row';
      tr.dataset.autonomyRow = row.product_ref;
      const state = row.decision_status === 'LOCAL_ACTIVE' ? 'active' : row.local_price != null ? 'draft' : 'missing';
      const product = el('td');
      product.title = row.name || row.product_ref || '';
      product.appendChild(el('strong', 'kmc-autonomy-product-title', row.name || row.category || 'Produit'));
      product.appendChild(el('small', 'kmc-autonomy-ref', row.product_ref));
      tr.appendChild(product);
      const globalPrice = Number(row.global_price_kmf);
      const globalPriceLabel = row.global_price_kmf == null || row.global_price_kmf === ''
        || !Number.isFinite(globalPrice) || globalPrice <= 0
        ? 'Non renseigné'
        : `${new Intl.NumberFormat('fr-FR').format(globalPrice)} KMF`;
      tr.appendChild(el('td', 'kmc-autonomy-global-price', globalPriceLabel));

      const localCell = el('td');
      localCell.appendChild(el('strong', 'kmc-autonomy-saved-price', row.local_price == null ? 'À définir' : fmt(row.local_price, pricePayload.market.currency)));
      const input = global.document.createElement('input');
      input.type = 'number';
      input.min = '0.0001';
      input.step = pricePayload.market.currency === 'KMF' || pricePayload.market.currency === 'XAF' ? '1' : '0.01';
      input.value = row.local_price == null ? '' : row.local_price;
      input.placeholder = pricePayload.market.currency;
      input.disabled = !canManage;
      input.dataset.autonomyField = 'amount';
      localCell.appendChild(input);
      localCell.appendChild(el('small', '', ` ${pricePayload.market.currency}`));
      tr.appendChild(localCell);

      const stateCell = el('td', 'kmc-autonomy-state');
      stateCell.appendChild(el('span', 'kmc-autonomy-status is-' + state, state === 'active' ? 'Prix actif' : state === 'draft' ? 'À activer' : 'Prix à définir'));
      const toggle = el('button', 'kmc-autonomy-toggle', canManage ? 'Gérer le prix' : 'Voir le détail');
      toggle.dataset.autonomyToggle = '';
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.addEventListener('click', () => {
        const open = tr.classList.toggle('is-expanded');
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        toggle.textContent = open ? 'Fermer' : canManage ? 'Gérer le prix' : 'Voir le détail';
        if (open && canManage) input.focus();
      });
      stateCell.appendChild(toggle);
      tr.appendChild(stateCell);

      const reasonCell = el('td', 'kmc-autonomy-reason');
      reasonCell.appendChild(el('label', '', 'Motif de la décision'));
      const reason = global.document.createElement('input');
      reason.type = 'text';
      reason.placeholder = 'Motif de décision';
      reason.value = row.decision_reason || '';
      reason.disabled = !canManage;
      reason.dataset.autonomyField = 'reason';
      reasonCell.appendChild(reason);
      tr.appendChild(reasonCell);

      const actions = el('td', 'kmc-autonomy-actions');
      if (canManage) {
        const save = el('button', 'kmc-workspace-action', 'Enregistrer');
        save.type = 'button';
        save.dataset.autonomyAction = 'save';
        save.addEventListener('click', async () => {
          feedback(`Enregistrement ${row.product_ref}…`);
          try {
            await request(`/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/products/${encodeURIComponent(row.product_ref)}/local-price`, {
              method: 'POST',
              body: { amount: Number(input.value), reason: reason.value, source: 'market_autonomy_ui' },
            });
            feedback(`${row.product_ref} · décision locale enregistrée.`, 'positive');
            await load();
          } catch (error) {
            feedback(`${error.message}${error.code ? ` · ${error.code}` : ''}`, 'critical');
          }
        });
        actions.appendChild(save);
      }

      if (!workspace.preparation_only && row.local_price != null) {
        const preview = el('button', 'kmc-workspace-action is-secondary', 'Vérifier le prix');
        preview.type = 'button';
        preview.dataset.autonomyAction = 'preview';
        preview.addEventListener('click', async () => {
          feedback(`Simulation du gate ${row.product_ref}…`);
          try {
            const result = await request(`/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/products/${encodeURIComponent(row.product_ref)}/local-price/activation-preview`);
            feedback(previewSummary(result), result.activation && result.activation.allowed ? 'positive' : 'critical');
          } catch (error) {
            feedback(`${error.message}${error.code ? ` · ${error.code}` : ''}`, 'critical');
          }
        });
        actions.appendChild(preview);
      }

      if (!workspace.preparation_only && canManage && row.local_price != null && row.decision_status !== 'LOCAL_ACTIVE') {
        const activate = el('button', 'kmc-workspace-action', 'Activer le prix');
        activate.type = 'button';
        activate.dataset.autonomyAction = 'activate';
        activate.addEventListener('click', async () => {
          feedback(`Activation ${row.product_ref}…`);
          try {
            const result = await request(`/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/products/${encodeURIComponent(row.product_ref)}/local-price/activate`, {
              method: 'POST',
              body: { reason: reason.value || 'Activation après simulation', source: 'market_autonomy_ui' },
            });
            feedback(`${row.product_ref} · prix actif et entrée au catalogue ${marketCode} confirmée.`, 'positive');
            await load();
          } catch (error) {
            feedback(`${error.message}${error.code ? ` · ${error.code}` : ''}`, 'critical');
          }
        });
        actions.appendChild(activate);
      }

      if (canManage && row.local_price != null) {
        const reset = el('button', 'kmc-workspace-action is-secondary', 'Revenir au prix global');
        reset.type = 'button';
        reset.addEventListener('click', async () => {
          feedback(`Reset ${row.product_ref}…`);
          try {
            await request(`/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/products/${encodeURIComponent(row.product_ref)}/local-price/reset`, {
              method: 'POST',
              body: { reason: reason.value || 'Retour à la base globale', source: 'market_autonomy_ui' },
            });
            feedback(`${row.product_ref} · retour à la base globale.`, 'positive');
            await load();
          } catch (error) {
            feedback(`${error.message}${error.code ? ` · ${error.code}` : ''}`, 'critical');
          }
        });
        actions.appendChild(reset);
      }

      if (!canManage) actions.appendChild(el('span', 'kmc-workspace-note', 'Viewer · lecture seule'));
      tr.appendChild(actions);
      tbody.appendChild(tr);
      entries.push({
        node: tr,
        state,
        text: [row.product_ref, row.name, row.category].join(' ').toLocaleLowerCase('fr'),
      });
    };
    allProducts.slice(0, 100).forEach(addRow);

    applyFilter();
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    section.appendChild(tableWrap);
    root.appendChild(section);
  }

  // Granular network delegates are not granted the legacy dashboard viewer
  // baseline. A denied dashboard/pricing shell must not hide a network surface
  // that the server explicitly authorizes. The market query is only a locator:
  // the market network GET is the authority check (fail closed).
  async function renderAuthorizedNetworkOnly(error) {
    if (error.status !== 403) return false;
    const marketCode = String(new URLSearchParams(global.location.search).get('market') || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(marketCode)) return false;
    try {
      await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais`);
    } catch (_) {
      return false;
    }
    root.dataset.networkOnlyMarket = marketCode;
    root.className = 'kmc-workspace';
    root.replaceChildren();
    root.appendChild(el('h1', 'kmc-workspace-title', 'Réseau local'));
    root.appendChild(el('p', 'kmc-workspace-note', `Relais du marché ${marketCode} · accès réseau uniquement`));
    return true;
  }

  async function load() {
    try {
      const context = await request('/api/admin/dashboard/context');
      const explicit = explicitMarket(context);
      if (!explicit.marketCode) { if (!embedded) renderMarketPrompt(explicit); return; }
      const marketCode = explicit.marketCode;
      const [workspace, prices] = await Promise.all([
        request(`/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}`),
        request(`/api/admin/workspaces/pricing/market/${encodeURIComponent(marketCode)}/commercial-prices`),
      ]);

      root.className = 'kmc-workspace';
      root.replaceChildren();
      if (embedded) {
        const status = el('div', 'kmc-workspace-feedback', '');
        status.dataset.autonomyFeedback = '';
        status.setAttribute('role', 'status');
        root.appendChild(status);
      } else {
        renderHeader(context, marketCode, workspace);
        renderCapabilities(workspace);
      }
      renderPrices(marketCode, workspace, prices);
    } catch (error) {
      if (embedded) {
        root.replaceChildren();
        if (error.status !== 403) {
          const notice = el('p', 'kmc-workspace-note', 'Prix locaux indisponibles · '+error.message);
          notice.setAttribute('role','status'); root.appendChild(notice);
        }
        return;
      }
      if (!embedded && await renderAuthorizedNetworkOnly(error)) return;
      root.className = 'canonical-boot';
      root.replaceChildren();
      root.appendChild(el('p', 'canonical-eyebrow', 'KOMERCE · AUTONOMIE PAYS'));
      root.appendChild(el('h1', '', 'Accès indisponible'));
      root.appendChild(el('p', '', `${error.message}${error.code ? ` · ${error.code}` : ''}`));
      const login = el('a', 'kmc-workspace-nav-link', 'Se connecter →');
      login.href = '/login.html?next=' + encodeURIComponent(global.location.pathname + global.location.search);
      root.appendChild(login);
    }
  }

  const sectionAnchors = new Set(['market-team', 'market-network', 'market-providers', 'market-cash-control']);
  function scrollToRequestedSection() {
    let id = String(global.location.hash || '').replace(/^#/, '');
    try { id = decodeURIComponent(id); } catch (_) { return false; }
    if (!sectionAnchors.has(id)) return false;
    const target = global.document.getElementById(id);
    if (!target || !root.contains(target)) return false;
    target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return true;
  }

  const anchorObserver = !embedded && typeof global.MutationObserver === 'function'
    ? new global.MutationObserver(() => {
      if (scrollToRequestedSection()) anchorObserver.disconnect();
    })
    : null;
  anchorObserver?.observe(root, { childList: true, subtree: true });
  if (!embedded) global.addEventListener?.('hashchange', () => {
    if (!scrollToRequestedSection()) anchorObserver?.observe(root, { childList: true, subtree: true });
  });

  return Object.freeze({ mount: load });
  }
  global.KomerceMarketLocalPrices = Object.freeze({
    mount: ({ root, marketCode } = {}) => {
      if (!root || !marketCode) throw new Error('market_local_prices_scope_required');
      const host = global.document.createElement('div');
      host.id = 'market-autonomy-root'; // reuse price editor styles and selectors
      root.replaceChildren(host);
      return createInstance(host, { embedded: true, selectedMarket: marketCode }).mount()
        .then(() => { if (!host.children.length) host.remove(); });
    },
  });
  const standalone = global.document && global.document.getElementById('market-autonomy-root');
  if (standalone) createInstance(standalone).mount();
})(globalThis);
