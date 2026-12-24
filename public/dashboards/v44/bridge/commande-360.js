(function(){
'use strict';
// Entrée de la recette guidée : choix, reprise et action courante. Aucune écriture serveur ; les étapes avancent sur la relecture du dossier réel.
const J=window.V44GuidedJourney,$=id=>document.getElementById(id),fetcher=window.fetch.bind(window);
let caps=null,box=null,state=null,view=null,circuit='hub',busy=false,run=0;
const el=(tag,text,parent,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent?.append(n);return n;};
const button=(text,parent,cls,fn)=>{const b=el('button',text,parent,cls);b.type='button';b.addEventListener('click',fn);return b;};
const fail=e=>{$('error').textContent=e?e.message||String(e):'';};
const show=id=>{for(const x of ['home','run'])$(x).hidden=x!==id;};
function save(){if(!box.write(state))fail('Ce navigateur ne garde pas votre parcours : notez la référence de la commande.');}
function pick(value){circuit=value;document.querySelectorAll('[data-circuit]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.circuit===value)));}
function home(){
 run++;show('home');const kept=box.read(caps);$('resume').hidden=!kept;$('start').classList.toggle('primary',!kept);
 if(kept){$('resume').textContent='Reprendre · '+kept.market+' · '+J.CIRCUITS[kept.circuit]+(kept.reference?' · '+kept.reference:'');$('market').value=kept.market;pick(kept.circuit);$('start').textContent='Démarrer une nouvelle recette';}
 else $('start').textContent='Démarrer la recette';
}
/** Démarrer mène au premier écran utile ; la boutique, elle, s'ouvre à côté pour garder la référence à portée. */
async function begin(next,direct){
 state={...next,paused:false,small:false};save();show('run');await refresh(false);
 const c=view?.current,url=c&&J.urlOf(c,state,caps);
 if(direct&&url&&c.page!=='boutique')location.assign(url);
}
async function refresh(manual){
 if(busy)return;busy=true;fail('');const mine=++run,before=view?.current?.id;draw('Lecture en cours…');
 try{const got=await J.load(fetcher,state,caps);if(mine!==run)return;view=got;const c=view.current;
  busy=false;draw(!manual?'':c?.id===before?(c?.state==='UNSEEN'?J.UNSEEN:'Pas encore constaté par Komerce.'):'');
 }catch(e){if(mine===run){busy=false;fail(e);draw('');}}finally{busy=false;}
}
async function recent(){
 try{const r=await J.json(fetcher,'/api/admin/dashboard/orders/market/'+encodeURIComponent($('market').value||state?.market)+'?view=records&queue=all&page=1&search=');
  $('recent').replaceChildren(...(r.orders||[]).map(o=>String(o.reference||'')).filter(x=>J.REF.test(x)).slice(0,20).map(x=>new Option(x,x)));}catch{/* La saisie reste possible sans suggestions. */}
}
function attach(value,market){const ref=String(value||'').trim().toUpperCase();if(!J.REF.test(ref)||!ref.startsWith(market+'-'))throw Error('Indiquez une référence du marché '+market+', par exemple '+market+'-….');return ref;}
function draw(message){
 const card=$('current');card.replaceChildren();if(!state)return;
 $('context').textContent=state.market+' · '+J.CIRCUITS[state.circuit]+(state.reference?' · '+state.reference:'');
 const total=view?.total||1,done=view?.done||0;$('progress').setAttribute('aria-valuemax',total);$('progress').setAttribute('aria-valuenow',done);$('progress').firstElementChild.style.width=100*done/total+'%';
 const list=$('steps');list.replaceChildren();
 const told=J.story(view,state.circuit),log=$('story');log.replaceChildren();$('storyBox').hidden=!told.length;
 for(const x of told){const li=el('li',null,log),step=view.steps.find(s=>s.id===x.id);el('small',J.clock(x.at)+' · '+x.actor,li);el('b',x.title,li);el('span',x.fact+' '+x.next,li);if(J.GESTES[x.id])button('Voir le geste',li,'link',()=>J.showGesture(step));}
 for(const s of view?.steps||[]){const li=el('li',null,list);li.dataset.state=s.state;if(s===view.current)li.setAttribute('aria-current','step');el('b',s.title,li);el('span',J.LABEL[s.state],li);}
 if(!view){el('p',message||'',card).setAttribute('role','status');if(!busy)button('Réessayer',card,'',()=>refresh(false));return;}
 const c=view.current,note=()=>{const n=el('p',message,card,'muted');n.setAttribute('role','status');n.style.marginTop='14px';};
 if(view.closed){el('h2','Commande annulée ou remboursée',card);el('p','Le parcours s’arrête ici. Démarrez une nouvelle recette.',card);return;}
 if(!c){el('h2','La commande est remise',card);el('p','Chaque étape a été relue dans la commande réelle. Il reste à vérifier que le SAV propose bien les articles, sans créer de demande.',card);
  const a=el('div',null,card,'actions'),sav=J.urlOf({page:'relay'},state,caps);if(sav){const l=el('a','Ouvrir le relais',a,'button');l.href=sav;}button('Nouvelle recette',a,'primary',()=>{$('start').focus();home();});return;}
 el('div','Étape '+(view.steps.indexOf(c)+1)+' sur '+view.total+' · '+c.actor,card,'muted');const h=el('h2',c.title,card);h.tabIndex=-1;const turn=J.mine(c,caps,state.market,view.facts)||c.id==='boutique'&&J.LEADS.includes(caps.role);el('p',turn?c.todo:'Cette étape revient à : '+c.actor+'. Vous pourrez continuer dès qu’elle sera constatée.',card);
 const now=el('div',null,card,'now');el('p',c.state==='UNSEEN'?J.UNSEEN:'Constat : '+(c.now?.(view.facts)||'pas encore constaté.'),now);
 if(turn){const list=el('ol',null,card,'how');for(const line of J.howOf(c,caps))el('li',line,list);}
 const actions=el('div',null,card,'actions'),url=J.urlOf(c,state,caps),shop=c.page==='boutique';
 if(url){const open=el('a',shop?'Ouvrir la boutique':turn?'Ouvrir l’écran':'Voir l’écran',actions,turn||shop?'button primary':'button');open.href=url;if(shop){open.target='_blank';open.rel='noopener';}}
 else if(turn)el('p','Votre compte n’ouvre pas cet écran.',card);
 if(c.id==='boutique'){
  const form=el('form',null,card),label=el('label','Référence de la commande',form,'field'),input=el('input',null,label);input.id='orderRef';input.setAttribute('list','recent');input.maxLength=80;input.autocomplete='off';input.placeholder=state.market+'-…';form.style.marginTop='18px';
  const ok=el('button','Associer cette commande',form);ok.type='submit';ok.style.marginTop='10px';ok.disabled=busy;void recent();
  form.addEventListener('submit',async e=>{e.preventDefault();let ref;try{ref=attach(input.value,state.market);}catch(x){fail(x);return;}
   const kept=state.reference;state.reference=ref;await refresh(true);if(view.facts.reference===ref)save();else{state.reference=kept;}});
 }else{const ok=button('Vérifier et poursuivre',actions,'',()=>refresh(true));ok.disabled=busy;}
 if(!turn&&J.GESTES[c.id])button('Voir le geste',actions,'primary',()=>J.showGesture(c));
 if(view.parallel){const p=el('p','En parallèle : ',card,'muted');p.style.marginTop='14px';const u=J.urlOf(view.parallel,state,caps),t=view.parallel.title+' ('+view.parallel.actor+')';if(u){const a=el('a',t,p);a.href=u;}else p.append(t);}
 note();const why=el('details',null,card);el('summary','Résultat attendu',why);el('p',c.expect,why);
}
$('retry').addEventListener('click',init);
document.querySelectorAll('[data-circuit]').forEach(b=>b.addEventListener('click',()=>pick(b.dataset.circuit)));
$('start').addEventListener('click',()=>{view=null;void begin({market:$('market').value,circuit,reference:''},true);});
$('resume').addEventListener('click',()=>{const kept=box.read(caps);if(kept){view=null;void begin(kept,false);}});
$('follow').addEventListener('click',()=>{try{const market=$('market').value;view=null;void begin({market,circuit,reference:attach($('existing').value,market)},false);}catch(e){fail(e);}});
$('quit').addEventListener('click',()=>{state.paused=true;save();fail('');home();});
$('market').addEventListener('change',()=>void recent());
async function init(){
 fail('');$('retry').hidden=true;
 try{caps=await J.json(fetcher,'/api/market-delegation/session/capabilities');const codes=J.markets(caps);
  if(!codes.length)throw Error('Aucun marché ouvert à la recette guidée avec votre compte.');
  // Un agent suit une commande qu'on lui confie ; il ne démarre pas de recette de marché.
  const agent=J.AGENTS.includes(caps.role);for(const x of ['start','circuits'])$(x).hidden=agent;if(agent)$('followBox').open=true;
  const query=new URLSearchParams(location.search),asked=query.get('market');if(asked&&!codes.includes(asked))throw Error('Ce marché n’est pas ouvert à votre compte.');
  box=J.store(await J.owner(fetcher),window.localStorage);$('existing').setAttribute('list','recent');
  $('market').replaceChildren(...codes.map(m=>new Option(({KM:'Comores',CM:'Cameroun',CG:'Congo'}[m]||m)+' · '+m,m)));if(asked)$('market').value=asked;pick('hub');home();void recent();
  if(asked)$('returnPost').href='/admin#page=pilot&market='+encodeURIComponent(asked);
  const kept=box.read(caps);if(query.get('reprendre')==='1'&&kept)await begin(kept,false);
 }catch(e){fail(e);$('retry').hidden=false;}
}
void init();
})();
