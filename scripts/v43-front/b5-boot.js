/* B5 : navigation et lectures serveur, aucun writer. */
(async function(){'use strict';
const main=document.getElementById('main'),id=document.body.dataset.destination;
const fetchJson=async url=>{const r=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json'}});if(!r.ok)throw Error('Lecture refusée');return r.json();};
let caps=null,market='ALL',tab='',version=0,state=null,query='';
const denied=()=>{main.innerHTML='<section class="panel" data-v43-denied><h2>Accès indisponible</h2><p class="muted">Lecture non autorisée ou indisponible.</p></section>';};
async function draw(){const v=++version;try{const next=await window.V43B5Adapter.load(fetchJson,{caps,id,market,tab});if(v!==version)return;if(next.denied){state=null;denied();return;}state=next;caps=state.caps;renderState();}catch(e){if(v===version){state=null;denied();}}}
function renderState(){const ref=window.V43B5Reference({...state,query,title:document.body.dataset.title,subtitle:document.body.dataset.subtitle});const body=ref.body();tab=ref.tab();main.innerHTML=ref.heading()+body;}
document.addEventListener('change',ev=>{if(id==='users'&&state&&ev.target.matches('[data-b5-user-query]')){query=String(ev.target.value);renderState();}});
document.addEventListener('click',ev=>{if(!state)return;const b=ev.target.closest('[data-b5-tab]');if(b){tab=b.dataset.b5Tab;draw();return;}const nav=ev.target.closest('[data-km-nav]');if(nav&&state.allowed(nav.dataset.kmNav)){window.parent.postMessage({type:'km-v43-navigate',page:nav.dataset.kmNav},location.origin);return;}if(ev.target.closest('[data-b5-golden]')&&state.central&&id==='docs')window.top.location.assign('/admin/golden-e2e?guide=hub#extendedRecipe');});
window.addEventListener('message',ev=>{if(ev.origin!==location.origin||ev.source!==window.parent||ev.data?.type!=='km-v43-b5-market')return;const next=ev.data.market;if(typeof next!=='string'||(next!=='ALL'&&!/^[A-Z]{2}$/.test(next)))return;if(next===market&&state)return;market=next;query='';state=null;main.innerHTML='';draw();});
if(window.parent!==window){window.parent.postMessage({type:'km-v43-b5-ready',destination:id},location.origin);}else await draw();
})();
