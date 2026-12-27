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
