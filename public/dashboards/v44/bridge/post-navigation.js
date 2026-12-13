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
  // Central administration and market supervision use the same authorized
  // destinations, ordered by the work they support, not by technical routes.
  function supervision(role, keys) {
    const market = role === 'market_operator';
    const sections = [
      ['decision','Pilotage',['pilot']],
      ['operations','Mes opérations',['commerce','ops','hub','shipping','relay','sourcing','catalog','stock','orders','clients','communications','eco','cash','markets']],
      ['exceptions','Mes exceptions',['action']],
      ['administration','Consultation & administration',['users','settings','providers','docs']],
    ];
    const claimed = new Set();
    const groups = sections.map(([id,label,order]) => {
      const owned = order.filter(key => keys.includes(key));
      owned.forEach(key => claimed.add(key));
      return {id,label,keys:owned};
    }).filter(group => group.keys.length);
    // Do not lose a future authorized destination.
    const extra = keys.filter(key => !claimed.has(key));
    if (extra.length) groups.push({id:'other',label:'Autres accès autorisés',keys:extra});
    const labels = {
      pilot: market ? 'Pilotage marché' : 'Pilotage groupe',
      action:'Alertes & exceptions', ops:'Suivi des opérations', hub:'Kanban Hub',
      shipping:market ? 'Retenues douanières' : 'Transport & douane',
      relay:market ? 'Suivi des relais' : 'Relais',
      markets:market ? 'Mon marché' : 'Marchés',
    };
    return {home:groups[0]?.keys[0],groups,labels};
  }
  function compose(role, destinations) {
    const keys = [...new Set(destinations)];
    if (['admin','market_operator'].includes(role)) return supervision(role, keys);
    if (!Object.hasOwn(posts, role)) return null;
    const primary = posts[role].filter(key => keys.includes(key));
    const groups = [];
    const claimed = new Set();
    function add(id, label, list) {
      const owned = list.filter(key => keys.includes(key) && !claimed.has(key));
      owned.forEach(key => claimed.add(key));
      if (owned.length) groups.push({ id, label, keys: owned });
    }
    if (role === 'support') add('administration', 'Aide', ['docs']);
    add('operations', 'Mon poste', primary.slice(0,1));
    add('work', 'Mes opérations', primary.slice(1));
    add('decision', 'Mes exceptions', ['action']);
    add('records', 'Consultation', keys.filter(key => key !== 'docs'));
    add('administration', 'Aide', ['docs']);
    const labels = { ...(primaryLabels[role] || {}), action: 'Alertes & exceptions' };
    if (role === 'support') labels.docs = 'Aide & procédures';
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
  function postContext(role, page, destinations) {
    if (!destinations.includes(page)) return null;
    if (role === 'support') return ['Poste support','Consultation et aide selon vos accès. Aucun guichet de tickets dédié dans ce périmètre.'];
    if (role === 'admin') return ['Direction & administration','Pilotage groupe ; les opérations restent dans leurs espaces et soumises aux droits serveur.'];
    if (role === 'market_operator') return page === 'shipping'
      ? ['Responsable marché · douane','Retenir ou libérer une retenue sur le marché délégué ; la mainlevée douanière reste distincte.']
      : ['Responsable marché','Supervision du périmètre délégué et interventions explicitement autorisées.'];
    return null;
  }
  function sourcingContext(tab) {
    return ({
      overview:['Pilotage sourcing','Suivre les files et indicateurs existants.'],
      passages:['Passages sourcing','Consulter le chemin de qualification et les opérations disponibles.'],
      candidates:['Registre des candidats','Rechercher les candidats par état ; le registre n’est pas une file de gestes à exécuter.'],
      portfolio:['Portefeuille fournisseurs','Consulter les fournisseurs et traiter les qualifications ou offres via les contrôles autorisés.'],
      sources:['Sources','Consulter les sources configurées et leur état réel.'],
    })[tab] || null;
  }
  function mountChain(nav, role, destinations, page) {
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
    const context = postContext(role, page, destinations);
    if (context) {
      const summary = doc.createElement('p');
      summary.className = 'v44-shell-post-context';
      const name = doc.createElement('strong');
      name.textContent = context[0] + ' · ';
      summary.append(name, doc.createTextNode(context[1]));
      strip.append(summary);
    }
    strip.append(title, list);
    nav.append(strip);
  }
  const postNames = Object.freeze({admin:'Direction',market_operator:'Responsable marché',agent_hub:'Hub',agent_transitaire:'Transitaire',agent_relais:'Relais',finance:'Finance',sourcing:'Sourcing',support:'Support'});
  // One authenticated workspace: the sidebar calls the existing navigation
  // function, without changing its authorization or constructing new routes.
  function mountShell(nav, model, role, destinations, page, label, navigate) {
    const doc = nav.ownerDocument;
    const allowed = new Set(destinations);
    const groups = model.groups.map(g => ({...g,keys:g.keys.filter(k=>allowed.has(k))})).filter(g=>g.keys.length);
    const active = groups.find(g=>g.keys.includes(page)) || groups[0];
    const sidebar = doc.createElement('section');
    sidebar.dataset.v44PostSidebar = '';
    sidebar.setAttribute('aria-label','Menu du poste métier');
    const heading = doc.createElement('div');
    heading.className = 'v44-post-sidebar-title';
    heading.textContent = postNames[role] || 'Poste métier';
    const domains = doc.createElement('div');
    domains.setAttribute('role','navigation');
    domains.setAttribute('aria-label','Domaines');
    const items = doc.createElement('div');
    items.setAttribute('role','navigation');
    items.setAttribute('aria-label','Rubriques du domaine');
    const button = (text,handler,current,action) => {
      const node=doc.createElement('button');
      node.type='button'; node.textContent=text; node.dataset.kmClick=handler;
      if(current)node.setAttribute('aria-current',current);
      node.addEventListener('click',action);
      return node;
    };
    for(const g of groups){
      domains.append(button(g.label,"kmOpenDomain('"+g.id+"')",g===active?'true':null,()=>{
        if(g!==active&&allowed.has(g.keys[0]))navigate(g.keys[0]);
      }));
    }
    if(active) {
      const caption=doc.createElement('small');caption.textContent=active.label;
      items.append(caption);
      for(const key of active.keys)items.append(button(label(key),"changePage('"+key+"')",key===page?'page':null,()=>{
        if(allowed.has(key))navigate(key);
      }));
    }
    sidebar.append(heading,domains,items);
    nav.replaceChildren(sidebar);
    nav.setAttribute('aria-label','Navigation principale');
    doc.body.classList.add('v44-post-shell');
    mountChain(nav,role,destinations,page);
  }
  const api = { compose, chainFor, mountChain, mountShell, postContext, sourcingContext };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KomerceV44PostNavigation = Object.freeze(api);
})(typeof window !== 'undefined' ? window : globalThis);
