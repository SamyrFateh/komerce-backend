/**
 * @komerce-arch-lite
 * @role          canonical-client-requests-workspace
 * @domain        dashboard
 * @layer         ui-workspace
 * @owner         public/dashboards/canonical/js/client-requests.js
 * @purpose       Poste agent des demandes clientes (marché) et dossiers partagés avec le Hub.
 * @impact-areas  dashboard, market-delegation, notifications
 */
'use strict';
(function(global){
  const EVENTS={hub_shared:'Partagé avec le Hub',hub_revoked:'Accès Hub révoqué',started:'Prise en charge',closed:'Demande clôturée',reopened:'Demande rouverte',callback:'Rappel effectué',qualified:'Éléments',forwarded:'Fournisseur',supplier_reply:'Réponse notée'};
  const CHANNELS=[['whatsapp','WhatsApp'],['email','E-mail'],['other','Autre canal']];
  const OUTCOMES=[['confirmed','Article confirmé'],['more','Demande une précision'],['unavailable','Ne peut pas confirmer']];
  const CURRENCIES=['USD','EUR','AED','CNY','KMF','XAF'];
  const MAX_PHOTOS=6,MAX=5*1024*1024;
  const doc=()=>global.document;
  function node(tag,text,cls){const n=doc().createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n}
  function button(text,action,primary=false){const b=node('button',text,'kmc-workspace-action'+(primary?'':' is-secondary'));b.type='button';b.addEventListener('click',action);return b}
  function field(label,input){const l=node('label',label,'kmc-cr-field');l.append(input);return l}
  function choice(options,empty){const s=node('select');if(empty){const o=node('option',empty);o.value='';s.append(o)}for(const [v,t] of options){const o=node('option',t);o.value=v;s.append(o)}return s}
  function entry(type,attrs={}){const i=node(type==='area'?'textarea':'input');if(type!=='area')i.type=type;Object.assign(i,attrs);return i}
  async function request(url,method='GET',body){
    const headers={Accept:'application/json'};
    if(body!=null&&!(body instanceof global.FormData)){headers['Content-Type']='application/json';body=JSON.stringify(body)}
    const res=await global.fetch(url,{method,headers,body,credentials:'include',cache:'no-store'});
    const data=await res.json().catch(()=>({}));
    if(!res.ok)throw Object.assign(new Error(data.error||'Demande indisponible.'),{status:res.status});
    return data;
  }
  /** Redresse et allège : le serveur retire l'orientation de la photo. */
  async function preparePhoto(file){
    if(typeof global.createImageBitmap!=='function'){if(file.size>MAX)throw Error('Photo de plus de 5 Mo.');return file}
    let bitmap;try{bitmap=await global.createImageBitmap(file)}catch{throw Error('Photo non lisible : '+file.name)}
    try{const ratio=Math.min(1,2560/Math.max(bitmap.width,bitmap.height)),c=node('canvas');c.width=Math.max(1,Math.round(bitmap.width*ratio));c.height=Math.max(1,Math.round(bitmap.height*ratio));
      const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(bitmap,0,0,c.width,c.height);
      const blob=await new Promise(r=>c.toBlob(r,'image/jpeg',.9));if(!blob||blob.size>MAX)throw Error('Photo trop volumineuse.');return new global.File([blob],'photo.jpg',{type:'image/jpeg'})
    }finally{bitmap.close()}
  }
  function picker(say){
    const box=node('div',null,'kmc-cr-picker'),input=entry('file',{accept:'image/*',multiple:true,hidden:true}),shown=node('div',null,'kmc-cr-photos');let photos=[];
    const add=button('Joindre des photos',()=>input.click());
    const draw=()=>{shown.replaceChildren(...photos.map(p=>{const t=node('span',null,'kmc-cr-photo'),i=node('img');i.src=p.url;i.alt='Photo à joindre';const x=button('×',()=>{global.URL.revokeObjectURL(p.url);photos=photos.filter(o=>o!==p);draw()});x.setAttribute('aria-label','Retirer la photo');t.append(i,x);return t}));add.disabled=photos.length>=MAX_PHOTOS};
    input.addEventListener('change',async()=>{const files=[...input.files];input.value='';say('');for(const f of files){if(photos.length>=MAX_PHOTOS){say('Maximum 6 photos par envoi.');break}try{const file=await preparePhoto(f);photos.push({file,url:global.URL.createObjectURL(file)})}catch(e){say(e.message)}}draw()});
    box.append(add,input,shown);return {box,files:()=>photos.map(p=>p.file),clear:()=>{photos.forEach(p=>global.URL.revokeObjectURL(p.url));photos=[];draw()}}
  }
  function modal(title,content,action,run){
    const d=node('dialog',null,'kmc-cr-dialog'),say=node('p',null,'kmc-workspace-note');say.setAttribute('role','alert');d.setAttribute('aria-label',title);
    const ok=button(action,async()=>{ok.disabled=true;say.textContent='';try{await run();d.close()}catch(e){say.textContent=e.message}finally{ok.disabled=false}},true);
    const foot=node('div',null,'kmc-client-request-actions');foot.append(button('Annuler',()=>d.close()),ok);
    d.append(node('h3',title),...content,say,foot);d.addEventListener('close',()=>d.remove());doc().body.append(d);d.showModal();return {d,say:t=>{say.textContent=t}}
  }
  const enlarge=src=>{const d=node('dialog',null,'kmc-cr-dialog is-photo'),i=node('img');i.src=src;i.alt='Photo agrandie';d.append(i,button('Fermer',()=>d.close()));d.addEventListener('close',()=>d.remove());doc().body.append(d);d.showModal()};
  function photo(src){const b=node('button',null,'kmc-cr-photo'),i=node('img');b.type='button';b.setAttribute('aria-label','Agrandir la photo');i.src=src;i.alt='Photo jointe';i.loading='lazy';b.append(i);b.addEventListener('click',()=>enlarge(src));return b}
  const PROPOSAL={sent:'Proposition envoyée',accepted:'Acceptée par le client',declined:'Refusée par le client',expired:'Proposition expirée',withdrawn:'Proposition retirée'};
  const price=(v,c)=>Number(v).toLocaleString('fr-FR')+' '+c;
  function stage(r){
    if(r.status==='closed')return 'Clôturée';
    const proposed=r.commercial?r.commercial.proposal?.status:r.proposal_status;
    if(proposed&&proposed!=='withdrawn')return PROPOSAL[proposed];
    if(r.qualification==='more')return 'Complément attendu';
    const outcome=r.consultation?r.consultation.outcome:r.outcome;
    if(outcome==='confirmed')return 'Article confirmé';
    if(r.handling==='supplier')return outcome==='unavailable'?'Fournisseur sans solution':'En attente du fournisseur';
    return r.status==='new'?'À traiter':'En cours';
  }
  const day=v=>new Date(v).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  async function mount({root,marketCode=null,hub=false}={}){
    if(!root||(!hub&&!marketCode))return;
    const base=hub?'/api/hub/client-requests':'/api/markets/'+encodeURIComponent(marketCode)+'/client-requests';
    const detailPath=ref=>base+'/'+encodeURIComponent(ref);
    const section=node('section',null,'kmc-section kmc-client-requests');
    section.dataset.clientRequests=hub?'hub':'market';
    let selected=null,generation=0,busy=false,timer=null,rows=[],oldest=null,filter='all';
    const head=node('div',null,'kmc-cr-head'),board=node('div',null,'kmc-cr-board'),side=node('div',null,'kmc-cr-side');
    const list=node('div',null,'kmc-client-requests-list'),detail=node('div',null,'kmc-client-requests-detail');
    const note=node('p',null,'kmc-workspace-note');note.setAttribute('role','status');
    head.append(node('h2',hub?'Demandes partagées avec le Hub':'Demandes clientes'),button('Actualiser',()=>loadList()));
    const search=entry('search',{placeholder:'Rechercher une demande'});search.setAttribute('aria-label','Rechercher une demande');search.addEventListener('input',drawList);
    const filters=node('div',null,'kmc-cr-filters');
    for(const [key,label] of [['all','Toutes'],['new','À traiter'],['in_progress','En cours']]){const b=button(label,()=>{filter=key;for(const x of filters.children)x.setAttribute('aria-pressed',String(x===b));drawList()});b.setAttribute('aria-pressed',String(key==='all'));filters.append(b)}
    side.append(search,filters,list);detail.append(node('p','Choisissez une demande.','kmc-workspace-empty'));board.append(side,detail);section.append(head,board,note);
    const clearDetail=()=>{generation++;selected=null;detail.replaceChildren();if(timer)clearInterval(timer);timer=null};
    const alive=g=>root.isConnected&&generation===g;
    function drawList(){
      const term=search.value.trim().toLowerCase();list.replaceChildren();
      const shown=rows.filter(r=>(filter==='all'||r.status===filter)&&(r.reference+' '+(r.preview||'')).toLowerCase().includes(term));
      if(!shown.length)list.append(node('p',hub?'Aucune demande partagée.':rows.length?'Aucune demande ne correspond.':'Aucune demande cliente.'));
      for(const r of shown){const b=node('button',null,'kmc-cr-row');b.type='button';b.dataset.requestRef=r.reference;b.setAttribute('aria-current',String(r.reference===selected));
        b.append(node('strong',r.preview||'Demande en photo'),node('small',r.reference.slice(0,10)+' · '+day(r.created_at)),node('span',stage(r),'kmc-cr-state'));b.addEventListener('click',()=>open(r.reference));list.append(b)}
      if(rows.length&&rows.length%50===0)list.append(button('Demandes précédentes',()=>loadList(true)));
    }
    async function loadList(append=false){
      try{
        const data=await request(base+(append&&oldest?'?before='+encodeURIComponent(oldest):''));
        if(!root.isConnected)return;
        if(!section.isConnected)root.append(section);
        rows=append?rows.concat(data.requests||[]):data.requests||[];oldest=rows.at(-1)?.reference||null;drawList();note.textContent='';
      }catch(err){if(!root.isConnected)return;if(err.status===403){clearDetail();section.remove();return}if(!section.isConnected)root.append(section);note.textContent=err.message}
    }
    function renderMessages(log,ref,messages,channel,prepend=false){
      const fragment=doc().createDocumentFragment();
      for(const m of messages){
        // Les étapes internes se lisent dans le fil ; les notes internes restent dans leur onglet.
        const step=!hub&&channel==='client'&&m.event_type!=='message';
        if(m.visibility!==channel&&!step)continue;
        const row=node('article',null,'kmc-client-request-message'+(m.event_type!=='message'?' is-event':m.author_side==='staff'?' is-staff':''));
        row.dataset.messageId=m.id;
        row.append(node('small',(m.event_type!=='message'?'Interne · '+(EVENTS[m.event_type]||'Événement'):m.author_side==='client'?'Client':'Komerce')+' · '+day(m.created_at)));
        if(m.body)row.append(node('p',m.body));
        if(m.attachments?.length){const g=node('div',null,'kmc-cr-photos');for(const a of m.attachments)g.append(photo(detailPath(ref)+'/attachments/'+encodeURIComponent(a.id)));row.append(g)}
        fragment.append(row);
      }
      if(prepend)log.prepend(fragment);else{log.replaceChildren(fragment);log.scrollTop=log.scrollHeight}
    }
    async function open(ref){
      clearDetail();selected=ref;drawList();const g=generation;
      const title=node('h3'),status=node('span',null,'kmc-cr-state'),actions=node('div',null,'kmc-client-request-actions'),gate=node('div',null,'kmc-cr-gate'),tabs=node('div',null,'kmc-cr-filters');
      const top=node('div',null,'kmc-cr-top');top.append(title,status,actions);
      const log=node('div',null,'kmc-client-request-thread');log.setAttribute('role','log');
      const msg=node('p',null,'kmc-workspace-note');msg.setAttribute('role','status');
      const composer=node('form',null,'kmc-client-request-compose'),input=entry('area',{rows:2,maxLength:2000});
      const pick=picker(t=>{msg.textContent=t}),send=node('button','Envoyer','kmc-workspace-action');send.type='submit';composer.append(input,pick.box,send);
      let channel=hub?'internal':'client',data=null,last='',loading=false,older=false,cursor=null;
      const earlier=button('Messages précédents',async()=>{if(!cursor)return;try{const page=await request(detailPath(ref)+'?before='+encodeURIComponent(cursor));if(alive(g)){const more=page.messages||[];cursor=more[0]?.id||null;earlier.hidden=more.length<100;older=true;renderMessages(log,ref,more,channel,true)}}catch(err){msg.textContent=err.message}});
      detail.replaceChildren(top,gate,tabs,earlier,log,composer,msg);
      const act=async(suffix,method,body)=>{data=await request(detailPath(ref)+suffix,method,body);if(alive(g)){paint(true);await loadList()}};
      async function mutate(suffix,method,body){if(busy)return;busy=true;try{await request(detailPath(ref)+suffix,method,body);if(alive(g)){await load(true);await loadList()}}catch(err){if(alive(g))msg.textContent=err.message}finally{busy=false}}
      async function step(suffix,body){if(busy)return;busy=true;msg.textContent='';try{await act(suffix,'POST',body)}catch(err){if(alive(g))msg.textContent=err.message}finally{busy=false}}
      async function forward(){
        let options;try{options=(await request('/api/markets/'+encodeURIComponent(marketCode)+'/client-request-suppliers')).suppliers}catch(err){msg.textContent=err.message;return}
        if(!options.length){msg.textContent='Aucun fournisseur actif pour ce marché. Ajoutez-en un dans Fournisseurs.';return}
        const supplier=choice(options.map(s=>[s.id,s.name]),'Choisir un fournisseur'),via=choice(CHANNELS,'Choisir un canal'),text=entry('area',{rows:4,maxLength:1800});
        const mine=(data.messages||[]).filter(m=>m.author_side==='client');
        text.value=mine.map(m=>m.body).filter(b=>b&&b!=='Je souhaite être rappelé.').join('\n');
        const photos=node('div',null,'kmc-cr-photos'),urls=mine.flatMap(m=>m.attachments||[]).map(a=>detailPath(ref)+'/attachments/'+encodeURIComponent(a.id));photos.append(...urls.map(photo));
        const tools=node('div',null,'kmc-client-request-actions');
        const save=button('Enregistrer les photos',()=>urls.forEach((u,i)=>{const a=node('a');a.href=u;a.download='demande-'+ref.slice(2,10)+'-'+(i+1);doc().body.append(a);a.click();a.remove()}));save.disabled=!urls.length;
        const wa=button('Ouvrir WhatsApp',()=>{const phone=String(options.find(s=>s.id===supplier.value)?.phone||'').replace(/\D/g,'');if(!phone){box.say('Ce fournisseur n’a pas de numéro enregistré.');return}global.open('https://wa.me/'+phone+'?text='+encodeURIComponent(text.value),'_blank','noopener')});
        tools.append(button('Copier le texte',async()=>{try{await global.navigator.clipboard.writeText(text.value);box.say('Texte copié.')}catch{box.say('Copie impossible : sélectionnez le texte.')}}),save,wa);
        const box=modal('Transmettre au fournisseur',[field('Fournisseur',supplier),field('Canal utilisé',via),field('Texte à transmettre',text),photos,tools,node('p','Envoyez le texte et les photos par votre canal, puis confirmez ici. Komerce n’envoie rien à votre place. Retirez toute donnée personnelle.','kmc-workspace-note')],'C’est transmis',()=>{if(!supplier.value||!via.value)throw Error('Choisissez le fournisseur et le canal.');return act('/forward','POST',{supplier_id:supplier.value,channel:via.value,text:text.value})});
      }
      function answer(){
        const manual=data.request.handling==='manual',outcome=choice(OUTCOMES),label=entry('text',{maxLength:300,placeholder:'Article, modèle, référence'});
        const cost=entry('number',{min:'0.01',step:'0.01'}),currency=choice(CURRENCIES.map(c=>[c,c])),weight=entry('number',{min:'0.001',step:'0.001'}),delay=entry('number',{min:'1',step:'1'}),valid=entry('number',{min:'1',step:'1'}),safety=choice([['no','Non'],['yes','Oui']],'Choisir'),words=entry('area',{rows:2,maxLength:1200});
        const pics=picker(t=>box.say(t)),line=node('div',null,'kmc-cr-line'),line2=node('div',null,'kmc-cr-line'),full=node('div',null,'kmc-cr-full');
        line.append(field('Coût fournisseur',cost),field('Monnaie',currency),field('Poids (kg)',weight));line2.append(field('Délai (jours)',delay),field('Offre tenue (jours)',valid),field('Touche à la sécurité ?',safety));
        full.append(field('Article confirmé',label),pics.box,line,line2);
        outcome.addEventListener('change',()=>{full.hidden=outcome.value!=='confirmed'});
        const box=modal(manual?'Article trouvé':'Réponse du fournisseur',[...(manual?[]:[field('Réponse',outcome)]),full,field('Ses mots, ses conditions',words)],'Enregistrer',()=>{
          const b=new global.FormData(),put=(k,v)=>b.append(k,v);put('outcome',outcome.value);put('note',words.value);
          if(outcome.value==='confirmed'){for(const [k,v] of [['item_label',label],['cost_amount',cost],['cost_currency',currency],['weight_kg',weight],['delay_days',delay],['valid_days',valid],['safety_critical',safety]])put(k,v.value);for(const f of pics.files())b.append('photos',f)}
          return act('/supplier-reply','POST',b)});
      }
      async function propose(){
        let p;try{p=await request(detailPath(ref)+'/proposal-preview')}catch(err){msg.textContent=err.message;return}
        const amount=entry('number',{min:String(p.floor),step:'any',value:String(p.recommended??p.floor)}),label=entry('text',{maxLength:300,value:p.label||''}),delay=entry('number',{min:'1',step:'1',value:String(p.delay_days||'')});
        const hint=node('p','Minimum (en dessous, à perte) : '+price(p.floor,p.currency)+' · Prix bas sous : '+price(p.safe,p.currency)+' · Conseillé : '+price(p.recommended,p.currency),'kmc-workspace-note');
        const ack=entry('checkbox'),ackRow=field('J’assume ce prix bas',ack);
        const low=()=>{ackRow.hidden=!(Number(amount.value)>=p.floor&&Number(amount.value)<p.safe)};amount.addEventListener('input',low);low();
        const who=entry('text',{maxLength:200,placeholder:'Nom du professionnel'}),pics=picker(t=>box.say(t)),proof=node('div',null,'kmc-cr-full');
        proof.append(node('p','Cet article touche à la sécurité : un professionnel doit l’avoir vérifié.','kmc-workspace-note'),field('Vérifié par',who),pics.box);proof.hidden=!p.safety_critical;
        const box=modal('Proposer au client',[hint,field('Prix de vente ('+p.currency+')',amount),ackRow,field('Désignation montrée au client',label),field('Livraison sous (jours)',delay),proof,node('p','Le client répond oui ou non. Valable jusqu’au '+day(p.expires_at)+'.','kmc-workspace-note')],'Envoyer la proposition',()=>{
          const b=new global.FormData();b.append('amount',amount.value);b.append('label',label.value);b.append('delay_days',delay.value);
          if(ack.checked)b.append('risk_acknowledged','true');
          if(p.safety_critical){b.append('safety_professional',who.value);for(const f of pics.files())b.append('photos',f)}
          return act('/proposal','POST',b)});
      }
      // Le client a dit oui : le fournisseur est connu, la demande devient un produit avec son SKU.
      async function validateSupplier(){
        const url='/api/admin/workspaces/sourcing/client-requests/'+encodeURIComponent(ref)+'/supplier';
        let s;try{s=await request(url)}catch(err){msg.textContent=err.message;return}
        if(s.validated){await load(true);return}
        if(s.can_validate===false){msg.textContent='Réservé à un compte qui a l’autorité Sourcing (Réglages, comptes).';return}
        const supplier=choice(s.suppliers.map(x=>[x.id,x.name]),'Choisir…');if(s.supplier_id)supplier.value=s.supplier_id;
        const amount=entry('number',{min:'0',step:'any',value:String(s.price??'')}),currency=choice(['XAF','KMF','AED','USD','EUR'].map(c=>[c,c]));
        if(s.currency)currency.value=s.currency;
        const proof=entry('file',{accept:'image/*'});
        const box=modal('Valider le fournisseur',[field('Fournisseur (local ou WhatsApp)',supplier),field('Prix d’achat',amount),field('Devise',currency),field('Photo de sa réponse',proof),node('p','La fiche et le SKU sont créés, le client peut commander, puis l’achat suit le circuit habituel.','kmc-workspace-note')],'Valider',()=>{
          const b=new global.FormData();b.append('supplier_id',supplier.value);b.append('price',amount.value);b.append('currency',currency.value);if(proof.files[0])b.append('proof',proof.files[0]);
          return request(url,'POST',b).then(()=>load(true))});
      }
      function paint(force=false){
        const r=data.request,canWrite=hub||r.can_handle===true,openCase=r.status!=='closed';
        title.textContent='Demande '+ref.slice(0,10);status.textContent=stage(r);
        actions.replaceChildren();gate.replaceChildren();gate.hidden=true;
        if(!hub&&canWrite){
          const com=r.commercial||{},sent=com.proposal;
          if(openCase){
            if(com.enabled&&r.consultation?.outcome==='confirmed'&&sent?.status!=='accepted')actions.append(button(sent&&sent.status!=='withdrawn'?'Nouvelle proposition':'Proposer au client',propose,true));
            if(sent?.status==='accepted'&&com.can_switch&&com.ordering_enabled&&!com.supplier_ready)actions.append(button('Valider le fournisseur',validateSupplier,true));
            if(sent?.status==='sent')actions.append(button('Retirer la proposition',()=>step('/proposal-withdrawal',{})));
            // Accord obtenu : plus rien à qualifier ni à demander au fournisseur.
            const agreed=sent?.status==='accepted';
            const waiting=r.handling==='supplier'&&r.consultation&&!r.consultation.outcome,ready=r.qualification==='sufficient';
            if(!agreed&&(waiting||r.handling==='manual'))actions.append(button(waiting?'Noter sa réponse':'Article trouvé',answer,true));
            if(!agreed){
            const go=button(r.handling==='supplier'?'Retransmettre':'Transmettre au fournisseur',()=>{if(!ready){msg.textContent='Dites d’abord si les éléments sont suffisants.';return}void forward()},ready&&!waiting&&r.handling!=='manual'&&r.consultation?.outcome!=='confirmed');actions.append(go);
            if(r.handling!=='manual')actions.append(button('Traiter moi-même',()=>step('/take',{})));
            gate.hidden=false;gate.append(node('strong','Éléments suffisants pour traiter la demande ?'));
            for(const [v,t] of [['sufficient','Suffisants'],['more','Demander un complément']]){const b=button(t,async()=>{await step('/qualification',{value:v});if(v==='more'&&alive(g)){channel='client';paint(true);input.focus()}});b.setAttribute('aria-pressed',String(r.qualification===v));gate.append(b)}}
          }
          if(/^\+[0-9]{8,15}$/.test(r.callback_phone||'')){const a=node('a','Rappeler le client','kmc-workspace-action is-secondary');a.href='tel:'+r.callback_phone;actions.append(a)}
          const more=node('details',null,'kmc-cr-more');more.append(node('summary','Plus'));
          if(com.can_switch&&com.enabled)more.append(button(com.ordering_enabled?'Désactiver la commande en ligne pour ce pays':'Activer la commande en ligne pour ce pays',async()=>{
            try{await request('/api/markets/'+encodeURIComponent(marketCode)+'/features/client-ordering','PUT',{enabled:!com.ordering_enabled});if(alive(g))await load(true)}catch(err){if(alive(g))msg.textContent=err.message}}));
          if(com.can_switch)more.append(button(com.enabled?'Désactiver les propositions pour ce pays':'Activer les propositions pour ce pays',async()=>{
            try{await request('/api/markets/'+encodeURIComponent(marketCode)+'/features/client-proposals','PUT',{enabled:!com.enabled});if(alive(g))await load(true)}catch(err){if(alive(g))msg.textContent=err.message}
          }));
          if(sent&&sent.status!=='withdrawn'){gate.hidden=false;gate.append(node('strong',PROPOSAL[sent.status]+' · '+price(sent.amount,sent.currency)+' · '+sent.delay_days+' jours'))}
          if(openCase||r.hub_shared)more.append(button(r.hub_shared?'Révoquer le partage Hub':'Partager avec le Hub',()=>mutate('/hub-share',r.hub_shared?'DELETE':'POST',{})));
          if(openCase){const reason=entry('text',{placeholder:'Motif de clôture',maxLength:2000});reason.setAttribute('aria-label','Motif de clôture');more.append(reason,button('Clôturer',()=>{if(!reason.value.trim()){msg.textContent='Précisez le motif de clôture.';return}mutate('/close','POST',{reason:reason.value})}))}
          else more.append(button('Rouvrir',()=>mutate('/reopen','POST',{})));
          actions.append(more);
        }
        composer.hidden=!canWrite||r.status==='closed';
        tabs.replaceChildren();
        if(!hub)for(const [v,t] of [['client','Conversation'],['internal','Notes internes']]){const b=button(t,()=>{channel=v;older=false;paint(true)});b.setAttribute('aria-pressed',String(channel===v));tabs.append(b)}
        else tabs.append(node('small','Canal interne uniquement. Aucun accès aux messages, photos ou coordonnées du client.'));
        const toClient=channel==='client';input.placeholder=toClient?'Votre réponse au client…':'Note interne, invisible du client…';input.setAttribute('aria-label',toClient?'Réponse au client':'Note interne');composer.classList.toggle('is-internal',!toClient);
        const messages=data.messages||[],signature=JSON.stringify([channel,messages.map(m=>[m.id,m.attachments?.map(a=>a.id)])]);
        if(force||signature!==last){if(!older||force){renderMessages(log,ref,messages,channel);cursor=messages[0]?.id||null;earlier.hidden=messages.length<100;older=false}else{const known=new Set([...log.children].map(e=>e.dataset.messageId));const temp=node('div');renderMessages(temp,ref,messages.filter(m=>!known.has(m.id)),channel);log.append(...temp.children)}last=signature}
      }
      async function load(force=false){
        if(loading)return;loading=true;
        try{const result=await request(detailPath(ref));if(!alive(g))return;const old=data;data=result;const changed=!old||JSON.stringify(old)!==JSON.stringify(data);if(force||changed)paint(force);if(force)msg.textContent=''}
        catch(err){if(alive(g)){msg.textContent=err.message;if([401,403,404].includes(err.status)){if(timer)clearInterval(timer);timer=null;for(const e of [actions,gate,tabs,log])e.replaceChildren();composer.hidden=true;earlier.hidden=true}}}finally{loading=false}
      }
      composer.addEventListener('submit',async e=>{e.preventDefault();if(busy)return;const photos=pick.files();if(!input.value.trim()&&!photos.length){msg.textContent='Écrivez un message ou ajoutez une photo.';return}
        const body=new global.FormData();body.append('body',input.value);body.append('visibility',channel);for(const file of photos)body.append('photos',file);
        busy=true;send.disabled=true;try{await request(detailPath(ref)+'/messages','POST',body);if(alive(g)){input.value='';pick.clear();await load(true);await loadList()}}catch(err){if(alive(g))msg.textContent=err.message}finally{busy=false;send.disabled=false}
      });
      await load(true);if(alive(g))timer=setInterval(()=>{if(!alive(g)){clearInterval(timer);timer=null;return}if(doc().visibilityState==='visible'&&!busy)load()},30000);
    }
    await loadList();
    const requested=new URLSearchParams(global.location.search).get('client_request_ref');
    if(requested&&section.isConnected)await open(requested);
  }
  global.KomerceClientRequests=Object.freeze({mount});
})(window);
