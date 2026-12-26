/**
 * @komerce-arch
 * @role          canonical-operations-decision-view
 * @domain        admin-dashboard
 * @layer         ui-orchestration
 * @criticality   medium
 * @inputs        canonical_operations_payload, decision_primitives
 * @outputs       decision_first_operations_dom
 * @depends       operations, primitives, decision-primitives
 * @used-by       canonical admin Operations runtime
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      dashboard_no_business_recompute, decision_first_dashboard_visuals
 * @impact-areas  admin-dashboard, operations, logistics
 * @version       2026-09
 */
'use strict';

(function initOperationsDecision(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && root.KomerceCanonicalOperations && root.KomerceDecisionUI) {
    root.KomerceCanonicalOperations = api.enhance(root.KomerceCanonicalOperations, root.KomerceDecisionUI);
  }
})(typeof globalThis !== 'undefined' ? globalThis : null, function createOperationsDecision() {
  'use strict';

  function text(doc, tag, className, value) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = String(value);
    return node;
  }

  function kpi(payload, key) {
    return (Array.isArray(payload && payload.kpis) ? payload.kpis : [])
      .find(item => item && item.key === key) || null;
  }

  function displayMetric(base, item) {
    if (!item || item.value == null) return '—';
    if (item.unit === '%') return `${base.formatNumber(item.value)} %`;
    if (item.unit === 'KMF') return `${base.formatNumber(item.value, 0)} KMF`;
    return base.formatNumber(item.value, 0);
  }

  function severity(row) {
    const raw = row && row.severity;
    if (raw === 'urgent' || raw === 'critical') return 'critical';
    if (raw === 'warning') return 'warning';
    return 'info';
  }


  // UNKNOWN (ou toute valeur absente/inconnue) n'est JAMAIS rendu comme GREEN.
  function controlHealthClass(health) {
    if (health === 'RED') return 'is-critical';
    if (health === 'ORANGE') return 'is-warning';
    if (health === 'GREEN') return 'is-positive';
    return 'is-unknown';
  }


  const CONTROL_STAGE_META = Object.freeze({
    ORDER: Object.freeze({ icon: '▤', accent: 'blue' }),
    PURCHASING: Object.freeze({ icon: '🛒', accent: 'violet' }),
    SUPPLIER: Object.freeze({ icon: '◆', accent: 'orange' }),
    HUB_RECEIVING: Object.freeze({ icon: '⌂', accent: 'teal' }),
    HUB_CONTROL: Object.freeze({ icon: '✓', accent: 'violet' }),
    FORWARDER: Object.freeze({ icon: '⚓', accent: 'blue' }),
    TRANSPORT: Object.freeze({ icon: '▣', accent: 'teal' }),
    CUSTOMS: Object.freeze({ icon: '⌂', accent: 'red' }),
    RELAY: Object.freeze({ icon: '●', accent: 'green' }),
  });

  function controlStageMeta(key) {
    return CONTROL_STAGE_META[key] || Object.freeze({ icon: '•', accent: 'blue' });
  }

  const CONTROL_HEALTH_ICON = Object.freeze({ GREEN: '✓', ORANGE: '▲', RED: '✖', UNKNOWN: '?' });

  function controlHealthIcon(health) {
    return CONTROL_HEALTH_ICON[health] || CONTROL_HEALTH_ICON.UNKNOWN;
  }

  // Jusqu'à 3 causes fournies par le serveur (exceptions[]) ; l'UI n'en calcule aucune.
  function controlCauses(order) {
    const list = Array.isArray(order && order.exceptions) ? order.exceptions : [];
    return list.slice(0, 3).map(cause => ({
      code: cause.code || 'exception',
      summary: cause.summary || cause.code || 'Cause non précisée',
      owner: cause.owner_role || null,
    }));
  }


  // Projection éditoriale : aucune couleur ni cause métier n'est calculée ici.
  const CONTROL_OWNER_LABELS = Object.freeze({
    finance: 'Finance', sourcing: 'Sourcing', purchasing: 'Achats', hub: 'Hub',
    logistics: 'Logistique', transitaire: 'Transitaire', customs: 'Douane',
    relais: 'Relais', operations: 'Opérations', admin: 'Administration', support: 'Support',
  });

  function controlOwnerLabel(role) {
    return role && CONTROL_OWNER_LABELS[String(role).trim().toLowerCase()] || null;
  }

  function controlCauseAge(source) {
    const raw = String(source || '');
    const days = raw.match(/(?:depuis|après)\s+(\d{1,5})\s+jours?\b/i);
    if (days) return `depuis ${Number(days[1])} j`;
    const minutes = raw.match(/depuis\s+(\d{1,8})\s+min\b/i);
    if (!minutes) return '';
    const n = Number(minutes[1]);
    if (!Number.isSafeInteger(n) || n < 0) return '';
    if (n >= 1440) {
      const h = Math.floor(n % 1440 / 60);
      return `depuis ${Math.floor(n / 1440)} j${h ? ` ${h} h` : ''}`;
    }
    return n >= 60 ? `depuis ${Math.floor(n / 60)} h` : `depuis ${n} min`;
  }

  // Le code de cause est la seule clé de traduction. Aucune interprétation
  // inférée d'un code inconnu : le dossier conserve la preuve brute.
  function describeControlCause(cause, stageKey, health, localOnly = false) {
    const code = cause && String(cause.code || '').toLowerCase();
    const raw = cause && String(cause.summary || '') || '';
    const age = controlCauseAge(raw);
    const count = raw.match(/^\s*(\d+)\s+item\(s\)\s+non couvert/i);
    const number = count ? Number(count[1]) : null;
    const fixed = (title, detail, next) => ({
      title, detail: age ? `${detail} · ${age}` : detail, next,
    });
    switch (code) {
      case 'ordered_without_purchase_order':
      case 'purchase_line_missing':
        return fixed(
          number != null ? `${number} article${number > 1 ? 's' : ''} sans achat fournisseur` : 'Achat fournisseur incomplet',
          'Articles sans ligne d’achat', 'Compléter les achats');
      case 'purchasing_po_creation_failed':
        return fixed('Création de PO échouée', 'Commande fournisseur non créée', 'Reprendre la création');
      case 'supplier_payment_review':
        if (/mismatch|mismatched|écart/i.test(raw))
          return fixed('Écart sur paiement fournisseur', 'Rapprochement à contrôler', 'Vérifier le paiement');
        if (/rejected|rejet/i.test(raw))
          return fixed('Paiement fournisseur rejeté', 'Rejet à examiner', 'Vérifier le rejet');
        return fixed('Paiement fournisseur à vérifier', 'Rapprochement non confirmé', 'Contrôler le rapprochement');
      case 'supplier_payment_blocked':
        return fixed('Paiement fournisseur bloqué', 'Validation du paiement nécessaire', 'Vérifier le paiement');
      case 'supplier_order_ambiguous':
        return fixed('Commande fournisseur à vérifier', 'Envoi incertain : risque de doublon', 'Confirmer avec le fournisseur');
      case 'purchase_order_receipt_stuck':
        return fixed('Préparation à déclencher', 'Achats reçus, progression non enregistrée', 'Vérifier la transition');
      case 'purchase_order_overreceived':
        return fixed('Quantité reçue en excès', 'Écart de réception fournisseur', 'Contrôler les quantités');
      case 'hub_quarantine':
      case 'hub_non_compliant':
        return fixed('Article isolé au Hub', 'Non-conformité en cours de traitement', 'Traiter la non-conformité');
      case 'customs_declaration_pending':
        return fixed('Déclaration douanière attendue', 'Dossier arrivé, déclaration à finaliser', 'Finaliser la déclaration');
      case 'pickup_overdue':
        return fixed('Retrait client en attente', 'Commande disponible au relais', 'Vérifier le retrait');
      case 'customer_payment_attention':
        return /échou|échec|failed/i.test(raw)
          ? fixed('Paiement client échoué', 'Le règlement n’a pas abouti', 'Vérifier le paiement')
          : fixed('Paiement client à confirmer', 'Confirmation de règlement attendue', 'Vérifier le règlement');
      case 'cash_expiring':
        return fixed('Encaissement relais à régulariser', 'Dépôt ou transfert non confirmé', 'Contrôler les fonds');
      case 'preparation_stuck':
        return fixed('Préparation à vérifier', 'Commande toujours en préparation', 'Vérifier le suivi Hub');
      case 'parcel_blocked': {
        const status = (raw.match(/statut\s*["“]([a-z_]+)["”]/i) || [])[1];
        switch (status) {
          case 'available': return fixed('Retrait client en attente', 'Colis disponible au relais', 'Vérifier le retrait');
          case 'arrived': return fixed('Suite de l’arrivée à vérifier', 'Colis arrivé, progression à confirmer', 'Contrôler la suite logistique');
          case 'in_transit': return fixed('Suivi transport à vérifier', 'Colis toujours en transit', 'Vérifier l’acheminement');
          case 'shipped': return fixed('Suivi expédition à vérifier', 'Colis expédié, progression à confirmer', 'Vérifier le transitaire');
          case 'preparation': return fixed('Préparation colis à vérifier', 'Colis toujours en préparation', 'Contrôler la préparation');
          default: return fixed('Suivi du colis à vérifier', 'Progression à confirmer', 'Contrôler le suivi');
        }
      }
      default:
        if (health === 'GREEN') return {
          title: localOnly ? 'Commande locale en cours' : 'Progression normale',
          detail: localOnly ? 'Préparation et retrait au relais' : 'Aucune intervention signalée',
          next: null,
        };
        if (health === 'UNKNOWN') return {
          title: 'Situation à confirmer', detail: 'Informations insuffisantes', next: null,
        };
        return {
          title: health === 'RED' ? 'Anomalie à examiner' : 'Point à surveiller',
          detail: cause ? 'Cause à consulter dans le dossier' : 'Cause non précisée',
          next: null,
        };
    }
  }

  const CONTROL_ENVELOPE_LABEL = Object.freeze({
    ORDER: 'Commande',
    PURCHASE_ORDER: 'PO fournisseur',
    HUB_UNIT: 'Unité HUB',
    PARCEL: 'Colis',
  });

  function controlEnvelope(order) {
    const raw = order && order.envelope && typeof order.envelope === 'object' ? order.envelope : {};
    const type = CONTROL_ENVELOPE_LABEL[raw.type] ? raw.type : 'ORDER';
    const refs = Array.isArray(raw.refs) ? raw.refs.filter(Boolean).map(String) : [];
    return Object.freeze({
      type,
      label: CONTROL_ENVELOPE_LABEL[type],
      refs: Object.freeze(refs),
    });
  }

  function controlLineage(order) {
    const raw = order && order.lineage && typeof order.lineage === 'object' ? order.lineage : {};
    const normalize = value => Object.freeze((Array.isArray(value) ? value : []).filter(Boolean).map(String));
    return Object.freeze({
      purchase_orders: normalize(raw.purchase_orders),
      hub_units: normalize(raw.hub_units),
      parcels: normalize(raw.parcels),
    });
  }

  function controlChainColumns(payload) {
    const chain = payload && payload.control_chain && typeof payload.control_chain === 'object'
      ? payload.control_chain
      : {};
    const stages = Array.isArray(chain.stages) ? chain.stages : [];
    const byStage = chain.by_stage && typeof chain.by_stage === 'object' ? chain.by_stage : {};
    const structuralAlerts = Array.isArray(chain.structural_alerts) ? chain.structural_alerts : [];

    return stages.map(stage => ({
      key: stage.key,
      label: stage.label,
      meta: controlStageMeta(stage.key),
      available: Array.isArray(byStage[stage.key]),
      alerts: structuralAlerts
        .filter(alert => alert && alert.stage === stage.key)
        .map(alert => ({
          health: alert.health || 'ORANGE',
          count: Number(alert.order_count) || 0,
          code: alert.reason_code || 'exception',
          summary: alert.summary || alert.reason_code || 'Cause commune',
        })),
      orders: (Array.isArray(byStage[stage.key]) ? byStage[stage.key] : []).map(order => ({
        reference: order.order_reference || 'Commande',
        health: ['GREEN', 'ORANGE', 'RED', 'UNKNOWN'].includes(order.health) ? order.health : 'UNKNOWN',
        causes: controlCauses(order),
        envelope: controlEnvelope(order),
        lineage: controlLineage(order),
        transitions: (Array.isArray(order.transitions) ? order.transitions : []).filter(item => item && item.status).map(item => ({ status: String(item.status), at: item.at || null })),
        split: order.split === true,
        ...(order.local_only === true ? { localOnly: true } : {}),
        href: order.order_reference ? contextualHref(`/admin/orders/${encodeURIComponent(order.order_reference)}`, '/admin/operations', 'Retour aux opérations') : null,
      })),
    }));
  }

  // Lecture courte du processus validé. Les valeurs ci-dessous sont uniquement
  // les positions ACTUELLES de commandes déjà projetées par la Control Tower.
  // Elles ne constituent ni des étapes terminées, ni un workflow concurrent.
  const PROCESS_PHASES = Object.freeze([
    Object.freeze({ key: 'ORDER', label: 'Commande', stages: Object.freeze(['ORDER']), anchor: 'ORDER' }),
    Object.freeze({ key: 'PURCHASING', label: 'Achat fournisseur', stages: Object.freeze(['PURCHASING', 'SUPPLIER']), anchor: 'PURCHASING', workspace: 'purchasing' }),
    Object.freeze({ key: 'HUB', label: 'Réception Hub', stages: Object.freeze(['HUB_RECEIVING', 'HUB_CONTROL']), anchor: 'HUB_RECEIVING', workspace: 'operations-workspace' }),
    Object.freeze({ key: 'CUSTOMS', label: 'Transport / Douane', stages: Object.freeze(['FORWARDER', 'TRANSPORT', 'CUSTOMS']), anchor: 'FORWARDER', workspace: 'shipping-customs-workspace' }),
    Object.freeze({ key: 'RELAY', label: 'Relais', stages: Object.freeze(['RELAY']), anchor: 'RELAY', workspace: 'operations-workspace' }),
    // La remise client n'est PAS une étape des neuf positions de ce contrat.
    // Ne jamais lui attribuer artificiellement 0, GREEN ou "terminée".
    Object.freeze({ key: 'HANDOFF', label: 'Remise client', stages: Object.freeze([]) }),
  ]);

  // The server census is exhaustive; never derive its total from a capped list.
  function populationCensus(payload) {
    const chain=payload?.control_chain;
    const raw=chain?.population_census;
    const population=chain?.population;
    if(!raw || !/^[a-f0-9]{32}$/.test(raw.token||'') || !Number.isSafeInteger(population?.total)
        || population.clock!=='current_active_orders' || population.simulation_scope!==(payload?.simulation?.scope||'real_only')) return null;
    const columns=controlChainColumns(payload);
    const keys=PROCESS_PHASES.flatMap(phase=>phase.stages);
    if(columns.length!==keys.length || keys.some(key=>!columns.some(c=>c.key===key&&c.available))) return null;
    let total=0;
    for(const column of columns) {
      const cell=raw.stage_counts?.[column.key];
      if(!cell) return null;
      for(const health of Object.keys(HEALTH_LABELS)) {
        const n=cell[health];
        if(!Number.isSafeInteger(n)||n<column.orders.filter(o=>o.health===health).length) return null;
        total+=n;
      }
    }
    if(total!==population.total || columns.reduce((n,c)=>n+c.orders.length,0)!==population.shown) return null;
    return raw;
  }

  function projectProcessPhases(payload, user, base) {
    const columns = controlChainColumns(payload);
    if (!columns.length) return [];
    const byKey = new Map(columns.map(column => [column.key, column]));
    const census=populationCensus(payload);
    return PROCESS_PHASES.map(phase => {
      if (!phase.stages.length) {
        return { key: phase.key, label: phase.label, helper: 'Non disponible ici · voir Order 360',
          tone: 'neutral', href: undefined, observed: false };
      }
      const available = phase.stages.every(stage => byKey.get(stage)?.available);
      const orders = available ? phase.stages.flatMap(stage => byKey.get(stage).orders) : [];
      const healthCounts = available ? { GREEN: 0, ORANGE: 0, RED: 0, UNKNOWN: 0 } : null;
      if (healthCounts && census) phase.stages.forEach(stage=>Object.keys(healthCounts).forEach(h=>{healthCounts[h]+=census.stage_counts[stage][h];}));
      else if (healthCounts) orders.forEach(order => { healthCounts[order.health] += 1; });
      const count = healthCounts ? Object.values(healthCounts).reduce((a,b)=>a+b,0) : null;
      return {
        key: phase.key, label: phase.label,
        helper: count == null ? 'Position indisponible'
          : `${count} commande${count > 1 ? 's' : ''} positionnée${count > 1 ? 's' : ''}`,
        tone: 'neutral', observed: available, count, healthCounts,
        href: available ? stageHref(phase.key) : undefined,
      };
    });
  }

  // Le serveur seul connaît le total avant LIMIT. Vérifier la réconciliation
  // avec les neuf sous-étapes avant de qualifier la liste d'exhaustive.
  function projectPopulation(payload) {
    const phases = projectProcessPhases(payload).filter(phase => phase.observed);
    const shown = phases.length === 5 ? controlChainColumns(payload).reduce((sum, column) => sum + column.orders.length, 0) : null;
    const raw = payload?.control_chain?.population;
    const valid = shown !== null && raw && raw.clock === 'current_active_orders'
      && raw.simulation_scope === (payload?.simulation?.scope||'real_only')
      && Number.isSafeInteger(raw.shown) && raw.shown === shown
      && Number.isSafeInteger(raw.limit) && raw.limit > 0 && raw.shown <= raw.limit
      && Number.isSafeInteger(raw.total) && raw.total >= shown
      && raw.complete === (raw.total === shown);
    return Object.freeze({ shown, total: valid ? raw.total : null,
      state: valid ? (raw.complete ? 'complete' : 'partial') : 'unknown' });
  }

  function populationLabel(population) {
    if (population.state === 'complete') return population.shown + ' sur ' + population.total + ' commandes actives · projection exhaustive';
    if (population.state === 'partial') return population.shown + ' sur ' + population.total + ' commandes actives · liste partielle';
    return population.shown === null ? 'Population non déterminée · projection incomplète'
      : population.shown + ' commandes projetées · total non déterminé';
  }

  const HEALTH_LABELS = Object.freeze({ GREEN: 'Normal', ORANGE: 'À surveiller', RED: 'Action requise', UNKNOWN: 'Non déterminé' });

  function bindDrillLink(link, href, onFilter) {
    link.setAttribute('href', href);
    if (typeof onFilter === 'function') link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button > 0) return;
      if (!globalThis.history || typeof globalThis.history.replaceState !== 'function') return;
      event.preventDefault();
      globalThis.history.replaceState(globalThis.history.state, '', href);
      onFilter();
    });
  }

  function renderProcessPhases(doc, payload, user, base, decisionUi, onFilter) {
    const phases = projectProcessPhases(payload, user, base);
    if (!phases.length) return null;
    const wrapper = doc.createElement('div');
    wrapper.className = 'kmc-operations-process-overview';
    wrapper.setAttribute('data-process-source', 'control_chain');
    const population = projectPopulation(payload);
    const caption = text(doc, 'p', 'kmc-operations-process-caption',
      populationLabel(population) + (populationCensus(payload) ? ' · compteurs exhaustifs avant plafonnement ; détail paginé.' : ' · les compteurs par phase et état portent sur les commandes affichées.'));
    caption.setAttribute('data-population-state', population.state);
    wrapper.appendChild(caption);
    const host = doc.createElement('div');
    host.className = 'kmc-operations-process-steps';
    const flow = doc.createElement('div');
    flow.className = 'kmc-flow-strip';
    flow.setAttribute('data-flow-strip', '');
    phases.forEach((phase, index) => {
      const card = doc.createElement('div');
      card.className = 'kmc-operations-phase-card';
      card.setAttribute('data-compact-phase', phase.key);
      const selected = stageFilterKey() === phase.key;
      if (selected) card.setAttribute('data-selected', 'true');
      const node = doc.createElement(phase.href ? 'a' : 'div');
      node.className = 'kmc-flow-stage is-neutral';
      if (phase.href) bindDrillLink(node, phase.href, onFilter);
      if (selected && !healthFilterKey()) node.setAttribute('aria-current', 'true');
      node.appendChild(text(doc, 'span', 'kmc-flow-stage-index', index + 1));
      const copy = doc.createElement('div');
      copy.className = 'kmc-flow-stage-copy';
      copy.appendChild(text(doc, 'strong', 'kmc-flow-stage-label', phase.label));
      copy.appendChild(text(doc, 'span', 'kmc-flow-stage-helper', phase.helper));
      node.appendChild(copy);
      card.appendChild(node);
      if (phase.healthCounts) {
        const distribution = doc.createElement('div');
        distribution.className = 'kmc-compact-phase-health';
        Object.entries(phase.healthCounts).forEach(([health, count]) => {
          if (!count) return;
          const link = text(doc, 'a', 'kmc-control-stage-health-part ' + controlHealthClass(health), count);
          link.setAttribute('data-phase-health', health);
          link.setAttribute('aria-label', phase.label + ' · ' + HEALTH_LABELS[health] + ' · ' + count);
          if (selected && healthFilterKey() === health) link.setAttribute('aria-current', 'true');
          bindDrillLink(link, stageHref(phase.key, health), onFilter);
          distribution.appendChild(link);
        });
        card.appendChild(distribution);
      }
      flow.appendChild(card);
    });
    host.appendChild(flow);
    wrapper.appendChild(host);
    const observed = phases.filter(phase => phase.observed);
    const all = text(doc, 'a', 'kmc-operations-all-drill', observed.length === 5
      ? 'Voir toutes les commandes projetées' : 'Voir les phases disponibles');
    if (observed.length) {
      bindDrillLink(all, stageHref('ALL'), onFilter);
      wrapper.appendChild(all);
    }
    return wrapper;
  }

  // Phase graphique = agrégation visuelle des neuf étapes conservées au serveur.
  // Les commandes et leurs couleurs ne sont jamais recalculées par le navigateur.
  function renderControlChain(doc, host, payload, user, base, paged=false) {
    const activeKey = stageFilterKey();
    const activeHealth = healthFilterKey();
    const source = controlChainColumns(payload);
    const available = new Set(source.filter(stage => stage.available).map(stage => stage.key));
    const columns = PROCESS_PHASES.filter(phase => phase.stages.length && phase.stages.every(stage => available.has(stage)) && (!activeKey || phase.key === activeKey))
      .map(phase => {
        const members = source.filter(stage => phase.stages.includes(stage.key));
        return {
          key: phase.key,
          label: phase.label,
          meta: controlStageMeta(phase.anchor),
          orders: members.flatMap(stage => stage.orders.filter(order => !activeHealth || order.health === activeHealth).map(order => ({
            ...order,
            stageLabel: order.localOnly && stage.key === 'RELAY' ? 'Préparation / retrait local' : stage.label,
            stageKey: stage.key,
          }))),
        };
      });
    const hasOrders = columns.some(column => column.orders.length > 0);
    // Les alertes structurelles restent dans l'API, mais leur synthèse répétait
    // les commandes et encombrait le parcours. Seules les commandes sont rendues.
    const isEmpty = !hasOrders;
    host.className = isEmpty ? 'kmc-control-chain is-empty' : 'kmc-control-chain is-active';
    host.setAttribute('data-chain-state', isEmpty ? 'empty' : 'active');
    host.setAttribute('data-phase-count', String(columns.length));
    host.setAttribute('data-operations-drill', activeKey || 'ALL');

    // Le dossier est sous les cinq phases, jamais au-dessus ou en panneau masquant.
    const visibleDrill = base && typeof base.visibleDrillSchema === 'function'
      ? base.visibleDrillSchema(base.OPERATIONS_SCHEMA, user).drill : [];
    const allowedWorkspaces = new Map((visibleDrill || []).map(item => [item.id, item.href]));
    const workspaceByPhase = {
      PURCHASING: user && user.role === 'admin' ? '/admin/workspaces/purchasing' : null,
      HUB: allowedWorkspaces.get('operations-workspace'),
      CUSTOMS: allowedWorkspaces.get('shipping-customs-workspace'),
      RELAY: allowedWorkspaces.get('operations-workspace'),
    };
    const detailDock = doc.createElement('div');
    detailDock.className = 'kmc-control-detail-dock';
    detailDock.setAttribute('role', 'region');
    detailDock.setAttribute('aria-label', 'Détail opérationnel de la commande');
    detailDock.hidden = true;
    let activeRow = null;
    let activeButton = null;
    const closeActive = () => {
      if (activeRow) activeRow.classList.remove('is-expanded');
      if (activeButton) activeButton.setAttribute('aria-expanded', 'false');
      detailDock.replaceChildren();
      detailDock.hidden = true;
      activeRow = null;
      activeButton = null;
    };

    columns.forEach(column => {
      const stage = doc.createElement('section');
      stage.className = 'kmc-control-stage';
      stage.setAttribute('data-control-phase', column.key);
      stage.id = `operations-stage-${column.key.toLowerCase()}`;

      const heading = doc.createElement('div');
      heading.className = 'kmc-control-stage-heading';
      const identity = doc.createElement('div');
      identity.className = 'kmc-control-stage-identity';
       identity.appendChild(text(doc, 'span', 'kmc-control-stage-title', column.label));
      heading.appendChild(identity);
      heading.appendChild(text(doc, 'span', 'kmc-control-stage-count', `${column.orders.length} commande${column.orders.length > 1 ? 's' : ''}${paged?' sur cette page':''}`));

      stage.appendChild(heading);

      const list = doc.createElement('div');
      list.className = 'kmc-control-order-list';
      if (!column.orders.length && !isEmpty) {
        list.appendChild(text(doc, 'p', 'kmc-control-order-empty', paged?'Aucune commande à cette phase sur cette page':'Aucune commande à cette phase'));
      }

      column.orders.forEach(order => {
        const row = doc.createElement('div');
        row.className = 'kmc-control-order-row';
        const item = doc.createElement('button');
        item.type = 'button';
        item.className = `kmc-control-order ${controlHealthClass(order.health)}`;
        const mainCause = order.causes[0] || null;
        const situation = describeControlCause(mainCause, order.stageKey, order.health, order.localOnly);
        const owner = controlOwnerLabel(mainCause && mainCause.owner);
        const stateLabel = { GREEN: 'En cours', ORANGE: 'À surveiller', RED: 'Action requise', UNKNOWN: 'Non déterminé' }[order.health];
        const summary = situation.detail;
        item.setAttribute('aria-label', `${situation.title} · ${order.reference} · ${order.stageLabel} · ${stateLabel} · ${summary}`);
        item.setAttribute('aria-expanded', 'false');
        item.title = `${order.reference} · ${order.stageLabel}`;
        const detailId = `control-detail-${String(column.key).toLowerCase()}-${String(order.reference).replace(/[^a-z0-9_-]+/gi, '-')}`;
        item.setAttribute('aria-controls', detailId);
        const dot = doc.createElement('span');
        dot.className = 'kmc-control-order-dot';
        dot.setAttribute('aria-hidden', 'true');
        item.appendChild(dot);
        item.appendChild(text(doc, 'strong', 'kmc-control-order-issue', situation.title));
        item.appendChild(text(doc, 'span', 'kmc-control-order-disclosure', '›'));
        item.appendChild(text(doc, 'span', 'kmc-control-order-ref', order.reference));
        item.appendChild(text(doc, 'span', 'kmc-control-order-substage', order.stageLabel));
        item.appendChild(text(doc, 'span', 'kmc-control-order-state-label', stateLabel));
        item.appendChild(text(doc, 'span', 'kmc-control-order-summary', summary));
        if (owner) item.appendChild(text(doc, 'span', 'kmc-control-order-next', `${situation.next || 'À examiner'} · ${owner}`));
        else if (situation.next) item.appendChild(text(doc, 'span', 'kmc-control-order-next', situation.next));

          const detail = doc.createElement('div');
          detail.id = detailId;
          detail.className = 'kmc-control-order-detail';
          detail.hidden = true;

          const panelHead = doc.createElement('div');
          panelHead.className = 'kmc-control-panel-head';
          panelHead.appendChild(text(doc, 'strong', 'kmc-control-panel-title', situation.title));
          panelHead.appendChild(text(doc, 'span', 'kmc-control-panel-reference', order.reference));
          panelHead.appendChild(text(doc, 'span', 'kmc-control-panel-stage', `Étape : ${order.stageLabel}`));
          const closeBtn = text(doc, 'button', 'kmc-control-panel-close', '×');
          closeBtn.type = 'button';
          closeBtn.setAttribute('aria-label', 'Fermer le panneau');
          panelHead.appendChild(closeBtn);
          detail.appendChild(panelHead);

          const focus = doc.createElement('div');
          focus.className = 'kmc-control-order-focus';
          focus.appendChild(text(doc, 'span', 'kmc-control-order-detail-label', 'Objet en cause'));
          focus.appendChild(text(
            doc,
            'strong',
            'kmc-control-order-focus-value',
            order.envelope.refs.length
              ? `${order.envelope.label} · ${order.envelope.refs.join(', ')}`
              : order.envelope.label
          ));
          detail.appendChild(focus);

          if (order.causes.length) {
            const causes = doc.createElement('div');
            causes.className = 'kmc-control-order-causes';
            order.causes.forEach(cause => {
              const message = describeControlCause(cause, order.stageKey, order.health, order.localOnly);
              const line = doc.createElement('div');
              line.className = 'kmc-control-order-cause-line';
              line.appendChild(text(doc, 'strong', 'kmc-control-order-cause-title', message.title));
              line.appendChild(text(doc, 'span', 'kmc-control-order-cause-summary', message.detail));
              const actor = controlOwnerLabel(cause.owner);
              if (actor) line.appendChild(text(doc, 'span', 'kmc-control-order-owner', `${message.next || 'À examiner'} · ${actor}`));
              else if (message.next) line.appendChild(text(doc, 'span', 'kmc-control-order-owner', message.next));
              const rawProof = doc.createElement('details');
              rawProof.className = 'kmc-control-cause-proof';
              rawProof.appendChild(text(doc, 'summary', '', 'Voir la donnée source'));
              rawProof.appendChild(text(doc, 'span', 'kmc-control-cause-raw', [cause.code, cause.summary].filter(Boolean).join(' · ')));
              line.appendChild(rawProof);
              causes.appendChild(line);
            });
            detail.appendChild(causes);
          }

          const lineageGroups = [
            ['PO', order.lineage.purchase_orders],
            ['HUB', order.lineage.hub_units],
            ['Colis', order.lineage.parcels],
          ].filter(([, refs]) => refs.length);

          if (lineageGroups.length) {
            const lineage = doc.createElement('div');
            lineage.className = 'kmc-control-order-lineage';
            lineageGroups.forEach(([label, refs]) => {
              const group = doc.createElement('div');
              group.className = 'kmc-control-order-lineage-group';
              group.appendChild(text(doc, 'span', 'kmc-control-order-detail-label', label));
              group.appendChild(text(doc, 'span', 'kmc-control-order-lineage-value', refs.join(', ')));
              lineage.appendChild(group);
            });
            detail.appendChild(lineage);
          }

          if (order.transitions.length) {
            const history = doc.createElement('div');
            history.className = 'kmc-control-order-history';
            history.setAttribute('data-order-transitions', '');
            history.appendChild(text(doc, 'span', 'kmc-control-order-detail-label', 'Historique des transitions'));
            order.transitions.forEach(item => {
              const when = item.at ? new Date(item.at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
              history.appendChild(text(doc, 'span', 'kmc-control-order-history-line', `${when} · ${item.status}`));
            });
            detail.appendChild(history);
          }

          const workspace = workspaceByPhase[column.key];
          if (workspace) {
            const action = text(doc, 'a', 'kmc-control-order-action', 'Ouvrir l’espace de traitement →');
            action.setAttribute('href', contextualHref(workspace, '/admin/operations', 'Retour aux opérations'));
            detail.appendChild(action);
          }
          if (order.href) {
            const link = text(doc, 'a', 'kmc-control-order-open', 'Consulter Order 360 →');
            link.setAttribute('href', order.href);
            detail.appendChild(link);
          }


        const setOpen = open => {
          if (!open) { closeActive(); return; }
          closeActive();
          activeRow = row;
          activeButton = item;
          row.classList.add('is-expanded');
          item.setAttribute('aria-expanded', 'true');
          detail.hidden = false;
          detailDock.replaceChildren(detail);
          detailDock.hidden = false;
        };
        item.addEventListener('click', () => setOpen(item.getAttribute('aria-expanded') !== 'true'));
        closeBtn.addEventListener('click', () => { setOpen(false); item.focus(); });
        row.appendChild(item);
        list.appendChild(row);
      });
      stage.appendChild(list);
      host.appendChild(stage);
    });
    host.appendChild(detailDock);
  }

  function controlHealthSummary(payload) {
    const summary = { GREEN: 0, ORANGE: 0, RED: 0, UNKNOWN: 0 };
    const census=populationCensus(payload);
    if(census) {
      Object.values(census.stage_counts).forEach(cell=>Object.keys(summary).forEach(h=>{summary[h]+=cell[h];}));
      return Object.freeze(summary);
    }
    controlChainColumns(payload).forEach(column => {
      column.orders.forEach(order => {
        const health = Object.prototype.hasOwnProperty.call(summary, order.health) ? order.health : 'UNKNOWN';
        summary[health] += 1;
      });
    });
    return Object.freeze(summary);
  }

  function renderControlHealthSummary(doc, payload) {
    const summary = controlHealthSummary(payload);
    const observed = projectProcessPhases(payload).filter(phase => phase.observed).length === 5;
    const host = doc.createElement('div');
    host.className = 'kmc-control-health-summary kmc-dashboard-attention-band';
    host.setAttribute('data-dashboard-role', 'attention');
    host.setAttribute('aria-label', populationCensus(payload) ? 'Santé de toutes les commandes actives' : observed ? 'Santé des commandes projetées' : 'Santé non déterminée : projection incomplète');

    [
      ['GREEN', 'positive', 'Normal'],
      ['ORANGE', 'warning', 'À surveiller'],
      ['RED', 'critical', 'Action requise'],
      ['UNKNOWN', 'unknown', 'Non déterminé'],
    ].forEach(([health, tone, label]) => {
      const item = doc.createElement('div');
      item.className = `kmc-control-health-summary-item is-${tone}`;
      const dot = doc.createElement('span');
      dot.className = 'kmc-control-health-summary-dot';
      dot.setAttribute('aria-hidden', 'true');
      item.appendChild(dot);
      item.appendChild(text(doc, 'strong', 'kmc-control-health-summary-value', observed ? summary[health] : '—'));
      item.appendChild(text(doc, 'span', 'kmc-control-health-summary-label', label));
      host.appendChild(item);
    });

    return host;
  }

  function renderControlLegend(doc) {
    const legend = doc.createElement('div');
    legend.className = 'kmc-control-chain-legend';
    [
      ['positive', 'Normal'],
      ['warning', 'À surveiller'],
      ['critical', 'Action requise'],
      ['unknown', 'Non déterminé'],
    ].forEach(([tone, label]) => {
      const item = doc.createElement('span');
      item.className = `kmc-control-chain-legend-item is-${tone}`;
      const dot = doc.createElement('span');
      dot.className = 'kmc-control-chain-legend-dot';
      dot.setAttribute('aria-hidden', 'true');
      item.appendChild(dot);
      item.appendChild(text(doc, 'span', '', label));
      legend.appendChild(item);
    });
    return legend;
  }

  function decisionItems(payload, base) {
    const items = [];
    const signals = Array.isArray(payload && payload.signals) ? payload.signals : [];
    const criticalSignals = signals.filter(row => severity(row) === 'critical').length;
    const warningSignals = signals.filter(row => severity(row) === 'warning').length;
    const delays = kpi(payload, 'retards_critiques');
    const payments = kpi(payload, 'paiements_en_attente');

    if (criticalSignals > 0) {
      items.push({
        key: 'critical-incidents',
        label: 'Incidents critiques',
        helper: 'Signaux opérationnels critiques ouverts',
        value: base.formatNumber(criticalSignals, 0),
        tone: 'critical',
        icon: '!',
        href: '/admin/action-center?severity=critical',
        actionLabel: 'Traiter →',
      });
    }
    if (warningSignals > 0) {
      items.push({
        key: 'attention-signals',
        label: 'Points d’attention',
        helper: 'Signaux warning fournis par le backend',
        value: base.formatNumber(warningSignals, 0),
        tone: 'warning',
        icon: '•',
        href: '/admin/action-center?severity=warning',
        actionLabel: 'Traiter →',
      });
    }
    if (delays && Number(delays.value) > 0) {
      items.push({
        key: 'critical-delays',
        label: 'Retards critiques',
        helper: `Colis expédiés depuis plus de ${(payload && payload.thresholds && payload.thresholds.shipped_late_days) || 14} jours, pas encore au relais`,
        value: displayMetric(base, delays),
        tone: 'critical',
        icon: '⌛',
        href: '#operations-control-chain',
        actionLabel: 'Voir les retards →',
      });
    }
    if (payments && Number(payments.value) > 0) {
      items.push({
        key: 'payments-pending',
        label: 'Paiements en attente',
        helper: 'État opérationnel, sans extrapoler un montant de cash',
        value: displayMetric(base, payments),
        tone: 'warning',
        icon: '¤',
        href: '#operations-control-chain',
        actionLabel: 'Voir les paiements →',
      });
    }
    return items.slice(0, 4);
  }

  function metricItems(payload, base) {
    const labels = {
      'commandes-aujourdhui': 'Commandes aujourd’hui',
      'paiements-attente': 'Paiements en attente',
      'colis-preparation': 'Colis préparation',
      'colis-transit': 'Colis en transit',
      'disponibles-relais': 'Disponibles relais',
      'retards-critiques': 'Retards critiques',
      'completude-scans': 'Complétude scans',
      'collecte-relais': 'Taux collecte relais',
    };
    return Object.entries(base.projectMetrics(payload)).map(([key, item]) => ({
      key,
      label: labels[key] || key,
      ...item,
    }));
  }

  function metricPair(payload, base, key, label) {
    const item = kpi(payload, key);
    return item ? { label, value: displayMetric(base, item) } : null;
  }

  function workspaceSummary(payload, base) {
    const definitions = [
      {
        key: 'execution', title: 'Exécution commandes', tone: 'info',
        metrics: [
          metricPair(payload, base, 'cmds_aujourdhui', 'Commandes aujourd’hui'),
          metricPair(payload, base, 'paiements_en_attente', 'Paiements en attente'),
        ],
      },
      {
        key: 'logistics', title: 'Flux logistique', tone: 'warning',
        metrics: [
          metricPair(payload, base, 'colis_preparation', 'En préparation'),
          metricPair(payload, base, 'colis_transit', 'En transit'),
          metricPair(payload, base, 'retards_critiques', 'Retards critiques'),
        ],
      },
      {
        key: 'relay', title: 'Relais', tone: 'positive',
        metrics: [
          metricPair(payload, base, 'disponibles_relais', 'Disponibles relais'),
          metricPair(payload, base, 'taux_collecte_relais', 'Taux collecte'),
        ],
      },
      {
        key: 'traceability', title: 'Traçabilité', tone: 'violet',
        metrics: [metricPair(payload, base, 'taux_completude_scans', 'Complétude scans')],
      },
    ];
    return definitions
      .map(card => ({ ...card, metrics: card.metrics.filter(Boolean) }))
      .filter(card => card.metrics.length > 0);
  }

  function networkProgress(payload, base) {
    return [
      { key: 'taux_completude_scans', label: 'Complétude scans', tone: 'info' },
      { key: 'taux_collecte_relais', label: 'Collecte relais', tone: 'positive' },
    ].map(definition => {
      const item = kpi(payload, definition.key);
      if (!item || item.value == null) return null;
      return {
        label: definition.label,
        value: displayMetric(base, item),
        percent: Number(item.value),
        tone: item.data_quality && item.data_quality.warning ? 'warning' : definition.tone,
        helper: item.data_quality && item.data_quality.warning ? String(item.data_quality.warning) : undefined,
      };
    }).filter(Boolean);
  }

  function priorityOrders(payload, base) {
    return (Array.isArray(payload && payload.active_orders) ? payload.active_orders : []).slice(0, 5).map(row => ({
      title: row.reference || 'Commande',
      helper: [row.status, row.payment_status, row.relais_name, row.destination_island].filter(Boolean).join(' · ') || 'Commande active',
      priority: row.hours_since_last_event == null ? undefined : `${base.formatNumber(row.hours_since_last_event, 0)} h`,
      tone: 'warning',
    }));
  }

  function delayItems(payload, base) {
    return (Array.isArray(payload && payload.critical_delays) ? payload.critical_delays : []).map(row => ({
      title: row.tracking_number || row.order_reference || 'Colis',
      helper: [row.order_reference, row.status, row.relais_name].filter(Boolean).join(' · '),
      value: row.days_in_transit == null ? '—' : `${base.formatNumber(row.days_in_transit, 0)} j`,
      tone: 'critical',
    }));
  }

  // Filtre de phase (?stage=ORDER|PURCHASING|HUB|CUSTOMS|RELAY) : lit/écrit l'URL, ne recalcule rien.
  function stageFilterKey() {
    try {
      const key = new URLSearchParams(globalThis.location.search).get('stage');
      return PROCESS_PHASES.some(phase => phase.key === key && phase.stages.length) ? key : null;
    } catch (_error) { return null; }
  }

  function healthFilterKey() {
    try {
      const health = new URLSearchParams(globalThis.location.search).get('health');
      return stageFilterKey() && Object.prototype.hasOwnProperty.call(HEALTH_LABELS, health) ? health : null;
    } catch (_error) { return null; }
  }

  function allDrillSelected() {
    try { return new URLSearchParams(globalThis.location.search).get('stage') === 'ALL'; }
    catch (_error) { return false; }
  }

  function stageHref(key, health = null) {
    try {
      const loc = globalThis.location;
      const params = new URLSearchParams(loc.search);
      if (key) params.set('stage', key); else params.delete('stage');
      params.delete('chain_page');
      if (key && key !== 'ALL' && health && Object.prototype.hasOwnProperty.call(HEALTH_LABELS, health)) params.set('health', health);
      else params.delete('health');
      const query = params.toString();
      return `${loc.pathname}${query ? `?${query}` : ''}${loc.hash || ''}`;
    } catch (_error) { return key ? `?stage=${encodeURIComponent(key)}${health ? '&health=' + encodeURIComponent(health) : ''}` : '?'; }
  }

  function contextualHref(path, returnTo, label) {
    const nav = globalThis.KomerceCanonicalNavigation;
    if (!nav || typeof nav.withReturnTo !== 'function') return path;
    // Retour = page courante avec sa query (marché, période, filtres) ; chemin fourni en repli seulement.
    const target = typeof nav.currentReturnTarget === 'function' ? nav.currentReturnTarget(returnTo) : returnTo;
    const context = typeof nav.readContext === 'function' ? nav.readContext(globalThis.location?.search) : {};
    const linked = typeof nav.withContext === 'function' ? nav.withContext(path, context) : path;
    return nav.withReturnTo(linked, target, label);
  }

  // Files d'action commandes (ex-écran « Suivi des commandes ») — ordre serveur conservé.
  function drillCards(base, user) {
    const schema = base.visibleDrillSchema(base.OPERATIONS_SCHEMA, user);
    return (Array.isArray(schema.drill) ? schema.drill : []).map(item => ({
      key: item.id,
      title: item.label,
      subtitle: 'Approfondir dans le workspace autorisé',
      href: item.href,
      tone: item.id === 'shipping-customs-workspace' ? 'violet' : 'info',
    }));
  }

  function trust(payload) {
    const quality = payload && payload.data_quality && typeof payload.data_quality === 'object' ? payload.data_quality : {};
    const scope = payload && payload.scope;
    let generatedAt;
    if (quality.generated_at) {
      const date = new Date(quality.generated_at);
      if (!Number.isNaN(date.getTime())) generatedAt = date.toLocaleString('fr-FR');
    }
    return {
      stateLabel: quality.scope_enforced === false ? 'Scope à vérifier' : 'Source canonique',
      scopeLabel: scope && scope.mode === 'market' && scope.market
        ? `${scope.market.code} · ${scope.market.name || ''}`.trim()
        : 'Vue autorisée',
      generatedAt,
      ...(Array.isArray(quality.warnings) && quality.warnings.length ? { warningLabel: `${quality.warnings.length} warning(s)` } : {}),
    };
  }

  function cardSection(doc, title, description, id) {
    const section = doc.createElement('section');
    section.className = 'kmc-decision-surface-card';
    if (id) section.setAttribute('id', id);
    section.appendChild(text(doc, 'h2', 'kmc-decision-dashboard-section-title', title));
    if (description) section.appendChild(text(doc, 'p', 'kmc-decision-dashboard-section-copy', description));
    const body = doc.createElement('div');
    section.appendChild(body);
    return { section, body };
  }

  function chainDrillUrl(endpoint, phase, health, page, token, simulationScope=null) {
    const params=new URLSearchParams({chain_drill:phase,page:String(page),token});
    if(health) params.set('health',health);
    if(simulationScope) params.set('simulation_scope',simulationScope);
    return endpoint+'?'+params.toString();
  }

  function matchesChainDrill(result,{phase,health,page,token,total,simulationScope=null}) {
    const d=result?.drill;
    if(!d || d.phase!==phase || d.health!==health || d.page!==page || d.token!==token
        || d.total!==total || d.page_size!==25 || (d.simulation_scope||null)!==simulationScope || !Array.isArray(result.orders)) return false;
    const members=phase==='ALL'?PROCESS_PHASES.flatMap(p=>p.stages):PROCESS_PHASES.find(p=>p.key===phase)?.stages;
    const expected=Math.min(25,Math.max(0,total-(page-1)*25));
    return !!members && result.orders.length===expected
      && new Set(result.orders.map(o=>o.order_reference)).size===expected
      && result.orders.every(o=>members.includes(o.stage)&&(!health||o.health===health))
      && controlChainColumns({control_chain:result}).reduce((n,c)=>n+c.orders.length,0)===expected;
  }

  function renderPagedDrill(doc,host,payload,options,base,rootNode) {
    const census=populationCensus(payload);
    const phase=stageFilterKey()||'ALL';
    const health=healthFilterKey();
    const phases=projectProcessPhases(payload).filter(p=>p.observed);
    const selected=phases.find(p=>p.key===phase);
    const total=phase==='ALL'?payload.control_chain.population.total:health?selected?.healthCounts[health]:selected?.count;
    if(!Number.isSafeInteger(total)) return;
    if(total===0) {
      host.appendChild(text(doc,'p','kmc-control-chain-empty-notice','Aucune commande dans la population sélectionnée.'));
      return;
    }
    const endpoint=base.endpointForContext(options.adminContext,options.contextContract,options.requestedMarket);
    const simulationScope=payload?.simulation?.scope||null;
    const max=Math.ceil(total/25);
    const saved=Number(new URLSearchParams(globalThis.location?.search||'').get('chain_page'));
    let sequence=0;
    async function load(page) {
      const request=++sequence;
      host.replaceChildren();
      host.setAttribute('data-chain-drill-loading','');
      host.appendChild(text(doc,'p','kmc-control-chain-empty-notice','Chargement du détail…'));
      try {
        const result=await base.jsonRequest(options.fetch,chainDrillUrl(endpoint,phase,health,page,census.token,simulationScope));
        if(request!==sequence||!rootNode.contains(host)) return;
        if(!matchesChainDrill(result,{phase,health,page,token:census.token,total,simulationScope})) throw new Error('population_changed');
        host.replaceChildren();
        const pager=doc.createElement('div');
        pager.className='kmc-decision-toolbar';
        pager.setAttribute('data-chain-pagination','');
        pager.appendChild(text(doc,'span','kmc-decision-toolbar-label',((page-1)*25+1)+'–'+Math.min(page*25,total)+' sur '+total+' commandes'));
        for(const [label,target] of [['Précédent',page-1],['Suivant',page+1]]) {
          const button=text(doc,'button','kmc-operations-refresh',label);
          button.type='button';
          button.disabled=target<1||target>max;
          button.addEventListener('click',()=>{
            const loc=globalThis.location;
            const params=new URLSearchParams(loc.search);
            params.set('chain_page',String(target));
            globalThis.history?.replaceState(globalThis.history.state,'',loc.pathname+'?'+params+loc.hash);
            load(target);
          });
          pager.appendChild(button);
        }
        host.appendChild(pager);
        const rows=doc.createElement('div');
        host.appendChild(rows);
        renderControlChain(doc,rows,{control_chain:result},options.user,base,true);
      } catch(error) {
        if(request!==sequence||!rootNode.contains(host)) return;
        host.replaceChildren();
        host.appendChild(text(doc,'p','kmc-control-chain-empty-notice',
          error.status===403||error.status===401?'Accès expiré ou non autorisé.':'Population modifiée ou détail indisponible. Actualisez les mouvements avant de rouvrir.'));
      } finally {
        if(request===sequence) host.removeAttribute('data-chain-drill-loading');
      }
    }
    load(Number.isSafeInteger(saved)&&saved>=1&&saved<=max?saved:1);
  }

  function render(rootNode, payload, options, base, decisionUi) {
    const doc = options.document;
    const ui = options.ui;
    rootNode.replaceChildren();
    rootNode.className = '';

    const dashboard = doc.createElement('article');
    dashboard.className = 'kmc-dashboard kmc-decision-dashboard';
    if (typeof globalThis !== 'undefined' && globalThis.KomerceCanonicalCockpitPattern) {
      globalThis.KomerceCanonicalCockpitPattern.decorateDashboard(dashboard, 'operations');
    }
    dashboard.setAttribute('data-dashboard-id', 'operations');
    dashboard.setAttribute('data-dashboard-visual', 'decision-first-v1');
    dashboard.setAttribute('data-dashboard-hierarchy', 'hero-attention-primary-secondary');

    const header = doc.createElement('header');
    header.className = 'kmc-dashboard-header';
    header.setAttribute('data-dashboard-role', 'hero');
    header.appendChild(text(doc, 'p', 'canonical-eyebrow', 'OPÉRATIONS'));
    header.appendChild(text(doc, 'h1', 'kmc-dashboard-title', 'Où en sont les commandes ?'));
    header.appendChild(text(doc, 'p', 'kmc-dashboard-description', 'Une commande, une position opérationnelle, une cause actionnable.'));
    if(payload?.simulation?.scope) header.appendChild(text(doc,'p','kmc-dashboard-description','Recette '+payload.simulation.scope+' : seules les commandes de ce périmètre sont projetées ; files et signaux transverses non certifiés.'));
    dashboard.appendChild(header);

    const controlColumns = controlChainColumns(payload);
    if (controlColumns.length) {
      dashboard.appendChild(renderControlHealthSummary(doc, payload));
    }

    if (controlColumns.length) {
      const chain = cardSection(
        doc,
        'Chaîne logistique',
        'La couleur reflète uniquement la situation métier observée, pas l’avancement cumulé.',
        'operations-control-chain'
      );
      chain.section.className += ' kmc-control-chain-card';
      const refresh = text(doc, 'button', 'kmc-operations-refresh', 'Actualiser les mouvements ↻');
      refresh.type = 'button';
      refresh.addEventListener('click', async () => {
        refresh.disabled = true;
        refresh.textContent = 'Actualisation…';
        try {
          const endpoint = base.endpointForContext(options.adminContext, options.contextContract, options.requestedMarket);
          const identity=rootNode.__dashboardViewIdentity;
           const updated = await base.jsonRequest(options.fetch, base.simulationEndpoint ? base.simulationEndpoint(endpoint,options) : endpoint);
           if(rootNode.__dashboardViewIdentity!==identity || !rootNode.contains(refresh)) return;
          // Animation purement visuelle: les positions/couleurs restent celles
          // de l'API. Ne jamais inférer un événement métier depuis le DOM.
          const before = new Map();
          rootNode.querySelectorAll('.kmc-control-order').forEach(node => {
            const ref = node.querySelector('.kmc-control-order-ref');
            if (ref) before.set(ref.textContent, {
              rect: node.getBoundingClientRect(),
              health: node.className,
            });
          });
          render(rootNode, updated, options, base, decisionUi);
          const view = doc.defaultView;
          const reduced = view && typeof view.matchMedia === 'function'
            && view.matchMedia('(prefers-reduced-motion: reduce)').matches;
          if (!reduced) {
            rootNode.querySelectorAll('.kmc-control-order').forEach(node => {
              const ref = node.querySelector('.kmc-control-order-ref');
              const previous = ref && before.get(ref.textContent);
              if (!previous || typeof node.animate !== 'function') return;
              const rect = node.getBoundingClientRect();
              const dx = previous.rect.left - rect.left;
              const dy = previous.rect.top - rect.top;
              if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
                node.animate([{ transform: `translate(${dx}px, ${dy}px)`, opacity: .65 },
                  { transform: 'translate(0, 0)', opacity: 1 }],
                { duration: 420, easing: 'ease-out' });
              } else if (previous.health !== node.className) {
                node.animate([{ opacity: .45 }, { opacity: 1 }], { duration: 440, easing: 'ease-out' });
              }
            });
          }
        } catch (_error) {
          refresh.disabled = false;
          refresh.textContent = 'Échec de lecture · Réessayer ↻';
        }
      });
      chain.section.appendChild(refresh);
      chain.section.setAttribute('data-dashboard-role', 'primary');
      const onFilter = () => render(rootNode, payload, options, base, decisionUi);
      const process = renderProcessPhases(doc, payload, options.user, base, decisionUi, onFilter);
      chain.section.insertBefore(renderControlLegend(doc), chain.body);
      if (process) chain.section.insertBefore(process, chain.body);
      const activeKey = stageFilterKey();
      const activeHealth = healthFilterKey();
      const allSelected = allDrillSelected();
      if (activeKey || allSelected) {
        const phase = projectProcessPhases(payload, options.user, base).find(item => item.key === activeKey);
        const chip = doc.createElement('p');
        chip.className = 'kmc-operations-stage-filter';
        chip.setAttribute('data-stage-filter', activeKey || 'ALL');
        const complete = projectProcessPhases(payload).filter(item => item.observed).length === 5;
        chip.appendChild(doc.createTextNode((phase ? phase.label : complete ? 'Toutes les commandes projetées' : 'Phases disponibles uniquement · projection incomplète') + (activeHealth ? ' · ' + HEALTH_LABELS[activeHealth] : '') + ' · '));
        const clear = doc.createElement('a');
        clear.textContent = 'Fermer le détail';
        bindDrillLink(clear, stageHref(null), onFilter);
        chip.appendChild(clear);
        chain.section.insertBefore(chip, chain.body);
        if (phase && !phase.observed) {
          chain.body.appendChild(text(doc, 'p', 'kmc-control-chain-empty-notice', 'Position indisponible · aucune population certifiée.'));
        } else if(populationCensus(payload)) {
          renderPagedDrill(doc,chain.body,payload,options,base,rootNode);
        } else {
          renderControlChain(doc, chain.body, payload, options.user, base);
          if (chain.body.getAttribute('data-chain-state') === 'empty') {
            chain.section.setAttribute('data-chain-state', 'empty');
            chain.section.appendChild(text(doc, 'p', 'kmc-control-chain-empty-notice', allSelected && !complete
              ? 'Projection incomplète : aucun résultat dans les phases disponibles.'
              : 'Aucune commande dans la chaîne pour le périmètre sélectionné.'));
          }
        }
      } else {
        chain.body.hidden = true;
      }
      dashboard.appendChild(chain.section);
    } else {
      dashboard.appendChild(text(doc, 'p', 'kmc-control-chain-empty-notice', 'Chaîne opérationnelle non disponible.'));
    }

    rootNode.appendChild(dashboard);
    return { element: dashboard, visual: 'decision-first-v1' };
  }

  function enhance(base, decisionUi) {
    if (!base || typeof base.mount !== 'function') throw new Error('operations_decision_base_missing');
    const baseMount = base.mount;
    let liveTimer = null;
    let timerWindow = null;
    return Object.freeze({
      ...base,
      mount(options) {
        if (liveTimer !== null && timerWindow) timerWindow.clearInterval(liveTimer);
        liveTimer = null;
        return baseMount({...options,onPayload:payload=>render(options.root,payload,options,base,decisionUi)}).then(result => {
          if(result?.stale || !result?.payload) return result;
          const rendered = result.result;
          const win = options.document && options.document.defaultView;
          if (!globalThis.KomerceDashboardFreshness && win && typeof win.setInterval === 'function') {
            timerWindow = win;
            // Une simple relecture canonique, aucune mutation ni statut déduit.
            // Suspendre pendant un dossier ouvert et quand la page est masquée.
            liveTimer = win.setInterval(() => {
              const root = options.root;
              if (!root.isConnected || !root.querySelector('[data-dashboard-id="operations"]')) {
                win.clearInterval(liveTimer);
                liveTimer = null;
                return;
              }
              if (options.document.visibilityState === 'hidden'
                  || root.querySelector('.kmc-control-detail-dock:not([hidden])')) return;
              const button = root.querySelector('.kmc-operations-refresh');
              if (button && !button.disabled) button.click();
            }, 60000);
          }
          return { ...result, result: rendered, decisionFirst: true };
        });
      },
      CONTROL_STAGE_META,
      controlStageMeta,
      projectDecisionItems: payload => decisionItems(payload, base),
      projectControlChainColumns: controlChainColumns,
      projectProcessPhases: payload => projectProcessPhases(payload, null, base),
      projectMetricItems: payload => metricItems(payload, base),
      projectWorkspaceSummary: payload => workspaceSummary(payload, base),
      projectNetworkProgress: payload => networkProgress(payload, base),
      projectPriorityOrders: payload => priorityOrders(payload, base),
      projectDelayItems: payload => delayItems(payload, base),
      projectDrillCards: user => drillCards(base, user),
      projectTrust: trust,
    });
  }

  return Object.freeze({
    stageFilterKey,
    healthFilterKey,
    stageHref,
    CONTROL_STAGE_META,
    CONTROL_ENVELOPE_LABEL,
    controlStageMeta,
    controlEnvelope,
    controlLineage,
    kpi,
    displayMetric,
    severity,
    decisionItems,
    controlHealthClass,
    controlChainColumns,
    controlOwnerLabel,
    controlCauseAge,
    describeControlCause,
    PROCESS_PHASES,
    projectProcessPhases,
    projectPopulation,
    populationCensus,
    matchesChainDrill,
    chainDrillUrl,
    renderProcessPhases,
    controlHealthSummary,
    renderControlHealthSummary,
    renderControlChain,
    metricItems,
    workspaceSummary,
    networkProgress,
    priorityOrders,
    delayItems,
    drillCards,
    trust,
    render,
    enhance,
  });
});
