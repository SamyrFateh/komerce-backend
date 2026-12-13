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
  // Reference import journey, not a workflow state machine or an entitlement.
  const valueChain = Object.freeze([
    ['offer', 'Sourcing & offre'], ['sale', 'Commande'], ['payment', 'Paiement'],
    ['purchase', 'Achats fournisseurs'], ['hub', 'Hub : réception & KomBox'],
    ['transport', 'Transport international'], ['customs', 'Douane'],
    ['local', 'Logistique locale'], ['relay', 'Réception relais'],
    ['delivery', 'Remise client'], ['close', 'Clôture financière'],
  ]);
  const postStages = Object.freeze({
    agent_hub: { destination: 'hub', stages: ['purchase', 'hub'] },
    agent_transitaire: { destination: 'shipping', stages: ['transport'] },
    agent_relais: { destination: 'relay', stages: ['relay', 'delivery'] },
    finance: { destination: 'cash', stages: ['payment', 'close'] },
    sourcing: { destination: 'sourcing', stages: ['offer'] },
  });
  function chainFor(role, destinations) {
    const post = postStages[role];
    const focus = post && destinations.includes(post.destination) ? post.stages : [];
    return valueChain.map(([id, label]) => ({ id, label, focus: focus.includes(id) }));
  }
  function mountChain(nav, role, destinations) {
    nav.querySelector('[data-v44-value-chain]')?.remove();
    const doc = nav.ownerDocument;
    const strip = doc.createElement('section');
    strip.dataset.v44ValueChain = '';
    strip.setAttribute('aria-label', 'Chaîne de valeur Komerce : parcours import de référence');
    strip.style.cssText = 'background:#fff;color:#34465a;border-bottom:1px solid #dce3eb;padding:6px 12px;min-width:0;max-width:100%;box-sizing:border-box';
    const title = doc.createElement('div');
    title.textContent = 'Chaîne de valeur Komerce · repère de poste (import, hors état du dossier)';
    title.style.cssText = 'font-size:10px;font-weight:650;margin-bottom:4px';
    const list = doc.createElement('ol');
    list.style.cssText = 'display:flex;align-items:center;gap:4px;overflow-x:auto;list-style:none;padding:0 0 2px;margin:0;white-space:nowrap;scrollbar-width:thin';
    list.tabIndex = 0;
    list.setAttribute('aria-label', 'Étapes du parcours import de référence');
    const stages = chainFor(role, destinations);
    stages.forEach((stage, index) => {
      const item = doc.createElement('li');
      item.style.cssText = 'display:flex;align-items:center;gap:4px;flex:none;font-size:11px';
      if (index) {
        const separator = doc.createElement('span');
        separator.textContent = '›';
        separator.setAttribute('aria-hidden', 'true');
        item.append(separator);
      }
      const label = doc.createElement('span');
      label.textContent = stage.label;
      label.style.cssText = 'padding:4px 7px;border-radius:4px;background:' +
        (stage.focus ? '#e1f1ed;color:#086c61;font-weight:700' : '#f1f4f7;color:#526477');
      if (stage.focus) label.setAttribute('aria-label', stage.label + ' — repère de votre poste');
      item.append(label);
      list.append(item);
    });
    strip.append(title, list);
    nav.append(strip);
  }
  const api = { compose, chainFor, mountChain };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KomerceV44PostNavigation = Object.freeze(api);
})(typeof window !== 'undefined' ? window : globalThis);
