/**
 * Rendu Expéditions & douane V43 : colle d'affichage. Le CORPS de la page vient du module extrait de la référence (shipping-reference.js, généré par
 * scripts/v43-front-build.js, provenance hachée) ; les valeurs viennent de l'adaptateur par les lecteurs purs de shipping-reader.js. Ici : refus par rôle et par
 * marché, sélecteur de marché, et « Autres actions » (ce qui sort de la maquette : montants et dossiers de douane du serveur). Aucun calcul, aucun geste d'écriture.
 */
(function (root) {
  'use strict';
  const R = () => root.V43ShippingReader || require('./shipping-reader.js');
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NPT = '<div class="note" data-projection="non-projete">Non projeté : la lecture des expéditions n’est pas fournie par le serveur pour ce marché.</div>';
  const v = (x, unit) => (x == null ? 'Non projeté' : esc(x) + (unit ? ' ' + unit : ''));
  function instance(s, tab) {
    const E = R().make(s, { esc }, s.scope && s.scope.name ? s.scope.name : 'Marché ' + s.market);
    E.tab = tab || '';
    return { E, ref: root.V43ShippingReference(E) };
  }
  function others(s) {
    if (!s.customs || s.role === 'agent_transitaire') return '';
    const rows = s.customs.shipments.map(d => '<tr><td>' + v(d.ref) + '</td><td>' + v(d.transitaire) + '</td><td>' + v(d.mode) + '</td><td>' + v(d.cif, 'KMF') + '</td><td>' + v(d.customs, 'KMF') + '</td><td>' + v(d.freight, 'KMF') + '</td><td>' + v(d.parcels) + '</td><td>' + (d.active ? v(d.status) : 'Inactif') + '</td></tr>').join('');
    return '<details><summary>Autres actions</summary><section class="panel"><h2>Dossiers de douane du marché</h2><p class="muted" data-shipping-candidates>Colis sans dossier : ' + esc(s.customs.candidates) + '</p>'
      + '<div class="sheet"><table class="table"><thead><tr><th>Dossier</th><th>Transitaire</th><th>Mode</th><th>Valeur CIF</th><th>Droits payés</th><th>Fret</th><th>Colis liés</th><th>État</th></tr></thead><tbody>'
      + (rows || '<tr><td colspan="8">Aucun dossier</td></tr>') + '</tbody></table></div></section></details>';
  }
  function render(el, s, tab) {
    const { E, ref } = instance(s, tab);
    let heading = ref.heading();
    if (s.scopes.length > 1) heading = heading.replace(/<span class="pill">[^<]*<\/span>/, '<label class="pill">Marché <select id="market">' + s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc('Marché ' + c) + '</option>').join('') + '</select></label>');
    el.innerHTML = heading + (s.transit ? ref.body() : '<div class="panel"><h2>Expéditions</h2>' + NPT + '</div>');
    const slot = el.ownerDocument && el.ownerDocument.getElementById('other-actions');
    if (slot) slot.innerHTML = others(s);
    return E;
  }
  const api = { render, instance, others };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ShippingViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
