/**
 * Rendu Alertes & exceptions V43 : colle d'affichage. Le CORPS de la page vient du module extrait de la référence (action-reference.js, généré par
 * scripts/v43-front-build.js, provenance hachée) ; les valeurs viennent de l'adaptateur par les lecteurs purs de action-reader.js. Ici : refus par rôle et par marché,
 * sélecteur de marché. Aucun calcul, aucun geste d'écriture (prise en charge, report, résolution : lot C).
 */
(function (root) {
  'use strict';
  const R = () => root.V43ActionReader || require('./action-reader.js');
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = '<div class="note" data-projection="non-projete">Non projeté : la lecture des signaux n’est pas fournie par le serveur pour ce marché.</div>';
  function instance(s, tab) {
    const E = R().make(s, { esc }, s.scope && s.scope.name ? s.scope.name : 'Marché ' + s.market);
    E.tab = tab || '';
    return { E, ref: root.V43ActionReference(E) };
  }
  function render(el, s, tab) {
    const { ref } = instance(s, tab);
    let heading = ref.heading();
    if (s.scopes.length > 1) heading = heading.replace(/<span class="pill">[^<]*<\/span>/, '<label class="pill">Marché <select id="market">' + s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc('Marché ' + c) + '</option>').join('') + '</select></label>');
    el.innerHTML = heading + (s.active ? ref.body() : '<div class="panel"><h2>Exceptions</h2>' + NP + '</div>');
    return ref.tab();
  }
  const api = { render, instance };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ActionViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
