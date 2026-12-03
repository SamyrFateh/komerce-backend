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
const MODULES={hub:['Hub','/dashboards/v43/hub/index.html'],relay:['Comptoir Relais','/dashboards/v43/relay/index.html'],eco:['Prix & économie','/dashboards/v43/eco/index.html'],cash:['Finance & comptabilité','/dashboards/v43/finance/index.html'],ops:['Supervision des opérations','/dashboards/v43/ops/index.html'],shipping:['Expéditions & douane','/dashboards/v43/shipping/index.html'],pilot:['Pilotage','/dashboards/v43/pilot/index.html'],commerce:['Commerce','/dashboards/v43/commerce/index.html'],catalog:['Catalogue','/dashboards/v43/catalog/index.html']};
const frames={};
function showModule(kind){
  $('main').hidden=true;stage.hidden=false;$('integrated-label').innerHTML=navReturn();
  if(!frames[kind]){const f=document.createElement('iframe');f.title=MODULES[kind][0];f.className='integrated-frame';f.src=MODULES[kind][1];frames[kind]=f;$('integrated-host').append(f);if(kind==='hub')hubFrame=f;}
  for(const [k,f] of Object.entries(frames))f.hidden=k!==kind;
  if(kind==='hub')sendHubMarket();
  if(kind==='catalog')sendCatalogMarket();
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
$('market').onchange=e=>{market=e.target.value;closeDrawer();render()};
$('period').onchange=e=>{period=e.target.value;render();sendPeriod()};
$('overlay').onclick=e=>{if(e.target===$('overlay'))closeDrawer()};
new ResizeObserver(()=>document.documentElement.style.setProperty('--km-shell-height',($('nav').getBoundingClientRect().height+document.querySelector('body>header').getBoundingClientRect().height)+'px')).observe($('nav'));
render();
