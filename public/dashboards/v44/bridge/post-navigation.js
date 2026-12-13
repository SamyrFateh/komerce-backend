/* V44 functional navigation: projection of server-authorized destinations, not grants. */
(function (root) {
  'use strict';
  const posts = Object.freeze({
    agent_hub: ['hub'],
    agent_transitaire: ['shipping'],
    agent_relais: ['relay', 'cash'],
    finance: ['cash'],
    sourcing: ['sourcing'],
    support: [],
  });
  const primaryLabels = Object.freeze({
    agent_hub: { hub: 'Kanban Hub' },
    agent_transitaire: { shipping: 'Poste transitaire' },
    agent_relais: { relay: 'Comptoir Relais', cash: 'Caisse relais' },
    finance: { cash: 'Poste finance' },
    sourcing: { sourcing: 'Poste sourcing' },
  });
  function compose(role, destinations) {
    const keys = [...new Set(destinations)];
    if (!Object.hasOwn(posts, role)) return null; // Preserve direction and delegated market supervision.
    const primary = posts[role].filter(key => keys.includes(key));
    const groups = [];
    const claimed = new Set();
    function add(id, label, list) {
      const owned = list.filter(key => keys.includes(key) && !claimed.has(key));
      owned.forEach(key => claimed.add(key));
      if (owned.length) groups.push({ id, label, keys: owned });
    }
    add('operations', 'Mon poste', primary);
    add('decision', 'Mes exceptions', ['action']);
    add('records', 'Consultation', keys.filter(key => key !== 'docs'));
    add('administration', 'Aide', ['docs']);
    const labels = { ...(primaryLabels[role] || {}), action: 'Alertes & exceptions' };
    if (keys.includes('hub') && !primary.includes('hub')) labels.hub = 'Suivi Hub (lecture)';
    // Absence of an authorized operational reader is not an empty task list.
    const home = primary[0] || (keys.includes('action') ? 'action' : null) ||
      (keys.includes('docs') ? 'docs' : keys[0]);
    return { home, groups, labels };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { compose };
  else root.KomerceV44PostNavigation = Object.freeze({ compose });
})(typeof window !== 'undefined' ? window : globalThis);
