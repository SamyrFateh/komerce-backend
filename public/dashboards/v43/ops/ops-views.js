/**
 * Rendu Supervision des opérations V43 : colle d'affichage. Le CORPS de la page vient du module extrait de la référence (ops-reference.js, généré par
 * scripts/v43-front-build.js, provenance hachée) ; les valeurs viennent de l'adaptateur par les lecteurs purs de ops-reader.js. Ici : refus par rôle et par
 * marché, sélecteur de marché, état du détail. Aucun calcul, aucun geste d'écriture.
 */
(function (root) {
  'use strict';
  const R = () => root.V43OpsReader || require('./ops-reader.js');
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = '<div class="note" data-projection="non-projete">Non projeté : la lecture de la chaîne n’est pas fournie par le serveur pour ce marché.</div>';
  /** Instancie le module extrait sur l'état courant ; `filter` = { phase, health } du détail en cours. */
  function instance(s, filter) {
    const E = R().make(s, { esc }, s.scope && s.scope.name ? s.scope.name : 'Marché ' + s.market);
    const ref = root.V43OpsReference(E);
    E.phases = () => ref.phases();
    ref.select(filter.phase, filter.health);
    return { E, ref };
  }
  function render(el, s, filter) {
    const { E, ref } = instance(s, filter);
    let heading = ref.heading();
    if (s.scopes.length > 1) heading = heading.replace(/<span class="pill">[^<]*<\/span>/, '<label class="pill">Marché <select id="market">' + s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc('Marché ' + c) + '</option>').join('') + '</select></label>');
    el.innerHTML = heading + (s.chain ? ref.body() : '<div class="panel"><h2>Où en sont les commandes ?</h2>' + NP + '</div>');
    // In the V44 mock layout, keep the exact phase / health buttons and
    // their GET drill controls, but present the workload as a vertical register.
    if (root.location && new URLSearchParams(root.location.search).get('v44_shell') === '1' && ['admin','market_operator'].includes(s.role)) {
      const flow=el.querySelector('.ops52-flow');
      if(flow){
        flow.dataset.v44PostLoad='';
        const heading=flow.closest('section')?.querySelector('h2');
        if(heading)heading.textContent='Charge par poste · commandes positionnées';
        for(const column of flow.querySelectorAll('.ops52-col')){
          const button=column.querySelector('button.ops52-phase[data-ops-phase]');
          if(!button)continue;
          const phase=button.getAttribute('data-ops-phase'),count=E.count(phase,null),total=E.total();
          if(Number.isFinite(count)&&Number.isFinite(total)&&total>0&&count>=0&&count<=total){
            const track=el.ownerDocument.createElement('span');track.className='v44-load-track';track.setAttribute('aria-hidden','true');
            const fill=el.ownerDocument.createElement('span');fill.style.width=(100*count/total)+'%';track.append(fill);button.append(track);
          }
        }
      }
    }
    const slot = el.ownerDocument && el.ownerDocument.getElementById('other-actions');
    const d = s.drill;
    if (slot) slot.innerHTML = d && d.rows ? '<p class="muted" data-ops-shown>Lignes affichées : ' + esc(d.rows.length) + ' sur ' + esc(d.total == null ? 'Non projeté' : d.total) + ' (première page du serveur).</p>' : '';
    return E;
  }
  const api = { render, instance };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43OpsViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
