(function(){
'use strict';
// Visite guidée : parcourir les étapes en images, faire une vraie commande ou en suivre une. Aucune écriture serveur ; les étapes avancent sur la relecture du dossier réel.
const J=window.V44GuidedJourney,R=window.V44ManagerRecipe,$=id=>document.getElementById(id),fetcher=window.fetch.bind(window);
const PAYS={KM:'Comores',CM:'Cameroun',CG:'Congo'},LANES={pre:'La commande',local:'Stock local',import:'Import par le Hub',end:'La remise'};
// shown : étape affichée ; null = étape en cours. touring : visite en images, sans commande.
let only=false,caps=null,who='',box=null,state=null,view=null,market='',circuit='hub',busy=false,run=0,shown=null,touring=false;
const el=(tag,text,parent,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent?.append(n);return n;};
const button=(text,parent,cls,fn)=>{const b=el('button',text,parent,cls);b.type='button';b.addEventListener('click',fn);return b;};
const fail=e=>{$('error').textContent=e?e.message||String(e):'';};
const show=id=>{for(const x of ['home','run','recipe'])$(x).hidden=x!==id;const own=id==='recipe';$('title').textContent=own?'Ma recette de responsable':'Visite guidée d’une commande';$('lead').textContent=own?'Une mission à la fois, dans vos vrais écrans.':'Du prix à la remise au client : qui fait quoi, sur quel écran.';document.title='Komerce — '+$('title').textContent;};
function save(){if(!box.write(state))fail('Ce navigateur ne garde pas votre parcours : notez la référence de la commande.');}
function pick(value){circuit=value;document.querySelectorAll('[data-circuit]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.circuit===value)));}
/** Recette du responsable : même page, mêmes écrans réels, constats gardés pour cette personne et ce pays. */
function recipe(){run++;fail('');show('recipe');R.mountPage({caps,market,place:PAYS[market]||market,owner:who,json:url=>J.json(fetcher,url),host:$('recipe'),quit:only?()=>location.assign($('returnPost').href):home});}
function country(value){market=value;document.querySelectorAll('[data-market]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.market===value)));}
function home(){
 run++;touring=false;shown=null;show('home');const kept=box.read(caps);$('resume').hidden=!kept;$('start').classList.toggle('primary',!kept);
 if(kept){$('resume').textContent='Reprendre · '+kept.market+' · '+J.CIRCUITS[kept.circuit]+(kept.reference?' · '+kept.reference:'');country(kept.market);pick(kept.circuit);}
 $('start').textContent=kept?'Nouvelle commande':'Démarrer';
}
/** Démarrer mène au premier écran utile ; la boutique, elle, s'ouvre à côté pour garder la référence à portée. */
/** Visite en images : mêmes étapes, aucune commande, aucune lecture. */
function tour(){
 run++;touring=true;fail('');state={market,circuit,reference:''};const steps=J.steps(circuit).map(s=>({...s,state:'TODO'}));
 view={steps,current:null,total:steps.length,done:0,facts:{}};shown=steps[0].id;show('run');draw('');$('title').scrollIntoView();
}
async function begin(next,direct){
 touring=false;shown=null;state={...next,paused:false,small:false};save();show('run');await refresh(false);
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
 try{const r=await J.json(fetcher,'/api/admin/dashboard/orders/market/'+encodeURIComponent(market||state?.market)+'?view=records&queue=all&page=1&search=');
  $('recent').replaceChildren(...(r.orders||[]).map(o=>String(o.reference||'')).filter(x=>J.REF.test(x)).slice(0,20).map(x=>new Option(x,x)));}catch{/* La saisie reste possible sans suggestions. */}
}
function attach(value,market){const ref=String(value||'').trim().toUpperCase();if(!J.REF.test(ref)||!ref.startsWith(market+'-'))throw Error('Indiquez une référence de ce pays, par exemple '+market+'-….');return ref;}
/** Gestes d'une étape, en images réelles. */
function pictures(step,parent){
 const shots=J.GESTES[step.id];if(!shots?.length)return;const list=el('ol',null,parent,'shots');
 for(const [file,caption] of shots){const li=el('li',null,list);el('strong',caption,li);const open=el('a',null,li),img=el('img',null,open);open.href=img.src=J.SHOTS+file+'.webp';open.target='_blank';open.rel='noopener';img.alt=caption;img.loading='lazy';img.width=1440;img.height=900;}
}
function drawSteps(focus){
 const nav=$('steps');nav.replaceChildren();let lane='';
 view.steps.forEach((s,i)=>{if(s.lane!==lane){lane=s.lane;el('h3',LANES[lane],nav);}
  const b=button(null,nav,'',()=>{shown=s.id;draw('');$('current').querySelector('h2')?.focus({preventScroll:true});if(matchMedia('(max-width:899px)').matches)$('current').scrollIntoView();});b.dataset.state=s.state;if(s===view.current)b.dataset.now='';if(s===focus)b.setAttribute('aria-current','step');
  el('i',['DONE','PASSED'].includes(s.state)?'✓':String(i+1),b);const t=el('span',s.title,b);el('small',s.actor+(touring?'':' · '+(s===view.current?'En cours':J.LABEL[s.state])),t);});
}
function heading(card,step){el('div','Étape '+(view.steps.indexOf(step)+1)+' sur '+view.total+' · '+step.actor,card,'muted');el('h2',step.title,card).tabIndex=-1;}
/** Étape consultée : ce qui s'y fait et à quoi elle aboutit, sans action réelle. */
function drawLook(card,step){
 const steps=view.steps,at=steps.indexOf(step),go=n=>()=>{shown=steps[n].id;draw('');$('current').scrollIntoView({block:'start'});};
 heading(card,step);const list=el('ol',null,card,'how');for(const line of step.how)el('li',line,list);
 el('p','Résultat : '+step.expect,el('div',null,card,'now'));
 const actions=el('div',null,card,'actions');if(at>0)button('Précédent',actions,'',go(at-1));if(at<steps.length-1)button('Suivant',actions,'primary',go(at+1));else if(touring)button('Terminer la visite',actions,'primary',home);
 if(!touring&&view.current)button('Revenir à l’étape en cours',actions,'',()=>{shown=null;draw('');});
 pictures(step,card);
}
function draw(message){
 const card=$('current');card.replaceChildren();if(!state)return;
 $('context').textContent=(PAYS[state.market]||state.market)+' · '+J.CIRCUITS[state.circuit]+(state.reference?' · '+state.reference:'');
 const total=view?.total||1,look=view?.steps.find(s=>s.id===shown)||null,done=touring?view.steps.indexOf(look)+1:view?.done||0;$('progress').setAttribute('aria-valuemax',total);$('progress').setAttribute('aria-valuenow',done);$('progress').firstElementChild.style.width=100*done/total+'%';
 const told=touring?[]:J.story(view,state.circuit),log=$('story');log.replaceChildren();$('storyBox').hidden=!told.length;$('steps').hidden=!view;
 for(const x of told){const row=el('tr',null,log);for(const text of [J.clock(x.at),x.actor,x.title,x.fact+' '+x.next])el('td',text,row);}
 if(!view){el('p',message||'',card).setAttribute('role','status');if(!busy)button('Réessayer',card,'',()=>refresh(false));return;}
 const c=view.current;drawSteps(look||c);
 if(look&&look!==c){drawLook(card,look);return;}
 if(view.closed){el('h2','Commande annulée ou remboursée',card);el('p','Le parcours s’arrête ici.',card);return;}
 if(!c){el('h2','La commande est remise',card);el('p','Chaque étape a été relue dans la commande réelle. Il reste à vérifier que le SAV propose bien les articles, sans créer de demande.',card);
  const a=el('div',null,card,'actions'),sav=J.urlOf({page:'relay'},state,caps);if(sav){const l=el('a','Ouvrir le relais',a,'button');l.href=sav;}button('Nouvelle commande',a,'primary',()=>{home();$('start').focus();});return;}
 heading(card,c);const turn=J.mine(c,caps,state.market,view.facts)||c.id==='boutique'&&J.LEADS.includes(caps.role);el('p',turn?c.todo:'Cette étape revient à : '+c.actor+'. Vous pourrez continuer dès qu’elle sera constatée.',card);
 if(turn){const list=el('ol',null,card,'how');for(const line of J.howOf(c,caps))el('li',line,list);}
 const now=el('div',null,card,'now');el('p',c.state==='UNSEEN'?J.UNSEEN:'Constat : '+(c.now?.(view.facts)||'pas encore constaté.'),now);el('p','Résultat attendu : '+c.expect,now);
 const actions=el('div',null,card,'actions'),url=J.urlOf(c,state,caps),shop=c.page==='boutique';
 if(url){const open=el('a',shop?'Ouvrir la boutique':turn?'Ouvrir l’écran':'Voir l’écran',actions,turn||shop?'button primary':'button');open.href=url;if(shop){open.target='_blank';open.rel='noopener';}}
 else if(turn)el('p','Votre compte n’ouvre pas cet écran.',card);
 if(c.id==='boutique'){
  const form=el('form',null,card,'line'),label=el('label','Référence de la commande',form,'field'),input=el('input',null,label);input.id='orderRef';input.setAttribute('list','recent');input.maxLength=80;input.autocomplete='off';input.placeholder=state.market+'-…';form.style.marginTop='18px';
  const ok=el('button','Associer cette commande',form);ok.type='submit';ok.disabled=busy;void recent();
  form.addEventListener('submit',async e=>{e.preventDefault();let ref;try{ref=attach(input.value,state.market);}catch(x){fail(x);return;}
   const kept=state.reference;state.reference=ref;await refresh(true);if(view.facts.reference===ref)save();else{state.reference=kept;}});
 }else{const ok=button('Vérifier et poursuivre',actions,'',()=>refresh(true));ok.disabled=busy;}
 if(view.parallel){const p=el('p','En parallèle : ',card,'muted');p.style.marginTop='14px';const u=J.urlOf(view.parallel,state,caps),t=view.parallel.title+' ('+view.parallel.actor+')';if(u){const a=el('a',t,p);a.href=u;}else p.append(t);}
 const n=el('p',message,card,'muted');n.setAttribute('role','status');n.style.margin='12px 0 0';pictures(c,card);
}
$('retry').addEventListener('click',init);
document.querySelectorAll('[data-circuit]').forEach(b=>b.addEventListener('click',()=>pick(b.dataset.circuit)));
$('look').addEventListener('click',tour);$('own').addEventListener('click',recipe);
$('start').addEventListener('click',()=>{view=null;void begin({market,circuit,reference:''},true);});
$('resume').addEventListener('click',()=>{const kept=box.read(caps);if(kept){view=null;void begin(kept,false);}});
$('follow').addEventListener('submit',e=>{e.preventDefault();try{view=null;void begin({market,circuit,reference:attach($('existing').value,market)},false);}catch(e){fail(e);}});
$('quit').addEventListener('click',()=>{if(!touring){state.paused=true;save();}fail('');home();});
async function init(){
 fail('');$('retry').hidden=true;
 try{caps=await J.json(fetcher,'/api/market-delegation/session/capabilities');let codes=J.markets(caps);
  // Responsable réel : sa recette seule ; la commande de recette reste réservée à la direction et aux comptes de recette.
  only=!codes.length&&caps.managerRecipe===true&&caps.role==='market_operator';if(only)codes=J.markets({...caps,guidedRecipe:true});
  if(!codes.length)throw Error('Aucun marché ouvert à la recette guidée avec votre compte.');
  // Un agent suit une commande qu'on lui confie ; il ne démarre pas de recette de marché.
  $('startCard').hidden=J.AGENTS.includes(caps.role);$('ownCard').hidden=!['admin','market_operator'].includes(caps.role);
  const query=new URLSearchParams(location.search),asked=query.get('market');if(asked&&!codes.includes(asked))throw Error('Ce marché n’est pas ouvert à votre compte.');
  who=await J.owner(fetcher);box=J.store(who,window.localStorage);$('existing').setAttribute('list','recent');
  $('market').replaceChildren();for(const m of codes){const b=button(null,$('market'),'',()=>{country(m);void recent();});b.dataset.market=m;const flag=el('img',null,b);flag.src='/dashboards/canonical/assets/flags/'+m+'.svg';flag.alt='';flag.addEventListener('error',()=>flag.remove());b.append(PAYS[m]||m);}
  country(asked||codes[0]);pick('hub');home();void recent();
  if(asked)$('returnPost').href='/admin#page=pilot&market='+encodeURIComponent(asked);
  if(only||query.get('recette')==='1'&&!$('ownCard').hidden){recipe();return;}
  const kept=box.read(caps);if(query.get('reprendre')==='1'&&kept)await begin(kept,false);
 }catch(e){fail(e);$('retry').hidden=false;}
}
void init();
})();
