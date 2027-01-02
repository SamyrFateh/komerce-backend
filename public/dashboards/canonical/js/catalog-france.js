/**
 * @komerce-arch
 * @role          catalog-france-eligibility-panel
 * @domain        catalog
 * @layer         ui
 * @criticality   medium
 * @inputs        product_inspector_panel, product_ref, fetch
 * @outputs       france_eligibility_decision
 * @depends       none
 * @used-by       public/dashboards/canonical/js/catalog-workspace.js, public/dashboards/canonical/js/product-360.js
 * @db-read       none
 * @db-write      none
 * @doctrine      eligibility_is_not_availability, missing_eligibility_is_disabled
 * @impact-areas  admin-dashboard, catalog
 * @version       2027-01
 */
(function initCatalogFrance(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.KomerceCatalogFrance = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createCatalogFrance() {
  function el(doc, tag, className, value) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (value) node.textContent = value;
    return node;
  }

  /** Interrupteur « Livraison France » de la fiche. N'affiche que ce que le serveur a confirmé. */
  function attach({ doc, panel, productRef, fetchFn }) {
    const url = '/api/admin/workspaces/catalog/products/' + encodeURIComponent(productRef) + '/france';
    const section = el(doc, 'section', 'kmc-catalog-france');
    section.setAttribute('data-catalog-france', '');
    panel.insertBefore(section, panel.querySelector('[data-catalog-action-dock]') || null);

    async function call(options) {
      const response = await fetchFn(url, { credentials: 'same-origin', ...options });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || 'Livraison France indisponible.');
      return body;
    }

    function render(state, message) {
      section.replaceChildren();
      const label = el(doc, 'label', 'kmc-catalog-quality-actions');
      const box = el(doc, 'input');
      box.type = 'checkbox';
      box.checked = state.enabled;
      label.appendChild(box);
      label.appendChild(el(doc, 'strong', 'kmc-catalog-quality-state', ' Livraison France'));
      section.appendChild(label);
      section.appendChild(el(doc, 'p', 'kmc-catalog-correction-hint',
        'Autorisation seulement : aucun prix ni vente France pour l’instant.'));
      box.addEventListener('change', () => save(state, box.checked, state.excluded_sku_ids));

      if (state.enabled && state.skus.length > 1) {
        const chips = el(doc, 'div', 'kmc-catalog-quick-filters');
        chips.appendChild(el(doc, 'span', 'kmc-catalog-quick-label', 'Variantes autorisées'));
        state.skus.forEach(sku => {
          const allowed = !state.excluded_sku_ids.includes(sku.id);
          const chip = el(doc, 'button', 'kmc-catalog-quick-chip', sku.label);
          chip.type = 'button';
          chip.setAttribute('aria-pressed', String(allowed));
          chip.addEventListener('click', () => save(state, true, allowed
            ? [...state.excluded_sku_ids, sku.id]
            : state.excluded_sku_ids.filter(id => id !== sku.id)));
          chips.appendChild(chip);
        });
        section.appendChild(chips);
      }
      const feedback = el(doc, 'p', 'kmc-catalog-inspector-feedback', message || '');
      feedback.setAttribute('role', 'status');
      section.appendChild(feedback);
    }

    async function save(previous, enabled, excluded) {
      section.querySelectorAll('input,button').forEach(node => { node.disabled = true; });
      try {
        const saved = await call({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled, excluded_sku_ids: excluded }),
        });
        render({ ...previous, ...saved }, 'Enregistré.');
      } catch (error) {
        render(previous, error.message);
      }
    }

    return call({}).then(state => render(state)).catch(error => {
      section.replaceChildren(el(doc, 'p', 'kmc-catalog-inspector-feedback', error.message));
    });
  }

  /** Liste du Catalogue : un interrupteur par produit, et une sélection pour décider à plusieurs. */
  function createList({ doc, fetchFn }) {
    const rows = new Map();
    const bar = el(doc, 'div', 'kmc-workspace-section-actions kmc-catalog-france-bar');
    const count = el(doc, 'strong');
    const feedback = el(doc, 'span', 'kmc-catalog-correction-hint');
    feedback.setAttribute('role', 'status');
    const selected = () => [...rows].filter(([, row]) => row.pick.checked).map(([ref]) => ref);

    function refresh() {
      const n = selected().length;
      count.textContent = n ? n + ' sélectionné(s)' : '';
      allow.hidden = !n;
      remove.hidden = !n;
      bar.hidden = !n && !feedback.textContent;
    }

    async function decide(refs, enabled) {
      const controls = [allow, remove, ...refs.flatMap(ref => [rows.get(ref).box, rows.get(ref).pick])];
      controls.forEach(node => { node.disabled = true; });
      try {
        const response = await fetchFn('/api/admin/workspaces/catalog/france', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ product_refs: refs, enabled }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'Livraison France indisponible.');
        body.updated.forEach(ref => { rows.get(ref).confirmed = enabled; rows.get(ref).pick.checked = false; });
        feedback.textContent = body.updated.length + (enabled ? ' autorisé(s) pour la France' : ' retiré(s) de la France') +
          (body.refused.length ? ' · refusé, hors Hub de Dubaï : ' + body.refused.join(', ') : '');
      } catch (error) {
        feedback.textContent = error.message;
      }
      refs.forEach(ref => { rows.get(ref).box.checked = rows.get(ref).confirmed; });
      controls.forEach(node => { node.disabled = false; });
      refresh();
    }

    function button(label, enabled) {
      const node = el(doc, 'button', 'kmc-workspace-action' + (enabled ? '' : ' is-secondary'), label);
      node.type = 'button';
      node.addEventListener('click', () => decide(selected(), enabled));
      return node;
    }
    const allow = button('Autoriser la France', true);
    const remove = button('Retirer la France', false);
    [count, allow, remove, feedback].forEach(node => bar.appendChild(node));

    function check(label, hint, onChange) {
      const wrapper = el(doc, 'label', 'kmc-catalog-france-check');
      const box = el(doc, 'input');
      box.type = 'checkbox';
      box.setAttribute('aria-label', hint);
      box.addEventListener('change', onChange);
      wrapper.appendChild(box);
      wrapper.appendChild(el(doc, 'span', '', label));
      return { wrapper, box };
    }

    function cell(row) {
      const ref = row.product_ref;
      const td = el(doc, 'td', 'kmc-catalog-france-cell');
      td.setAttribute('data-label', 'France');
      const toggle = check('Autorisé', 'Livraison France pour ' + ref, () => decide([ref], toggle.box.checked));
      const pick = check('Sélectionner', 'Sélectionner ' + ref, refresh);
      toggle.box.checked = row.france_enabled === true;
      rows.set(ref, { box: toggle.box, pick: pick.box, confirmed: toggle.box.checked });
      td.appendChild(toggle.wrapper);
      td.appendChild(pick.wrapper);
      return td;
    }
    refresh();
    return { bar, cell };
  }

  return { attach, createList };
});
