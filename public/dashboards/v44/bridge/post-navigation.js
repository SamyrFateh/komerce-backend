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
  // Noms des écrans : le même menu s'affiche aussi hors du back-office (écrans du Hub).
  const screenNames = Object.freeze({orders:'Commandes',clients:'Clients',communications:'Documents & notifications',catalog:'Catalogue',
    sourcing:'Sourcing & import',stock:'Stock local & invendus',cash:'Finance & comptabilité',users:'Utilisateurs',settings:'Paramètres',docs:'Documentation'});
  // Central administration and market supervision use the same authorized
  // destinations, ordered by the work they support, not by technical routes.
  function supervision(role, keys) {
    const market = role === 'market_operator';
    // Sept rubriques, les mêmes pour la Direction et le responsable de marché.
    const sections = [
      ['home','Accueil',['pilot','action','ops']],
      ['orders','Commandes',['orders','clients','commerce','communications']],
      ['products','Produits',['catalog','sourcing','stock']],
      ['logistics','Logistique',['hub','shipping','relay']],
      ['money','Argent',['cash','eco']],
      ['network','Réseau',['markets','users','providers']],
      ['settings','Réglages & aide',['settings','docs']],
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
      ...screenNames,
      pilot: market ? 'Pilotage marché' : 'Pilotage global',
      action:'Alertes & exceptions', ops:'Charge par poste', hub:'Hub', commerce:'Ventes',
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
    strip.style.cssText = 'background:#fff;color:#1f2924;border-bottom:1px solid #e6ded3;padding:6px 12px;min-width:0;max-width:100%;box-sizing:border-box';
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
        (stage.focus ? '#e6ded3;color:#1d5b2a;font-weight:700' : '#f7f4ee;color:#5f6b63');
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
    if(role==='market_operator')return [['post','Mon marché','pilot'],['chain','Chaîne opérationnelle','ops'],['exceptions','Alertes & exceptions','action'],['economy','Atelier économique','eco'],['commerce','Ventes','commerce'],['suppliers','Fournisseurs & stock local','stock'],['finance','Finance & caisse','cash'],['customs','Douane','shipping']].filter(([, ,page])=>allowed.has(page)).map(([id,label,page])=>({id,label,page,view:null}));
    if(role==='admin')return [['post','Pilotage global','pilot'],['chain','Chaîne opérationnelle','ops'],['exceptions','Alertes & exceptions','action'],['commerce','Ventes','commerce'],['finance','Atelier économique',allowed.has('eco')?'eco':'cash'],['markets','Marchés','markets']].filter(([, ,page])=>allowed.has(page)).map(([id,label,page])=>({id,label,page,view:null}));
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
  // One authenticated workspace: the sidebar calls the existing navigation
  // function, without changing its authorization or constructing new routes.
  // Hub Scan First remplace l'ancien Kanban : « Kanban Hub » ouvre le mural. Le bureau (achats, suivi, historique) reste dans ce back-office.
  const hubScreens=Object.freeze([['supervision','Entrepôt','/admin/hub-entrepot'],['mural','Écran mural','/admin/hub-mural'],['poste','Poste de scan','/admin/hub-poste']]);
  function hubControls(doc,dossiers,open=url=>doc.defaultView.location.assign(url)){
    const controls=hubScreens.map(([id,text,url])=>{
      const control=doc.createElement('button');control.type='button';control.textContent=text;control.dataset.v44HubScreen=id;
      control.addEventListener('click',()=>open(url));return control;
    });
    if(dossiers)controls.unshift(dossiers);
    return controls;
  }
  /** Menu horizontal. Rubriques dans l'en-tête, entrées de la rubrique ouverte dessous ; un poste d'exécution n'a que ses entrées. */
  function mountShell(nav, model, role, destinations, page, label, navigate, contract = {}) {
    const doc=nav.ownerDocument,allowed=new Set(destinations),supervisor=['admin','market_operator'].includes(role);
    const make=(tag,text)=>{const node=doc.createElement(tag);if(text!=null)node.textContent=text;return node;};
    const button=(text,current,action)=>{const node=make('button',text);node.type='button';if(current)node.setAttribute('aria-current','page');node.addEventListener('click',action);return node;};
    const go=key=>{const node=button(label(key),key===page,()=>{if(allowed.has(key))navigate(key);});node.dataset.kmClick="changePage('"+key+"')";return node;};
    // Entrées du poste : le lecteur demandé reste celui du contrat, jamais un droit supplémentaire.
    const entries=mockMenu(role,destinations,contract.caps),primary=new Map();
    for(const entry of entries){
      if(!entry.page)continue;
      const alone=!entry.view&&entries.filter(e=>e.page===entry.page).length===1;
      const node=button(entry.label,page===entry.page&&(contract.active===entry.id||alone),()=>contract.open?.(entry));
      node.dataset.v44MockEntry=entry.id;node.dataset.v44MockPage=entry.page;
      primary.set(entry.page,[...(primary.get(entry.page)||[]),node]);
    }
    const order360=href=>{const node=make('a','Commande 360°');node.dataset.v44Order360='';node.href=href;return node;};
    const rows=[];
    if(supervisor){
      const recipe=guidedRecipeUrl(role,destinations,contract.caps,contract.market?.());
      for(const group of model.groups){
        const controls=[];
        for(const key of group.keys.filter(k=>allowed.has(k))){
          if(primary.has(key))controls.push(...primary.get(key));
          else if(role==='admin'&&key==='hub')controls.push(...hubControls(doc,go(key)));
          else if(role==='admin'&&key==='shipping')for(const station of shippingStations(role,destinations)){
            const node=button(station.label,page==='shipping'&&contract.shippingStation===station.id,()=>contract.openShipping?.(station.id));
            node.dataset.v44ShippingEntry=station.id;controls.push(node);
          }
          else controls.push(go(key));
          // Même condition d'accès serveur que les lecteurs de découverte.
          if(key==='orders'&&recipe){const market=new URLSearchParams(recipe.split('?')[1]).get('market');controls.push(order360('/dashboards/v44/bridge/commande-360.html'+(market?'?market='+encodeURIComponent(market):'')));}
        }
        if(controls.length)rows.push({...group,controls});
      }
      if(recipe&&rows.length){
        // Lecture seule, ouverte à part : le poste de travail reste en place.
        const guides=rows.at(-1).controls;
        if(role==='market_operator'&&contract.openAssistant){const play=button('Jouer ma recette',false,()=>contract.openAssistant());play.dataset.v44PlayRecipe='';guides.push(play);}
        for(const [id,text] of partnerJourneys){const link=make('a',text+' ↗');link.dataset.v44GuidedRecipe=id;link.href=recipe.replace('parcours=postes','parcours='+id);link.target='_blank';link.rel='noopener';guides.push(link);}
      }
    }else{
      const place=node=>entries.findIndex(entry=>entry.id===node.dataset.v44MockEntry),controls=[...primary.values()].flat().sort((a,b)=>place(a)-place(b));
      if(role==='agent_hub')controls.push(...hubControls(doc));
      // Agents d'exécution : suivre la commande qu'on leur confie. Le serveur décide de chaque lecture.
      if(['agent_hub','agent_relais','agent_transitaire'].includes(role)&&(contract.caps?.markets||[]).length)controls.push(order360('/dashboards/v44/bridge/commande-360.html'));
      for(const group of model.groups)for(const key of group.keys)if(allowed.has(key)&&!primary.has(key))controls.push(go(key));
      rows.push({id:'post',label:'Mon poste',controls});
    }
    // Écran du Hub ouvert dans sa propre page : le menu montre où l'on est.
    if(contract.hubScreen)for(const row of rows)for(const node of row.controls)if(node.dataset.v44HubScreen===contract.hubScreen)node.setAttribute('aria-current','page');
    const current=rows.find(row=>row.controls.some(node=>node.hasAttribute('aria-current')))||rows.find(row=>row.keys?.includes(page))||(supervisor?null:rows[0]);
    const shell=make('section');shell.dataset.v44PostSidebar='';shell.dataset.v44SidebarRole=role;
    const menu=make('div');menu.dataset.v44MockMenu='';
    for(const row of rows){
      const line=make('div');line.dataset.v44DirectionGroup=row.id;line.dataset.v44DirectionLinks='';
      line.setAttribute('role','group');line.setAttribute('aria-label',row.label);line.hidden=row!==current||row.controls.length<2;
      line.append(...row.controls);menu.append(line);
    }
    const missing=entries.filter(entry=>!entry.page).map(entry=>entry.label),status=make('p');
    status.dataset.v44MockMenuStatus='';status.setAttribute('role','status');
    status.textContent=contract.message||(missing.length?'Votre compte n’est encore rattaché à aucun marché pour ce métier. Demandez à l’administrateur de vous donner l’accès : '+missing.join(', ')+'.':'');
    shell.append(menu,status);nav.replaceChildren(shell);nav.setAttribute('aria-label','Navigation principale');
    const header=doc.querySelector('body > header');header?.querySelector('[data-v44-domains]')?.remove();
    if(supervisor&&header){
      const domains=make('nav');domains.dataset.v44Domains='';domains.setAttribute('aria-label','Rubriques');
      for(const row of rows){const node=button(row.label,false,()=>row.controls[0].click());node.dataset.v44Domain=row.id;if(row===current)node.setAttribute('aria-current','true');domains.append(node);}
      header.querySelector('.grow')?.before(domains);
    }
    doc.body.classList.add('v44-post-shell');
    // L'en-tête passe sur deux lignes quand la place manque : le détail reste collé dessous.
    if(header&&!header.dataset.v44Measured&&typeof ResizeObserver==='function'){
      header.dataset.v44Measured='';
      new ResizeObserver(()=>doc.documentElement.style.setProperty('--v44-header-height',header.getBoundingClientRect().height+'px')).observe(header);
    }
    nav.querySelector('[aria-current]')?.scrollIntoView?.({block:'nearest',inline:'nearest'});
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
  const api = { hubScreens, screenNames, compose, mockMenu, chainFor, mountChain, mountShell, postContext, sourcingContext, marketAtelierUrl, guidedRecipeUrl, partnerJourneys, shippingStations, contextualEntry };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KomerceV44PostNavigation = Object.freeze(api);
})(typeof window !== 'undefined' ? window : globalThis);
