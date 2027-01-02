/**
 * @komerce-arch
 * @role          canonical-product-360-entity
 * @domain        admin-dashboard
 * @layer         ui-orchestration
 * @criticality   medium
 * @inputs        canonical_admin_session, product_ref
 * @outputs       canonical_product_360, supplier_purchasing_mode_evidence
 * @depends       primitives, navigation
 * @used-by       canonical admin entrypoint
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      entity_360_reunites_without_recomputing, canonical_admin_no_legacy_imports, product_ref_is_business_identity
 * @impact-areas  admin-dashboard, catalog, commerce, inventory, sourcing, economic-engine, supplier-connectivity, purchasing
 * @version       2026-08
 */

'use strict';

(function initProduct360(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomerceCanonicalProduct360 = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createProduct360() {
  const ENDPOINT_PREFIX = '/api/admin/entities/products/';

  function contextualHref(path, returnTo, label) {
    const nav = globalThis.KomerceCanonicalNavigation;
    return nav && typeof nav.withReturnTo === 'function'
      ? nav.withReturnTo(path, returnTo, label)
      : path;
  }

  function productRefFromPath(pathname) {
    const match = String(pathname || '').match(/^\/admin\/products\/([^/]+)$/);
    if (!match) return null;
    try { return decodeURIComponent(match[1]); } catch (_) { return null; }
  }

  function formatNumber(value, digits = 0) {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits }).format(n);
  }

  function formatKmf(value) {
    return `${formatNumber(value)} KMF`;
  }

  function formatAed(value) {
    return `${formatNumber(value, 2)} AED`;
  }

  function formatDate(value) {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(date);
  }

  function text(doc, tag, className, value) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    node.textContent = value == null ? '' : String(value);
    return node;
  }

  function marketLabel(scope) {
    const markets = scope && Array.isArray(scope.markets) ? scope.markets : [];
    if (!markets.length) return scope && scope.mode === 'global' ? 'Global' : 'Périmètre autorisé';
    return markets.map(row => row.code || row.name).filter(Boolean).join(' · ');
  }

  function createHeader(doc, payload) {
    const product = payload.product || {};
    const header = doc.createElement('header');
    header.className = 'kmc-entity-header';
    header.appendChild(text(doc, 'span', 'kmc-entity-kicker', 'PRODUCT 360'));
    header.appendChild(text(doc, 'h1', 'kmc-entity-title', product.name || product.product_ref || 'Produit'));
    header.appendChild(text(
      doc,
      'p',
      'kmc-entity-subtitle',
      [product.product_ref, product.category, product.inventory_model, marketLabel(payload.scope)].filter(Boolean).join(' · ')
    ));

    const nav = doc.createElement('nav');
    nav.className = 'kmc-entity-nav';
    const catalogHref = product.product_ref
      ? `/admin/workspaces/catalog?product_ref=${encodeURIComponent(product.product_ref)}`
      : '/admin/workspaces/catalog';
    const pricingHref = product.product_ref
      ? `/admin/workspaces/pricing?product_ref=${encodeURIComponent(product.product_ref)}`
      : '/admin/workspaces/pricing';
    [
      ['/admin/commerce', 'Commerce'],
      [catalogHref, 'Catalogue'],
      ['/admin/workspaces/sourcing', 'Sourcing'],
      [pricingHref, 'Pricing'],
    ].forEach(([href, label]) => {
      const link = text(doc, 'a', 'kmc-entity-nav-link', label);
      link.setAttribute('href', href);
      nav.appendChild(link);
    });
    header.appendChild(nav);
    return header;
  }

  function metricItems(payload) {
    const summary = payload.summary || {};
    const economics = payload.economics || {};
    const central = payload.central || {};

    return [
      { key: 'stock', label: 'Stock', value: formatNumber(summary.stock_total), tone: Number(summary.stock_total) <= 0 ? 'warning' : 'neutral' },
      { key: 'sold', label: 'Qté vendue', value: formatNumber(summary.quantity_sold) },
      { key: 'revenue', label: 'CA observé', value: formatKmf(summary.revenue_kmf) },
      { key: 'orders', label: 'Commandes', value: formatNumber(summary.orders_count) },
      {
        key: 'margin',
        label: 'Marge estimée persistée',
        value: formatKmf(economics.estimated_margin_kmf),
        tone: Number(economics.estimated_margin_kmf) < 0 ? 'critical' : 'neutral',
      },
      central.visibility === 'global'
        ? { key: 'suppliers', label: 'Fournisseurs', value: formatNumber(summary.suppliers) }
        : { key: 'central', label: 'Sourcing & audit', value: 'Central uniquement' },
    ];
  }

  function renderTableSection(rootNode, ui, options) {
    const section = ui.Section.create({ title: options.title, description: options.description });
    rootNode.appendChild(section.element);
    ui.DataTable.render(section.slot, {
      columns: options.columns,
      rows: options.rows,
      emptyText: options.emptyText,
    });
  }

  function variantLabel(combo) {
    if (!combo || typeof combo !== 'object') return 'Défaut';
    return Object.entries(combo).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'Défaut';
  }

  function purchasingModeLabel(mode) {
    if (!mode || mode.resolution !== 'RECORDED') return mode && mode.resolution || 'NO_RECORD';
    return [mode.availability, mode.highest_proof, mode.environment].filter(Boolean).join(' · ');
  }

  function supplierDrills(suppliers, productRef) {
    const returnTo = `/admin/products/${encodeURIComponent(productRef)}`;
    return (Array.isArray(suppliers) ? suppliers : [])
      .filter(row => row && row.id)
      .map(row => ({
        label: row.name || row.platform || String(row.id).slice(0, 8),
        href: contextualHref(
          `/admin/suppliers/${encodeURIComponent(row.id)}`,
          returnTo,
          'Retour au produit'
        ),
      }));
  }


  // ── Fil P1 par marché : prix pays → exposition, statuts lus tels que fournis par le serveur ──
  const PRICE_STATUS_LABELS = Object.freeze({
    DRAFT_PENDING_GATE: 'Brouillon · gate économique à passer',
    LOCAL_AUTHORIZED_PENDING_CUTOVER: 'Autorisé · activation en attente',
    LOCAL_ACTIVE: 'Actif',
  });

  function formatLocalPrice(price) {
    const amount = price && price.amount;
    if (amount == null || !Number.isFinite(Number(amount))) return '';
    return `${formatNumber(amount, 2)} ${price.currency || ''}`.trim();
  }

  // Étape suivante : simple lecture de l'état serveur (aucun calcul). Le lien n'existe que si la capability de l'étape
  // est accordée sur ce marché ; sinon l'état reste affiché sans action.
  function marketThreadNextStep(row, productRef, adminContext) {
    const nav = globalThis.KomerceCanonicalNavigation;
    if (!nav || typeof nav.hasCapability !== 'function' || !row || !row.market || !row.market.code) return null;
    const code = row.market.code;
    const price = row.price || {};
    const back = `/admin/products/${encodeURIComponent(productRef)}`;
    if (price.status !== 'LOCAL_ACTIVE') {
      if (!nav.hasCapability(adminContext, 'pricing.decide', code)) return null;
      const href = `/admin/workspaces/pricing?${new URLSearchParams({ product_ref: productRef, market: code }).toString()}`;
      return { label: price.status ? 'Continuer → Atelier des prix' : 'Définir le prix → Atelier des prix', href: contextualHref(href, back, 'Retour au produit') };
    }
    if (!(row.exposure && row.exposure.commercial_exposure === 'ENABLED')) {
      if (!nav.hasCapability(adminContext, 'catalog.expose', code)) return null;
      const href = `/dashboards/canonical/market-catalog.html?${new URLSearchParams({ market: code, product_ref: productRef }).toString()}`;
      return { label: 'Continuer → Catalogue pays', href: contextualHref(href, back, 'Retour au produit') };
    }
    return null;
  }

  function marketThreadRows(payload, adminContext) {
    const productRef = payload && payload.product && payload.product.product_ref;
    return (Array.isArray(payload && payload.market_thread) ? payload.market_thread : []).map(row => {
      const price = row.price || {};
      const exposure = row.exposure || {};
      const localPrice = formatLocalPrice(price);
      return {
        market: [row.market && row.market.code, row.market && row.market.name].filter(Boolean).join(' · '),
        price: price.status
          ? `${PRICE_STATUS_LABELS[price.status] || price.status}${localPrice ? ` · ${localPrice}` : ''}`
          : 'Aucun prix pays',
        exposure: exposure.commercial_exposure === 'ENABLED'
          ? 'Exposé'
          : (exposure.decision_recorded ? 'Non exposé (décision enregistrée)' : 'Pas encore décidée'),
        buyerVisible: row.buyer_visible === true,
        next: productRef ? marketThreadNextStep(row, productRef, adminContext) : null,
      };
    });
  }

  function renderMarketThread(rootNode, ui, doc, payload, adminContext) {
    if (!Array.isArray(payload && payload.market_thread)) return;
    const rows = marketThreadRows(payload, adminContext);
    const section = ui.Section.create({
      title: 'Fil produit par marché',
      description: 'Prix pays puis exposition au Catalogue pays, tels que décidés dans chaque marché. Un marché sans décision est « pas encore décidé », jamais « refusé ».',
    });
    section.element.id = 'fil-marches';
    rootNode.appendChild(section.element);
    if (!rows.length) {
      const empty = doc.createElement('p');
      empty.className = 'kmc-product-thread-empty';
      empty.textContent = 'Aucun marché actif dans votre périmètre.';
      section.slot.appendChild(empty);
      return;
    }
    const list = doc.createElement('div');
    list.className = 'kmc-product-thread';
    rows.forEach(row => {
      const card = doc.createElement('article');
      card.className = `kmc-product-thread-row${row.buyerVisible ? ' is-live' : ''}`;
      const name = doc.createElement('strong');
      name.textContent = row.market;
      card.appendChild(name);
      [['Prix pays', row.price], ['Exposition', row.exposure]].forEach(([label, value]) => {
        const cell = doc.createElement('span');
        const k = doc.createElement('small');
        k.textContent = label;
        cell.appendChild(k);
        cell.appendChild(doc.createTextNode(value));
        card.appendChild(cell);
      });
      if (row.next) {
        const link = doc.createElement('a');
        link.className = 'kmc-product-thread-next';
        link.setAttribute('data-next-step', '');
        link.setAttribute('href', row.next.href);
        link.textContent = row.next.label;
        card.appendChild(link);
      }
      list.appendChild(card);
    });
    section.slot.appendChild(list);
  }

  function renderPayload(rootNode, ui, doc, payload, adminContext, fetchFn) {
    const product = payload.product || {};
    const inventory = payload.inventory || {};
    const economics = payload.economics || {};
    const central = payload.central || { visibility: 'restricted' };

    rootNode.className = 'kmc-admin-shell kmc-entity-shell';
    rootNode.replaceChildren();
    rootNode.appendChild(createHeader(doc, payload));
    if (payload.quality?.frozen) {
      const banner = text(doc, 'div', 'kmc-entity-quality-alert',
        'VENTE GELÉE · toutes nouvelles commandes bloquées' +
        (payload.quality.hold_comment ? ' · ' + payload.quality.hold_comment : ''));
      banner.setAttribute('data-product-quality-frozen','true');
      rootNode.appendChild(banner);
    } else if (payload.quality?.reports || payload.quality?.note_count_recent) {
      const banner = text(doc, 'div', 'kmc-entity-quality-alert is-signal',
        'Qualité à examiner · ' + Number(payload.quality.reports || 0) +
        ' retour(s) · ' + Number(payload.quality.note_count_recent || 0) + ' remarque(s)');
      banner.setAttribute('data-product-quality-signal','true');
      rootNode.appendChild(banner);
    }

    const metrics = doc.createElement('section');
    metrics.className = 'kmc-entity-metrics';
    rootNode.appendChild(metrics);
    ui.MetricStrip.render(metrics, { items: metricItems(payload) });

    // « Livraison France » : décision centrale, prise sur la fiche produit.
    if (fetchFn && central.visibility === 'global' && globalThis.KomerceCatalogFrance) {
      const france = doc.createElement('div');
      rootNode.appendChild(france);
      globalThis.KomerceCatalogFrance.attach({ doc, panel: france, productRef: product.product_ref, fetchFn });
    }

    renderMarketThread(rootNode, ui, doc, payload, adminContext);

    renderTableSection(rootNode, ui, {
      title: 'Identité catalogue',
      description: 'Référence métier stable Komerce. L’UUID technique n’est jamais exposé.',
      columns: [{ key: 'champ', label: 'Champ' }, { key: 'valeur', label: 'Valeur' }],
      rows: [
        { champ: 'Référence Komerce', valeur: product.product_ref },
        { champ: 'SKU catalogue', valeur: product.sku },
        ...(central.visibility === 'global' ? [{
          champ: 'Approvisionnement par',
          valeur: central.procurement_supplier?.name || 'Fournisseur non renseigné',
        }] : []),
        { champ: 'Catégorie', valeur: [product.category, product.subcategory].filter(Boolean).join(' · ') },
        { champ: 'Prix boutique', valeur: product.price_kmf == null ? 'À définir' : formatKmf(product.price_kmf) },
        { champ: 'Lifecycle', valeur: product.lifecycle_status },
        { champ: 'Actif', valeur: product.is_active ? 'Oui' : 'Non' },
        { champ: 'Disponible', valeur: payload.quality?.frozen ? 'Non · gel qualité' : product.is_available ? 'Oui' : 'Non' },
        { champ: 'Fragilité', valeur: product.fragility },
        { champ: 'Poids', valeur: product.weight_kg == null ? '—' : `${formatNumber(product.weight_kg, 3)} kg` },
        { champ: 'Mis à jour', valeur: formatDate(product.updated_at) },
      ],
      emptyText: 'Aucune identité produit.',
    });

    renderTableSection(rootNode, ui, {
      title: 'Stock & unités vendables',
      description: inventory.model === 'SKU'
        ? 'Mode SKU : product_skus est la source de vérité du stock.'
        : 'Mode LEGACY_VARIANTS : stock historique conservé tant que la bascule SKU n’est pas explicite.',
      columns: [
        { key: 'type', label: 'Type' },
        { key: 'unite', label: 'Unité' },
        { key: 'sku', label: 'SKU' },
        ...(central.visibility === 'global' ? [
          { key: 'procurement_supplier', label: 'Approvisionnement par' },
          { key: 'supplier_unit_ref', label: 'Réf. unité fournisseur' },
          { key: 'supplier_provider', label: 'Provider' },
        ] : []),
        { key: 'stock', label: 'Stock', align: 'right' },
        { key: 'prix', label: 'Prix', align: 'right' },
      ],
      rows: [
        ...(inventory.skus || []).map(row => ({
          type: inventory.model === 'SKU'
            ? (row.is_active ? 'SKU actif' : 'SKU inactif')
            : 'SKU préparé',
          unite: variantLabel(row.variant_combo),
          sku: row.sku || row.supplier_sku,
          ...(central.visibility === 'global' ? {
            procurement_supplier: row.procurement_supplier_name || central.procurement_supplier?.name || '—',
            supplier_unit_ref: row.supplier_unit_ref || '—',
            supplier_provider: row.supplier_provider || '—',
          } : {}),
          stock: formatNumber(row.stock),
          prix: row.price_kmf == null ? 'Prix produit' : formatKmf(row.price_kmf),
        })),
        ...(inventory.variants || []).map(row => ({
          type: 'Variante legacy',
          unite: `${row.variant_type}: ${row.variant_value}`,
          sku: row.sku,
          ...(central.visibility === 'global' ? {
            procurement_supplier: row.procurement_supplier_name || central.procurement_supplier?.name || '—',
            supplier_unit_ref: '—',
            supplier_provider: '—',
          } : {}),
          stock: formatNumber(row.stock),
          prix: row.price_kmf == null ? 'Prix produit' : formatKmf(row.price_kmf),
        })),
      ],
      emptyText: `Aucune unité détaillée. Stock produit : ${formatNumber(inventory.legacy_base_stock)}`,
    });

    renderTableSection(rootNode, ui, {
      title: 'Performance par marché',
      description: payload.scope && payload.scope.mode === 'global'
        ? 'Vue centrale consolidée par marché.'
        : 'Uniquement les ventes rattachées aux marchés autorisés.',
      columns: [
        { key: 'market', label: 'Marché' },
        { key: 'orders', label: 'Commandes', align: 'right' },
        { key: 'qty', label: 'Qté', align: 'right' },
        { key: 'ca', label: 'CA', align: 'right' },
        { key: 'clients', label: 'Clients', align: 'right' },
        { key: 'last', label: 'Dernière vente' },
      ],
      rows: (payload.performance || []).map(row => ({
        market: row.market && (row.market.code || row.market.name),
        orders: formatNumber(row.orders_count),
        qty: formatNumber(row.quantity_sold),
        ca: formatKmf(row.revenue_kmf),
        clients: formatNumber(row.customers_count),
        last: formatDate(row.last_order_at),
      })),
      emptyText: 'Aucune vente visible dans le périmètre.',
    });

    renderTableSection(rootNode, ui, {
      title: 'Vérité économique observée',
      description: 'Uniquement des valeurs persistées par le moteur économique ; aucune marge n’est recalculée dans Product 360.',
      columns: [{ key: 'champ', label: 'Mesure' }, { key: 'valeur', label: 'Valeur' }],
      rows: [
        { champ: 'Lignes imputées', valeur: formatNumber(economics.imputation_lines) },
        { champ: 'Qté couverte', valeur: formatNumber(economics.quantity_costed) },
        { champ: 'CA couvert', valeur: formatKmf(economics.revenue_costed_kmf) },
        { champ: 'Coût landed estimé', valeur: formatKmf(economics.estimated_landed_kmf) },
        { champ: 'Coût business estimé', valeur: formatKmf(economics.estimated_business_kmf) },
        { champ: 'Marge estimée persistée', valeur: formatKmf(economics.estimated_margin_kmf) },
        { champ: 'Marge moyenne persistée', valeur: economics.avg_estimated_margin_pct == null ? '—' : `${formatNumber(economics.avg_estimated_margin_pct, 2)} %` },
        { champ: 'Coût réel alloué', valeur: formatKmf(economics.real_allocated_kmf) },
        { champ: 'Lignes avec coût réel', valeur: formatNumber(economics.real_lines_covered) },
      ],
      emptyText: 'Aucune vérité économique persistée.',
    });

    if (central.visibility === 'global') {
      renderTableSection(rootNode, ui, {
        title: 'Sourcing & fournisseurs',
        description: 'Facette centrale uniquement. Aucun secret API fournisseur n’est exposé.',
        columns: [
          { key: 'supplier', label: 'Fournisseur' },
          { key: 'platform', label: 'Plateforme' },
          { key: 'sku', label: 'SKU fournisseur' },
          { key: 'price', label: 'Prix achat', align: 'right' },
          { key: 'moq', label: 'MOQ', align: 'right' },
          { key: 'priority', label: 'Priorité', align: 'right' },
          { key: 'manual', label: 'Achat manuel' },
          { key: 'auto', label: 'Achat automatique' },
          { key: 'checked', label: 'Dernier contrôle' },
        ],
        rows: (central.suppliers || []).map(row => ({
          supplier: row.name,
          platform: row.platform,
          sku: row.supplier_sku,
          price: formatAed(row.supplier_price_aed),
          moq: formatNumber(row.min_order_qty),
          priority: formatNumber(row.priority),
          manual: purchasingModeLabel(row.purchasing_modes && row.purchasing_modes.manual_procurement),
          auto: purchasingModeLabel(row.purchasing_modes && row.purchasing_modes.auto_order),
          checked: formatDate(row.last_checked_at),
        })),
        emptyText: 'Aucun fournisseur mappé.',
      });

      const supplierLinks = supplierDrills(central.suppliers, product.product_ref);
      const supplierSection = ui.Section.create({
        title: 'Fiches fournisseurs',
        description: 'Navigation vers Supplier 360 en lecture seule, avec retour au produit.',
      });
      rootNode.appendChild(supplierSection.element);
      if (!supplierLinks.length) {
        supplierSection.slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Aucun fournisseur navigable.'));
      } else {
        const nav = doc.createElement('nav');
        nav.className = 'kmc-entity-nav';
        supplierLinks.forEach(item => {
          const link = text(doc, 'a', 'kmc-entity-nav-link', item.label);
          link.setAttribute('href', item.href);
          nav.appendChild(link);
        });
        supplierSection.slot.appendChild(nav);
      }

      renderTableSection(rootNode, ui, {
        title: 'Historique prix',
        description: 'Audit économique central, alimenté par price_history.',
        columns: [
          { key: 'date', label: 'Date' },
          { key: 'old', label: 'Ancien', align: 'right' },
          { key: 'next', label: 'Nouveau', align: 'right' },
          { key: 'source', label: 'Source' },
          { key: 'actor', label: 'Acteur' },
        ],
        rows: (central.price_history || []).map(row => ({
          date: formatDate(row.applied_at),
          old: row.old_price_kmf == null ? '—' : formatKmf(row.old_price_kmf),
          next: row.new_price_kmf == null ? '—' : formatKmf(row.new_price_kmf),
          source: row.source,
          actor: row.applied_by,
        })),
        emptyText: 'Aucun changement de prix audité.',
      });
    } else {
      renderTableSection(rootNode, ui, {
        title: 'Sourcing & audit',
        description: 'Les fournisseurs, prix d’achat et audits catalogue appartiennent au central Komerce.',
        columns: [{ key: 'champ', label: 'Champ' }, { key: 'valeur', label: 'Valeur' }],
        rows: [{ champ: 'Visibilité', valeur: 'Réservée au central Komerce' }],
        emptyText: 'Facette centrale restreinte.',
      });
    }

    renderTableSection(rootNode, ui, {
      title: 'Timeline produit',
      description: 'Chronologie unifiée produite côté serveur à partir des événements autorisés.',
      columns: [
        { key: 'date', label: 'Date' },
        { key: 'type', label: 'Type' },
        { key: 'event', label: 'Événement' },
        { key: 'detail', label: 'Détail' },
      ],
      rows: (payload.timeline || []).map(row => ({
        date: formatDate(row.occurred_at),
        type: row.type,
        event: row.title,
        detail: row.detail,
      })),
      emptyText: 'Aucun événement produit.',
    });
  }

  async function jsonRequest(fetchFn, url) {
    const response = await fetchFn(url, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Erreur HTTP ${response.status}`);
    return body;
  }

  async function mount(options) {
    const rootNode = options.root;
    const doc = options.document;
    const ui = options.ui;
    const fetchFn = options.fetch;
    const productRef = options.productRef || productRefFromPath(options.pathname || '');

    if (!rootNode) throw new Error('canonical_product_360_root_missing');
    if (!ui || !ui.UIState || !ui.DataTable || !ui.Section || !ui.MetricStrip) {
      throw new Error('canonical_product_360_primitives_missing');
    }
    if (!productRef) throw new Error('canonical_product_360_ref_missing');

    ui.UIState.render(rootNode, 'loading', 'Chargement du produit…');
    try {
      const endpoint = ENDPOINT_PREFIX + encodeURIComponent(productRef);
      const payload = await jsonRequest(fetchFn, endpoint);
      renderPayload(rootNode, ui, doc, payload, options.adminContext || null, fetchFn);
      return Object.freeze({ payload, endpoint, productRef });
    } catch (error) {
      ui.UIState.render(rootNode, 'error', error.message);
      throw error;
    }
  }

  return Object.freeze({
    ENDPOINT_PREFIX,
    productRefFromPath,
    formatNumber,
    formatKmf,
    formatAed,
    formatDate,
    marketLabel,
    variantLabel,
    supplierDrills,
    purchasingModeLabel,
    metricItems,
    marketThreadRows,
    marketThreadNextStep,
    renderPayload,
    jsonRequest,
    mount,
  });
});
