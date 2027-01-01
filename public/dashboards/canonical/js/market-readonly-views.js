/**
 * @komerce-arch
 * @role          market-autonomy-readonly-views-ui
 * @domain        market-autonomy
 * @layer         ui-workspace
 * @criticality   medium
 * @inputs        authenticated user, server admin context, market-delegation read projections (performance, cost-statement, customs-shipments, payment-accounts)
 * @outputs       four read-only sections: performance, coûts, douane et expéditions, comptes de paiement
 * @depends       /api/admin/dashboard/context, /api/market-delegation/markets/:marketCode/{performance,cost-statement,customs-shipments,payment-accounts}
 * @used-by       /dashboards/canonical/market-autonomy.html
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      ui_never_grants_more_than_server_actor_capabilities, server_scope_is_authority, read_only_projection_never_a_new_truth
 * @impact-areas  admin-dashboard, market-autonomy, market-delegation, finance
 * @version       2026-10
 */
'use strict';

/**
 * Même patron que market-settlement.js : une section par projection, ajoutée sous
 * « Mon Market » après le rendu du workspace. Aucune écriture, aucun calcul métier :
 * chaque valeur affichée est un champ de la réponse serveur. Une capacité absente (403)
 * retire la section, elle ne la grise pas. Les montants `_kmf` sont la base comptable ; hors Comores
 * ils s'affichent dans la monnaie du Market avec la projection fournie par le serveur.
 */
