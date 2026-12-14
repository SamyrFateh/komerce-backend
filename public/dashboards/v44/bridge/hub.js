/* V44 Hub: server projection and action dispatch for the frozen embedded engine. */
(function () {
  'use strict';

  const READ_ONLY = new Set([
    'view', 'open', 'close-tab', 'dir-back', 'dir-jump', 'drawer', 'drawer-mode', 'close-drawer',
    'search', 'choice', 'v12-panel', 'v14-physical', 'v14-purchase', 'v21-management', 'v19-follow',
    'dispatch-mode', 'pack-withdraw-mode', 'phone-toggle', 'phone-resume', 'hub-tab-focus',
    'hub-tab-close', 'hub-tab-others', 'v44-hub-alerts', 'hub-review-tab',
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
    let bannerText = '';
    let bannerObserver = null;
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
      // Bandeau du shell : « Consultation · lecture seule » est le libellé figé de la maquette (réécrit à chaque navigation) ; un responsable
      // de marché qui détient des gestes d'exécution sur ce Hub n'est pas en consultation seule (le serveur reste l'autorité de chaque geste).
      try {
        const held = fresh._hub.exec ? [...new Set(Object.values(fresh._hub.exec).flat())].sort() : [];
        const banner = window.parent.document.getElementById('integrated-label');
        if (banner && held.length) {
          bannerText = 'Gestes d’exécution délégués · ' + held.join(' + ');
          const apply = () => { if (window.frameElement?.offsetParent && banner.textContent !== bannerText) banner.textContent = bannerText; };
          apply();
          if (!bannerObserver) {
            bannerObserver = new window.parent.MutationObserver(apply);
            bannerObserver.observe(banner, { childList: true, characterData: true, subtree: true });
          }
        }
      } catch { /* bandeau facultatif */ }
      applyScope(requested || filter);
      if (!hydrated) {
        integratedHubScope = 'server|' + fresh.actor + '|' + filter;
        hubTabRestore(integratedHubScope);
        hydrated = true;
      }
      tabs = tabs.filter(hubTabAllowed);
      if (!window.KomerceV44HubPost.keepView(view,tabs)) view = 'board';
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
    // Reuse the V43 contract controls inside the corresponding native V44 panels.
    let auxiliaryBusy = false;
    const departures = new Map();
    const V = window.V43HubViews;
    const findPo = id => S._hub.pos.find(p => p.reference === id && marketOK(p.market));
    const message = result => (result.code ? result.code + ' · ' : '') + result.message;
    // Responsable de marché : droits par capability effective (S._hub.exec), jamais par rôle. Les gestes d'achat restent réservés
    // à l'agent Hub ; la réception au scan et le code physique sont offerts par execution.parcel.receive (panneau data-v44-rmr).
    const operator = () => Boolean(S._hub?.exec);
    const SHIP_GESTURES = new Set(['new-box', 'scan-unit', 'add-unit', 'scan-remove', 'remove-unit', 'verify-box', 'seal',
      'shipment-open', 'shipment-attach', 'shipment-detach', 'identify-box', 'release-box']);
    const heldHere = capability => !operator() ? false : (filter === 'ALL' ? S._hub.exec[capability].length > 0
      : S._hub.exec[capability].includes(filter));
    const shipWritable = () => !blocked && S._hub.canWrite && !hubConsultation && (!operator() || heldHere('ship'));
    const writable = () => shipWritable() && !operator();
    const allowedGesture = name => !operator() || (SHIP_GESTURES.has(name) && heldHere('ship'));
    const openPrint = url => window.frameElement.dispatchEvent(new window.parent.CustomEvent('v44-hub-print', { bubbles: true, detail: url }));
    const field = (node, selector) => node.querySelector(selector)?.value || '';
    const buttonFor = (node, selector) => node.querySelector(selector);
    const setDataDo = (node, attribute, id = '') => {
      for (const button of node.querySelectorAll('button[' + attribute + ']')) {
        button.dataset.do = button.getAttribute(attribute);
        button.dataset.id = id;
      }
    };

    async function receipt(panel, target) {
      panel.dataset.r1 = 'receipt';
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      status.textContent = 'Lecture du contrôle qualité…';
      panel.replaceChildren(status);
      const current = () => panel.isConnected && view === target.reference && marketOK(target.market);
      try {
        const supply = await W.run(fetch, W.readSupply(target.market));
        if (!current()) return;
        if (!supply.ok) throw new Error(message(supply));
        if (supply.data?.market?.code !== target.market ||
            typeof supply.data?.supplier_quality_v3_enabled !== 'boolean') {
          throw new Error('Disponibilité du contrôle qualité non projetée.');
        }
        // The V3 reader itself is gated by this server feature flag. A disabled
        // feature uses the existing legacy receipt contract, not a failed V3 call.
        let legacy = supply.data.supplier_quality_v3_enabled === false;
        if (!legacy) {
          const eligibility = await W.run(fetch, W.readReceiptChecks(target.market, target.id));
          if (!current()) return;
          if (!eligibility.ok) throw new Error(message(eligibility));
          if (typeof eligibility.data?.eligible !== 'boolean') throw new Error('Éligibilité de réception non projetée.');
          legacy = !eligibility.data.eligible;
        }
        let rows;
        if (legacy) {
          const receivable = await W.run(fetch, W.readReceivable());
          if (!current()) return;
          if (!receivable.ok) throw new Error(message(receivable));
          const matches = (receivable.data?.purchase_orders || []).filter(po => po.purchase_order_id === target.id);
          if (matches.length !== 1) throw new Error('PO absente ou ambiguë dans les réceptions à traiter.');
          const active = matches[0].lines.filter(line => line.remaining_quantity > 0);
          const skus = active.map(line => line.product_sku_id);
          if (new Set(skus).size !== skus.length || active.some(line =>
            !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(line.product_sku_id || '') ||
            !Number.isSafeInteger(line.remaining_quantity))) throw new Error('Variante ou quantité serveur non univoque.');
          rows = active.map(line => ({ sku: line.product_sku_id, product: line.product_name, quantity: line.remaining_quantity }));
        } else {
          rows = V.receiptRows(supply.data, target);
        }
        if (!rows.length) throw new Error('Aucune quantité supplémentaire à contrôler.');
        panel.innerHTML = V.receiptPanel(rows);
        const submit = buttonFor(panel, '[data-quality-submit]');
        submit.dataset.do = legacy ? 'receive-legacy' : 'receive-quality';
        submit.dataset.id = target.reference;
        function payload() {
          const values = rows.map((row, i) => {
            const line = panel.querySelector('[data-quality-row="' + i + '"]');
            const proof = panel.querySelector('[data-quality-proof="' + i + '"]');
            return {
              choice: field(line, 'input[type=radio]:checked'), good: field(line, '[data-quality-good]'),
              bad: field(line, '[data-quality-bad]'), confirmed: !!proof.querySelector('[data-quality-confirmed]')?.checked,
              mode: field(proof, '[data-quality-mode]'), proof: field(proof, '[data-quality-code]'),
            };
          });
          const checked = V.receiptPayload(rows, values, field(panel, '[data-quality-reference]').trim(),
            !!panel.querySelector('[data-quality-physical]')?.checked);
          if (!legacy) return checked;
          if (checked.observations.some(observation => observation.rejected_quantity > 0)) {
            throw new Error('La réception historique ne traite pas les articles en défaut.');
          }
          return {
            reference: checked.reference,
            contents: checked.observations.filter(observation => observation.received_quantity > 0).map(observation => ({
              purchase_order_id: target.id,
              product_sku_id: observation.product_sku_id,
              quantity: observation.received_quantity,
              evidence_method: observation.evidence_method,
              ...(observation.evidence_code ? { evidence_code: observation.evidence_code } : {}),
              ...(observation.evidence_ref ? { evidence_ref: observation.evidence_ref } : {}),
            })),
          };
        }
        panel.r1Context = () => ({ market: target.market, id: target.id, current, payload: payload() });
        const sync = () => {
          try { payload(); submit.disabled = !writable(); }
          catch { submit.disabled = true; }
        };
        panel.addEventListener('input', sync);
        panel.addEventListener('change', sync);
        sync();
      } catch (error) {
        if (current()) status.textContent = error.message;
      }
    }

    async function supplierReturns(labels, target) {
      const holder = document.createElement('section');
      holder.className = 'card';
      holder.dataset.r1 = 'returns';
      const current = () => holder.isConnected && view === target.reference && marketOK(target.market);
      labels.before(holder);
      const readChecks = () => W.run(fetch, W.readReceiptChecks(target.market, target.id));
      const first = await readChecks();
      if (!current()) return;
      if (!first.ok || first.data?.eligible !== true) { holder.remove(); return; }
      let rows;
      try { rows = V.supplierReturnRows(first.data); }
      catch (error) { holder.textContent = error.message; return; }
      if (!rows.length) { holder.remove(); return; }
      holder.innerHTML = V.supplierReturnPanel(rows);
      const syncReturns = () => {
        for (const row of holder.querySelectorAll('[data-return-row]')) {
          const send = row.querySelector('[data-return-submit]');
          if (!send) continue;
          try {
            V.supplierReturnPayload(rows[Number(row.dataset.returnRow)], field(row, '[data-return-ref]'),
              field(row, '[data-return-qty]'), !!row.querySelector('[data-return-confirm]')?.checked);
            send.disabled = !writable() || G.isBusy() || auxiliaryBusy;
          } catch { send.disabled = true; }
        }
      };
      holder.addEventListener('input', syncReturns);
      holder.addEventListener('change', syncReturns);
      syncReturns();
      holder.addEventListener('click', async event => {
        const button = event.target.closest('[data-return-submit]');
        if (!button || !current() || !writable() || auxiliaryBusy || G.isBusy()) return;
        const row = button.closest('[data-return-row]');
        const source = rows[Number(row.dataset.returnRow)];
        let payload;
        try {
          payload = V.supplierReturnPayload(source, field(row, '[data-return-ref]'), field(row, '[data-return-qty]'),
            !!row.querySelector('[data-return-confirm]')?.checked);
        } catch (error) { return report(error.message, true); }
        auxiliaryBusy = true;
        button.disabled = true;
        try {
          const result = await W.run(fetch, W.supplierReturn(target.market, source.line, payload));
          if (!result.ok) {
            if (!result.status || result.status >= 500) blocked = true;
            return report(message(result), true);
          }
          try {
            const readback = await readChecks();
            if (!readback.ok) throw new Error(message(readback));
            const confirmed = V.supplierReturnRows(readback.data).find(item => item.line === source.line);
            if (!confirmed || confirmed.returned < source.returned + payload.quantity) throw new Error('Retour non confirmé.');
            await reread();
            report('Retour physique attesté et relu.');
          } catch {
            blocked = true;
            report('Retour envoyé ; relecture non confirmée. Ne pas rejouer le geste.', true);
          }
        } finally {
          auxiliaryBusy = false;
          if (button.isConnected) button.disabled = false;
        }
      });
    }

    function departure(head, market) {
      head.dataset.r1 = 'departure';
      const panels = app.querySelectorAll('.dispatch-panel');
      if (panels.length !== 2) return;
      const nativeCreate = app.querySelector('[data-do="new-ship"]');
      if (nativeCreate) nativeCreate.hidden = true;
      const draw = () => {
        const selected = departures.get(market) || '';
        const parts = V.departurePanel({ ...S._hub, canWrite: shipWritable() }, market, selected);
        head.innerHTML = parts.create + parts.nav;
        panels[0].innerHTML = parts.current;
        const handover = panels[0].querySelector('a[data-do="handover"]');
        if (handover) {
          const entry = new URL('/admin', window.parent.location.origin);
          entry.hash = new URLSearchParams({ shippingMarket: market, shipment: selected }).toString();
          handover.href = entry.href;
        }
        panels[1].innerHTML = parts.available;
        setDataDo(head, 'data-c14');
        setDataDo(panels[1], 'data-c14');
        head.querySelector('[data-c14-select]').addEventListener('change', event => {
          departures.set(market, event.target.value);
          draw();
        });
        for (const panel of [head, panels[1]]) {
          panel.r1Departure = name => {
            const reference = name === 'shipment-open' ? '' : selected;
            const code = field(panels[1], '[data-c14-scan]');
            return { market, reference, code, current: () => panel.isConnected && marketOK(market) &&
              (name === 'shipment-open' ? true :
                departures.get(market) === reference && field(panels[1], '[data-c14-scan]') === code) };
          };
        }
      };
      draw();
    }

    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    async function openPurchaseLines() {
      const data = await fetchJson('/api/purchasing/open-lines');
      const groups = [];
      for (const group of data.groups) {
        const market = group.market_code;
        if (!S._hub.markets.includes(market) || !marketOK(market) ||
            !uuid.test(group.supplier_id) || typeof group.procurement_hub_ref !== 'string' ||
            !group.procurement_hub_ref.trim()) continue;
        const byOrder = new Map();
        for (const line of group.lines) {
          if (!uuid.test(line.order_id) || !uuid.test(line.line_id) || line.market_code !== market ||
              line.groupable !== true || line.cancelled !== false || line.purchase_order_id !== null) continue;
          if (!byOrder.has(line.order_id)) byOrder.set(line.order_id, []);
          byOrder.get(line.order_id).push(line);
        }
        for (const [order, lines] of byOrder) groups.push({
          order, market, reference: lines[0].order_reference,
          supplier: group.supplier_name, lines,
          payload: { supplier_id: group.supplier_id, procurement_hub_ref: group.procurement_hub_ref,
            line_ids: lines.map(line => line.line_id).sort() },
        });
      }
      return groups;
    }

    function mountPreparation() {
      if (view !== 'board' || !writable() || S._hub.rights?.po !== true ||
          app.querySelector('[data-v44-purchase-preparation]')) return;
      const panel = document.createElement('details');
      panel.className = 'card';
      panel.dataset.v44PurchasePreparation = '';
      const title = document.createElement('summary');
      title.textContent = 'Achats à préparer';
      const list = document.createElement('div');
      list.setAttribute('aria-live', 'polite');
      panel.append(title, list);
      app.prepend(panel);
      const current = () => panel.isConnected && view === 'board' && writable() && S._hub.rights?.po === true;

      async function prepare(group, button) {
        if (!current() || !panel.open || !marketOK(group.market) || auxiliaryBusy || G.isBusy()) return;
        auxiliaryBusy = true;
        button.disabled = true;
        let sent = false;
        try {
          const fresh = await openPurchaseLines();
          if (!current() || !panel.open) return;
          const matches = fresh.filter(candidate => candidate.order === group.order && candidate.market === group.market &&
            JSON.stringify(candidate.payload) === JSON.stringify(group.payload));
          if (matches.length !== 1) {
            button.remove();
            return report('Les lignes ont changé. Rouvrez les achats à préparer.', true);
          }
          sent = true;
          const result = await W.run(fetch, W.preparePo(group.payload));
          if (!result.ok) {
            if (!result.status || result.status >= 500) blocked = true;
            return report(message(result), true);
          }
          const id = result.data?.purchase_order?.id;
          if (!uuid.test(id)) throw new Error('Brouillon sans identifiant relisible.');
          const proof = await fetchJson('/api/purchasing/po/' + id);
          if (proof.purchase_order?.id !== id || proof.purchase_order.status !== 'draft' || proof.purchase_order.supplier_id !== group.payload.supplier_id ||
              proof.purchase_order.procurement_hub_ref !== group.payload.procurement_hub_ref ||
              proof.lines?.length !== group.payload.line_ids.length || proof.lines.some(line => line.order_id !== group.order) ||
              JSON.stringify(proof.lines.map(line => line.line_id).sort()) !== JSON.stringify(group.payload.line_ids)) {
            throw new Error('Le brouillon relu ne correspond pas à la commande.');
          }
          await reread();
          const prepared = S._hub.pos.find(po => po.id === id && po.market === group.market && marketOK(po.market));
          if (view === 'board' && prepared && hubTabAllowed(prepared.reference)) open(prepared.reference);
          report('Brouillon préparé.');
        } catch (error) {
          if (sent) blocked = true;
          report(sent ? 'Résultat à vérifier avant toute nouvelle préparation. ' + error.message : error.message, true);
        } finally {
          auxiliaryBusy = false;
          if (button.isConnected) button.disabled = blocked;
        }
      }

      let loadSequence = 0;
      panel.addEventListener('toggle', async () => {
        const sequence = ++loadSequence;
        if (!panel.open || !current()) return;
        list.textContent = 'Lecture des lignes à acheter…';
        try {
          const groups = await openPurchaseLines();
          if (!current() || !panel.open || sequence !== loadSequence) return;
          list.replaceChildren();
          if (!groups.length) list.textContent = 'Aucune ligne à préparer.';
          for (const group of groups) {
            const row = document.createElement('div');
            row.className = 'list-row';
            const description = document.createElement('p');
            description.textContent = [group.reference, group.market, group.supplier,
              ...group.lines.map(line => line.product_name + ' × ' + line.effective_quantity)].join(' · ');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'primary';
            button.dataset.v44PrepareOrder = group.order;
            button.textContent = 'Préparer la PO';
            button.addEventListener('click', () => void prepare(group, button));
            row.append(description, button);
            list.append(row);
          }
        } catch (error) {
          if (current() && sequence === loadSequence) list.textContent = error.message;
        }
      });
    }

    // A manual purchase without a supplier quote needs actual prices, currencies and
    // seller allocations. Reuse the canonical purchase form, never synthesize its values.
    function manualCaptureRequired(detail) {
      const po = detail.purchase_order;
      const qualified = po.trigger_mode !== 'auto' && ['local','whatsapp'].includes(po.supplier_platform) && po.supplier_system_key !== 'central_hub';
      return qualified || (po.trigger_mode === 'manual' &&
        detail.lines.some(line => line.expected_unit_price == null || !line.supplier_currency));
    }

    function mountManualCapture(panel, po, detail, current, read) {
      const form = window.KomerceCanonicalPurchasingWorkspace?.renderConfirmForm;
      if (typeof form !== 'function') throw new Error('Formulaire d’achat détaillé indisponible.');
      const fingerprint = data => JSON.stringify({
        po: [data.purchase_order.id, data.purchase_order.status, data.purchase_order.trigger_mode, data.purchase_order.sent_at],
        lines: data.lines.map(line => [line.line_id, line.market_code, line.quantity, line.cancelled, line.confirmed_quantity,
          line.expected_unit_price, line.supplier_currency, line.simulation_scope]),
        recipe: data.g6_recipe?.eligible === true,
      });
      const snapshot = fingerprint(detail);
      const simulated = detail.lines.every(line => line.simulation_scope === 'G6-BUYER');
      const feedback = document.createElement('p');
      feedback.setAttribute('data-workspace-feedback', '');
      feedback.setAttribute('role', 'status');
      const slot = document.createElement('section');
      slot.dataset.purchasingPo = po.id;
      panel.replaceChildren(feedback, slot);
      const busy = new Set();
      form(document, slot, detail.purchase_order, detail.lines, {
        root: panel, busy, embedded: true,
        async act(button, lock, spec) {
          if (!current() || auxiliaryBusy || G.isBusy()) {
            busy.delete(lock); button.disabled = true;
            return report('Dossier d’achat modifié ou occupé. Relisez le dossier.', true);
          }
          auxiliaryBusy = true;
          let sent = false;
          try {
            const fresh = await read();
            if (!current() || !fresh || !manualCaptureRequired(fresh) || fingerprint(fresh) !== snapshot)
              throw new Error('Dossier d’achat modifié. Relisez le dossier.');
            const ids = detail.lines.map(line => line.line_id);
            const payload = spec.body;
            if (lock !== 'confirm' || spec.url !== '/api/purchasing/po/' + po.id + '/confirm' ||
                !Array.isArray(payload?.lines) || payload.lines.length !== ids.length ||
                new Set(payload.lines.map(line => line.purchase_line_id)).size !== ids.length ||
                payload.lines.some(line => !ids.includes(line.purchase_line_id)) ||
                (simulated ? payload.simulated !== true : payload.simulated !== undefined))
              throw new Error('Confirmation hors du dossier courant.');
            sent = true;
            const result = await W.run(fetch, { method: 'POST', url: spec.url, body: payload });
            if (!result.ok) {
              if (!result.status || result.status >= 500) blocked = true;
              return report(message(result), true);
            }
            await reread();
            report('Confirmation enregistrée ; lecture rafraîchie.');
          } catch (error) {
            if (sent) blocked = true;
            report(error.message, true);
          } finally {
            busy.delete(lock);
            auxiliaryBusy = false;
            if (button.isConnected) button.disabled = blocked || !current() || sent;
          }
        },
      });
    }

    async function mountSupplierSimulation(panel, po) {
      const current = () => panel.isConnected && view === po.reference && marketOK(po.market) && writable();
      const read = async () => {
        const detail = await fetchJson('/api/purchasing/po/' + po.id);
        const header = detail.purchase_order;
        const lines = detail.lines;
        if (header?.id !== po.id || header.status !== 'notified' ||
            header.trigger_mode === 'auto' || !lines?.length ||
            lines.some(line => line.market_code !== po.market ||
              line.cancelled !== false || !uuid.test(line.line_id))) return null;
        const scopes = new Set(lines.map(line => line.simulation_scope || null));
        const local=scopes.has('G6-LOCAL')&&detail.local_recipe?.scope==='G6-LOCAL'&&detail.local_recipe?.eligible===true;
        if (scopes.size !== 1 || (!scopes.has(null) && !local &&
            (!scopes.has('G6-BUYER') || detail.g6_recipe?.eligible !== true))) return null;
        return detail;
      };
      try {
        const detail = await read();
        if (!current() || !detail) return;
        const local=detail.local_recipe?.scope==='G6-LOCAL'&&detail.local_recipe?.eligible===true&&detail.lines.every(line=>line.simulation_scope==='G6-LOCAL');
        const qualifiedHuman=local&&detail.local_recipe?.qualified_human===true;
        if(qualifiedHuman&&(!manualCaptureRequired(detail)||detail.lines.length!==1||!uuid.test(detail.purchase_order.supplier_id)))return;
        if (manualCaptureRequired(detail)&&!qualifiedHuman) {
          if(local)return; // A qualified vendor must be admitted by the server.
          mountManualCapture(panel, po, detail, current, read);
          return;
        }
        // The original fixed-quote simulation is unchanged and remains recipe-only.
        if (!local&&(detail.g6_recipe?.eligible !== true || !detail.lines.every(line => line.simulation_scope === 'G6-BUYER'))) return;
        const confirming = Boolean(detail.purchase_order.sent_at);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'primary';
        button.dataset.v44VendorSimulation = confirming ? 'confirm' : 'sent';
        button.textContent = confirming ? 'Confirmer l’achat fournisseur simulé' : 'Attester l’envoi fournisseur simulé';
        const note = document.createElement('p');
        note.textContent = qualifiedHuman?'Recette locale isolée · vendeur qualifié exact · aucun contact fournisseur ni paiement externe.':local?'Recette locale isolée · aucun contact fournisseur.':'Recette staging · aucun contact fournisseur.';
        panel.replaceChildren(note, button);
        button.addEventListener('click', async () => {
          if (!current() || auxiliaryBusy || G.isBusy()) return;
          auxiliaryBusy = true;
          button.disabled = true;
          let sent = false;
          try {
            const fresh = await read();
            if (!current()) return;
            const scoped=fresh&&(local?fresh.local_recipe?.scope==='G6-LOCAL'&&fresh.local_recipe?.eligible===true&&fresh.lines.every(line=>line.simulation_scope==='G6-LOCAL'):fresh.g6_recipe?.eligible===true&&fresh.lines.every(line=>line.simulation_scope==='G6-BUYER'));
            if (!scoped || (local&&Boolean(fresh.local_recipe?.qualified_human)!==qualifiedHuman) || (qualifiedHuman?(fresh.lines.length!==1||fresh.purchase_order.supplier_id!==detail.purchase_order.supplier_id||!manualCaptureRequired(fresh)):manualCaptureRequired(fresh)) ||
                Boolean(fresh.purchase_order.sent_at) !== confirming ||
                (confirming && fresh.purchase_order.supplier_order_id !== (local?'SIM-LOCAL-':'SIM-STAGING-') + po.id))
              throw new Error('Dossier fournisseur modifié. Relisez le dossier.');
            const lines = confirming ? fresh.lines.map(line => {
              if (!Number.isSafeInteger(Number(line.quantity)) || Number(line.quantity) <= 0 ||
                  !(Number(line.expected_unit_price) > 0) || !/^[A-Z]{3}$/.test(line.supplier_currency || ''))
                throw new Error('Quantité, prix ou devise fournisseur indisponible.');
              return { purchase_line_id: line.line_id, confirmed_quantity: Number(line.quantity),...(qualifiedHuman?{confirmed_unit_price:Number(line.expected_unit_price),confirmed_currency:line.supplier_currency}:{}) };
            }) : null;
            sent = true;
            const result = await W.run(fetch, W.simulateVendor(po.id, lines, local?'G6-LOCAL':undefined,qualifiedHuman&&confirming?fresh.purchase_order.supplier_id:null));
            if (!result.ok) {
              if (!result.status || result.status >= 500) blocked = true;
              return report(message(result), true);
            }
            await reread();
            report('Étape fournisseur simulée enregistrée.');
          } catch (error) {
            if (sent) blocked = true;
            report(error.message, true);
          } finally {
            auxiliaryBusy = false;
            if (button.isConnected) button.disabled = blocked;
          }
        });
      } catch {
        // Detail may be unavailable to a consultation role. The original form
        // and its own server authorization remain authoritative.
      }
    }

    // Both operational Hub profiles: agent and Hub director with actual grants.
    // Central and delegated consultation remain unchanged.
    let hubPostMode = 'work', hubPostFilter = null;
    const hubReadingView = () => ['exceptions','archive'].includes(view) || view.startsWith('ex:') || (view==='board' && hubPostMode==='follow');
    function syncHubScannerContext(){
      const reading=hubReadingView();
      app.toggleAttribute?.('data-v44-hub-reading',reading);
      if(reading)scannerEnabled=false;
    }
    const dossierTasks = new Map();
    function mountHubPost() {
      if (view !== 'board' || !(isAgent() || isDir()) || operator() || hubConsultation || !app.querySelector('.board')) return;
      app.dataset.v44MockView=hubPostMode==='operations'?'operations':hubPostMode==='follow'?'follow':'work';
      syncHubScannerContext();
      window.KomerceV44HubPost?.mount(app, hubPostMode, mode => {
        if(auxiliaryBusy||G.isBusy())return;
        hubPostMode = mode;
        hubPostFilter = null;
        mountHubPost();
      }, hubPostFilter, filter => {
        hubPostFilter = filter;
        mountHubPost();
      });
    }

    function mountContracts() {
      if (!V || !S._hub) return;
      app.dataset.v44MockView=String(view);
      syncHubScannerContext();
      // Frozen V44 removes the exceptions/archive controls from the toolbar.
      // Restore real native view commands for operational Hub profiles only.
      // The shell clicks these controls; no endpoint or write is introduced.
      if ((isAgent() || isDir()) && !operator() && !hubConsultation) {
        const header=app.querySelector('.v22nav .top');
        if(header && !header.querySelector('[data-v44-hub-native-navigation]')){
          const nav=app.ownerDocument.createElement('span');
          nav.dataset.v44HubNativeNavigation='';
          // Keep the native commands attached for the agent's sidebar.
          nav.hidden=isAgent();
          for(const [id,label] of [['exceptions','Exceptions opérationnelles'],['archive','Historique PO']]){
            const control=app.ownerDocument.createElement('button');
            control.type='button';control.className='pill';
            control.dataset.do='view';control.dataset.id=id;control.textContent=label;
            if(view===id)control.setAttribute('aria-current','page');
            nav.append(control);
          }
          header.append(nav);
        }
      }
      mountHubPost();
      mountPreparation();
      // Project exact group keys rather than parsing the frozen renderer's labels.
      const physicalPresentation=window.KomerceV44LogisticsPresentation;
      if(physicalPresentation){
        for(const button of app.querySelectorAll('.ticket[data-do="open"][data-id^="pack:"],.ticket[data-do="open"][data-id^="ship:"]')){
          const key=button.dataset.id.slice(5);
          if(key.split('|').length!==3||!marketOK(key.split('|')[0]))continue;
          const title=button.querySelector(':scope > strong');
          if(title)title.textContent=physicalPresentation.boxContext(key);
        }
        for(const option of app.querySelectorAll('#packFilter option')){
          const key=option.value;
          if(key.split('|').length===3&&marketOK(key.split('|')[0]))option.textContent=physicalPresentation.boxContext(key);
        }
      }
      if(view.startsWith('pack:')){
        const presentation=window.KomerceV44LogisticsPresentation;
        const other=app.querySelector('.other-boxes'),summary=other?.querySelector(':scope > summary');
        const lookup=node=>{const ref=node.querySelector('b.code')?.textContent?.trim();return S.boxes.find(b=>b.id===ref&&marketOK(b.group.split('|')[0])&&(packFilter==='ALL'||b.group===packFilter));};
        const cards=[...app.querySelectorAll('.workspace-box')];
        if(presentation&&summary){
          const rows=[...other.querySelectorAll('.workspace-box')].map(lookup).filter(Boolean);
          // Count the exact cards shown, never label closed boxes as open.
          if(rows.length===other.querySelectorAll('.workspace-box').length)summary.textContent=presentation.boxSummary(rows);
        }
        for(const node of cards){
          const b=lookup(node);
          if(!presentation||!b)continue;
          const identity=node.querySelector('b.code'),meta=identity?.parentElement;
          const context=meta?.querySelector(':scope > .muted');
          if(context)context.textContent=presentation.boxContext(b.group);
          const label=node.querySelector(':scope > .qr-label');
          // Keep the emitted physical label and its controls when usable; in consultation
          // only, the identical printed reference need not occupy a second column.
          if(label&&!label.querySelector('button,a,input,[data-do]')){
            const printed=label.querySelector('.code');
            if(printed?.textContent.trim()===b.id)printed.remove();
            label.classList.add('v44-label-issued-only');
          }
          if(meta)meta.classList.add('v44-box-meta');
          presentation.boxDetails(identity,boxContents(b).map(u=>[u.id,u.po].filter(Boolean).join(' · ')));
          node.classList.add('v44-kombox-card');
        }
        const heading=app.querySelector('.pack-head');if(heading)heading.classList.add('v44-logistics-post-context');
      }
      const target = findPo(view);
      if (target) {
        const quality = app.querySelector('.receipt-work');
        if (quality && !quality.dataset.r1 && writable()) void receipt(quality, target);
        const labels = [...app.querySelectorAll('h2')].find(el => el.textContent.trim() === 'Étiquetage & vérification')?.closest('.card');
        if (labels && !labels.dataset.r1) {
          labels.dataset.r1 = 'labels';
          labels.innerHTML = V.articleLabelPanel(S._hub, target, writable() && isAgent());
          setDataDo(labels, 'data-c10', target.reference);
          if (writable() && isAgent()) void supplierReturns(labels, target);
        }
        let work = app.querySelector('.v12work, [data-r1="purchase"]');
        if (!work && !hubConsultation && writable() && S._hub.rights?.po === true) {
          const card = app.querySelector('.v21po-right > .v21facet');
          const heading = card?.querySelector(':scope > .v21facet-head');
          if (heading?.querySelector('h2')?.textContent.trim() === 'Achats') {
            work = document.createElement('div');
            card.replaceChildren(heading, work);
          }
        }
        if (work && !work.dataset.r1 && !hubConsultation) {
          work.dataset.r1 = 'purchase';
          work.innerHTML = V.purchaseActions(S._hub, target.reference);
          if (writable() && S._hub.rights?.po === true && target.status === 'notified' && uuid.test(target.id))
            void mountSupplierSimulation(work, target);
        }
      }
      const head = app.querySelector('.dispatch-head');
      const code = view.startsWith('ship:') ? view.slice(5).split('|')[0] : '';
      if (head && !head.dataset.r1 && S._hub.markets.includes(code) && marketOK(code)) departure(head, code);
      if ((isAgent() || isDir()) && !operator() && !hubConsultation) {
        const kind=view==='board'?'board':target?'po':view.startsWith('pack:')?'packing':
          view.startsWith('ship:')?'shipping':view.startsWith('delivery:')?'delivery':
          view.startsWith('ex:')?'exception':'reading';
        const key=integratedHubScope+'|'+view;
        const nativePo=target&&po(view);
        const preferred=target&&nativePo?.stage==='arrival'
          ? (rem(nativePo)>0?'receipt':'labels'):'purchase';
        // Keep only the presentation preference, never an unsubmitted proof,
        // amount or scanned identity. Native tabs preserve the actual dossier.
        const signature=target?[target.status,target.commitment,target.sentAt,target.payment,nativePo?.stage, nativePo?rem(nativePo):null].join('|'):kind;
        const prior=dossierTasks.get(key);
        window.KomerceV44HubPost?.mountDossier(app,{
          key,kind,preferred,revision:signature,saved:prior?.signature===signature?prior.task:null,
          remember:task=>dossierTasks.set(key,{signature,task}),
          busy:()=>auxiliaryBusy||G.isBusy(),
        });
      }
      // General reception/label gestures belong to the work queue, not the
      // exception or historical readers. Keep their existing writers intact.
      const auxiliaryVisible = view === 'board';
      const previousAux = app.querySelector('[data-r1-aux]');
      if (!auxiliaryVisible && previousAux) previousAux.remove();
      if (writable() && auxiliaryVisible && !previousAux) {
        const holder = document.createElement('template');
        holder.innerHTML = V.gestures(S._hub);
        const controls = holder.content.querySelector('[data-v43-gestures]');
        if (!controls) return;
        controls.dataset.r1Aux = '';
        for (const button of controls.querySelectorAll('[data-w]')) {
          button.dataset.do = 'aux-write';
          button.dataset.id = button.dataset.w;
        }
        for (const link of controls.querySelectorAll('[data-print]')) link.dataset.do = 'aux-print';
        // One contextual action at a time; original forms and delegated
        // controls stay mounted, with no change to the write contract.
        for (const form of [...controls.querySelectorAll('[data-wform]')]) {
          const title = form.querySelector('h3');
          if (!title) continue;
          const disclosure = app.ownerDocument.createElement('details');
          disclosure.dataset.v44HubAuxTask = '';
          const label = app.ownerDocument.createElement('summary');
          label.textContent = title.textContent;
          form.before(disclosure);
          disclosure.append(label, form);
          title.hidden = true;
          label.addEventListener('click', event => { if (auxiliaryBusy || G.isBusy()) event.preventDefault(); });
          disclosure.addEventListener('toggle', () => {
            if (!disclosure.open) return;
            for (const other of controls.querySelectorAll('[data-v44-hub-aux-task][open]')) {
              if (other !== disclosure) other.open = false;
            }
          });
        }
        app.append(controls);
      }
    }

    async function auxiliary(name, button) {
      const form = button.closest('[data-wform]');
      if (!form) return;
      const fields = Object.fromEntries([...form.querySelectorAll('[name]')].map(input => [input.name, input.value]));
      const [code, id] = String(fields.target || '').split('|');
      if (code && (!S._hub.markets.includes(code) || !marketOK(code))) return report('Marché hors du périmètre.', true);
      const ops = {
        receivePackage: () => W.receivePackage(fields),
        receiptQuality: () => W.receiptQuality(code, fields.unit_id, { ...fields, purchase_order_id: id }),
        physicalCode: () => W.physicalCode(fields),
        issueBoxLabel: () => W.issueBoxLabel(code, id, fields),
      };
      if (!ops[name] || auxiliaryBusy || G.isBusy()) return;
      auxiliaryBusy = true;
      button.disabled = true;
      try {
        const result = await W.run(fetch, ops[name]());
        if (!result.ok) {
          if (!result.status || result.status >= 500) blocked = true;
          return report(message(result), true);
        }
        try { await reread(); }
        catch { blocked = true; return report('Enregistré par le serveur ; relecture impossible.', true); }
        return report('Enregistré par le serveur ; lecture rafraîchie.');
      } finally {
        auxiliaryBusy = false;
        if (button.isConnected) button.disabled = false;
      }
    }

    G.configure({
      W, send: fetch.bind(window), reread, hub: () => S._hub,
      invalidate: () => { blocked = true; },
      otherBusy: () => blocked || auxiliaryBusy,
    });

    dirSeed = () => {};
    save = () => {};
    if (typeof v44SaveHub === 'function') {
      v44SaveHub = event => {
        event.preventDefault();
        report('En cours de raccordement', true);
      };
    }
    const nativeOpen = open;
    open = id => { if (hubTabAllowed(id)) return nativeOpen(id); };
    const nativeAction = action;
    action = (name, id, button) => {
      if (hubReadingView() && ['phone-toggle','phone-resume','phone-submit','aux-write','aux-print'].includes(name)) return;
      if (READ_ONLY.has(name)) return nativeAction(name, id, button);
      if (!shipWritable()) return report('Écriture indisponible dans cette session.', true);
      if (!allowedGesture(name)) return report('Geste non délégué à ce responsable de marché.', true);
      if (name === 'aux-write') return auxiliary(id, button);
      if (name === 'aux-print') {
        const [code, ref] = String(button.closest('[data-wform]')?.querySelector('[name=target]')?.value || '').split('|');
        if (S._hub.markets.includes(code) && marketOK(code) && ref) openPrint(W.printUrl(code, button.dataset.print, ref));
        return;
      }
      if (name !== 'article-print' && name !== 'article-preview' && !G.has(name)) return report('Geste sans writer raccordé sur ce poste.', true);
      const target = po(id);
      if (target && !marketOK(target.market)) return report('PO hors du marché courant.', true);
      const contract = { po, box, unit, $, tell: report, activeBox,
        select: box => { activeByActor[S.actor] = box.id; packFilter = box.group; render(); } };
      try {
        if (name === 'engage' || name === 'v11-pay') {
          const purchase = button?.closest('[data-r1="purchase"]');
          if (!purchase?.isConnected || view !== id || !findPo(id)) throw new Error('Dossier d’achat modifié.');
          contract.$ = selector => purchase.querySelector(selector);
        }
        if (name === 'receive-quality' || name === 'receive-legacy') {
          const receipt = button?.closest('[data-r1="receipt"]');
          if (!receipt?.isConnected || view !== id || !findPo(id)) throw new Error('Dossier de réception modifié.');
          contract.receipt = receipt.r1Context();
        }
        if (name.startsWith('shipment-')) {
          contract.departure = button.closest('.dispatch-head, .dispatch-panel').r1Departure(name);
        }
        if (name.startsWith('article-')) {
          const poRef = id;
          const currentPo = findPo(poRef);
          const labelPanel = button.closest('[data-r1="labels"]');
          if (!labelPanel || !labelPanel.isConnected) throw new Error('Contexte étiquetage modifié.');
          const input = labelPanel.querySelector('#c10LabelScan');
          const code = input?.value || '';
          const allocation = button.dataset.allocation;
          if (!currentPo) throw new Error('PO hors du dossier courant.');
          if (name === 'article-print' || name === 'article-preview') {
            if (!V.articleLabelRows(S._hub, currentPo).some(row => row.allocation === allocation && row.issued > 0)) return;
            openPrint(W.printUrl(currentPo.market, 'articles', allocation) + '?format=thermal');
            return;
          }
          contract.labelWork = { market: currentPo.market, poId: currentPo.id, poRef, code,
            current: () => labelPanel.isConnected && view === poRef && marketOK(currentPo.market) && (!input || input.value === code) };
          id = allocation || '';
        }
      } catch (error) { return report(error.message, true); }
      if (name === 'shipment-open') {
        const { market } = contract.departure;
        contract.tell = (msg, error) => {
          const reference = contract.generated;
          if (!error && reference && S._hub.shipments.some(ship => ship.market === market && ship.reference === reference)) {
            departures.set(market, reference);
            const select = app.querySelector('[data-c14-select]');
            if (select && marketOK(market)) {
              select.value = reference;
              select.dispatchEvent(new Event('change'));
            }
          }
          report(msg, error);
        };
      }
      return G.run(name, id, button, contract);
    };
    processPhoneScan = raw => {
      if (hubReadingView() || !scannerEnabled || blocked || !S._hub?.canWrite || !isAgent() || (operator() && !heldHere('ship'))) return;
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
        hubPostMode='work'; hubPostFilter=null;
        integratedHubScope = 'server|' + S.actor + '|' + filter;
        hubTabRestore(integratedHubScope);
      }
      if (event.detail.hubDossier && hubTabAllowed(event.detail.hubDossier)) action('open', event.detail.hubDossier);
      else {
        tabs = tabs.filter(hubTabAllowed);
        if (!window.KomerceV44HubPost.keepView(view,tabs)) view = 'board';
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
    // Distribution et affectation d'inventaire : routes serveur existantes, offertes selon la capability détenue sur le marché courant.
    let operatorBusy = false;
    let operatorStale = false;
    const operatorPanel = () => {
      if (!operator()) return;
      for (const node of app.querySelectorAll('[data-do]')) {
        const name = node.dataset.do;
        if (!READ_ONLY.has(name) && !allowedGesture(name)) node.hidden = true;
      }
      const existing = app.querySelector('[data-v44-rmx]');
      const distribute = filter !== 'ALL' && marketOK(filter) && heldHere('distribute');
      const assign = filter !== 'ALL' && marketOK(filter) && heldHere('assign');
      if (existing && existing.dataset.market === filter && existing.dataset.distribute === String(distribute) &&
          existing.dataset.assign === String(assign)) return;
      existing?.remove();
      if (view !== 'board' || (!distribute && !assign)) return;
      const section = document.createElement('section');
      section.className = 'card';
      section.dataset.v44Rmx = '';
      Object.assign(section.dataset, { market: filter, distribute: String(distribute), assign: String(assign) });
      const loading = '<option value="">Lecture en cours…</option>';
      section.innerHTML = '<h2>Distribution et affectation · ' + filter + '</h2>' +
        (distribute ? '<p><button type="button" data-rmx="run">Lancer la distribution du marché</button></p>' +
          '<p><label>Commande à répartir <select data-rmx-field="order">' + loading + '</select></label> ' +
          '<button type="button" data-rmx="distribute" disabled>Distribuer cette commande</button></p>' : '') +
        (assign ? '<p><label>Article d’inventaire <select data-rmx-field="item">' + loading + '</select></label> ' +
          '<label>Colis ouvert <select data-rmx-field="parcel">' + loading + '</select></label> ' +
          '<button type="button" data-rmx="assign" disabled>Affecter au colis</button></p>' : '') +
        '<p role="status" data-rmx-out></p>';
      // Listes de choix : lecture existante du dossier Opérations du marché (GET workspace, operations.read) ; jamais d'identifiant brut affiché seul.
      let choices = { order: new Set(), item: new Set(), parcel: new Set() };
      const fillChoices = async () => {
        const market = section.dataset.market;
        const esc = text => String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
        const paint = (name, rows, empty) => {
          const select = section.querySelector('[data-rmx-field="' + name + '"]');
          if (select) select.innerHTML = rows.length ? rows.map(row => '<option value="' + esc(row.value) + '">' + esc(row.label) + '</option>').join('') : '<option value="">' + esc(empty) + '</option>';
          choices[name] = new Set(rows.map(row => row.value));
        };
        const toggle = (kind, enabled) => { const button = section.querySelector('[data-rmx="' + kind + '"]'); if (button) button.disabled = !enabled; };
        const out = section.querySelector('[data-rmx-out]');
        let work;
        try {
          work = await fetchJson('/api/admin/workspaces/operations/market/' + encodeURIComponent(market));
          if (work?.scope?.code !== market || !Array.isArray(work.distribution?.unassigned) || !Array.isArray(work.inventory?.items) || !Array.isArray(work.inventory?.open_parcels)) throw new Error('Lecture du marché incohérente.');
        } catch (error) {
          if (app.querySelector('[data-v44-rmx]') !== section) return;
          const text = 'Lecture des listes impossible : ' + (error?.message || 'erreur inconnue') + '.';
          for (const name of ['order', 'item', 'parcel']) paint(name, [], 'Liste indisponible');
          toggle('distribute', false); toggle('assign', false);
          if (out) out.textContent = text;
          return report(text, true);
        }
        if (app.querySelector('[data-v44-rmx]') !== section) return;
        const orders = work.distribution.unassigned.filter(row => row?.reference).map(row => ({ value: row.reference,
          label: row.reference + ' · ' + (row.client_name || 'client non renseigné') + ' · ' + (row.item_count ?? 0) + ' article(s)' }));
        const items = work.inventory.items.filter(row => row?.item_id).map(row => ({ value: row.item_id,
          label: (row.product_name || 'Article') + ' · commande ' + (row.order_ref || '—') + ' · ' + (row.status || '') }));
        const parcels = work.inventory.open_parcels.filter(row => row?.reference).map(row => ({ value: row.reference,
          label: row.reference + ' · commande ' + (row.order_ref || '—') + ' · ' + (row.item_count ?? 0) + ' article(s)' }));
        paint('order', orders, 'Aucune commande à répartir sur ce marché');
        paint('item', items, 'Aucun article d’inventaire à affecter sur ce marché');
        paint('parcel', parcels, 'Aucun colis ouvert sur ce marché');
        toggle('distribute', orders.length > 0); toggle('assign', items.length > 0 && parcels.length > 0);
        if (out) out.textContent = '';
      };
      section.addEventListener('click', async event => {
        const button = event.target.closest?.('[data-rmx]');
        if (!button || operatorBusy || operatorStale) return;
        const kind = button.dataset.rmx;
        const market = section.dataset.market;
        const value = name => (section.querySelector('[data-rmx-field="' + name + '"]')?.value || '').trim();
        const say = (text, error) => { section.querySelector('[data-rmx-out]').textContent = text; report(text, error); };
        const capability = kind === 'assign' ? 'assign' : 'distribute';
        if (market !== filter || !marketOK(market) || !S._hub.exec[capability].includes(market)) return say('Geste non délégué sur ce marché.', true);
        let request;
        if (kind === 'run') request = W.runDistribution(market);
        else if (kind === 'distribute') {
          if (!choices.order.has(value('order'))) return say('Commande absente de la lecture du marché.', true);
          request = W.distributeOrder(market, value('order'));
        } else if (kind === 'assign') {
          if (!choices.item.has(value('item')) || !choices.parcel.has(value('parcel'))) return say('Article ou colis absent de la lecture du marché.', true);
          request = W.assignInventory(market, value('item'), value('parcel'));
        } else return;
        operatorBusy = true;
        button.disabled = true;
        try {
          const result = await W.run(fetch, request);
          if (!result.ok) {
            if (!result.status || result.status >= 500) operatorStale = true;
            return say(message(result), true);
          }
          try { await reread(); } catch { operatorStale = true; return say('Enregistré par le serveur ; relecture impossible.', true); }
          await fillChoices();
          return report('Enregistré par le serveur ; lecture rafraîchie.');
        } finally {
          operatorBusy = false;
          if (button.isConnected) button.disabled = kind === 'distribute' ? !choices.order.size : kind === 'assign' ? !(choices.item.size && choices.parcel.size) : false;
        }
      });
      app.append(section);
      void fillChoices();
    };
    // Réception au scan et code physique : routes serveur existantes, offertes par execution.parcel.receive sur le marché courant.
    // Le serveur re-prouve la capability sur le marché de la PO ; aucune PO hors du marché affiché n'est proposée.
    let receiveBusy = false;
    let receiveStale = false;
    const receivePanel = () => {
      if (!operator()) return;
      const allowed = filter !== 'ALL' && marketOK(filter) && heldHere('receive');
      const existing = app.querySelector('[data-v44-rmr]');
      if (existing && existing.dataset.market === filter && existing.dataset.allowed === String(allowed)) return;
      existing?.remove();
      if (view !== 'board' || !allowed) return;
      const pos = (S._hub.pos || []).filter(po => po.market === filter);
      const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
      const options = pos.length ? pos.map(po => '<option value="' + escapeHtml(po.id) + '">' + escapeHtml(po.reference || po.id) + '</option>').join('')
        : '<option value="">Aucune commande fournisseur lue</option>';
      const section = document.createElement('section');
      section.className = 'card';
      section.dataset.v44Rmr = '';
      Object.assign(section.dataset, { market: filter, allowed: String(allowed) });
      section.innerHTML = '<h2>Réception et code physique · ' + filter + '</h2>' +
        '<p><label>Commande fournisseur <select data-rmr-field="po">' + options + '</select></label></p>' +
        '<p><label>Quantité reçue <input data-rmr-field="qty" type="number" min="1" step="1" value="1"></label> ' +
        '<label>Variante (si commande regroupée) <select data-rmr-field="sku"></select></label> ' +
        '<label>Suivi transporteur <input data-rmr-field="tracking" maxlength="120"></label> ' +
        '<button type="button" data-rmr="receive">Réceptionner au scan</button></p>' +
        '<p><label>Code <input data-rmr-field="code" maxlength="200"></label> ' +
        '<label>Type <select data-rmr-field="type"><option value="EAN_GTIN">EAN / GTIN</option><option value="SUPPLIER_BARCODE">Code-barres fournisseur</option><option value="KOM_LOT_LABEL">Étiquette lot Komerce</option></select></label> ' +
        '<label>Preuve <input data-rmr-field="proof" maxlength="240"></label> ' +
        '<button type="button" data-rmr="code">Confirmer le code physique</button></p>' +
        '<p role="status" data-rmr-out></p>';
      // Variantes : lignes de la PO choisie (lecture du dossier) ; liste vide = aucune variante proposée, le code physique est refusé.
      const paintSkus = () => {
        const select = section.querySelector('[data-rmr-field="sku"]');
        const chosen = (S._hub.pos || []).find(row => row.market === filter && String(row.id) === section.querySelector('[data-rmr-field="po"]').value);
        const seen = new Set();
        const lines = (chosen?.lines || []).filter(line => line.sku && !seen.has(line.sku) && seen.add(line.sku));
        select.innerHTML = '<option value="">' + (lines.length ? 'Aucune (commande non regroupée)' : 'Aucune variante lue pour cette commande') + '</option>' +
          lines.map(line => '<option value="' + escapeHtml(line.sku) + '">' + escapeHtml((line.product || 'Variante') + (line.order ? ' · commande ' + line.order : '')) + '</option>').join('');
      };
      section.querySelector('[data-rmr-field="po"]').addEventListener('change', paintSkus);
      paintSkus();
      section.addEventListener('click', async event => {
        const button = event.target.closest?.('[data-rmr]');
        if (!button || receiveBusy || receiveStale) return;
        const kind = button.dataset.rmr;
        const market = section.dataset.market;
        const value = name => (section.querySelector('[data-rmr-field="' + name + '"]')?.value || '').trim();
        const say = (text, error) => { section.querySelector('[data-rmr-out]').textContent = text; report(text, error); };
        if (market !== filter || !marketOK(market) || !S._hub.exec.receive.includes(market)) return say('Geste non délégué sur ce marché.', true);
        const po = (S._hub.pos || []).find(row => row.market === market && String(row.id) === value('po'));
        if (!po) return say('Commande fournisseur absente de la lecture du marché.', true);
        let request;
        if (kind === 'receive') {
          if (value('sku') && !(po.lines || []).some(line => line.sku === value('sku'))) return say('Variante absente de la lecture de cette commande.', true);
          const quantity = Number(value('qty'));
          if (!Number.isInteger(quantity) || quantity < 1) return say('Quantité entière requise.', true);
          request = W.receivePackage({ tracking_ref: value('tracking'),
            contents: [{ purchase_order_id: po.id, quantity, ...(value('sku') ? { product_sku_id: value('sku') } : {}) }] });
        } else if (kind === 'code') {
          if (!value('code') || !value('sku') || !value('proof')) return say('Code, variante et preuve requis.', true);
          if (!(po.lines || []).some(line => line.sku === value('sku'))) return say('Variante absente de la lecture de cette commande.', true);
          request = W.physicalCode({ code: value('code'), code_type: value('type'), product_sku_id: value('sku'), purchase_order_id: po.id, proof_ref: value('proof') });
        } else return;
        receiveBusy = true;
        button.disabled = true;
        try {
          const result = await W.run(fetch, request);
          if (!result.ok) {
            if (!result.status || result.status >= 500) receiveStale = true;
            return say(message(result), true);
          }
          try { await reread(); } catch { receiveStale = true; return say('Enregistré par le serveur ; relecture impossible.', true); }
          return report('Enregistré par le serveur ; lecture rafraîchie.');
        } finally {
          receiveBusy = false;
          if (button.isConnected) button.disabled = false;
        }
      });
      app.append(section);
    };
    if (operator()) {
      new MutationObserver(receivePanel).observe(app, { childList: true });
      receivePanel();
    }
    if (operator()) {
      new MutationObserver(operatorPanel).observe(app, { childList: true });
      operatorPanel();
    }
    if (V) {
      app.addEventListener('click', event => {
        if (event.target.closest('[data-do="aux-print"]')) event.preventDefault();
      });
      new MutationObserver(mountContracts).observe(app, { childList: true });
      mountContracts();
    }
  };
})();
