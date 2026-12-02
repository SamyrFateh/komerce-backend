/* Épilogue V43 : relie le shell de la maquette à la session serveur. Les pages sans lecture raccordée affichent « Non projeté », jamais zéro. */
function isMarketRole(){return role==='market';}
function scopeName(){return market==='ALL'?'Tous les marchés autorisés':'Marché '+market;}
const KM_CALLS={changePage:(...a)=>changePage(...a),chooseTab:(...a)=>chooseTab(...a),back:()=>back(),kmOpenDomain:(...a)=>kmOpenDomain(...a)};
document.addEventListener('click',e=>{const el=e.target.closest('[data-km-click]');if(!el)return;const m=/^(\w+)\((.*)\)$/.exec(el.getAttribute('data-km-click'));if(!m||!KM_CALLS[m[1]])return;KM_CALLS[m[1]](...[...m[2].matchAll(/'([^']*)'|"([^"]*)"/g)].map(x=>x[1]??x[2]));});
const stage=document.createElement('section');stage.id='integrated-stage';stage.className='hub-direct';stage.hidden=true;
stage.innerHTML='<div class="integrated-toolbar"><b id="integrated-label"></b><small id="integrated-description"></small><button id="integrated-return" class="link" hidden></button></div><div id="integrated-host"></div>';
$('main').after(stage);
let hubFrame=null;
function sendHubMarket(){if(hubFrame&&hubFrame.contentWindow)hubFrame.contentWindow.postMessage({type:'km-v43-market',market},location.origin);}
window.addEventListener('message',e=>{if(e.origin===location.origin&&hubFrame&&e.source===hubFrame.contentWindow&&e.data&&e.data.type==='km-v43-hub-ready')sendHubMarket();});
function options(){
  $('session-label').textContent=S.label;
  const codes=S.marketCodes;
  $('market').innerHTML=(codes.length>1?['ALL',...codes]:codes).map(k=>`<option value="${esc(k)}">${k==='ALL'?'Tous les marchés autorisés':'Marché '+esc(k)}</option>`).join('');
  if(codes.length&&!['ALL',...codes].includes(market))market=codes.length>1?'ALL':codes[0];
  $('market').value=market;$('market').hidden=codes.length<2;
  $('market-label').hidden=codes.length>=2;$('market-label').textContent=codes.length===1?'Marché '+codes[0]:codes.length>1?'':S.marketsAvailable?'Aucun marché affecté':'Périmètre · Non projeté';
}
function showHub(){
  $('main').hidden=true;stage.hidden=false;$('integrated-label').innerHTML=navReturn();
  if(!hubFrame){hubFrame=document.createElement('iframe');hubFrame.title='Hub';hubFrame.className='integrated-frame';hubFrame.src='/dashboards/v43/hub/index.html';$('integrated-host').append(hubFrame);}
  if(relayFrame)relayFrame.hidden=true;hubFrame.hidden=false;sendHubMarket();
}
let relayFrame=null;
function showRelay(){
  $('main').hidden=true;stage.hidden=false;$('integrated-label').innerHTML=navReturn();
  if(!relayFrame){relayFrame=document.createElement('iframe');relayFrame.title='Comptoir Relais';relayFrame.className='integrated-frame';relayFrame.src='/dashboards/v43/relay/index.html';$('integrated-host').append(relayFrame);}
  if(hubFrame)hubFrame.hidden=true;relayFrame.hidden=false;
}
function render(){
  options();
  $('period').value=period;$('period').hidden=!['pilot','commerce','cash'].includes(page);
  $('exception-shortcut').hidden=!rights[role].includes('action');$('exception-shortcut').textContent='Alertes & exceptions · Non projeté';
  if(page==='hub'){showHub();}
  else if(page==='relay'){showRelay();}
  else{
    stage.hidden=true;$('main').hidden=false;
    $('main').innerHTML=navReturn()+`<div class="heading"><div class="grow"><h1>${pages[page][0]}</h1><div class="sub">${pages[page][1]}</div></div><span class="pill">${scopeName()}</span><span class="pill">${['pilot','commerce','cash'].includes(page)?period:'Maintenant'}</span></div>`
      +(missions[page]?missionStrip():'')+panel('Lecture serveur','<div class="note" data-projection="non-projete">Non projeté : la lecture serveur de cette destination n’est pas encore raccordée. Aucune valeur n’est affichée plutôt qu’un zéro.</div>');
  }
  kmNavRender();
}
$('market').onchange=e=>{market=e.target.value;closeDrawer();render()};
$('period').onchange=e=>{period=e.target.value;render()};
$('overlay').onclick=e=>{if(e.target===$('overlay'))closeDrawer()};
new ResizeObserver(()=>document.documentElement.style.setProperty('--km-shell-height',($('nav').getBoundingClientRect().height+document.querySelector('body>header').getBoundingClientRect().height)+'px')).observe($('nav'));
render();