(function bootMarketReadonlyViews(global) {
  function createInstance(root, { embedded = false, selectedMarket = null, viewKeys = null, periodStart = null, readOnly = false } = {}) {

  const mounting = new Set();
  const denied = new Set();

  const ORIGIN_LABEL = Object.freeze({
    MARKET_DIRECT: 'Charge directe du Market',
    GROUP_ATTRIBUTED: 'Part attribuée par le siège',
  });
  const ACCOUNT_STATUS_LABEL = Object.freeze({
    DRAFT: 'Brouillon', ACTIVE: 'Actif', SUSPENDED: 'Suspendu', CLOSED: 'Fermé',
  });

  function el(tag, className, value) {
    const node = global.document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = String(value);
    return node;
  }

  async function request(url, payload) {
    const response = await global.fetch(url, {
      method: payload ? 'POST' : 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json', ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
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

  function marketFromContext(context) {
    const contract = global.KomerceAdminContext;
    if (!contract || typeof contract.resolveExplicitMarket !== 'function') {
      throw new Error('CANONICAL_MARKET_CONTEXT_UNAVAILABLE');
    }
    const search = embedded && selectedMarket != null
      ? '?market=' + encodeURIComponent(selectedMarket)
      : global.location.search;
    return contract.resolveExplicitMarket(context, search).marketCode;
  }

  function pill(value, active = false) {
    return el('span', `kmc-team-pill${active ? ' is-active' : ''}`, value);
  }

  const dash = value => (value == null || value === '' ? '—' : String(value));
  const day = value => (value ? String(value).slice(0, 10) : '—');
  // Une instance sert un seul Market : les projections de ses réponses s'additionnent.
  let local = null;
  const useLocal = data => {
    const next = data?.local_currency_projection;
    if (next) local = { currency: next.currency, amounts: { ...(local?.currency === next.currency ? local.amounts : {}), ...next.amounts } };
  };
  const money = (value, currency) => `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value)} ${currency}`;
  const kmf = value => {
    if (value == null || value === '' || !Number.isFinite(Number(value))) return '—';
    if (!local) return money(value, 'KMF');
    const shown = local.amounts[String(value)];
    return shown == null ? '—' : money(shown, local.currency);
  };

  function row(label, value) {
    const node = el('div', 'kmc-team-help');
    node.appendChild(el('strong', '', `${label} : `));
    node.appendChild(global.document.createTextNode(value));
    return node;
  }

  function item(title, subtitle, statePill) {
    const card = el('article', 'kmc-team-member');
    const head = el('div', 'kmc-team-member-head');
    const copy = el('div', 'kmc-team-member-copy');
    copy.appendChild(el('strong', '', title));
    if (subtitle) copy.appendChild(el('small', '', subtitle));
    head.appendChild(copy);
    if (statePill) head.appendChild(statePill);
    card.appendChild(head);
    return card;
  }

  // ── Rendu de chaque projection : uniquement des champs fournis par le serveur ──────────────

  function renderPerformance(section, data) {
    const market = data.market || {};
    section.appendChild(el('p', 'kmc-workspace-note', `Ce que le Market produit, pas ce que le partenaire touche. Période ${data.period && data.period.from ? `${day(data.period.from)} → ${day(data.period.to)}` : 'non précisée'}.`));
    if (data.status !== 'AVAILABLE') {
      const card = item('Performance non décisionnelle', data.reason ? `Motif serveur : ${data.reason}` : null, pill('Non décisionnel'));
      section.appendChild(card);
    }
    const a = data.activity;
    const c = data.contribution;
    const s = data.structure_costs;
    const cov = data.coverage;
    const card = item(`${market.name || market.code || ''}`, `Devise locale ${dash(market.currency)} · montants en ${local ? local.currency : 'KMF (unité comptable plateforme)'}`, pill(data.status === 'AVAILABLE' ? 'Disponible' : 'Partiel', data.status === 'AVAILABLE'));
    if (a) {
      card.appendChild(row('Commandes matures', dash(a.mature_order_count)));
      card.appendChild(row('Chiffre d’affaires', kmf(a.revenue_kmf)));
      card.appendChild(row('Coûts variables de transaction', kmf(a.transaction_variable_cost_kmf)));
    }
    if (c) {
      card.appendChild(row('Contribution avant risque', kmf(c.before_risk_kmf)));
      card.appendChild(row('Contribution réconciliée', kmf(c.reconciled_kmf)));
      card.appendChild(row('Coût du risque constaté', kmf(c.actual_risk_cost_kmf)));
    }
    if (s) {
      card.appendChild(row('Charges de structure du Market', `${kmf(s.market_n3_total_kmf)}${s.decisional ? '' : ' (non décisionnel)'}`));
    }
    if (cov) {
      card.appendChild(row('Couverture des charges', `${dash(cov.ratio)} · ${dash(cov.status)}`));
    }
    if (!a && !c && !s && !cov) card.appendChild(el('div', 'kmc-team-empty', 'Aucune donnée de performance exposée pour cette période.'));
    section.appendChild(card);
    if (data.settlement_basis && data.settlement_basis.note) section.appendChild(el('div', 'kmc-team-help', data.settlement_basis.note));
    if (data.evaluated_at) section.appendChild(el('div', 'kmc-team-help', `Évalué le ${day(data.evaluated_at)}`));
  }

  function appendHubStatement(section, marketCode, centralFinance) {
    const details = el('details', 'kmc-team-item');
    if (centralFinance) {
      details.id = 'refacturation-marches';
      details.open = true;
    }
    details.appendChild(el('summary', '', centralFinance ? 'Refacturation marchés' : 'Relevé du Hub'));
    const note = el('p', 'kmc-workspace-note', 'Quotes-parts actives des charges de structure du Hub central entièrement rattachées à la période. Relevé interne.');
    details.appendChild(note);
    const form = el('form', 'kmc-team-summary');
    const addDate = caption => {
      const label = el('label', '', caption);
      const input = el('input');
      input.type = 'date';
      input.required = true;
      label.appendChild(input);
      form.appendChild(label);
      return input;
    };
    const from = addDate('Début inclus');
    const to = addDate('Fin exclue');
    if(typeof periodStart==='string'&&/^\d{4}-(0[1-9]|1[0-2])-01$/.test(periodStart)){
      from.value=periodStart;
      const next=new Date(periodStart+'T00:00:00Z');next.setUTCMonth(next.getUTCMonth()+1);to.value=next.toISOString().slice(0,10);
      from.readOnly=true;to.readOnly=true;
    }
    const submit = el('button', 'kmc-workspace-nav-link', 'Afficher le relevé');
    submit.type = 'submit';
    form.appendChild(submit);
    const result = el('div', 'kmc-team-list');
    result.setAttribute('aria-live', 'polite');
    details.append(form, result);
    section.appendChild(details);
    const invoiceUrl = `/api/admin/market-settlements/markets/${encodeURIComponent(marketCode)}/hub-invoices`;

    function addAction(content, label, run) {
      const action = el('form', 'kmc-team-summary');
      const button = el('button', 'kmc-workspace-nav-link', label);
      button.type = 'submit';
      const error = el('p', 'kmc-team-help');
      error.setAttribute('role', 'status');
      action.append(...content, button, error);
      action.addEventListener('submit', async event => {
        event.preventDefault();
        if (button.disabled) return;
        button.disabled = true;
        error.textContent = '';
        try {
          const { invoice } = await run();
          show({ invoice });
        } catch (failure) {
          error.textContent = failure.message;
          button.disabled = false;
        }
      });
      result.appendChild(action);
    }

    function show(reply) {
      useLocal(reply);
      if (local) note.textContent = `Quotes-parts actives des charges de structure du Hub central entièrement rattachées à la période. Montants en ${local.currency} (parité fixe).`;
      result.replaceChildren();
      const invoice = reply.invoice;
      const data = invoice?.statement_snapshot || reply.statement || reply;
      if (reply.overlapping_invoice_id) {
        result.appendChild(el('p', 'kmc-team-help', 'Une facture couvre déjà une partie de cette période.'));
        return;
      }
      if (reply.adjustment_required) result.appendChild(el('p', 'kmc-team-help', 'Des preuves ont changé depuis l’émission. Régularisation nécessaire ; facture historique inchangée.'));
      if (reply.adjustment?.status==='REVIEW_REQUIRED') result.appendChild(row('Écart à examiner (non facturé)',kmf(reply.adjustment.delta_kmf)));
      if (reply.adjustment?.status==='RECONCILIATION_REQUIRED') result.appendChild(el('p','kmc-team-help','Écart non calculable : rapprochement préalable requis.'));
      if (data.coverage?.status === 'CROSS_PERIOD_RECONCILIATION_REQUIRED') {
        result.appendChild(el('p', 'kmc-team-help', 'Des charges chevauchent la période. Rapprochement nécessaire avant émission.'));
      } else if (data.coverage?.status === 'POOL_RECONCILIATION_REQUIRED') {
        result.appendChild(el('p','kmc-team-help','Ventilation Hub non rapprochée ou charge corrigée. Émission bloquée.'));
      } else if (data.coverage?.status === 'UNKNOWN') {
        result.appendChild(el('p', 'kmc-team-help', 'Couverture du relevé inconnue. Émission bloquée.'));
      }
      if (!data.lines?.length) {
        result.appendChild(el('p', 'kmc-team-empty', 'Aucune quote-part du Hub sur cette période.'));
        return;
      }
      if (invoice) {
        result.appendChild(row('Facture interne du Hub', invoice.id));
        result.appendChild(row('Statut', invoice.status === 'PAID' ? 'Réglée' : 'À régler'));
        if (invoice.payment_reference) result.appendChild(row('Référence du règlement', invoice.payment_reference));
        if (invoice.balance) {
          result.appendChild(row(centralFinance?'Créance Hub':'Reste dû au Hub',kmf(centralFinance?invoice.balance.hub_receivable_kmf:invoice.balance.market_payable_kmf)));
          if(invoice.balance.settlement_status==='PAYMENT_ATTESTED') result.appendChild(el('p','kmc-team-help','Règlement attesté par la finance, distinct des encaissements relais.'));
        }
      }
      result.appendChild(pill(`Total Hub ${kmf(data.total_kmf)}`, true));
      const info = data.informational_totals;
      if (info?.status === 'AVAILABLE') {
        const eur = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(info.EUR.amount);
        const xaf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(info.XAF.amount);
        result.appendChild(row('Équivalents indicatifs', `${eur} · ${xaf} XAF`));
      } else if (info?.status === 'UNAVAILABLE') {
        result.appendChild(el('p', 'kmc-team-help', 'Équivalents EUR et XAF indisponibles.'));
      }
      data.lines.forEach(line => result.appendChild(item(
        `${dash(line.charge_name)} · ${kmf(line.amount_kmf)}`,
        `${day(line.economic_from)} → ${day(line.economic_to)} · ${dash(line.allocation_key)} · ${dash(line.policy_version)}`,
      )));
      if (data.truncated) result.appendChild(el('p', 'kmc-team-help', 'Liste tronquée. Réduisez la période pour afficher toutes les lignes.'));
      if (!centralFinance) return;
      if (readOnly) return;
      if (reply.can_issue) {
        addAction([], 'Valider et émettre la facture interne', () => request(invoiceUrl, {
          from: day(data.period.from), to: day(data.period.to), evidence_hash: reply.evidence_hash,
        }));
      }
      if (invoice?.status === 'ISSUED') {
        const expected = local ? local.amounts[String(invoice.amount_kmf)] : null;
        const amountLabel = el('label', '', `Montant reçu en ${local ? local.currency : 'KMF'}`);
        const amount = el('input');
        amount.required = true;
        amount.inputMode = 'decimal';
        amountLabel.appendChild(amount);
        const referenceLabel = el('label', '', 'Référence du règlement');
        const reference = el('input');
        reference.required = true;
        reference.minLength = 3;
        reference.maxLength = 200;
        referenceLabel.appendChild(reference);
        // Hors Comores, la somme saisie doit être celle affichée : le fait enregistré reste le montant exact de la facture.
        addAction([amountLabel, referenceLabel], 'Confirmer le règlement reçu', () => {
          const typed = amount.value.trim().replace(/\s/g, '').replace(',', '.');
          if (local && (expected == null || Number(typed) !== Number(expected))) {
            return Promise.reject(new Error(expected == null ? 'Conversion indisponible : règlement non saisissable.' : `Le montant reçu doit être exactement ${money(expected, local.currency)}.`));
          }
          return request(`${invoiceUrl}/${encodeURIComponent(invoice.id)}/payment`,
            { amount_kmf: local ? String(invoice.amount_kmf) : typed, reference: reference.value });
        });
      }
    }

    async function loadStatement() {
      if (submit.disabled) return;
      submit.disabled = true;
      result.textContent = 'Chargement du relevé…';
      try {
        const query = new URLSearchParams({ from: from.value, to: to.value });
        if (!centralFinance) query.set('scope', 'hub');
        const url = centralFinance ? invoiceUrl : `/api/market-delegation/markets/${encodeURIComponent(marketCode)}/cost-statement`;
        show(await request(`${url}?${query}`));
      } catch (error) {
        result.textContent = error.message;
      } finally {
        submit.disabled = false;
      }
    }
    form.addEventListener('submit',event=>{event.preventDefault();void loadStatement();});
    if(periodStart&&from.value&&to.value)void loadStatement();
  }

  function renderCostStatement(section, data, marketCode, actorRole) {
    appendHubStatement(section, marketCode, ['admin', 'finance'].includes(actorRole));
    const totals = data.totals || {};
    section.appendChild(el('p', 'kmc-workspace-note', `Relevé des charges du Market (${local ? `montants en ${local.currency}` : `base ${dash(data.currency_basis)}`}). Lecture seule : les corrections restent au siège.`));
    const summary = el('div', 'kmc-team-summary');
    summary.appendChild(pill(`Direct ${kmf(totals.direct_kmf)}`));
    summary.appendChild(pill(`Attribué siège ${kmf(totals.group_attributed_kmf)}`));
    summary.appendChild(pill(`Total ${kmf(totals.total_kmf)}`, true));
    section.appendChild(summary);
    if (Array.isArray(data.not_covered) && data.not_covered.length) {
      section.appendChild(el('div', 'kmc-team-help', `Hors périmètre de ce relevé : ${data.not_covered.map(k => (k === 'purchase_rebilling' ? 'refacturation des achats' : k)).join(', ')}.`));
    }
    const list = el('div', 'kmc-team-list');
    const lines = Array.isArray(data.lines) ? data.lines : [];
    if (!lines.length) list.appendChild(el('div', 'kmc-team-empty', 'Aucune charge sur cette période.'));
    lines.forEach(line => {
      const card = item(`${dash(line.charge_name)} · ${kmf(line.amount_kmf)}`,
        `${day(line.economic_from)} → ${day(line.economic_to)} · ${dash(line.charge_family)}`,
        pill(ORIGIN_LABEL[line.origin] || dash(line.origin), line.origin === 'MARKET_DIRECT'));
      list.appendChild(card);
    });
    section.appendChild(list);
    if (data.truncated) section.appendChild(el('div', 'kmc-team-help', 'Liste tronquée par le serveur : affinez la période pour tout voir.'));
  }

  function renderCustoms(section, data) {
    section.appendChild(el('p', 'kmc-workspace-note', 'Coûts de douane et de fret de vos envois. Lecture seule : la gestion des envois reste au siège.'));
    const list = el('div', 'kmc-team-list');
    const shipments = Array.isArray(data.shipments) ? data.shipments : [];
    if (!shipments.length) list.appendChild(el('div', 'kmc-team-empty', 'Aucun envoi sur cette période.'));
    shipments.forEach(s => {
      const card = item(`${dash(s.reference)} · ${day(s.shipment_date)}`,
        `${dash(s.transitaire_name)} · ${dash(s.transport_mode)}`,
        pill(dash(s.status), s.is_active === true));
      card.appendChild(row('Valeur CIF', kmf(s.cif_value_kmf)));
      card.appendChild(row('Douane payée', kmf(s.customs_paid_kmf)));
      card.appendChild(row('Fret', kmf(s.freight_kmf)));
      card.appendChild(row('Poids', s.total_weight_kg == null ? '—' : `${s.total_weight_kg} kg`));
      card.appendChild(row('Taux effectif', s.effective_rate_pct == null ? '—' : `${s.effective_rate_pct} %`));
      card.appendChild(row('Colis rattachés', dash(s.parcels_linked)));
      list.appendChild(card);
    });
    section.appendChild(list);
    if (data.truncated) section.appendChild(el('div', 'kmc-team-help', 'Liste tronquée par le serveur : affinez la période pour tout voir.'));
  }

  function renderPaymentAccounts(section, data) {
    section.appendChild(el('p', 'kmc-workspace-note', 'Comptes marchands déclarés pour ce Market. Lecture seule : création, vérification et activation restent au siège. Aucune clé ni référence de coffre n’est exposée.'));
    const list = el('div', 'kmc-team-list');
    const accounts = Array.isArray(data.accounts) ? data.accounts : [];
    if (!accounts.length) list.appendChild(el('div', 'kmc-team-empty', 'Aucun compte de paiement déclaré pour ce Market.'));
    accounts.forEach(a => {
      const card = item(`${dash(a.provider)}${a.adapter ? ` (${a.adapter})` : ''} · ${dash(a.currency)}`,
        a.external_account_id ? `Compte ${a.external_account_id}` : null,
        pill(ACCOUNT_STATUS_LABEL[a.status] || dash(a.status), a.status === 'ACTIVE'));
      card.appendChild(row('Titulaire du compte', dash(a.account_holder)));
      card.appendChild(row('Vendeur juridique', dash(a.legal_seller)));
      card.appendChild(row('Opérateur du Market', dash(a.market_operator_entity)));
      card.appendChild(row('Remboursements portés par', a.refund_bearer === 'MARKET' ? 'Le Market' : a.refund_bearer === 'PLATFORM' ? 'La plateforme' : dash(a.refund_bearer)));
      card.appendChild(row('Base juridique', dash(a.legal_basis_ref)));
      card.appendChild(row('Vérifié le', day(a.verified_at)));
      list.appendChild(card);
    });
    section.appendChild(list);
  }

  function renderMarketConfig(section, data) {
    section.appendChild(row('Marché', dash(data.market_code)));
    section.appendChild(row('Libellé', dash(data.name)));
    section.appendChild(row('Ouverture', day(data.created_at)));
  }

  const VIEWS = Object.freeze([
    { key: 'performance', title: 'Performance économique', path: 'performance', render: renderPerformance },
    { key: 'cost-statement', title: 'Relevé de coûts', path: 'cost-statement', render: renderCostStatement },
    { key: 'customs', title: 'Douane et expéditions', path: 'customs-shipments', render: renderCustoms },
    { key: 'payment-accounts', title: 'Comptes de paiement', path: 'payment-accounts', render: renderPaymentAccounts },
    { key: 'market-config', title: 'Référentiel du marché', path: 'config', render: renderMarketConfig },
  ]);

  async function mountView(view) {
    if (mounting.has(view.key) || denied.has(view.key) || root.querySelector(`[data-market-readonly="${view.key}"]`) || !root.classList.contains('kmc-workspace')) return;
    mounting.add(view.key);
    try {
      const context = await request('/api/admin/dashboard/context');
      const marketCode = marketFromContext(context);
      if (!marketCode) return;
      const section = el('section', 'kmc-section kmc-team-section');
      section.dataset.marketReadonly = view.key;
      section.appendChild(el('h2', 'kmc-section-title', view.title));
      try {
        const endpoint=`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/${view.path}`;
        let periodQuery='';
        if(view.key==='cost-statement'&&typeof periodStart==='string'&&/^\d{4}-(0[1-9]|1[0-2])-01$/.test(periodStart)){
          const next=new Date(periodStart+'T00:00:00Z');next.setUTCMonth(next.getUTCMonth()+1);
          periodQuery='?'+new URLSearchParams({from:periodStart,to:next.toISOString().slice(0,10)});
        }
        const data = await request(endpoint+periodQuery);
        useLocal(data);
        view.render(section, data, marketCode, context.actor?.role);
      } catch (error) {
        if (error.status === 403) {
          if (view.key === 'cost-statement' && ['admin', 'finance'].includes(context.actor?.role)) {
            appendHubStatement(section, marketCode, true);
          } else {
            denied.add(view.key);
            return;
          }
        } else {
          section.appendChild(el('div', 'kmc-team-empty', `${error.message}${error.code ? ` · ${error.code}` : ''}`));
        }
      }
      root.appendChild(section);
      if (global.location?.hash === '#refacturation-marches') {
        const refacturation = section.querySelector('#refacturation-marches');
        if (refacturation) {
          refacturation.open = true;
          refacturation.scrollIntoView?.({ block: 'start' });
        }
      }
    } finally {
      mounting.delete(view.key);
    }
  }

  function mountAll() {
    const views = viewKeys ? VIEWS.filter(view => viewKeys.includes(view.key)) : VIEWS.filter(view => view.key !== 'market-config');
    return Promise.all(views.map(view => mountView(view)));
  }
  if (!embedded) {
    const observer = new MutationObserver(() => { void mountAll(); });
    observer.observe(root, { childList: true, attributes: true, attributeFilter: ['class'] });
    void mountAll();
  }
  return Object.freeze({ mount: mountAll });
  }

  global.KomerceMarketReadonlyViews = Object.freeze({
    mount: ({ root, marketCode = null, viewKeys = [], periodStart = null, readOnly = false } = {}) => {
      if (!root) throw new Error('market_readonly_root_missing');
      return createInstance(root, { embedded: true, selectedMarket: marketCode, viewKeys, periodStart, readOnly }).mount();
    },
  });
  const standalone = global.document && global.document.getElementById('market-autonomy-root');
  if (standalone) createInstance(standalone);
})(window);
