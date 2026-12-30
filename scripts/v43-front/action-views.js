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
    const pick = (id, label, options, current) => '<label>' + label + ' <select id="' + id + '"' + (id === 'market' ? '' : ' aria-label="' + label + '"') + '>' + options.map(([value, text]) =>
      '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc(text) + '</option>').join('') + '</select></label>';
    // Pays et priorité : à droite du titre, sur une seule ligne. Les onglets restent collés à leur liste.
    const filters = (s.scopes.length > 1 ? pick('market', 'Pays', [['ALL', 'Tous les pays'], ...s.scopes.map(c => [c, R().place(c)])], s.market) : '')
      + (!s.agent && s.active ? pick('signal-severity', 'Priorité', [['', 'Toutes'], ['critical', 'Critique'], ['urgent', 'Urgent'], ['warning', 'À surveiller'], ['info', 'Information']], s.severity || '') : '');
    if (filters) heading = heading.replace(s.scopes.length > 1 ? /<span class="pill">[^<]*<\/span>/g : /<span class="pill">Maintenant<\/span>/, '').replace(/<\/div>\s*$/, '<div class="km-scope">' + filters + '</div></div>');
    const unread = s.unread?.length ? '<p class="note" data-v43-action-unread>Alertes non lues pour : ' + esc(s.unread.map(R().place).join(', ')) + '. Actualisez la page.</p>' : '';
    el.innerHTML = heading + unread + (s.active ? ref.body().replace(/<h2>(\d+) exception\(s\) · /, (_, n) => '<h2>' + (n === '0' ? 'Aucune alerte' : n === '1' ? '1 alerte' : n + ' alertes') + ' · ') : '<div class="panel"><h2>Exceptions</h2>' + NP + '</div>');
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
