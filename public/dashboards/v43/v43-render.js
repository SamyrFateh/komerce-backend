/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1. Ne pas éditer à la main. */
window.V43Render=function(INIT){
/* État de session : fourni par l'adaptateur (window.KomerceV43Data) depuis le serveur. Aucun acteur ni donnée ne vient du front. */
const S=INIT;
const rights=S.rights;
let role=S.role,market=S.market,page=S.page,tab='',period='30 jours';

const pages={pilot:['Pilotage','Décider des priorités et arbitrer les écarts.'],commerce:['Commerce','Comprendre la demande, les ventes payées et l’assortiment.'],ops:['Opérations','Surveiller les jalons physiques et les exceptions.'],action:['Alertes & exceptions','Identifier les anomalies, leur responsable et accéder au poste concerné.'],orders:['Commandes','Retrouver un dossier, comprendre son état et ses prochaines actions.'],clients:['Clients','Identifier les comptes et leurs commandes, sans confondre compte et acheteur payé.'],catalog:['Catalogue','Assortiment, disponibilité commerciale et prix natifs.'],sourcing:['Sourcing & import','Gérer la qualification et l’import des produits.'],purchase:['Achats fournisseurs','Suivi administratif des bons de commande.'],hub:['Hub','Poste de travail PO-first validé — aperçu de navigation.'],shipping:['Expéditions & douane','Suivre les départs, le transit, la douane et les remises.'],relay:['Relais','Poste de remise client — aperçu de navigation.'],stock:['Stock local & invendus','Suivi du stock local et des unités à traiter.'],eco:['Prix & économie','Centres de coûts, activité et rentabilité.'],cash:['Finance & comptabilité','Cash, PSP, garde, remises, rapprochements et factures internes.'],markets:['Marchés','Configuration et suivi des marchés.'],users:['Utilisateurs & équipes','Identités, affectations et capacités.'],providers:['Prestataires','Partenaires, fournisseurs, transitaires et relais.'],settings:['Paramètres','Configuration et référentiels autorisés.'],docs:['Documentation','Doctrines, procédures et formation.']};
const $=id=>document.getElementById(id);
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function changePage(k){if(!rights[role].includes(k))return;page=k;tab='';closeDrawer();render();}
function chooseTab(k){tab=k;render()}
function closeDrawer(){$('overlay').classList.remove('open')}
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function link(title,sub,to){return `<div class="line"><div class="grow"><div class="title">${title}</div><div class="muted">${sub}</div></div>${rights[role].includes(to)?`<button data-km-click="changePage('${to}')">Ouvrir →</button>`:'<span class="pill">Lecture seule</span>'}</div>`}
function tabs(items){if(!tab||!items.includes(tab))tab=items[0];return `<div class="tabs">${items.map(t=>`<button class="${tab===t?'on':''}" data-km-click="chooseTab('${t}')">${t}</button>`).join('')}</div>`}
const missions={pilot:['Priorités, résultat et trésorerie','Arbitrer les écarts','Ouvrir les domaines concernés'],commerce:['Demande payée et assortiment','Identifier produits et clients actifs','Ouvrir les commandes et fiches produit'],ops:['Stocks de dossiers et jalons physiques','Prioriser les blocages','Accéder aux postes concernés'],action:['Exceptions et responsable désigné','Qualifier urgence et cause','Ouvrir le dossier concerné'],orders:['État, référence, unités, prochaine étape','Identifier un dossier bloqué','Ouvrir la commande 360'],clients:['Comptes connus et historique','Comprendre l’activité du compte','Ouvrir le client 360'],catalog:['SKU, disponibilité, prix commercial','Identifier l’assortiment à revoir','Ouvrir le produit 360'],sourcing:['Qualification, import et provenance','Décider des fiches admissibles','Ouvrir le dossier fournisseur/produit'],purchase:['PO et engagement fournisseur','Repérer reliquats et réceptions partielles','Ouvrir le dossier achat'],hub:['PO par poste et unités attendues','Prioriser le geste du poste actif','Ouvrir la PO dans le Kanban validé'],shipping:['Rail, départ, douane, arrivée relais','Identifier les jalons en attente','Ouvrir le dossier expédition'],relay:['Commandes à remettre et unités','Identifier les remises prêtes','Scanner dans le poste habilité'],stock:['Unités disponibles et invendues','Identifier les unités à traiter','Consulter le lot ; action selon habilitation W3'],eco:['Coûts, activité et rentabilité','Analyser les observations et la couverture','Utiliser les écrans validés, inchangés'],cash:['Flux documentés, garde cash et PSP','Rapprocher sans confondre cash et résultat','Ouvrir les pièces et dossiers financiers'],markets:['Configuration et responsable de rattachement','Identifier les domaines à finaliser','Ouvrir le marché autorisé'],users:['Identité, affectation, habilitation','Identifier les accès à revoir','Ouvrir la fiche utilisateur'],providers:['Prestataires et affectations','Identifier les dossiers à revoir','Ouvrir la fiche prestataire'],settings:['Référentiels et paramètres','Qualifier les réglages nécessaires','Consulter la configuration autorisée'],docs:['Procédures et doctrines','Identifier la procédure applicable','Consulter le document']};
function missionStrip(){const m=missions[page];return '<div class="mission-strip">'+m.map((v,i)=>`<div><small>${['Voir','Décider','Exploiter'][i]}</small><span>${esc(v)}</span></div>`).join('')+'</div>';}
let trail=[],record=null,recordTab='Synthèse',listQuery='',selectedIndex=-1,rowsCurrent=[],colsCurrent=[],mockNotice='';
function snapshot(){return {role,market,page,tab,period,listQuery,selectedIndex,record:record?JSON.parse(JSON.stringify(record)):null,recordTab,scroll:window.scrollY||0};}
function restore(x){({role,market,page,tab,period,listQuery,selectedIndex,record,recordTab}=x);mockNotice='';closeDrawer();render();requestAnimationFrame(()=>{window.scrollTo(0,x.scroll||0);const r=document.querySelector('tr.selected-row .open-row, .ticket.selected-row');if(r)r.focus({preventScroll:true});});}
function back(){if(!trail.length)return;restore(trail.pop());}
function forwardPage(k){if(!rights[role].includes(k))return;trail.push(snapshot());page=k;tab='';record=null;recordTab='Synthèse';listQuery='';selectedIndex=-1;mockNotice='';closeDrawer();render();window.scrollTo(0,0);}
changePage=function(k){if(k===page&&!record){closeDrawer();return;}forwardPage(k);};
chooseTab=function(k){tab=k;listQuery='';selectedIndex=-1;render();};
function originLabel(){const prev=trail[trail.length-1];if(!prev)return pages[page][0];return prev.record?prev.record.ref:pages[prev.page][0]+(prev.tab?' · '+prev.tab:'');}
function navReturn(){return trail.length?`<div class="nav-return"><button class="back" data-km-click="back()">← Retour à ${esc(originLabel())}</button></div>`:'';}
pages.action[1]='Exceptions attribuées, prochaine action et preuve de clôture.';
pages.ops[1]='Flux physiques, ancienneté et jalons.';
pages.purchase[1]='Suivi fournisseurs et reliquats administratifs. Décisions dans le Kanban Hub, exécution du paiement dans Finance.';
pages.relay[1]='Comptoir client, encaissements, réception, tri et remise.';
pages.hub[1]='Opérations et gestion du Hub, selon les responsabilités.';
pages.markets[0]='Marchés & responsables';
const kmDomains=[['decision','Pilotage',['pilot','commerce']],['operations','Opérations',['action','ops','hub','shipping','relay']],['offer','Offre',['sourcing','catalog','stock']],['records','Dossiers',['orders','clients']],['management','Gestion',['eco','cash','markets']],['administration','Administration',['users','settings','providers','docs']]];
const kmLabel={pilot:'Pilotage',commerce:'Commerce',action:'Alertes & exceptions',ops:'Supervision des opérations',hub:'Hub',shipping:'Expéditions & douane',relay:'Comptoir Relais',sourcing:'Sourcing & import',catalog:'Catalogue',stock:'Stock local & invendus',orders:'Commandes',clients:'Clients',eco:'Prix & économie',cash:'Finance & comptabilité',markets:'Marchés & responsables',users:'Utilisateurs',settings:'Paramètres',providers:'Certifications',docs:'Documentation'};
function kmNavAllowed(k){if(!rights[role].includes(k))return false;if(k==='ops'&&role==='hub')return false;return true;}
function kmNavLabel(k){if(k==='markets'&&isMarketRole())return 'Mon marché';if(k==='relay'&&isMarketRole())return 'Suivi des relais';return kmLabel[k]||pages[k][0];}
function kmNavGroups(){return kmDomains.map(([id,label,keys])=>({id,label:id==='administration'&&role!=='admin'?'Aide':label,keys:keys.filter(kmNavAllowed)})).filter(d=>d.keys.length);}
function kmDomainOf(){if(page==='purchase')return ['finance','financeGroup'].includes(role)?'management':role==='sourcing'?'offer':'operations';if(page==='settings'&&isMarketRole())return 'management';if(['users','providers'].includes(page)&&isMarketRole())return 'management';return kmDomains.find(d=>d[2].includes(page))?.[0]||'decision';}
function kmOpenDomain(id){const d=kmNavGroups().find(x=>x.id===id);if(!d||kmDomainOf()===id)return;changePage(d.keys[0]);}
function kmNavRender(){const ds=kmNavGroups(),active=ds.find(x=>x.id===kmDomainOf())||ds[0];if(!active)return;const nav=$('nav');nav.setAttribute('aria-label','Navigation principale');nav.innerHTML=`<div class="km-domains" role="navigation" aria-label="Domaines">${ds.map(d=>`<button class="${d.id===active.id?'active':''}" ${d.id===active.id?'aria-current="true"':''} data-km-click="kmOpenDomain('${d.id}')">${d.label}</button>`).join('')}</div><div class="km-destinations" role="navigation" aria-label="Rubriques du domaine">${active.keys.map(k=>`<button class="${k===page?'active':''}" ${k===page?'aria-current="page"':''} data-km-click="changePage('${k}')">${kmNavLabel(k)}</button>`).join('')}</div>`;}
pages.communications=['Documents & notifications','Registre des documents et communications clients.'];
kmDomains.find(d=>d[0]==='records')[2].push('communications');
kmLabel.communications='Documents & notifications';
/* Épilogue V43 : relie le shell de la maquette à la session serveur. Les pages sans lecture raccordée affichent « Non disponible », jamais zéro. */
function isMarketRole(){return role==='market';}
function scopeName(){return market==='ALL'?'Tous les marchés autorisés':'Marché '+market;}
const KM_CALLS={changePage:(...a)=>changePage(...a),chooseTab:(...a)=>chooseTab(...a),back:()=>back(),kmOpenDomain:(...a)=>kmOpenDomain(...a)};
document.addEventListener('click',e=>{const el=e.target.closest('[data-km-click]');if(!el)return;const m=/^(\w+)\((.*)\)$/.exec(el.getAttribute('data-km-click'));if(!m||!KM_CALLS[m[1]])return;KM_CALLS[m[1]](...[...m[2].matchAll(/'([^']*)'|"([^"]*)"/g)].map(x=>x[1]??x[2]));});
const stage=document.createElement('section');stage.id='integrated-stage';stage.className='hub-direct';stage.hidden=true;
stage.innerHTML='<div id="integrated-host"></div>';
$('main').after(stage);
let hubFrame=null;
function sendPeriod(){for(const k of ['pilot','commerce'])if(frames[k]&&frames[k].contentWindow)frames[k].contentWindow.postMessage({type:'km-v43-period',period},location.origin);}
function sendCatalogMarket(){const f=frames.catalog;if(f&&f.contentWindow)f.contentWindow.postMessage({type:'km-v43-catalog-market',market},location.origin);}
function sendHubMarket(){if(hubFrame&&hubFrame.contentWindow)hubFrame.contentWindow.postMessage({type:'km-v43-market',market},location.origin);}
window.addEventListener('message',e=>{if(e.origin===location.origin&&frames.catalog&&e.source===frames.catalog.contentWindow&&e.data?.type==='km-v43-catalog-ready'){sendCatalogMarket();return;}if(e.origin===location.origin&&e.data&&e.data.type==='km-v43-navigate'&&typeof e.data.page==='string'&&Object.values(frames).some(f=>f.contentWindow===e.source)){changePage(e.data.page);return;}if(e.origin===location.origin&&hubFrame&&e.source===hubFrame.contentWindow&&e.data&&e.data.type==='km-v43-hub-ready')sendHubMarket();if(e.origin===location.origin&&e.data&&['km-v43-pilot-ready','km-v43-commerce-ready'].includes(e.data.type)&&Object.values(frames).some(f=>f.contentWindow===e.source))sendPeriod();});
function options(){
  $('session-label').textContent=S.label;
  const codes=S.marketCodes;
  $('market').innerHTML=(codes.length>1?['ALL',...codes]:codes).map(k=>`<option value="${esc(k)}">${k==='ALL'?'Tous les marchés autorisés':'Marché '+esc(k)}</option>`).join('');
  if(codes.length&&!['ALL',...codes].includes(market))market=codes.length>1?'ALL':codes[0];
  $('market').value=market;$('market').hidden=codes.length<2;
  $('market-label').hidden=codes.length>=2;$('market-label').textContent=codes.length===1?'Marché '+codes[0]:codes.length>1?'':S.marketsAvailable?'Aucun marché affecté':'Périmètre · Non disponible';
}
const MODULES={action:['Alertes & exceptions','/dashboards/v43/action/index.html'],hub:['Hub','/dashboards/v43/hub/index.html'],relay:['Comptoir Relais','/dashboards/v43/relay/index.html'],eco:['Prix & économie','/dashboards/v43/eco/index.html'],cash:['Finance & comptabilité','/dashboards/v43/finance/index.html'],ops:['Supervision des opérations','/dashboards/v43/ops/index.html'],shipping:['Expéditions & douane','/dashboards/v43/shipping/index.html'],pilot:['Pilotage','/dashboards/v43/pilot/index.html'],commerce:['Commerce','/dashboards/v43/commerce/index.html'],catalog:['Catalogue','/dashboards/v43/catalog/index.html'],sourcing:['Sourcing & import','/dashboards/v43/sourcing/index.html']};
MODULES.purchase=['Achats administratifs','/dashboards/v43/purchase/index.html'];
let purchaseTarget='';
window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.data?.type!=='km-v43-purchase-open'||
    !['orders','action'].includes(page)||event.source!==frames[page]?.contentWindow||!S.contextual?.includes('purchase'))return;
  const po=event.data.po;
  if(typeof po!=='string'||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(po))return;
  purchaseTarget=po;
  changePage('purchase');
});
MODULES.stock=['Stock local & invendus','/dashboards/v43/stock/index.html'];
const RECORD_MODULES={orders:['Commandes','/dashboards/v43/orders/index.html'],clients:['Clients','/dashboards/v43/clients/index.html']};
Object.assign(MODULES,RECORD_MODULES);
let communicationContext={}, orderContext=null;
function sendRecordsMarket(kind){
  if(RECORD_MODULES[kind])frames[kind]?.contentWindow?.postMessage({
    type:'km-v43-records-market',market,...(kind==='orders'&&orderContext?orderContext:{})
  },location.origin);
}
window.addEventListener('message',event=>{
  if(event.origin!==location.origin)return;
  const target=event.data?.destination;
  if(event.data?.type==='km-v43-order-open'&&page==='action'&&event.source===frames.action?.contentWindow&&S.destinations.includes('orders')){
    const { reference, orderMarket }=event.data;
    if(typeof reference!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(reference)||
      typeof orderMarket!=='string'||!S.marketCodes.includes(orderMarket))return;
    if(!S.central&&!S.capabilities[orderMarket]?.includes('operations.read'))return;
    orderContext={reference,orderMarket};
    changePage('orders');
    return;
  }
  if(event.data?.type==='km-v43-records-ready'&&RECORD_MODULES[target]&&event.source===frames[target]?.contentWindow)sendRecordsMarket(target);
  if(event.data?.type!=='km-v43-record-communications'||!RECORD_MODULES[page]||event.source!==frames[page]?.contentWindow||
    !S.destinations.includes('communications'))return;
  const {orderReference,clientId}=event.data;
  if(page==='orders'&&typeof orderReference==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(orderReference)){
    communicationContext={orderReference};
  }else if(page==='clients'&&typeof clientId==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(clientId)){
    communicationContext={clientId};
  }else return;
  changePage('communications');
});

const frames={};
function sendStockMarket(){
  frames.stock?.contentWindow?.postMessage({type:'km-v43-stock-market',market},location.origin);
}
window.addEventListener('message',event=>{
  if(event.origin===location.origin&&event.source===frames.stock?.contentWindow&&event.data?.type==='km-v43-stock-ready')sendStockMarket();
});

function compactOptions(select, label){
  if(select.hidden)return null;
  return {label,value:select.value,options:Array.from(select.options,({value,text})=>({value,text}))};
}
function sendCompactContext(){
  frames[page]?.contentWindow?.postMessage({
    type:'km-v43-compact-context',
    back:trail.length?originLabel():'',
    market:compactOptions($('market'),'Périmètre global'),
    label:$('market-label').hidden?'':$('market-label').textContent,
    period:compactOptions($('period'),'Période'),
  },location.origin);
}
window.addEventListener('message',event=>{
  if(event.origin!==location.origin||event.source!==frames[page]?.contentWindow)return;
  if(event.data?.type==='km-v43-compact-ready'){sendCompactContext();return;}
  if(event.data?.type==='km-v43-compact-presentation'){
    shellHeader.classList.toggle('km-market-in-module',event.data.market===true);
    shellHeader.classList.toggle('km-period-in-module',event.data.period===true);
    return;
  }
  if(event.data?.type!=='km-v43-compact-action')return;
  const {action,value}=event.data;
  if(action==='back'){if(trail.length)back();return;}
  if(!['market','period'].includes(action))return;
  const select=$(action);
  if(select.hidden||!Array.from(select.options).some(option=>option.value===value&&!option.disabled))return;
  select.value=value;
  select.dispatchEvent(new Event('change',{bubbles:true}));
});

let compactDestination;
function showModule(kind){
  if(kind!=='orders'&&kind!=='purchase'&&kind!=='communications')orderContext=null;
  if(compactDestination!==kind){
    shellHeader.classList.remove('km-market-in-module','km-period-in-module');
    compactDestination=kind;
  }
  $('main').hidden=true;stage.hidden=false;
  if(!frames[kind]){const f=document.createElement('iframe');f.title=MODULES[kind][0];f.className='integrated-frame';f.src=MODULES[kind][1];frames[kind]=f;$('integrated-host').append(f);if(kind==='hub')hubFrame=f;}
  if(kind==='purchase'){
    const url=MODULES.purchase[1]+(purchaseTarget?'?po='+encodeURIComponent(purchaseTarget):'');
    if(frames.purchase.getAttribute('src')!==url)frames.purchase.src=url;
    purchaseTarget='';
  }
  for(const [k,f] of Object.entries(frames))f.hidden=k!==kind;
  if(kind==='hub')sendHubMarket();
  if(kind==='catalog')sendCatalogMarket();
  if(kind==='stock')sendStockMarket();
  sendRecordsMarket(kind);
  sendCompactContext();
}
function render(){
  options();
  $('period').value=period;$('period').hidden=!['pilot','commerce'].includes(page);
  $('exception-shortcut').hidden=!rights[role].includes('action');$('exception-shortcut').textContent='Alertes & exceptions';
  if(MODULES[page]&&(S.destinations.includes(page)||S.contextual?.includes(page))){showModule(page);}
  else{
    stage.hidden=true;$('main').hidden=false;
    compactDestination=null;
    shellHeader.classList.remove('km-market-in-module','km-period-in-module');
    $('main').innerHTML=navReturn()+`<div class="heading"><div class="grow"><h1>${pages[page][0]}</h1><div class="sub">${pages[page][1]}</div></div><span class="pill">${scopeName()}</span><span class="pill">${['pilot','commerce','cash'].includes(page)?period:'Maintenant'}</span></div>`
      +(missions[page]?missionStrip():'')+panel('Lecture serveur','<div class="note" data-projection="non-projete">Non disponible : la lecture serveur de cette destination n’est pas encore raccordée. Aucune valeur n’est affichée plutôt qu’un zéro.</div>');
  }
  const focused = document.activeElement;
  const navFocus = focused.closest('#nav, #km-global-navigation') && focused.dataset.kmClick;
  kmNavRender();
  const domains = $('nav').querySelector('.km-domains');
  if (domains) $('km-global-navigation').replaceChildren(domains);
  if(navFocus)Array.from(document.querySelectorAll('#nav button, #km-global-navigation button'))
    .find(button=>button.dataset.kmClick===navFocus)?.focus();
}
$('market').onchange=e=>{communicationContext={};orderContext=null;market=e.target.value;closeDrawer();render()};
$('period').onchange=e=>{period=e.target.value;render();sendPeriod()};
$('overlay').onclick=e=>{if(e.target===$('overlay'))closeDrawer()};
const shellHeader=document.querySelector('body>header');
const shellSize=new ResizeObserver(()=>{
  const height=shellHeader.getBoundingClientRect().height;
  document.documentElement.style.setProperty('--km-shell-rendered-height',height+'px');
  document.documentElement.style.setProperty('--km-shell-stack-height',(height+$('nav').getBoundingClientRect().height)+'px');
});
shellSize.observe($('nav'));
shellSize.observe(shellHeader);
// ---- B5 : destinations et contexte du shell (section dédiée) ----
const B5_MODULES={docs:['Documentation','/dashboards/v43/docs/index.html'],settings:['Paramètres','/dashboards/v43/settings/index.html'],providers:['Prestataires','/dashboards/v43/providers/index.html'],users:['Utilisateurs & équipes','/dashboards/v43/users/index.html'],markets:['Marchés & responsables','/dashboards/v43/markets/index.html'],communications:['Documents & notifications','/dashboards/v43/communications/index.html']};
Object.assign(MODULES,B5_MODULES);
function sendB5Market(kind){if(B5_MODULES[kind]&&frames[kind]?.contentWindow)frames[kind].contentWindow.postMessage({type:'km-v43-b5-market',market,...(kind==='communications'?communicationContext:{})},location.origin);}
window.addEventListener('message',e=>{const k=e.data?.destination;if(e.origin===location.origin&&e.data?.type==='km-v43-b5-ready'&&B5_MODULES[k]&&frames[k]?.contentWindow===e.source)sendB5Market(k);});
// Le même contexte est transmis aussi lors d'un retour depuis un autre module.
const showModuleBeforeB5=showModule;
showModule=function(kind){if(kind!=='communications')communicationContext={};showModuleBeforeB5(kind);sendB5Market(kind);};

render();

};
