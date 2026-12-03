/* Épilogue V43 : relie le shell de la maquette à la session serveur. Les pages sans lecture raccordée affichent « Non projeté », jamais zéro. */
function isMarketRole(){return role==='market';}
function scopeName(){return market==='ALL'?'Tous les marchés autorisés':'Marché '+market;}
const KM_CALLS={changePage:(...a)=>changePage(...a),chooseTab:(...a)=>chooseTab(...a),back:()=>back(),kmOpenDomain:(...a)=>kmOpenDomain(...a)};
document.addEventListener('click',e=>{const el=e.target.closest('[data-km-click]');if(!el)return;const m=/^(\w+)\((.*)\)$/.exec(el.getAttribute('data-km-click'));if(!m||!KM_CALLS[m[1]])return;KM_CALLS[m[1]](...[...m[2].matchAll(/'([^']*)'|"([^"]*)"/g)].map(x=>x[1]??x[2]));});
const stage=document.createElement('section');stage.id='integrated-stage';stage.className='hub-direct';stage.hidden=true;
stage.innerHTML='<div class="integrated-toolbar"><b id="integrated-label"></b><small id="integrated-description"></small><button id="integrated-return" class="link" hidden></button></div><div id="integrated-host"></div>';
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
  $('market-label').hidden=codes.length>=2;$('market-label').textContent=codes.length===1?'Marché '+codes[0]:codes.length>1?'':S.marketsAvailable?'Aucun marché affecté':'Périmètre · Non projeté';
}
const MODULES={action:['Alertes & exceptions','/dashboards/v43/action/index.html'],hub:['Hub','/dashboards/v43/hub/index.html'],relay:['Comptoir Relais','/dashboards/v43/relay/index.html'],eco:['Prix & économie','/dashboards/v43/eco/index.html'],cash:['Finance & comptabilité','/dashboards/v43/finance/index.html'],ops:['Supervision des opérations','/dashboards/v43/ops/index.html'],shipping:['Expéditions & douane','/dashboards/v43/shipping/index.html'],pilot:['Pilotage','/dashboards/v43/pilot/index.html'],commerce:['Commerce','/dashboards/v43/commerce/index.html'],catalog:['Catalogue','/dashboards/v43/catalog/index.html'],sourcing:['Sourcing & import','/dashboards/v43/sourcing/index.html']};
MODULES.stock=['Stock local & invendus','/dashboards/v43/stock/index.html'];
const RECORD_MODULES={orders:['Commandes','/dashboards/v43/orders/index.html'],clients:['Clients','/dashboards/v43/clients/index.html']};
Object.assign(MODULES,RECORD_MODULES);
let communicationContext={};
function sendRecordsMarket(kind){
  if(RECORD_MODULES[kind])frames[kind]?.contentWindow?.postMessage({type:'km-v43-records-market',market},location.origin);
}
window.addEventListener('message',event=>{
  if(event.origin!==location.origin)return;
  const target=event.data?.destination;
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

function showModule(kind){
  $('main').hidden=true;stage.hidden=false;$('integrated-label').innerHTML=navReturn();
  if(!frames[kind]){const f=document.createElement('iframe');f.title=MODULES[kind][0];f.className='integrated-frame';f.src=MODULES[kind][1];frames[kind]=f;$('integrated-host').append(f);if(kind==='hub')hubFrame=f;}
  for(const [k,f] of Object.entries(frames))f.hidden=k!==kind;
  if(kind==='hub')sendHubMarket();
  if(kind==='catalog')sendCatalogMarket();
  if(kind==='stock')sendStockMarket();
  sendRecordsMarket(kind);
}
function render(){
  options();
  $('period').value=period;$('period').hidden=!['pilot','commerce','cash'].includes(page);
  $('exception-shortcut').hidden=!rights[role].includes('action');$('exception-shortcut').textContent='Alertes & exceptions · Non projeté';
  if(MODULES[page]&&S.destinations.includes(page)){showModule(page);}
  else{
    stage.hidden=true;$('main').hidden=false;
    $('main').innerHTML=navReturn()+`<div class="heading"><div class="grow"><h1>${pages[page][0]}</h1><div class="sub">${pages[page][1]}</div></div><span class="pill">${scopeName()}</span><span class="pill">${['pilot','commerce','cash'].includes(page)?period:'Maintenant'}</span></div>`
      +(missions[page]?missionStrip():'')+panel('Lecture serveur','<div class="note" data-projection="non-projete">Non projeté : la lecture serveur de cette destination n’est pas encore raccordée. Aucune valeur n’est affichée plutôt qu’un zéro.</div>');
  }
  kmNavRender();
}
$('market').onchange=e=>{communicationContext={};market=e.target.value;closeDrawer();render()};
$('period').onchange=e=>{period=e.target.value;render();sendPeriod()};
$('overlay').onclick=e=>{if(e.target===$('overlay'))closeDrawer()};
new ResizeObserver(()=>document.documentElement.style.setProperty('--km-shell-height',($('nav').getBoundingClientRect().height+document.querySelector('body>header').getBoundingClientRect().height)+'px')).observe($('nav'));
// ---- B5 : destinations et contexte du shell (section dédiée) ----
const B5_MODULES={docs:['Documentation','/dashboards/v43/docs/index.html'],settings:['Paramètres','/dashboards/v43/settings/index.html'],providers:['Prestataires','/dashboards/v43/providers/index.html'],users:['Utilisateurs & équipes','/dashboards/v43/users/index.html'],markets:['Marchés & responsables','/dashboards/v43/markets/index.html'],communications:['Documents & notifications','/dashboards/v43/communications/index.html']};
Object.assign(MODULES,B5_MODULES);
function sendB5Market(kind){if(B5_MODULES[kind]&&frames[kind]?.contentWindow)frames[kind].contentWindow.postMessage({type:'km-v43-b5-market',market,...(kind==='communications'?communicationContext:{})},location.origin);}
window.addEventListener('message',e=>{const k=e.data?.destination;if(e.origin===location.origin&&e.data?.type==='km-v43-b5-ready'&&B5_MODULES[k]&&frames[k]?.contentWindow===e.source)sendB5Market(k);});
// Le même contexte est transmis aussi lors d'un retour depuis un autre module.
const showModuleBeforeB5=showModule;
showModule=function(kind){if(kind!=='communications')communicationContext={};showModuleBeforeB5(kind);sendB5Market(kind);};

render();
