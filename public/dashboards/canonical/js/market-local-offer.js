/**
 * @komerce-arch
 * @role          market-autonomy-local-offer-delegation-ui
 * @domain        market-autonomy
 * @layer         ui-workspace
 * @criticality   medium
 * @inputs        authenticated user, server admin context, market-delegation local-offer read model
 * @outputs       local offer exposure controls (services + offres physiques)
 * @depends       /api/admin/dashboard/context, /api/markets/:marketCode/local-stock, /api/market-delegation/markets/:marketCode/local-offer/services, /api/market-delegation/markets/:marketCode/local-offer/physical-offers
 * @used-by       /dashboards/canonical/market-autonomy.html
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      ui_never_grants_more_than_server_actor_capabilities, server_scope_is_authority
 * @impact-areas  admin-dashboard, market-autonomy, market-delegation, local-offer
 * @version       2026-09
 */
'use strict';

/**
 * Même patron exact que market-team.js et market-network.js (IIFE,
 * helpers el()/request(), montage conditionnel sur .kmc-workspace,
 * MutationObserver de remount, capacité absente = section absente).
 *
 * Capacités vérifiées dans le code serveur avant écriture de ce fichier :
 *   - services/market-delegation-local-offer-service.js : lecture ET
 *     bascule d'exposition (services + offres physiques) exigent toutes
 *     deux la même capacité unique local_offer.manage — pas de capacité
 *     read séparée.
 *   - Cette UI ne CRÉE ni ne modifie le contenu (titre/description) d'un
 *     service ou d'une offre physique — ce sont des ressources fournies
 *     ailleurs (admin/provider global). Le seul levier délégué au market
 *     manager est la bascule commercial_exposure ENABLED/DISABLED sur
 *     son propre Market ID (PUT .../services/:id et .../physical-offers/:id,
 *     champ body.commercial_exposure — vérifié dans routes/market-
 *     delegation-local-offer.js, valeurs réelles ENABLED/DISABLED
 *     confirmées dans services/providers-service.js, pas ENABLED/HIDDEN
 *     malgré le nommage de l'action d'audit LOCAL_SERVICE_HIDDEN qui ne
 *     désigne que le libellé du log, jamais la valeur stockée).
 */
