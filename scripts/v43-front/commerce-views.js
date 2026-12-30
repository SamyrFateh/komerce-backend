/**
 * Rendu Commerce V43 : colle d'affichage. Le CORPS de la page vient du module extrait de la référence (commerce-reference.js, généré par scripts/v43-front-build.js,
 * provenance hachée) ; les valeurs viennent de l'adaptateur par les lecteurs purs de commerce-reader.js. Ici : refus par rôle et par marché, sélecteur de marché,
 * et « Autres actions » (ce qui sort de la maquette : horloges de décision du serveur). Aucun calcul, aucun geste d'écriture.
 */
(function (root) {
  'use strict';
  const R = () => root.V43CommerceReader || require('./commerce-reader.js');
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NPT = '<div class="note" data-projection="non-projete">Non disponible : la lecture de Commerce n’est pas fournie par le serveur pour ce marché.</div>';
  const v = x => (x == null ? 'Non disponible' : esc(x));
  /** Jour lu dans le fuseau de la journée commerciale ; une valeur illisible reste visible telle quelle. */
  const day = (at, timeZone) => { const d = new Date(at ?? NaN); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('fr-FR', { timeZone: timeZone && !/^\d{4}-\d\d-\d\d$/.test(at) ? timeZone : 'UTC' }) : v(at); };
  function instance(s) {
    const E = R().make(s, { esc }, s.scope && s.scope.name ? s.scope.name : 'Marché ' + s.market);
    return { E, ref: root.V43CommerceReference(E) };
  }
  function others(s) {
    if (!s.kpis) return '';
    const w = s.window || {}, sig = (s.signals || []).map(x => '<tr><td>' + v(x.label) + '</td><td>' + v(x.helper) + '</td><td>' + v(x.count) + '</td></tr>').join('');
    return '<details><summary>Autres actions</summary><section class="panel"><h2>Période et indicateurs hors maquette</h2><div class="sheet"><table class="table"><tbody>'
      + '<tr><td>Fenêtre de la cohorte</td><td data-commerce-window>' + day(w.from, w.timezone) + ' → ' + day(w.to, w.timezone) + '</td></tr><tr><td>Fuseau de la journée commerciale</td><td>' + v(w.timezone) + '</td></tr>'
      + '<tr><td>Panier moyen des ventes payées</td><td>' + (s.kpis.basket ? v(s.kpis.basket.value) + ' ' + v(s.kpis.basket.unit) : 'Non disponible') + '</td></tr>'
      + '<tr><td>Produits actifs vendus</td><td>' + v(s.kpis.soldProducts) + '</td></tr>'
      + '<tr><td>Achats payés sans compte identifié</td><td>' + v(s.buyers && s.buyers.unidentified) + '</td></tr></tbody></table></div></section>'
      + '<section class="panel"><h2>Signaux de décision du serveur</h2><div class="sheet"><table class="table"><thead><tr><th>Signal</th><th>Précision</th><th>Nombre</th></tr></thead><tbody>'
      + (sig || '<tr><td colspan="3">Aucun signal</td></tr>') + '</tbody></table></div></section></details>';
  }
  // Catalogue thumbnails are supplementary presentation, never a new fact or an external lookup.
  function thumbnailUrl(value) {
    if (typeof value !== 'string' || !value.trim() || /[\u0000-\u0020\u007f]/.test(value)) return null;
    try {
      if (value.startsWith('/') && !value.startsWith('//') && !value.includes('\\')) return value;
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }
  function decorateProducts(el, s) {
    if (!Array.isArray(s.products) || !el.querySelectorAll) return;
    const table = [...el.querySelectorAll('section.panel')].find(panel => panel.querySelector('h2')?.textContent === 'Assortiment · ventes lignes');
    const rows = table?.querySelectorAll('tbody tr') || [];
    s.products.forEach((product, index) => {
      const cell = rows[index]?.querySelector('td');
      const url = thumbnailUrl(product.image);
      if (!cell || !url) return;
      const img = el.ownerDocument.createElement('img');
      img.alt = '';
      img.width = 36; img.height = 36;
      img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
      img.style.cssText = 'object-fit:contain;vertical-align:middle;margin-right:8px;border-radius:4px;background:#fff';
      img.addEventListener('error', () => img.remove(), { once: true });
      img.src = url;
      cell.prepend(img);
    });
  }
  function render(el, s) {
    const { E, ref } = instance(s);
    let heading = ref.heading();
    const pills = [...heading.matchAll(/<span class="pill">[^<]*<\/span>/g)];
    if (s.scopes.length > 1 && pills[0]) heading = heading.replace(pills[0][0], '<label class="pill">Marché <select id="market">' + s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc('Marché ' + c) + '</option>').join('') + '</select></label>');
    const shell = typeof window !== 'undefined' && window.parent !== window && new URLSearchParams(window.location.search).get('v44_shell') === '1';
    el.innerHTML = (shell ? '' : heading) + (s.kpis ? ref.body() : '<div class="panel"><h2>Commerce</h2>' + NPT + '</div>');
    decorateProducts(el, s);
    const slot = el.ownerDocument && el.ownerDocument.getElementById('other-actions');
    if (slot) slot.innerHTML = others(s);
    return E;
  }
  const api = { render, instance, others, thumbnailUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43CommerceViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
