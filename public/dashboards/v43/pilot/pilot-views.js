/**
 * Rendu Pilotage V43 : colle d'affichage. Le CORPS de la page vient du module extrait de la référence (pilot-reference.js, généré par scripts/v43-front-build.js,
 * provenance hachée) ; les valeurs viennent de l'adaptateur par les lecteurs purs de pilot-reader.js. Ici : refus par rôle et par marché, sélecteur de marché,
 * et « Autres actions » (ce qui sort de la maquette : horloges de décision du serveur). Aucun calcul, aucun geste d'écriture.
 */
(function (root) {
  'use strict';
  const R = () => root.V43PilotReader || require('./pilot-reader.js');
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NPT = '<div class="note" data-projection="non-projete">Non projeté : la lecture du pilotage n’est pas fournie par le serveur pour ce marché.</div>';
  const v = x => (x == null ? 'Non projeté' : esc(x));
  function instance(s) {
    const E = R().make(s, { esc }, s.scope && s.scope.name ? s.scope.name : 'Marché ' + s.market);
    return { E, ref: root.V43PilotReference(E) };
  }
  function others(s) {
    if (!s.clocks) return '';
    const f = s.clocks.flow || {}, e = s.clocks.economic || {};
    return '<details><summary>Autres actions</summary><section class="panel"><h2>Horloges de décision</h2><div class="sheet"><table class="table"><tbody>'
      + '<tr><td>Flux : fenêtre</td><td data-pilot-flow>' + v(f.from) + ' → ' + v(f.to) + '</td></tr><tr><td>Flux : fuseau</td><td>' + v(f.timezone) + '</td></tr>'
      + '<tr><td>Résultat économique : début de période (UTC)</td><td data-pilot-eco>' + v(e.period_start) + '</td></tr></tbody></table></div></section></details>';
  }
  function render(el, s) {
    const { E, ref } = instance(s);
    let heading = ref.heading();
    const pills = [...heading.matchAll(/<span class="pill">[^<]*<\/span>/g)];
    if (s.scopes.length > 1 && pills[0]) heading = heading.replace(pills[0][0], '<label class="pill">Marché <select id="market">' + ['ALL', ...s.scopes].map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc(c === 'ALL' ? 'Tous les marchés autorisés' : 'Marché ' + c) + '</option>').join('') + '</select></label>');
    el.innerHTML = heading + (s.market === 'ALL'
      ? (s.kpis ? '<div class="note">Indicateurs centraux fournis par le serveur · montants en EUR si projetés. Le comparatif reste par marché autorisé.</div>' : '<div class="note" data-projection="non-projete">Indicateurs consolidés : Non projeté. Le comparatif présente uniquement les lectures autorisées par marché.</div>') + ref.body()
      : s.kpis ? ref.body() : '<div class="panel"><h2>Pilotage</h2>' + NPT + '</div>');
    const slot = el.ownerDocument && el.ownerDocument.getElementById('other-actions');
    if (slot) slot.innerHTML = others(s);
    return E;
  }
  const api = { render, instance, others };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43PilotViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