(function bootMarketLocalOffer(global) {
  function createInstance(root, { embedded = false, selectedMarket = null, requestImpl = null, receiptReady = true } = {}) {

  let mounting = false;

  function el(tag, className, value) {
    const node = global.document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = String(value);
    return node;
  }

  async function request(url, options = {}) {
    if(requestImpl)return requestImpl(url,options);
    const response = await global.fetch(url, {
      method: options.method || 'GET',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(options.headers || {}),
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

  async function resolveMarketCode() {
    const context = await request('/api/admin/dashboard/context');
    return marketFromContext(context);
  }

  function renderOfferItem(offer, marketCode, kind, canManage, refresh) {
    const card = el('article', 'kmc-team-member');
    const head = el('div', 'kmc-team-member-head');
    const copy = el('div', 'kmc-team-member-copy');
    copy.appendChild(el('strong', '', offer.title));
    copy.appendChild(el('small', '', offer.description || ''));
    head.appendChild(copy);
    head.appendChild(pill(offer.commercial_exposure === 'ENABLED' ? 'Exposé' : 'Masqué', offer.commercial_exposure === 'ENABLED'));
    card.appendChild(head);

    if (canManage) {
      const nextExposure = offer.commercial_exposure === 'ENABLED' ? 'DISABLED' : 'ENABLED';
      const action = el('button', 'kmc-workspace-action is-secondary', nextExposure === 'ENABLED' ? 'Exposer' : 'Masquer');
      action.type = 'button';
      action.addEventListener('click', async () => {
        action.disabled = true;
        try {
          const segment = kind === 'service' ? 'services' : 'physical-offers';
          await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/local-offer/${segment}/${encodeURIComponent(offer.id)}`, {
            method: 'PUT',
            body: { commercial_exposure: nextExposure },
          });
          await refresh();
        } catch (error) {
          global.alert(`${error.message}${error.code ? ` · ${error.code}` : ''}`);
          action.disabled = false;
        }
      });
      card.appendChild(action);
    }
    return card;
  }

  // Stock local : réception déclarée par le responsable pays (pool du marché). 403 = section absente.
  async function appendLocalStock(section, marketCode, refresh) {
    const base = `/api/markets/${encodeURIComponent(marketCode)}/local-stock`;
    let data;
    try {
      data = await request(base);
    } catch (error) {
      if (error.status !== 403) section.appendChild(el('div', 'kmc-team-empty', `${error.message}${error.code ? ` · ${error.code}` : ''}`));
      return;
    }
    const canManage = data.can_manage === true;
    section.appendChild(el('h3', 'kmc-section-title', 'Stock local'));
    section.appendChild(el('p', 'kmc-workspace-note', canManage
      ? 'Déclarer une réception : la quantité s’ajoute au stock du marché. Le relais, le justificatif et la quantité sont tracés.'
      : 'Consultation du stock de ce marché. Les réceptions et l’exposition restent réservées au responsable habilité.'));
    const list = el('div', 'kmc-team-list');
    if (!(data.stock || []).length) list.appendChild(el('div', 'kmc-team-empty', 'Aucun stock local déclaré pour ce Market ID.'));
    (data.stock || []).forEach((row) => {
      const card = el('article', 'kmc-team-member');
      // Stable despite localization, duplicate product names and W3 repaint.
      card.dataset.localStockCard = String(row.product_id);
      const head = el('div', 'kmc-team-member-head');
      const copy = el('div', 'kmc-team-member-copy');
      copy.appendChild(el('strong', '', row.name || row.product_id));
      copy.appendChild(el('small', '', `${row.qty_physical} en stock`));
      head.appendChild(copy);
      head.appendChild(pill(row.commercial_exposure === 'ENABLED' ? 'Exposé' : 'Masqué', row.commercial_exposure === 'ENABLED'));
      card.appendChild(head);
      if (canManage) {
      const next = row.commercial_exposure === 'ENABLED' ? 'DISABLED' : 'ENABLED';
      const btn = el('button', 'kmc-workspace-action is-secondary', next === 'ENABLED' ? 'Exposer' : 'Masquer');
      btn.type = 'button';
      btn.dataset.localStockExpose = '';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await request(`${base}/${encodeURIComponent(row.product_id)}/exposure`, { method: 'PUT', body: { commercial_exposure: next } });
          await refresh();
        } catch (error) { global.alert(`${error.message}${error.code ? ` · ${error.code}` : ''}`); btn.disabled = false; }
      });
      card.appendChild(btn);
      }
      list.appendChild(card);
    });
    section.appendChild(list);
    if (!canManage) return;
    if(!receiptReady){section.appendChild(el('p','kmc-workspace-note','Réception indisponible : la reprise sécurisée du navigateur est requise.'));return;}

    const form = el('form', 'kmc-team-invite');
    const field = (name, placeholder, type = 'text') => {
      const input = el('input');
      input.name = name; input.placeholder = placeholder; input.type = type; input.required = name !== 'note';
      form.appendChild(input);
      return input;
    };
    // Recherche par nom, référence ou SKU ; l'identifiant technique reste la valeur de la liste.
    const search = field('product_search', 'Produit : nom, référence ou SKU', 'search');
    search.required = false; search.autocomplete = 'off';
    const choice = (name, label, required) => {
      const select = el('select'); select.name = name; select.required = required;
      select.setAttribute('aria-label', label); form.appendChild(select); return select;
    };
    const fill = (select, options) => select.replaceChildren(...options.map(([value, text]) => { const o = el('option', '', text); o.value = value; return o; }));
    const product = choice('product_id', 'Produit', true);
    const sku = choice('sku_id', 'SKU (traçabilité économique)', false);
    fill(product, [['', 'Recherchez puis choisissez un produit']]);
    fill(sku, [['', 'SKU non précisé']]);
    let found = []; let run = 0; let timer = null;
    const showSkus = () => {
      const skus = (found.find((p) => p.id === product.value) || {}).skus || [];
      const exact = skus.length === 1 ? skus[0] : skus.find((k) => String(k.sku).toUpperCase() === search.value.trim().toUpperCase());
      fill(sku, [['', 'SKU non précisé'], ...skus.map((k) => [k.id, [k.sku, ...Object.values(k.options || {})].filter(Boolean).join(' · ')])]);
      sku.value = exact ? exact.id : '';
    };
    const lookup = async () => {
      const term = search.value.trim(); run += 1; const mine = run;
      if (term.length < 2) return;
      try {
        const out = await request(`${base}/products?search=${encodeURIComponent(term)}`);
        if (mine !== run) return;
        found = out.products || [];
        fill(product, [['', found.length ? `Choisir parmi ${found.length} produit(s)${out.more ? ' — précisez la recherche' : ''}` : 'Aucun produit actif trouvé'], ...found.map((p) => [p.id, `${p.name} · ${p.product_ref}`])]);
        product.value = found.length === 1 ? found[0].id : ''; showSkus();
      } catch (error) { if (mine === run) fill(product, [['', error.message]]); }
    };
    search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(lookup, 300); });
    search.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); clearTimeout(timer); void lookup(); } });
    product.addEventListener('change', showSkus);
    const relais = el('select');
    relais.name = 'relais_id'; relais.required = true;
    (data.relais || []).forEach((r) => { const o = el('option', '', r.name || r.id); o.value = r.id; relais.appendChild(o); });
    form.appendChild(relais);
    const qty = field('qty_received', 'Quantité reçue', 'number');
    qty.min = '1'; qty.step = '1';
    const proof = field('proof_ref', 'Justificatif (réf. bon de livraison)');
    const note = field('note', 'Note (facultatif)');
    const submit = el('button', 'kmc-workspace-action', 'Déclarer la réception');
    submit.type = 'submit';
    form.appendChild(submit);
    // Une clé par tentative de saisie : un double clic rejoue la même réception sans doublon.
    let key = global.crypto && global.crypto.randomUUID ? global.crypto.randomUUID() : String(Date.now()) + Math.random();
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await request(`${base}/receipts`, {
          method: 'POST',
          label: product.selectedOptions[0] ? product.selectedOptions[0].textContent : '',
          headers: { 'Idempotency-Key': key },
          body: { product_id: product.value.trim(), sku_id: sku.value.trim() || undefined, relais_id: relais.value, qty_received: Number(qty.value), proof_ref: proof.value.trim(), note: note.value.trim() || undefined },
        });
        key = null;
        await refresh();
      } catch (error) { global.alert(`${error.message}${error.code ? ` · ${error.code}` : ''}`); submit.disabled = false; }
    });
    section.appendChild(form);
  }

  async function mountLocalOffer() {
    if (mounting || root.querySelector('[data-market-local-offer]') || !root.classList.contains('kmc-workspace')) return;
    mounting = true;
    try {
      const marketCode = await resolveMarketCode();
      if (!marketCode) return;

      let servicesData = null;
      let servicesError = null;
      try {
        servicesData = await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/local-offer/services`);
      } catch (error) {
        if (error.status === 403) servicesError = 'absent';
        else servicesError = error;
      }

      let offersData = null;
      let offersError = null;
      try {
        offersData = await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/local-offer/physical-offers`);
      } catch (error) {
        if (error.status === 403) offersError = 'absent';
        else offersError = error;
      }

      // local_offer.manage est une capacité unique pour les deux read
      // models : soit les deux réussissent, soit les deux 403 ensemble —
      // ce cas double-absent reste géré explicitement (jamais de section
      // vide affichée sans raison).
      const onlyStock = servicesError === 'absent' && offersError === 'absent';

      const section = el('section', 'kmc-section kmc-team-section');
      section.dataset.marketLocalOffer = '';
      section.appendChild(el('h2', 'kmc-section-title', 'Offre locale'));
      section.appendChild(el('p', 'kmc-workspace-note', 'Exposer ou masquer les services et offres physiques déjà fournis, uniquement pour ce Market ID. Le contenu (titre, description) reste géré par le fournisseur.'));

      const refresh = async () => {
        section.remove();
        await mountLocalOffer();
      };

      if (servicesData) {
        const canManage = (servicesData.actor_capabilities || []).includes('local_offer.manage');
        const summary = el('div', 'kmc-team-summary');
        summary.appendChild(pill('Services', true));
        summary.appendChild(pill(`${(servicesData.services || []).filter(s => s.commercial_exposure === 'ENABLED').length} exposés`));
        summary.appendChild(pill(`${(servicesData.services || []).filter(s => s.commercial_exposure !== 'ENABLED').length} masqués`));
        section.appendChild(summary);

        const list = el('div', 'kmc-team-list');
        if (!(servicesData.services || []).length) list.appendChild(el('div', 'kmc-team-empty', 'Aucun service rattaché à ce Market ID.'));
        (servicesData.services || []).forEach(s => list.appendChild(renderOfferItem(s, marketCode, 'service', canManage, refresh)));
        section.appendChild(list);
      } else if (servicesError && servicesError !== 'absent') {
        section.appendChild(el('div', 'kmc-team-empty', `${servicesError.message}${servicesError.code ? ` · ${servicesError.code}` : ''}`));
      }

      if (offersData) {
        const canManage = (offersData.actor_capabilities || []).includes('local_offer.manage');
        const summary = el('div', 'kmc-team-summary');
        summary.appendChild(pill('Offres physiques', true));
        summary.appendChild(pill(`${(offersData.physical_offers || []).filter(o => o.commercial_exposure === 'ENABLED').length} exposées`));
        summary.appendChild(pill(`${(offersData.physical_offers || []).filter(o => o.commercial_exposure !== 'ENABLED').length} masquées`));
        section.appendChild(summary);

        const list = el('div', 'kmc-team-list');
        if (!(offersData.physical_offers || []).length) list.appendChild(el('div', 'kmc-team-empty', 'Aucune offre physique rattachée à ce Market ID.'));
        (offersData.physical_offers || []).forEach(o => list.appendChild(renderOfferItem(o, marketCode, 'physical-offer', canManage, refresh)));
        section.appendChild(list);
      } else if (offersError && offersError !== 'absent') {
        section.appendChild(el('div', 'kmc-team-empty', `${offersError.message}${offersError.code ? ` · ${offersError.code}` : ''}`));
      }

      const beforeStock = section.children.length;
      await appendLocalStock(section, marketCode, refresh);
      if (onlyStock && section.children.length === beforeStock) return;
      root.appendChild(section);
    } finally {
      mounting = false;
    }
  }

  if (!embedded) {
    const observer = new MutationObserver(() => { void mountLocalOffer(); });
    observer.observe(root, { childList: true, attributes: true, attributeFilter: ['class'] });
    void mountLocalOffer();
  }
  return Object.freeze({ mount: mountLocalOffer });
  }

  global.KomerceMarketLocalOffer = Object.freeze({
    mount: ({ root, marketCode = null, requestImpl = null, receiptReady = true } = {}) => {
      if (!root) throw new Error('market-local-offer_root_missing');
      return createInstance(root, { embedded: true, selectedMarket: marketCode, requestImpl, receiptReady }).mount();
    },
  });
  const standalone = global.document && global.document.getElementById('market-autonomy-root');
  if (standalone) createInstance(standalone);
})(window);
