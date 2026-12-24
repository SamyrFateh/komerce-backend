(function(root){'use strict';
 const uuid=()=>root.crypto.randomUUID();
 function attach({host,url,fetcher,controls,onChange=()=>{},busy=()=>false}){
  const doc=host.ownerDocument,token=uuid();let state=null,valid=false,lastRenew=0,pending=false,dead=false;
  const bar=doc.createElement('div');bar.dataset.globalTaskLease='';const status=doc.createElement('span');status.setAttribute('role','status');
  const claim=doc.createElement('button'),release=doc.createElement('button');for(const b of [claim,release])b.type='button';
  claim.dataset.globalLeaseClaim='';release.dataset.globalLeaseRelease='';claim.textContent='Prendre en charge';release.textContent='Libérer';bar.append(status,claim,release);host.prepend(bar);
  const mine=()=>valid&&state?.mine===true&&Date.parse(state.expires_at)>Date.now();
  const render=()=>{if(dead)return;const own=mine(),other=valid&&state&&!own;
   bar.dataset.globalLeaseState=own?'mine':other?'busy':valid?'free':'unavailable';status.textContent=own?'Pris en charge par vous':other?'Pris en charge : '+String(state.owner||'autre agent'):valid?'Disponible':'Réservation indisponible';
   claim.disabled=pending||busy()||!valid||Boolean(state);release.disabled=pending||busy()||!own;
   for(const b of controls())if(b&&!own)b.disabled=true;onChange(own);
  };
  async function call(op){const res=await fetcher(url,{method:op?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','X-Hub-Task-Session':token,...(op?{'Content-Type':'application/json'}:{})},...(op?{body:JSON.stringify({operation:op})}:{})});if(!res.ok)throw Error('Réservation refusée ('+res.status+').');return res.json();}
  async function refresh(){if(dead||pending||(!host.getClientRects().length&&!mine()))return;pending=true;try{const data=await call();state=data.lease||null;valid=true;if(mine()&&Date.now()-lastRenew>25000&&!busy()){await call('renew');lastRenew=Date.now();state=(await call()).lease||null;}}catch{valid=false;state=null;}finally{pending=false;render();}}
  async function change(op){if(dead||pending||busy())return false;pending=true;try{await call(op);lastRenew=Date.now();state=(await call()).lease||null;valid=true;return op==='release'||mine();}catch{valid=false;state=null;return false;}finally{pending=false;render();}}
  claim.addEventListener('click',()=>void change('claim'));release.addEventListener('click',()=>void change('release'));
  const timer=root.setInterval(()=>{if(!host.isConnected){dead=true;root.clearInterval(timer);return;}if(host.getClientRects().length||mine())void refresh();},3000);render();void refresh();
  return {mine,token,refresh,render,claim:()=>change('claim'),dispose:()=>{dead=true;root.clearInterval(timer);}};
 }
 const api={attach};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.KomerceGlobalTaskLease=api;
})(typeof window!=='undefined'?window:globalThis);
