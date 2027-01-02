/**
 * @komerce-arch
 * @role          canonical-operations-workspace-ui
 * @domain        admin-dashboard
 * @layer         ui-orchestration
 * @criticality   high
 * @inputs        server_resolved_admin_context, explicit_market_code, operations_work_queue
 * @outputs       canonical_operations_workspace_dom, authorized_action_requests
 * @depends       canonical primitives, admin-context
 * @used-by       canonical admin entrypoint
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      workspace_acts_dashboard_observes, canonical_admin_no_legacy_imports, browser_never_supplies_market_id_authority
 * @impact-areas  admin-dashboard, logistics, inventory, orders, payments, purchasing
 * @version       2026-08
 */

'use strict';

(function initOperationsWorkspace(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomerceCanonicalOperationsWorkspace = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createOperationsWorkspace() {
  const ENDPOINT_PREFIX = '/api/admin/workspaces/operations/market/';
  const MARKET_CODE = /^[A-Z]{2}$/;
  const activeHubMounts = new WeakMap();

  function endpointFor(marketCode, suffix = '') {
    const code = String(marketCode || '').trim().toUpperCase();
    if (!MARKET_CODE.test(code)) throw new Error('canonical_operations_workspace_market_required');
    const tail = suffix ? '/' + String(suffix).replace(/^\/+/, '') : '';
    return ENDPOINT_PREFIX + encodeURIComponent(code) + tail;
  }

  function formatNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(number);
  }

  function formatKmf(value) {
    return `${formatNumber(value)} KMF`;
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

  function orderLink(doc, reference) {
    const link = text(doc, 'a', 'kmc-workspace-ref', reference || '—');
    if (reference) link.setAttribute('href', '/admin/orders/' + encodeURIComponent(reference));
    return link;
  }

  async function jsonRequest(fetchFn, url, options = {}) {
    const response = await fetchFn(url, {
      method: options.method || 'GET',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(options.body == null ? {} : { 'Content-Type': 'application/json' }),
        ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
      },
      body: options.body == null ? undefined : JSON.stringify(options.body),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.error || `Erreur HTTP ${response.status}`);
      error.code = body.code || null;
      error.status = response.status;
      error.retryAfter = response.headers?.get?.('Retry-After') || null;
      throw error;
    }
    return body;
  }

  const HUB_POLL_INTERVAL_MS = 30 * 1000;
  const HUB_POLL_MAX_BACKOFF_MS = 5 * 60 * 1000;

  function hubPollDelayMs(failures, retryAfter = null, now = Date.now()) {
    const attempts = Math.max(0, Number(failures) || 0);
    const exponential = attempts
      ? Math.min(HUB_POLL_MAX_BACKOFF_MS, HUB_POLL_INTERVAL_MS * (2 ** Math.min(attempts, 4)))
      : HUB_POLL_INTERVAL_MS;
    let serverDelay = 0;
    if (typeof retryAfter === 'string' && /^\d+(?:\.\d+)?$/.test(retryAfter.trim())) {
      serverDelay = Number(retryAfter.trim()) * 1000;
    } else if (retryAfter) {
      const until = Date.parse(String(retryAfter));
      if (Number.isFinite(until)) serverDelay = Math.max(0, until - now);
    }
    return Math.max(exponential, Number.isFinite(serverDelay) ? serverDelay : 0);
  }

  function createHeader(doc, payload, mode) {
    const header = doc.createElement('header');
    header.className = 'kmc-workspace-header';
    header.setAttribute('data-dashboard-role', 'hero');

    const copy = doc.createElement('div');
    const relayExec = mode === 'relay-execution';
    const execution = mode === 'execution' || relayExec;
    copy.appendChild(text(doc, 'span', 'kmc-workspace-kicker', relayExec ? 'RELAIS LIVE · EXÉCUTION' : execution ? 'HUB LIVE · EXÉCUTION' : 'HUB & RELAIS'));
    copy.appendChild(text(doc, 'h1', 'kmc-workspace-title', relayExec ? 'Poste de travail Relais' : execution ? 'Opérations Hub' : 'Flux à traiter'));
    copy.appendChild(text(
      doc,
      'p',
      'kmc-workspace-subtitle',
      `${payload.scope.code} · ${payload.scope.name} · ${relayExec ? 'Réceptionner · Encaisser · Remettre — uniquement sur preuve' : execution ? 'suivre les PO, réceptionner, affecter et préparer les expéditions' : 'voir ce qui attend une action'}`
    ));
    header.appendChild(copy);

    const nav = doc.createElement('nav');
    nav.className = 'kmc-workspace-nav';
    const operations = text(doc, 'a', 'kmc-workspace-nav-link', relayExec ? '← Relais live' : execution ? '← Kanban Hub' : '← Dashboard Opérations');
    operations.setAttribute('href', relayExec ? '/admin/relais-live' : execution ? '/admin/hub?branch=operations' : '/admin/operations');
    nav.appendChild(operations);
    header.appendChild(nav);

    const feedback = text(doc, 'div', 'kmc-workspace-feedback', '');
    feedback.setAttribute('data-workspace-feedback', '');
    feedback.setAttribute('role', 'status');
    header.appendChild(feedback);
    return header;
  }

  function metricItems(summary = {}) {
    return [
      { key: 'distribution', label: 'À répartir', value: formatNumber(summary.hub_unassigned), tone: summary.hub_unassigned ? 'warning' : 'neutral' },
      { key: 'ship', label: 'Hub · Expédier', value: formatNumber(summary.hub_to_ship), tone: summary.hub_to_ship ? 'warning' : 'neutral' },
      { key: 'cash', label: 'Relais · Encaisser', value: formatNumber(summary.relay_cash_pending), tone: summary.relay_cash_pending ? 'warning' : 'neutral' },
      { key: 'receive', label: 'Relais · Réceptionner', value: formatNumber(summary.relay_to_receive), tone: summary.relay_to_receive ? 'warning' : 'neutral' },
      { key: 'collect', label: 'Relais · Remettre', value: formatNumber(summary.relay_to_collect), tone: summary.relay_to_collect ? 'warning' : 'neutral' },
      { key: 'inventory', label: 'Inventaire · Affecter', value: formatNumber(summary.inventory_to_assign), tone: summary.inventory_to_assign ? 'warning' : 'neutral' },
    ];
  }

  /**
   * Couche de pilotage additive — au-dessus des files d'exécution
   * existantes (metricItems + renderOrderActionSection), jamais à leur
   * place. Consomme payload.signals (services/operations-workspace.js#
   * querySignals), jamais de recalcul métier côté navigateur
   * (doctrine dashboard_no_business_recompute).
   *
   * Volontairement absent : aucun signal "stock sous seuil d'alerte" par
   * hub/relais — cette notion n'existe dans aucune table du schéma
   * aujourd'hui (vérifié). L'inventer aurait affiché un chiffre qui a
   * l'air réel sans l'être.
   */
  function signalItems(signals = {}) {
    return [
      { key: 'collectes-retard', label: 'Collectes en retard', value: formatNumber(signals.collectes_en_retard), tone: signals.collectes_en_retard ? 'critical' : 'neutral' },
      { key: 'cash-securiser', label: 'Cash à sécuriser', value: formatKmf(signals.cash_a_securiser && signals.cash_a_securiser.total_kmf), tone: (signals.cash_a_securiser && signals.cash_a_securiser.count) ? 'warning' : 'neutral' },
      { key: 'incidents', label: 'Incidents ouverts', value: formatNumber(signals.incidents_ouverts), tone: signals.incidents_ouverts ? 'critical' : 'neutral' },
      { key: 'relais-actifs', label: 'Relais actifs', value: formatNumber(signals.relais_actifs), tone: 'neutral' },
    ];
  }

  const INCIDENT_TYPE_LABEL = Object.freeze({
    retard: 'Retard',
    blocage: 'Blocage',
    paiement: 'Paiement',
    stock: 'Stock',
    colis_endommage: 'Colis endommagé',
    colis_perdu: 'Colis perdu',
    client_absent: 'Client absent',
    autre: 'Autre',
  });

  const INCIDENT_PRIORITY_LABEL = Object.freeze({
    urgent: 'Urgent',
    high: 'Élevée',
    normal: 'Normale',
    low: 'Faible',
  });

  function renderSignals(rootNode, ui, doc, payload) {
    const signals = payload.signals || {};
    const slot = ui.Section.create({
      id: 'operations-signals',
      title: 'Signaux réseau',
      description: 'Ce que le serveur observe déjà sur ce marché — sans score ni priorité inventés côté navigateur.',
    });
    rootNode.appendChild(slot.element);

    const strip = doc.createElement('div');
    strip.className = 'kmc-metric-strip';
    strip.setAttribute('data-metric-strip', '');
    signalItems(signals).forEach(item => {
      const card = doc.createElement('article');
      card.className = `kmc-metric-card is-${item.tone || 'neutral'}`;
      if (item.key) card.setAttribute('data-metric-key', item.key);
      card.appendChild(text(doc, 'span', 'kmc-metric-label', item.label));
      card.appendChild(text(doc, 'strong', 'kmc-metric-value', item.value != null ? item.value : '—'));
      strip.appendChild(card);
    });
    slot.slot.appendChild(strip);

    const incidentsHost = doc.createElement('div');
    incidentsHost.className = 'kmc-workspace-subsection';
    incidentsHost.appendChild(text(doc, 'h3', 'kmc-workspace-subsection-title', 'Incidents ouverts'));
    slot.slot.appendChild(incidentsHost);
    ui.DataTable.render(incidentsHost, {
      emptyText: 'Aucun incident ouvert sur ce marché.',
      columns: [
        { key: 'type', label: 'Type', format: value => INCIDENT_TYPE_LABEL[value] || value },
        { key: 'relais_name', label: 'Relais' },
        { key: 'priority', label: 'Priorité', format: value => INCIDENT_PRIORITY_LABEL[value] || value },
        { key: 'created_at', label: 'Depuis', format: value => formatDate(value) },
      ],
      rows: signals.incidents || [],
    });

    const relaisHost = doc.createElement('div');
    relaisHost.className = 'kmc-workspace-subsection';
    relaisHost.appendChild(text(doc, 'h3', 'kmc-workspace-subsection-title', 'Relais à suivre'));
    slot.slot.appendChild(relaisHost);
    ui.DataTable.render(relaisHost, {
      emptyText: 'Aucun relais actif sur ce marché.',
      columns: [
        { key: 'name', label: 'Relais' },
        { key: 'island', label: 'Île / zone' },
        { key: 'disponibles', label: 'Colis disponibles', align: 'right' },
        { key: 'en_retard', label: 'Dont en retard (+72h)', align: 'right', format: value => (value ? String(value) : '—') },
        { key: 'cash_pending_kmf', label: 'Cash en attente', align: 'right', format: value => formatKmf(value) },
        { key: 'collectes_7j', label: 'Collectes (7j)', align: 'right' },
      ],
      rows: signals.par_relais || [],
    });
  }

  function setFeedback(rootNode, message, tone = 'neutral') {
    const target = rootNode.querySelector('[data-workspace-feedback]');
    if (!target) return;
    target.className = `kmc-workspace-feedback is-${tone}`;
    target.textContent = message || '';
  }

  function makeActionButton(doc, label, action) {
    const button = text(doc, 'button', 'kmc-workspace-action', label);
    button.type = 'button';
    button.setAttribute('data-workspace-action', action);
    return button;
  }

  function appendCell(doc, rowNode, content, className = '') {
    const cell = doc.createElement('td');
    if (className) cell.className = className;
    if (content && typeof content === 'object' && typeof content.nodeType === 'number') {
      cell.appendChild(content);
    } else {
      cell.textContent = content == null || content === '' ? '—' : String(content);
    }
    rowNode.appendChild(cell);
  }

  function renderActionTable(container, options) {
    container.replaceChildren();
    const doc = container.ownerDocument;
    const rows = Array.isArray(options.rows) ? options.rows : [];
    if (!rows.length) {
      const empty = text(doc, 'div', 'kmc-workspace-empty', options.emptyText || 'Rien à traiter');
      container.appendChild(empty);
      return empty;
    }

    const wrap = doc.createElement('div');
    wrap.className = 'kmc-workspace-table-wrap';
    const table = doc.createElement('table');
    table.className = 'kmc-workspace-table';
    const thead = doc.createElement('thead');
    const head = doc.createElement('tr');
    options.columns.forEach(column => {
      const th = text(doc, 'th', '', column.label);
      th.setAttribute('scope', 'col');
      head.appendChild(th);
    });
    thead.appendChild(head);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    rows.forEach(row => {
      const tr = doc.createElement('tr');
      options.columns.forEach(column => {
        const value = typeof column.render === 'function' ? column.render(row, doc) : row[column.key];
        appendCell(doc, tr, value, column.className || '');
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    container.appendChild(wrap);
    return table;
  }

  function createSection(rootNode, ui, title, description) {
    const section = ui.Section.create({ title, description });
    rootNode.appendChild(section.element);
    return section.slot;
  }

  function actionColumns(config) {
    return [
      { label: 'Référence', render: (row, doc) => config.referenceKind === 'parcel'
        ? text(doc, 'strong', 'kmc-workspace-ref-text', row.reference)
        : orderLink(doc, row.reference) },
      { label: 'Client', render: row => row.client_name || row.recipient_name || '—' },
      { label: 'Relais / destination', render: row => row.relais_name || row.relais_island || row.destination_island || '—' },
      { label: 'Montant', render: row => formatKmf(row.total_kmf) },
      { label: 'Depuis', render: row => formatDate(row.updated_at || row.shipped_at || row.created_at) },
      { label: '', className: 'is-action', render: () => '' },
    ];
  }

  async function runAction(context, button, options) {
    const confirmFn = context.confirm || (() => true);
    if (options.confirmMessage && !confirmFn(options.confirmMessage)) return null;
    const previous = button.textContent;
    button.disabled = true;
    button.textContent = 'En cours…';
    setFeedback(context.root, options.runningMessage || 'Action en cours…', 'neutral');
    let result;
    try {
      result = await jsonRequest(context.fetch, options.url, {
        method: 'POST',
        body: options.body,
        idempotencyKey: options.idempotencyKey,
      });
    } catch (error) {
      setFeedback(context.root, error.message, 'critical');
      button.disabled = false;
      button.textContent = previous;
      throw error;
    }
    if (typeof options.onSuccess === 'function') options.onSuccess(result);
    const message = typeof options.successMessage === 'function'
      ? options.successMessage(result)
      : (options.successMessage || 'Action appliquée.');
    const tone = typeof options.successTone === 'function' ? options.successTone(result) : 'positive';
    try {
      await context.reload();
      // La relecture reconstruit l'en-tête : le message est posé après, pour rester lisible.
      setFeedback(context.root, message, tone);
    } catch (error) {
      setFeedback(context.root, `${message} La relecture a échoué : ${error.message}`, 'critical');
    }
    return result;
  }

  // Adapter du même moteur d'actions, sans deuxième formulaire ni nouvel endpoint.
  async function mountPurchaseActions(host, {document:doc, fetch:fetchFn, user, marketCode, poId, onChange, compactPO=false, decisionOnly=null} = {}) {
    if (!['admin','agent_hub'].includes(user?.role) || !poId) throw new Error('Accès achat Hub requis');
    const cockpit = globalThis.KomerceHubLiveCockpit;
    if (!cockpit) throw new Error('Module achats indisponible');
    const feedback = text(doc,'p','kmc-workspace-feedback','');
    feedback.setAttribute('data-workspace-feedback','');
    feedback.setAttribute('role','status');
    const slot = doc.createElement('div');
    host.replaceChildren(feedback,slot);
    const state = {sel:{type:'po',id:poId},selectionInitialized:true,form:['commitment','payment'].includes(decisionOnly)?{po:poId,kind:decisionOnly}:null,picked:new Set()};
    let dossier;
    const context = {
      root:host,fetch:fetchFn,confirm:message=>doc.defaultView.confirm(message),
      reload:async()=>{
        dossier=await jsonRequest(fetchFn,endpointFor(marketCode,'supply'));
        paint();
        await onChange?.(dossier);
      },
    };
    function paint(){
      cockpit.render(slot,{
        document:doc,dossier,marketCode,state,isReadOnly:!dossier.cockpit?.viewer,purchaseOnly:true,compactPO,decisionOnly,
        act:(button,options)=>runAction(context,button,options),
        reload:context.reload,
        feedback:(message,tone)=>setFeedback(host,message,tone),
      });
    }
    dossier=await jsonRequest(fetchFn,endpointFor(marketCode,'supply'));
    paint();
    return {reload:context.reload, busy:()=>Boolean(state.pending)};
  }

  const RECEIVABLE_ENDPOINT = '/api/scans/hub/receivable';
  const RECEIVE_ENDPOINT = '/api/scans/hub/receive';
  const PHYSICAL_CODE_CONFIRM_ENDPOINT = '/api/hub/physical-codes/confirm';
  const RECEPTION_STATE_LABELS = Object.freeze({ NOT_RECEIVED: 'Non reçu', PARTIAL: 'Partiel', COMPLETE: 'Complet' });

  const WORKSPACE_VIEWS = Object.freeze([
    { id: 'hub', label: 'Hub' },
    { id: 'relay', label: 'Relais' },
    { id: 'inventory', label: 'Stock à affecter' },
  ]);

  // Hub live · Exécution : actions Hub uniquement (jamais Relais) + réception fournisseur.
  const EXECUTION_VIEWS = Object.freeze([
    { id: 'supply', label: 'Dossiers' },
    { id: 'labels', label: 'Étiquettes QR' },
    { id: 'reception', label: 'Réceptions' },
    { id: 'hub', label: 'Actions Hub' },
    { id: 'inventory', label: 'Stock à affecter' },
  ]);

  // Relais live · Exécution : actions Relais uniquement (encaisser, réceptionner, remettre) — jamais Hub.
  const RELAY_LIVE_TABS = Object.freeze([{ id: 'relay', label: 'Opérations' }, { id: 'cash', label: 'Cash & dépôts' }, { id: 'returns', label: 'Retours & SAV' }]);

  function newReceptionReference() {
    const crypto = globalThis.crypto;
    const id = crypto && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    return `SUPPLIER_PACKAGE-${id}`;
  }

  // Référence stable par saisie : un renvoi (réseau, double clic) rejoue la même réception, jamais une seconde.
  function receptionReferenceFor(context, purchaseOrderId) {
    if (!context.receiveRefs) context.receiveRefs = new Map();
    if (!context.receiveRefs.has(purchaseOrderId)) context.receiveRefs.set(purchaseOrderId, newReceptionReference());
    return context.receiveRefs.get(purchaseOrderId);
  }

  // V42 : les identités techniques restent dans les requêtes et la traçabilité.
  function receiptDisplayReference(reference) {
    const value=String(reference??'').trim();
    if(!value)return 'Non disponible';
    if(/^SUPPLIER_PACKAGE-/i.test(value)||/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))return 'Réception fournisseur';
    return value;
  }

  function requestedRailLabel(rail) {
    if(rail==='SEA_STANDARD')return 'Maritime';
    if(rail==='AIR_EXPRESS')return 'Aérien';
    if(rail===null)return 'À affecter';
    return 'Non disponible';
  }

  function receptionMessage(result) {
    if (result && result.idempotent_replay) {
      return `Réception déjà traitée${result.unit && result.unit.reference ? ` (${receiptDisplayReference(result.unit.reference)})` : ''} : aucune nouvelle mutation.`;
    }
    if (result && result.quarantined) {
      return `Colis mis en quarantaine (${result.reason_code || 'écart constaté'}) : un incident de réconciliation est ouvert, le stock n’est pas augmenté.`;
    }
    return 'Réception enregistrée.';
  }

  // Le raccourci ne préremplit jamais au montage : seulement après un geste
  // explicite, avec preuve de chaque référence restante.
  function canFillVerifiedReceipt(inputs, scannedCodeBySku, manual, proof) {
    const remaining=inputs.filter(({line})=>Number(line.remaining_quantity)>0);
    return remaining.length>0 && remaining.every(({line})=>Boolean(line.product_sku_id)&&
      (manual?String(proof||'').trim().length>=6:scannedCodeBySku.has(String(line.product_sku_id))));
  }

  function fillVerifiedReceipt(inputs, scannedCodeBySku, manual, proof) {
    if(!canFillVerifiedReceipt(inputs,scannedCodeBySku,manual,proof))return false;
    for(const {input,line} of inputs)input.value=String(line.remaining_quantity);
    return true;
  }

  // V42 (C7) : réceptions canoniques enchaînées depuis un seul écran ; chaque PO reste une réception distincte (même writer),
  // le résultat de chacune est conservé et un échec partiel reste explicite, sans annuler les réceptions déjà faites.
  function recordReceptionOutcome(context, po, ok, detail) {
    if (!Array.isArray(context.receptionChain)) context.receptionChain = [];
    context.receptionChain.push({ id: String(po.purchase_order_id), label: `PO ${String(po.purchase_order_id).slice(0, 8)}`, ok, detail });
  }

  function renderReceptionChain(doc, context, orders, onNext) {
    const chain = context.receptionChain || [];
    if (!chain.length) return null;
    const panel = doc.createElement('section');
    panel.className = 'kmc-workspace-note';
    panel.setAttribute('data-hub-reception-chain', '');
    const failed = chain.filter((x) => !x.ok).length;
    panel.appendChild(text(doc, 'strong', '', `Réceptions de cette session : ${chain.length - failed} enregistrée(s)` + (failed ? ` · ${failed} en échec` : '')));
    const list = doc.createElement('ul');
    for (const entry of chain) {
      const item = text(doc, 'li', '', `${entry.label} · ${entry.ok ? 'reçue' : 'ÉCHEC'} · ${entry.detail}`);
      item.setAttribute('data-chain-state', entry.ok ? 'ok' : 'failed');
      list.appendChild(item);
    }
    panel.appendChild(list);
    const done = new Set(chain.filter((x) => x.ok).map((x) => x.id));
    const next = orders.find((o) => !done.has(String(o.purchase_order_id)) && String(o.purchase_order_id) !== String(context.receptionPO));
    if (next) {
      const button = text(doc, 'button', 'kmc-workspace-action is-secondary', 'PO suivante à recevoir');
      button.type = 'button';
      button.setAttribute('data-hub-reception-next', '');
      button.addEventListener('click', () => onNext(String(next.purchase_order_id)));
      panel.appendChild(button);
    }
    return panel;
  }

  function createReceptionCard(doc, context, po) {
    const card = doc.createElement('article');
    card.className = 'kmc-workspace-receive-card';
    card.setAttribute('data-receive-po', po.purchase_order_id);

    const head = doc.createElement('header');
    head.className = 'kmc-workspace-receive-head';
    head.appendChild(text(doc, 'strong', '', (po.supplier && po.supplier.name) || 'Fournisseur non renseigné'));
    head.appendChild(text(doc, 'span', 'kmc-workspace-muted',
      `PO ${String(po.purchase_order_id).slice(0, 8)} · ${po.supplier_order_ref || 'sans référence fournisseur'} · statut fournisseur : ${po.po_status} (information, pas une réception)`));
    card.appendChild(head);
    // Douchette USB (mode clavier) : un scan reconnaît une référence, jamais un client.
    const scannerPanel = doc.createElement('div');
    scannerPanel.className = 'kmc-workspace-receive-scanner';
    const scannerLabel = text(doc, 'label', 'kmc-workspace-receive-scan-label', 'Identifier la référence reçue');
    const scannerInput = doc.createElement('input');
    scannerInput.type = 'text';
    scannerInput.autocomplete = 'off';
    scannerInput.className = 'kmc-workspace-receive-scan-input';
    scannerInput.placeholder = 'EAN, GTIN ou code fournisseur — Entrée';
    scannerInput.setAttribute('aria-label', 'Scanner le code physique de la référence fournisseur');
    scannerLabel.appendChild(scannerInput);
    scannerPanel.appendChild(scannerLabel);
    const scannerResult = text(doc, 'span', 'kmc-workspace-receive-scan-result', 'Scanner la référence avant de déclarer sa quantité reçue.');
    scannerResult.setAttribute('role', 'status');
    scannerResult.setAttribute('aria-live','polite');
    // Caméra mobile : même identification autorisée que la douchette clavier.
    // Ce bouton lit le code fournisseur. Les QR opaques Komerce auront
    // un résolveur serveur dédié, ils ne sont jamais traités comme un droit d'accès.
    const cameraButton = text(doc, 'button', 'kmc-workspace-action', 'Scanner avec la caméra');
    cameraButton.type = 'button';
    cameraButton.setAttribute('data-hub-mobile-camera', '');
    const cameraStop = text(doc, 'button', 'kmc-workspace-action', 'Arrêter la caméra');
    cameraStop.type = 'button';
    cameraStop.hidden = true;
    const cameraVideo = doc.createElement('video');
    cameraVideo.setAttribute('playsinline', '');
    cameraVideo.setAttribute('muted', '');
    cameraVideo.muted = true;
    cameraVideo.autoplay = true;
    cameraVideo.hidden = true;
    cameraVideo.style.cssText = 'display:block;width:100%;max-width:360px;max-height:320px;object-fit:cover;border-radius:8px';
    cameraVideo.style.display = 'none';
    scannerPanel.appendChild(cameraButton);
    scannerPanel.appendChild(cameraStop);
    scannerPanel.appendChild(cameraVideo);
    // Mode dégradé : sans code lisible, l'agent justifie une constatation manuelle ; la provenance
    // enregistrée est MANUAL (jamais SCAN), avec la même vérification de quantité et de variante.
    const manualProof = doc.createElement('input');
    manualProof.type = 'text';
    manualProof.maxLength = 500;
    manualProof.className = 'kmc-workspace-receive-manual-proof';
    manualProof.placeholder = 'Ex. scanner indisponible, contrôle visuel';
    manualProof.setAttribute('aria-label', 'Justification de la réception en saisie manuelle');
    manualProof.setAttribute('data-receive-manual-proof', '');
    manualProof.hidden = true;
    // Interrupteur explicite : un scanner émule un clavier, la frappe seule ne prouve pas la provenance.
    const manualToggleLabel = text(doc, 'label', 'kmc-workspace-receive-manual-toggle', 'Saisie manuelle (sans scanner) ');
    const manualToggle = doc.createElement('input');
    manualToggle.type = 'checkbox';
    manualToggle.setAttribute('data-receive-manual-toggle', '');
    manualToggle.setAttribute('aria-label', 'Saisie manuelle : provenance MANUAL avec justification obligatoire');
    manualToggleLabel.appendChild(manualToggle);
    scannerPanel.appendChild(manualToggleLabel);
    scannerPanel.appendChild(scannerResult);
    const manualProofLabel = text(doc, 'label', 'kmc-workspace-receive-field-label',
      'Justification manuelle · obligatoire (6 caractères minimum)');
    manualProofLabel.hidden = true;
    manualProofLabel.appendChild(manualProof);
    scannerPanel.appendChild(manualProofLabel);
    card.appendChild(scannerPanel);

    const wrap = doc.createElement('div');
    wrap.className = 'kmc-workspace-table-wrap';
    const table = doc.createElement('table');
    table.className = 'kmc-workspace-table';
    const thead = doc.createElement('thead');
    const headRow = doc.createElement('tr');
    ['Article', 'Attendu', 'Reçu', 'Restant', 'État', 'Reçu maintenant'].forEach(label => headRow.appendChild(text(doc, 'th', '', label)));
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = doc.createElement('tbody');
    const inputs = [];
    const scannedCodeBySku = new Map();
    po.lines.forEach((line, index) => {
      const row = doc.createElement('tr');
      row.appendChild(text(doc, 'td', '', line.product_name));
      row.appendChild(text(doc, 'td', '', formatNumber(line.expected_quantity)));
      row.appendChild(text(doc, 'td', '', formatNumber(line.received_quantity)));
      row.appendChild(text(doc, 'td', '', formatNumber(line.remaining_quantity)));
      row.appendChild(text(doc, 'td', '', RECEPTION_STATE_LABELS[line.reception_state] || line.reception_state));
      const cell = doc.createElement('td');
      const input = doc.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = String(line.remaining_quantity);
      input.step = '1';
      input.inputMode = 'numeric';
      input.className = 'kmc-workspace-receive-qty';
      input.setAttribute('data-receive-line', String(index));
      input.setAttribute('aria-label', `Quantité reçue maintenant pour ${line.product_name}`);
      cell.appendChild(input);
      row.appendChild(cell);
      tbody.appendChild(row);
      inputs.push({ input, line });
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    card.appendChild(wrap);

    const footer = doc.createElement('div');
    footer.className = 'kmc-workspace-receive-footer';
    const tracking = doc.createElement('input');
    tracking.type = 'text';
    tracking.className = 'kmc-workspace-receive-tracking';
    tracking.maxLength = 120;
    tracking.placeholder = 'Suivi / référence du colis (facultatif)';
    tracking.setAttribute('aria-label', 'Suivi ou référence du colis reçu');
    const trackingLabel = text(doc, 'label', 'kmc-workspace-receive-field-label',
      'Suivi ou référence du colis · facultatif');
    trackingLabel.appendChild(tracking);
    footer.appendChild(trackingLabel);
    const hint = text(doc, 'span', 'kmc-workspace-muted kmc-workspace-receive-hint', 'Saisissez la quantité réellement reçue. Aucune quantité n’est préremplie.');
    footer.appendChild(hint);
    const button = makeActionButton(doc, 'Enregistrer la réception', 'receive-supplier');
    button.disabled = true;
    footer.appendChild(button);
    card.appendChild(footer);
    // Réception intégrale de ce qui reste sur la PO : raccourci explicite,
    // sans POST et sans changement de la règle FIFO d'allocation serveur.
    let fullReceipt=null;
    if(context.compactPO){
      fullReceipt=makeActionButton(doc,'Tout le restant est reçu et compté','receive-full-verified');
      fullReceipt.disabled=true;
      fullReceipt.addEventListener('click',()=>{
        if(fullReceipt.disabled)return;
        if(fillVerifiedReceipt(inputs,scannedCodeBySku,manualToggle.checked,manualProof.value))sync();
      });
      footer.insertBefore(fullReceipt,button);
    }

    function collect() {
      const contents = [];
      let invalid = false;
      inputs.forEach(({ input, line }) => {
        const raw = String(input.value || '').trim();
        if (raw === '') return;
        const quantity = Number(raw);
        if (!Number.isInteger(quantity) || quantity < 0 || quantity > line.remaining_quantity) { invalid = true; return; }
        if (quantity > 0) {
          contents.push({
            purchase_order_id: po.purchase_order_id,
            ...(line.product_sku_id ? { product_sku_id: line.product_sku_id } : {}),
            ...(manualToggle.checked
              ? (line.product_sku_id && String(manualProof.value || '').trim().length >= 6
                ? { evidence_method: 'MANUAL', evidence_ref: String(manualProof.value).trim() } : {})
              : (scannedCodeBySku.has(String(line.product_sku_id))
                ? { evidence_code: scannedCodeBySku.get(String(line.product_sku_id)) } : {})),
            quantity,
          });
        }
      });
      return { contents, invalid };
    }

    function sync() {
      const { contents, invalid } = collect();
      const unverified = contents.some(item => !item.evidence_code && item.evidence_method !== 'MANUAL');
      button.disabled = invalid || contents.length === 0 || unverified;
      if(fullReceipt){
        fullReceipt.disabled=!canFillVerifiedReceipt(inputs,scannedCodeBySku,manualToggle.checked,manualProof.value);
      }
      hint.textContent = invalid
        ? 'Quantité invalide : entier entre 0 et le restant attendu.'
        : unverified ? (manualToggle.checked
          ? 'Saisie manuelle : justification de 6 caractères minimum obligatoire.'
          : 'Scanner toutes les références reçues, ou activer « Saisie manuelle » et la justifier.')
        : 'Quantité réellement comptée et références scannées : prêt à enregistrer.';
    }
    inputs.forEach(({ input }) => input.addEventListener('input', sync));
    manualProof.addEventListener('input', sync);
    manualToggle.addEventListener('change', () => {
      manualProof.hidden = !manualToggle.checked;
      manualProofLabel.hidden = !manualToggle.checked;
      scannerResult.textContent = manualToggle.checked
        ? 'Saisie manuelle active : provenance MANUAL, justification obligatoire.'
        : 'Scanner la référence avant de déclarer sa quantité reçue.';
      sync();
    });
    let scanning = false;
    const PHYSICAL_CODE_TYPES = Object.freeze([
      ['EAN_GTIN', 'EAN / GTIN imprimé (universel)'],
      ['SUPPLIER_BARCODE', 'Code-barres du fournisseur'],
      ['KOM_LOT_LABEL', 'Étiquette de lot Komerce'],
    ]);
    const confirmBox = doc.createElement('form');
    confirmBox.className = 'kmc-workspace-receive-confirm';
    confirmBox.setAttribute('data-physical-confirm', '');
    confirmBox.hidden = true;
    scannerPanel.appendChild(confirmBox);

    function closeConfirm() {
      confirmBox.hidden = true;
      confirmBox.replaceChildren();
    }

    // Code inconnu : l'agent, colis en main, rattache l'EAN à la variante attendue sur CETTE PO.
    // Le code identifie la référence, jamais la commande ni un exemplaire.
    function openConfirm(code) {
      confirmBox.replaceChildren();
      confirmBox.hidden = false;
      confirmBox.appendChild(text(doc, 'span', 'kmc-workspace-muted',
        `Code ${code} inconnu pour ce fournisseur. Colis en main, choisissez la variante attendue sur cette PO.`));
      const variant = doc.createElement('select');
      variant.setAttribute('aria-label', 'Variante attendue sur la PO');
      variant.setAttribute('data-confirm-variant', '');
      variant.appendChild(Object.assign(doc.createElement('option'), { value: '', textContent: 'Variante attendue…' }));
      po.lines.filter(line => line.product_sku_id).forEach(line => {
        variant.appendChild(Object.assign(doc.createElement('option'), {
          value: String(line.product_sku_id),
          textContent: `${line.product_name} (attendu ${formatNumber(line.expected_quantity)})`,
        }));
      });
      const type = doc.createElement('select');
      type.setAttribute('aria-label', 'Type de code');
      type.setAttribute('data-confirm-type', '');
      PHYSICAL_CODE_TYPES.forEach(([value, label]) => type.appendChild(Object.assign(doc.createElement('option'), { value, textContent: label })));
      const proof = doc.createElement('input');
      proof.type = 'text';
      proof.maxLength = 500;
      proof.placeholder = 'Preuve : référence de la photo ou de la note';
      proof.setAttribute('aria-label', 'Référence de la photo ou de la note');
      proof.setAttribute('data-confirm-proof', '');
      const submit = makeActionButton(doc, 'Valider la confirmation', 'confirm-physical-code');
      submit.type = 'submit';
      submit.disabled = true;
      const cancel = makeActionButton(doc, 'Annuler', 'cancel-physical-code');
      cancel.addEventListener('click', closeConfirm);
      const syncConfirm = () => { submit.disabled = !variant.value || !String(proof.value || '').trim(); };
      variant.addEventListener('change', syncConfirm);
      proof.addEventListener('input', syncConfirm);
      [variant, type, proof].forEach(node => confirmBox.appendChild(node));
      const actions = doc.createElement('div');
      actions.className = 'kmc-workspace-receive-confirm-actions';
      actions.appendChild(submit);
      actions.appendChild(cancel);
      confirmBox.appendChild(actions);
      confirmBox.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        submit.disabled = true;
        scannerResult.textContent = 'Confirmation en cours…';
        scannerResult.dataset.scanTone = 'pending';
        try {
          await jsonRequest(context.fetch, PHYSICAL_CODE_CONFIRM_ENDPOINT, {
            method: 'POST',
            body: {
              purchase_order_id: po.purchase_order_id,
              product_sku_id: variant.value,
              code,
              code_type: type.value,
              proof_ref: String(proof.value).trim(),
            },
          });
          closeConfirm();
          await identify(code);
        } catch (error) {
          scannerResult.textContent = `Confirmation refusée : ${error.message}`;
          scannerResult.dataset.scanTone = 'error';
          submit.disabled = false;
        }
      };
      variant.focus();
    }

    async function identify(code) {
      scanning = true;
      scannerInput.disabled = true;
      scannerResult.textContent = 'Identification en cours…';
      scannerResult.dataset.scanTone = 'pending';
      try {
        const query = new URLSearchParams({ purchase_order_id: String(po.purchase_order_id), code });
        const matched = await jsonRequest(context.fetch, `${endpointFor(context.marketCode, 'supply/physical-code')}?${query}`);
        const candidate = inputs.find(({ line }) => String(line.product_sku_id || '') === String(matched.product_sku_id) && Number(line.remaining_quantity) > 0);
        if (!candidate) {
          scannerResult.textContent = 'Référence reconnue, mais aucune quantité attendue dans cette PO : traiter l’écart.';
          scannerResult.dataset.scanTone = 'warning';
          return;
        }
        scannerResult.textContent = matched.confirmed
          ? `Référence confirmée : ${candidate.line.product_name}. Comptez puis saisissez la quantité réellement reçue.`
          : `Référence fournisseur déclarée : ${candidate.line.product_name}. Vérification physique du code à confirmer.`;
        scannerResult.dataset.scanTone = matched.confirmed ? 'success' : 'warning';
        if (matched.confirmed && !manualToggle.checked) {
          scannedCodeBySku.set(String(candidate.line.product_sku_id), String(matched.code));
        }
        sync();
        candidate.input.focus();
      } catch (error) {
        scannerResult.textContent = `Code non reconnu ou incompatible avec cette PO (${error.code || 'contrôle requis'}).`;
        scannerResult.dataset.scanTone = 'error';
        if (error.code === 'HUB_PHYSICAL_CODE_UNKNOWN') {
          const propose = makeActionButton(doc, 'Confirmer cette référence', 'open-physical-confirm');
          propose.addEventListener('click', () => { propose.remove(); openConfirm(code); });
          scannerResult.appendChild(doc.createTextNode(' '));
          scannerResult.appendChild(propose);
        }
        scannerInput.focus();
      } finally {
        scanning = false;
        scannerInput.disabled = false;
      }
    }

    let hubCameraStream = null;
    let hubCameraRunning = false;
    let hubCameraFrame = null;
    const stopHubCamera = () => {
      hubCameraRunning = false;
      if (hubCameraFrame != null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(hubCameraFrame);
      hubCameraFrame = null;
      if (hubCameraStream) hubCameraStream.getTracks().forEach(track => track.stop());
      hubCameraStream = null;
      cameraVideo.srcObject = null;
      cameraVideo.hidden = true;
      cameraVideo.style.display = 'none';
      cameraStop.hidden = true;
      cameraButton.hidden = false;
    };
    cameraStop.addEventListener('click', stopHubCamera);
    cameraButton.addEventListener('click', async () => {
      if (hubCameraRunning) return;
      const Media = typeof navigator !== 'undefined' && navigator.mediaDevices;
      const Detector = typeof globalThis !== 'undefined' && globalThis.BarcodeDetector;
      if (!Media || !Media.getUserMedia || !Detector) {
        scannerResult.textContent = 'Scan caméra non disponible dans ce navigateur. Utilisez Chrome Android à jour en HTTPS, une douchette ou la saisie manuelle justifiée.';
        scannerResult.dataset.scanTone = 'warning';
        return;
      }
      cameraButton.disabled = true;
      try {
        const supported = await Detector.getSupportedFormats();
        const formats = ['qr_code', 'code_128', 'ean_13', 'ean_8', 'upc_a'].filter(f => supported.includes(f));
        if (!formats.length) throw new Error('Aucun format de code pris en charge');
        const detector = new Detector({ formats });
        hubCameraStream = await Media.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } });
        cameraVideo.srcObject = hubCameraStream;
        cameraVideo.hidden = false;
        cameraVideo.style.display = 'block';
        cameraButton.hidden = true;
        cameraStop.hidden = false;
        hubCameraRunning = true;
        await cameraVideo.play();
        const inspect = async () => {
          if (!hubCameraRunning) return;
          if (!cameraVideo.isConnected || (typeof document !== 'undefined' && document.hidden)) {
            stopHubCamera();
            return;
          }
          try {
            const found = await detector.detect(cameraVideo);
            const code = found.find(c => String(c.rawValue || '').trim());
            if (code) {
              const value = String(code.rawValue).trim();
              stopHubCamera();
              scannerInput.value = value;
              await identify(value);
              return;
            }
          } catch (error) {
            scannerResult.textContent = 'Lecture caméra impossible : ' + String(error.message || 'réessayez');
            scannerResult.dataset.scanTone = 'warning';
          }
          if (hubCameraRunning && typeof requestAnimationFrame === 'function') hubCameraFrame = requestAnimationFrame(inspect);
        };
        hubCameraFrame = requestAnimationFrame(inspect);
      } catch (error) {
        stopHubCamera();
        scannerResult.textContent = 'Caméra indisponible ou permission refusée : ' + String(error.message || 'autorisation requise');
        scannerResult.dataset.scanTone = 'warning';
      } finally {
        cameraButton.disabled = false;
      }
    });

    scannerInput.addEventListener('keydown', async event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const code = String(scannerInput.value || '').trim();
      if (!code || scanning) return;
      closeConfirm();
      await identify(code);
    });

    button.addEventListener('click', () => {
      const { contents, invalid } = collect();
      if (invalid || !contents.length || contents.some(item => !item.evidence_code && item.evidence_method !== 'MANUAL')) return;
      const total = contents.reduce((sum, item) => sum + item.quantity, 0);
      const trackingRef = String(tracking.value || '').trim();
      runAction(context, button, {
        url: RECEIVE_ENDPOINT,
        body: { reference: receptionReferenceFor(context, po.purchase_order_id), ...(trackingRef ? { tracking_ref: trackingRef } : {}), contents },
        confirmMessage: `Confirmer la réception physique de ${total} article(s) du PO ${String(po.purchase_order_id).slice(0, 8)} ?`,
        runningMessage: 'Réception en cours…',
        successMessage: receptionMessage,
        successTone: result => (result && result.quarantined ? 'critical' : 'positive'),
        onSuccess: () => { context.receiveRefs.delete(po.purchase_order_id); recordReceptionOutcome(context, po, true, `${total} article(s) reçu(s)`); },
      }).catch(error => {
        recordReceptionOutcome(context, po, false, error && error.message ? error.message : 'Échec de la réception');
        if (error && error.code === 'HUB_RECEPTION_REFERENCE_CONFLICT') {
          context.receiveRefs.delete(po.purchase_order_id);
          setFeedback(context.root, 'Cette saisie existe déjà avec un contenu différent. Vérifiez les quantités restantes, puis recommencez.', 'critical');
        }
      });
    });
    return card;
  }

  // T8/HB-08 : le colis arrive physiquement sans manifeste. Aucun contenu, aucune PO
  // ni quantité ne sont supposés. Le writer est le même /api/scans/hub/receive.
  function createUnmanifestedArrivalCard(doc, context) {
    const card = doc.createElement('article');
    card.className = 'kmc-workspace-receive-card';
    card.setAttribute('data-hub-unmanifested-arrival', '');
    card.appendChild(text(doc, 'h3', '', 'Arrivée fournisseur sans manifeste'));
    card.appendChild(text(doc, 'p', 'kmc-workspace-muted',
      'Constater uniquement le colis physiquement présent. Aucun article n’est attribué à une commande avant déballage et rapprochement.'));
    const form = doc.createElement('form');
    form.setAttribute('data-hub-unmanifested-form', '');
    card.appendChild(form);
    const physical = doc.createElement('input');
    physical.type = 'text';
    physical.maxLength = 200;
    physical.value = context.unmanifestedArrivalReference || newReceptionReference();
    context.unmanifestedArrivalReference = physical.value;
    physical.setAttribute('aria-label', 'Référence physique unique du colis sans manifeste');
    physical.setAttribute('data-hub-unmanifested-reference', '');
    physical.addEventListener('input', () => {
      context.unmanifestedArrivalReference = String(physical.value || '').trim();
      sync();
    });
    const location = doc.createElement('input');
    location.type = 'text';
    location.maxLength = 120;
    location.placeholder = 'Zone de réception réelle (obligatoire)';
    location.setAttribute('aria-label', 'Zone physique où le colis est reçu');
    location.setAttribute('data-hub-unmanifested-location', '');
    const tracking = doc.createElement('input');
    tracking.type = 'text';
    tracking.maxLength = 120;
    tracking.placeholder = 'Tracking fournisseur (facultatif)';
    tracking.setAttribute('aria-label', 'Tracking réel du colis sans manifeste');
    tracking.setAttribute('data-hub-unmanifested-tracking', '');
    for(const [node,label] of [[physical,'Référence physique du colis'],[location,'Zone de réception · obligatoire'],[tracking,'Suivi fournisseur · facultatif']]){
      const wrapper=text(doc,'label','kmc-workspace-receive-field-label',label);
      wrapper.appendChild(node);form.appendChild(wrapper);
    }
    const button = makeActionButton(doc, 'Attester l’arrivée sans manifeste', 'hub-unmanifested-arrival');
    button.type = 'submit';
    button.disabled = true;
    const hint = text(doc, 'p', 'kmc-workspace-muted',
      'Sans manifeste : aucun SKU, quantité ou PO créé. La tâche « Colis à rapprocher » reste à traiter.');
    form.appendChild(hint);
    form.appendChild(button);
    function sync() {
      button.disabled = String(physical.value || '').trim().length < 6 ||
        String(location.value || '').trim().length < 4;
    }
    location.addEventListener('input', sync);
    form.addEventListener('submit', event => {
      event.preventDefault();
      sync();
      if (button.disabled) return;
      const reference = String(physical.value).trim();
      const locationRef = String(location.value).trim();
      const trackingRef = String(tracking.value).trim();
      runAction(context, button, {
        url: RECEIVE_ENDPOINT,
        body: {
          reference, location_ref: locationRef, ...(trackingRef ? { tracking_ref: trackingRef } : {}),
          contents: [],
        },
        confirmMessage: 'Le colis ' + reference + ' est-il physiquement présent à ' + locationRef +
          ' ? Il sera enregistré sans articles ni PO jusqu’au rapprochement.',
        runningMessage: 'Constat d’arrivée physique en cours…',
        successMessage: result => 'Arrivée enregistrée : ' + (result?.unit?.reference || reference) +
          '. Colis à rapprocher, aucune quantité attribuée.',
        onSuccess: () => { context.unmanifestedArrivalReference = null; },
      }).catch(error => {
        setFeedback(context.root, 'Arrivée non confirmée : ' + error.message +
          '. Vérifiez le dossier par référence avant de recommencer (réponse réseau possiblement perdue).', 'critical');
      });
    });
    return card;
  }

  // Same authenticated PDF/print handlers for both the physical workshop and Kanban.
  // Only render the server-issued PNG and its printed alias, never inject
  // the print document's HTML, CSS, scripts or arbitrary remote image URLs.
  function readIssuedQrTickets(tickets) {
    return Array.from(tickets).map(ticket=>{
      const src=ticket.querySelector('img.qr')?.getAttribute('src')||'';
      const alias=ticket.querySelector('.alias')?.textContent?.trim()||'';
      if(!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(src)||
         !/^[A-HJ-NP-Z2-9]{8}$/i.test(alias))throw Error('Étiquette QR non conforme');
      return {src,alias};
    });
  }

  function withdrawalAllocationIndex(rows,label) {
    if(label?.target_type!=='ARTICLE'||!label.allocation_id)return -1;
    const matches=rows.map((row,index)=>({row,index})).filter(({row})=>String(row.allocation_id)===String(label.allocation_id));
    return matches.length===1?matches[0].index:-1;
  }

  function boxCloseValidation(weight,physicalChecked) {
    const weightKg=Number(String(weight||'').replace(',','.'));
    if(!Number.isFinite(weightKg)||weightKg<=0)return {error:'Indiquez un poids positif avant fermeture.'};
    if(physicalChecked!==true)return {error:'Confirmez le contrôle du contenu physique avant fermeture.'};
    return {weightKg};
  }

  function articleLabelLinks(doc,context) {
    const openLabelPrint = async(event,href)=>{
      event.preventDefault();
      const popup=typeof window!=='undefined'?window.open('about:blank','_blank'):null;
      if(!popup){
        setFeedback(context.root,'Autorisez l’ouverture de la fenêtre d’impression dans le navigateur.','critical');
        return;
      }
      try{
        const response=await context.fetch(href,{method:'GET',credentials:'include',headers:{Accept:'text/html'}});
        if(!response.ok)throw new Error('HTTP '+response.status+' · émettez d’abord les étiquettes');
        const documentBlob=await response.blob();
        const printUrl=URL.createObjectURL(documentBlob);
        popup.location.href=printUrl;
        // Un document Blob doit rester disponible pendant l'ouverture/impression.
        popup.addEventListener('pagehide',()=>URL.revokeObjectURL(printUrl),{once:true});
      }catch(error){
        popup.close();
        setFeedback(context.root,'Impression indisponible : '+String(error.message||'erreur'),'critical');
      }
    };
    // Direct PDF download remains authenticated through the canonical dashboard
    // fetch; no public QR URL or backend state transition is involved.
    const downloadLabelPdf = async(event,href,filename)=>{
      event.preventDefault();
      try{
        const response=await context.fetch(href,{
          method:'GET',credentials:'include',headers:{Accept:'application/pdf'}
        });
        if(!response.ok)throw new Error('HTTP '+response.status+' · émettez d’abord les étiquettes');
        const mime=String(response.headers.get('Content-Type')||'').toLowerCase();
        if(!mime.includes('application/pdf'))throw new Error('Document PDF invalide');
        const blob=await response.blob();
        if(blob.size<100||!blob.type.includes('pdf'))throw new Error('PDF vide ou invalide');
        const url=URL.createObjectURL(blob);
        const a=doc.createElement('a');
        a.href=url;a.download=filename;a.style.display='none';
        doc.body.appendChild(a);a.click();a.remove();
        // Browsers read the blob asynchronously when a download begins.
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      }catch(error){
        setFeedback(context.root,'Téléchargement PDF indisponible : '+String(error.message||'erreur'),'critical');
      }
    };
    const pdfLink=(type,id,format)=>{
      const a=doc.createElement('a');
      a.href=endpointFor(context.marketCode,'labels/'+type+'/'+encodeURIComponent(id)+'/pdf?format='+format);
      a.textContent=format==='a4'?'Télécharger PDF A4':'Télécharger PDF 80 mm';
      a.setAttribute('data-hub-pdf-'+(type==='articles'?'article':'box')+'-'+format,'');
      a.addEventListener('click',event=>downloadLabelPdf(event,a.href,
        'KOMERCE-'+(type==='articles'?'ARTICLE':'COMBOX')+'-'+context.marketCode+'-'+format+'.pdf'));
      return a;
    };

    const qrPreview=(type,id,placement)=>{
      const wrap=doc.createElement('div');wrap.setAttribute('data-hub-inline-qr','');
      const suffix=placement==='available'?' disponibles':placement?' placés':'';
      const toggle=makeActionButton(doc,'Afficher les QR'+suffix,'preview-issued-qr');
      const panel=doc.createElement('div');panel.hidden=true;
      toggle.setAttribute('aria-expanded','false');
      toggle.addEventListener('click',async()=>{
        if(!panel.hidden){panel.hidden=true;panel.replaceChildren();toggle.textContent='Afficher les QR'+suffix;toggle.setAttribute('aria-expanded','false');return;}
        toggle.disabled=true;
        try{
          const href=endpointFor(context.marketCode,'labels/'+type+'/'+encodeURIComponent(id)+'/print?format=thermal'+(placement?'&placement='+encodeURIComponent(placement):''));
          const response=await context.fetch(href,{method:'GET',credentials:'include',headers:{Accept:'text/html'}});
          if(response.status===404&&placement){
            if(!wrap.isConnected)return;
            panel.appendChild(text(doc,'p','kmc-workspace-note','Aucun QR associé à ce placement.'));
            panel.hidden=false;toggle.textContent='Masquer les QR'+suffix;toggle.setAttribute('aria-expanded','true');return;
          }
          if(!response.ok)throw Error('HTTP '+response.status+' · vérifiez que les étiquettes sont émises');
          const parsed=new doc.defaultView.DOMParser().parseFromString(await response.text(),'text/html');
          const tickets=readIssuedQrTickets(parsed.querySelectorAll('.ticket'));
          if(!tickets.length)throw Error('Aucun QR émis disponible');
          if(!wrap.isConnected)return;
          for(const {src,alias} of tickets){
            const item=doc.createElement('figure');const img=doc.createElement('img');
            img.src=src;img.alt='QR Komerce '+alias;img.width=150;img.height=150;img.loading='lazy';
            item.append(img,text(doc,'figcaption','',alias));panel.appendChild(item);
          }
          panel.hidden=false;toggle.textContent='Masquer les QR'+suffix;toggle.setAttribute('aria-expanded','true');
        }catch(error){setFeedback(context.root,'QR indisponible : '+String(error.message||'erreur'),'critical');}
        finally{toggle.disabled=false;}
      });
      wrap.append(toggle,panel);return wrap;
    };
    return {openLabelPrint,pdfLink,qrPreview};
  }

  // Reuse the capability-gated print representation; only copy validated image
  // data and text into newly created DOM nodes. Never insert the print document.
  async function renderIssuedArticleUnits(doc,context,line,issued,host,scanTargets){
    try{
      const href=endpointFor(context.marketCode,'labels/articles/'+encodeURIComponent(line.allocation_id)+'/print?format=thermal');
      const response=await context.fetch(href,{method:'GET',credentials:'include',headers:{Accept:'text/html'}});
      if(!response.ok)throw Error('HTTP '+response.status);
      const template=doc.createElement('template');
      template.innerHTML=await response.text();
      const tickets=Array.from(template.content.querySelectorAll('section.ticket'));
      const units=tickets.map(ticket=>({
        alias:ticket.querySelector('.alias')?.textContent.trim(),
        destination:ticket.querySelector('.destination')?.textContent.trim(),
        src:ticket.querySelector('img.qr')?.getAttribute('src'),
      }));
      if(units.length!==issued||new Set(units.map(unit=>unit.alias)).size!==issued||
        units.some(unit=>!unit.alias||!unit.destination||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(unit.src||'')))throw Error('Étiquettes incohérentes');
      const table=doc.createElement('table');table.className='kmc-workspace-table';
      const head=doc.createElement('thead'),titles=doc.createElement('tr');
      for(const name of ['Article','Destination','Identifiant','État']){
        const th=text(doc,'th','',name);th.setAttribute('scope','col');titles.appendChild(th);
      }
      head.appendChild(titles);table.appendChild(head);
      const body=doc.createElement('tbody');
      for(const unit of units){
        const tr=doc.createElement('tr');tr.setAttribute('data-hub-article-unit',unit.alias);
        const articleCell=text(doc,'td','',line.product||'Article · Non disponible');
        const image=doc.createElement('img');image.src=unit.src;image.alt='QR '+unit.alias;image.width=144;image.height=144;
        articleCell.appendChild(image);
        const status=text(doc,'td','','Étiquette émise · vérification individuelle non disponible');
        tr.append(articleCell,text(doc,'td','',unit.destination),text(doc,'td','',unit.alias),status);
        body.appendChild(tr);
        scanTargets.set(unit.alias,{line,status});
      }
      table.appendChild(body);host.replaceChildren(table);
    }catch(error){
      host.textContent='QR unitaires indisponibles · utiliser la réimpression ou actualiser le dossier.';
    }
  }

  // A resolution is a read, not a physical custody event. Never persist or
  // promote it to a durable label verification or packing authorization here.
  function renderArticleLabelScan(doc,context,targets){
    const wrapper=doc.createElement('div');wrapper.className='kmc-workspace-receive-footer';
    const input=doc.createElement('input');input.type='text';input.autocomplete='off';input.maxLength=128;
    input.placeholder='Scanner le QR après collage';input.setAttribute('aria-label','Scanner QR article après collage');
    const button=makeActionButton(doc,'Vérifier','resolve-article-label');
    const feedback=text(doc,'p','kmc-workspace-note','Contrôle d’identité uniquement · preuve de collage non enregistrée.');
    feedback.setAttribute('role','status');
    let busy=false;
    const verify=async()=>{
      if(busy)return;
      const code=input.value.trim().toUpperCase();
      if(!code)return;
      if(!/^KQ1_[A-F0-9]{32}$/.test(code)&&!/^[A-HJ-NP-Z2-9]{8}$/.test(code)){
        feedback.textContent='QR ou alias article invalide.';input.select?.();return;
      }
      busy=true;button.disabled=true;input.disabled=true;
      try{
        const result=await jsonRequest(context.fetch,endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code}));
        const label=result.label,target=targets.get(label?.short_alias);
        if(label?.target_type!=='ARTICLE'||!target||!target.line.purchase_order_id||
          String(label.allocation_id)!==String(target.line.allocation_id)||
          String(label.purchase_order_id)!==String(target.line.purchase_order_id))throw Error('QR hors du dossier courant');
        target.status.textContent='QR reconnu · contrôle non enregistré';
        feedback.textContent='QR '+label.short_alias+' reconnu dans ce dossier. Preuve de collage non enregistrée.';
        input.value='';
      }catch(error){
        feedback.textContent='QR refusé : '+String(error.message||'contrôle impossible');
        input.select?.();
      }finally{busy=false;button.disabled=false;input.disabled=false;input.focus?.();}
    };
    button.addEventListener('click',()=>void verify());
    input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();void verify();}});
    wrapper.append(input,button,feedback);return wrapper;
  }

  function renderArticleLabelActions(doc,context,fillable,includeHistory=false) {
    const {openLabelPrint,pdfLink,qrPreview}=articleLabelLinks(doc,context);
    const labelRows=new Map(),scanTargets=new Map();
    fillable.filter(line=>line.allocation_id&&Number(line.quantity)>0).forEach(line=>{
      const key=String(line.allocation_id);
      const old=labelRows.get(key);
      if(!old)labelRows.set(key,{...line,quantity:Number(line.quantity)});
      else old.quantity+=Number(line.quantity);
    });
      const labelSection=doc.createElement('section');
      labelSection.setAttribute('data-hub-label-printing','');
      labelSection.appendChild(text(doc,'h3','', 'Étiquetage & vérification'));
      labelSection.appendChild(text(doc,'p','kmc-workspace-note','Un QR par article reçu. L’émission d’un QR ne prouve ni son impression, ni son collage, ni sa vérification physique.'));
      if(!labelRows.size) labelSection.appendChild(text(doc,'p','kmc-workspace-note','Aucun article à étiqueter.'));
      for(const line of labelRows.values()){
        const row=doc.createElement('div');
        row.className='kmc-workspace-receive-footer';
        const details=doc.createElement('div');details.className='kmc-hub-label-row-details';
        details.append(text(doc,'strong','',line.product||'Article · Non disponible'),
          text(doc,'small','',(line.order_ref||'Commande non disponible')+' · '+(line.relais_code||'Relais non disponible')+' · '+requestedRailLabel(line.requested_transport_rail)),
          text(doc,'span','',String(line.quantity)+' unité(s) à placer (quantités chargées)'));
        const issued=Number.isSafeInteger(line.issued_label_count)&&line.issued_label_count>=0?line.issued_label_count:null;
        const status=text(doc,'span','kmc-workspace-note',issued===null?'Émission QR : Non disponible':issued===0?'Aucun QR émis':issued+' QR émis pour cette allocation');
        status.setAttribute('data-hub-article-label-status','');
        details.appendChild(status);row.appendChild(details);
        const issue=makeActionButton(doc,'Préparer les étiquettes','issue-article-labels');
        issue.addEventListener('click',()=>runAction(context,issue,{
          url:endpointFor(context.marketCode,'labels/articles/'+encodeURIComponent(line.allocation_id)+'/issue'),
          body:{},runningMessage:'Création des étiquettes reçues…',
          successMessage:result=>String(result.count)+' QR article(s) disponibles à imprimer.',
        }).catch(()=>{}));
        const print=doc.createElement('a');
        print.href=endpointFor(context.marketCode,'labels/articles/'+encodeURIComponent(line.allocation_id)+'/print?format=thermal');
        print.target='_blank';print.rel='noopener';
        print.textContent=issued>0?'Réimprimer les étiquettes':'Imprimer les étiquettes';
        print.setAttribute('data-hub-print-article','');
        print.addEventListener('click',event=>openLabelPrint(event,print.href));
        row.append(issue,print,pdfLink('articles',line.allocation_id,'a4'),pdfLink('articles',line.allocation_id,'thermal'));
        if(includeHistory&&issued>0)row.appendChild(qrPreview('articles',line.allocation_id));
        labelSection.appendChild(row);
        if(!includeHistory&&issued>0){
          const units=text(doc,'div','kmc-workspace-note','Chargement des QR unitaires…');
          units.setAttribute('data-hub-article-units','');units.setAttribute('aria-live','polite');
          labelSection.appendChild(units);void renderIssuedArticleUnits(doc,context,line,issued,units,scanTargets);
        }
      }

    if(!includeHistory&&Array.from(labelRows.values()).some(line=>line.issued_label_count>0)){
      labelSection.appendChild(renderArticleLabelScan(doc,context,scanTargets));
    }
    if(includeHistory){
      const history=doc.createElement('button');history.type='button';
      history.setAttribute('data-hub-article-label-reprints','');
      history.textContent='Rechercher et réimprimer des QR déjà émis';
      history.addEventListener('click',()=>{context.view='labels';context.renderCurrent();});
      labelSection.appendChild(history);
    }
    return labelSection;
  }

  // PO identity is the allocation's immutable purchase_order_id, never inferred
  // from an order shared by multiple POs.
  function receptionLabelRows(dossier,poId){
    return (dossier.fillable || []).filter(row=>String(row.purchase_order_id || '')===String(poId));
  }

  function sourceQualityChecked(row){
    return ['QUALITY_CHECKED','LOCATED','ALLOCATED','PICKED'].includes(row.source_state);
  }
  function renderReceiptQuality(doc,context,dossier,poId){
    const section=doc.createElement('section');
    section.setAttribute('data-hub-inline-quality','');
    section.appendChild(text(doc,'h3','','Contrôle physique des réceptions'));
    for(const receipt of (dossier.receipts||[]).filter(r=>(r.po_ids||[]).some(id=>String(id)===String(poId)))){
      const row=doc.createElement('div');
      row.appendChild(text(doc,'strong','',receiptDisplayReference(receipt.reference)+' · '+receipt.qty+' unité(s)'));
      const next={RECEIVED:'IDENTIFIED',IDENTIFIED:'QUALITY_CHECKED'}[receipt.state];
      if(!next){
        row.appendChild(text(doc,'p','kmc-workspace-note',sourceQualityChecked({source_state:receipt.state})?'Contrôle qualité attesté':({SUPERSEDED:'Remplacée',QUARANTINED:'En quarantaine',PACKED:'Fermée',DISPATCHED:'Expédiée'})[receipt.state]||'Non disponible'));section.appendChild(row);continue;
      }
      if(!receipt.single_purchase_order){
        row.appendChild(text(doc,'p','kmc-workspace-note','Colis multi-PO : contrôle de tout le colis requis, pas de validation partielle depuis cette ligne.'));
        section.appendChild(row);continue;
      }
      const label=next==='IDENTIFIED'?'Confirmer le contenu identifié':'Confirmer le contrôle qualité';
      const check=makeActionButton(doc,label,'receipt-quality-'+next.toLowerCase());
      check.addEventListener('click',()=>runAction(context,check,{
        url:endpointFor(context.marketCode,'supply/receipts/'+encodeURIComponent(receipt.id)+'/quality'),
        body:{purchase_order_id:poId,to_state:next},
        confirmMessage:next==='IDENTIFIED'?'Confirmez que le contenu réel a été déballé, identifié et compté.':'Confirmez que tous les articles de ce colis ont été réellement contrôlés et sont conformes. En cas d’écart, ne validez pas.',
        successMessage:next==='IDENTIFIED'?'Contenu identifié.':'Contrôle qualité attesté.',
      }).catch(()=>{}));
      row.appendChild(check);section.appendChild(row);
    }
    return section;
  }

  // V3 reuses the canonical receipt writer via the guarded quality endpoint.
  // No new UI state is treated as physical proof before an explicit submit.
  function qualityReceiptRows(lines){
    const bySku=new Map();
    for(const line of lines||[]){
      const quantity=Number(line.remaining_quantity);
      if(!Number.isSafeInteger(quantity)||quantity<0)throw Error('Quantité attendue invalide');
      if(!quantity)continue;
      const sku=String(line.product_sku_id||'');
      if(!sku)throw Error('Variante attendue non identifiée');
      const current=bySku.get(sku)||{sku,name:line.product_name||'Article · Non disponible',quantity:0};
      current.quantity+=quantity;bySku.set(sku,current);
    }
    return [...bySku.values()];
  }
  function renderQualityReceiptV3(doc,context,receipt){
    const card=doc.createElement('article');card.className='kmc-workspace-receive-card';
    card.setAttribute('data-hub-quality-v3','');card.setAttribute('data-receive-po',receipt.purchase_order_id);
    card.appendChild(text(doc,'h3','','Réception & contrôle des articles'));
    card.appendChild(text(doc,'p','kmc-workspace-note','Contrôler les articles reçus.'));
    const rows=qualityReceiptRows(receipt.lines);
    if(!rows.length){card.appendChild(text(doc,'p','','Aucune quantité attendue.'));return card;}
    const fields=[];
    const table=doc.createElement('table');table.className='kmc-workspace-table kmc-quality-v3-table';
    const thead=doc.createElement('thead'),head=doc.createElement('tr');
    for(const title of ['Article','Attendus','Reçu / reliquat','Conforme','Défaut / retour','Identification']){
      const th=text(doc,'th','',title);th.setAttribute('scope','col');head.appendChild(th);
    }
    thead.appendChild(head);table.appendChild(thead);
    const tbody=doc.createElement('tbody');table.appendChild(tbody);card.appendChild(table);
    function checkbox(label,checked=false,visible=''){
      const wrap=doc.createElement('label');wrap.className='kmc-quality-v3-check';
      const input=doc.createElement('input');input.type='checkbox';input.checked=checked;input.setAttribute('aria-label',label);wrap.appendChild(input);
      if(visible)wrap.appendChild(text(doc,'span','',visible));
      return {wrap,input};
    }
    function qty(label,value,max){
      const wrap=doc.createElement('label');wrap.className='kmc-quality-v3-qty';
      const input=doc.createElement('input');input.type='number';input.min='0';input.max=String(max);input.step='1';input.value=String(value);input.setAttribute('aria-label',label);wrap.appendChild(input);
      return {wrap,input};
    }
    for(const line of rows){
      const row=doc.createElement('tr');row.setAttribute('data-hub-quality-sku',line.sku);
      const cell=(...nodes)=>{const td=doc.createElement('td');td.append(...nodes);row.appendChild(td);return td;};
      const lineSummary=text(doc,'small','kmc-quality-v3-line-summary','');lineSummary.setAttribute('data-hub-quality-line-summary','');
      cell(text(doc,'strong','',line.name),lineSummary);cell(text(doc,'strong','kmc-quality-v3-expected',String(line.quantity)));
      const ok=checkbox('Conforme — à emballer : '+line.name,true,'Conforme'),bad=checkbox('Non conforme — à retourner : '+line.name,false,'Défaut'),missing=checkbox('Non reçu : '+line.name,false,'Reliquat');
      const received=qty('Quantité reçue : '+line.name,line.quantity,line.quantity),rejected=qty('Quantité à retourner : '+line.name,0,line.quantity);
      const confirmed=checkbox('Quantité confirmée : '+line.name,false,'Confirmée'),manual=checkbox('Contrôle visuel sans scanner (code illisible ou indisponible) : '+line.name,false,'Visuel');
      const scan=doc.createElement('input');scan.type='text';scan.maxLength=128;scan.autocomplete='off';scan.placeholder='Code fournisseur';scan.setAttribute('aria-label','Code physique '+line.name);
      const proof=doc.createElement('div');proof.className='kmc-quality-v3-inline';proof.append(scan,manual.wrap);
      const receiveCell=cell();const receiveControls=doc.createElement('div');receiveControls.className='kmc-quality-v3-inline';receiveCell.appendChild(receiveControls);
      if(line.quantity===1)receiveControls.appendChild(missing.wrap);
      else receiveControls.append(received.wrap,confirmed.wrap);
      cell(ok.wrap);
      const returnCell=cell();const returnControls=doc.createElement('div');returnControls.className='kmc-quality-v3-inline';returnControls.appendChild(bad.wrap);
      if(line.quantity>1)returnControls.appendChild(rejected.wrap);
      returnCell.appendChild(returnControls);cell(proof);tbody.appendChild(row);
      const f={line,row,lineSummary,ok,bad,missing,received,rejected,confirmed,manual,scan,proof};fields.push(f);
      const change=()=>{context.markQualityDirty?.();sync();};
      ok.input.addEventListener('change',()=>{bad.input.checked=!ok.input.checked;if(missing.input.checked){received.input.value=String(line.quantity);confirmed.input.checked=false;}missing.input.checked=false;rejected.input.value=ok.input.checked?'0':received.input.value;change();});
      bad.input.addEventListener('change',()=>{ok.input.checked=!bad.input.checked;if(missing.input.checked){received.input.value=String(line.quantity);confirmed.input.checked=false;}missing.input.checked=false;rejected.input.value=bad.input.checked?received.input.value:'0';change();});
      missing.input.addEventListener('change',()=>{ok.input.checked=!missing.input.checked;bad.input.checked=false;received.input.value=missing.input.checked?'0':'1';rejected.input.value='0';change();});
      received.input.addEventListener('input',()=>{confirmed.input.checked=false;if(received.input.value!==''&&Number.isSafeInteger(Number(received.input.value))&&Number(received.input.value)>=0&&Number(received.input.value)<=line.quantity&&Number(rejected.input.value)>Number(received.input.value))rejected.input.value=received.input.value;bad.input.checked=Number(rejected.input.value)>0;ok.input.checked=!bad.input.checked&&Number(received.input.value)>0;change();});
      rejected.input.addEventListener('input',()=>{bad.input.checked=Number(rejected.input.value)>0;ok.input.checked=!bad.input.checked;change();});
      confirmed.input.addEventListener('change',change);
      manual.input.addEventListener('change',()=>{if(manual.input.checked)scan.value='';change();});
      scan.addEventListener('input',change);
    }
    const totals=text(doc,'p','kmc-workspace-note','');totals.setAttribute('role','status');
    const button=makeActionButton(doc,'Valider la réception','receive-supplier-v3');
    const footer=doc.createElement('div');footer.className='kmc-quality-v3-footer';footer.append(totals,button);card.appendChild(footer);
    let sending=false;
    const collect=()=>fields.map(f=>{
      const received=f.received.input.value===''?NaN:Number(f.received.input.value),rejected=f.rejected.input.value===''?NaN:Number(f.rejected.input.value);
      return {product_sku_id:f.line.sku,received_quantity:received,rejected_quantity:rejected,quantity_confirmed:f.line.quantity===1||f.confirmed.input.checked,
        ...(received>rejected?(f.manual.input.checked?{evidence_method:'MANUAL',evidence_ref:'Contrôle visuel attesté : code illisible ou scanner indisponible'}:{evidence_method:'SCAN',evidence_code:f.scan.value.trim()}):{})};
    });
    function sync(){
      const observations=collect();
      let valid=true,good=0,bad=0,missing=0,invalidLines=0;
      for(const [i,o] of observations.entries()){
        const f=fields[i],r=o.received_quantity,b=o.rejected_quantity;
        f.rejected.wrap.hidden=!f.bad.input.checked;
        f.proof.hidden=!(r>b);f.scan.disabled=f.manual.input.checked||sending;
        if(!Number.isSafeInteger(r)||!Number.isSafeInteger(b)||r<0||r>f.line.quantity||b<0||b>r||!o.quantity_confirmed||(r>b&&!o.evidence_code&&!o.evidence_ref))valid=false;
        const countValid=Number.isSafeInteger(r)&&Number.isSafeInteger(b)&&r>=0&&r<=f.line.quantity&&b>=0&&b<=r;
        f.row.setAttribute('data-hub-quality-tone',!countValid?'invalid':b>0?'defect':r<f.line.quantity?'gap':'normal');
        f.lineSummary.textContent=countValid?(r-b)+' conformes · '+b+' défaut(s) · '+(f.line.quantity-r)+' reliquat':'Quantités à vérifier';
        if(countValid){good+=r-b;bad+=b;missing+=f.line.quantity-r;}
        else invalidLines++;
      }
      // Ne jamais présenter un total partiel ou négatif comme un bilan de réception.
      totals.textContent=invalidLines?'Quantités à vérifier · '+invalidLines+' ligne(s) invalide(s). Totaux indisponibles.':good+' à emballer · '+bad+' à retourner · '+missing+' manquant(s)';
      button.disabled=sending||!valid;
    }
    button.addEventListener('click',async()=>{
      if(button.disabled||sending)return;
      if(!context.confirm('Confirmez que ces quantités et leur état correspondent aux articles réellement contrôlés.'))return;
      const observations=collect();sending=true;context.markQualityDirty?.();
      const inputs=Array.from(card.querySelectorAll('input'));for(const input of inputs)input.disabled=true;sync();
      const key='v3:'+receipt.purchase_order_id;
      try{
        await runAction(context,button,{url:endpointFor(context.marketCode,'supply/receipt-checks'),body:{
          purchase_order_id:receipt.purchase_order_id,reference:receptionReferenceFor(context,key),physical_confirmed:true,observations
        },onSuccess:()=>{context.receiveRefs.delete(key);context.clearQualityDirty?.();},successMessage:'Réception contrôlée et enregistrée.'});
      }catch(_){sending=false;for(const input of inputs)input.disabled=false;sync();}
    });
    sync();return card;
  }
  function renderSupplierReturnsV3(doc,context,checks,po){
    const section=doc.createElement('section');section.setAttribute('data-hub-supplier-returns-v3','');
    section.appendChild(text(doc,'h3','','Retours fournisseur'));
    for(const line of checks||[]){
      if(!Number(line.rejected_quantity))continue;
      const name=(po.lines||[]).find(x=>String(x.product_sku_id)===String(line.product_sku_id))?.product||'Article · Non disponible';
      const row=doc.createElement('div');
      row.appendChild(text(doc,'strong','',name+' · '+line.to_return_quantity+' à retourner · '+line.returned_quantity+' retourné(s)'));
      const remaining=Number(line.to_return_quantity);
      if(remaining>0){
        const input=doc.createElement('input');input.type='number';input.min='1';input.max=String(remaining);input.value=String(remaining);input.setAttribute('aria-label','Quantité à retourner pour '+name);
        const button=makeActionButton(doc,'Confirmer le retour physique','supplier-return-v3');
        input.addEventListener('input',()=>{context.markQualityDirty?.();const n=Number(input.value);button.disabled=!Number.isSafeInteger(n)||n<1||n>remaining;});
        button.addEventListener('click',()=>{const n=Number(input.value);if(button.disabled||!Number.isSafeInteger(n)||n<1||n>remaining)return;
          const key='return:'+line.line_id;
          runAction(context,button,{url:endpointFor(context.marketCode,'supply/receipt-check-lines/'+encodeURIComponent(line.line_id)+'/returns'),body:{reference:receptionReferenceFor(context,key),quantity:n,physical_confirmed:true},
            confirmMessage:'Confirmez la remise physique au fournisseur.',onSuccess:()=>{context.receiveRefs.delete(key);context.clearQualityDirty?.();},successMessage:'Retour physique attesté.'}).catch(()=>{});
        });
        if(remaining>1)row.appendChild(input);row.appendChild(button);
      }
      section.appendChild(row);
    }
    if(section.children.length===1)section.appendChild(text(doc,'p','kmc-workspace-note','Aucun article refusé.'));
    return section;
  }

  async function mountReceptionActions(host,{document:doc,fetch:fetchFn,user,marketCode,poId,onChange,receiveRefs=new Map(),compactPO=false}={}){
    if(!['admin','agent_hub'].includes(user?.role)||!poId)throw Error('Accès réception Hub requis');
    const feedback=text(doc,'p','kmc-workspace-feedback','');
    feedback.setAttribute('data-workspace-feedback','');
    feedback.setAttribute('role','status');
    const slot=doc.createElement('div');
    host.replaceChildren(feedback,slot);
    let pending=false,qualityDirty=false;
    const context={root:host,fetch:fetchFn,marketCode,receiveRefs,compactPO,markQualityDirty:()=>{qualityDirty=true;},clearQualityDirty:()=>{qualityDirty=false;},confirm:message=>doc.defaultView.confirm(message)};
    const reload=async()=>{
      pending=true;
      try{
        const [dossier,receivable]=await Promise.all([
          jsonRequest(fetchFn,endpointFor(marketCode,'supply')),
          jsonRequest(fetchFn,RECEIVABLE_ENDPOINT),
        ]);
        const po=(dossier.purchase_orders||[]).find(p=>String(p.id)===String(poId));
        if(!po||!dossier.cockpit?.viewer)throw Error('Dossier PO indisponible ou accès refusé');
        const receipt=(receivable.purchase_orders||[]).find(p=>String(p.purchase_order_id)===String(poId));
        slot.replaceChildren();
        let quality=null;
        try{
          if(dossier.supplier_quality_v3_enabled===true)quality=await jsonRequest(fetchFn,endpointFor(marketCode,'supply/receipt-checks')+'?purchase_order_id='+encodeURIComponent(poId));
        }catch(error){
          // Only explicit disabled response permits the historical path.
          if(error.code!=='HUB_QUALITY_V3_DISABLED')throw error;
        }
        if(receipt)slot.appendChild(quality?.eligible?renderQualityReceiptV3(doc,context,receipt):createReceptionCard(doc,context,receipt));
        else slot.appendChild(text(doc,'p','kmc-workspace-note','Aucune quantité à recevoir.'));
        if(quality?.eligible)slot.appendChild(renderSupplierReturnsV3(doc,context,quality.checks,po));
        slot.appendChild(renderReceiptQuality(doc,context,dossier,poId));
        slot.appendChild(renderArticleLabelActions(doc,context,receptionLabelRows(dossier,poId).filter(sourceQualityChecked)));
        await onChange?.(dossier);
      }finally{pending=false;}
    };
    context.reload=reload;
    await reload();
    return {reload,busy:()=>pending||qualityDirty};
  }

  function receptionOrdersForMarket(dossier,receivable){
    const known=new Set((dossier?.purchase_orders||[]).map(p=>String(p.id)));
    return (receivable?.purchase_orders||[]).filter(p=>known.has(String(p.purchase_order_id)));
  }

  function renderReceptionSection(rootNode, ui, doc, context) {
    const slot = createSection(rootNode,ui,'Hub · Réception fournisseur',
      'Identifiez les articles arrivés, saisissez les quantités réelles et enregistrez. Les réceptions partielles sont acceptées.');
    slot.setAttribute('data-hub-reception-station','');
    const selected=context.receptionPO;
    const orders=receptionOrdersForMarket(context.dossier,context.receivable);
    const known=(context.dossier?.purchase_orders||[]).find(p=>String(p.id)===String(selected));
    const top=doc.createElement('div');top.className='kmc-hub-reception-toolbar';
    const select=doc.createElement('select');select.setAttribute('aria-label','Choisir le bon fournisseur à réceptionner');
    select.appendChild(Object.assign(doc.createElement('option'),{value:'',textContent:'Choisir une PO à réceptionner…'}));
    for(const po of orders){
      const dossierPO=(context.dossier?.purchase_orders||[]).find(p=>String(p.id)===String(po.purchase_order_id));
      const title=[dossierPO?.ref||'PO '+String(po.purchase_order_id).slice(0,8),po.supplier?.name||'Fournisseur',po.supplier_order_ref].filter(Boolean).join(' · ');
      select.appendChild(Object.assign(doc.createElement('option'),{value:String(po.purchase_order_id),textContent:title}));
    }
    if(known&&!orders.some(p=>String(p.purchase_order_id)===String(selected)))select.appendChild(Object.assign(doc.createElement('option'),{value:String(selected),textContent:(known.ref||'PO '+String(selected).slice(0,8))+' · Aucune quantité attendue'}));
    const label=text(doc,'label','kmc-workspace-receive-field-label','Bon fournisseur');
    label.appendChild(select);top.appendChild(label);
    const back=text(doc,'button','kmc-workspace-action is-secondary','Retour aux achats');
    back.type='button';back.addEventListener('click',()=>{context.receptionPO=null;context.view='supply';context.renderCurrent();});top.appendChild(back);
    slot.appendChild(top);
    const body=doc.createElement('div');body.setAttribute('data-hub-reception-selected','');slot.appendChild(body);
    function paint(){
      body.replaceChildren();
      const id=context.receptionPO;
      const po=orders.find(p=>String(p.purchase_order_id)===String(id));
      const dossierPO=(context.dossier?.purchase_orders||[]).find(p=>String(p.id)===String(id));
      if(context.receivableError||context.dossierError||!context.dossier){
        body.appendChild(text(doc,'div','kmc-workspace-empty','Réception indisponible : '+(context.receivableError||context.dossierError||'dossier marché non chargé')));return;
      }
      const chainPanel=renderReceptionChain(doc,context,orders,next=>{context.receptionPO=next;context.renderCurrent();});
      if(chainPanel)body.appendChild(chainPanel);
      if(po)body.appendChild(createReceptionCard(doc,context,po));
      else body.appendChild(text(doc,'p','kmc-workspace-empty',id&&!dossierPO?'PO absente de ce marché.':id?'Aucune quantité attendue pour cette PO.':orders.length?'Sélectionnez une PO pour afficher uniquement son dossier.':'Aucun bon fournisseur en attente de réception.'));
      if(dossierPO){
        body.appendChild(renderReceiptQuality(doc,context,context.dossier,id));
        body.appendChild(renderArticleLabelActions(doc,context,receptionLabelRows(context.dossier,id).filter(sourceQualityChecked)));
      }
    }
    // A single PO can open automatically, never a random PO among several.
    if(!selected&&orders.length===1)context.receptionPO=String(orders[0].purchase_order_id);
    select.value=context.receptionPO||'';
    select.addEventListener('change',()=>{context.receptionPO=select.value||null;paint();});
    paint();
    const arrival=doc.createElement('details');arrival.className='kmc-hub-reception-exception';arrival.setAttribute('data-hub-unmanifested-details','');
    arrival.open=Boolean(context.unmanifestedArrivalOpen);
    arrival.appendChild(text(doc,'summary','','Colis non identifié · arrivée sans manifeste'));
    arrival.appendChild(createUnmanifestedArrivalCard(doc,context));
    arrival.addEventListener('toggle',()=>{context.unmanifestedArrivalOpen=arrival.open;});
    slot.appendChild(arrival);
  }

  // Hub live · Approvisionnement : projection serveur du dossier par marché (aucun calcul métier côté navigateur).
  // Les PO s'enregistrent dans Achats fournisseurs ; ici on suit la chaîne physique et rattache les COMBOX.
  function simpleTable(doc, columns, rows, empty) {
    if (!rows.length) return text(doc, 'div', 'kmc-workspace-empty', empty);
    const wrap = doc.createElement('div');
    wrap.className = 'kmc-workspace-table-wrap';
    const table = doc.createElement('table');
    table.className = 'kmc-workspace-table';
    const headRow = doc.createElement('tr');
    columns.forEach(label => headRow.appendChild(text(doc, 'th', '', label)));
    const thead = doc.createElement('thead');
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = doc.createElement('tbody');
    rows.forEach(cells => {
      const row = doc.createElement('tr');
      cells.forEach(cell => appendCell(doc, row, cell));
      tbody.appendChild(row);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  // Dossier vivant : la projection serveur reste la seule source de vérité.
  // Les accordéons ne changent aucun état; chaque action existante garde son service propriétaire.
  // Réutilisé par le cockpit global : même formulaire, mêmes endpoints,
  // mêmes garde-fous et mêmes protections contre les POST rejoués.
  function renderManualSourcing(ordersSlot, doc, context, group) {
      const unresolved = (group.items || []).filter(item =>
        item.sourcing_required === true && Number(item.purchasing_missing) > 0 &&
        item.id && item.product_id
      );
      if (!unresolved.length) return;
      const host = ordersSlot.querySelector('[data-hub-sourcing-recovery]');
      if (!host) return;
      host.hidden = false;
      host.replaceChildren();

      const heading = doc.createElement('div');
      heading.className = 'kmc-hub-sourcing-heading';
      const headingCopy = doc.createElement('div');
      headingCopy.className = 'kmc-hub-sourcing-heading-copy';
      headingCopy.appendChild(text(doc, 'h3', '', 'Résoudre le sourcing · ' + group.reference));
      headingCopy.appendChild(text(doc, 'p', '',
        'Ouvrir une ligne d’achat pour les articles non couverts. Aucun envoi de PO ni paiement fournisseur.'));
      heading.appendChild(headingCopy);
      const close = doc.createElement('button');
      close.type = 'button';
      close.className = 'kmc-hub-sourcing-close';
      close.textContent = 'Fermer';
      close.setAttribute('data-sourcing-close', '');
      close.addEventListener('click', () => {
        if (writing) return; // une mutation en cours ne doit pas être dissimulée
        host.hidden = true;
        host.replaceChildren();
        context.close?.();
      });
      heading.appendChild(close);
      host.appendChild(heading);

      const form = doc.createElement('form');
      form.setAttribute('data-hub-sourcing-form', group.reference);
      form.className = 'kmc-hub-sourcing-form';
      host.appendChild(form);

      const layout = doc.createElement('div');
      layout.className = 'kmc-hub-sourcing-layout';
      form.appendChild(layout);
      const articlePanel = doc.createElement('section');
      articlePanel.className = 'kmc-hub-sourcing-group';
      articlePanel.appendChild(text(doc, 'h4', '', 'Article concerné'));
      layout.appendChild(articlePanel);
      const supplierPanel = doc.createElement('section');
      supplierPanel.className = 'kmc-hub-sourcing-group';
      supplierPanel.appendChild(text(doc, 'h4', '', 'Fournisseur et conditions'));
      layout.appendChild(supplierPanel);

      const field = (label, element, parent) => {
        const wrapper = doc.createElement('label');
        wrapper.className = 'kmc-hub-sourcing-field';
        wrapper.appendChild(text(doc, 'span', '', label));
        wrapper.appendChild(element);
        parent.appendChild(wrapper);
        return element;
      };
      const itemSelect = field('Article à sourcer', doc.createElement('select'), articlePanel);
      itemSelect.setAttribute('data-sourcing-item', '');
      unresolved.forEach(item => {
        const option = doc.createElement('option');
        option.value = item.id;
        option.textContent = item.product;
        itemSelect.appendChild(option);
      });
      const itemSummary = text(doc, 'p', 'kmc-hub-sourcing-quantity', '');
      itemSummary.setAttribute('data-sourcing-quantity', '');
      articlePanel.appendChild(itemSummary);
      articlePanel.appendChild(text(doc, 'p', 'kmc-hub-sourcing-help',
        'La quantité à acheter est calculée depuis les lignes déjà engagées, sans doublon.'));

      const supplierSelect = field('Fournisseur', doc.createElement('select'), supplierPanel);
      supplierSelect.setAttribute('data-sourcing-supplier', '');
      const supplierName = field('Nom du nouveau fournisseur local', doc.createElement('input'), supplierPanel);
      supplierName.placeholder = 'Nom réel du fournisseur';
      supplierName.setAttribute('data-sourcing-name', '');
      const supplierDetails = doc.createElement('div');
      supplierDetails.className = 'kmc-hub-sourcing-details';
      supplierPanel.appendChild(supplierDetails);
      const supplierRef = field('Référence fournisseur', doc.createElement('input'), supplierDetails);
      supplierRef.placeholder = 'Référence réelle';
      supplierRef.setAttribute('data-sourcing-ref', '');
      const supplierPrice = field('Prix unitaire (AED)', doc.createElement('input'), supplierDetails);
      supplierPrice.type = 'number';
      supplierPrice.step = '0.01';
      supplierPrice.min = '0.01';
      supplierPrice.placeholder = '0,00';
      supplierPrice.setAttribute('data-sourcing-price', '');
      const actualPrice = field('Prix unitaire réel', doc.createElement('input'), supplierPanel);
      actualPrice.type = 'number';
      actualPrice.step = '0.0001';
      actualPrice.min = '0.0001';
      const actualCurrency = field('Devise du prix réel (code à 3 lettres)', doc.createElement('input'), supplierPanel);
      actualCurrency.maxLength = 3;
      actualCurrency.placeholder = 'AED';
      const mappingNote = text(doc, 'p', 'kmc-hub-sourcing-help', 
        'Association existante : référence et prix enregistrés réutilisés.');
      mappingNote.hidden = true;
      mappingNote.setAttribute('data-sourcing-mapping-note', '');
      supplierPanel.appendChild(mappingNote);

      const footer = doc.createElement('div');
      footer.className = 'kmc-hub-sourcing-footer';
      form.appendChild(footer);
      const footerCopy = doc.createElement('div');
      footerCopy.className = 'kmc-hub-sourcing-footer-copy';
      footerCopy.appendChild(text(doc, 'p', 'kmc-hub-sourcing-help',
        'Étape suivante : préparer la PO, puis faire valider séparément l’engagement et le paiement.'));
      const status = text(doc, 'p', 'kmc-hub-sourcing-status', '');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      status.setAttribute('data-sourcing-status', '');
      footerCopy.appendChild(status);
      footer.appendChild(footerCopy);
      const submit = makeActionButton(doc, 'Créer la ligne d’achat', 'create-manual-purchase-line');
      submit.type = 'submit';
      footer.appendChild(submit);
      let suppliers = [];
      let requestSerial = 0;
      let writing = false;
      function chosenItem() {
        return unresolved.find(item => item.id === itemSelect.value);
      }
      function updateForm() {
        const supplier = suppliers.find(row => row.id === supplierSelect.value);
        const mapped = !!supplier?.matching_product_supplier_id;
        supplierName.disabled = !!supplier;
        supplierName.parentNode.hidden = !!supplier;
        supplierRef.disabled = mapped;
        supplierPrice.disabled = mapped;
        supplierDetails.hidden = mapped;
        const quoteNeeded = mapped && supplier.matching_price_aed === null;
        for (const input of [actualPrice, actualCurrency]) {
          input.parentNode.hidden = !quoteNeeded;
          input.disabled = !quoteNeeded;
          input.required = quoteNeeded;
          input.value = '';
        }
        mappingNote.hidden = !mapped || quoteNeeded;
      }
      function updateItemSummary() {
        const quantity = Number(chosenItem()?.purchasing_missing || 0);
        itemSummary.textContent = formatNumber(quantity) + (quantity > 1 ? ' unités restantes à acheter' : ' unité restante à acheter');
      }
      async function loadSuppliers() {
        const serial = ++requestSerial;
        const item = chosenItem();
        supplierSelect.disabled = true;
        submit.disabled = true;
        status.textContent = 'Recherche des fournisseurs du produit…';
        try {
          const result = await jsonRequest(context.fetch,
            '/api/purchasing/suppliers?active=true&product_id=' + encodeURIComponent(item.product_id));
          if (serial !== requestSerial || writing) return;
          suppliers = Array.isArray(result) ? result.filter(row =>
            row.matching_product_supplier_id || row.owner_scope === 'hub' ||
            (context.user && context.user.role === 'admin')) : [];
          supplierSelect.replaceChildren();
          const first = doc.createElement('option');
          first.value = '';
          first.textContent = 'Créer un fournisseur local';
          supplierSelect.appendChild(first);
          suppliers.forEach(supplier => {
            const option = doc.createElement('option');
            option.value = supplier.id;
            option.textContent = supplier.name +
              (supplier.matching_product_supplier_id ? ' · déjà associé' : ' · à associer');
            supplierSelect.appendChild(option);
          });
          supplierSelect.disabled = false;
          submit.disabled = false;
          status.textContent = 'La quantité à acheter est déterminée par la couverture serveur ; aucun achat fournisseur ne sera envoyé automatiquement.';
          updateForm();
        } catch (error) {
          if (serial !== requestSerial) return;
          status.textContent = 'Fournisseurs indisponibles : ' + error.message;
        }
      }
      itemSelect.addEventListener('change', () => {
        updateItemSummary();
        loadSuppliers().catch(() => {});
      });
      supplierSelect.addEventListener('change', updateForm);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (writing || submit.disabled) return;
        const item = chosenItem();
        const supplier = suppliers.find(row => row.id === supplierSelect.value);
        const needsMapping = !supplier || !supplier.matching_product_supplier_id;
        const quantity = Number(item?.purchasing_missing || 0);
        const name = supplierName.value.trim();
        const reference = supplierRef.value.trim();
        const price = Number(supplierPrice.value);
        if (!item || !Number.isSafeInteger(quantity) || quantity < 1 ||
            (!supplier && !name) || (needsMapping && (!reference || !Number.isFinite(price) || price <= 0))) {
          status.textContent = 'Préciser le fournisseur, sa référence et son prix AED positif.';
          return;
        }
        if (!context.confirm('Ouvrir ' + quantity + ' unité(s) en achat manuel pour ' + group.reference + ' ?')) return;
        writing = true;
        submit.disabled = true;
        status.textContent = 'Enregistrement du fournisseur et de la ligne d’achat…';
        let wrote = false;
        try {
          let supplierId = supplier?.id || null;
          if (!supplierId) {
            wrote = true; // ne jamais rejouer une création après une erreur réseau
            const created = await jsonRequest(context.fetch, '/api/purchasing/suppliers', {
              method: 'POST', body: { name, platform: 'local', auto_order: false },
            });
            supplierId = created.id;
            wrote = true;
          }
          let mappingId = supplier?.matching_product_supplier_id || null;
          if (!mappingId) {
            wrote = true;
            const mapping = await jsonRequest(context.fetch,
              '/api/purchasing/suppliers/' + encodeURIComponent(supplierId) + '/map', {
                method: 'POST',
                body: { product_id: item.product_id, supplier_sku: reference, supplier_price_aed: price },
              });
            mappingId = mapping.id;
            wrote = true;
          }
          if (!mappingId) throw new Error('Association fournisseur absente après enregistrement');
          wrote = true; // le POST de ligne peut être appliqué sans réponse
          const createdLine = await jsonRequest(context.fetch, '/api/purchasing/lines', {
            method: 'POST',
            body: {
              order_item_id: item.id, product_supplier_id: mappingId,
              quantity, execution_mode: 'manual',
              ...(supplier?.matching_product_supplier_id && supplier.matching_price_aed === null
                ? {actual_unit_price: actualPrice.value, actual_currency: actualCurrency.value.trim().toUpperCase()} : {}),
            },
          });
          wrote = true;
          if (!createdLine?.line?.line_id) throw new Error('Ligne créée mais réponse incomplète ; vérifier le dossier avant toute reprise');
          await context.reload();
          setFeedback(context.root,
            'Ligne d’achat ouverte pour ' + group.reference + ' ; préparer ensuite la PO et obtenir les validations distinctes.',
            'positive');
        } catch (error) {
          status.textContent = error.message + (wrote
            ? ' · Des données peuvent déjà être enregistrées. Recharger et vérifier avant toute nouvelle tentative.'
            : '');
          setFeedback(context.root, status.textContent, 'critical');
          if (!wrote) submit.disabled = false;
        } finally {
          writing = false;
        }
      });
      updateItemSummary();
      loadSuppliers().catch(() => {});
      host.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }

  function openManualSourcing(target, options = {}) {
    const doc = options.document;
    if (!target || !doc || typeof options.fetch !== 'function')
      throw new Error('hub_inline_sourcing_context_missing');
    const order = options.order;
    if (!order || !order.id || !Array.isArray(order.items))
      throw new Error('hub_inline_sourcing_order_missing');
    const permitted = ['admin','agent_hub'].includes(options.user && options.user.role);
    if (!permitted) throw new Error('hub_inline_sourcing_not_permitted');
    target.replaceChildren();
    const feedback = doc.createElement('p');
    feedback.setAttribute('data-workspace-feedback','');
    feedback.setAttribute('role','status');
    target.appendChild(feedback);
    const host = doc.createElement('section');
    host.hidden = true;
    host.className = 'kmc-hub-sourcing-panel';
    host.setAttribute('data-hub-sourcing-recovery','');
    target.appendChild(host);
    const active = renderManualSourcing(target, doc, {
      root:target,
      user:options.user,
      fetch:options.fetch,
      confirm:typeof options.confirm === 'function' ? options.confirm : () => false,
      close:typeof options.onClose === 'function' ? options.onClose : null,
      reload:typeof options.refresh === 'function' ? options.refresh : async () => {},
    }, order);
    if (host.hidden) {
      feedback.textContent = 'Aucun article éligible au sourcing manuel : vérifier le dossier fournisseur.';
      return false;
    }
    return true;
  }

  // Same physical controls in the canonical workshop and the Kanban. The
  // compact view passes an explicit destination/rail selection, not a client.
  // Protected print image only. No issuance or custody transition on display.
  async function renderWorkshopBoxQr(doc,context,box,host){
    try{
      const href=endpointFor(context.marketCode,'labels/boxes/'+encodeURIComponent(box.unit_id)+'/print?format=thermal');
      const response=await context.fetch(href,{method:'GET',credentials:'include',headers:{Accept:'text/html'}});
      if(!response.ok)throw Error('HTTP '+response.status);
      const template=doc.createElement('template');template.innerHTML=await response.text();
      const tickets=Array.from(template.content.querySelectorAll('section.ticket'));
      const ticket=tickets[0],alias=ticket?.querySelector('.alias')?.textContent.trim();
      const src=ticket?.querySelector('img.qr')?.getAttribute('src');
      if(tickets.length!==1||!/^[A-HJ-NP-Z2-9]{8}$/.test(alias||'')||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(src||''))throw Error('QR incohérent');
      const image=doc.createElement('img');image.src=src;image.alt='QR KOMBOX '+box.reference;image.width=144;image.height=144;
      image.style.display='block';
      host.replaceChildren(image,text(doc,'strong','',alias),text(doc,'p','kmc-workspace-note','Scanner cette étiquette pour activer la KOMBOX.'));
    }catch(error){host.textContent='QR KOMBOX indisponible · utiliser l’impression existante.';}
  }

  function buildBoxPreparation(doc,context,d,{compact=false,selectedGroup=null,departureOnly=false}={}) {
    const field=(placeholder,label)=>{
      const input=doc.createElement('input');
      input.type='text';input.maxLength=120;input.placeholder=placeholder;
      input.className='kmc-workspace-receive-tracking';input.setAttribute('aria-label',label);
      return input;
    };
    // Composition directe des COMBOX via les routes Workspace et les commandes Hub canoniques.
    const BOX_NEXT_STATE = Object.freeze({
      RECEIVED: 'IDENTIFIED', IDENTIFIED: 'QUALITY_CHECKED', QUALITY_CHECKED: 'LOCATED',
      LOCATED: 'ALLOCATED', ALLOCATED: 'PICKED', PICKED: 'PACKED', PACKED: 'DISPATCHED',
    });
    const BOX_STATE_LABELS=Object.freeze({RECEIVED:'À préparer',IDENTIFIED:'Identifiée',QUALITY_CHECKED:'Contrôlée',LOCATED:'Localisée',ALLOCATED:'Affectée',PICKED:'Prélevée',PACKED:'Fermée',DISPATCHED:'Prête au départ',QUARANTINED:'En quarantaine',SUPERSEDED:'Remplacée'});
    const BOX_MUTABLE = new Set(['RECEIVED', 'IDENTIFIED', 'QUALITY_CHECKED', 'LOCATED', 'ALLOCATED', 'PICKED']);
    const fillable = (Array.isArray(d.fillable) ? d.fillable : []).filter(line=>!compact||(matchesPackingGroup(line,selectedGroup)&&sourceQualityChecked(line)));
    // Le fetch canonique transporte l'authentification du dashboard ; un lien
    // API direct ne la transmet pas forcément. Ouvrir la fenêtre sur le clic,
    // puis charger l'HTML local authentifié dans un Blob imprimable.
    const {openLabelPrint,pdfLink,qrPreview}=articleLabelLinks(doc,context);
    const createBar = doc.createElement('div');
    createBar.className = 'kmc-workspace-receive-footer';
    createBar.setAttribute('data-supply-box-create', '');
    // V42 : plus de plafond silencieux, la suite des quantités à placer se charge explicitement.
    const fillPage=d.pagination&&d.pagination.fillable;
    if(fillPage&&fillPage.has_more){
      const more=makeActionButton(doc,'Charger la suite des articles à placer ('+(fillPage.total-(fillPage.offset+(d.fillable||[]).length))+' restants)','fillable-more');
      more.setAttribute('data-supply-fillable-more','');
      more.addEventListener('click',async()=>{
        more.disabled=true;
        try{
          const next=await jsonRequest(context.fetch,endpointFor(context.marketCode,'supply')+'?'+new URLSearchParams({fillable_offset:String(fillPage.offset+(d.fillable||[]).length),fillable_limit:String(fillPage.limit)}));
          d.fillable=(d.fillable||[]).concat(next.fillable||[]);
          d.pagination=Object.assign({},d.pagination,{fillable:Object.assign({},next.pagination.fillable,{offset:fillPage.offset})});
          context.renderCurrent();
        }catch(error){more.disabled=false;setFeedback(context.root,'Chargement impossible : '+error.message,'critical');}
      });
      createBar.appendChild(more);
    }
    const newRef = field('Référence COMBOX (facultative)', 'Référence de la nouvelle COMBOX');
    const newBox = makeActionButton(doc, 'Initialiser une COMBOX', 'create-box');
    // A2 : la clé d'opération survit à un échec (coupure réseau) pour qu'un nouvel essai du même geste
    // renvoie la même COMBOX ; elle change si la référence saisie change, et après un succès.
    const keys=context.boxCreateKeys||(context.boxCreateKeys=new Map());
    const keyScope=compact?JSON.stringify(selectedGroup):'workshop';
    let prior=keys.get(keyScope);
    const makeKey = () => (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.randomUUID
      ? globalThis.crypto.randomUUID()
      : `box-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
    newBox.addEventListener('click', () => {
      const wanted = newRef.value.trim();
      if (!prior || prior.ref !== wanted) { prior={key:makeKey(),ref:wanted};keys.set(keyScope,prior); }
      return runAction(context, newBox, {
      url: endpointFor(context.marketCode, 'boxes'),
      idempotencyKey: prior.key,
      onSuccess: () => { keys.delete(keyScope);prior=null; },
      body: wanted ? { reference: wanted } : {},
      runningMessage: 'Initialisation de la COMBOX…',
      successMessage: result => `COMBOX ${result && result.physical_unit ? result.physical_unit.reference : ''} ${result && result.replayed ? 'déjà initialisée (rejeu reconnu)' : 'initialisée'}.`,
      }).catch(() => {});
    });
    [newRef, newBox].forEach(node => createBar.appendChild(node));
    // La création de COMBOX sera affichée après les étiquettes articles.

    // La caméra est une entrée de code : seule l'action opérateur confirme ensuite le
    // placement. Aucune mutation métier pendant l'ouverture ou la lecture de la caméra.
    const mobileScanControls = (input, name, afterScan) => {
      const wrap=doc.createElement('div');
      const start=makeActionButton(doc,'Scanner par caméra','scan-camera');
      const stop=makeActionButton(doc,'Arrêter la caméra','stop-camera');
      const video=doc.createElement('video');
      start.type='button';stop.type='button';stop.hidden=true;video.hidden=true;
      video.autoplay=true;video.muted=true;
      video.setAttribute('playsinline','');
      video.style.cssText='width:100%;max-width:300px;max-height:270px;object-fit:cover;border-radius:8px';
      video.style.display='none';
      let active=false,stream=null,frame=null;
      const end=()=>{
        active=false;
        if(frame!==null && typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);
        frame=null;
        if(stream)stream.getTracks().forEach(track=>track.stop());
        stream=null;video.srcObject=null;video.hidden=true;video.style.display='none';
        stop.hidden=true;start.hidden=false;start.disabled=false;
      };
      stop.addEventListener('click',end);
      start.addEventListener('click',async()=>{
        if(active)return;
        if(typeof navigator==='undefined'||!navigator.mediaDevices?.getUserMedia||
           typeof globalThis.BarcodeDetector!=='function'){
          setFeedback(context.root,'Caméra QR non disponible : Chrome Android HTTPS requis, ou saisie du code de secours.','critical');
          return;
        }
        start.disabled=true;
        try{
          const supported=await globalThis.BarcodeDetector.getSupportedFormats();
          const formats=['qr_code','code_128','ean_13','ean_8'].filter(v=>supported.includes(v));
          if(!formats.length)throw new Error('Format QR non pris en charge');
          const detector=new globalThis.BarcodeDetector({formats});
          stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
          video.srcObject=stream;video.hidden=false;video.style.display='block';
          stop.hidden=false;start.hidden=true;active=true;
          await video.play();
          const scan=async()=>{
            if(!active)return;
            if(!video.isConnected || (typeof document!=='undefined'&&document.hidden)){end();return;}
            try{
              const codes=await detector.detect(video);
              const raw=codes.find(c=>String(c.rawValue||'').trim());
              if(raw){
                const value=String(raw.rawValue).trim();
                end();
                input.value=value;
                input.dispatchEvent(new Event('input',{bubbles:true}));
                if(afterScan)await afterScan(value);
                return;
              }
            }catch(error){setFeedback(context.root,'Lecture caméra : '+String(error.message||'erreur'),'critical');}
            if(active)frame=requestAnimationFrame(scan);
          };
          frame=requestAnimationFrame(scan);
        }catch(error){
          end();setFeedback(context.root,'Accès caméra refusé ou indisponible : '+String(error.message||'autorisation requise'),'critical');
        }
      });
      wrap.append(start,stop,video);
      wrap.setAttribute('aria-label',name);
      return wrap;
    };


    const composeCell = box => {
      const cell = doc.createElement('div');
      cell.className = 'kmc-workspace-box-compose';
      if(compact&&!departureOnly){
        // Manifeste visible dans le poste actif : seulement les placements réellement projetés.
        const manifest=doc.createElement('section');manifest.className='kmc-hub-box-manifest';
        manifest.setAttribute('data-hub-box-manifest','');
        const contents=box.contents||[];
        manifest.appendChild(text(doc,'h4','','Contenu de la KOMBOX'));
        manifest.appendChild(text(doc,'p','kmc-workspace-note',contents.reduce((n,c)=>n+Number(c.qty||0),0)+' article(s) placé(s)'));
        const previewedAllocations=new Set();
        for(const c of contents){
          const po=(d.purchase_orders||[]).find(p=>String(p.id)===String(c.purchase_order_id));
          const line=(po?.lines||[]).find(l=>String(l.line_id)===String(c.line_id));
          const row=doc.createElement('div');row.className='kmc-hub-box-manifest-row';
          row.append(text(doc,'strong','',line?.product||c.product||'Article · Non disponible'),
            text(doc,'span','',(c.order_ref||'Commande non disponible')+' · '+String(c.qty??'Non disponible')),
            text(doc,'small','',po?.ref||'PO non disponible'));
          if(c.allocation_id&&Number(c.issued_label_count)>0&&!previewedAllocations.has(String(c.allocation_id))){
            previewedAllocations.add(String(c.allocation_id));
            row.appendChild(qrPreview('articles',c.allocation_id,box.unit_id));
          }
          manifest.appendChild(row);
        }
        if(!contents.length)manifest.appendChild(text(doc,'p','kmc-workspace-note','Aucun article placé.'));
        cell.appendChild(manifest);
      }
      if(!departureOnly){
      cell.appendChild(qrPreview('boxes',box.unit_id));
      // L'étiquette COMBOX finale n'est émise qu'après fermeture (PACKED).
      // La destination se déduit du manifeste physique, jamais d'un choix arbitraire.
      if(['PACKED','DISPATCHED'].includes(box.state)){
        const createQr=makeActionButton(doc,'Préparer QR COMBOX','issue-box-label');
        createQr.addEventListener('click',()=>runAction(context,createQr,{
          url:endpointFor(context.marketCode,'labels/boxes/'+encodeURIComponent(box.unit_id)+'/issue'),
          body:{},
          runningMessage:'Attribution du QR de cette COMBOX fermée…',
          successMessage:'QR COMBOX définitif prêt à imprimer.',
        }).catch(()=>{}));
        const printBox=doc.createElement('a');
        printBox.href=endpointFor(context.marketCode,'labels/boxes/'+encodeURIComponent(box.unit_id)+'/print?format=thermal');
        printBox.target='_blank';printBox.rel='noopener';
        printBox.textContent='Imprimer QR COMBOX';
        printBox.setAttribute('data-hub-print-box','');
        printBox.addEventListener('click',event=>openLabelPrint(event,printBox.href));
        cell.append(createQr,printBox,pdfLink('boxes',box.unit_id,'a4'),pdfLink('boxes',box.unit_id,'thermal'));
      }else{
        // V35 : le QR de la COMBOX existe dès sa création et ne change pas à la fermeture.
        const printOpen=doc.createElement('a');
        printOpen.href=endpointFor(context.marketCode,'labels/boxes/'+encodeURIComponent(box.unit_id)+'/print?format=thermal');
        printOpen.target='_blank';printOpen.rel='noopener';
        printOpen.textContent='Imprimer QR COMBOX';
        printOpen.setAttribute('data-hub-print-box','');
        printOpen.addEventListener('click',event=>openLabelPrint(event,printOpen.href));
        cell.append(printOpen,pdfLink('boxes',box.unit_id,'a4'),pdfLink('boxes',box.unit_id,'thermal'));
      }
      const readyBoxCode=value=>value===box.reference||
        /^KQ1_[A-F0-9]{32}$/i.test(String(value||''))||
        /^[A-HJ-NP-Z2-9]{8}$/i.test(String(value||''));
      if (BOX_MUTABLE.has(box.state)) {
        const boxKey=String(box.unit_id);
        let withdrawing=compact&&context.hubWithdrawalBoxId===boxKey&&(box.contents||[]).length>0;
        const boxScan=field('Scanner la COMBOX','Scanner la référence de la COMBOX '+box.reference);
        boxScan.setAttribute('data-hub-box-scan','');
        context.hubVerifiedBoxes=context.hubVerifiedBoxes||{};
        boxScan.value=context.hubVerifiedBoxes[String(box.unit_id)]||'';
        boxScan.addEventListener('input',()=>{
          if(readyBoxCode(boxScan.value.trim()))context.hubVerifiedBoxes[String(box.unit_id)]=boxScan.value.trim();
          else delete context.hubVerifiedBoxes[String(box.unit_id)];
        });
        const options=fillable.filter(line=>Number(line.quantity)>0 && (!compact||packingBoxMatches(box,selectedGroup)));
        const item=doc.createElement('select');
        item.setAttribute('aria-label','Article réceptionné à placer dans '+box.reference);
        options.forEach((line,i)=>item.appendChild(Object.assign(doc.createElement('option'),{
          value:String(i),textContent:(line.product||'Article')+' · '+(compact?(line.relais_code||'Relais à vérifier'):line.order_ref)+' · '+
            line.quantity+' disponible(s) · '+receiptDisplayReference(line.from_unit_ref),
        })));
        const method=doc.createElement('select');
        method.setAttribute('aria-label','Mode de preuve du scan article dans '+box.reference);
        [['SCAN','Scanner le code article'],['MANUAL','Saisie clavier de l’alias · constat manuel']]
          .forEach(([value,label])=>method.appendChild(Object.assign(doc.createElement('option'),{value,textContent:label})));
        const code=field('Scanner le code article','Code physique de l’article à placer dans '+box.reference);
        code.setAttribute('data-hub-workshop-item-scan','');
        const proof=field('Référence de preuve manuelle (6 caractères minimum)','Preuve du constat manuel pour '+box.reference);
        proof.hidden=true;
        const qty=doc.createElement('input');qty.type='number';qty.min='1';qty.step='1';qty.value='1';
        qty.setAttribute('aria-label','Quantité de cet article à placer dans '+box.reference);
        const add=makeActionButton(doc,'Placer l’article dans la COMBOX','fill-box');
        const syncMethod=()=>{
          const manual=method.value==='MANUAL'; proof.hidden=!manual;
          if(!manual)proof.value='';
        };
        method.addEventListener('change',syncMethod);
        const fill=()=>{
          if(resolvingArticle||withdrawing)return;
          if(!readyBoxCode(boxScan.value.trim())){
            setFeedback(context.root,'Scannez la référence ou le QR de cette COMBOX.','critical'); return;
          }
          const line=options[Number(item.value)]; if(!line)return;
          const manual=method.value==='MANUAL';
          const proofRef=String(proof.value||'').trim();
          if(manual&&proofRef.length<6){
            setFeedback(context.root,'Référence de preuve obligatoire (6 caractères minimum).','critical'); return;
          }
          if(!code.value.trim()){
            setFeedback(context.root,'Code article obligatoire : scanner le QR ou saisir l’alias de l’étiquette.','critical'); return;
          }
          const quantity=Number(qty.value);
          if(!Number.isInteger(quantity)||quantity<1||quantity>Number(line.quantity))return;
          if(!manual&&quantity!==1){setFeedback(context.root,'Un scan confirmé correspond à un article. Scannez chaque unité séparément.','critical');return;}
          runAction(context,add,{
            url:endpointFor(context.marketCode,'boxes/'+encodeURIComponent(box.unit_id)+'/fill'),
            body:{from_unit_id:line.from_unit_id,allocation_id:line.allocation_id,quantity,
              box_reference_scan:boxScan.value.trim(),
              ...(manual?{evidence_method:'MANUAL',evidence_code:code.value.trim(),evidence_ref:proofRef}
                :{evidence_method:'SCAN',evidence_code:code.value.trim()})},
            runningMessage:'Vérification de l’article et placement dans la COMBOX…',
            successMessage:quantity+' article(s) placé(s) dans '+box.reference+'.',
          }).catch(()=>{});
        };
        add.disabled=!options.length;
        const boxCamera=mobileScanControls(boxScan,'Caméra QR COMBOX');
        let resolvingArticle=false;
        const resolveScannedArticle=async raw=>{
          if(resolvingArticle)return;
          if(!/^KQ1_[A-F0-9]{32}$/i.test(raw)&&!/^[A-HJ-NP-Z2-9]{8}$/i.test(raw)){setFeedback(context.root,'Code QR ou alias article non reconnu.','critical');return;}
          resolvingArticle=true;add.disabled=true;
          try{
            const resolved=await jsonRequest(context.fetch,endpointFor(context.marketCode,
              'labels/resolve')+'?'+new URLSearchParams({code:raw}));
            if(resolved.label?.target_type!=='ARTICLE')throw new Error('Ce QR ne correspond pas à un article');
            if(code.value.trim()!==raw||!cell.isConnected)return;
            const candidates=options.map((line,index)=>({line,index})).filter(({line})=>String(line.allocation_id)===String(resolved.label.allocation_id));
            if(!candidates.length)throw new Error('Cet article ne figure pas parmi les quantités disponibles');
            if(candidates.length!==1)throw new Error('Plusieurs réceptions sources : choisissez la ligne et utilisez la validation explicite.');
            item.value=String(candidates[0].index);method.value='SCAN';syncMethod();qty.value='1';code.value=raw;
            setFeedback(context.root,'Article reconnu · vérifiez la COMBOX puis validez le placement.','success');
          }catch(error){
            if(code.value.trim()===raw&&cell.isConnected)setFeedback(context.root,'QR non autorisé ou non disponible : '+String(error.message||'contrôle requis'),'critical');
          }finally{resolvingArticle=false;add.disabled=!options.length;}
        };
        const itemCamera=mobileScanControls(code,'Caméra QR article',resolveScannedArticle);
        [boxScan,boxCamera,item,method,code,itemCamera,proof,qty,add].forEach(node=>cell.appendChild(node));
        boxScan.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();if(readyBoxCode(boxScan.value.trim()))code.focus?.();}});
        code.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();if(method.value==='MANUAL')fill();else void resolveScannedArticle(code.value.trim());}});
        proof.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();fill();}});
        add.addEventListener('click',fill);
        // V42 (C9) : retrait d'un article d'une COMBOX ouverte (REPACK inverse, même moteur côté serveur), scan COMBOX puis article ou preuve manuelle.
        if((box.contents||[]).length){
          const removable=(box.contents||[]).filter(c=>c.allocation_id&&Number(c.qty)>0);
          const removeSel=doc.createElement('select');
          removeSel.setAttribute('aria-label','Article à retirer de '+box.reference);
          removable.forEach((c,i)=>removeSel.appendChild(Object.assign(doc.createElement('option'),{value:String(i),
            textContent:(c.order_ref||'Commande')+' · '+c.qty+' dans la COMBOX'})));
          const removeCode=field('Scanner l’article à retirer','Code de l’article à retirer de '+box.reference);
          const removeProof=field('Preuve manuelle si le scan est impossible (6 caractères minimum)','Preuve du retrait manuel de '+box.reference);
          const removeBtn=makeActionButton(doc,'Retirer l’article de la COMBOX','unfill-box');
          let resolvingRemoval=false;
          const resolveRemoval=async raw=>{
            if(resolvingRemoval||!withdrawing||!readyBoxCode(boxScan.value.trim()))return;
            resolvingRemoval=true;removeBtn.disabled=true;
            try{
              const response=await jsonRequest(context.fetch,endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code:raw}));
              if(!cell.isConnected||removeCode.value.trim()!==raw||!withdrawing)return;
              const index=withdrawalAllocationIndex(removable,response.label);
              if(index<0)throw Error('Article absent ou allocation ambiguë dans cette KOMBOX');
              removeSel.value=String(index);
              setFeedback(context.root,'Article reconnu · confirmez le retrait.','success');
            }catch(error){if(cell.isConnected&&withdrawing)setFeedback(context.root,'QR de retrait refusé : '+String(error.message||'contrôle requis'),'critical');}
            finally{resolvingRemoval=false;removeBtn.disabled=!removable.length;}
          };
          removeCode.addEventListener('keydown',event=>{
            if(event.key==='Enter'){event.preventDefault();if(!removeProof.value.trim())void resolveRemoval(removeCode.value.trim());}
          });
          removeBtn.setAttribute('data-hub-box-unfill','');
          removeBtn.disabled=!removable.length;
          removeBtn.addEventListener('click',()=>{
            if(resolvingRemoval||(compact&&!withdrawing))return;
            if(!readyBoxCode(boxScan.value.trim())){setFeedback(context.root,'Scannez la COMBOX avant de retirer un article.','critical');return;}
            const target=removable[Number(removeSel.value)]; if(!target)return;
            const manualProof=String(removeProof.value||'').trim();
            if(!removeCode.value.trim()){setFeedback(context.root,'Code article obligatoire pour le retrait.','critical');return;}
            if(manualProof&&manualProof.length<6){setFeedback(context.root,'Preuve manuelle : 6 caractères minimum.','critical');return;}
            runAction(context,removeBtn,{
              url:endpointFor(context.marketCode,'boxes/'+encodeURIComponent(box.unit_id)+'/unfill'),
              body:{allocation_id:target.allocation_id,quantity:1,box_reference_scan:boxScan.value.trim(),
                ...(manualProof?{evidence_method:'MANUAL',evidence_code:removeCode.value.trim(),evidence_ref:manualProof}
                  :{evidence_method:'SCAN',evidence_code:removeCode.value.trim()})},
              confirmMessage:'Retirer cet article de '+box.reference+' ? Il reviendra dans les quantités à placer.',
              runningMessage:'Retrait de l’article…',successMessage:'Article retiré de '+box.reference+' et remis à placer.',
            }).catch(()=>{});
          });
          if(compact){
            const mode=makeActionButton(doc,'Retirer des articles','withdraw-mode');
            mode.setAttribute('data-hub-withdraw-mode','');
            const modeState=text(doc,'strong','','');
            modeState.setAttribute('role','status');
            const removalPanel=doc.createElement('div');
            removalPanel.setAttribute('data-hub-withdraw-panel','');
            removalPanel.append(removeSel,removeCode,removeProof,removeBtn);
            const addControls=[item,method,code,itemCamera,proof,qty,add];
            const syncWithdrawal=()=>{
              mode.textContent=withdrawing?'Terminer le retrait':'Retirer des articles';
              mode.setAttribute('aria-pressed',String(withdrawing));
              modeState.textContent=withdrawing?'MODE RETRAIT ACTIF':'Mode ajout actif';
              removalPanel.hidden=!withdrawing;
              for(const control of addControls)control.hidden=withdrawing;
              if(!withdrawing)syncMethod();
            };
            mode.addEventListener('click',()=>{
              if(!removable.length||resolvingRemoval||resolvingArticle)return;
              withdrawing=!withdrawing;
              context.hubWithdrawalBoxId=withdrawing?boxKey:null;
              removeCode.value='';removeProof.value='';code.value='';
              syncWithdrawal();
              if(withdrawing)removeCode.focus?.();else code.focus?.();
            });
            mode.disabled=!removable.length;
            cell.append(modeState,mode,removalPanel);syncWithdrawal();
          }else [removeSel,removeCode,removeProof,removeBtn].forEach(node=>cell.appendChild(node));
        }
        if((box.contents||[]).length){
          const close=makeActionButton(doc,'Fermer la COMBOX','close-box');
          const weight=field('Poids de la COMBOX (kg)','Poids positif de la COMBOX '+box.reference+' en kilogrammes');
          weight.setAttribute('data-hub-box-weight','');weight.setAttribute('inputmode','decimal');
          const physicalControl=doc.createElement('input');physicalControl.type='checkbox';
          physicalControl.setAttribute('data-hub-box-physical-control','');
          const physicalLabel=doc.createElement('label');
          physicalLabel.append(physicalControl,doc.createTextNode(' Contenu physique contrôlé'));
          close.addEventListener('click',()=>{
            if(withdrawing){setFeedback(context.root,'Terminez le retrait avant de fermer la KOMBOX.','critical');return;}
            if(!readyBoxCode(boxScan.value.trim())){setFeedback(context.root,'Scannez la COMBOX avant fermeture.','critical');return;}
            const validated=boxCloseValidation(weight.value,physicalControl.checked);
            if(validated.error){setFeedback(context.root,validated.error,'critical');return;}
            const weightKg=validated.weightKg;
            runAction(context,close,{
              url:endpointFor(context.marketCode,'boxes/'+encodeURIComponent(box.unit_id)+'/close'),
              body:{box_reference_scan:boxScan.value.trim(),weight_kg:weightKg},
              runningMessage:'Contrôle du contenu et fermeture…',
              successMessage:box.reference+' fermée et prête pour la suite.',
            }).catch(()=>{});
          });
          cell.append(physicalLabel,weight,close);
        }
      }
      }
      const next = departureOnly ? (box.state==='PACKED'?'DISPATCHED':null) : compact ? null : BOX_NEXT_STATE[box.state];
      if (next && (box.contents || []).length) {
        const label = next === 'DISPATCHED' ? 'Prêt à remettre au transitaire' : `Étape suivante · ${BOX_STATE_LABELS[next]||next}`;
        const step = makeActionButton(doc, label, 'advance-box');
        let finalBoxCode=null,applied=null;
        if(next==='DISPATCHED'){
          finalBoxCode=field('Scanner QR COMBOX avant sortie','Scanner l’étiquette COMBOX définitive de '+box.reference);
          finalBoxCode.setAttribute('data-hub-final-box-scan','');
          const finalCamera=mobileScanControls(finalBoxCode,'Caméra QR COMBOX définitive');
          const confirmWrap=doc.createElement('label');
          applied=doc.createElement('input');applied.type='checkbox';
          applied.setAttribute('data-hub-box-label-applied','');
          confirmWrap.append(applied,text(doc,'span','',' Étiquette COMBOX imprimée et physiquement collée'));
          if(departureOnly)cell.appendChild(qrPreview('boxes',box.unit_id));
          cell.append(finalBoxCode,finalCamera,confirmWrap);
        }
        step.addEventListener('click', () => {
          if(next==='DISPATCHED'&&(!finalBoxCode.value.trim()||!applied.checked)){
            setFeedback(context.root,'Scanner le QR COMBOX et confirmer la pose de l’étiquette avant sortie.','critical');
            return;
          }
          runAction(context, step, {
            url: endpointFor(context.marketCode, `boxes/${box.unit_id}/advance`),
            body: {to_state:next,...(next==='DISPATCHED'?{
              box_qr_scan:finalBoxCode.value.trim(),label_applied_confirmed:applied.checked,
            }:{})},
            confirmMessage: next === 'DISPATCHED' ? `Confirmer la sortie de ${box.reference} après contrôle de son QR ?` : undefined,
            runningMessage: 'Changement d’étape…',
            successMessage: `${box.reference} : ${BOX_STATE_LABELS[next]||'Étape enregistrée'}.`,
          }).catch(() => {});
        });
        cell.appendChild(step);
      }
      return cell.children.length ? cell : '—';
    };


    return {createBar,composeCell,fillable,BOX_STATE_LABELS};
  }

  function packingGroups(dossier,poId,{marketWide=false}={}){
    const groups=new Map();
    const add=(row)=>{
      if(!row.relais_id)return;
      const relay=String(row.relais_id),rail=row.requested_transport_rail||null;
      const key=JSON.stringify([relay,rail]);
      if(!groups.has(key))groups.set(key,{relay,relayCode:row.relais_code||'Relais à vérifier',rail,key});
    };
    (dossier.fillable||[]).filter(r=>(marketWide||String(r.purchase_order_id||'')===String(poId))&&Number(r.quantity)>0).forEach(add);
    for(const b of dossier.boxes||[])for(const r of b.contents||[])if(marketWide||String(r.purchase_order_id||'')===String(poId))add(r);
    return [...groups.values()].sort((a,b)=>a.relayCode.localeCompare(b.relayCode)||String(a.rail||'').localeCompare(String(b.rail||'')));
  }
  function matchesPackingGroup(row,group){
    return Boolean(group&&row.relais_id&&String(row.relais_id)===group.relay&&(row.requested_transport_rail||null)===group.rail);
  }
  function packingBoxMatches(box,group){
    return !(box.contents||[]).length||(box.contents||[]).every(row=>matchesPackingGroup(row,group));
  }
  function workshopDestinationLabel(group){
    const rail=requestedRailLabel(group.rail);
    return group.relayCode+' · '+rail+' (rail demandé)';
  }
  async function mountBoxActions(host,{document:doc,fetch:fetchFn,user,marketCode,poId,onChange,boxCreateKeys=new Map(),hubVerifiedBoxes={},marketWide=false,groupKey}={}){
    if(!['admin','agent_hub'].includes(user?.role)||(!poId&&!marketWide)|| (marketWide&&!/^[A-Z]{2}$/.test(String(marketCode||''))))throw Error('Accès COMBOX Hub requis');
    const feedback=text(doc,'p','kmc-workspace-feedback','');feedback.setAttribute('data-workspace-feedback','');feedback.setAttribute('role','status');
    const slot=doc.createElement('div');host.replaceChildren(feedback,slot);
    let pending=false,selectedKey=groupKey??null,selectedBoxId=null,dossier;
    const context={root:host,fetch:fetchFn,marketCode,boxCreateKeys,hubVerifiedBoxes,confirm:message=>doc.defaultView.confirm(message)};
    function paint(){
      slot.replaceChildren();
      const groups=packingGroups(dossier,poId,{marketWide}).filter(g=>groupKey===undefined||g.key===groupKey);
      if(!groups.length){slot.appendChild(text(doc,'p','kmc-workspace-note',marketWide?'Aucun article reçu avec un relais identifié pour ce marché.':'Aucun article reçu avec un relais identifié pour cette PO.'));return;}
      const selection=doc.createElement('select');selection.setAttribute('aria-label','Relais puis rail demandé');
      for(const g of groups)selection.appendChild(Object.assign(doc.createElement('option'),{value:g.key,textContent:g.relayCode+' · '+requestedRailLabel(g.rail)}));
      if(!groups.some(g=>g.key===selectedKey))selectedKey=groups[0].key;
      selection.value=selectedKey;
      selection.addEventListener('change',()=>{selectedKey=selection.value;selectedBoxId=null;context.hubWithdrawalBoxId=null;paint();});
      const group=groups.find(g=>g.key===selectedKey);
      if(marketWide&&groupKey!==undefined){
        const destination=text(doc,'p','kmc-workshop-destination',workshopDestinationLabel(group));
        destination.setAttribute('data-hub-workshop-destination','');slot.appendChild(destination);
      }else slot.appendChild(selection);
      slot.appendChild(text(doc,'p','kmc-workspace-note','Scanner la KOMBOX, puis ses articles. Destination et rail contrôlés par le serveur.'));
      const {createBar,composeCell,fillable,BOX_STATE_LABELS}=buildBoxPreparation(doc,context,dossier,{compact:true,selectedGroup:group});
      const heading=text(doc,'h3','','Atelier multi-KOMBOX');slot.appendChild(heading);
      const list=doc.createElement('div');list.setAttribute('data-hub-inline-box-list','');
      const boxes=(dossier.boxes||[]).filter(b=>packingBoxMatches(b,group)&&!b.shipment_ref&&!['DISPATCHED','SUPERSEDED','QUARANTINED'].includes(b.state));
      if(marketWide){
        const metrics=doc.createElement('div');metrics.className='kmc-hub-workshop-metrics';
        metrics.setAttribute('data-hub-packing-metrics','');
        const available=fillable.reduce((n,line)=>n+Number(line.quantity||0),0);
        const more=dossier.pagination?.fillable?.has_more;
        for(const [label,value] of [['À placer'+(more?' (chargés)':''),available],['Ouvertes',boxes.filter(b=>b.state!=='PACKED').length],['Fermées',boxes.filter(b=>b.state==='PACKED').length]]){
          const metric=doc.createElement('div');metric.append(text(doc,'strong','',String(value)),text(doc,'span','',label));metrics.appendChild(metric);
        }
        slot.appendChild(metrics);
      }
      slot.appendChild(createBar);
      const availablePanel=doc.createElement('section');availablePanel.setAttribute('data-hub-workshop-available','');if(marketWide)availablePanel.setAttribute('data-hub-available-articles','');
      if(marketWide){
        availablePanel.appendChild(text(doc,'h3','','Articles à placer'));
        const byAllocation=new Map();
        for(const line of fillable){const key=String(line.allocation_id),prior=byAllocation.get(key);if(prior)prior.quantity+=Number(line.quantity||0);else byAllocation.set(key,{...line,quantity:Number(line.quantity||0)});}
        for(const line of byAllocation.values()){
          const row=doc.createElement('div');row.className='kmc-hub-box-manifest-row';
          row.append(text(doc,'strong','',line.product||'Article · Non disponible'),text(doc,'span','',String(line.quantity)+' disponible(s)'),text(doc,'small','',(line.order_ref||'Commande non disponible')+' · '+(line.relais_code||'Relais non disponible')+' · '+requestedRailLabel(line.requested_transport_rail)));
          if(Number(line.issued_label_count)>0&&line.allocation_id)row.appendChild(articleLabelLinks(doc,context).qrPreview('articles',line.allocation_id,'available'));
          availablePanel.appendChild(row);
        }
        if(!byAllocation.size)availablePanel.appendChild(text(doc,'p','kmc-workspace-note','Aucun article disponible.'));
      }
      if(marketWide&&boxes.length){
        // One row per COMBOX; build physical action controls only for the chosen unit.
        // Do not infer a destination for an empty box: the first canonical placement determines it.
        if(!boxes.some(b=>String(b.unit_id)===selectedBoxId))selectedBoxId=boxes.length===1?String(boxes[0].unit_id):null;
        const table=doc.createElement('table');table.className='kmc-workspace-table kmc-hub-workshop-table';
        table.setAttribute('data-hub-compact-box-table','');
        const head=doc.createElement('thead'),titles=doc.createElement('tr');
        for(const label of ['COMBOX','État','Articles placés','Action']){
          const th=text(doc,'th','',label);th.setAttribute('scope','col');titles.appendChild(th);
        }
        head.appendChild(titles);table.appendChild(head);
        const body=doc.createElement('tbody');table.appendChild(body);
        const actionPanel=doc.createElement('section');actionPanel.className='kmc-hub-workshop-action';
        actionPanel.setAttribute('data-hub-compact-box-action','');
        const buttons=[];
        const boxScan=doc.createElement('input');boxScan.type='text';boxScan.autocomplete='off';boxScan.maxLength=128;
        boxScan.placeholder='Scanner une KOMBOX';boxScan.setAttribute('aria-label','Scanner une KOMBOX de cet atelier');
        const activate=makeActionButton(doc,'Identifier / activer','activate-workshop-box');
        let identifying=false;
        async function identify(){
          if(pending||identifying)return;
          const raw=boxScan.value.trim();if(!raw)return;
          identifying=true;activate.disabled=true;
          try{
            let target=boxes.find(box=>box.reference===raw);
            if(!target){
              const data=await jsonRequest(context.fetch,endpointFor(context.marketCode,'labels/resolve')+'?'+new URLSearchParams({code:raw}));
              if(data.label?.target_type!=='COMBOX')throw Error('Ce QR ne correspond pas à une KOMBOX');
              target=boxes.find(box=>String(box.unit_id)===String(data.label.physical_unit_id));
            }
            if(!target||target.state==='PACKED')throw Error('KOMBOX ouverte hors du flux courant ou indisponible');
            if(!boxScan.isConnected||boxScan.value.trim()!==raw)return;
            if(selectedBoxId&&selectedBoxId!==String(target.unit_id))delete hubVerifiedBoxes[selectedBoxId];
            selectedBoxId=String(target.unit_id);hubVerifiedBoxes[selectedBoxId]=raw;showSelected();
            boxScan.value='';actionPanel.querySelector('[data-hub-workshop-item-scan]')?.focus?.();
            setFeedback(context.root,'KOMBOX active : '+target.reference,'success');
          }catch(error){if(boxScan.isConnected)setFeedback(context.root,'KOMBOX refusée : '+String(error.message||'contrôle impossible'),'critical');}
          finally{identifying=false;activate.disabled=false;}
        }
        activate.addEventListener('click',()=>void identify());
        boxScan.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();void identify();}});
        const scanBar=doc.createElement('div');scanBar.className='kmc-workspace-receive-footer';scanBar.append(boxScan,activate);
        function showSelected(){
          const current=boxes.find(b=>String(b.unit_id)===selectedBoxId);
          for(const [id,button,row] of buttons){const active=id===selectedBoxId;button.setAttribute('aria-pressed',String(active));row.classList.toggle('is-selected',active);}
          actionPanel.replaceChildren();
          actionPanel.hidden=!current;
          if(!current)return;
          actionPanel.appendChild(text(doc,'h3','',current.reference+' · '+(BOX_STATE_LABELS[current.state]||current.state)));
          const release=makeActionButton(doc,'Quitter cette KOMBOX','release-compact-box');
          release.addEventListener('click',()=>{if(pending)return;delete hubVerifiedBoxes[String(current.unit_id)];context.hubWithdrawalBoxId=null;selectedBoxId=null;showSelected();});
          actionPanel.appendChild(release);
          const qr=text(doc,'div','kmc-workspace-note','Chargement du QR KOMBOX…');qr.setAttribute('data-hub-workshop-box-qr','');actionPanel.appendChild(qr);void renderWorkshopBoxQr(doc,context,current,qr);
          actionPanel.appendChild(composeCell(current));
        }
        for(const box of boxes){
          const id=String(box.unit_id),row=doc.createElement('tr');row.setAttribute('data-hub-inline-box',id);
          const quantity=(box.contents||[]).reduce((n,r)=>n+Number(r.qty||0),0);
          for(const value of [box.reference,BOX_STATE_LABELS[box.state]||box.state,String(quantity)])row.appendChild(text(doc,'td','',value));
          const cell=doc.createElement('td'),button=makeActionButton(doc,box.state==='PACKED'?'Étiqueter':'Préparer','open-compact-box');
          button.setAttribute('aria-label',(box.state==='PACKED'?'Étiqueter ':'Préparer ')+box.reference);
          button.addEventListener('click',()=>{if(pending)return;if(selectedBoxId===id)return;context.hubWithdrawalBoxId=null;selectedBoxId=id;showSelected();actionPanel.querySelector('[data-hub-box-scan]')?.focus?.();});
          cell.appendChild(button);row.appendChild(cell);body.appendChild(row);buttons.push([id,button,row]);
        }
        const tableViewport=doc.createElement('div');tableViewport.className='kmc-hub-workshop-table-viewport';
        tableViewport.appendChild(table);list.append(scanBar,tableViewport,actionPanel);showSelected();
      }else for(const box of boxes){
        const details=doc.createElement('details');details.setAttribute('data-hub-inline-box',box.unit_id);
        details.appendChild(text(doc,'summary','',box.reference+' · '+(BOX_STATE_LABELS[box.state]||box.state)+' · '+(box.contents||[]).reduce((n,r)=>n+Number(r.qty||0),0)+' article(s)'));
        details.appendChild(composeCell(box));list.appendChild(details);
      }
      if(marketWide){
        const workbench=doc.createElement('div');workbench.setAttribute('data-hub-workshop-bench','');
        workbench.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:12px;align-items:start';
        list.style.minWidth='0';availablePanel.style.cssText='min-width:0;border:1px solid var(--kmc-line,#dce4e9);border-radius:8px;padding:10px';
        workbench.append(list,availablePanel);slot.appendChild(workbench);
      }else slot.appendChild(list);
      if(!boxes.length)slot.appendChild(text(doc,'p','kmc-workspace-note','Aucune COMBOX disponible.'));
      if(!marketWide){
      // V42 : les articles disponibles restent lisibles avant le choix ou le scan
      // d'une KOMBOX. Même projection filtrée que le geste canonique de placement.
      const availablePanel=doc.createElement('section');
      availablePanel.className='kmc-hub-box-manifest';
      availablePanel.setAttribute('data-hub-available-articles','');
      availablePanel.appendChild(text(doc,'h4','','Articles à placer'));
      const availableLines=fillable.filter(line=>Number(line.quantity)>0);
      availablePanel.appendChild(text(doc,'p','kmc-workspace-note',availableLines.reduce((sum,line)=>sum+Number(line.quantity),0)+' article(s) disponible(s)'+(dossier.pagination?.fillable?.has_more?' · liste partielle, charger la suite':'')));
      for(const line of availableLines){
        const po=(dossier.purchase_orders||[]).find(p=>String(p.id)===String(line.purchase_order_id));
        const row=doc.createElement('div');row.className='kmc-hub-box-manifest-row';
        row.append(text(doc,'strong','',line.product||'Article · Non disponible'),
          text(doc,'span','',String(line.quantity)+' disponible(s)'),
          text(doc,'small','',(line.order_ref||'Commande non disponible')+' · '+(po?.ref||'PO non disponible')+' · '+(line.relais_code||'Relais non disponible')+' · '+requestedRailLabel(line.requested_transport_rail)));
        // The authorized print route filters labels with no active placement.
        if(Number(line.issued_label_count)>0&&line.allocation_id)
          row.appendChild(articleLabelLinks(doc,context).qrPreview('articles',line.allocation_id,'available'));
        availablePanel.appendChild(row);
      }
      if(!availableLines.length)availablePanel.appendChild(text(doc,'p','kmc-workspace-note','Aucun article à emballer.'));
      slot.appendChild(availablePanel);
      }
    }
    context.renderCurrent=paint;
    context.reload=async()=>{
      pending=true;
      try{
        dossier=await jsonRequest(fetchFn,endpointFor(marketCode,'supply'));
        if(!dossier.cockpit?.viewer||(!marketWide&&!(dossier.purchase_orders||[]).some(p=>String(p.id)===String(poId))))throw Error('Dossier PO indisponible ou accès refusé');
        paint();await onChange?.(dossier);
      }finally{pending=false;}
    };
    await context.reload();
    return {reload:context.reload,busy:()=>pending};
  }

  // Totaux du manifeste uniquement : ne jamais inventer un poids ni compter
  // une ligne comme un article. Un poids manquant rend le total non disponible.
  function departureManifestTotals(boxes){
    if(!Array.isArray(boxes))return {boxes:null,articles:null,weightKg:null};
    const quantities=boxes.flatMap(b=>Array.isArray(b.contents)?b.contents.map(c=>c.qty??c.quantity):[null]);
    const weights=boxes.map(b=>b.gross_weight_kg??b.weight_kg??null);
    const validQty=v=>v!=null&&v!==''&&Number.isSafeInteger(Number(v))&&Number(v)>=0;
    const validWeight=v=>v!=null&&v!==''&&Number.isFinite(Number(v))&&Number(v)>0;
    return {
      boxes:boxes.length,
      articles:quantities.every(validQty)?quantities.reduce((n,v)=>n+Number(v),0):null,
      weightKg:weights.every(validWeight)?weights.reduce((n,v)=>n+Number(v),0):null,
    };
  }
  function departureBoxes(dossier,poId){
    return (dossier.boxes||[]).filter(box=>(box.contents||[]).some(row=>String(row.purchase_order_id||'')===String(poId)));
  }
  function departureReady(box){
    return box.state==='DISPATCHED'&&!box.shipment_ref&&(box.contents||[]).length>0;
  }
  function departureShipmentRefs(dossier,poId){
    return [...new Set(departureBoxes(dossier,poId).map(box=>box.shipment_ref).filter(Boolean))];
  }

  function departureGroups(dossier,poId,{marketWide=false,railFilter,groupKey}={}){
    if(railFilter!==undefined&&![null,'SEA_STANDARD','AIR_EXPRESS'].includes(railFilter))throw Error('Rail de départ invalide');
    return packingGroups(dossier,poId,{marketWide}).filter(g=>(railFilter===undefined||g.rail===railFilter)&&(groupKey===undefined||g.key===groupKey));
  }

  async function mountDepartureActions(host,{document:doc,fetch:fetchFn,user,marketCode,poId,onChange,hubVerifiedBoxes={},marketWide=false,railFilter,groupKey}={}){
    if(!['admin','agent_hub'].includes(user?.role)||(!poId&&!marketWide)|| (marketWide&&!/^[A-Z]{2}$/.test(String(marketCode||''))))throw Error('Accès départ Hub requis');
    if(railFilter!==undefined&&![null,'SEA_STANDARD','AIR_EXPRESS'].includes(railFilter))throw Error('Rail de départ invalide');
    const railLabel=railFilter==='SEA_STANDARD'?'Maritime':railFilter==='AIR_EXPRESS'?'Aérien':'À affecter';
    const panel=globalThis.KomerceInternationalJourneyPanel;
    if(!panel?.renderHubHandover)throw Error('Module remise transitaire indisponible');
    const feedback=text(doc,'p','kmc-workspace-feedback','');feedback.setAttribute('data-workspace-feedback','');feedback.setAttribute('role','status');
    const slot=doc.createElement('div');host.replaceChildren(feedback,slot);
    let pending=false,dossier,selectedGroupKey=groupKey??null,selectedShipment=null,selectedDepartureBox=null,detail=null;
    const picked=new Set();
    let newReference='',attachRef='';
    const context={root:host,fetch:fetchFn,user,marketCode,journeyTab:'transport',compactWorkshop:marketWide,hubVerifiedBoxes,confirm:message=>doc.defaultView.confirm(message)};
    const groupBoxes=group=>(dossier.boxes||[]).filter(b=>(b.contents||[]).length&&packingBoxMatches(b,group));
    const visibleGroups=()=>departureGroups(dossier,poId,{marketWide,railFilter,groupKey});
    function paint(){
      // Preserve the current explicitly edited evidence form when a read-only
      // refresh occurs. Completed forms remove their own capture marker.
      const tasks=panel.capture(slot,doc);
      slot.replaceChildren();
      const groups=visibleGroups();
      if(railFilter!==undefined)slot.appendChild(text(doc,'h3','',railLabel+' · rail demandé'));
      if(!groups.length){slot.appendChild(text(doc,'p','kmc-workspace-note',railFilter!==undefined?'Aucune destination pour ce rail dans ce marché.':marketWide?'Aucune destination identifiée pour ce marché.':'Aucune destination identifiée pour cette PO.'));return;}
      const select=doc.createElement('select');select.setAttribute('aria-label',railFilter===undefined?'Relais puis rail de départ':'Relais de destination');
      for(const g of groups)select.appendChild(Object.assign(doc.createElement('option'),{value:g.key,textContent:railFilter===undefined?g.relayCode+' · '+requestedRailLabel(g.rail):g.relayCode}));
      if(!groups.some(g=>g.key===selectedGroupKey))selectedGroupKey=groups[0].key;
      select.value=selectedGroupKey;
      select.addEventListener('change',()=>{if(pending)return;selectedGroupKey=select.value;picked.clear();newReference='';attachRef='';selectedShipment=null;selectedDepartureBox=null;detail=null;paint();});
      const group=groups.find(g=>g.key===selectedGroupKey);
      if(marketWide&&groupKey!==undefined){
        const destination=text(doc,'p','kmc-workshop-destination',workshopDestinationLabel(group));
        destination.setAttribute('data-hub-workshop-destination','');slot.appendChild(destination);
      }else slot.appendChild(select);
      const boxes=groupBoxes(group);
      const eligible=boxes.filter(departureReady);
      if(marketWide){
        slot.appendChild(text(doc,'h3','','Constitution du départ'));
        const metrics=doc.createElement('div');metrics.className='kmc-hub-workshop-metrics';
        metrics.setAttribute('data-hub-departure-metrics','');
        for(const [label,value] of [['À sortir du Hub',boxes.filter(b=>b.state==='PACKED'&&!b.shipment_ref).length],['À rattacher',eligible.length],['Expéditions en préparation',new Set(boxes.filter(b=>b.shipment_ref&&b.shipment_stage==='hub_ready').map(b=>b.shipment_ref)).size]]){
          const metric=doc.createElement('div');metric.append(text(doc,'strong','',String(value)),text(doc,'span','',label));metrics.appendChild(metric);
        }
        slot.appendChild(metrics);
      }
      const ids=new Set(eligible.map(b=>String(b.unit_id)));
      for(const id of picked)if(!ids.has(id))picked.delete(id);
      const {composeCell}=buildBoxPreparation(doc,context,dossier,{compact:true,selectedGroup:group,departureOnly:true});
      slot.appendChild(text(doc,'p','kmc-workspace-note','Scanner les COMBOX fermées · sortie Hub distincte de la remise au transitaire.'));
      let syncAttach=()=>{};
      const departureRows=boxes.filter(b=>(!b.shipment_ref||b.shipment_stage==='hub_ready')&&['PACKED','DISPATCHED'].includes(b.state));
      if(marketWide&&departureRows.length){
        const table=doc.createElement('table');table.className='kmc-workspace-table kmc-hub-workshop-table kmc-hub-departure-table';table.setAttribute('data-hub-compact-departure-table','');
        const head=doc.createElement('thead'),titles=doc.createElement('tr');
        for(const label of ['COMBOX','État','Expédition','Action']){
          const th=text(doc,'th','',label);th.setAttribute('scope','col');titles.appendChild(th);
        }
        head.appendChild(titles);table.appendChild(head);
        const body=doc.createElement('tbody');table.appendChild(body);
        const actionPanel=doc.createElement('section');actionPanel.className='kmc-hub-workshop-action';actionPanel.setAttribute('data-hub-compact-departure-action','');
        const packed=departureRows.filter(b=>b.state==='PACKED');
        if(!packed.some(b=>String(b.unit_id)===selectedDepartureBox))selectedDepartureBox=packed.length===1?String(packed[0].unit_id):null;
        const buttons=[];
        function showSelected(){
          const current=packed.find(b=>String(b.unit_id)===selectedDepartureBox);
          for(const [id,button,row] of buttons){const active=id===selectedDepartureBox;button.setAttribute('aria-pressed',String(active));row.classList.toggle('is-selected',active);}
          actionPanel.replaceChildren();actionPanel.hidden=!current;
          if(current){actionPanel.appendChild(text(doc,'h3','',current.reference+' · Sortie Hub'));actionPanel.appendChild(composeCell(current));}
        }
        for(const box of departureRows){
          const id=String(box.unit_id),row=doc.createElement('tr');row.setAttribute('data-hub-inline-departure-box',id);
          const status=box.state==='PACKED'?'Sortie à scanner':box.shipment_ref?'À remettre':'Sortie attestée';
          const totals=departureManifestTotals([box]);
          const identity=text(doc,'td','',box.reference);
          const numbers=text(doc,'small','kmc-workspace-note',(totals.articles==null?'Articles : Non disponible':totals.articles+' article(s)')+' · '+(totals.weightKg==null?'Poids : Non disponible':formatNumber(totals.weightKg)+' kg'));
          numbers.setAttribute('data-hub-departure-box-totals','');
          identity.appendChild(doc.createElement('br'));identity.appendChild(numbers);
          row.appendChild(identity);
          for(const value of [status,box.shipment_ref||'Non disponible'])row.appendChild(text(doc,'td','',value));
          const cell=doc.createElement('td');
          if(box.state==='PACKED'){
            const button=makeActionButton(doc,'Scanner','open-compact-departure');button.setAttribute('aria-label','Scanner '+box.reference);
            button.addEventListener('click',()=>{if(pending)return;if(selectedDepartureBox!==id){selectedDepartureBox=id;showSelected();}actionPanel.querySelector('[data-hub-final-box-scan]')?.focus?.();});
            cell.appendChild(button);buttons.push([id,button,row]);
          }else if(departureReady(box)){
            const label=doc.createElement('label'),input=doc.createElement('input');input.type='checkbox';input.checked=picked.has(id);input.setAttribute('aria-label','Inclure '+box.reference);
            input.addEventListener('change',()=>{if(input.checked)picked.add(id);else picked.delete(id);sync();syncAttach();});
            label.append(input,text(doc,'span','',' Inclure'));cell.appendChild(label);
          }else if(box.shipment_ref){
            const button=makeActionButton(doc,'Manifeste','open-departure-manifest');button.setAttribute('aria-label','Consulter le manifeste '+box.reference);
            button.addEventListener('click',async()=>{if(pending)return;selectedShipment=box.shipment_ref;detail=null;try{await context.reload();}catch(e){setFeedback(host,e.message,'critical');}});
            cell.appendChild(button);
          }
          row.appendChild(cell);body.appendChild(row);
        }
        const viewport=doc.createElement('div');viewport.className='kmc-hub-workshop-table-viewport';viewport.appendChild(table);
        slot.append(viewport,actionPanel);showSelected();
      }else if(!marketWide)for(const box of boxes){
        if(box.shipment_ref&&box.shipment_stage!=='hub_ready')continue;
        if(!['PACKED','DISPATCHED'].includes(box.state))continue;
        const row=doc.createElement('div');row.setAttribute('data-hub-inline-departure-box',box.unit_id);
        row.appendChild(text(doc,'strong','',box.reference+' · '+(box.state==='PACKED'?'Fermée · sortie à scanner':'Sortie Hub attestée')+(box.shipment_ref?' · '+box.shipment_ref:'')));
        if(box.state==='PACKED')row.appendChild(composeCell(box));
        if(departureReady(box)){
          const label=doc.createElement('label'),input=doc.createElement('input');
          input.type='checkbox';input.checked=picked.has(String(box.unit_id));input.setAttribute('aria-label','Inclure '+box.reference);
          input.addEventListener('change',()=>{if(input.checked)picked.add(String(box.unit_id));else picked.delete(String(box.unit_id));sync();});
          label.append(input,text(doc,'span','',' Inclure dans un dossier d’expédition'));row.appendChild(label);
        }
        slot.appendChild(row);
      }
      const refInput=doc.createElement('input');refInput.type='text';refInput.value=newReference;refInput.setAttribute('aria-label','Référence de la nouvelle expédition');
      const create=makeActionButton(doc,'Ouvrir le dossier d’expédition','create-shipment-from-boxes');
      const selectedSummary=text(doc,'p','kmc-workspace-note','');
      selectedSummary.setAttribute('data-hub-departure-selected-summary','');
      const sync=()=>{
        create.disabled=!picked.size||!refInput.value.trim();
        const totals=departureManifestTotals(eligible.filter(b=>picked.has(String(b.unit_id))));
        selectedSummary.textContent=totals.boxes+' KOMBOX sélectionnée(s) · '+(totals.articles==null?'Articles : Non disponible':totals.articles+' article(s)')+' · '+(totals.weightKg==null?'Poids : Non disponible':formatNumber(totals.weightKg)+' kg');
      };
      refInput.addEventListener('input',()=>{newReference=refInput.value;sync();});
      create.addEventListener('click',()=>{
        if(!picked.size||!newReference.trim())return;
        return runAction(context,create,{
          url:endpointFor(marketCode,'boxes/shipment'),body:{reference:newReference.trim(),hub_unit_ids:[...picked]},
          onSuccess:r=>{selectedShipment=r.result?.reference||null;picked.clear();newReference='';},
          successMessage:'Dossier ouvert en préparation. La remise reste à attester.',
        }).catch(()=>{});
      });
      const createSection=doc.createElement('div');createSection.className='kmc-workshop-inline-actions';createSection.append(refInput,create);if(!marketWide||eligible.length)slot.append(createSection,selectedSummary);sync();
      // Only offer an open dossier whose known physical manifest is compatible
      // with the selected requested rail (null remains unassigned). A dossier
      // may already contain several relays; no client grouping is imposed.
      const open=(dossier.open_shipments||[]).filter(sh=>{
        const manifest=(dossier.boxes||[]).filter(b=>b.shipment_ref===sh.reference);
        return manifest.length&&manifest.every(b=>(b.contents||[]).length&&b.contents.every(r=>(r.requested_transport_rail||null)===group.rail));
      });
      const target=doc.createElement('select');target.setAttribute('aria-label','Expédition ouverte compatible');
      target.appendChild(Object.assign(doc.createElement('option'),{value:'',textContent:'Choisir une expédition ouverte…'}));
      for(const sh of open)target.appendChild(Object.assign(doc.createElement('option'),{value:sh.reference,textContent:sh.reference+' · '+sh.box_count+' COMBOX'}));
      target.value=open.some(s=>s.reference===attachRef)?attachRef:'';
      const attachBar=doc.createElement('div');attachBar.appendChild(target);
      if(marketWide){
        const attach=makeActionButton(doc,'Rattacher la COMBOX sélectionnée','attach-box-shipment');
        syncAttach=()=>{attach.disabled=!target.value||picked.size!==1;};
        target.addEventListener('change',()=>{attachRef=target.value;syncAttach();});
        attach.addEventListener('click',()=>{
          const id=[...picked][0];if(picked.size!==1||!target.value||!ids.has(id))return;
          return runAction(context,attach,{
            url:endpointFor(marketCode,'boxes/'+encodeURIComponent(id)+'/shipment'),
            body:{shipment_reference:target.value},onSuccess:()=>{selectedShipment=target.value;picked.delete(id);},
            successMessage:'COMBOX rattachée au dossier. Remise non attestée.',
          }).catch(()=>{});
        });
        attachBar.className='kmc-workshop-inline-actions';attachBar.appendChild(attach);syncAttach();
      }else for(const box of eligible){
        const attach=makeActionButton(doc,'Rattacher '+box.reference,'attach-box-shipment');
        attach.disabled=!target.value;
        target.addEventListener('change',()=>{attachRef=target.value;attach.disabled=!target.value;});
        attach.addEventListener('click',()=>runAction(context,attach,{
          url:endpointFor(marketCode,'boxes/'+encodeURIComponent(box.unit_id)+'/shipment'),
          body:{shipment_reference:target.value},onSuccess:()=>{selectedShipment=target.value;},
          successMessage:'COMBOX rattachée au dossier. Remise non attestée.',
        }).catch(()=>{}));
        attachBar.appendChild(attach);
      }
      if(eligible.length&&open.length)slot.appendChild(attachBar);
      const related=[...new Set(boxes.map(b=>b.shipment_ref).filter(Boolean))];
      const choice=doc.createElement('select');choice.setAttribute('aria-label','Dossier d’expédition à remettre');
      choice.appendChild(Object.assign(doc.createElement('option'),{value:'',textContent:'Choisir le dossier à consulter…'}));
      for(const ref of related)choice.appendChild(Object.assign(doc.createElement('option'),{value:ref,textContent:ref}));
      if(!related.includes(selectedShipment)){selectedShipment=null;detail=null;}
      choice.value=selectedShipment||'';
      choice.addEventListener('change',async()=>{if(pending)return;selectedShipment=choice.value||null;detail=null;try{await context.reload();}catch(e){setFeedback(host,e.message,'critical');}});
      if(!marketWide||related.length)slot.appendChild(choice);
      if(detail&&detail.shipment?.reference===selectedShipment){
        const stage=detail.shipment.stage;
        slot.appendChild(text(doc,'p','kmc-workspace-note',selectedShipment+' · '+(panel.STAGE_LABEL[stage]||stage)));
        const totals=departureManifestTotals(detail.hub_units);
        const summary=doc.createElement('section');summary.className='kmc-hub-workshop-metrics';
        summary.setAttribute('data-hub-departure-manifest-summary','');
        for(const [label,value] of [['Transitaire',detail.shipment.forwarder_name||'À désigner'],['KOMBOX rattachées',totals.boxes??'Non disponible'],['Articles',totals.articles??'Non disponible'],['Poids total',totals.weightKg==null?'Non disponible':formatNumber(totals.weightKg)+' kg']]){
          const metric=doc.createElement('div');metric.append(text(doc,'strong','',value),text(doc,'span','',label));summary.appendChild(metric);
        }
        slot.appendChild(summary);
        if(stage==='hub_ready')panel.renderHubHandover(doc,slot,context,detail);
        else slot.appendChild(text(doc,'p','kmc-workspace-note','Remise Hub enregistrée : les étapes suivantes appartiennent au transitaire et au relais.'));
      }
      panel.restore(slot,tasks);
    }
    context.reload=async()=>{
      pending=true;
      try{
        dossier=await jsonRequest(fetchFn,endpointFor(marketCode,'supply'));
        if(!dossier.cockpit?.viewer||(!marketWide&&!(dossier.purchase_orders||[]).some(p=>String(p.id)===String(poId))))throw Error('Dossier PO indisponible ou accès refusé');
        const groups=visibleGroups();
        const group=groups.find(g=>g.key===selectedGroupKey)||groups[0];
        if(selectedShipment&&group&&groupBoxes(group).some(b=>b.shipment_ref===selectedShipment)){
          detail=await jsonRequest(fetchFn,panel.endpoint(context,encodeURIComponent(selectedShipment)));
          if(detail.shipment?.reference!==selectedShipment)throw Error('Manifeste indisponible');
        }else{selectedShipment=null;detail=null;}
        paint();await onChange?.(dossier);
      }finally{pending=false;}
    };
    await context.reload();
    return {reload:context.reload,busy:()=>pending};
  }

  function renderSupplySection(rootNode, ui, doc, context) {
    // Concept C : aucun bloc KPI ni titre de section redondant au-dessus du cockpit (hero existant conservé).
    // Fast, visible entry to labels; never send operators hunting below historic COMBOX.
    const labelJump=doc.createElement('button');
    labelJump.type='button';labelJump.className='kmc-hub-label-shortcut';
    labelJump.textContent='Archives QR · Réimprimer un PDF A4 / 80 mm';
    labelJump.setAttribute('data-hub-label-shortcut','');
    labelJump.addEventListener('click',()=>{context.view='labels';context.renderCurrent();});
    if(!context.decisionOnly)rootNode.appendChild(labelJump);
    const flowHost = doc.createElement('div');
    flowHost.className = 'kmc-hub-flow';
    rootNode.appendChild(flowHost);
    flowHost.setAttribute('data-hub-dossier-home', '');
    if (context.dossierError) {
      flowHost.appendChild(text(doc, 'div', 'kmc-workspace-empty', `Dossier indisponible : ${context.dossierError}`));
      return;
    }
    const d = context.dossier;
    if (!d) {
      flowHost.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Dossier non chargé.'));
      return;
    }

    // Hub Live concept C : le cockpit « flux du besoin » remplace l'ancien tableau de production.
    // Toutes les quantités et étapes viennent de la projection serveur (d.cockpit / d.orders / d.purchase_orders).
    const ordersSlot = doc.createElement('div');
    ordersSlot.className = 'kmc-hub-flow-body';
    rootNode.appendChild(ordersSlot);
    ordersSlot.setAttribute('data-supply-pos', '');
    ordersSlot.setAttribute('data-hub-work-orders', '');
    const cockpitHost = doc.createElement('div');
    cockpitHost.setAttribute('data-hub-cockpit-host', '');
    ordersSlot.appendChild(cockpitHost);
    const sourcingHost = doc.createElement('section');
    sourcingHost.hidden = true;
    sourcingHost.setAttribute('data-hub-sourcing-recovery', '');
    sourcingHost.className = 'kmc-hub-sourcing-panel';
    ordersSlot.appendChild(sourcingHost);

    // Sourcing manuel via les API propriétaires : aucune création en SQL,
    // aucune fausse identité fournisseur, aucun envoi ou paiement implicite.
    const showSourcingResolution = group => renderManualSourcing(ordersSlot, doc, context, group);

    const cockpitModule = globalThis.KomerceHubLiveCockpit;
    if (!cockpitModule) {
      cockpitHost.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Cockpit Hub indisponible : module non chargé.'));
    } else {
      if (!context.cockpitState) context.cockpitState = { sel: null, form: null, todoAll: false, picked: new Set() };
      const physicalDetails = () => rootNode.querySelector('[data-hub-physical-details]');
      try {
      cockpitModule.render(cockpitHost, {
        document: doc, dossier: d, marketCode: context.marketCode, state: context.cockpitState,
        isReadOnly: isHubReadOnly(context),
        decisionOnly:context.decisionOnly,
        openDecision:poId=>{
          const params=new URLSearchParams({view:'execute',entry:'direction',market:context.marketCode,sel:'po:'+poId});
          doc.defaultView.location.assign('/admin/hub-live?'+params.toString());
        },
        onSelectionChange: sel=>context.renderJourney?.(sel),
        endpoint: suffix => endpointFor(context.marketCode, suffix),
        act: (button, options) => runAction(context, button, options),
        reload: () => context.reload(),
        feedback: (message, tone) => setFeedback(context.root, message, tone),
        openSourcing: orderId => {
          const order = (d.orders || []).find(row => String(row.id) === String(orderId));
          if (order) showSourcingResolution({ id: order.id, reference: order.reference, items: order.items || [] });
        },
        openReception: (purchaseOrderId) => {
          if(purchaseOrderId){
            context.cockpitState.sel={type:'po',id:purchaseOrderId};
            context.cockpitState.form=null;
          }
          context.receptionPO= purchaseOrderId || null;
          context.view = 'reception';
          context.renderCurrent();
          if(purchaseOrderId) Array.from(rootNode.querySelectorAll('[data-receive-po]'))
            .find(n=>n.getAttribute('data-receive-po')===String(purchaseOrderId))?.scrollIntoView?.({block:'start',behavior:'auto'});
        },
        openPhysical: (target = 'all', boxId = null) => {
          const details = physicalDetails();
          if (!details) return;
          details.open = true;
          const targets = {
            labels: '[data-hub-label-printing]',
            boxes: '[data-supply-box-create]',
            shipments: '[data-supply-shipment-bar]',
          };
          const selector = targets[target];
          const boxAnchor=boxId&&Array.from(details.querySelectorAll('[data-hub-box-target]')).find(n=>n.getAttribute('data-hub-box-target')===String(boxId));
          const anchor = boxAnchor || (selector && details.querySelector(selector)) || details;
          // Navigation opérateur déterministe entre réception, COMBOX et expéditions.
          anchor.scrollIntoView?.({ block: 'start', behavior: 'auto' });
        },
      });
      } catch (error) {
        cockpitHost.replaceChildren(text(doc, 'div', 'kmc-workspace-empty', 'Cockpit Hub illisible : rechargez la page (' + String((error && error.message) || error).slice(0, 120) + ').'));
      }
    }
    if(context.decisionOnly)return;
    // Tout ce qui suit (écarts, réceptions brutes, COMBOX, expéditions) est le panneau secondaire exhaustif.
    const secondaryStart = rootNode.children.length;
    // La filiation détaillée est chargée à la demande, hors du tableau.
    const points = d.to_handle || [];
    if (points.length) {
      const follow = doc.createElement('details');
      follow.className = 'kmc-hub-dossier-secondary';
      follow.setAttribute('data-supply-to-handle', '');
      const summary = doc.createElement('summary');
      summary.textContent = 'Suivi des écarts · ' + String(points.length);
      follow.appendChild(summary);
      follow.appendChild(simpleTable(doc, ['Fait constaté', 'Dossier'],
        points.map(item => [item.reason, item.supplier_name || item.kind]), 'Aucun écart.'));
      rootNode.appendChild(follow);
    }

    const receipts = doc.createElement('details');
    receipts.className = 'kmc-hub-dossier-secondary';
    receipts.setAttribute('data-supply-receipts', '');
    const receiptSummary = doc.createElement('summary');
    receiptSummary.textContent = 'Réceptions fournisseurs brutes · ' + String((d.receipts || []).length);
    receipts.appendChild(receiptSummary);
    receipts.appendChild(simpleTable(doc, ['Colis fournisseur', 'Référence externe', 'État', 'Quantité', 'Date'],
      (d.receipts || []).map(r => [r.reference, r.external_ref || '—', r.state, formatNumber(r.qty), formatDate(r.received_at)]),
      'Aucun colis reçu.'));
    rootNode.appendChild(receipts);

    const boxes = createSection(rootNode, ui, 'COMBOX', 'Initialisez une COMBOX, scannez chaque article ajouté, puis fermez-la avant la remise au transitaire.');
    boxes.setAttribute('data-supply-boxes', '');
    const open = Array.isArray(d.open_shipments) ? d.open_shipments : [];
    const free = box => !box.shipment_ref && ['PACKED','DISPATCHED'].includes(box.state);
    const checked = new Set();

    const bar = doc.createElement('div');
    bar.className = 'kmc-workspace-receive-footer';
    bar.setAttribute('data-supply-shipment-bar', '');
    const select = doc.createElement('select');
    select.setAttribute('aria-label', 'Expédition ouverte');
    select.appendChild(Object.assign(doc.createElement('option'), { value: '', textContent: open.length ? 'Choisir une expédition ouverte…' : 'Aucune expédition ouverte' }));
    open.forEach(sh => select.appendChild(Object.assign(doc.createElement('option'), {
      value: sh.reference, textContent: `${sh.reference} · ${sh.forwarder_name || 'Transitaire à définir'} · ${sh.box_count} COMBOX`,
    })));
    bar.appendChild(select);
    const field = (placeholder, label) => {
      const input = doc.createElement('input');
      input.type = 'text'; input.maxLength = 120; input.placeholder = placeholder; input.className = 'kmc-workspace-receive-tracking';
      input.setAttribute('aria-label', label);
      return input;
    };
    const refInput = field('Référence du nouveau dossier', 'Référence de la nouvelle expédition');
    const createButton = makeActionButton(doc, 'Ouvrir le dossier', 'create-shipment-from-boxes');
    createButton.disabled = true;
    [refInput, createButton].forEach(node => bar.appendChild(node));
    // Le dossier de départ vient après la préparation physique, pas avant.

    const attachButtons = [];
    const syncBar = () => {
      createButton.disabled = !refInput.value.trim();
      attachButtons.forEach(({ button, box }) => { button.disabled = !select.value || !free(box); });
    };
    refInput.addEventListener('input', syncBar);
    select.addEventListener('change', syncBar);
    createButton.addEventListener('click', () => runAction(context, createButton, {
      url: endpointFor(context.marketCode, 'boxes/shipment'),
      body: {
        reference: refInput.value.trim(), hub_unit_ids: [...checked],
      },
      runningMessage: 'Ouverture du dossier…',
      successMessage: result => `Dossier ${result && result.result ? result.result.reference : ''} ouvert en préparation · ${checked.size} COMBOX.`,
    }).catch(() => {}));

    const {createBar,composeCell,fillable,BOX_STATE_LABELS}=buildBoxPreparation(doc,context,d);
    // Les articles à étiqueter viennent des allocations physiquement reçues.
    // Un second clic est nécessaire pour imprimer après l'émission idempotente.
    boxes.appendChild(renderArticleLabelActions(doc,context,fillable,true));
    const packingHeading=text(doc,'h3','','Préparer les COMBOX');
    boxes.appendChild(packingHeading);
    boxes.appendChild(createBar);


    const boxTable=simpleTable(doc, ['', 'COMBOX', 'État', 'Contenu', 'Expédition', 'Composer', 'Action'],
      (d.boxes || []).map(box => {
        const contents = box.contents.map(c => `${c.order_ref} ×${formatNumber(c.qty)}`).join(', ');
        let pick = '';
        let action = '—';
        if (free(box)) {
          pick = doc.createElement('input');
          pick.type = 'checkbox';
          pick.setAttribute('aria-label', `Inclure ${box.reference}`);
          pick.addEventListener('change', () => { if (pick.checked) checked.add(box.unit_id); else checked.delete(box.unit_id); syncBar(); });
          action = makeActionButton(doc, 'Rattacher à l’expédition choisie', 'attach-box-shipment');
          action.disabled = true;
          attachButtons.push({ button: action, box });
          action.addEventListener('click', () => runAction(context, action, {
            url: endpointFor(context.marketCode, `boxes/${encodeURIComponent(box.unit_id)}/shipment`),
            body: { shipment_reference: select.value },
            runningMessage: 'Rattachement en cours…',
            successMessage: result => (result && result.already_attached ? 'COMBOX déjà rattachée à cette expédition.' : 'COMBOX rattachée à l’expédition.'),
          }).catch(() => {}));
        }
        if (box.shipment_ref && box.shipment_stage === 'hub_ready') {
          action = makeActionButton(doc, 'Retirer du dossier', 'detach-box-shipment');
          action.addEventListener('click', () => runAction(context, action, {
            url: endpointFor(context.marketCode, `boxes/${encodeURIComponent(box.unit_id)}/detach`),
            body: {},
            confirmMessage: `Retirer ${box.reference} de l’expédition ${box.shipment_ref} ?`,
            runningMessage: 'Détachement de la COMBOX…',
            successMessage: 'COMBOX retirée du dossier encore en préparation.',
          }).catch(() => {}));
        }
        const boxIdentity=doc.createElement('div');
        boxIdentity.setAttribute('data-hub-box-target',String(box.unit_id));
        boxIdentity.appendChild(text(doc,'strong','',box.reference));
        const relayIds=new Set(box.contents.map(c=>c.relais_id).filter(Boolean));
        const relayCodes=new Set(box.contents.map(c=>c.relais_code).filter(Boolean));
        const known=box.contents.length>0&&box.contents.every(c=>c.relais_id&&c.relais_code);
        const destination=relayIds.size>1||relayCodes.size>1?'Écart de destination à contrôler':known&&relayIds.size===1&&relayCodes.size===1?context.marketCode+' · '+Array.from(relayCodes)[0]:box.contents.length?'Destination à vérifier':'Destination après placement';
        const dest=text(doc,'small','kmc-workspace-note',destination);
        dest.setAttribute('data-hub-box-destination','');boxIdentity.appendChild(dest);
        return [pick, boxIdentity, BOX_STATE_LABELS[box.state]||box.state, contents || '—', box.shipment_ref || '—', composeCell(box), action];
      }), 'Aucune COMBOX.');
    const boxToolbar=doc.createElement('div');
    boxToolbar.className='kmc-hub-box-filter';
    const boxSearch=doc.createElement('input');
    boxSearch.type='search';boxSearch.placeholder='Rechercher une COMBOX, commande ou expédition…';
    boxSearch.setAttribute('aria-label','Filtrer les COMBOX physiques');
    const boxCounter=text(doc,'span','kmc-workspace-muted','');
    boxToolbar.append(boxSearch,boxCounter);
    boxes.appendChild(boxToolbar);
    boxes.appendChild(boxTable);
    boxTable.setAttribute('data-hub-combox-scroll','');
    const boxRows=Array.from(boxTable.querySelectorAll('tbody tr'));
    const filterBoxes=()=>{
      const q=boxSearch.value.trim().toLocaleLowerCase('fr');
      let found=0;
      for(const row of boxRows){
        const show=!q||String(row.textContent||'').toLocaleLowerCase('fr').includes(q);
        row.hidden=!show;
        if(show)found++;
      }
      boxCounter.textContent=found+' / '+boxRows.length+' COMBOX · défilement interne';
    };
    boxSearch.addEventListener('input',filterBoxes);
    filterBoxes();
    boxes.appendChild(text(doc,'h3','','Préparer le départ'));
    boxes.appendChild(text(doc,'p','kmc-workspace-note','Sélectionnez les COMBOX prêtes, puis choisissez ou ouvrez leur dossier d’expédition.'));
    boxes.appendChild(bar);

    const secondary = doc.createElement('details');
    secondary.className = 'kmc-hub-physical-secondary';
    secondary.setAttribute('data-hub-physical-details', '');
    // Atelier opérationnel visible par défaut : le repli est réservé aux détails
    // et ne doit jamais dissimuler les gestes attendus au Golden M01.
    secondary.open = true;
    secondary.appendChild(text(doc, 'summary', '', 'Ateliers physiques · COMBOX et expéditions'));
    [...rootNode.children].slice(secondaryStart).forEach(node => secondary.appendChild(node));
    rootNode.appendChild(secondary);
  }

  function createViewTabs(doc, activeView, onSelect, views = WORKSPACE_VIEWS) {
    const bar = doc.createElement('div');
    bar.className = 'kmc-workspace-tabs';
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('data-workspace-views', '');
    views.forEach(item => {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = `kmc-workspace-tab${item.id === activeView ? ' is-active' : ''}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', item.id === activeView ? 'true' : 'false');
      button.setAttribute('data-workspace-view', item.id);
      button.textContent = item.label;
      button.addEventListener('click', () => onSelect(item.id));
      bar.appendChild(button);
    });
    return bar;
  }

  // Côté Relais, une opération à la fois : les autres files restent dans le DOM,
  // mais sont masquées (et inaccessibles au clavier) jusqu'à sélection explicite.
  // Aucune requête ou mutation métier n'est déclenchée par cet aiguillage.
  const RELAY_OPERATION_KEYS=Object.freeze(['shipments','cash','receive','collect','pending','history']);
  const isShipmentReceivable=shipment=>Boolean(shipment?.receivable && (shipment.boxes||[]).some(
    box=>(box.orders||[]).some(order=>(order.items||[]).some(item=>item.received===null))
  ));
  function showRelayOperation(rootNode, key) {
    if(!RELAY_OPERATION_KEYS.includes(key))return;
    for(const candidate of RELAY_OPERATION_KEYS) {
      const section=rootNode.querySelector('#relay-execution-'+candidate);
      if(section) {
        section.hidden=candidate!==key;
        section.setAttribute('data-relay-operation-visible',String(candidate===key));
      }
      const link=rootNode.querySelector('[data-relay-execution-jump="'+candidate+'"]');
      if(link) {
        if(candidate===key)link.setAttribute('aria-current','true');
        else link.removeAttribute('aria-current');
      }
    }
    rootNode.setAttribute('data-relay-active-operation',key);
    // Guidage compact dérivé de la file déjà active, sans seconde logique métier.
    const activeLink=rootNode.querySelector('[data-relay-execution-jump="'+key+'"]');
    const title=rootNode.querySelector('[data-relay-next-title]');
    const detail=rootNode.querySelector('[data-relay-next-detail]');
    if(activeLink&&title&&detail) {
      const label=activeLink.querySelector('strong')?.textContent||'File sélectionnée';
      const pending=activeLink.getAttribute('data-relay-item-count');
      title.textContent='À faire maintenant · '+label;
      detail.textContent=pending==null?'Consulter les arrivages de ce marché.':
        Number(pending)>0?pending+' dossier(s) dans cette file à examiner.':
          'Aucun dossier en attente dans cette file.';
    }
  }

  // V1 SAV — une demande rattachée au VRAI article remis, sans réception
  // physique implicite ni opération financière. Les décisions restent dans
  // les litiges / autorités Komerce ; ce formulaire sert uniquement à signaler.
  function renderRelayReturnRequests(rootNode, ui, doc, context) {
    const slot = createSection(rootNode, ui, 'Retours & SAV',
      'Cherchez la commande. Si le client a l’article avec lui, tout se fait en une fois.');
    slot.setAttribute('data-relay-return-requests', '');

    const searchForm = doc.createElement('form');
    searchForm.setAttribute('data-relay-return-lookup', '');
    searchForm.className = 'kmc-workspace-section-actions';
    const reference = doc.createElement('input');
    reference.type = 'text';
    reference.required = true;
    reference.maxLength = 80;
    reference.placeholder = 'Référence commande';
    reference.setAttribute('aria-label', 'Référence de commande');
    reference.setAttribute('data-relay-return-reference', '');
    searchForm.appendChild(reference);
    const lookup = text(doc, 'button', 'kmc-workspace-action', 'Rechercher');
    // KOMERCE_SAV_EMBEDDED_LOOKUP: V44 is sandboxed without native form submission.
    const embeddedLookup = context.embedded === true;
    lookup.type = embeddedLookup ? 'button' : 'submit';
    lookup.setAttribute('data-relay-return-search', '');
    searchForm.appendChild(lookup);
    slot.appendChild(searchForm);

    const selection = doc.createElement('form');
    selection.setAttribute('data-relay-return-create', '');
    selection.className = 'kmc-workspace-inventory-list';
    selection.hidden = true;
    const product = doc.createElement('select');
    product.required = true;
    product.setAttribute('aria-label', 'Article réellement remis au client');
    product.setAttribute('data-relay-return-product', '');
    const qty = doc.createElement('input');
    qty.type = 'number';
    qty.min = '1';
    qty.value = '1';
    qty.required = true;
    qty.setAttribute('aria-label', 'Quantité concernée');
    const reason = doc.createElement('select');
    reason.required = true;
    reason.setAttribute('aria-label', 'Motif de retour');
    for (const [value, label] of [
      ['defective', 'Produit défectueux'],
      ['damaged', 'Produit cassé'],
      ['wrong_item', 'Mauvais article'],
      ['not_as_described', 'Non conforme'],
      ['other', 'Autre motif'],
    ]) {
      const option = text(doc, 'option', '', label);
      option.value = value;
      reason.appendChild(option);
    }
    const note = doc.createElement('textarea');
    note.maxLength = 500;
    note.rows = 2;
    note.placeholder = 'Ce que le client dit, ce que vous voyez';
    note.setAttribute('aria-label', 'Commentaire SAV');
    const CONDITIONS = [['sealed', 'Emballage fermé'], ['opened', 'Emballage ouvert'], ['damaged', 'Produit ou emballage abîmé'], ['unknown', 'À examiner']];
    const conditionSelect = label => { const control = doc.createElement('select'); control.required = true; control.setAttribute('aria-label', label); for (const [value, name] of [['', 'Choisir'], ...CONDITIONS]) { const option = text(doc, 'option', '', name); option.value = value; control.appendChild(option); } return control; };
    /** Le constat se compose de ce que l'agent a choisi ; il n'a plus à l'écrire une seconde fois. */
    const finding = (condition, more) => ['Article repris au comptoir', CONDITIONS.find(([value]) => value === condition)?.[1], more].filter(Boolean).join(' · ').slice(0, 1000);
    const state = conditionSelect('État de l’article');
    state.setAttribute('data-relay-return-state', '');
    const take = text(doc, 'button', 'kmc-workspace-action', 'J’ai repris l’article');
    take.type = 'button'; take.setAttribute('data-relay-return-take', '');
    const create = text(doc, 'button', 'kmc-workspace-action is-secondary', 'Le client ne l’a pas avec lui');
    // KOMERCE_SAV_EMBEDDED_WRITES: explicit gestures in sandbox, native validity preserved.
    create.type = embeddedLookup ? 'button' : 'submit';
    create.setAttribute('data-relay-return-submit', '');
    for (const [caption, control] of [
      ['Article', product], ['Quantité', qty], ['Pourquoi', reason], ['État', state], ['Remarque (facultatif)', note],
    ]) {
      const label = text(doc, 'label', 'kmc-workspace-note', caption);
      label.appendChild(control);
      selection.appendChild(label);
    }
    selection.appendChild(take);
    selection.appendChild(create);
    const remark = text(doc, 'button', 'kmc-workspace-action is-secondary',
      'Simple remarque, sans retour');
    remark.type = 'button';
    remark.setAttribute('data-relay-quality-remark', '');
    selection.appendChild(remark);
    slot.appendChild(selection);
    const result = text(doc, 'p', 'kmc-workspace-note', '');
    result.setAttribute('role', 'status');
    result.setAttribute('data-relay-return-feedback', '');
    slot.appendChild(result);

    const list = doc.createElement('div');
    list.setAttribute('data-relay-return-list', '');
    slot.appendChild(list);

    // Physical attestation is a separate gesture from opening the SAV dossier.
    // A letter groups many parcels; the immutable receipt id identifies the unit.
    const intake = doc.createElement('form');
    intake.className = 'kmc-workspace-inventory-list';
    intake.setAttribute('data-relay-return-intake', '');
    intake.hidden = true;
    const intakeTitle = text(doc, 'h3', '', 'Article rapporté plus tard');
    intake.appendChild(intakeTitle);
    const intakeRequest = doc.createElement('select');
    intakeRequest.required = true;
    intakeRequest.setAttribute('aria-label', 'Dossier SAV à reprendre');
    intakeRequest.setAttribute('data-relay-intake-request', '');
    const intakeCondition = conditionSelect('État physique constaté');
    const intakeZone = doc.createElement('input');
    intakeZone.type = 'text';
    intakeZone.maxLength = 1;
    intakeZone.placeholder = 'A (facultatif)';
    intakeZone.setAttribute('aria-label', 'Lettre de zone facultative');
    const intakeNote = doc.createElement('textarea');
    intakeNote.maxLength = 1000;
    intakeNote.rows = 2;
    intakeNote.placeholder = 'Ce que vous voyez';
    intakeNote.setAttribute('aria-label', 'Constat physique de reprise');
    for (const [caption, control] of [
      ['Dossier', intakeRequest], ['État constaté', intakeCondition],
      ['Zone (facultatif)', intakeZone], ['Remarque (facultatif)', intakeNote],
    ]) {
      const label = text(doc, 'label', 'kmc-workspace-note', caption);
      label.appendChild(control);
      intake.appendChild(label);
    }
    const intakeSubmit = text(doc, 'button', 'kmc-workspace-action', 'J’ai repris l’article');
    intakeSubmit.type = embeddedLookup ? 'button' : 'submit';
    intakeSubmit.setAttribute('data-relay-intake-submit', '');
    intake.appendChild(intakeSubmit);
    slot.appendChild(intake);
    let order = null;
    let items = [];

    const updateQuantity = () => {
      const chosen = items.find(item => item.id === product.value);
      qty.max = String(chosen?.remaining_returnable || 1);
      qty.value = '1';
      if (qty.parentNode) qty.parentNode.hidden = qty.max === '1';
    };
    product.addEventListener('change', updateQuantity);

    async function loadRequests() {
      try {
        const data = await jsonRequest(context.fetch, '/api/relay/returns');
        list.replaceChildren();
        const rows = Array.isArray(data.requests) ? data.requests : [];
        if (!rows.length) {
          list.appendChild(text(doc, 'p', 'kmc-workspace-empty', 'Aucun dossier SAV ouvert.'));
          return;
        }
        const wrap = doc.createElement('div');
        list.appendChild(wrap);
        ui.DataTable.render(wrap, {
          columns: [
            { key:'order_reference', label:'Commande' },
            { key:'product_name', label:'Article' },
            { key:'return_quantity', label:'Quantité' },
            { key:'return_reason', label:'Motif', format: (_raw, row) =>
              ({defective:'Défectueux',damaged:'Cassé',wrong_item:'Mauvais article',not_as_described:'Non conforme',other:'Autre'})[row.return_reason] || 'Autre' },
            { key:'status', label:'Dossier', format: (_raw, row) =>
              ({open:'À examiner',processing:'En traitement',resolved:'Résolu',closed:'Clôturé'})[row.status] || row.status },
            { key:'received_at', label:'Reprise physique', format: (_raw, row) =>
              row.receipt_id ? ('Reçu · ' + row.received_quantity + ' unité(s)' +
                (row.storage_zone ? ' · zone ' + row.storage_zone : '')) : 'Non repris' },
          ],
          rows,
          emptyText: 'Aucun dossier SAV.',
        });
        // Only open/processing requests without physical evidence may be received.
        const pendingIntakes = rows.filter(row => !row.receipt_id &&
          (row.status === 'open' || row.status === 'processing'));
        intakeRequest.replaceChildren();
        for (const pending of pendingIntakes) {
          const option = text(doc, 'option', '',
            pending.order_reference + ' · ' + pending.product_name +
            ' · ' + pending.return_quantity + ' unité(s)');
          option.value = pending.id;
          option.dataset.orderReference=pending.order_reference;
          intakeRequest.appendChild(option);
        }
        intake.hidden = pendingIntakes.length === 0;
        if(!intake.hidden&&context.orderLease)context.orderLease(intake,intakeRequest.selectedOptions[0]?.dataset.orderReference,()=>[intakeSubmit]);
      } catch (error) { result.textContent = 'Liste SAV indisponible : ' + error.message; }
    }

    const runIntake = async event => {
      event.preventDefault();
      if (intakeSubmit.disabled) return;
      if (!intakeRequest.value) return;
      intakeSubmit.disabled = true;
      result.textContent = 'Enregistrement de la reprise physique…';
      try {
        await jsonRequest(context.fetch, '/api/relay/returns/intake', {
          method: 'POST', body: {
            request_id: intakeRequest.value,
            condition_code: intakeCondition.value,
            storage_zone: intakeZone.value.trim().toUpperCase() || null,
            observation: finding(intakeCondition.value, intakeNote.value.trim()),
          },
        });
        intakeNote.value = '';
        intakeZone.value = '';
        result.textContent = 'Article repris et mis de côté. La direction décide maintenant du remboursement.';
        // Après un POST réussi, ne jamais laisser confirmer une seconde fois si la relecture échoue.
        intake.hidden = true;
        await loadRequests();
      } catch (error) {
        result.textContent = error.message;
      } finally {
        intakeSubmit.disabled = false;
      }
    };
    intakeRequest.addEventListener('change',()=>context.orderLease?.(intake,intakeRequest.selectedOptions[0]?.dataset.orderReference,()=>[intakeSubmit]));
    intake.addEventListener('submit', runIntake);
    if (embeddedLookup) intakeSubmit.addEventListener('click', event => {
      if (!intakeSubmit.disabled && intake.reportValidity()) void runIntake(event);
    });

    const runLookup = async event => {
      event.preventDefault();
      if (lookup.disabled) return;
      selection.hidden = true;
      order = null;
      items = [];
      lookup.disabled = true;
      result.textContent = 'Recherche de la commande…';
      try {
        const data = await jsonRequest(context.fetch,
          '/api/relay/returns/eligible?reference=' + encodeURIComponent(reference.value.trim()));
        order = data.order;
        items = (data.items || []).filter(item => item.remaining_returnable > 0);
        product.replaceChildren();
        for (const item of items) {
          const option = text(doc, 'option', '',
            item.product_name + ' · ' + item.remaining_returnable + ' unité(s) remises disponibles');
          option.value = item.id;
          product.appendChild(option);
        }
        if (!items.length) {
          result.textContent = 'Rien à reprendre : aucun article remis, ou un retour est déjà ouvert pour cette commande.';
        } else {
          updateQuantity();
          selection.hidden = false;
          context.orderLease?.(selection,order.reference,()=>[take,create]);
          result.textContent = '';
        }
      } catch (error) { result.textContent = error.message; }
      finally { lookup.disabled = false; }
    };
    searchForm.addEventListener('submit', runLookup);
    if (embeddedLookup) {
      const activateLookup = event => {
        event.preventDefault();
        if (!lookup.disabled && reference.reportValidity()) void runLookup(event);
      };
      lookup.addEventListener('click', activateLookup);
      reference.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) activateLookup(event);
      });
    }

    remark.addEventListener('click', async () => {
      const chosen = items.find(item => item.id === product.value);
      if (!order || !chosen) return;
      if (note.value.trim().length < 5) {
        result.textContent = 'Décrivez votre remarque en quelques mots.';
        return;
      }
      remark.disabled = true;
      result.textContent = 'Envoi de la remarque au Catalogue…';
      try {
        await jsonRequest(context.fetch, '/api/relay/returns/remarks', {
          method: 'POST', body: {
            order_reference: order.reference, order_item_id: chosen.id,
            note: note.value.trim(),
          },
        });
        note.value = '';
        result.textContent = 'Remarque enregistrée sur la référence Catalogue. Aucun retour, gel ou paiement déclenché.';
      } catch (error) {
        result.textContent = error.message;
      } finally { remark.disabled = false; }
    });

    const runCreate = async (event, here = false) => {
      event.preventDefault();
      if (create.disabled || take.disabled) return;
      const chosen = items.find(item => item.id === product.value);
      if (!order || !chosen) return;
      const count = Number(qty.value);
      if (!Number.isSafeInteger(count) || count < 1 || count > chosen.remaining_returnable) {
        result.textContent = 'Quantité supérieure aux articles remis disponibles.';
        return;
      }
      if (reason.value === 'other' && note.value.trim().length < 3) {
        result.textContent = 'Précisez le motif du retour.';
        return;
      }
      create.disabled = take.disabled = true;
      result.textContent = 'Enregistrement…';
      try {
        const opened = await jsonRequest(context.fetch, '/api/relay/returns', {
          method: 'POST', body: {
            order_reference: order.reference, order_item_id: chosen.id,
            quantity: count, reason: reason.value, note: note.value.trim(),
          },
        });
        selection.hidden = true;
        order = null;
        items = [];
        result.textContent = 'Retour enregistré. Reprenez l’article quand le client le rapporte.';
        await loadRequests();
        if (!here) return;
        // L'article est là : la reprise suit. Si elle échoue, le dossier reste ouvert juste en dessous.
        intakeRequest.value = String(opened.request?.id || opened.id || '');
        if (!intakeRequest.value) return;
        intakeCondition.value = state.value; intakeNote.value = note.value; note.value = '';
        await runIntake(event);
      } catch (error) { result.textContent = error.message; }
      finally { create.disabled = take.disabled = false; }
    };
    selection.addEventListener('submit', runCreate);
    if (embeddedLookup) create.addEventListener('click', event => {
      if (create.disabled) return;
      // L'article n'est pas là : son état n'a pas à être dit.
      state.required = false; const ready = selection.reportValidity(); state.required = true;
      if (ready) void runCreate(event);
    });
    take.addEventListener('click', event => { if (!take.disabled && selection.reportValidity()) void runCreate(event, true); });

    loadRequests().catch(() => {});
  }

  // Jalons par commande : le navigateur ne calcule aucune complétude métier.
  // La sélection d'une PO partagée ne doit pas choisir arbitrairement un client.
  function renderHubJourney(host, doc, context, selection) {
    if (!host) return;
    host.replaceChildren();
    const journeys=context.dossier?.hub_journeys;
    if (!Array.isArray(journeys) || !journeys.length) return;
    const dossier=context.dossier;
    const fromUrl=()=>{
      const value=new URLSearchParams(String(globalThis.location?.search||'')).get('sel')||'';
      const i=value.indexOf(':');return i>0?{type:value.slice(0,i),id:value.slice(i+1)}:null;
    };
    const sel=selection || context.cockpitState?.sel || fromUrl();
    let ids=[];
    if(sel?.type==='order')ids=[sel.id];
    if(sel?.type==='po')ids=(dossier.purchase_orders||[]).find(p=>p.id===sel.id)?.order_ids||
      (dossier.purchase_orders||[]).find(p=>p.id===sel.id)?.lines?.map(l=>l.order_id)||[];
    if(sel?.type==='box')ids=(dossier.boxes||[]).find(b=>b.unit_id===sel.id)?.contents?.map(c=>c.order_id)||[];
    if(sel?.type==='need'){
      for(const batch of dossier.cockpit?.need_batches||[]) for(const group of batch.groups||[])
        if(group.key===sel.id)ids.push(...(group.lines||[]).map(l=>l.order_id));
      if(!ids.length&&String(sel.id).startsWith('src:'))ids=[sel.id.split(':')[1]];
    }
    const candidates=journeys.filter(j=>ids.includes(j.id));
    if(!candidates.length){
      host.appendChild(text(doc,'p','kmc-workspace-note','Sélectionnez un dossier pour afficher ses jalons métier.'));
      return;
    }
    if(candidates.length>1){
      const picker=doc.createElement('select');picker.setAttribute('aria-label','Commande dont afficher les jalons');
      picker.appendChild(Object.assign(doc.createElement('option'),{value:'',textContent:'Choisir une commande liée'}));
      candidates.forEach(j=>picker.appendChild(Object.assign(doc.createElement('option'),{value:j.id,textContent:j.reference})));
      picker.value=candidates.some(j=>j.id===context.journeyOrderId)?context.journeyOrderId:'';
      picker.addEventListener('change',()=>{context.journeyOrderId=picker.value;renderHubJourney(host,doc,context,sel);});
      host.appendChild(picker);
    }
    const j=candidates.length===1?candidates[0]:candidates.find(x=>x.id===context.journeyOrderId);
    if(!j)return;
    const steps=[['po','1 · Achats'],['supplier','2 · Fournisseur'],['reception','3 · Réception'],
      ['labels','4 · QR articles'],['cartons','5 · Tri / COMBOX'],['departure','6 · Départ']];
    const order=(dossier.orders||[]).find(x=>x.id===j.id);
    const pos=(dossier.purchase_orders||[]).filter(p=>(p.lines||[]).some(l=>l.order_id===j.id));
    const go=(key)=>{
      context.journeyOrderId=j.id;
      let target={type:'order',id:j.id};
      if((key==='supplier'||key==='reception')&&pos.length===1)target={type:'po',id:pos[0].id};
      if(!context.cockpitState)context.cockpitState={sel:null,form:null,todoAll:false,picked:new Set()};
      Object.assign(context.cockpitState,{sel:target,form:null,selectionInitialized:true});
      const win=doc.defaultView;
      if(win?.history?.replaceState&&win.location.pathname==='/admin/hub-live'){
        const u=new win.URL(win.location.href);u.searchParams.set('sel',target.type+':'+target.id);
        u.searchParams.set('atelier',key==='po'||key==='supplier'?'purchasing':key==='cartons'?'boxes':key==='departure'?'shipments':key);
        win.history.replaceState(win.history.state,'',u.pathname+u.search+u.hash);
      }
      context.view=key==='reception'?'reception':'supply';
      context.renderCurrent();
      let anchor=null;
      if(key==='reception'){
        anchor=Array.from(context.root.querySelectorAll('[data-receive-po]')).find(n=>pos.some(p=>p.id===n.getAttribute('data-receive-po')));
      }else if(key==='labels')anchor=context.root.querySelector('[data-hub-label-printing]');
      else if(key==='cartons')anchor=context.root.querySelector('[data-supply-box-create]');
      else if(key==='departure')anchor=context.root.querySelector('[data-supply-shipment-bar]');
      anchor?.scrollIntoView?.({block:'start',behavior:'auto'});
    };
    host.appendChild(text(doc,'strong','kmc-hub-journey-title',j.reference+' · Parcours Hub'));
    if(order){
      const route=text(doc,'p','kmc-workspace-note',context.marketCode+' · Relais '+(order.relay_code||order.relay_name||'à vérifier')+
        (order.delivery_wave?' · Vague '+order.delivery_wave.code+(order.delivery_wave.closed?' (clôturée)':' (ouverte)'):' · Aucune vague attribuée'));
      route.setAttribute('data-hub-journey-destination','');host.appendChild(route);
    }
    const list=doc.createElement('div');list.className='kmc-hub-journey-steps';list.setAttribute('role','group');list.setAttribute('aria-label','Jalons métier');
    for(const [key,label] of steps){
      const state=j.stage_states?.[key]||'unknown';
      const done=state==='complete'||state==='locked';
      const current=!done&&(j.physical_focus||j.current_key)===key;
      const step=doc.createElement('button');step.type='button';
      step.className='kmc-hub-journey-step'+(done?' is-done':current?' is-current':'');
      step.setAttribute('data-hub-journey-step',key);step.setAttribute('data-state',state);
      if(current)step.setAttribute('aria-current','step');
      const stateLabel=done?'✓ Terminé':current?'À traiter / suivre':state==='warning'||state==='critical'?'À contrôler':state==='progress'?'En cours':state==='ready'?'Disponible':state==='waiting'?'En attente':'À venir';
      step.appendChild(text(doc,'strong','',label));step.appendChild(text(doc,'small','',stateLabel));
      if(key==='labels')step.appendChild(text(doc,'small','',j.stage_notes?.labels||'Preuve non renseignée'));
      step.title=j.stage_notes?.[key]||stateLabel;
      // Une étape terminée reste consultable dans le Kanban, pas réexécutable ici.
      step.disabled=done||(!current&&!['ready','progress','warning','critical'].includes(state))||isHubReadOnly(context);
      step.addEventListener('click',()=>go(key));list.appendChild(step);
    }
    host.appendChild(list);
    host.appendChild(text(doc,'p','kmc-workspace-note',j.current_status+' · '+(j.current_expected||j.next_action||'')));
    // Réimpression reste accessible même si les identités sont déjà émises.
    if(!isHubReadOnly(context)&&order&&['ready','progress','warning','complete','locked'].includes(j.stage_states?.cartons)){
      const labelButton=doc.createElement('button');labelButton.type='button';
      labelButton.className='kmc-workspace-tab';labelButton.setAttribute('data-hub-journey-labels','');
      labelButton.textContent='Archives et réimpression QR';labelButton.addEventListener('click',()=>{context.view='labels';context.renderCurrent();});host.appendChild(labelButton);
    }
  }

  // Adaptateur V8 : même formulaire et même writer d'arbitrage, hors cockpit.
  async function mountVarianceActions(host,{document:doc,fetch:fetchFn,user,marketCode,poId,onChange}={}){
    if(!['admin','agent_hub'].includes(user?.role)||!poId||! /^[A-Z]{2}$/.test(marketCode||''))throw Error('Accès arbitrage Hub requis');
    let loading=false;
    const reload=async()=>{
      loading=true;
      try{
        const dossier=await jsonRequest(fetchFn,endpointFor(marketCode,'supply'));
        await renderDirectionVariance(host,doc,{mode:'execution',fetch:fetchFn,user,marketCode,dossier,poId,
          onVarianceChange:async()=>{await reload();await onChange?.();}});
      }finally{loading=false;}
    };
    await reload();
    return {reload,busy:()=>loading||Boolean(host.querySelector?.('button[type="submit"]:disabled'))};
  }

  async function renderDirectionVariance(host,doc,context){
    host.replaceChildren();
    const title=text(doc,'h2','','Arbitrage d’écart fournisseur');host.appendChild(title);
    const status=text(doc,'p','kmc-workspace-note','Vérification de la PO et des droits…');host.appendChild(status);
    const params=new URLSearchParams(String(doc.defaultView.location.search||''));
    const selected=params.get('sel')||'';
    const id=context.poId||(selected.startsWith('po:')?selected.slice(3):'');
    if(isHubReadOnly(context)||!['admin','agent_hub'].includes(context.user?.role)){
      status.textContent='Accès en lecture seule : aucune décision autorisée.';return;
    }
    if(!context.dossier?.purchase_orders?.some(po=>po.id===id)){
      status.textContent='PO absente du marché sélectionné.';return;
    }
    try{
      const data=await jsonRequest(context.fetch,'/api/hub/administration');
      const po=(data.purchase_orders||[]).find(p=>p.id===id&&String(p.market).split(' · ').includes(context.marketCode));
      if(!po||data.scope!=='HUB_ADMINISTRATION_GLOBAL')throw Error('PO hors périmètre');
      status.textContent=po.supplier+' · PO '+id+' · '+po.market+' · '+(po.payment_evidence||'');
      const panel=doc.createElement('section');panel.setAttribute('data-hub-direction-variance','');host.appendChild(panel);
      const api=globalThis.KomerceHubContextActions;
      if(!api?.directionVariance)throw Error('Module de décision indisponible');
      api.directionVariance(panel,{doc,fetch:context.fetch,user:context.user,po,grants:data.viewer_grants,
        refresh:context.onVarianceChange||(()=>renderDirectionVariance(host,doc,context))});
      if(!panel.children.length)panel.appendChild(text(doc,'p','kmc-workspace-note','Aucun arbitrage disponible pour cette PO.'));
    }catch(err){status.textContent='Arbitrage indisponible : '+err.message;}
  }

  function renderPayload(rootNode, ui, doc, payload, context) {
    rootNode.className = 'kmc-operations-workspace';
    rootNode.setAttribute('data-workspace-kind', 'hub-relay');
    rootNode.setAttribute('data-workspace-mode', context.mode);
    rootNode.setAttribute('data-relay-counter',context.focusOnly?'true':'false');
    rootNode.replaceChildren();
    const header=createHeader(doc,payload,context.mode);
    if(context.mode==='relay-execution') {
      // Le rail métier fournit déjà l'accès Flux Relais : pas de deuxième lien identique.
      header.querySelector('.kmc-workspace-nav')?.remove();
    }
    if(context.focusOnly) {
      header.querySelector('.kmc-workspace-kicker').textContent='RELAIS · COMPTOIR';
      header.querySelector('.kmc-workspace-title').textContent='Remises client';
      header.querySelector('.kmc-workspace-subtitle').textContent=
        context.marketCode+' · Identifier le bon colis, vérifier les conditions de retrait, attester la remise.';
    }
    rootNode.appendChild(header);
    // V42 : un seul en-tête de parcours à six étapes (primitive partagée), phase selon le poste ouvert.
    if(globalThis.KomerceHubPhaseHeader&&!context.decisionOnly&&!context.focusOnly&&(context.mode==='execution'||context.mode==='relay-execution')){
      const active=context.mode==='relay-execution'?'relay_receipt':context.view==='labels'?'packing':'hub_receipt';
      rootNode.appendChild(globalThis.KomerceHubPhaseHeader.render(doc,{active,compact:true,previousDone:false}));
    }
    if(context.decisionOnly){
      header.querySelector('.kmc-workspace-kicker').textContent='DIRECTION HUB · DÉCISIONS';
      header.querySelector('.kmc-workspace-title').textContent='Direction Hub · Décisions PO';
      header.querySelector('.kmc-workspace-subtitle').textContent=context.marketCode+' · Engagement et autorisation de paiement, sur justificatif.';
      const back=header.querySelector('.kmc-workspace-nav-link');back.textContent='← Direction Hub';back.href='/admin/hub?branch=direction';
      rootNode.setAttribute('data-hub-decision-workspace','');
      if(context.decisionKind==='variance'){
        const host=doc.createElement('section');rootNode.appendChild(host);renderDirectionVariance(host,doc,context);return;
      }
      renderSupplySection(rootNode,ui,doc,context);return;
    }
    if(context.mode==='execution'){
      const journey=doc.createElement('section');journey.className='kmc-hub-journey';
      journey.setAttribute('data-hub-journey','');rootNode.appendChild(journey);
      context.renderJourney=sel=>renderHubJourney(journey,doc,context,sel);
      context.renderJourney();
    }
    if(context.mode==='relay-execution') {
      const nav=doc.createElement('nav');
      nav.className='kmc-relay-main-nav';
      nav.setAttribute('aria-label','Espaces de travail du relais');
      const activeRelayTab=context.focusOnly?'Remises':context.view==='returns'?'Incidents & SAV':'Flux Relais';
      const links=[
        ['Flux Relais','/admin/relais-live'+(context.marketCode?'?market='+encodeURIComponent(context.marketCode):''),activeRelayTab==='Flux Relais'],
        ['Remises','/admin/relais-live?view=remises&market='+encodeURIComponent(context.marketCode),activeRelayTab==='Remises'],
        ['Incidents & SAV','/admin/relais-live?view=incidents&market='+encodeURIComponent(context.marketCode),activeRelayTab==='Incidents & SAV'],
        ['Historique','/admin/relais-live?view=orders&list=collected&market='+encodeURIComponent(context.marketCode),false],
      ];
      for(const [title,href,active] of links) {
        const link=text(doc,'a','kmc-relay-main-tab',title);
        link.href=href;
        if(active)link.setAttribute('aria-current','page');
        nav.appendChild(link);
      }
      rootNode.appendChild(nav);
    }

    // En Hub Live le dossier porte déjà les quatre indicateurs de sa projection
    // serveur. Ne pas répéter les métriques Relais ni repousser la file sous le pli.
    if (context.mode !== 'execution' && context.mode !== 'relay-execution') {
      const metrics = doc.createElement('section');
      metrics.className = 'kmc-workspace-metrics';
      rootNode.appendChild(metrics);
      ui.MetricStrip.render(metrics, { items: context.mode==='relay-execution' ? metricItems(payload.summary).filter(x=>['cash','receive','collect'].includes(x.key)) : metricItems(payload.summary) });
    }

    // UX-07 : une vue = une question. Un seul groupe de sections à la fois.
    // Mode « execution » (Hub live) : uniquement les actions Hub ; les actions Relais restent hors de cette surface.
    const views = context.mode === 'relay-execution' ? RELAY_LIVE_TABS
      : context.mode === 'execution' ? EXECUTION_VIEWS : WORKSPACE_VIEWS;
    const view = views.some(item => item.id === context.view) ? context.view : views[0].id;
    if(!context.focusOnly)rootNode.appendChild(createViewTabs(doc, view, nextView => {
      context.view = nextView;
      renderPayload(rootNode, ui, doc, payload, context);
    }, views));

    if (context.mode==='relay-execution' && view==='relay' && !context.focusOnly) {
      const relay=payload.queues?.relay||{};
      const allShipments=context.relayShipments?.shipments;
      const pending=Array.isArray(allShipments)?allShipments.filter(isShipmentReceivable).length:null;
      const choices=[
        {key:'shipments',label:'Réception & tri',count:pending},
        {key:'receive',label:'Réception locale',count:(relay.local_receipt_pending||[]).length+(relay.to_receive||[]).filter(x=>x.local_receivable===true).length},
        {key:'cash',label:'Encaisser',count:(relay.cash_pending||[]).length},
        {key:'collect',label:'À remettre',count:(relay.to_collect||[]).length},
        {key:'pending',label:'En attente',count:globalThis.KomerceRelaySpaces?globalThis.KomerceRelaySpaces.pendingRows(context.relayShipments).length:null},
        {key:'history',label:'Historique',count:null},
      ];
      if(!RELAY_OPERATION_KEYS.includes(context.activeRelayQueue)) {
        context.activeRelayQueue=RELAY_OPERATION_KEYS.includes(context.initialFocus)?context.initialFocus:
          (pending>0?'shipments':relay.to_collect?.length?'collect':
          relay.cash_pending?.length?'cash':
          relay.local_receipt_pending?.length || relay.to_receive?.some(x=>x.local_receivable===true)?'receive':'shipments');
      }
      const guide=doc.createElement('section');
      guide.className='kmc-relay-next';
      guide.setAttribute('data-relay-next', '');
      guide.setAttribute('aria-label','Prochain geste au relais');
      const nextTitle=text(doc,'strong','kmc-relay-next-title','À faire maintenant');
      nextTitle.setAttribute('data-relay-next-title','');
      guide.appendChild(nextTitle);
      const nextDetail=text(doc,'span','kmc-relay-next-detail','Choisissez une file ci-dessous.');
      nextDetail.setAttribute('data-relay-next-detail','');
      guide.appendChild(nextDetail);
      rootNode.appendChild(guide);
      const dock=doc.createElement('nav');
      dock.className='kmc-relay-execution-jumpbar';
      dock.setAttribute('aria-label','Choisir une opération du relais');
      for(const choice of choices) {
        const link=doc.createElement('a');
        link.className='kmc-relay-execution-jump';
        link.href='#relay-execution-'+choice.key;
        link.setAttribute('data-relay-execution-jump',choice.key);
        if(choice.count!==null)link.setAttribute('data-relay-item-count',String(choice.count));
        link.appendChild(text(doc,'strong','',choice.label));
        if(choice.count!==null)link.appendChild(text(doc,'b','',String(choice.count)));
        link.addEventListener('click',()=>{
          context.activeRelayQueue=choice.key;
          showRelayOperation(rootNode,choice.key);
        });
        dock.appendChild(link);
      }
      rootNode.appendChild(dock);
      // Recherche limitée au relais : filtre seulement les lignes déjà chargées (projection serveur limitée au relais de l'agent).
      const spaces=globalThis.KomerceRelaySpaces;
      if(spaces) {
        const search=doc.createElement('input');
        search.type='search';search.maxLength=80;search.placeholder='Rechercher dans ce relais';
        search.className='kmc-relay-space-search';
        search.setAttribute('aria-label','Rechercher dans ce relais');
        search.setAttribute('data-relay-search','');
        rootNode.appendChild(search);
        spaces.bindSearch(rootNode,search);
      }
    }

    if ((view === 'hub' || view === 'inventory') && isHubReadOnly(context)) renderExecuteLink(rootNode, doc, context);

    if (view === 'hub') {
    const distribution = createSection(
      rootNode,
      ui,
      'Hub · Répartition',
      'Répartit uniquement les commandes non assignées de ce marché dans les colis autorisés.'
    );
    const distributionBar = doc.createElement('div');
    distributionBar.className = 'kmc-workspace-section-actions';
    const distributeButton = makeActionButton(doc, 'Répartir ce marché', 'run-distribution');
    // L9a : « Répartir ce marché » n'est proposé que si le serveur fournit des commandes à répartir.
    if (!isHubReadOnly(context) && Array.isArray(payload.distribution && payload.distribution.unassigned) && payload.distribution.unassigned.length > 0) {
      distributionBar.appendChild(distributeButton);
      distribution.appendChild(distributionBar);
      distributeButton.addEventListener('click', () => runAction(context, distributeButton, {
        url: endpointFor(context.marketCode, 'distribution/run'),
        confirmMessage: `Lancer la répartition automatique pour ${context.marketCode} ?`,
        runningMessage: 'Répartition en cours…',
        successMessage: 'Répartition terminée.',
      }).catch(() => {}));
    }
    const distributionTable = doc.createElement('div');
    distribution.appendChild(distributionTable);
    ui.DataTable.render(distributionTable, {
      columns: [
        { key: 'reference', label: 'Commande' },
        { key: 'client_name', label: 'Client' },
        { key: 'relais_name', label: 'Relais' },
        { key: 'item_count', label: 'Articles', align: 'right' },
        { key: 'total_kmf', label: 'Montant', align: 'right', format: formatKmf },
        { key: 'action', label: 'Action', align: 'right' },
      ],
      rows: payload.distribution.unassigned,
      emptyText: 'Aucune commande à répartir.',
    });
    // Répartition d'UNE commande (même writer et mêmes droits que « Répartir ce marché »).
    if (!isHubReadOnly(context)) {
      distributionTable.querySelectorAll('tbody tr').forEach((rowNode, index) => {
        const row = payload.distribution.unassigned[index];
        const actionCell = rowNode.lastChild;
        if (!row || !actionCell) return;
        actionCell.replaceChildren();
        const button = makeActionButton(doc, 'Répartir', 'distribute-order');
        actionCell.appendChild(button);
        button.addEventListener('click', () => runAction(context, button, {
          url: endpointFor(context.marketCode, `orders/${encodeURIComponent(row.reference)}/distribute`),
          confirmMessage: `Répartir la commande ${row.reference} ?`,
          runningMessage: `${row.reference} · répartition en cours…`,
          successMessage: `${row.reference} · répartition terminée.`,
        }).catch(() => {}));
      });
    }

    renderParcelActionSection(rootNode, ui, doc, context, {
      title: 'Hub · Expédier',
      description: 'Colis en préparation prêts pour le scan d’expédition.',
      rows: payload.queues.hub.to_ship,
      hub: true,
      action: 'ship',
      actionLabel: 'Expédier',
      suffix: row => `parcels/${encodeURIComponent(row.reference)}/ship`,
      confirm: row => `Confirmer l’expédition de ${row.reference} ?`,
      empty: 'Aucun colis à expédier.',
    });
    }

    if (view === 'reception') renderReceptionSection(rootNode, ui, doc, context);
    if (view === 'supply') renderSupplySection(rootNode, ui, doc, context);
    if (view === 'labels' && context.mode==='execution') {
      const station=doc.createElement('section');
      station.setAttribute('data-hub-labels-station','');
      rootNode.appendChild(station);
      const module=globalThis.KomerceHubLabelCenter;
      if(!module)station.appendChild(text(doc,'p','kmc-workspace-empty','Poste QR indisponible : recharger la page.'));
      else module.mount({host:station,doc,marketCode:context.marketCode,fetchFn:context.fetch,
        openPreparation:()=>{context.view='supply';context.renderCurrent();
          context.root.querySelector('[data-hub-label-printing]')?.scrollIntoView?.({block:'start',behavior:'auto'});}});
    }

    if (view === 'relay') {
    context.relayCollectCount=payload.queues?.relay?.to_collect?.length||0;
    if(!context.focusOnly) {
    renderRelayShipmentsSection(rootNode, ui, doc, context);
    renderOrderActionSection(rootNode, ui, doc, context, {
      title: 'Encaisser les paiements',
      description: 'Confirmer uniquement les paiements cash réellement reçus.',
      rows: payload.queues.relay.cash_pending,
      action: 'confirm-cash',
      jumpId:'relay-execution-cash',
      actionLabel: 'Encaisser',
      suffix: row => `orders/${encodeURIComponent(row.reference)}/confirm-cash`,
      confirm: row => `Confirmer l’encaissement cash de ${row.reference} ?`,
      empty: 'Aucun paiement cash à encaisser.',
    });

    // Deux circuits de réception sous UN seul aiguillage. Une commande
    // LOCAL_STOCK directe n'est jamais assimilée à un colis expédié.
    const localReceiveLane = doc.createElement('div');
    localReceiveLane.id = 'relay-execution-receive';
    localReceiveLane.setAttribute('data-relay-local-receive-lane', '');
    rootNode.appendChild(localReceiveLane);
    renderDirectLocalReceiptSection(localReceiveLane, ui, doc, context,
      payload.queues.relay.local_receipt_pending || []);

    // Geste réservé au colis local déjà expédié par le Hub (ancien circuit).
    // Le tableau reste dans la même file de réception, sans doublon de navigation.
    renderParcelActionSection(localReceiveLane, ui, doc, context, {
      title: 'Réception locale',
      description: 'Réceptionner les colis locaux autorisés, avec preuve.',
      rows: payload.queues.relay.to_receive.filter(row => row.local_receivable === true),
      action: 'receive',
      actionLabel: 'Reçu au relais',
      suffix: row => `parcels/${encodeURIComponent(row.reference)}/receive`,
      confirm: row => `Confirmer la réception de ${row.reference} au relais ?`,
      empty: 'Aucun colis local à réceptionner.',
    });
    }

    renderPickupCodeSection(rootNode, ui, doc, context, {
      title: 'Remettre au client',
      description: 'Sans scanner : demandez le code complet au client et saisissez-le au clavier. Le serveur vérifie le code, le relais et le prochain lot avant toute remise.',
      rows: payload.queues.relay.to_collect,
      jumpId:'relay-execution-collect',
      empty: 'Aucun colis à remettre.',
    });
    if(!context.focusOnly&&context.mode==='relay-execution'&&globalThis.KomerceRelaySpaces) {
      const spaces=globalThis.KomerceRelaySpaces;
      const pendingSlot=createSection(rootNode,ui,'En attente · reliquat','Articles encore attendus au relais, en lecture seule.');
      if(pendingSlot.parentElement)pendingSlot.parentElement.id='relay-execution-pending';
      spaces.renderPending(pendingSlot,doc,context.relayShipments,context.relayShipmentsError);
      const historySlot=createSection(rootNode,ui,'Historique','Réceptions et remises passées de ce relais, en lecture seule.');
      if(historySlot.parentElement)historySlot.parentElement.id='relay-execution-history';
      spaces.renderHistory(historySlot,doc,context.relayShipments,context.marketCode);
    }
      if(context.mode==='relay-execution' && !context.focusOnly) {
        showRelayOperation(rootNode,context.activeRelayQueue);
      }
    }

    if (view === 'returns' && context.mode === 'relay-execution') renderRelayReturnRequests(rootNode, ui, doc, context);

    if (view === 'inventory') renderInventorySection(rootNode, ui, doc, payload, context);

    // Cash & dépôts : module canonique de comptabilité (mêmes routes, mêmes contrôles) hébergé dans Relais live.
    if (view === 'cash') {
      const host = doc.createElement('div');
      host.setAttribute('data-relay-cash-host', '');
      rootNode.appendChild(host);
      const cashModule = globalThis.KomerceCanonicalFinanceAccountingWorkspace;
      if (!cashModule) {
        host.appendChild(text(doc, 'p', 'kmc-workspace-note', 'Module Cash & dépôts indisponible.'));
      } else {
        cashModule.mount({
          root: host, document: doc, ui, fetch: context.fetch, user: context.user || {},
          adminContext: null, requestedMarket: context.marketCode,
          contextContract: { resolveMarketView: () => ({ marketCode: context.marketCode }) },
        }).catch(error => host.appendChild(text(doc, 'p', 'kmc-workspace-note', error.message)));
      }
    }
  }

  // L9c : le workspace Hub & Relais lit les files Hub ; les gestes Hub s'exécutent uniquement dans Hub live.
  function isHubReadOnly(context) {
    return context.mode !== 'execution';
  }

  function renderExecuteLink(rootNode, doc, context) {
    const bar = doc.createElement('p');
    bar.className = 'kmc-workspace-muted kmc-workspace-execute-link';
    const link = doc.createElement('a');
    link.href = `/admin/hub-live?view=execute&market=${encodeURIComponent(context.marketCode)}`;
    link.textContent = 'Exécuter dans Hub live';
    link.setAttribute('data-action', 'open-hub-live');
    bar.appendChild(link);
    rootNode.appendChild(bar);
  }

  function renderOrderActionSection(rootNode, ui, doc, context, config) {
    const slot = createSection(rootNode, ui, config.title, config.description);
    if (config.jumpId && slot.parentElement) slot.parentElement.id=config.jumpId;
    renderActionRows(slot, doc, context, config, 'order');
  }

  // Attestation réelle au relais : le statut d'une commande n'est jamais une
  // preuve physique. L'agent coche explicitement la possession et ajoute une
  // référence/observation ; le serveur conserve la preuve canonique dans scans.
  function renderDirectLocalReceiptSection(rootNode, ui, doc, context, rows) {
    const slot = createSection(rootNode, ui, 'Relais · Réception locale directe',
      'Commande payée avec articles en stock local : réception physique au relais, sans Hub ni expédition fictive.');
    slot.setAttribute('data-relay-direct-local-receipts', '');
    if (!rows.length) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Aucune commande locale en attente de réception physique.'));
      return;
    }
    rows.forEach(row => {
      // Seul l'identifiant serveur est utilisé ; le marché client n'est jamais
      // une source d'autorité pour cette mutation.
      if (!/^[0-9a-f]{8}-[0-9a-f-]{27,36}$/i.test(String(row.id || ''))) return;
      const card = doc.createElement('div');
      card.className = 'kmc-workspace-manual-reason';
      card.setAttribute('data-relay-local-order', row.reference);
      const heading = text(doc, 'strong', 'kmc-workspace-ref-text', row.reference);
      const meta = text(doc, 'span', 'kmc-workspace-muted',
        [row.client_name, row.relais_name, 'Articles ' + (row.item_count || '—')].filter(Boolean).join(' · '));
      const label = doc.createElement('label');
      const received = doc.createElement('input');
      received.type = 'checkbox';
      received.setAttribute('data-local-physical-proof', '');
      label.append(received, doc.createTextNode(' Articles physiquement reçus et contrôlés'));
      const note = doc.createElement('input');
      note.type = 'text';
      note.maxLength = 500;
      note.placeholder = 'Référence ou observation de réception (obligatoire)';
      note.setAttribute('aria-label', 'Référence ou observation de réception pour ' + row.reference);
      note.setAttribute('data-local-receipt-note', '');
      const button = makeActionButton(doc, 'Attester la réception', 'local-relay-receipt');
      button.addEventListener('click', () => {
        if (button.disabled) return;
        if (!received.checked || !note.value.trim()) {
          setFeedback(context.root, 'Confirmez la réception physique et renseignez une référence ou observation.', 'critical');
          return;
        }
        runAction(context, button, {
          url: '/api/orders/' + encodeURIComponent(row.id) + '/local-relay-receipt',
          body: { physical_received: true, note: note.value.trim() },
          confirmMessage: 'Attester la réception physique de ' + row.reference + ' dans ce relais ?',
          runningMessage: row.reference + ' · réception en cours…',
          successMessage: row.reference + ' · réception physique attestée. Colis disponible au relais.',
        }).catch(() => {});
      });
      card.append(heading, meta, label, note, button);
      slot.appendChild(card);
    });
  }

  // Mode dégradé : la confirmation depuis l'interface remplace le scan matériel ; le motif est obligatoire et tracé.
  const MANUAL_REASONS = Object.freeze([
    ['manual_entry', 'Saisie manuelle volontaire'],
    ['scanner_unavailable', 'Scanner indisponible'], ['label_unreadable', 'Étiquette illisible'],
    ['offline', 'Hors ligne'], ['other', 'Autre (précisez)'],
  ]);

  function manualReasonControls(doc) {
    const wrap = doc.createElement('div');
    wrap.className = 'kmc-workspace-manual-reason';
    wrap.setAttribute('data-manual-confirmation', '');
    const select = doc.createElement('select');
    select.setAttribute('aria-label', 'Motif de la confirmation sans scan');
    select.setAttribute('data-manual-reason', '');
    MANUAL_REASONS.forEach(([value, label]) => select.appendChild(Object.assign(doc.createElement('option'), { value, textContent: label })));
    const note = doc.createElement('input');
    note.type = 'text'; note.maxLength = 500; note.placeholder = 'Précision (obligatoire si « Autre »)';
    note.setAttribute('aria-label', 'Précision du motif'); note.setAttribute('data-manual-note', '');
    wrap.appendChild(text(doc, 'span', 'kmc-workspace-muted', 'Confirmation sans scan · motif : '));
    wrap.appendChild(select); wrap.appendChild(note);
    return { wrap, body: () => ({ reason: select.value, ...(note.value.trim() ? { note: note.value.trim() } : {}) }) };
  }

  function renderParcelActionSection(rootNode, ui, doc, context, config) {
    const slot = createSection(rootNode, ui, config.title, config.description);
    if (config.jumpId && slot.parentElement) slot.parentElement.id=config.jumpId;
    const manual = manualReasonControls(doc);
    if ((config.rows||[]).length) slot.appendChild(manual.wrap);
    renderActionRows(slot, doc, context, Object.assign({}, config, { manualBody: manual.body }), 'parcel');
  }

  /**
   * Retrait sans scanner : le code fourni par le destinataire est saisi au
   * clavier dans le même guichet que la file d'attente. Le writer de retrait
   * canonique vérifie le secret complet, les droits inter-relais et le statut
   * dans une seule transaction ; aucun scan logistique customer_collected.
   * Ne pas prétendre que le bouton d'une ligne choisit un colis : un code
   * retire le prochain lot AVAILABLE de la commande correspondante.
   */
  function renderPickupCodeSection(rootNode, ui, doc, context, config) {
    const slot = createSection(rootNode, ui, config.title, config.description);
    if (config.jumpId && slot.parentElement) slot.parentElement.id = config.jumpId;
    renderActionTable(slot, {
      rows: config.rows,
      emptyText: config.empty,
      columns: actionColumns({ referenceKind: 'parcel' }).slice(0, -1),
    });
    if (!(config.rows || []).length) return;

    // V35 R3 : session de retrait (QR ou code client, scan article par article, confirmation globale). Le code manuel ci-dessous reste le repli.
    const pickupSession = globalThis.KomerceRelayPickupSession;
    if (pickupSession && context.mode === 'relay-execution' && context.user?.role === 'agent_relais') {
      pickupSession.mount(slot, { document: doc, fetch: context.fetch, jsonRequest });
    }

    const zone = doc.createElement('div');
    zone.className = 'kmc-workspace-manual-pickup';
    zone.setAttribute('data-manual-pickup-code', '');
    const label = doc.createElement('label');
    label.textContent = 'Code de retrait communiqué par le client';
    const input = doc.createElement('input');
    input.type = 'password'; // Secret client masqué à l'écran, même en saisie clavier.
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 16;
    input.placeholder = 'Code complet (8 caractères)';
    input.setAttribute('aria-label', 'Code de retrait client complet');
    input.setAttribute('data-pickup-code-input', '');
    label.appendChild(input);
    const button = makeActionButton(doc, 'Vérifier et remettre', 'confirm-pickup-code');
    button.type = 'button';
    button.setAttribute('data-pickup-code-confirm', '');
    const note = text(doc, 'p', 'kmc-workspace-muted',
      'Sans code : ne confirmez pas la remise. Utilisez uniquement la procédure nominative exceptionnelle autorisée. La saisie manuelle ne remplace pas la vérification du destinataire.');
    zone.appendChild(label);
    zone.appendChild(button);
    zone.appendChild(note);
    slot.appendChild(zone);

    const submit = async () => {
      // Le guichet sans sélection de commande exige impérativement le code
      // complet ; ni les 4 derniers caractères ni une référence colis
      // visible dans la file ne prouvent l'autorisation de retrait.
      const code = String(input.value || '').toUpperCase().replace(/[\s-]/g, '');
      if (!/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(code)) {
        setFeedback(context.root, 'Code complet de 8 caractères requis pour la remise.', 'critical');
        return;
      }
      await runAction(context, button, {
        url: '/api/scans/collect',
        body: { pickup_code: code },
        confirmMessage: 'Le client est présent, le code de retrait est complet et vous allez remettre le prochain lot disponible de sa commande. Confirmer ?',
        runningMessage: 'Vérification du code et enregistrement du retrait…',
        onSuccess: () => { input.value = ''; },
        successMessage: result => 'Remise vérifiée par code · ' +
          String(result.parcel_reference || result.reference || result.order_ref || 'lot confirmé') +
          (result.partial ? ' · autres lots à retirer' : ' · commande terminée'),
      });
    };
    button.addEventListener('click', () => { submit().catch(() => {}); });
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); button.click(); }
    });
  }

  function renderActionRows(slot, doc, context, config, kind) {
    renderActionTable(slot, {
      rows: config.rows,
      emptyText: config.empty,
      columns: actionColumns({ referenceKind: kind }),
    });
    slot.querySelectorAll('tbody tr').forEach((rowNode, index) => {
      const row = config.rows[index];
      const actionCell = rowNode.lastChild;
      actionCell.replaceChildren();
      if (config.hub && isHubReadOnly(context)) return;
      const button = makeActionButton(doc, config.actionLabel, config.action);
      actionCell.appendChild(button);
      button.addEventListener('click', () => runAction(context, button, {
        url: endpointFor(context.marketCode, config.suffix(row)),
        ...(config.manualBody ? { body: config.manualBody() } : {}),
        confirmMessage: config.confirm(row),
        runningMessage: `${row.reference} · action en cours…`,
        successMessage: `${row.reference} · action appliquée.`,
      }).catch(() => {}));
    });
  }

  // Relais live — contenu réellement expédié, déroulable Expédition → COMBOX → commandes → articles.
  // Le reçu n'est jamais prérempli : il n'existe que par attestation du relais, article par article.
  function relayScanTarget(inputs,label,activeBoxUnitId=null) {
    if(label?.target_type!=='ARTICLE'||!label.label_id||!label.box_unit_id||!label.order_item_id)return null;
    if(activeBoxUnitId!==null&&String(label.box_unit_id)!==String(activeBoxUnitId))return null;
    const matches=inputs.filter(entry=>String(entry.boxUnitId)===String(label.box_unit_id)&&String(entry.item.order_item_id)===String(label.order_item_id));
    return matches.length===1?matches[0]:null;
  }
  function renderRelayShipmentsSection(rootNode, ui, doc, context) {
    const slot = createSection(rootNode, ui, 'Arrivages importés',
      'Choisissez une expédition à réceptionner. Les expéditions sans intervention sont dans les archives ci-dessous.');
    if(slot.parentElement)slot.parentElement.id='relay-execution-shipments';
    slot.setAttribute('data-relay-shipments', '');
    const scanFirst=context.user?.role==='agent_relais'&&Boolean(globalThis.KomerceRelaySpaces);
    let activeReceipt=null;
    const receiptControllers=new Map();
    if(scanFirst) {
      globalThis.KomerceRelaySpaces.mountBoxReader(slot,{document:doc,fetch:context.fetch,jsonRequest,
        endpoint:suffix=>endpointFor(context.marketCode,suffix),
        beforeRead:()=>{
          if(activeReceipt?.hasDraft()){
            setFeedback(context.root,'Terminez ou annulez le contrôle de la KOMBOX active avant de changer de boîte.','critical');
            return false;
          }
          activeReceipt?.deactivate();activeReceipt=null;return true;
        },
        onRead:out=>{
          if(out.stage!=='local_delivery'||!out.box_reference){
            setFeedback(context.root,'KOMBOX consultée · aucune réception autorisée à cette étape.','critical');return;
          }
          const controller=receiptControllers.get(String(out.shipment_reference));
          if(!controller?.activate(out.box_reference)){
            setFeedback(context.root,'Aucun article à contrôler dans cette KOMBOX.','critical');return;
          }
          activeReceipt=controller;
        }
      });
    }
    const data = context.relayShipments;
    if (!data) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', context.relayShipmentsError || 'Expéditions indisponibles.'));
      return;
    }
    if (!data.shipments.length) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Aucune expédition en route vers ce relais.'));
      return;
    }
    const pending=data.shipments.filter(isShipmentReceivable);
    const other=data.shipments.filter(shipment=>!isShipmentReceivable(shipment));
    slot.setAttribute('data-relay-arrivals-pending',String(pending.length));
    if(!pending.length) {
      const done=doc.createElement('div');
      done.className='kmc-relay-work-done kmc-relay-arrival-empty';
      done.appendChild(text(doc,'strong','', 'Aucun arrivage à réceptionner'));
      done.appendChild(text(doc,'span','',other.length+' expédition(s) sans réception à effectuer, consultables dans l’historique.'));
      const collectCount=Number(context.relayCollectCount||0);
      if(collectCount>0) {
        const next=text(doc,'a','kmc-relay-arrival-next',collectCount+' remise(s) client en attente · Ouvrir');
        next.href='#relay-execution-collect';
        next.setAttribute('data-relay-next-operation','collect');
        next.addEventListener('click',()=>{
          context.activeRelayQueue='collect';
          showRelayOperation(rootNode,'collect');
        });
        done.appendChild(next);
      }
      slot.appendChild(done);
    } else {
      slot.appendChild(text(doc,'p','kmc-relay-work-count',
        pending.length+' expédition(s) nécessitant une réception. Ouvrez uniquement l’arrivage à contrôler.'));
    }
    const archive=doc.createElement('details');
    archive.className='kmc-relay-shipment-archive';
    archive.setAttribute('data-relay-shipment-archive','');
    archive.appendChild(text(doc,'summary','', 'Historique · '+other.length+' expédition(s)'));
    [...pending,...other].forEach(shipment => {
      const actionable=isShipmentReceivable(shipment);
      const card=doc.createElement('details');
      card.className='kmc-relay-shipment';
      card.open=actionable && pending[0]===shipment;
      card.setAttribute('data-relay-shipment',shipment.reference);
      card.setAttribute('data-relay-receivable',String(actionable));
      const summary=doc.createElement('summary');
      summary.className='kmc-relay-shipment-title';
      summary.appendChild(text(doc,'strong','kmc-relay-shipment-reference',shipment.reference));
      summary.appendChild(text(doc,'span','kmc-relay-shipment-subtitle',
        (shipment.boxes||[]).length+' COMBOX · '+
        (shipment.boxes||[]).reduce((count,box)=>count+(box.orders||[]).length,0)+' commande(s)'));
      summary.appendChild(text(doc,'span','kmc-relay-shipment-status',
        actionable?'À réceptionner':shipment.stage==='relay_received'?'Réception attestée':'Aucune réception en attente'));
      card.appendChild(summary);
      // Un premier clic historique ne déplie PAS les tableaux d’articles.
      // La traçabilité complète reste accessible par un second niveau, sur demande.
      let detailHost=card;
      if(!actionable) {
        const detailed=doc.createElement('details');
        detailed.className='kmc-relay-archive-detail';
        detailed.setAttribute('data-relay-archive-detail','');
        detailed.appendChild(text(doc,'summary','','Voir les COMBOX et leurs articles'));
        card.appendChild(detailed);
        detailHost=detailed;
      }
      const inputs = [];
      const boxNodes=new Map();
      shipment.boxes.forEach(box => {
        const boxNode = doc.createElement('div');
        boxNode.className = 'kmc-relay-box';
        boxNode.setAttribute('data-relay-box', box.reference);
        boxNodes.set(String(box.reference),boxNode);
        boxNode.appendChild(text(doc, 'h4', 'kmc-relay-box-title', 'COMBOX ' + box.reference));
        box.orders.forEach(order => {
          boxNode.appendChild(text(doc, 'div', 'kmc-workspace-muted', 'Commande ' + order.reference));
          const table = doc.createElement('table');
          table.className = 'kmc-workspace-table';
          table.innerHTML = actionable
            ? '<thead><tr><th>Article</th><th>Expédié</th><th>Manquant</th><th>Reçu</th></tr></thead>'
            : '<thead><tr><th>Article</th><th>Expédié</th><th>Reçu</th><th>Remis</th></tr></thead>';
          const tbody = doc.createElement('tbody');
          order.items.forEach(item => {
            const tr = doc.createElement('tr');
            tr.setAttribute('data-relay-item', item.order_item_id);
            const productLabel=item.product+(!actionable && Number(item.missing)>0
              ? ' · reste '+formatNumber(item.missing)+' à livrer' : '');
            const columns=actionable
              ? [productLabel,formatNumber(item.shipped),formatNumber(item.missing)]
              : [productLabel,formatNumber(item.shipped)];
            columns.forEach(value=>tr.appendChild(text(doc,'td','',value)));
            const receivedCell = doc.createElement('td');
            if (item.received !== null) {
              receivedCell.textContent = formatNumber(item.received) + (item.incident_id ? ' · incident ouvert' : '');
            } else if (shipment.receivable) {
              const counter = doc.createElement('span');
              counter.setAttribute('data-relay-received', item.order_item_id);
              counter.setAttribute('aria-live', 'polite');
              counter.textContent = '0 / ' + item.expected + ' scanné(s)';
              receivedCell.appendChild(counter);
              inputs.push({ item, counter, boxUnitId:box.unit_id });
            } else {
              receivedCell.textContent = 'Non attesté';
            }
            tr.appendChild(receivedCell);
            if(!actionable)tr.appendChild(text(doc,'td','',formatNumber(item.handed)));
            tbody.appendChild(tr);
          });
          table.appendChild(tbody);
          const wrap = doc.createElement('div');
          wrap.className = 'kmc-workspace-table-wrap';
          wrap.appendChild(table);
          boxNode.appendChild(wrap);
        });
        detailHost.appendChild(boxNode);
      });
      if (inputs.length) {
        const form = doc.createElement('form');
        form.className = 'kmc-relay-receipt-form';
        form.noValidate = true;
        const scanned = [];
        const scannedLabelIds=new Set();
        let activeBox=null,pendingScans=0,submitting=false;
        let scanChain = Promise.resolve();
        const scanLine = doc.createElement('div');
        scanLine.className = 'kmc-relay-receipt-scan';
        const scanInput = doc.createElement('input');
        scanInput.type = 'text';
        scanInput.autocomplete = 'off';
        scanInput.placeholder = 'Scanner une étiquette article (QR ou code)';
        scanInput.setAttribute('aria-label', 'Étiquette article scannée');
        scanInput.setAttribute('data-relay-scan', '');
        const scanAdd = makeActionButton(doc, 'Ajouter', 'relay-shipment-scan');
        scanAdd.type = 'button';
        const scanList = doc.createElement('ul');
        scanList.className = 'kmc-relay-receipt-scanned';
        scanList.setAttribute('data-relay-scanned', '');
        scanLine.appendChild(scanInput);
        scanLine.appendChild(scanAdd);
        form.appendChild(scanLine);
        form.appendChild(scanList);
        const renderScanned = () => {
          scanList.textContent = '';
          scanned.forEach(code => scanList.appendChild(text(doc, 'li', '', code.length > 14 ? code.slice(0, 6) + '…' + code.slice(-4) : code)));
          for (const { item, counter } of inputs) counter.textContent = (item.scanCount || 0) + ' / ' + item.expected + ' scanné(s)';
        };
        const processScan = async (code) => {
          if (scanned.includes(code)) { setFeedback(context.root, 'Étiquette déjà scannée.', 'critical'); scanInput.focus(); return; }
          try {
            const data = await jsonRequest(context.fetch, endpointFor(context.marketCode, 'relay/labels/resolve') + '?code=' + encodeURIComponent(code));
            const row = data && data.label;
            const target=relayScanTarget(inputs,row,scanFirst?activeBox?.unit_id??'':null);
            if(!target)throw new Error('Cette étiquette n’appartient pas à cette expédition ou à une KOMBOX à contrôler.');
            if(scannedLabelIds.has(String(row.label_id)))throw new Error('Étiquette déjà scannée.');
            if((target.item.scanCount||0)>=Number(target.item.expected))throw new Error('Plus d’article attendu pour cette ligne dans cette KOMBOX.');
            target.item.scanCount=(target.item.scanCount||0)+1;
            scannedLabelIds.add(String(row.label_id));
            scanned.push(code);
            setFeedback(context.root, 'Article scanné.', 'success');
          } catch (error) {
            setFeedback(context.root, error.message || 'Étiquette refusée.', 'critical');
          }
          renderScanned();
          scanInput.focus();
        };
        // Un lecteur enchaîne les scans plus vite que la résolution : traitement en file, dans l'ordre de lecture.
        const addScan = () => {
          const code = scanInput.value.trim();
          if (!code||submitting||(scanFirst&&!activeBox)) return scanChain;
          scanInput.value = '';
          pendingScans++;
          scanChain = scanChain.then(() => processScan(code)).finally(()=>{pendingScans--;});
          return scanChain;
        };
        scanAdd.addEventListener('click', () => { addScan(); });
        scanInput.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); addScan(); } });
        const proof = doc.createElement('input');
        proof.type = 'text';
        proof.placeholder = 'Référence de preuve (bordereau, photo)';
        proof.setAttribute('aria-label', 'Preuve de réception');
        proof.setAttribute('data-relay-proof', '');
        form.appendChild(proof);
        const submit = makeActionButton(doc, 'Attester la réception', 'relay-shipment-receive');
        submit.type = 'submit';
        form.appendChild(submit);
        const receiveUrl = endpointFor(context.marketCode, 'relay-shipments/' + encodeURIComponent(shipment.reference) + '/receive');
        // Écart explicite : la réception ne porte que sur les KOMBOX scannées ; jamais de mise à zéro implicite.
        const gap = makeActionButton(doc, 'Clôturer la réception de cette KOMBOX avec écart', 'relay-shipment-close-gap');
        gap.type = 'button';
        form.appendChild(gap);
        gap.addEventListener('click', () => {
          if(pendingScans||submitting||(scanFirst&&!activeBox))return;
          if (!scanned.length || !proof.value.trim()) {
            setFeedback(context.root, 'Clôture avec écart : scannez au moins un article de la KOMBOX et saisissez la preuve.', 'critical');
            return;
          }
          submitting=true;
          runAction(context, gap, {
            url: receiveUrl,
            body: { proof_ref: proof.value.trim(), scanned_labels: scanned.slice(), close_with_gap: true },
            runningMessage: 'Clôture en cours…',
            successMessage: () => 'KOMBOX clôturée avec écart · écart enregistré en incident.',
          }).catch(() => {}).finally(()=>{submitting=false;});
        });
        const wholeLabel = doc.createElement('label');
        const whole = doc.createElement('input');
        whole.type = 'checkbox';
        whole.setAttribute('data-relay-confirm-whole', '');
        wholeLabel.appendChild(whole);
        wholeLabel.appendChild(doc.createTextNode(' Confirmer : toute l’expédition est non reçue'));
        const unreceived = makeActionButton(doc, 'Déclarer non reçu', 'relay-shipment-declare-unreceived');
        unreceived.type = 'button';
        // La perte totale reste déclarable sans inventer un scan physique.
        let lossProof=proof;
        if(scanFirst){
          const loss=doc.createElement('details');
          loss.setAttribute('data-relay-loss-details','');
          loss.appendChild(text(doc,'summary','','Exception · expédition non reçue'));
          loss.appendChild(text(doc,'p','kmc-workspace-note','À utiliser uniquement si aucune KOMBOX de cette expédition n’est reçue.'));
          lossProof=doc.createElement('input');lossProof.type='text';
          lossProof.setAttribute('data-relay-loss-proof','');
          lossProof.setAttribute('aria-label','Preuve de non-réception');
          lossProof.placeholder='Référence de la preuve';
          loss.append(lossProof,wholeLabel,unreceived);
          detailHost.appendChild(loss);
        }else form.append(wholeLabel,unreceived);
        unreceived.addEventListener('click', () => {
          if(pendingScans||submitting||activeReceipt?.hasDraft())return;
          if (scanned.length || !lossProof.value.trim() || !whole.checked) {
            setFeedback(context.root, 'Non reçu : aucun article scanné, une preuve et la confirmation de toute l’expédition sont requis.', 'critical');
            return;
          }
          submitting=true;
          runAction(context, unreceived, {
            url: receiveUrl,
            body: { proof_ref: lossProof.value.trim(), scanned_labels: [], declare_unreceived: true, confirm_whole_shipment: true },
            runningMessage: 'Déclaration en cours…',
            successMessage: () => 'Non-réception attestée · écart enregistré en incident.',
          }).catch(() => {}).finally(()=>{submitting=false;});
        });
        form.addEventListener('submit', event => {
          event.preventDefault();
          if(pendingScans||submitting||(scanFirst&&!activeBox))return;
          if (!scanned.length || !proof.value.trim()) {
            setFeedback(context.root, 'Scannez les articles reçus et saisissez la preuve.', 'critical');
            return;
          }
          submitting=true;
          runAction(context, submit, {
            url: endpointFor(context.marketCode, 'relay-shipments/' + encodeURIComponent(shipment.reference) + '/receive'),
            body: { proof_ref: proof.value.trim(), scanned_labels: scanned.slice() },
            runningMessage: 'Attestation en cours…',
            successMessage: result => (result.result && result.result.receipts || []).some(r => r.incident_id)
              ? 'Réception attestée · écart enregistré en incident.' : 'Réception attestée.',
          }).catch(() => {}).finally(()=>{submitting=false;});
        });
        if(scanFirst){
          form.hidden=true;
          const activeTitle=text(doc,'h4','','');
          activeTitle.setAttribute('data-relay-active-box','');
          form.prepend(activeTitle);
          const reset=makeActionButton(doc,'Annuler le contrôle en cours','relay-reset-box-control');reset.type='button';
          reset.addEventListener('click',()=>{
            if(pendingScans||submitting)return;
            if(scanned.length&&!doc.defaultView.confirm('Abandonner les scans non attestés de cette KOMBOX ?'))return;
            for(const {item} of inputs)item.scanCount=0;
            scanned.length=0;scannedLabelIds.clear();proof.value='';scanInput.value='';whole.checked=false;
            renderScanned();
            receiptControllers.get(String(shipment.reference))?.deactivate();activeReceipt=null;
            slot.querySelector('[data-relay-box-scan]')?.focus?.();
          });
          form.appendChild(reset);
          const controller={
            hasDraft:()=>scanned.length>0||pendingScans>0||submitting,
            deactivate:()=>{activeBox=null;form.hidden=true;for(const node of boxNodes.values())node.removeAttribute('data-relay-box-active');},
            activate:reference=>{
              const box=(shipment.boxes||[]).find(b=>String(b.reference)===String(reference));
              if(!box?.unit_id||!inputs.some(i=>String(i.boxUnitId)===String(box.unit_id)))return false;
              activeBox=box;card.open=true;form.hidden=false;activeTitle.textContent='Contrôle physique · '+box.reference;
              for(const [ref,node] of boxNodes)if(ref===String(box.reference))node.setAttribute('data-relay-box-active','');else node.removeAttribute('data-relay-box-active');
              scanInput.focus?.();return true;
            },
          };
          receiptControllers.set(String(shipment.reference),controller);
        }
        detailHost.appendChild(form);
      }
      (actionable?slot:archive).appendChild(card);
    });
    if(other.length)slot.appendChild(archive);
  }

  function renderInventorySection(rootNode, ui, doc, payload, context) {
    const slot = createSection(
      rootNode,
      ui,
      'Inventaire Hub · Affecter',
      'La proposition est un guide. L’agent peut affecter un article à un colis ouvert du même marché ; le serveur revalide les deux ressources.'
    );
    const items = payload.inventory.items || [];
    const parcels = payload.inventory.open_parcels || [];
    if (!items.length) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Aucun article inventaire à affecter.'));
      return;
    }

    const wrap = doc.createElement('div');
    wrap.className = 'kmc-workspace-inventory-list';
    items.forEach(item => {
      const row = doc.createElement('article');
      row.className = 'kmc-workspace-inventory-row';

      const copy = doc.createElement('div');
      copy.className = 'kmc-workspace-inventory-copy';
      copy.appendChild(orderLink(doc, item.order_ref));
      copy.appendChild(text(doc, 'strong', '', item.product_name || 'Article'));
      copy.appendChild(text(
        doc,
        'span',
        'kmc-workspace-muted',
        `${item.status} · ${item.destination_island || '—'} · reçu ${formatDate(item.received_at)}`
      ));
      if (item.proposed_parcel_ref) {
        copy.appendChild(text(doc, 'span', 'kmc-workspace-proposal', `Proposition : ${item.proposed_parcel_ref}`));
      }
      row.appendChild(copy);

      const controls = doc.createElement('div');
      controls.className = 'kmc-workspace-inventory-controls';
      const select = doc.createElement('select');
      select.className = 'kmc-workspace-select';
      select.setAttribute('aria-label', `Colis cible pour ${item.product_name || item.order_ref}`);
      parcels.forEach(parcel => {
        const option = doc.createElement('option');
        option.value = parcel.reference;
        option.textContent = `${parcel.reference} · ${parcel.destination_island || '—'} · ${parcel.item_count || 0} art.`;
        if (item.proposed_parcel_ref === parcel.reference) option.selected = true;
        select.appendChild(option);
      });
      controls.appendChild(select);

      if (isHubReadOnly(context)) { select.disabled = true; row.appendChild(controls); wrap.appendChild(row); return; }
      const button = makeActionButton(doc, 'Affecter', 'assign-inventory');
      button.disabled = parcels.length === 0;
      controls.appendChild(button);
      button.addEventListener('click', () => runAction(context, button, {
        url: endpointFor(context.marketCode, `inventory/items/${encodeURIComponent(item.item_id)}/assign`),
        body: { parcel_ref: select.value },
        confirmMessage: `Affecter cet article à ${select.value} ?`,
        runningMessage: 'Affectation inventaire en cours…',
        successMessage: `Article affecté à ${select.value}.`,
      }).catch(() => {}));

      row.appendChild(controls);
      wrap.appendChild(row);
    });
    slot.appendChild(wrap);
  }

  async function mount(options) {
    const rootNode = options.root;
    const ui = options.ui;
    const doc = options.document;
    const fetchFn = options.fetch;
    const marketCode = String(options.requestedMarket || '').trim().toUpperCase();

    if (!rootNode) throw new Error('canonical_operations_workspace_root_missing');
    if (!ui || !ui.UIState || !ui.Section || !ui.MetricStrip || !ui.DataTable) {
      throw new Error('canonical_operations_workspace_primitives_missing');
    }
    if (!MARKET_CODE.test(marketCode)) throw new Error('canonical_operations_workspace_market_required');
    // UX3 : réentrer dans le même marché ne doit pas effacer la sélection ni tout recharger.
    const previous = activeHubMounts.get(rootNode);
    if (options.mode === 'execution' && previous &&
        previous.marketCode === marketCode && previous.role === options.user?.role &&
        rootNode.querySelector?.('[data-hub-cockpit]')) return previous.handle;

    if(options.mode==='relay-execution' && options.focusOnly && options.user?.role==='finance') {
      rootNode.replaceChildren();
      const notice=doc.createElement('p');
      notice.className='kmc-workspace-empty';
      notice.textContent='Le comptoir des remises est réservé aux agents autorisés du Relais.';
      rootNode.appendChild(notice);
      return Object.freeze({marketCode,denied:true});
    }

    // Finance : accès au seul module Cash & dépôts (pas de file opérationnelle), hébergé dans Relais live.
    if (options.mode === 'relay-execution' && options.user && options.user.role === 'finance') {
      rootNode.className = 'kmc-operations-workspace';
      rootNode.replaceChildren();
      rootNode.appendChild(createHeader(doc, { scope: { code: marketCode, name: '' } }, 'relay-execution'));
      const host = doc.createElement('div');
      host.setAttribute('data-relay-cash-host', '');
      rootNode.appendChild(host);
      const cashModule = globalThis.KomerceCanonicalFinanceAccountingWorkspace;
      if (!cashModule) { host.appendChild(text(doc, 'p', 'kmc-workspace-note', 'Module Cash & dépôts indisponible.')); return Object.freeze({ marketCode }); }
      await cashModule.mount({
        root: host, document: doc, ui, fetch: fetchFn, user: options.user,
        adminContext: options.adminContext || null, requestedMarket: marketCode,
        contextContract: { resolveMarketView: () => ({ marketCode }) },
      }).catch(error => host.appendChild(text(doc, 'p', 'kmc-workspace-note', error.message)));
      return Object.freeze({ marketCode });
    }

    // UX1 : l'état fournisseur peut évoluer après encaissement sans requête opérateur.
    // La relecture est GET uniquement et ne touche jamais aux formulaires ouverts.
    const supplySignature = dossier => JSON.stringify({
      orders: (dossier?.orders || []).map(o => [o.id, o.status, o.totals, o.items, o.readiness, o.po_ids]),
      purchase_orders: dossier?.purchase_orders || [],
      need_batches: dossier?.cockpit?.need_batches || [],
      todo: dossier?.cockpit?.todo || [],
      hub_journeys: dossier?.hub_journeys || [],
    });
    function hubInputBusy() {
      const active = doc.activeElement;
      return (context.cockpitState?.pending || 0) > 0 ||
        Boolean(rootNode.querySelector('form:not([hidden]), [contenteditable="true"]')) ||
        Boolean(active && rootNode.contains(active) && active.matches?.('input,textarea,select,[contenteditable="true"]'));
    }
    function hubRefreshNotice() {
      if (rootNode.querySelector('[data-hub-live-refresh]')) return;
      const notice = doc.createElement('div');
      notice.setAttribute('data-hub-live-refresh', '');
      notice.setAttribute('role', 'status');
      notice.className = 'kmc-workspace-note';
      const label = doc.createElement('span');
      label.textContent = 'Nouvelles données disponibles — ';
      const button = doc.createElement('button');
      button.type = 'button';
      button.textContent = 'Actualiser';
      button.addEventListener('click', () => {
        if (hubInputBusy()) {
          label.textContent = 'Terminez ou fermez le formulaire avant d’actualiser — ';
          return;
        }
        context.reload().catch(() => { label.textContent = 'Actualisation indisponible — réessayer. '; });
      });
      notice.append(label, button);
      rootNode.insertBefore(notice, rootNode.children[1] || null);
    }
    function watchHubSupply() {
      if (context.mode !== 'execution') return;
      const win = doc.defaultView || globalThis;
      if (typeof win.setTimeout !== 'function') return;
      let inFlight = false;
      let timer = null;
      let failures = 0;
      const watch = { signature: supplySignature(context.dossier), stop: null, check: null };
      const schedule = delay => {
        if (timer !== null) win.clearTimeout(timer);
        timer = win.setTimeout(() => {
          timer = null;
          watch.check().catch(() => {});
        }, delay);
        timer?.unref?.();
      };
      watch.stop = () => {
        if (timer !== null) win.clearTimeout(timer);
        timer = null;
      };
      watch.check = async () => {
        if (!rootNode.isConnected) { watch.stop(); return; }
        if (inFlight) return;
        // Onglet masqué : aucun appel réseau et reprise douce au prochain créneau.
        if (doc.visibilityState === 'hidden') { schedule(HUB_POLL_INTERVAL_MS); return; }
        inFlight = true;
        let nextDelay = HUB_POLL_INTERVAL_MS;
        try {
          const fresh = await jsonRequest(fetchFn, endpointFor(marketCode, 'supply'));
          failures = 0;
          if (supplySignature(fresh) !== watch.signature) {
            if (hubInputBusy()) {
              hubRefreshNotice();
            } else {
              // La projection GET est déjà récupérée : éviter une seconde lecture
              // /supply lors du reload (et ne rien redessiner si elle est inchangée).
              await reload({ freshDossier: fresh });
            }
          }
        } catch (error) {
          // Lecture opportuniste : laisser intact le dossier en cours en cas d'échec.
          // 429 / 5xx : backoff exponentiel, en respectant Retry-After si plus long.
          if (error.status === 429 || error.status >= 500) {
            failures += 1;
            nextDelay = hubPollDelayMs(failures, error.retryAfter);
          }
        } finally {
          inFlight = false;
          if (rootNode.isConnected) schedule(nextDelay);
          else watch.stop();
        }
      };
      context.hubRefresh = watch;
      schedule(HUB_POLL_INTERVAL_MS);
    }

    let currentPayload = null;
    const hubQuery = new URLSearchParams(String(globalThis.location?.search || ''));
    const hubAtelier = options.mode==='execution' && hubQuery.get('entry')==='operations' ? hubQuery.get('atelier') : null;
    const context = {
      root: rootNode,
      fetch: fetchFn,
      marketCode,
      decisionOnly:options.mode==='execution'&&hubQuery.get('entry')==='direction',
      decisionKind:hubQuery.get('decision'),
      receptionPO:hubAtelier==='reception'&&(hubQuery.get('sel')||'').startsWith('po:')?hubQuery.get('sel').slice(3):null,
      mode: ['execution', 'relay-execution'].includes(options.mode) ? options.mode : 'pilot',
      user: options.user || null,
      initialFocus: options.forcedRelayFocus || (options.mode==='relay-execution' ? String(new URLSearchParams(String(globalThis.location?.search||'')).get('focus')||'') : ''),
      focusOnly:Boolean(options.focusOnly),
      activeRelayQueue:null,
      view: options.focusOnly?'relay':options.mode === 'execution' ? (hubAtelier==='reception' ? 'reception' : 'supply') : options.mode === 'relay-execution' && new URLSearchParams(String(globalThis.location?.search || '')).get('focus') === 'returns' ? 'returns' : undefined,
      confirm: typeof options.confirm === 'function'
        ? options.confirm
        : (typeof globalThis.confirm === 'function' ? globalThis.confirm.bind(globalThis) : () => true),
      reload: null,
    };

    async function reload({ freshDossier } = {}) {
      const payload = await jsonRequest(fetchFn, endpointFor(marketCode));
      if (context.mode === 'execution') {
        try {
          context.receivable = await jsonRequest(fetchFn, RECEIVABLE_ENDPOINT);
          context.receivableError = null;
        } catch (error) {
          context.receivable = null;
          context.receivableError = error.message;
        }
        if (freshDossier !== undefined) {
          context.dossier = freshDossier;
          context.dossierError = null;
        } else {
          try {
            context.dossier = await jsonRequest(fetchFn, endpointFor(marketCode, 'supply'));
            context.dossierError = null;
          } catch (error) {
            context.dossier = null;
            context.dossierError = error.message;
          }
        }
      }
      if (context.mode === 'relay-execution') {
        try {
          context.relayShipments = await jsonRequest(fetchFn, endpointFor(marketCode, 'relay-shipments'));
          context.relayShipmentsError = null;
        } catch (error) {
          context.relayShipments = null;
          context.relayShipmentsError = error.message;
        }
      }
      currentPayload = payload;
      if (context.hubRefresh) context.hubRefresh.signature = supplySignature(context.dossier);
      renderPayload(rootNode, ui, doc, payload, context);
      return payload;
    }
    context.reload = reload;
    context.renderCurrent = () => renderPayload(rootNode, ui, doc, currentPayload, context);

    ui.UIState.render(rootNode, 'loading', `Chargement du Workspace Opérations · ${marketCode}…`);
    try {
      await reload();
      watchHubSupply();
      // Deep link du Kanban : orientation après chargement des données, sans écriture.
      if (context.mode==='execution' && hubAtelier) {
        const sel=hubQuery.get('sel')||'';
        const anchor=hubAtelier==='reception' && sel.startsWith('po:')
          ? Array.from(rootNode.querySelectorAll('[data-receive-po]')).find(n=>n.getAttribute('data-receive-po')===sel.slice(3))
          : hubAtelier==='labels' ? rootNode.querySelector('[data-hub-label-printing]')
          : hubAtelier==='boxes' ? rootNode.querySelector('[data-supply-box-create]')
          : hubAtelier==='shipments' ? (sel.startsWith('box:') ? Array.from(rootNode.querySelectorAll('[data-hub-box-target]')).find(n=>n.getAttribute('data-hub-box-target')===sel.slice(4)) : null) || rootNode.querySelector('[data-supply-shipment-bar]') : null;
        anchor?.scrollIntoView?.({block:'start',behavior:'auto'});
      }
      // Orientation de l'agent vers la file demandée depuis le cockpit.
      // Seules les files existantes sont navigables ; aucune action métier n'est exécutée ici.
      if (context.mode==='relay-execution' && !context.focusOnly && ['shipments','cash','receive','collect'].includes(context.initialFocus)) {
        const anchor=rootNode.querySelector?.('#relay-execution-'+context.initialFocus);
        anchor?.scrollIntoView?.({block:'start',behavior:'auto'});
      }
      const handle = Object.freeze({
        marketCode,
        endpoint: endpointFor(marketCode),
        payload: currentPayload,
        reload,
      });
      if (context.mode === 'execution')
        activeHubMounts.set(rootNode, { marketCode, role: options.user?.role, handle });
      return handle;
    } catch (error) {
      ui.UIState.render(rootNode, 'error', error.message);
      throw error;
    }
  }

  return Object.freeze({
    ENDPOINT_PREFIX,
    endpointFor,
    formatNumber,
    formatKmf,
    formatDate,
    metricItems,
    jsonRequest,
    hubPollDelayMs,
    renderPayload,
    openManualSourcing,
    mountPurchaseActions,
    mountVarianceActions,
    mountReceptionActions,
    qualityReceiptRows,
    mountBoxActions,
    mountDepartureActions,
    departureBoxes,
    departureManifestTotals,
    relayScanTarget,
    departureReady,
    departureGroups,
    departureShipmentRefs,
    packingGroups,
    workshopDestinationLabel,
    receiptDisplayReference,
    requestedRailLabel,
    matchesPackingGroup,
    packingBoxMatches,
    sourceQualityChecked,
    boxCloseValidation,
    withdrawalAllocationIndex,
    readIssuedQrTickets,
    receptionLabelRows,
    receptionOrdersForMarket,
    canFillVerifiedReceipt,
    fillVerifiedReceipt,
    renderRelayReturnRequests,
    mount,
  });
});
