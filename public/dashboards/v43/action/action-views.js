/**
 * Rendu Alertes & exceptions V43 : colle d'affichage. Le CORPS de la page vient du module extrait de la référence (action-reference.js, généré par
 * scripts/v43-front-build.js, provenance hachée) ; les valeurs viennent de l'adaptateur par les lecteurs purs de action-reader.js. Ici : refus par rôle et par marché,
 * sélecteur de marché. Aucun calcul, aucun geste d'écriture (prise en charge, report, résolution : lot C).
 */
(function (root) {
  'use strict';
  const R = () => root.V43ActionReader || require('./action-reader.js');
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = '<div class="note" data-projection="non-projete">Non disponible : la lecture des signaux n’est pas fournie par le serveur pour ce marché.</div>';
  function instance(s, tab) {
    const E = R().make(s, { esc }, s.scope && s.scope.name ? s.scope.name : 'Marché ' + s.market);
    E.tab = tab || '';
    return { E, ref: root.V43ActionReference(E) };
  }
  function render(el, s, tab) {
    const { ref } = instance(s, tab);
    let heading = ref.heading();
    if (s.scopes.length > 1) heading = heading.replace(/<span class="pill">[^<]*<\/span>/, '<label class="pill">Marché <select id="market">' + s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc('Marché ' + c) + '</option>').join('') + '</select></label>');
    const priority = !s.agent && s.active
      ? '<label class="km-signal-filter" for="signal-severity">Priorité</label><select id="signal-severity" aria-label="Priorité">' +
        [['', 'Toutes'], ['critical', 'Critique'], ['urgent', 'Urgent'], ['warning', 'À surveiller'], ['info', 'Information']]
          .map(([value, label]) => '<option value="' + esc(value) + '"' + (value === (s.severity || '') ? ' selected' : '') + '>' + esc(label) + '</option>').join('') + '</select>'
      : '';
    const group = s.group ? '<p class="note" data-v43-action-group>Tous les pays : ' + s.group.map(g => esc(g.market) + ' ' + (g.total === null ? 'non disponible' : g.total)).join(' · ') + '. Affiché : ' + esc(s.market) + '.</p>' : '';
    el.innerHTML = heading + group + (priority ? '<div class="km-signal-filter">' + priority + '</div>' : '') + (s.active ? ref.body() : '<div class="panel"><h2>Exceptions</h2>' + NP + '</div>');
    const table = el.querySelector('.v4-queue');
    if (table) {
      table.querySelectorAll('tbody tr').forEach(row => {
        const open = row.querySelector('button[data-v43-signal]');
        if (!open) {
          const empty = row.querySelector('td[colspan="9"]');
          if (empty) empty.colSpan = 8;
          return;
        }
        const identity = row.cells[0];
        const action = open.closest('td');
        open.textContent = identity.textContent;
        open.setAttribute('aria-label', 'Ouvrir le signal ' + identity.textContent);
        open.classList.add('km-signal-identity');
        identity.replaceChildren(open);
        action.remove();
      });
      const headings = table.querySelectorAll('thead th');
      if (headings.length === 9) headings[8].remove();
      // Une colonne que le serveur ne renseigne jamais n'est pas affichée.
      const post = [...table.querySelectorAll('thead th')].findIndex(th => th.textContent.trim() === 'Poste');
      if (post >= 0) {
        const filled = [...table.querySelectorAll('tbody tr')].filter(row => row.cells.length > 1);
        if (filled.every(row => row.cells[post]?.textContent.trim() === 'Non disponible')) {
          table.querySelectorAll('thead th')[post].remove();
          filled.forEach(row => row.cells[post].remove());
          table.querySelectorAll('tbody td[colspan]').forEach(cell => { cell.colSpan = table.querySelectorAll('thead th').length; });
        }
      }
      table.classList.add('km-business-table');
      table.closest('.sheet')?.classList.add('km-business-register');
      const labels = [...table.querySelectorAll('thead th')].map(th => {
        th.scope = 'col';
        return th.textContent;
      });
      table.querySelectorAll('tbody tr').forEach(row => {
        if (row.cells.length !== labels.length) return;
        [...row.cells].forEach((cell, i) => { cell.dataset.label = labels[i]; });
      });
    }
    return ref.tab();
  }
  const api = { render, instance };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ActionViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
