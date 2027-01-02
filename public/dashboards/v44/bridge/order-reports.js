(function(root){
 'use strict';
 // Signalements sur commande, un seul panneau pour la Direction, les marchés, les relais et le Hub.
 // Le serveur décide du périmètre et des gestes permis ; l'écran ne montre que ceux-là, puis se relit.
 const URL_='/api/order-reports';
 const HANDLERS=[['market','Responsable du marché'],['hub','Hub'],['relay','Relais']];
 const TYPES=[['client_absent','Client pas encore venu'],['retard','Retard'],['blocage','Blocage'],['paiement','Paiement'],['stock','Stock'],['colis_endommage','Colis abîmé'],['colis_perdu','Colis perdu'],['autre','Autre problème']];
 const DAY=864e5;
 const CSS='.v44-reports{display:block;max-width:1216px;margin:16px auto;padding:14px 16px;border:1px solid var(--line,#e3dccb);border-radius:12px;background:var(--card,#fbf7ee);color:inherit;font-size:14px}.v44-reports[hidden]{display:none}.v44-reports h2{margin:0 0 8px;font-size:17px}.v44-reports article{display:grid;gap:6px;padding:12px 0;border-top:1px solid var(--line,#e3dccb)}.v44-reports p{margin:0}.v44-reports small{color:var(--muted,#5f6b64);font-size:13px}.v44-reports .late{color:#a3271b;font-weight:700}.v44-reports .acts,.v44-report-dialog .acts{display:flex;flex-wrap:wrap;gap:8px}.v44-reports button,.v44-report-dialog button{min-height:40px;padding:8px 14px;border:1px solid #1f6b3a;border-radius:8px;background:#fff;color:#1f6b3a;font:inherit;font-weight:700;cursor:pointer}.v44-reports button.main,.v44-report-dialog button.main{background:#1f6b3a;color:#fff}.v44-reports button:disabled{opacity:.5}.v44-report-dialog{width:min(460px,92vw);border:0;border-radius:14px;padding:20px;font-family:inherit}.v44-report-dialog::backdrop{background:rgba(0,0,0,.4)}.v44-report-dialog form{display:grid;gap:12px}.v44-report-dialog h3{margin:0}.v44-report-dialog label{display:grid;gap:5px;font-weight:600}.v44-report-dialog label.check{display:flex;align-items:center;gap:8px}.v44-report-dialog select,.v44-report-dialog textarea{box-sizing:border-box;width:100%;min-height:44px;padding:10px;border:1px solid #cfd6d1;border-radius:8px;font:inherit}.v44-report-error{margin:0;color:#a3271b}.v44-report-error:empty{display:none}@media(max-width:1280px){.v44-reports{margin-inline:32px}}@media(max-width:700px){.v44-reports{margin:12px}.v44-reports button{flex:1 1 auto}}';
 const date=(v,time)=>new Date(v).toLocaleString('fr-FR',time?{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}:{day:'2-digit',month:'2-digit'});
 const since=(v,now=Date.now())=>{const n=Math.max(0,Math.floor((now-new Date(v))/DAY));return n===0?'aujourd’hui':n===1?'depuis hier':'depuis '+n+' jours';};
 /** Le client sait-il que sa commande est prête ? On dit ce qui est prouvé, et rien de plus. */
 function readyText(p){
  if(!p)return 'Rien ne prouve que le client sait que sa commande est prête : appelez-le.';
  const when=' le '+date(p.at,true),by=p.channel==='app'?' dans l’application':' sur WhatsApp';
  return {seen:'Le client a vu que sa commande est prête'+by+when+'.',received:'Le client a reçu le message WhatsApp'+when+', pas encore lu.',
   failed:'Le message WhatsApp n’est pas arrivé'+when+' : appelez le client.',sent:'WhatsApp envoyé'+when+', réception non confirmée.',waiting:'Affiché dans l’application depuis'+when+', pas encore ouvert par le client.'}[p.state]||'';
 }
 /** La ligne qui dit où on en est, en clair. */
 function situation(r){
  if(r.type==='client_absent')return r.contact_count?'Relancé '+r.contact_count+' fois, la dernière le '+date(r.last_contact_at,true):'Pas encore relancé';
  const who=r.taken_by_name?r.taken_by_name+' s’en occupe ('+r.handler_label+')':'À prendre en charge : '+r.handler_label;
  return who+(r.due_at?(r.late?' · En retard, prévu le ':' · À régler avant le ')+date(r.due_at,true):'');
 }
 function api(fetchFn){return async(path,body)=>{
  let res;try{res=await fetchFn(URL_+path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});}
  catch(e){throw Error('Pas de connexion. Réessayez.');}
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Object.assign(Error(data.error||'Geste refusé.'),{status:res.status});
  return data;
 };}
 function kit(doc){
  const el=(tag,text,cls)=>{const e=doc.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
  const style=()=>{if(!doc.getElementById('v44-reports-css')){const s=el('style',CSS);s.id='v44-reports-css';doc.head.append(s);}};
  /** Fenêtre de saisie ; reste ouverte avec la raison si le serveur refuse. */
  const ask=(title,fields,submit,send)=>{
   style();const d=el('dialog',null,'v44-report-dialog'),f=el('form'),err=el('p',null,'v44-report-error'),acts=el('div',null,'acts');
   err.setAttribute('role','alert');const ok=el('button',submit,'main'),no=el('button','Annuler');ok.type='submit';no.type='button';
   f.append(el('h3',title),...fields,err,acts);acts.append(ok,no);d.append(f);doc.body.append(d);
   const close=()=>{d.close?.();d.remove();};no.addEventListener('click',close);d.addEventListener('cancel',()=>d.remove());
   f.addEventListener('submit',async ev=>{ev.preventDefault();ok.disabled=true;err.textContent='';try{await send();close();}catch(e){err.textContent=e.message;ok.disabled=false;}});
   d.showModal?.();return d;
  };
  const select=(label,options)=>{const l=el('label',label),s=el('select');for(const [v,t] of options){const o=el('option',t);o.value=v;s.append(o);}l.append(s);return {node:l,input:s};};
  const area=label=>{const l=el('label',label),t=el('textarea');t.rows=3;t.maxLength=1000;l.append(t);return {node:l,input:t};};
  return {el,style,ask,select,area};
 }
 /** Panneau. Rien à suivre : il disparaît, sans bruit. */
 function mount(host,{fetch:fetchFn=root.fetch.bind(root),market=null,open=url=>root.open(url)}={}){
  const doc=host.ownerDocument,k=kit(doc),call=api(fetchFn);k.style();host.classList.add('v44-reports');host.hidden=true;host.setAttribute('aria-label','Signalements');
  let seq=0;
  const load=async()=>{
   const mine=++seq;let rows;
   try{rows=(await call('/'+(market?'?market='+market:''))).reports||[];}catch(e){if(mine===seq&&e.status!==401&&e.status!==403){host.hidden=false;host.replaceChildren(k.el('p','Signalements indisponibles. '+e.message));}return;}
   if(mine!==seq)return;
   host.hidden=!rows.length;const late=rows.filter(r=>r.late).length;
   host.replaceChildren(k.el('h2','Signalements ('+rows.length+')'+(late?' · '+late+' en retard':'')),...rows.map(line));
  };
  const line=r=>{
   const box=k.el('article'),acts=k.el('div',null,'acts'),err=k.el('p',null,'v44-report-error');box.dataset.report=r.id;err.setAttribute('role','alert');
   const button=(label,main,act)=>{const b=k.el('button',label,main?'main':null);b.type='button';b.addEventListener('click',async()=>{b.disabled=true;err.textContent='';try{await act();}catch(e){err.textContent=e.message;}b.disabled=false;});acts.append(b);};
   const post=(gesture,body)=>call('/'+r.id+'/'+gesture,body||{});
   const go=async channel=>{const out=await post('contact',{channel});open(out.url);await load();};
   box.append(k.el('strong',r.label+' · '+r.reference+(r.urgent?' · Urgent':'')));
   if(r.description)box.append(k.el('p',r.description));
   if(r.type==='client_absent')box.append(k.el('p',readyText(r.ready_message),r.ready_message?.state==='failed'?'late':null));
   box.append(k.el('p',situation(r),r.late?'late':null),k.el('small',[r.relais_name,'signalé '+since(r.created_at)+(r.reporter_name?' par '+r.reporter_name:'')].filter(Boolean).join(' · ')));
   if(r.can.contact){button('WhatsApp',true,()=>go('whatsapp'));button('Appeler',false,()=>go('call'));}
   if(r.can.take)button('Je m’en occupe',!r.taken_by_name,async()=>{await post('take');await load();});
   if(r.can.resolve)button('C’est réglé',!!r.taken_by_name,()=>{const note=k.area('Comment le problème a-t-il été réglé ?');k.ask('C’est réglé · '+r.reference,[note.node],'Clore le signalement',async()=>{await post('resolve',{note:note.input.value});await load();});});
   if(r.can.assign)button('Confier à…',false,()=>{const to=k.select('À qui ?',HANDLERS.filter(([h])=>h!==r.handler));k.ask('Confier · '+r.reference,[to.node],'Confier',async()=>{await post('assign',{handler:to.input.value});await load();});});
   if(acts.childElementCount)box.append(acts);box.append(err);return box;
  };
  return {load,ready:load()};
 }
 /** Signaler depuis une commande. « Client pas encore venu » n'est proposé que si la commande l'attend. */
 function report({order,doc=root.document,fetch:fetchFn=root.fetch.bind(root),done=()=>{}}){
  const k=kit(doc),what=k.select('Que se passe-t-il ?',TYPES.filter(([t])=>t!=='client_absent'||order.status==='available')),text=k.area('Expliquez en quelques mots'),urgent=k.el('label','','check'),box=k.el('input');
  box.type='checkbox';urgent.append(box,k.el('span','C’est urgent'));
  const sync=()=>{urgent.hidden=what.input.value==='client_absent';};what.input.addEventListener('change',sync);sync();
  return k.ask('Signaler · '+order.reference,[what.node,text.node,urgent],'Envoyer',async()=>{await api(fetchFn)('/',{order_id:order.id,type:what.input.value,description:text.input.value,urgent:!urgent.hidden&&box.checked});await done();});
 }
 const out={mount,report,situation,since,readyText};
 if(typeof module!=='undefined'&&module.exports)module.exports=out;else root.V44OrderReports=out;
})(typeof window!=='undefined'?window:globalThis);
