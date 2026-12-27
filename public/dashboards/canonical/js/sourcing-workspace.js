/**
 * @komerce-arch
 * @role          canonical-sourcing-workspace-ui
 * @domain        admin-dashboard
 * @layer         ui-orchestration
 * @criticality   high
 * @inputs        authenticated_sourcing_operator, sourcing_workspace_projection
 * @outputs       canonical_sourcing_workspace_dom, authorized_sourcing_action_requests
 * @depends       canonical primitives
 * @used-by       canonical admin entrypoint
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      workspace_acts_dashboard_observes, canonical_admin_no_legacy_imports, global_sourcing_not_market_scoped, browser_business_refs_only
 * @impact-areas  admin-dashboard, sourcing, catalog
 * @version       2026-08
 */

'use strict';

(function initSourcingWorkspace(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomerceCanonicalSourcingWorkspace = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createSourcingWorkspace() {
  const ENDPOINT = '/api/admin/workspaces/sourcing';
  const LOAD_TIMEOUT_MS = 20000;

  function contextualHref(path, returnTo, label) {
    const nav = globalThis.KomerceCanonicalNavigation;
    return nav && typeof nav.withReturnTo === 'function'
      ? nav.withReturnTo(path, returnTo, label)
      : path;
  }

  function text(doc, tag, className, value) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    node.textContent = value == null ? '' : String(value);
    return node;
  }

  const CANDIDATE_STATE_LABELS = {
    raw_imported: 'Importé brut',
    normalized: 'Normalisé',
    scanned: 'Scanné',
    test_ready: 'Prêt à tester',
    watchlist: 'En surveillance',
    imported_to_catalog: 'Dans le catalogue',
    quarantined: 'En quarantaine',
    rejected: 'Rejeté',
    archived: 'Archivé',
  };
  const CANDIDATE_DECISION_LABELS = {
    priority: 'Prioritaire',
    test: 'À tester',
    watch: 'À surveiller',
    avoid: 'À éviter',
    loss: 'Perte',
    unknown: 'Non évalué',
    excluded: 'Exclu',
  };

  function td(doc, value) {
    const cell = doc.createElement('td');
    cell.textContent = value == null || value === '' ? '—' : String(value);
    return cell;
  }

  function formatNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(number);
  }

  function formatKmf(value) {
    return value == null ? '—' : `${formatNumber(value)} KMF`;
  }

  async function jsonRequest(fetchFn, url, options = {}) {
    const controller = options.timeoutMs && typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), options.timeoutMs) : null;
    let response;
    try {
      response = await fetchFn(url, {
      method: options.method || 'GET',
      credentials: 'include',
      ...(controller ? { signal: controller.signal } : {}),
      headers: {
        Accept: 'application/json',
        ...(options.body == null ? {} : { 'Content-Type': 'application/json' }),
      },
      body: options.body == null ? undefined : JSON.stringify(options.body),
      });
    } catch (error) {
      if (error && error.name === 'AbortError') {
        const timeout = new Error('Le chargement du Sourcing prend trop de temps. Réessayez dans un instant.');
        timeout.code = 'sourcing_workspace_timeout';
        throw timeout;
      }
      throw error;
    } finally {
      if (timer) clearTimeout(timer);
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.error || `Erreur HTTP ${response.status}`);
      error.code = body.code || null;
      error.status = response.status;
      throw error;
    }
    return body;
  }

  function makeButton(doc, label, action, secondary = false) {
    const button = text(doc, 'button', secondary ? 'kmc-workspace-action is-secondary' : 'kmc-workspace-action', label);
    button.type = 'button';
    button.setAttribute('data-workspace-action', action);
    return button;
  }

  function setFeedback(rootNode, message, tone = 'neutral') {
    const target = rootNode.querySelector('[data-workspace-feedback]');
    if (!target) return;
    target.className = `kmc-workspace-feedback is-${tone}`;
    target.textContent = message || '';
  }

  function createHeader(doc) {
    const header = doc.createElement('header');
    header.className = 'kmc-workspace-header';
    header.setAttribute('data-dashboard-role', 'hero');
    const copy = doc.createElement('div');
    copy.appendChild(text(doc, 'span', 'kmc-workspace-kicker', 'SOURCING'));
    copy.appendChild(text(doc, 'h1', 'kmc-workspace-title', 'Acquisition fournisseurs'));
    copy.appendChild(text(doc, 'p', 'kmc-workspace-subtitle', 'Connecter les sources, importer les produits et suivre les exceptions fournisseur. Les fiches se corrigent dans le Catalogue.'));
    header.appendChild(copy);

    const feedback = text(doc, 'div', 'kmc-workspace-feedback', '');
    feedback.setAttribute('data-workspace-feedback', '');
    feedback.setAttribute('role', 'status');
    header.appendChild(feedback);
    return header;
  }

  function createSection(rootNode, ui, title, description) {
    const section = ui.Section.create({ title, description });
    rootNode.appendChild(section.element);
    return section.slot;
  }

  function metricItems(summary = {}) {
    return [
      { key: 'sources', label: 'Sources connectées', value: formatNumber(summary.sourcing_sources), tone: 'neutral' },
      { key: 'imports', label: 'Passages recensés', value: formatNumber(summary.imports), tone: 'neutral' },
      { key: 'candidates', label: 'Candidats affichés', value: formatNumber(summary.candidates_total), tone: 'neutral' },
      { key: 'promoted', label: 'Transmis au Catalogue', value: formatNumber(summary.candidates_promoted), tone: 'neutral' },
    ];
  }

  async function runAction(context, button, options) {
    const previous = button.textContent;
    button.disabled = true;
    button.textContent = 'En cours…';
    setFeedback(context.root, options.runningMessage || 'Action en cours…');
    try {
      const result = await jsonRequest(context.fetch, options.url, { method: 'POST', body: options.body || {} });
      if (typeof options.onSuccess === 'function') await options.onSuccess(result);
      else {
        await context.reload();
        setFeedback(context.root, options.successMessage || 'Action appliquée.', 'positive');
      }
      return result;
    } catch (error) {
      setFeedback(context.root, error.message, 'critical');
      button.disabled = false;
      button.textContent = previous;
      return null;
    }
  }

  function wrapTable(doc, table) {
    const wrap = doc.createElement('div');
    wrap.className = 'kmc-workspace-table-wrap';
    wrap.appendChild(table);
    return wrap;
  }

  // Only actual Sourcing-side remedies belong in this exception list.
  // Sourcing pipeline / WATCH / classification candidates remain traceable
  // through the KIR and the unified Catalogue, not as fake source problems.
  function sourcingRemedy(row = {}) {
    const state = String(row.state || '').toLowerCase();
    if (['imported_to_catalog','rejected','archived','quarantined'].includes(state) ||
        String(row.scan_result?.sourcing_decision || '').toUpperCase() === 'EXCLUDED') return null;
    const currency = String(row.currency || '').toUpperCase();
    const price = Number(row.purchase_price);
    if (!Number.isFinite(price) || price <= 0 || !['AED','EUR','USD','KMF','PLN'].includes(currency)) {
      return { key: 'update-candidate', label: 'Corriger les données fournisseur',
        reason: 'Prix d’achat ou devise à compléter' };
    }
    if (!row.scan_at && !row.scan_result) return {
      key: 'scan-candidate', label: 'Contrôler la source',
      reason: 'Contrôle fournisseur non encore exécuté',
    };
    return null;
  }

  function nextCandidateAction(row = {}) {
    if (row.state === 'imported_to_catalog')
      return { key: 'view-product', label: 'Voir le produit transmis' };
    return sourcingRemedy(row) ||
      { key: 'view-catalog', label: 'Consulter dans le Catalogue' };
  }

  function candidatePromotionEligible(row = {}) {
    const state = String(row.state || '').toLowerCase();
    const decision = String(row.scan_result?.sourcing_decision || '').toUpperCase();
    return !row.product_ref
      && ['scanned', 'test_ready'].includes(state)
      && decision === 'TEST';
  }

  function candidateWatchActionEligible(row = {}) {
    const state = String(row.state || '').toLowerCase();
    const decision = String(row.scan_result?.sourcing_decision || '').toUpperCase();
    return !row.product_ref
      && !['imported_to_catalog', 'rejected', 'archived', 'quarantined'].includes(state)
      && decision === 'WATCH';
  }

  function openCandidateForm(context, title, help, trigger) {
    const doc = context.root.ownerDocument;
    const existing = context.root.querySelector('[data-sourcing-editor-overlay]');
    if (existing) existing.remove();
    const overlay = doc.createElement('div');
    overlay.className = 'kmc-sourcing-editor-overlay';
    overlay.setAttribute('data-sourcing-editor-overlay','');
    const dialog = doc.createElement('section');
    dialog.className = 'kmc-sourcing-editor';
    dialog.setAttribute('role','dialog');
    dialog.setAttribute('aria-modal','true');
    dialog.setAttribute('aria-label',title);
    const header = doc.createElement('header');
    header.className = 'kmc-sourcing-editor-header';
    header.appendChild(text(doc,'h2','',title));
    header.appendChild(text(doc,'p','',help));
    dialog.appendChild(header);
    const form = doc.createElement('form');
    form.className = 'kmc-sourcing-editor-form';
    dialog.appendChild(form);
    const feedback = text(doc,'p','kmc-sourcing-editor-feedback','Vérifiez les propositions, puis confirmez.');
    feedback.setAttribute('role','status');
    form.appendChild(feedback);
    const actions = doc.createElement('div');
    actions.className = 'kmc-sourcing-editor-actions';
    const cancel = makeButton(doc,'Annuler','cancel-sourcing-edit',true);
    const submit = makeButton(doc,'Enregistrer','submit-sourcing-edit');
    submit.type = 'submit';
    actions.appendChild(cancel);
    actions.appendChild(submit);
    form.appendChild(actions);
    overlay.appendChild(dialog);
    context.root.appendChild(overlay);
    const close = () => {overlay.remove();trigger?.focus?.();};
    cancel.addEventListener('click',close);
    overlay.addEventListener('click',event=>{if(event.target===overlay)close();});
    dialog.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();close();}
    });
    return {form,feedback,submit,close,dialog};
  }

  function editCandidateField(doc, form, caption, value, type = 'text') {
    const label = doc.createElement('label');
    label.className = 'kmc-sourcing-editor-field';
    label.appendChild(text(doc,'span','',caption));
    const input = doc.createElement('input');
    input.type = type;
    input.value = value == null ? '' : String(value);
    if(type==='number'){input.min='0';input.step='any';}
    label.appendChild(input);
    const actions = form.querySelector('.kmc-sourcing-editor-actions');
    form.insertBefore(label, actions.previousElementSibling);
    return input;
  }

  async function sendCandidateForm(context, formState, path, body, message) {
    const {feedback,submit,close}=formState;
    submit.disabled = true;
    feedback.textContent = 'Enregistrement en cours…';
    try {
      await jsonRequest(context.fetch, path, {method:'POST',body});
      close();
      await context.reload();
      setFeedback(context.root,message,'positive');
    } catch(error){
      feedback.textContent = error.message || 'Enregistrement refusé.';
      feedback.className = 'kmc-sourcing-editor-feedback is-critical';
    } finally {submit.disabled = false;}
  }

  async function classifyBoutique(context, doc, row, button) {
    const path = ENDPOINT + '/candidates/' + encodeURIComponent(row.candidate_ref);
    const editor = openCandidateForm(context, 'Classer en boutique · ' + row.candidate_ref,
      'Confirmez une paire commerciale active. La remise éventuelle crée un brouillon inactif.', button);
    editor.submit.disabled = true;
    try {
      const data = await jsonRequest(context.fetch, path + '/boutique-category-options');
      if (data.candidate_ref !== row.candidate_ref) throw new Error('Dossier candidat différent.');
      const pairs = Array.isArray(data.categories) ? data.categories : [];
      if (!pairs.length) throw new Error('Aucune classification active disponible.');
      const label = text(doc, 'label', 'kmc-sourcing-editor-field', 'Catégorie et sous-catégorie');
      const select = doc.createElement('select');
      const empty = text(doc, 'option', '', 'Choisir une classification');
      empty.value = '';
      select.appendChild(empty);
      pairs.forEach((pair, index) => {
        const option = text(doc, 'option', '', pair.category_label + ' · ' + pair.subcategory_label);
        option.value = String(index);
        select.appendChild(option);
      });
      select.required = true;
      label.appendChild(select);
      editor.form.insertBefore(label, editor.form.querySelector('.kmc-sourcing-editor-actions'));
      editor.submit.disabled = false;
      editor.form.addEventListener('submit', async event => {
        event.preventDefault();
        const pair = select.value === '' ? null : pairs[Number(select.value)];
        if (!pair || editor.submit.disabled) return;
        editor.submit.disabled = true;
        let acknowledged = false;
        try {
          const answer = await jsonRequest(context.fetch, path + '/confirm-boutique-category', {
            method:'POST', body:{category:pair.category,subcategory:pair.subcategory},
          });
          acknowledged = answer?.result?.confirmed === true;
          if (!acknowledged) throw new Error('Confirmation non acquise.');
          const observed = await jsonRequest(context.fetch, ENDPOINT + '?candidate_ref=' + encodeURIComponent(row.candidate_ref));
          const candidate = observed.candidates?.find(entry => entry.candidate_ref === row.candidate_ref);
          const review = candidate?.commercial_taxonomy_review;
          if (review?.status !== 'CONFIRMED' || review.category !== pair.category || review.subcategory !== pair.subcategory) {
            throw new Error('Classification attendue non retrouvée. Relisez le dossier avant de reprendre.');
          }
          editor.close();
          await context.reload();
          const draft = answer.result.draft_created === true && candidate.product_ref;
          setFeedback(context.root, draft ? 'Classification relue · brouillon Catalogue ' + draft
            : 'Classification relue · ' + (answer.result.next_step || 'Remise Catalogue à vérifier.'), 'positive');
        } catch (error) {
          editor.feedback.textContent = error.message;
          if (!acknowledged) editor.submit.disabled = false;
        }
      });
    } catch (error) {
      editor.feedback.textContent = error.message;
    }
  }

  async function chooseFamily(context, doc, row, button) {
    const path = ENDPOINT + '/candidates/' + encodeURIComponent(row.candidate_ref);
    const editor = openCandidateForm(context, 'Famille de calcul · ' + row.candidate_ref,
      'Elle fixe les droits et le calcul du prix, puis relance le contrôle fournisseur. Aucune publication.', button);
    editor.submit.disabled = true;
    try {
      const data = await jsonRequest(context.fetch, path + '/category-options');
      if (data.candidate_ref !== row.candidate_ref) throw new Error('Dossier candidat différent.');
      const suggested = (data.suggestions || []).map(item => item.key);
      const rows = [...(data.categories || [])].sort((a, b) => suggested.includes(b.key) - suggested.includes(a.key));
      if (!rows.length) throw new Error('Aucune famille active disponible.');
      const label = text(doc, 'label', 'kmc-sourcing-editor-field', 'Famille');
      const select = doc.createElement('select');
      const empty = text(doc, 'option', '', 'Choisir une famille'); empty.value = ''; select.appendChild(empty);
      rows.forEach(item => {
        const option = text(doc, 'option', '', (suggested.includes(item.key) ? 'Proposé · ' : '') + (item.label || item.key));
        option.value = item.key; select.appendChild(option);
      });
      label.appendChild(select);
      editor.form.insertBefore(label, editor.form.querySelector('.kmc-sourcing-editor-actions'));
      editor.submit.disabled = false;
      editor.form.addEventListener('submit', event => {
        event.preventDefault();
        if (!select.value || editor.submit.disabled) return;
        void sendCandidateForm(context, editor, path + '/resolve-category', { category_key: select.value },
          row.candidate_ref + ' : famille enregistrée et contrôle fournisseur relancé.');
      });
    } catch (error) { editor.feedback.textContent = error.message; }
  }

  function renderCandidates(rootNode, ui, doc, payload, context) {
    const slot = createSection(rootNode, ui, 'Exceptions fournisseur à résoudre',
      'Uniquement les faits fournisseur corrigeables ici. Les classements, traductions et validations sont dans le Catalogue.');
    const rows = (payload.candidates || []).filter(row =>
      context.focusCandidateRef ? row.candidate_ref === context.focusCandidateRef
        : Boolean(sourcingRemedy(row) || candidatePromotionEligible(row) ||
          candidateWatchActionEligible(row)));
    if (!rows.length) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty',
        'Aucun problème fournisseur directement corrigeable ici. Les autres produits restent suivis dans les passages et le Catalogue.'));
      const link = text(doc, 'a', 'kmc-workspace-nav-link', 'Voir les produits dans le Catalogue');
      link.href = '/admin/workspaces/catalog';
      slot.appendChild(link);
      return;
    }

    const table = doc.createElement('table');
    table.className = 'kmc-workspace-table kmc-sourcing-candidates-table';
    table.innerHTML = '<thead><tr><th>Produit</th><th>Fournisseur</th><th>À résoudre</th><th>Action</th></tr></thead>';
    const tbody = doc.createElement('tbody');
    rows.forEach(row => {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-candidate-ref', row.candidate_ref || '');
      tr.setAttribute('data-sourcing-candidate', row.candidate_ref || '');
      const product = doc.createElement('td');
      product.appendChild(text(doc, 'strong', 'kmc-cand-product', row.product_name || row.candidate_ref));
      product.appendChild(text(doc, 'small', 'kmc-cand-ref', row.candidate_ref || '—'));
      if (row.product_ref) {
        const promoted = text(doc, 'small', 'kmc-cand-ref', `Produit Catalogue : ${row.product_ref}`);
        promoted.setAttribute('data-sourcing-product-ref', row.product_ref);
        product.appendChild(promoted);
      }
      tr.appendChild(product);
      tr.appendChild(td(doc, row.supplier_name || '—'));

      const issue = sourcingRemedy(row);
      tr.appendChild(td(doc, issue?.reason || (candidateWatchActionEligible(row)
        ? 'Décision fournisseur : à surveiller · arbitrage humain requis'
        : 'Dossier ouvert depuis le Catalogue · faits fournisseur consultables')));
      const actions = doc.createElement('td');
      actions.className = 'kmc-sourcing-candidate-actions';
      actions.setAttribute('data-label', 'Action');

      if (issue?.key === 'update-candidate' && !row.product_ref) {
        const edit = makeButton(doc, issue.label, 'update-candidate');
        edit.className += ' kmc-sourcing-next-action';
        edit.addEventListener('click', () => {
          const editor = openCandidateForm(context,
            'Corriger les faits fournisseur · ' + row.candidate_ref,
            'Renseignez uniquement les faits fournis ou vérifiés. Aucune publication ni validation Catalogue.',
            edit);
          const weight = editCandidateField(doc, editor.form, 'Poids estimé (kg)',
            row.estimated_weight_kg, 'number');
          weight.setAttribute('data-sourcing-edit-weight','');
          const purchase = editCandidateField(doc, editor.form,
            'Prix d’achat fournisseur', row.purchase_price, 'number');
          purchase.setAttribute('data-sourcing-edit-purchase','');
          const currency = editCandidateField(doc, editor.form, 'Devise',
            row.currency || '');
          currency.setAttribute('data-sourcing-edit-currency','');
          editor.form.addEventListener('submit', async event => {
            event.preventDefault();
            const rawWeight = weight.value.trim(), rawPurchase = purchase.value.trim();
            const valueCurrency = currency.value.trim().toUpperCase();
            if (rawWeight && (!Number.isFinite(Number(rawWeight)) || Number(rawWeight) < 0)) {
              editor.feedback.textContent = 'Indiquez un poids positif ou laissez-le vide.';
              return;
            }
            if (!rawPurchase || !Number.isFinite(Number(rawPurchase)) ||
                Number(rawPurchase) <= 0) {
              editor.feedback.textContent = 'Prix fournisseur strictement positif requis.';
              return;
            }
            if (!['AED','EUR','USD','KMF','PLN'].includes(valueCurrency)) {
              editor.feedback.textContent = 'Devise non prise en charge par ce formulaire.';
              return;
            }
            await sendCandidateForm(context, editor,
              ENDPOINT + '/candidates/' + encodeURIComponent(row.candidate_ref) + '/update',
              { ...(rawWeight ? { estimated_weight_kg:Number(rawWeight) } : {}),
                purchase_price:Number(rawPurchase), currency:valueCurrency },
              row.candidate_ref + ' : faits fournisseur mis à jour.');
          });
          purchase.focus();
        });
        actions.appendChild(edit);
      } else if (issue?.key === 'scan-candidate' && !row.product_ref) {
        const scan = makeButton(doc, issue.label, 'scan-candidate');
        scan.className += ' kmc-sourcing-next-action';
        scan.addEventListener('click', () => runAction(context, scan, {
          url: ENDPOINT + '/candidates/' + encodeURIComponent(row.candidate_ref) + '/scan',
          successMessage: row.candidate_ref + ' : contrôle fournisseur exécuté.',
        }));
        actions.appendChild(scan);
      }
      if (candidateWatchActionEligible(row)) {
        if (String(row.state || '').toLowerCase() !== 'watchlist') {
          const watch = makeButton(doc, 'Mettre en veille', 'watchlist-candidate');
          watch.setAttribute('data-sourcing-watchlist', '');
          watch.addEventListener('click', () => runAction(context, watch, {
            url: ENDPOINT + '/candidates/' + encodeURIComponent(row.candidate_ref) + '/watchlist',
            body: {},
            runningMessage: 'Mise en veille en cours…',
            successMessage: row.candidate_ref + ' placé en surveillance.',
          }));
          actions.appendChild(watch);
        }
        const reject = makeButton(doc, 'Écarter', 'reject-candidate', true);
        reject.setAttribute('data-sourcing-reject', '');
        reject.addEventListener('click', () => {
          const editor = openCandidateForm(context,
            'Écarter le candidat · ' + row.candidate_ref,
            'Indiquez la raison si elle est connue. Cette décision est enregistrée dans le suivi du candidat.',
            reject);
          const label = text(doc, 'label', 'kmc-sourcing-editor-field', 'Raison (facultative)');
          const reason = doc.createElement('textarea');
          reason.setAttribute('data-sourcing-reject-reason', '');
          label.appendChild(reason);
          editor.form.insertBefore(label, editor.form.querySelector('.kmc-sourcing-editor-actions'));
          editor.submit.textContent = 'Écarter le candidat';
          editor.submit.setAttribute('data-sourcing-reject-submit', '');
          editor.form.addEventListener('submit', async event => {
            event.preventDefault();
            await sendCandidateForm(context, editor,
              ENDPOINT + '/candidates/' + encodeURIComponent(row.candidate_ref) + '/reject',
              { reason: reason.value.trim() },
              row.candidate_ref + ' écarté du suivi actif.');
          });
          reason.focus();
        });
        actions.appendChild(reject);
      }
      if (candidatePromotionEligible(row)) {
        const promote = makeButton(doc, 'Transmettre au Catalogue', 'promote-candidate');
        promote.setAttribute('data-sourcing-promote', '');
        promote.addEventListener('click', () => runAction(context, promote, {
          url: ENDPOINT + '/candidates/' + encodeURIComponent(row.candidate_ref) + '/promote',
          body: {},
          runningMessage: 'Transmission du candidat en cours…',
          onSuccess: async response => {
            const productRef = response?.result?.product_ref || null;
            if (context.embedded) {
              const observed = await jsonRequest(context.fetch, ENDPOINT + '?candidate_ref=' + encodeURIComponent(row.candidate_ref));
              if (!productRef || !observed.candidates?.some(candidate =>
                candidate.candidate_ref === row.candidate_ref && candidate.product_ref === productRef)) {
                throw new Error('Remise Catalogue non confirmée par la relecture. Vérifiez le dossier.');
              }
              await context.reload();
              setFeedback(context.root, productRef + ' relu dans le Catalogue. La publication relève du Catalogue.', 'positive');
              return;
            }
            if (productRef) {
              row.product_ref = productRef;
              const promoted = text(doc, 'small', 'kmc-cand-ref', `Produit Catalogue : ${productRef}`);
              promoted.setAttribute('data-sourcing-product-ref', productRef);
              product.appendChild(promoted);
              promote.remove();
            }
            setFeedback(context.root, productRef
              ? `${productRef} créé inactif dans le Catalogue. Le prix et l’exposition restent à décider dans leurs écrans dédiés.`
              : 'Candidat transmis au Catalogue sous forme de brouillon inactif.', 'positive');
          },
        }));
        actions.appendChild(promote);
      }
      if (context.embedded && !row.product_ref && row.supplier_category
          && !['imported_to_catalog','rejected','archived','quarantined'].includes(row.state)
          && row.scan_result?.sourcing_decision !== 'EXCLUDED') {
        const classify = makeButton(doc, 'Classer en boutique', 'classify-boutique');
        classify.addEventListener('click', () => classifyBoutique(context, doc, row, classify));
        actions.appendChild(classify);
      }
      // Famille de calcul : sans elle le contrôle fournisseur reste « à surveiller » et l'approbation Catalogue est refusée.
      if (context.v44 && !row.product_ref && !row.komerce_category
          && !['imported_to_catalog','rejected','archived','quarantined'].includes(row.state)) {
        const family = makeButton(doc, 'Famille de calcul', 'resolve-category', true);
        family.addEventListener('click', () => chooseFamily(context, doc, row, family));
        actions.appendChild(family);
      }
      const link = text(doc, 'a', 'kmc-workspace-nav-link', 'Catalogue');
      link.href = '/admin/workspaces/catalog?search=' + encodeURIComponent(
        row.product_ref || row.candidate_ref || '');
      link.setAttribute('data-workspace-action', 'view-catalog');
      if (!context.embedded || context.user.role === 'admin') actions.appendChild(link);
      tr.appendChild(actions);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    slot.appendChild(wrapTable(doc,table));
  }

  function renderImports(rootNode, ui, doc, payload, context) {
    const slot = createSection(
      rootNode,
      ui,
      'Lancer un import',
      'Choisir une source réelle ou importer un fichier. Le Cockpit conserve l’historique des passages.'
    );

    const bar = doc.createElement('div');
    bar.className = 'kmc-workspace-section-actions';
    const manual = makeButton(doc, 'Import manuel', 'manual-import');
    const csv = makeButton(doc, 'Import CSV', 'csv-import', true);
    const json = makeButton(doc, 'Import JSON', 'json-import', true);
    if (context.v44) manual.textContent = 'Nouveau produit';
    const cockpit = text(doc, 'a', 'kmc-workspace-nav-link', 'Ouvrir le Cockpit →');
    cockpit.href = '/admin/import-runtime';
    bar.appendChild(manual);
    bar.appendChild(csv);
    // Dans le poste V44, le suivi et les sources ont déjà leurs onglets.
    if (context.v44) bar.appendChild(json);
    else bar.appendChild(cockpit);
    slot.appendChild(bar);
    // Les sources réelles remplacent les boutons CJ/AliExpress à volume 20 figé.
    const discoveryBar = doc.createElement('div');
    discoveryBar.className = 'kmc-workspace-section-actions';
    const sources = Array.isArray(payload.sources) ? payload.sources : [];
    sources.filter(source => source.status === 'active').forEach(source => {
      const label = source.label || source.adapter_type || source.source_ref;
      const ready = Boolean(source.connector_ready && source.discovery_ready
        && source.discovery_enabled && source.sync_enabled && source.import_enabled
        && !['missing', 'invalid'].includes(source.credential_status));
      if (!ready) {
        const setup = text(doc, 'a', 'kmc-workspace-nav-link',
          'Configurer la source · ' + label);
        setup.href = '/admin/import-runtime?view=sources';
        setup.title = 'Ouvrir la configuration et les prérequis de la source';
        discoveryBar.appendChild(setup);
        return;
      }
      const button = makeButton(doc, 'Importer · ' + label, 'import-source', true);
      button.title = 'Lancer une acquisition sans publication';
      button.addEventListener('click', () => {
        if (!context.confirm('Lancer l’acquisition fournisseur ' + label +
          ' ? Aucun produit ne sera publié automatiquement.')) return;
        runAction(context, button, {
          url: ENDPOINT + '/sources/' + encodeURIComponent(source.source_ref) + '/import-now',
          runningMessage: 'Acquisition fournisseur en cours…',
          successMessage: 'Acquisition terminée. Ouverture du suivi…',
          onSuccess(result) {
            const runRef = result?.result?.run_ref;
            if (runRef) context.navigate('/admin/import-runtime?run=' + encodeURIComponent(runRef));
            else setFeedback(context.root,
              'Aucune référence de passage retournée. Vérifiez le Cockpit avant toute relance.', 'critical');
          },
        });
      });
      discoveryBar.appendChild(button);
    });
    if (!sources.length) {
      discoveryBar.appendChild(text(doc, 'p', 'kmc-workspace-subtitle',
        'Aucune source configurée. Un import manuel reste possible.'));
    }
    if (!sources.length && !context.v44) {
      const setup = text(doc, 'a', 'kmc-workspace-nav-link', 'Configurer une source');
      setup.href = '/admin/import-runtime?view=sources';
      discoveryBar.appendChild(setup);
    }
    slot.appendChild(discoveryBar);

    // Un formulaire opérateur unique remplace les fenêtres prompt() en chaîne.
    const panel = doc.createElement('section');
    panel.className = 'kmc-workspace-section-actions';
    panel.setAttribute('data-sourcing-manual-panel', '');
    panel.hidden = true;
    const heading = text(doc, 'h3', 'kmc-workspace-title', 'Importer des produits');
    const supplier = doc.createElement('select');
    supplier.setAttribute('aria-label', 'Fournisseur enregistré');
    supplier.setAttribute('data-manual-supplier', '');
    // Fournisseur local absent de la liste : créé par la route Achats existante, puis sélectionné.
    const newSupplier = doc.createElement('input');
    newSupplier.setAttribute('aria-label', 'Nom du nouveau fournisseur local');
    newSupplier.setAttribute('data-manual-new-supplier', '');
    newSupplier.placeholder = 'Nom du nouveau fournisseur local';
    const addSupplier = makeButton(doc, 'Créer ce fournisseur', 'create-import-supplier', true);
    const editor = doc.createElement('textarea');
    editor.rows = 8;
    editor.setAttribute('aria-label', 'Données produit');
    editor.setAttribute('data-manual-products', '');
    const feedback = text(doc, 'p', 'kmc-workspace-subtitle', 'Aucun import envoyé.');
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('data-manual-feedback', '');
    const submit = makeButton(doc, 'Vérifier et importer', 'submit-manual-import');
    const cancel = makeButton(doc, 'Annuler', 'cancel-manual-import', true);
    panel.appendChild(heading);
    panel.appendChild(supplier);
    if (context.createSupplier) {
      panel.appendChild(newSupplier);
      panel.appendChild(addSupplier);
    }
    const productForm = context.v44 ? createProductFields(doc) : null;
    if (productForm) panel.appendChild(productForm.element);
    panel.appendChild(editor);
    const replay = doc.createElement('input');
    replay.type = 'checkbox';
    if (context.embedded) {
      const label = doc.createElement('label');
      label.appendChild(replay);
      label.appendChild(text(doc, 'span', '', 'Rejouer les données fournies'));
      panel.appendChild(label);
    }
    panel.appendChild(feedback);
    panel.appendChild(submit);
    panel.appendChild(cancel);
    slot.appendChild(panel);
    let mode = 'manual';
    addSupplier.addEventListener('click', async () => {
      const name = String(newSupplier.value || '').trim();
      if (name.length < 2) { feedback.textContent = 'Indiquez le nom du fournisseur.'; return; }
      if ([...supplier.children].some(o => String(o.textContent).split(' · ')[0].toLowerCase() === name.toLowerCase())) {
        feedback.textContent = 'Ce fournisseur existe déjà : choisissez-le dans la liste.'; return;
      }
      if (!context.confirm('Créer le fournisseur local « ' + name + ' » ?')) return;
      addSupplier.disabled = true;
      try {
        const created = await context.createSupplier(name);
        if (!created?.id) throw new Error('Création non confirmée. Relisez la liste avant de recommencer.');
        const option = doc.createElement('option');
        option.value = created.id;
        option.textContent = created.name + ' · local';
        supplier.appendChild(option);
        supplier.value = created.id;
        newSupplier.value = '';
        feedback.textContent = 'Fournisseur créé et sélectionné.';
      } catch (error) { feedback.textContent = error.message; }
      finally { addSupplier.disabled = false; }
    });
    async function open(modeValue) {
      mode = modeValue;
      panel.hidden = false;
      const guided = Boolean(productForm) && mode === 'manual';
      if (productForm) productForm.element.hidden = !guided;
      editor.hidden = guided;
      heading.textContent = guided ? 'Importer un produit' : mode === 'csv' ? 'Importer un CSV fournisseur' : 'Importer un JSON fournisseur';
      supplier.hidden = false;
      editor.placeholder = mode === 'csv'
        ? 'supplier_product_id,product_name,purchase_price,currency'
        : '[{"supplier_product_id":"REF-1","product_name":"Produit","purchase_price":100,"currency":"AED"}]';
      editor.value = '';
      replay.checked = false;
      feedback.textContent = 'Le Fournisseur central Hub est sélectionné par défaut. Choisissez un fournisseur réel enregistré si vous le connaissez.';
        supplier.replaceChildren();
        supplier.disabled = true;
        const loading = doc.createElement('option');
        loading.value = '';
        loading.textContent = 'Chargement des fournisseurs…';
        supplier.appendChild(loading);
        try {
          const rows = await jsonRequest(context.fetch, `${ENDPOINT}/catalog-suppliers`, { timeoutMs: LOAD_TIMEOUT_MS });
          supplier.replaceChildren();
          // Les fournisseurs créés par une recette restent en base mais ne sont pas proposés.
          const options = (Array.isArray(rows) ? rows : []).filter(row => row.recipe !== true);
          options.sort((a, b) => (a.system_key === 'central_hub' ? -1 : b.system_key === 'central_hub' ? 1 : a.name.localeCompare(b.name, 'fr')));
          options.forEach(row => {
            const option = doc.createElement('option');
            option.value = row.id;
            option.textContent = row.system_key === 'central_hub'
              ? 'Fournisseur central Hub · achats coordonnés par le Hub'
              : `${row.name} · ${row.platform}`;
            option.setAttribute('data-system-key', row.system_key || '');
            supplier.appendChild(option);
          });
          if (!options.some(row => row.system_key === 'central_hub')) {
            feedback.textContent = 'Fournisseur central Hub indisponible. L’import manuel est bloqué jusqu’au provisionnement.';
            submit.disabled = true;
            return;
          }
          supplier.value = options.find(row => row.system_key === 'central_hub').id;
          supplier.disabled = false;
          submit.disabled = false;
        } catch (error) {
          feedback.textContent = `Impossible de charger les fournisseurs enregistrés : ${error.message}`;
          submit.disabled = true;
        }
      supplier.focus?.();
    }
    manual.addEventListener('click', () => open('manual'));
    csv.addEventListener('click', () => open('csv'));
    json.addEventListener('click', () => open('json'));
    cancel.addEventListener('click', () => { panel.hidden = true; });
    submit.addEventListener('click', async () => {
      const selectedSupplierId = String(supplier.value || '').trim();
      const guided = Boolean(productForm) && mode === 'manual';
      if (guided && selectedSupplierId) {
        const problem = productForm.problem();
        if (problem) { feedback.textContent = problem; return; }
        editor.value = JSON.stringify([productForm.item(selectedSupplierId)]);
      }
      const raw = String(editor.value || '').trim();
      if (!selectedSupplierId || !raw) {
        feedback.textContent = 'Sélectionnez un fournisseur enregistré et renseignez les données produit.';
        return;
      }
      let body;
      if (mode !== 'csv') {
        let items;
        try { items = JSON.parse(raw); }
        catch (_) { feedback.textContent = 'JSON invalide : vérifiez la syntaxe.'; return; }
        if (!Array.isArray(items) || !items.length) { feedback.textContent = 'Le JSON doit être un tableau non vide.'; return; }
        body = { supplier_id: selectedSupplierId, source_type: 'manual', items };
      } else {
        body = { supplier_id: selectedSupplierId, source_type: 'csv', csv_text: raw };
      }
      const replaying = context.embedded && replay.checked;
      if (replaying && !context.confirm('Relancer le traitement de ces données fournisseur ?')) return;
      feedback.textContent = 'Transmission en cours…';
      const result = await runAction(context, submit, {
        url: replaying ? `${ENDPOINT}/import-runs/replay` : `${ENDPOINT}/imports`,
        body,
        successMessage: `${mode === 'csv' ? 'Import CSV' : 'Import manuel'} lancé. Suivez son passage dans le cockpit Sourcing.`,
      });
      // runAction recharge le panneau uniquement en cas de succès.
      // En cas d'échec, l'import reste modifiable, sans état trompeur.
      if (!result) feedback.textContent = 'Vérifiez le message d’erreur et le dernier passage avant de reprendre.';
    });
  }

  // Un produit saisi champ par champ : même contrat d'import (schéma 2) que le JSON, sans JSON à écrire.
  function createProductFields(doc) {
    const element = doc.createElement('div');
    element.className = 'v44-intake-fields';
    element.setAttribute('data-manual-product-form', '');
    const inputs = {};
    const add = (name, label, { type = 'text', value = '', choices = null } = {}) => {
      const wrap = text(doc, 'label', '', label);
      const input = doc.createElement(choices ? 'select' : 'input');
      if (choices) choices.forEach(choice => { const o = text(doc, 'option', '', choice); o.value = choice; input.appendChild(o); });
      else { input.type = type; if (type === 'number') { input.min = '0'; input.step = 'any'; } }
      input.name = name; input.value = value || (choices ? choices[0] : '');
      wrap.appendChild(input); element.appendChild(wrap); inputs[name] = input;
    };
    add('product_name', 'Nom du produit');
    add('reference', 'Référence fournisseur');
    add('unit_ref', 'Référence de l’unité (facultatif)');
    add('supplier_category', 'Catégorie fournisseur');
    add('purchase_price', 'Prix d’achat', { type: 'number' });
    add('currency', 'Devise', { choices: ['AED', 'EUR', 'USD', 'KMF', 'PLN'] });
    add('stock_available', 'Quantité disponible', { type: 'number' });
    add('weight_kg', 'Poids (kg)', { type: 'number' });
    add('image_url', 'Adresse de la photo', { type: 'url' });
    add('description', 'Description');
    const read = name => String(inputs[name].value || '').trim();
    return {
      element,
      problem() {
        if (read('product_name').length < 3) return 'Indiquez le nom du produit.';
        if (!/^[A-Za-z0-9._-]{2,100}$/.test(read('reference'))) return 'Référence fournisseur : lettres, chiffres, point, tiret ou souligné.';
        if (read('unit_ref') && !/^[A-Za-z0-9._-]{2,100}$/.test(read('unit_ref'))) return 'Référence de l’unité invalide.';
        if (!(Number(read('purchase_price')) > 0)) return 'Prix d’achat strictement positif requis.';
        if (!/^\d+$/.test(read('stock_available'))) return 'Quantité disponible : nombre entier requis.';
        if (read('weight_kg') && !(Number(read('weight_kg')) > 0)) return 'Poids positif attendu, ou laissez vide.';
        if (!/^https:\/\/\S+$/.test(read('image_url'))) return 'Adresse de photo en https requise.';
        return null;
      },
      item(supplierId) {
        const reference = read('reference'), unit = read('unit_ref') || reference;
        const price = Number(read('purchase_price')), stock = Number(read('stock_available')), currency = read('currency');
        return {
          schema_version: '2', supplier_product_id: reference, product_name: read('product_name'),
          description: read('description') || read('product_name'), supplier_category: read('supplier_category') || null,
          purchase_price: price, currency, stock_available: stock,
          ...(read('weight_kg') ? { weight_kg: Number(read('weight_kg')) } : {}),
          image_url: read('image_url'), media: [{ url: read('image_url'), role: 'PRODUCT', supplier_media_id: reference + '-IMG' }],
          option_axes: [],
          sellable_units: [{ supplier_sku: unit, supplier_unit_ref: unit,
            supplier_order_identity: { provider: 'local', version: 1, payload: { supplier_id: supplierId, supplier_unit_ref: unit } },
            option_values: {}, stock_available: stock, purchase_price: price, currency, is_active: true }],
        };
      },
    };
  }

  function renderPortfolio(rootNode, ui, doc, payload, context) {
    const slot = createSection(rootNode, ui, 'Portefeuille sourcing', 'Les champs opérationnels sourcing du produit sont modifiés via product_ref ; Product 360 reste la vue explicative.');
    const rows = payload.portfolio?.products || [];
    if (!rows.length) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Aucun produit dans l’analyse sourcing.'));
      return;
    }
    const table = doc.createElement('table');
    table.className = 'kmc-workspace-table';
    table.innerHTML = '<thead><tr><th>Référence</th><th>Produit</th><th>Rail</th><th>Coût</th><th>Poids</th><th>Cycle</th><th></th></tr></thead>';
    const tbody = doc.createElement('tbody');
    rows.slice(0, 150).forEach(row => {
      const tr = doc.createElement('tr');
      tr.appendChild(td(doc, row.product_ref));
      tr.appendChild(td(doc, row.name));
      tr.appendChild(td(doc, row.sourcing_rail));
      tr.appendChild(td(doc, formatKmf(row.cost_price_kmf)));
      tr.appendChild(td(doc, row.weight_g == null ? '—' : `${formatNumber(row.weight_g)} g`));
      tr.appendChild(td(doc, row.lifecycle_status));
      const actions = doc.createElement('td');
      const detail = text(doc, 'a', 'kmc-workspace-nav-link', 'Product 360');
      detail.href = contextualHref(`/admin/products/${encodeURIComponent(row.product_ref)}`, '/admin/workspaces/sourcing', 'Retour au sourcing');
      actions.appendChild(detail);
      const edit = makeButton(doc, 'Modifier sourcing', 'update-sourcing-product', true);
      edit.addEventListener('click', () => {
        const rail = context.prompt('Rail sourcing (A/B/C/D)', row.sourcing_rail || '');
        if (rail == null) return;
        const cost = context.prompt('Coût achat KMF', row.cost_price_kmf == null ? '' : String(row.cost_price_kmf));
        if (cost == null) return;
        const weight = context.prompt('Poids g', row.weight_g == null ? '' : String(row.weight_g));
        if (weight == null) return;
        runAction(context, edit, {
          url: `${ENDPOINT}/products/${encodeURIComponent(row.product_ref)}/update`,
          body: {
            ...(rail.trim() ? { sourcing_rail: rail.trim().toUpperCase() } : {}),
            ...(cost.trim() ? { cost_price_kmf: Number(cost) } : {}),
            ...(weight.trim() ? { weight_g: Number(weight) } : {}),
          },
          successMessage: `${row.product_ref} mis à jour côté sourcing.`,
        });
      });
      actions.appendChild(edit);
      tr.appendChild(actions);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    slot.appendChild(wrapTable(doc, table));
  }

  function renderSuppliers(rootNode, ui, doc, payload, context) {
    const v44 = context.v44 === true;
    const slot = v44 ? doc.createElement('section') : createSection(
      rootNode,
      ui,
      'Fournisseurs sourcing',
      '4E administre uniquement partner_type=sourcing. Transitaires, relais et équipes Hub restent hors de cette autorité.'
    );
    if (v44) {
      slot.dataset.v44SupplierRegistry = '';
      rootNode.appendChild(slot);
    }
    const bar = doc.createElement('div');
    bar.className = 'kmc-workspace-section-actions';
    const create = makeButton(doc, 'Nouveau fournisseur', 'create-supplier');
    bar.appendChild(create);
    if(v44){bar.classList.add('v44-supplier-toolbar');bar.prepend(text(doc,'h2','','Fournisseurs'));}
    slot.appendChild(bar);

    // Un seul éditeur intégré pour création et mise à jour : les routes
    // fournisseurs sourcing restent les seules autorités d'écriture.
    const panel = doc.createElement('section');
    panel.className = 'kmc-workspace-section-actions';
    panel.setAttribute('data-sourcing-supplier-panel', '');
    panel.hidden = true;
    const form = doc.createElement('form');
    form.className = 'kmc-workspace-section-actions';
    form.setAttribute('data-sourcing-supplier-form', '');
    if(v44){panel.classList.add('v44-supplier-editor');form.classList.add('v44-context-form');}
    const heading = text(doc, 'h3', 'kmc-workspace-subtitle', '');
    form.appendChild(heading);
    function supplierField(title, key, type = 'text') {
      const wrapper = doc.createElement('label');
      wrapper.className = 'kmc-catalog-fr-field';
      wrapper.appendChild(text(doc, 'span', 'kmc-catalog-fr-label', title));
      const input = doc.createElement('input');
      input.type = type;
      input.setAttribute('data-supplier-field', key);
      wrapper.appendChild(input);
      form.appendChild(wrapper);
      return { wrapper, input };
    }
    const nameField = supplierField('Nom du fournisseur', 'name');
    const countryField = supplierField(v44 ? 'Pays du fournisseur (code ISO)' : 'Code pays (2 lettres)', 'country_code');
    if(v44){
      // Existing global suppliers supply suggestions, not a closed world
      // list of countries and never the client-market capability list.
      const options=doc.createElement('datalist');
      options.id='v44-supplier-country-suggestions';
      const names=typeof Intl.DisplayNames==='function'?new Intl.DisplayNames(['fr'],{type:'region'}):null;
      const codes=[...new Set((payload.suppliers||[]).map(r=>String(r.country_code||'').toUpperCase()).filter(c=>/^[A-Z]{2}$/.test(c)))].sort();
      for(const code of codes){
        const option=doc.createElement('option');option.value=code;
        try{option.label=names?.of(code)||code;}catch{option.label=code;}
        options.appendChild(option);
      }
      countryField.input.setAttribute('list',options.id);
      countryField.input.placeholder='Ex. FR';
      countryField.wrapper.appendChild(options);
      countryField.wrapper.appendChild(text(doc,'small','','Choix suggérés à partir des pays des fournisseurs existants ; un nouveau code ISO reste possible.'));
    }
    const contactField = supplierField('Contact (facultatif)', 'contact_name');
    const delayField = supplierField('Délai fournisseur (jours)', 'lead_time_days', 'number');
    delayField.input.min = '0';
    delayField.input.step = '1';
    const feedback = text(doc, 'p', 'kmc-workspace-subtitle', '');
    feedback.setAttribute('data-supplier-feedback', '');
    feedback.setAttribute('role', 'status');
    form.appendChild(feedback);
    const save = makeButton(doc, 'Enregistrer', 'submit-supplier');
    save.type = 'submit';
    const cancel = makeButton(doc, 'Annuler', 'cancel-supplier', true);
    cancel.addEventListener('click', () => { panel.hidden = true; });
    if(v44){
      const actions=doc.createElement('div');actions.className='v44-context-form-actions';actions.append(cancel,save);form.appendChild(actions);
    }else{form.appendChild(save);form.appendChild(cancel);}
    panel.appendChild(form);
    slot.appendChild(panel);

    let editing = null;
    function openSupplierForm(row = null) {
      editing = row;
      heading.textContent = row ? 'Modifier · ' + row.partner_ref : 'Nouveau fournisseur sourcing';
      nameField.input.value = row?.name || '';
      countryField.input.value = row?.country_code || (v44 ? '' : 'AE');
      contactField.input.value = row?.contact_name || '';
      delayField.input.value = row?.lead_time_days == null ? '' : String(row.lead_time_days);
      countryField.wrapper.hidden = Boolean(row);
      contactField.wrapper.hidden = Boolean(row);
      delayField.wrapper.hidden = !row;
      feedback.textContent = 'Vérifiez les champs avant enregistrement.';
      panel.hidden = false;
      nameField.input.focus?.();
      panel.scrollIntoView?.({ block: 'nearest' });
    }
    create.addEventListener('click', () => openSupplierForm());
    form.addEventListener('submit', async (event) => {
      event?.preventDefault?.();
      const name = String(nameField.input.value || '').trim();
      if (!name) {
        feedback.textContent = 'Le nom du fournisseur est obligatoire.';
        return;
      }
      let url = ENDPOINT + '/suppliers';
      let body;
      if (editing) {
        const delay = String(delayField.input.value || '').trim();
        if (delay && (!/^(0|[1-9][0-9]*)$/.test(delay) || Number(delay) > 3650)) {
          feedback.textContent = 'Délai invalide : nombre entier de 0 à 3650 jours.';
          return;
        }
        url += '/' + encodeURIComponent(editing.partner_ref) + '/update';
        body = { name, ...(delay ? { lead_time_days: Number(delay) } : {}) };
      } else {
        const country = String(countryField.input.value || '').trim().toUpperCase();
        if (country && !/^[A-Z]{2}$/.test(country)) {
          feedback.textContent = 'Code pays invalide : deux lettres sont attendues.';
          return;
        }
        const contact = String(contactField.input.value || '').trim();
        body = { name, ...(country ? { country_code: country } : {}), ...(contact ? { contact_name: contact } : {}) };
      }
      feedback.textContent = 'Enregistrement en cours…';
      const result = await runAction(context, save, {
        url, body,
        successMessage: editing ? editing.partner_ref + ' mis à jour.' : name + ' ajouté aux fournisseurs sourcing.',
      });
      if (!result) feedback.textContent = 'Enregistrement refusé. Vérifiez le message d’erreur affiché.';
    });

    const rows = payload.suppliers || [];
    if (!rows.length) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Aucun fournisseur sourcing.'));
      return;
    }
    const table = doc.createElement('table');
    table.className = 'kmc-workspace-table';
    table.innerHTML = '<thead><tr><th>Référence</th><th>Fournisseur</th><th>Pays</th><th>Contact</th><th>Délai</th><th>État</th><th>Actions</th></tr></thead>';
    if(v44){table.classList.add('v44-business-table');table.dataset.v44SourcingRegistry='suppliers';}
    const tbody = doc.createElement('tbody');
    rows.forEach(row => {
      const tr = doc.createElement('tr');
      const refCell=td(doc,row.partner_ref);
      if(v44){
        const ref=makeButton(doc,row.partner_ref,'open-supplier-reference',true);ref.className='v44-object-link';ref.addEventListener('click',()=>openSupplierForm(row));refCell.replaceChildren(ref);
      }
      tr.appendChild(refCell);
      tr.appendChild(td(doc, row.name));
      const code=row.country_code;
      let country=row.country_label||code;
      if(v44&&code&&!row.country_label&&typeof Intl.DisplayNames==='function'){try{country=new Intl.DisplayNames(['fr'],{type:'region'}).of(code)||code;}catch{}}
      tr.appendChild(td(doc, country));
      tr.appendChild(td(doc, row.contact_name || row.contact_phone || row.contact_email));
      tr.appendChild(td(doc, row.lead_time_days == null ? '—' : `${row.lead_time_days} j`));
      tr.appendChild(td(doc, row.is_active ? 'Actif' : 'Inactif'));
      const actions = doc.createElement('td');
      const edit = makeButton(doc, 'Modifier', 'update-supplier', true);
      edit.addEventListener('click', () => openSupplierForm(row));
      actions.appendChild(edit);
      const toggle = makeButton(doc, row.is_active ? 'Désactiver' : 'Réactiver', 'toggle-supplier', true);
      toggle.addEventListener('click', () => {
        if (!context.confirm(`${row.is_active ? 'Désactiver' : 'Réactiver'} ${row.name} ?`)) return;
        runAction(context, toggle, {
          url: `${ENDPOINT}/suppliers/${encodeURIComponent(row.partner_ref)}/${row.is_active ? 'deactivate' : 'activate'}`,
          successMessage: `${row.partner_ref} mis à jour.`,
        });
      });
      actions.appendChild(toggle);
      tr.appendChild(actions);
      if(v44){
        ['Référence','Fournisseur','Pays','Contact','Délai','État','Actions'].forEach((label,i)=>tr.children[i].dataset.label=label);
        tr.children[4].classList.add('v44-numeric');tr.children[5].classList.add('v44-business-status',row.is_active?'is-valid':'is-suspended');
      }
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    if(v44){
      const filters=doc.createElement('div');filters.className='v44-supplier-filters';
      const search=doc.createElement('input');search.type='search';search.placeholder='Rechercher un fournisseur…';search.setAttribute('aria-label','Rechercher un fournisseur');
      const filter=doc.createElement('select');filter.setAttribute('aria-label','Statut fournisseur');
      for(const [value,label] of [['all','Tous les statuts'],['active','Actifs'],['inactive','Inactifs']]){const opt=doc.createElement('option');opt.value=value;opt.textContent=label;filter.appendChild(opt);}
      const count=text(doc,'p','v44-supplier-count','');count.setAttribute('role','status');
      filters.append(search,filter);slot.append(filters,count);
      function apply(){
        context.supplierFilter={search:search.value,status:filter.value};
        const q=search.value.trim().toLocaleLowerCase('fr');
        let n=0;
        [...tbody.children].forEach((tr,i)=>{
          const row=rows[i];const matchStatus=filter.value==='all'||(filter.value==='active')===Boolean(row.is_active);
          const matchText=tr.textContent.toLocaleLowerCase('fr').includes(q);
          tr.hidden=!(matchStatus&&matchText);if(!tr.hidden)n++;
        });count.textContent=n+' fournisseur(s) sur '+rows.length;
      }
      search.value=context.supplierFilter?.search||'';filter.value=context.supplierFilter?.status||'all';
      search.addEventListener('input',apply);filter.addEventListener('change',apply);apply();
    }
    slot.appendChild(wrapTable(doc, table));
  }

  // Native V44 host: reuse the same editor, validation, routes and readback
  // as the Canonical supplier page; no second writer or nested old shell.
  async function mountSuppliers(options={}){
    const rootNode=options.root,doc=options.document,fetchFn=options.fetch;
    if(!rootNode||!doc||typeof fetchFn!=='function')throw new Error('supplier_registry_dependencies_missing');
    const context={v44:true,root:rootNode,fetch:fetchFn,confirm:options.confirm||(()=>false),supplierFilter:null};
    context.reload=async()=>{
      const payload=await jsonRequest(fetchFn,ENDPOINT,{timeoutMs:LOAD_TIMEOUT_MS});
      if(payload?.scope?.mode!=='global_sourcing'||!Array.isArray(payload.suppliers))throw new Error('Périmètre Sourcing invalide.');
      if(!rootNode.isConnected)return payload;
      rootNode.replaceChildren();
      const feedback=text(doc,'p','kmc-workspace-feedback','');feedback.dataset.workspaceFeedback='';feedback.setAttribute('role','status');rootNode.appendChild(feedback);
      renderSuppliers(rootNode,null,doc,payload,context);
      return payload;
    };
    return context.reload();
  }

  // Poste V44 : import et traitement des candidats, mêmes rendus et mêmes routes que l'écran canonique.
  async function mountIntake(options={}){
    const rootNode=options.root,doc=options.document,fetchFn=options.fetch;
    if(!rootNode||!doc||typeof fetchFn!=='function')throw new Error('sourcing_intake_dependencies_missing');
    const context={v44:true,embedded:true,root:rootNode,fetch:fetchFn,user:options.user||{},confirm:options.confirm||(()=>false),
      createSupplier:options.createSupplier||null,navigate:options.navigate||(()=>{})};
    context.reload=async()=>{
      const payload=await jsonRequest(fetchFn,ENDPOINT,{timeoutMs:LOAD_TIMEOUT_MS});
      if(payload?.scope?.mode!=='global_sourcing'||!Array.isArray(payload.candidates))throw new Error('Périmètre Sourcing invalide.');
      if(!rootNode.isConnected)return payload;
      rootNode.replaceChildren();
      const feedback=text(doc,'p','kmc-workspace-feedback','');feedback.dataset.workspaceFeedback='';feedback.setAttribute('role','status');rootNode.appendChild(feedback);
      renderImports(rootNode,options.ui,doc,payload,context);
      renderCandidates(rootNode,options.ui,doc,payload,context);
      return payload;
    };
    await context.reload();
    options.onReload?.();
  }

  function renderPayload(rootNode, ui, doc, payload, context) {
    rootNode.className = 'kmc-operations-workspace kmc-sourcing-workspace';
    rootNode.setAttribute('data-workspace-kind', 'sourcing');
    rootNode.replaceChildren();
    rootNode.appendChild(createHeader(doc));
    const metrics = doc.createElement('section');
    metrics.className = 'kmc-workspace-metrics';
    rootNode.appendChild(metrics);
    ui.MetricStrip.render(metrics, { items: metricItems(payload.summary) });
    const open = (payload.candidates || []).filter(row =>
      sourcingRemedy(row) || candidatePromotionEligible(row) || candidateWatchActionEligible(row)).length;
    // Technical fallback only: legacy path is no longer a parallel Sourcing dashboard.
    const pages = context.partnerManagement
      ? [{key:'suppliers',label:'Partenaires fournisseurs',count:(payload.suppliers || []).length,render:renderSuppliers}]
      : context.focusCandidateRef
        ? [{key:'candidates',label:'Candidats Sourcing',count:open,render:renderCandidates}]
        : [
            {key:'imports',label:'Importer',count:(payload.imports || []).length,render:renderImports},
            {key:'candidates',label:'Candidats Sourcing',count:open,render:renderCandidates},
            ...(context.embedded ? [{key:'portfolio',label:'Portefeuille',count:(payload.portfolio?.products || []).length,render:renderPortfolio}] : []),
          ];
    const nav = doc.createElement('nav');
    nav.className = 'kmc-sourcing-tabs';
    nav.setAttribute('role','tablist');
    nav.setAttribute('aria-label','Rubriques du Sourcing');
    rootNode.appendChild(nav);
    const panels = new Map();
    const tabs = new Map();
    for (const page of pages) {
      const button = text(doc,'button','kmc-sourcing-tab',page.label+' · '+formatNumber(page.count));
      button.type = 'button';
      button.id = 'kmc-sourcing-tab-'+page.key;
      button.setAttribute('role','tab');
      button.setAttribute('aria-controls','kmc-sourcing-panel-'+page.key);
      button.addEventListener('click',()=>context.selectTab(page.key));
      nav.appendChild(button);
      tabs.set(page.key,button);
      const panel = doc.createElement('div');
      panel.className = 'kmc-sourcing-tab-panel';
      panel.id = 'kmc-sourcing-panel-'+page.key;
      panel.setAttribute('role','tabpanel');
      panel.setAttribute('aria-labelledby',button.id);
      rootNode.appendChild(panel);
      panels.set(page.key,panel);
    }
    context.selectTab = key => {
      context.activeTab = panels.has(key) ? key : pages[0].key;
      panels.forEach((panel,tab) => {
        const selected = tab === context.activeTab;
        panel.hidden = !selected;
        tabs.get(tab).setAttribute('aria-selected',String(selected));
        tabs.get(tab).tabIndex = selected ? 0 : -1;
      });
    };
    for (const page of pages) page.render(panels.get(page.key),ui,doc,payload,context);
    context.selectTab(context.focusCandidateRef ? 'candidates' : context.partnerManagement ? 'suppliers' : context.activeTab);
  }

  async function mount(options = {}) {
    const rootNode = options.root;
    const doc = options.document;
    const ui = options.ui;
    const fetchFn = options.fetch;
    if (!rootNode || !doc || !ui || typeof fetchFn !== 'function') {
      throw new Error('canonical_sourcing_workspace_dependencies_missing');
    }
    const focusSearch = options.locationSearch ??
      (typeof globalThis !== 'undefined' && globalThis.location ? globalThis.location.search : '');
    const search = new URLSearchParams(focusSearch || '');
    // In a real browser, old links converge on the single Live screen.
    // Only a focused source-fact correction and optional partner administration
    // keep this narrow legacy surface, without multiple operator tabs.
    if (typeof window !== 'undefined' &&
        window.location?.pathname === '/admin/workspaces/sourcing' &&
        !search.get('candidate_ref') && !['partners','manual'].includes(search.get('mode'))) {
      const href = '/admin/import-runtime' +
        (search.get('tab') === 'imports' || search.get('tab') === 'suppliers' ? '?view=sources' :
        search.get('tab') === 'candidates' ? '#sourcing-actions' : '');
      (options.navigate || (url => window.location.assign(url)))(href);
      return { redirected: true, href };
    }
    const context = {
      focusCandidateRef: new URLSearchParams(focusSearch || '').get('candidate_ref'),
      embedded: options.embedded === true,
      partnerManagement: search.get('mode') === 'partners',
      activeTab: ['imports','candidates','suppliers','portfolio'].includes(new URLSearchParams(focusSearch || '').get('tab'))
        ? new URLSearchParams(focusSearch || '').get('tab') : 'imports',
      selectTab: null,
      root: rootNode,
      user: options.user || {},
      fetch: fetchFn,
      confirm: options.confirm || (typeof window !== 'undefined' ? window.confirm.bind(window) : () => true),
      prompt: options.prompt || (typeof window !== 'undefined' ? window.prompt.bind(window) : () => null),
      reload: null,
      createSupplier: options.user?.role === 'admin' && options.embedded !== true
        ? name => jsonRequest(fetchFn, '/api/purchasing/suppliers', { method: 'POST', body: { name, platform: 'local', auto_order: false } }) : null,
      navigate: options.navigate || (href => { if (typeof window !== 'undefined') window.location.assign(href); }),
    };
    const workspaceBusy = () => {
      const active = doc.activeElement;
      return Boolean(rootNode.querySelector?.('[data-sourcing-editor-overlay], [aria-modal="true"]') ||
        (active && rootNode.contains?.(active) &&
        active.matches?.('input,textarea,select,[contenteditable="true"]')));
    };
    context.reload = async ({ background = false } = {}) => {
      try {
        const search = options.locationSearch
          ?? (typeof globalThis !== 'undefined' && globalThis.location ? globalThis.location.search : '');
        const diagnostic = new URLSearchParams(search || '').get('diagnostic') === '1';
        const params = new URLSearchParams();
        if (diagnostic) params.set('include', 'health');
        if (context.focusCandidateRef) params.set('candidate_ref', context.focusCandidateRef);
        const endpoint = ENDPOINT + (params.toString() ? '?' + params.toString() : '');
        const payload = await jsonRequest(fetchFn, endpoint, { timeoutMs: diagnostic ? 60000 : LOAD_TIMEOUT_MS });
        if (background && workspaceBusy()) return payload;
        renderPayload(rootNode, ui, doc, payload, context);
        rootNode.removeAttribute?.('data-dashboard-stale');
        return payload;
      } catch (error) {
        if (background) {
          if (error.status === 401 || error.status === 403) {
            // Refus serveur = droits retirés : effacer immédiatement la vue précédente.
            rootNode.replaceChildren();
            const notice = doc.createElement('p');
            notice.setAttribute('role', 'alert');
            notice.textContent = 'Accès expiré ou non autorisé. Rechargez votre session.';
            rootNode.appendChild(notice);
            rootNode.removeAttribute?.('data-dashboard-stale');
          } else rootNode.setAttribute?.('data-dashboard-stale','true');
          throw error;
        }
        rootNode.replaceChildren();
        const panel = doc.createElement('section');
        panel.className = 'kmc-workspace-header';
        panel.appendChild(text(doc, 'span', 'kmc-workspace-kicker', 'SOURCING'));
        panel.appendChild(text(doc, 'h1', 'kmc-workspace-title', 'Accès Sourcing indisponible'));
        panel.appendChild(text(doc, 'p', 'kmc-workspace-subtitle', error.message));
        rootNode.appendChild(panel);
        throw error;
      }
    };
    globalThis.KomerceDashboardFreshness?.watch?.({
      root:rootNode, pollMs:60000, streamEnabled:options.user?.role === 'admin',
      isBusy:workspaceBusy,
      refresh:() => context.reload({ background:true }),
    });
    return context.reload();
  }

  return Object.freeze({ ENDPOINT, metricItems, sourcingRemedy, nextCandidateAction, candidatePromotionEligible, mount, mountSuppliers, mountIntake });
});
