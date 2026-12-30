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
    agent_hub: { hub: 'Hub : achats & suivi' },
    agent_transitaire: { shipping: 'Poste transitaire' },
    agent_relais: { relay: 'Comptoir Relais', cash: 'Caisse relais' },
    finance: { cash: 'Poste finance' },
    sourcing: { sourcing: 'Poste sourcing' },
  });
  // Central administration and market supervision use the same authorized
  // destinations, ordered by the work they support, not by technical routes.
  function supervision(role, keys) {
    const market = role === 'market_operator';
    const sections = market ? [
      ['decision','Pilotage',['pilot','ops','action']],
      ['economy','Atelier économique',['eco']],
      ['commerce','Commerce',['commerce','orders','clients','communications','catalog']],
      ['finance','Finance & caisse',['cash']],
      ['posts','Supervision du marché',['hub','relay','shipping','stock','sourcing']],
      ['team','Équipe & réseau',['markets','users','providers']],
      ['administration','Paramètres & aide',['settings','docs']],
    ] : [
      ['decision','Pilotage',['pilot','ops','action']],
      ['commerce','Activité commerciale',['commerce','orders','clients','communications','catalog','stock']],
      ['finance','Finance',['cash','eco']],
      ['markets','Marchés',['markets']],
      ['posts','Postes métier',['sourcing','hub','shipping','relay']],
      ['administration','Administration',['users','providers','settings','docs']],
    ];
    const claimed = new Set();
    const groups = sections.map(([id,label,order]) => {
      const owned = order.filter(key => keys.includes(key));
      owned.forEach(key => claimed.add(key));
      return {id,label,keys:owned};
    }).filter(group => group.keys.length);
    // Do not lose a future authorized destination.
    const extra = keys.filter(key => !claimed.has(key));
    if (extra.length) groups.push({id:'other',label:'Autres fonctions',keys:extra});
    const labels = {
      pilot: market ? 'Pilotage marché' : 'Pilotage global',
      action:'Alertes & exceptions', ops:'Charge par poste', hub:'Hub : achats & suivi',
      shipping:market ? 'Douane' : 'Expéditions internationales',
      relay:market ? 'Suivi des relais' : 'Relais',
      markets:market ? 'Organisation du marché' : 'Marchés',
      providers:'Prestataires', eco:'Atelier économique',
      ...(market?{eco:'Atelier économique',hub:'Suivi Hub',cash:'Finance & caisse',ops:'Chaîne opérationnelle'}:{}),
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
    add('decision', role==='agent_hub'?'Alertes transversales':'Mes exceptions', ['action']);
    add('records', 'Consultation', keys.filter(key => key !== 'docs'));
    add('administration', 'Aide', ['docs']);
    const labels = { ...(primaryLabels[role] || {}), action: role==='agent_hub'?'Alertes transversales':'Alertes & exceptions' };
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
    ['purchase', 'Achats fournisseurs'], ['hub', 'Hub : réception & KOMBOX'],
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
    if (role === 'market_operator' && page==='eco') return ['Atelier économique','Gestion des charges locales selon habilitation ; quotes-parts mutualisées et valeurs dérivées en lecture seule.'];
    if (role === 'market_operator') return page === 'shipping'
      ? ['Responsable marché · douane','Dédouaner les expéditions arrivées sur votre marché : droits, mainlevée, livraison locale. Une retenue levée ne vaut pas mainlevée.']
      : ['Responsable marché','Supervision du périmètre délégué et interventions explicitement autorisées.'];
    return null;
  }
  function sourcingContext(tab) {
    return ({
      work:['Mon poste','Examiner les offres des fournisseurs locaux et WhatsApp. Pour confirmer une offre, ouvrez Fournisseurs.'],
      exceptions:['Mes exceptions','Consulter les offres suspendues ou à renouveler.'],
      overview:['Mes opérations','Suivre les passages et les indicateurs existants.'],
      passages:['Passages sourcing','Consulter le chemin de qualification et les opérations disponibles.'],
      candidates:['Registre des candidats','Rechercher les candidats par état ; le registre n’est pas une file de gestes à exécuter.'],
      portfolio:['Fournisseurs','Fiches, produits rattachés et offres d’achat. C’est le registre utilisé par les achats.'],
      sources:['Sources','Connecter, certifier et alimenter les fournisseurs connectés.'],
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
  // Contractual menu: the four entries of the approved mock, in its exact
  // order. Route only to a real existing reader; unavailable is NOT an empty queue.
  function mockMenu(role, destinations, caps = {}) {
    const allowed = new Set(destinations);
    if(role==='market_operator')return [['post','Mon marché','pilot'],['chain','Chaîne opérationnelle','ops'],['exceptions','Alertes & exceptions','action'],['economy','Atelier économique','eco'],['commerce','Commerce & clients','commerce'],['suppliers','Fournisseurs & stock local','stock'],['finance','Finance & caisse','cash'],['customs','Douane','shipping']].filter(([, ,page])=>allowed.has(page)).map(([id,label,page])=>({id,label,page,view:null}));
    if(role==='admin')return [['post','Pilotage global','pilot'],['chain','Chaîne opérationnelle','ops'],['exceptions','Alertes & exceptions','action'],['commerce','Commerce','commerce'],['finance','Atelier économique',allowed.has('eco')?'eco':'cash'],['markets','Marchés','markets']].filter(([, ,page])=>allowed.has(page)).map(([id,label,page])=>({id,label,page,view:null}));
    if(role==='agent_relais')return [
      ['post','Comptoir client','relay-tracking'],
      ['receipt','Réception & tri','relay-tri'],
      ['exceptions','Retours & SAV','relay-sav'],
      ['funds','Caisse & dépôts','relay-funds'],
      ['history','Historique','relay-history'],
    ].map(([id,label,view])=>id==='funds'
      ? {id,label,page:allowed.has('cash')?'cash':null,view:allowed.has('cash')?'finance-custody':null}
      : {id,label,page:allowed.has('relay')?'relay':null,view:allowed.has('relay')?view:null});
    // Un seul bureau : à faire, achats, suivi et historique sont ses onglets, plus des entrées de menu.
    if(role==='agent_hub')return [{id:'post',label:'Bureau du responsable',page:allowed.has('hub')?'hub':null,view:null}];
    if(role==='support')return [['followup','Suivi Hub (lecture)','hub'],['help','Aide & procédures','docs']].filter(([, ,page])=>allowed.has(page)).map(([id,label,page])=>({id,label,page,view:null}));
    if(role==='sourcing')return [
      ['post','Mon poste','sourcing-work'],
      ['operations','Mes opérations','sourcing-overview'],
      ['exceptions','Mes exceptions','sourcing-exceptions'],
      ['history','Mon historique','sourcing-passages'],
      ['suppliers','Fournisseurs','sourcing-portfolio'],
      ['candidates','Candidats','sourcing-candidates'],
      ['sources','Sources','sourcing-sources'],
    ].map(([id,label,view])=>({id,label,page:allowed.has('sourcing')?'sourcing':null,view:allowed.has('sourcing')?view:null}));
    const supervisor = ['admin','market_operator'].includes(role);
    const specs = {
      agent_relais: [['relay','relay-tracking'],['relay','relay-pickup'],['relay','relay-sav'],['relay','relay-history']],
      agent_transitaire: [['shipping','transport-work'],null,null,['shipping','transport-history']],
      finance: [['cash',caps.financePosting===true?'finance-validate':'finance-summary'],
        caps.financeMarkets?.length?['cash','finance-custody']:null,
        caps.financeMarkets?.length?['cash','finance-reconciliation']:null,
        caps.financeMarkets?.length?['cash','finance-journal']:null],
      sourcing: [['sourcing','sourcing-overview'],['sourcing','sourcing-portfolio'],null,['sourcing','sourcing-passages']],
      support: [null,null,null,null],
      admin: [[allowed.has('ops')?'ops':'pilot',null],['orders','orders-all'],['action',null],['orders','orders-history']],
      market_operator: [[allowed.has('ops')?'ops':'pilot',null],['orders','orders-all'],['action',null],null],
    };
    return ['post','operations','exceptions','history'].map((id,i)=>{
      const target=specs[role]?.[i];
      const label=[supervisor?'Pilotage':'Mon poste','Mes opérations','Mes exceptions','Mon historique'][i];
      return {id,label,page:target&&allowed.has(target[0])?target[0]:null,
        view:target&&allowed.has(target[0])?target[1]:null};
    }).filter(entry=>role==='agent_transitaire'?['post','history'].includes(entry.id):true);
  }
  // Preserve user disclosure choices across render cycles without persisting grants.
  const sidebarGroupState = new Map();
  // One authenticated workspace: the sidebar calls the existing navigation
  // function, without changing its authorization or constructing new routes.
  // Hub Scan First remplace l'ancien Kanban : « Kanban Hub » ouvre le mural. Le bureau (achats, suivi, historique) reste dans ce back-office.
  const hubScreens=Object.freeze([['mural','Écran mural','/admin/hub-mural'],['supervision','Entrepôt','/admin/hub-entrepot'],['poste','Poste de scan','/admin/hub-poste']]);
  function hubControls(doc,dossiers,open=url=>doc.defaultView.location.assign(url)){
    const controls=hubScreens.map(([id,text,url])=>{
      const control=doc.createElement('button');control.type='button';control.textContent=text;control.dataset.v44HubScreen=id;
      control.addEventListener('click',()=>open(url));return control;
    });
    if(dossiers){dossiers.textContent='Hub : achats & suivi';controls.push(dossiers);}
    return controls;
  }
  function mountShell(nav, model, role, destinations, page, label, navigate, contract = {}) {
    const doc = nav.ownerDocument;
    const allowed = new Set(destinations);
    const primaryPages=new Set(mockMenu(role,destinations,contract.caps).map(entry=>entry.page).filter(Boolean));
    const groups = model.groups.map(g => ({...g,keys:g.keys.filter(k=>allowed.has(k) && !primaryPages.has(k))})).filter(g=>g.keys.length);
    const sidebar = doc.createElement('section');
    sidebar.dataset.v44PostSidebar = '';
    sidebar.dataset.v44SidebarRole = role;
    sidebar.setAttribute('aria-label','Menu du poste métier');
    const heading = doc.createElement('div');
    heading.className = 'v44-post-sidebar-title';
    heading.textContent = postNames[role] || 'Poste métier';
    heading.dataset.v44SidebarIdentity = '';
    if (['admin','market_operator'].includes(role)) {
      const currentMarket = contract.market?.();
      if (typeof currentMarket === 'string' && /^[A-Z]{2}$/.test(currentMarket)) {
        const scope = doc.createElement('span');
        scope.dataset.v44SidebarMarket = '';
        scope.textContent = 'Marché ' + currentMarket;
        heading.append(scope);
      }
    }
    const mainMenu = doc.createElement('div');
    mainMenu.dataset.v44MockMenu='';
    mainMenu.setAttribute('role','navigation');
    mainMenu.setAttribute('aria-label','Navigation métier');
    const status = doc.createElement('p');
    status.dataset.v44MockMenuStatus='';
    status.setAttribute('role','status');
    const entries = mockMenu(role,destinations,contract.caps);
    for(const entry of entries){
      if(role==='sourcing'&&entry.id==='suppliers'){
        const heading=doc.createElement('div');heading.className='v44-post-sidebar-title';
        heading.textContent='Référentiels';mainMenu.append(heading);
      }
      const control=doc.createElement('button');
      control.type='button';control.textContent=entry.label;control.dataset.v44MockEntry=entry.id;control.dataset.v44MockPage=entry.page||'';
      if(entry.page===null){
        continue;
      }else{
        if((contract.active===entry.id||(!entry.view&&entries.filter(e=>e.page===entry.page).length===1))&&page===entry.page)control.setAttribute('aria-current','page');
        control.addEventListener('click',()=>contract.open?.(entry));
      }
      mainMenu.append(control);
    }
    const missing=entries.filter(entry=>!entry.page).map(entry=>entry.label);
    status.textContent=contract.message || (missing.length?'Votre compte n’est encore rattaché à aucun marché pour ce métier. Demandez à l’administrateur de vous donner l’accès : '+missing.join(', ')+'.':'');
    const button = (text,handler,current,action) => {
      const node=doc.createElement('button');
      node.type='button'; node.textContent=text; node.dataset.kmClick=handler;
      if(current)node.setAttribute('aria-current',current);
      node.addEventListener('click',action);
      return node;
    };
    if (['admin','market_operator'].includes(role)) {
      // One visible menu organized by functional domain, including the primary entries.
      // Keep the original entry callbacks, and expose only server-authorized destinations.
      const primaryButtons = new Map([...mainMenu.querySelectorAll('button[data-v44-mock-page]')]
        .map(control => [control.dataset.v44MockPage, control]));
      mainMenu.replaceChildren();
      mainMenu.setAttribute('aria-label','Fonctions métier');
      for (const group of model.groups) {
        const controls = [];
        for (const key of group.keys.filter(k=>allowed.has(k))) {
          if (primaryButtons.has(key)) {
            controls.push(primaryButtons.get(key));
          } else if (role==='admin' && key==='hub') {
            controls.push(...hubControls(doc,button(label(key),"changePage('hub')",key===page?'page':null,()=>navigate(key))));
          } else if (role==='admin' && key==='shipping') {
            for (const station of shippingStations(role,destinations)) {
              const control=button(station.label,"shippingStation('"+station.id+"')",page==='shipping'&&contract.shippingStation===station.id?'page':null,()=>contract.openShipping?.(station.id));
              control.dataset.v44ShippingEntry=station.id;
              controls.push(control);
            }
          } else {
            controls.push(button(label(key),"changePage('"+key+"')",key===page?'page':null,()=>{if(allowed.has(key))navigate(key);}));
          }
        }
        if (!controls.length) continue;
        const section=doc.createElement('details');
        section.dataset.v44DirectionGroup=group.id;
        section.setAttribute('aria-label',group.label);
        const stateKey=role+':'+group.id;
        const isCurrent=controls.some(control=>control.hasAttribute('aria-current'));
        section.open=isCurrent || (sidebarGroupState.has(stateKey) ? sidebarGroupState.get(stateKey) : group.id==='decision' || (role==='market_operator' && ['commerce','posts'].includes(group.id)));
        const caption=doc.createElement('summary');
        caption.className='v44-post-sidebar-title';
        caption.textContent=group.label;
        section.append(caption);
        const links=doc.createElement('div');
        links.dataset.v44DirectionLinks='';
        links.append(...controls);
        section.append(links);
        section.addEventListener('toggle',()=>sidebarGroupState.set(stateKey,section.open));
        mainMenu.append(section);
      }
      const recipe=guidedRecipeUrl(role,destinations,contract.caps,contract.market?.());
      if (recipe) {
        // Existing read-only guide; opened apart so the working post stays in place.
        // Trades first, then the flows that cross them.
        const section=doc.createElement('div');
        section.dataset.v44PartnerJourneys='';
        section.setAttribute('role','group');section.setAttribute('aria-label','Découvrir Komerce');
        // Entrée unique de la recette guidée ; même condition d'accès serveur que les lecteurs de découverte.
        const order360=doc.createElement('a');
        order360.dataset.v44Order360='';
        const guided=new URLSearchParams(recipe.split('?')[1]);
        order360.href='/dashboards/v44/bridge/commande-360.html'+(guided.has('market')?'?market='+encodeURIComponent(guided.get('market')):'');
        order360.textContent='Commande 360°';
        section.append(order360);
        const more=doc.createElement('details');
        more.dataset.v44SidebarGuides='';
        const moreLabel=doc.createElement('summary');
        moreLabel.textContent='Autres parcours de découverte';
        more.append(moreLabel);
        if (role==='market_operator' && contract.openAssistant) {
          const play=doc.createElement('button');
          play.type='button';play.dataset.v44PlayRecipe='';play.textContent='Jouer ma recette';
          play.addEventListener('click',()=>contract.openAssistant());
          more.append(play);
        }
        for (const [id,text] of partnerJourneys) {
          const link=doc.createElement('a');
          link.dataset.v44GuidedRecipe=id;
          link.href=recipe.replace('parcours=postes','parcours='+id);link.target='_blank';link.rel='noopener';
          link.textContent=text+' ↗';
          more.append(link);
        }
        section.append(more);
        // Juste sous l'identité du poste, avant les rubriques métier.
        mainMenu.prepend(section);
      }
      sidebar.append(heading,mainMenu,status);
    } else {
      const wrapGroup = (id, caption, controls, defaultOpen = false) => {
        if (!controls.length) return;
        const section = doc.createElement('details');
        section.dataset.v44DirectionGroup = id;
        section.setAttribute('aria-label', caption);
        const stateKey = role + ':' + id;
        section.open = controls.some(c => c.hasAttribute('aria-current')) ||
          (sidebarGroupState.has(stateKey) ? sidebarGroupState.get(stateKey) : defaultOpen);
        const summary = doc.createElement('summary');
        summary.className = 'v44-post-sidebar-title'; summary.textContent = caption;
        const links = doc.createElement('div'); links.dataset.v44DirectionLinks = '';
        links.append(...controls); section.append(summary, links);
        section.addEventListener('toggle', () => sidebarGroupState.set(stateKey, section.open));
        mainMenu.append(section);
      };
      const primary = [...mainMenu.children];
      mainMenu.replaceChildren();
      if (role==='agent_hub') wrapGroup('hub-live', 'Hub en direct', hubControls(doc), true);
      wrapGroup('native-post', role==='agent_hub' ? 'Achats & suivi' : 'Mon espace métier', primary, true);
      for (const group of groups) {
        const controls = group.keys.map(key => button(label(key),"changePage('"+key+"')",key===page?'page':null,()=>{if(allowed.has(key))navigate(key);}));
        wrapGroup(group.id, group.label, controls);
      }
      // Agents d'exécution : suivre la commande qu'on leur confie. La lecture de chaque commande reste décidée par le serveur.
      if(['agent_hub','agent_relais','agent_transitaire'].includes(role)&&(contract.caps?.markets||[]).length){
        const section=doc.createElement('div');section.dataset.v44PartnerJourneys='';
        const link=doc.createElement('a');link.dataset.v44Order360='';link.href='/dashboards/v44/bridge/commande-360.html';link.textContent='Commande 360°';
        section.append(link);mainMenu.prepend(section);
      }
      sidebar.append(heading,mainMenu,status);
    }
    nav.replaceChildren(sidebar);
    nav.setAttribute('aria-label','Navigation principale');
    doc.body.classList.add('v44-post-shell');
    // Chain supervision is already a real authorized destination (ops).
    // No persistent reference strip above the work surface.
  }
  // The canonical Atelier owns the cost-center writers and market selection.
  // Never infer write rights from the role or silently choose another market.
  function marketAtelierUrl(role, destinations, caps, market) {
    if(!['market_operator','admin'].includes(role)||!destinations.includes('eco'))return null;
    if(role==='admin'){
      const listed=new Set((caps?.markets||[]).map(row=>row.market_code).filter(code=>/^[A-Z]{2}$/.test(code)));
      return '/admin/workspaces/pricing'+(listed.has(market)?'?market='+encodeURIComponent(market):'');
    }
    const readable=[...new Set((caps?.markets||[]).filter(row=>/^[A-Z]{2}$/.test(row.market_code)&&row.capabilities?.includes('pricing.read')).map(row=>row.market_code))];
    const selected=readable.includes(market)?market:market==='ALL'&&readable.length===1?readable[0]:null;
    return '/admin/workspaces/pricing'+(selected?'?market='+encodeURIComponent(selected):'');
  }
  // Same authority as the recipe reader itself (records-read observationAllowed):
  // central admin, or a market manager holding operations.read on that market.
  const partnerJourneys=[['postes','Postes et métiers'],['commande','Dérouler une commande'],['argent','Dérouler l’argent'],['invendus','Dérouler un invendu']];
  function guidedRecipeUrl(role, destinations, caps, market) {
    if (caps?.guidedRecipe===false) return null;
    if(!destinations.includes('orders'))return null;
    const readable=(caps?.markets||[]).filter(row=>/^[A-Z]{2}$/.test(row.market_code)&&
      (role==='admin'&&caps.central===true||role==='market_operator'&&row.capabilities?.includes('operations.read'))).map(row=>row.market_code);
    if(!readable.length)return null;
    const selected=readable.includes(market)?market:readable.length===1?readable[0]:null;
    return '/dashboards/v43/orders/index.html?parcours=postes'+(selected?'&market='+selected:'');
  }
  // Two presentation entry points, one existing server-authorized destination.
  function shippingStations(role,destinations){
    if(role!=='admin'||!destinations.includes('shipping'))return [];
    return [{id:'transport',label:'Expéditions internationales'},{id:'customs',label:'Douane & logistique locale'}];
  }
  function contextualEntry(role,view,financeGroup){
    if(!view)return null;
    if(role==='agent_hub')return view==='exceptions'?'exceptions':view==='archive'?'history':'post';
    if(role==='agent_relais')return ({tracking:'post',desk:'post',cash:'post',pickup:'post',tri:'receipt',sav:'exceptions',funds:'funds',history:'history'})[view]||null;
    if(role==='finance')return ['post','operations','exceptions','history'].includes(financeGroup)?financeGroup:null;
    return null;
  }
  const api = { hubScreens, compose, mockMenu, chainFor, mountChain, mountShell, postContext, sourcingContext, marketAtelierUrl, guidedRecipeUrl, partnerJourneys, shippingStations, contextualEntry };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KomerceV44PostNavigation = Object.freeze(api);
})(typeof window !== 'undefined' ? window : globalThis);
