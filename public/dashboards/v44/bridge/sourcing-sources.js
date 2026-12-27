(function(root){
 'use strict';
 // Écran Sources : gestes historiques rebranchés sur les routes Sourcing existantes. Aucune décision d'état ici, le serveur tranche.
 const API='/api/admin/workspaces/sourcing';
 const STATES={active:'Active',ready:'Prête',to_certify:'À certifier',connection_to_test:'Connexion à tester',to_configure:'À configurer',blocked:'Bloquée',error:'Dernier passage en erreur',archived:'Archivée'};
 const RUNS={complete:'Terminé',partial:'Partiel',failed:'En échec',running:'En cours'};
 const REASONS={'Runtime autopilot désactivé':'L’alimentation automatique est désactivée sur ce serveur'};
 const CONFIRM={
  activate:n=>'Activer l’alimentation automatique de '+n+' ?\n\nUn vrai passage fournisseur part immédiatement, puis les suivants partiront seuls.',
  deactivate:n=>'Arrêter l’alimentation automatique de '+n+' ?',
  prepare:n=>'Préparer et certifier '+n+' ?\n\nUn premier import réel sert de preuve. L’alimentation automatique reste sur OFF.',
  'import-now':n=>'Importer maintenant depuis '+n+' ?\n\nUn seul passage réel, sans activer l’alimentation automatique.',
  'test-connection':n=>'Tester la connexion avec '+n+' ?\n\nLe fournisseur est appelé une fois, sans import.',
  archive:n=>'Archiver '+n+' ? L’historique est conservé et la source reste restaurable.',
 };
 // Gestes proposés selon les faits du serveur : connexion, certification, automatique et passage restent distincts.
 function actionsFor(s){
  if(s.archived)return {toggle:null,buttons:['restore']};
  const buttons=[];
  if(s.connector_ready!==false&&s.credential_status!=='missing')buttons.push('test-connection');
  if(s.state==='to_certify')buttons.push('prepare');
  if(s.autopilot_ready===true&&!s.autopilot_enabled)buttons.push('import-now');
  const on=s.autopilot_enabled===true;
  return {toggle:{on,enabled:on||s.autopilot_ready===true,
   reason:on||s.autopilot_ready===true?null:REASONS[s.hard_blockers?.[0]]||s.hard_blockers?.[0]||(s.production_runtime_certified===true?(s.blocker||'Source non prête'):'Certifiez d’abord la source')},buttons};
 }
 const visibleSources=(rows,{recipe=false,archived=false}={})=>rows.filter(s=>(recipe||s.recipe!==true)&&(archived||s.archived!==true));
 const LABEL={'test-connection':'Tester la connexion',prepare:'Préparer et certifier','import-now':'Importer maintenant',archive:'Archiver',restore:'Restaurer'};
 const DONE={activate:'Alimentation automatique activée, passage lancé.',deactivate:'Alimentation automatique arrêtée.',prepare:'Source certifiée. Alimentation automatique toujours sur OFF.','import-now':'Passage enregistré.',archive:'Source archivée.',restore:'Source restaurée, alimentation automatique sur OFF.'};
 async function mount(host,{request,role=null,canWrite=false,isAdmin=false,win=root}={}){
  const doc=host.ownerDocument;
  const el=(tag,text,parent,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;if(parent)parent.append(n);return n;};
  const btn=(text,parent,fn,cls='sl-btn')=>{const n=el('button',text,parent,cls);n.type='button';n.addEventListener('click',fn);return n;};
  const view={recipe:false,archived:false};let sources=[],busy=false;
  host.replaceChildren();
  const bar=el('div',null,host,'sl-row sl-wrap'),count=el('p',null,bar,'muted');el('div',null,bar,'grow');
  const status=el('p','Chargement des sources…',host);status.setAttribute('role','status');
  const adder=el('div',null,host),filters=el('div',null,host,'sl-row sl-wrap'),grid=el('div',null,host,'sl-source-grid');
  const check=(text,key)=>{const l=el('label',null,filters,'v44-source-filter'),i=el('input',null,l);i.type='checkbox';el('span',text,l);i.addEventListener('change',()=>{view[key]=i.checked;draw();});};
  if(isAdmin)check('Afficher les données de recette','recipe');
  check('Afficher les sources archivées','archived');
  async function read(){
   const res=await request(API+'/import-cockpit',{headers:{Accept:'application/json'}});
   if(!res.ok)throw Error('Sources indisponibles ou accès refusé.');
   const rows=(await res.json())?.source_controls;
   if(!Array.isArray(rows)||rows.some(s=>typeof s?.source_ref!=='string'||!s.source_ref.trim()))throw Error('Projection des sources invalide.');
   sources=rows;draw();
  }
  async function act(method,path,body,done,confirmText){
   if(busy||(confirmText&&!win.confirm(confirmText)))return false;
   busy=true;host.setAttribute('aria-busy','true');host.querySelectorAll('button').forEach(b=>{b.disabled=true;});status.textContent='Geste en cours…';let message,ok=false;
   try{
    const res=await request(API+path,{method,headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body||{})});
    const data=await res.json().catch(()=>null);
    if(!res.ok)throw Error(data?.error||'Geste refusé ('+res.status+').');
    ok=true;message=typeof done==='function'?done(data?.result||{}):done;
   }catch(e){message=e.message;}
   busy=false;host.removeAttribute('aria-busy');
   if(!host.isConnected)return ok;
   try{await read();}catch(e){message+=' '+e.message;draw();}
   status.textContent=message;return ok;
  }
  const path=s=>'/sources/'+encodeURIComponent(s.source_ref);
  function manage(s,card){
   const d=el('details',null,card);el('summary','Gérer la source',d);
   const form=el('form',null,d,'v44-qualification-form'),l=el('label',null,form,'v44-qualification-field');el('span','Nom affiché',l);
   const name=el('input',null,l);name.value=s.display_name||'';name.maxLength=120;
   el('button','Enregistrer le nom',form,'sl-btn').type='submit';
   form.addEventListener('submit',ev=>{ev.preventDefault();void act('PATCH',path(s),{label:name.value},'Nom enregistré.');});
   const fields=s.auth?.fields||[];
   if(isAdmin&&fields.length){
    const cred=el('form',null,d,'v44-qualification-form');el('p',s.credential_in_vault?'Remplacer les identifiants du coffre.':'Enregistrer les identifiants dans le coffre.',cred);
    const inputs=fields.map(f=>{const x=el('label',null,cred,'v44-qualification-field');el('span',f.label,x);const i=el('input',null,x);i.type=f.secret?'password':'text';i.autocomplete='off';i.required=true;return [f.key,i];});
    el('button',s.credential_in_vault?'Remplacer les identifiants':'Enregistrer les identifiants',cred,'sl-btn').type='submit';
    cred.addEventListener('submit',ev=>{ev.preventDefault();const credentials=Object.fromEntries(inputs.map(([k,i])=>[k,i.value]));inputs.forEach(([,i])=>{i.value='';});
     void act('POST',path(s)+'/credentials'+(s.credential_in_vault?'/rotate':''),{credentials},'Identifiants enregistrés. Testez maintenant la connexion.');});
   }
   if(!s.autopilot_enabled)btn(LABEL.archive,d,()=>void act('POST',path(s)+'/archive',null,DONE.archive,CONFIRM.archive(s.label)));
   else el('p','Arrêtez l’alimentation automatique avant d’archiver.',d,'muted');
  }
  function draw(){
   const rows=visibleSources(sources,view),live=rows.filter(s=>!s.archived),masked=sources.filter(s=>s.recipe===true).length;
   count.textContent=live.length+(live.length>1?' sources configurées · ':' source configurée · ')+live.filter(s=>s.autopilot_enabled).length+' en automatique'+(isAdmin&&masked&&!view.recipe?' · '+masked+' de recette masquée(s)':'');
   status.textContent=rows.length?'':'Aucune source configurée. Ajoutez un fournisseur connecté.';
   grid.replaceChildren(...rows.map(s=>{
    const card=doc.createElement('section');card.className='panel sl-source';card.dataset.sourceRef=s.source_ref;
    const head=el('div',null,card,'sl-row');el('h2',s.label||s.source_ref,head);el('div',null,head,'grow');if(s.recipe)el('span','Recette',head,'sl-tag');el('span',STATES[s.state]||'État non reconnu',head,'sl-tag'+(s.state==='active'?' ok':''));
    const {toggle,buttons}=actionsFor(s);
    if(toggle){
     const line=el('div',null,card,'sl-row sl-source-switch');el('b','Alimentation automatique',line);el('div',null,line,'grow');
     const sw=btn(toggle.on?'ON':'OFF',line,()=>void act('POST',path(s)+(toggle.on?'/deactivate':'/activate'),null,toggle.on?DONE.deactivate:DONE.activate,(toggle.on?CONFIRM.deactivate:CONFIRM.activate)(s.label)),'v44-source-toggle');
     sw.setAttribute('role','switch');sw.setAttribute('aria-checked',String(toggle.on));sw.setAttribute('aria-label','Alimentation automatique de '+s.label);sw.disabled=!canWrite||!toggle.enabled;
     if(toggle.reason)el('p',toggle.reason,card,'muted');
    }
    const dl=el('dl',null,card,'v44-source-facts'),fact=(k,v)=>{const w=el('div',null,dl);el('dt',k,w);el('dd',v,w);};
    fact('Connexion',s.connection?.verified===true?'Vérifiée':s.connection?.test_status==='failed'?'En échec':'À tester');
    fact('Certification',s.production_runtime_certified===true?'Certifiée':'À certifier');
    fact('Dernier passage',s.last_capture_at?new Date(s.last_capture_at).toLocaleString('fr-FR',{dateStyle:'short',timeStyle:'short'})+' · '+(RUNS[s.last_capture_status]||s.last_capture_status||'État inconnu'):'Aucun');
    if(canWrite){const row=el('div',null,card,'sl-row sl-wrap');for(const key of buttons)btn(LABEL[key],row,()=>void act('POST',path(s)+'/'+key,null,key==='test-connection'?r=>r.ok?'Connexion vérifiée.':(r.message||'La connexion a échoué.'):DONE[key],CONFIRM[key]?.(s.label)),key==='prepare'?'primary':'sl-btn');if(!s.archived)manage(s,card);}
    return card;
   }));
  }
  async function add(){
   adder.replaceChildren();const panel=el('section',null,adder,'panel');el('h2','Ajouter une source',panel);const note=el('p','Lecture des connecteurs…',panel);
   try{
    const res=await request(API+'/sources/catalog',{headers:{Accept:'application/json'}});if(!res.ok)throw Error();
    const rows=(await res.json()).connectors||[];note.textContent='La source est créée sur OFF : ni import ni certification.';
    for(const c of rows){const line=el('div',null,panel,'sl-row sl-wrap');el('b',c.label||c.name,line);el('div',null,line,'grow');
     if(c.connection_mode==='oauth'&&/^\/[^/]/.test(c.connect_path||'')){const link=el('a','Connecter le compte',line);link.href=c.connect_path;link.target='_blank';link.rel='noopener';}
     if(c.can_create)btn('Ajouter',line,async()=>{if(await act('POST','/sources',{adapter:c.adapter},'Source ajoutée. Configurez puis testez la connexion.'))adder.replaceChildren();},'primary');
     else el('span',c.existing_archived?'Archivée : restaurez-la':c.existing_source_ref?'Déjà ajoutée':(c.reason||'Connecteur non disponible'),line,'muted');}
   }catch{note.textContent='Liste des connecteurs indisponible.';}
   btn('Fermer',panel,()=>adder.replaceChildren());
  }
  if(canWrite)btn('+ Ajouter une source',bar,()=>void add(),'primary');
  try{await read();}catch(e){status.textContent=e.message;}
 }
 const api={actionsFor,visibleSources,mount,CONFIRM};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44SourcingSources=api;
})(typeof window!=='undefined'?window:globalThis);
