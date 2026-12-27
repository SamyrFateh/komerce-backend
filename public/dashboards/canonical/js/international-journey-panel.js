/**
 * @komerce-arch
 * @role international-journey-workspace-panel
 * @domain logistics
 * @layer browser-ui
 * @inputs authorized_market_shipments, verified_details, authenticated_role
 * @outputs transport/arrival/relay tabs and documented forms
 * @doctrine server_owns_scope, no_implicit_customs_release, no_N1_double_booking
 */
'use strict';
(function init(root,factory){
  const api=factory();
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  if(root)root.KomerceInternationalJourneyPanel=api;
})(typeof globalThis!=='undefined'?globalThis:null,function(){
  const TABS=[
    ['transport','Transport & fret'],
    ['arrival','Arrivée & douane'],
    ['relay','Vers les relais'],
  ];
  const STAGES=['hub_ready','handed_over','forwarder_received','in_transit','arrived',
    'customs_released','local_delivery','relay_received'];
  const STAGE_LABEL={
    hub_ready:'En préparation au Hub',handed_over:'Remis au transitaire',
    forwarder_received:'Réceptionné par le transitaire',in_transit:'Expédié / en transit',
    arrived:'Arrivé',customs_released:'Mainlevée confirmée',
    local_delivery:'Transport local',relay_received:'Réception relais attestée',
  };
  const FEES=[['handling','Manutention'],['storage','Stockage'],
    ['forwarder','Frais de dossier transitaire'],['local_tax','Taxe locale hors droits de douane'],
    ['exceptional','Frais exceptionnel'],['other','Autre frais justifié'],
    ['local_transport','Transport local vers relais']];
  function text(doc,tag,cls,content){
    const n=doc.createElement(tag);if(cls)n.className=cls;
    n.textContent=content==null?'':String(content);return n;
  }
  function put(parent,node){parent.appendChild(node);return node;}
  function money(v){return v==null?'—':new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(Number(v))+' KMF';}
  function date(v){return v?String(v).slice(0,10):'—';}
  function physicalWeight(box){
    const value=box.gross_weight_kg;
    if(value==null||value===''||!Number.isFinite(Number(value))||Number(value)<=0)return null;
    return Number(value);
  }
  function weightLabel(value){
    return value==null?'Non disponible':new Intl.NumberFormat('fr-FR',{maximumFractionDigits:3}).format(value)+' kg';
  }
  function endpoint(ctx,tail=''){
    return '/api/admin/workspaces/shipping-customs/market/'+encodeURIComponent(ctx.marketCode)+
      '/international'+(tail?'/'+tail:'');
  }
  function actorCan(ctx,roles){return Boolean(ctx.user&&roles.includes(ctx.user.role));}
  function field(doc,name,label,type='text',required=false,options=[]){
    const wrapper=text(doc,'label','kmc-journey-field','');
    put(wrapper,text(doc,'span','kmc-journey-label',label));
    const control=doc.createElement(options.length?'select':'input');
    control.name=name;control.required=required;
    if(!options.length){ control.type=type; if(type==='number'){control.step='any';control.min='0';} }
    else for(const [v,l] of options){
      const opt=text(doc,'option','',l);opt.value=v;control.appendChild(opt);
    }
    control.className='kmc-journey-input';
    wrapper.appendChild(control);
    return {wrapper,control};
  }
  function task(doc,ctx,host,{title,action,fields,transform,disabled=false,openByDefault=false}){
    const outer=put(host,doc.createElement('details'));
    outer.className='kmc-journey-task';
    outer.setAttribute('data-journey-task', JSON.stringify([ctx.marketCode,ctx.journeyTab,action,title]));
    if(openByDefault)outer.open=true;
    put(outer,text(doc,'summary','kmc-journey-task-heading',title));
    const form=put(outer,doc.createElement('form'));
    form.className='kmc-journey-form';
    const controls={};
    for(const def of fields){
      const f=field(doc,def.name,def.label,def.type,def.required,def.options);
      if(def.value!=null)f.control.value=def.value;
      if(def.placeholder)f.control.placeholder=def.placeholder;
      f.control.addEventListener('input',()=>f.control.setAttribute('data-edited',''));
      controls[def.name]=f.control;
      form.appendChild(f.wrapper);
      if(def.name==='qr_code'){
        const camera=put(form,doc.createElement('div'));
        camera.className='kmc-journey-camera';
        const open=put(camera,text(doc,'button','kmc-workspace-action','Scanner le QR avec le téléphone'));
        open.type='button';open.setAttribute('data-journey-camera-start','');
        const stop=put(camera,text(doc,'button','kmc-workspace-action','Arrêter la caméra'));
        stop.type='button';stop.hidden=true;
        const video=put(camera,doc.createElement('video'));
        video.setAttribute('playsinline','');video.muted=true;video.hidden=true;
        const cameraStatus=put(camera,text(doc,'p','kmc-journey-feedback',''));
        let stream=null,frame=0,active=false;
        const halt=()=>{
          active=false;
          if(frame&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(frame);
          frame=0;
          if(stream){for(const track of stream.getTracks())track.stop();stream=null;}
          video.srcObject=null;video.hidden=true;open.hidden=false;stop.hidden=true;
        };
        stop.addEventListener('click',halt);
        open.addEventListener('click',async()=>{
          try{
            if(!navigator.mediaDevices?.getUserMedia||typeof BarcodeDetector==='undefined')
              throw Error('Caméra QR indisponible. Saisissez le code de secours.');
            const formats=await BarcodeDetector.getSupportedFormats();
            if(!formats.includes('qr_code'))throw Error('Lecture QR indisponible sur ce téléphone.');
            const detector=new BarcodeDetector({formats:['qr_code']});
            stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
            video.srcObject=stream;video.hidden=false;
            await video.play();
            active=true;open.hidden=true;stop.hidden=false;
            cameraStatus.textContent='Cadrez le QR COMBOX.';
            const scan=async()=>{
              if(!active)return;
              try{
                const results=await detector.detect(video);
                const code=String(results?.[0]?.rawValue||'').trim();
                if(code){
                  f.control.value=code;
                  f.control.setAttribute('data-edited','');
                  halt();cameraStatus.textContent='QR lu. Vérifiez la COMBOX et confirmez le geste.';
                  return;
                }
              }catch(_err){ /* camera frame not yet readable */ }
              if(active)frame=requestAnimationFrame(scan);
            };
            frame=requestAnimationFrame(scan);
          }catch(error){halt();cameraStatus.textContent=error.message||'Caméra indisponible';}
        });
      }
    }
    const footer=put(form,doc.createElement('div'));footer.className='kmc-journey-task-actions';
    const submit=put(footer,text(doc,'button','kmc-workspace-action','Enregistrer'));
    submit.type='submit';submit.disabled=disabled;
    const note=put(form,text(doc,'p','kmc-journey-feedback',''));note.setAttribute('role','status');
    form.addEventListener('submit',async ev=>{
      ev.preventDefault();
      if(submit.disabled)return;
      const raw={};
      for(const [name,control] of Object.entries(controls)){
        const value=String(control.value||'').trim();
        if(value)raw[name]=value;
      }
      const payload=transform?transform(raw):raw;
      submit.disabled=true;note.textContent='Enregistrement…';
      try{
        const response=await ctx.fetch(endpoint(ctx,action),{
          method:'POST',credentials:'include',
          headers:{'Content-Type':'application/json',Accept:'application/json'},
          body:JSON.stringify(payload),
        });
        const body=await response.json().catch(()=>({}));
        if(!response.ok)throw Error(body.error||'Opération refusée');
        outer.removeAttribute('data-journey-task');
        note.textContent='Fait enregistré.';
        await ctx.reload();
      }catch(error){note.textContent=error.message||'Erreur';submit.disabled=false;}
    });
    return outer;
  }
  const proof={name:'proof_ref',label:'Référence du justificatif / preuve',required:true};
  const note={name:'notes',label:'Note facultative'};
  function nextStage(s){
    const index=STAGES.indexOf(s.stage);
    return index>=0&&index<STAGES.length-1?STAGES[index+1]:null;
  }
  function canTransition(ctx,next){
    if(!next)return false;
    if(ctx.user?.role==='admin')return next!=='relay_received';
    if(ctx.user?.role==='agent_hub')return ['handed_over','local_delivery'].includes(next);
    if(ctx.user?.role==='agent_transitaire')return ['forwarder_received','in_transit','arrived'].includes(next);
    return false;
  }
  function capture(root,doc){
    const tasks=new Map();
    for(const task of root.querySelectorAll?.('[data-journey-task]')||[]){
      const values=new Map();
      for(const field of task.querySelectorAll('[data-edited]'))values.set(field.name,field.value);
      const active=task.contains(doc.activeElement)?doc.activeElement:null;
      tasks.set(task.getAttribute('data-journey-task'),{
        open:task.open,values,focus:active?.name||active?.tagName,
        start:active?.selectionStart,end:active?.selectionEnd,
      });
    }
    return tasks;
  }
  function restore(section,tasks){
    for(const task of section.querySelectorAll?.('[data-journey-task]')||[]){
      const saved=tasks.get(task.getAttribute('data-journey-task'));
      if(!saved)continue;
      task.open=saved.open;
      for(const field of task.querySelectorAll('[name]')){
        if(!saved.values.has(field.name))continue;
        field.value=saved.values.get(field.name);
        field.setAttribute('data-edited','');
      }
      const focus=Array.from(task.querySelectorAll('input,select,button,summary'))
        .find(node=>saved.focus===(node.name||node.tagName));
      if(focus){
        focus.focus({preventScroll:true});
        if(saved.start!=null)focus.setSelectionRange(saved.start,saved.end);
      }
    }
  }
  function renderCustodyTask(doc,ctx,dossier,detail,custodyStep,ref){
      const knownBoxes=(detail?.hub_units||[]).map(box=>box.reference).filter(Boolean);
      put(dossier,text(doc,'p','kmc-workspace-note',
        (ctx.compactWorkshop?'Scanner chaque COMBOX du tableau ci-dessus.':'Scanner chaque COMBOX du manifeste : '+(knownBoxes.join(', ')||'consulter les cartons du dossier')+'.')+
        ' Chaque scan est confirmé séparément ; il ne déclenche jamais une transition.'));
      const custodyTitle={
        HUB_HANDOVER:'Hub · scanner et confirmer la remise de chaque COMBOX',
        CARRIER_ACCEPTED:'Transitaire · scanner et accepter chaque COMBOX',
        CARRIER_LOADED:'Transitaire · rescanner chaque COMBOX chargée dans le conteneur',
      }[custodyStep];
      const custodyForm=task(doc,ctx,dossier,{
        title:custodyTitle,action:ref+'/box-scan',openByDefault:true,
        fields:[
          {name:'qr_code',label:'QR ou alias COMBOX lu au scanner',required:true},
          proof,
          {name:'confirmed',label:'J’ai physiquement contrôlé cette COMBOX',required:true,
            options:[['','Sélectionner'],['yes','Oui, je confirme le scan']]},
        ],
        transform:raw=>({...raw,event_type:custodyStep,confirmed:raw.confirmed==='yes'}),
      });
      custodyForm.setAttribute('data-journey-custody-scan',custodyStep);
    return custodyForm;
  }
  function renderTransitionTask(doc,ctx,dossier,s,step,ref,{explicitMode=false}={}){
      const transitionTask=task(doc,ctx,dossier,{
        title:'Confirmer : '+STAGE_LABEL[step],
        openByDefault:step==='handed_over',
        action:ref+'/transition',
        fields:step==='handed_over'&&s.hub_draft
          ?[{name:'forwarder_name',label:'Transitaire qui prend physiquement les cartons',required:true},
            {name:'transport_mode',label:'Mode de transport',required:true,options:[...(explicitMode?[['','Sélectionner le mode réel']]:[]),['sea','Bateau'],['air','Avion']]},proof,note]
          :step==='in_transit'&&s.hub_draft
            ?[proof,{name:'container_sealed',label:'Conteneur fermé et départ physiquement attesté',
                required:true,options:[['','Sélectionnez'],['yes','Oui, fermeture et départ confirmés']]},note]
            :[proof,note],
        transform:raw=>({...raw,to_stage:step,
          ...(step==='in_transit'&&s.hub_draft?{container_sealed:raw.container_sealed==='yes'}:{})}),
      });
      transitionTask.setAttribute('data-journey-next-task','');
    return transitionTask;
  }
  // Hub-only view of the exact same custody and transition forms, never carrier
  // receipt, transit, customs or financial actions.
  function renderHubHandover(doc,root,ctx,detail){
    const s=detail?.shipment;
    if(!actorCan(ctx,['admin','agent_hub'])||!s||s.stage!=='hub_ready'||s.hub_draft!==true)return null;
    const boxes=detail.hub_units||[];
    const host=put(root,doc.createElement('section'));
    host.setAttribute('data-hub-handover-manifest',s.reference);
    put(host,text(doc,'h3','','Manifeste complet · '+s.reference+' · '+boxes.length+' COMBOX'));
    if(ctx.compactWorkshop){
      const viewport=put(host,doc.createElement('div'));viewport.className='kmc-hub-workshop-table-viewport';
      const table=put(viewport,doc.createElement('table'));table.className='kmc-workspace-table kmc-hub-workshop-table';table.setAttribute('data-hub-compact-manifest','');
      const head=put(table,doc.createElement('thead')),titles=put(head,doc.createElement('tr'));
      for(const label of ['COMBOX','Sortie Hub']){const th=put(titles,text(doc,'th','',label));th.setAttribute('scope','col');}
      const body=put(table,doc.createElement('tbody'));
      for(const box of boxes){const row=put(body,doc.createElement('tr'));put(row,text(doc,'td','',box.reference));put(row,text(doc,'td','',box.state==='DISPATCHED'?'Attestée':'À contrôler · '+box.state));}
    }else for(const box of boxes)put(host,text(doc,'p','kmc-workspace-note',box.reference+' · '+box.state));
    if(!boxes.length||boxes.some(box=>box.state!=='DISPATCHED')){
      put(host,text(doc,'p','kmc-workspace-note','Toutes les COMBOX du manifeste doivent être scannées en sortie du Hub avant la remise.'));
      return host;
    }
    const ref=encodeURIComponent(s.reference);
    renderCustodyTask(doc,ctx,host,detail,'HUB_HANDOVER',ref);
    renderTransitionTask(doc,ctx,host,s,'handed_over',ref,{explicitMode:true});
    return host;
  }
  function render(doc,root,ctx,rows=[],detail=null,error=null){
    const section=put(root,doc.createElement('section'));
    section.className='kmc-journey-panel';
    section.setAttribute('data-international-journey','');
    ctx.renderEpoch=(ctx.renderEpoch||0)+1;
    section.setAttribute('data-render-epoch',String(ctx.renderEpoch));
    section.setAttribute('data-ready',String(!error));
    put(section,text(doc,'h2','kmc-journey-title','Expéditions internationales · chaîne réelle'));
    put(section,text(doc,'p','kmc-journey-intro',
      'Hub → transitaire → fret → arrivée → douane → transport local → relais. Chaque étape nécessite une preuve.'));
    if(error){
      put(section,text(doc,'p','kmc-journey-error','Suivi international indisponible : '+String(error)));
      return section;
    }
    if(!TABS.some(t=>t[0]===ctx.journeyTab))ctx.journeyTab='transport';
    const tabs=put(section,doc.createElement('div'));tabs.className='kmc-journey-tabs';
    const carrier=ctx.user?.role==='agent_transitaire';
    if(carrier)ctx.journeyTab='transport';
    for(const [key,label] of (carrier?TABS.filter(t=>t[0]==='transport'):TABS)){
      const b=put(tabs,text(doc,'button','kmc-journey-tab'+(ctx.journeyTab===key?' is-active':''),label));
      b.type='button';b.setAttribute('aria-pressed',String(ctx.journeyTab===key));
      b.addEventListener('click',()=>{ctx.journeyTab=key;ctx.reload();});
    }
    // Poste Transitaire : la liste des expéditions confiées est portée par la carte du poste, jamais une seconde liste ici.
    const list=ctx.hideShipmentList?null:put(section,doc.createElement('div'));
    if(list)list.className='kmc-journey-table-wrap';
    if(!list){/* liste portée par le poste */}
    else if(!rows.length)put(list,text(doc,'p','kmc-workspace-empty','Aucune expédition internationale enregistrée pour ce marché.'));
    else{
      const table=put(list,doc.createElement('table'));table.className='kmc-workspace-table';
      const thead=put(table,doc.createElement('thead'));const tr=put(thead,doc.createElement('tr'));
      for(const h of ['Référence','Étape','Transitaire','KOM-BOX','Volume facturé','Fret réel','ETA','Dossier'])
        put(tr,text(doc,'th','',h));
      const tbody=put(table,doc.createElement('tbody'));
      for(const s of rows){
        const line=put(tbody,doc.createElement('tr'));
        for(const v of [s.reference,STAGE_LABEL[s.stage]||s.stage,s.forwarder_name||'À désigner',
          s.hub_unit_count??0,s.volume_m3==null?'—':s.volume_m3+' m³',money(s.freight_invoice_kmf),date(s.estimated_arrival_at)])
          put(line,text(doc,'td','',v));
        const cell=put(line,doc.createElement('td'));
        const button=put(cell,text(doc,'button','kmc-entity-360-action',ctx.journeyRef===s.reference?'Ouvert':'Consulter'));
        button.type='button';
        button.addEventListener('click',()=>{ctx.journeyRef=s.reference;ctx.reload();});
      }
    }
    if(ctx.journeyTab==='transport'&&actorCan(ctx,['admin','agent_hub'])){
      const hint=put(section,doc.createElement('p'));
      hint.className='kmc-workspace-note';
      put(hint,text(doc,'span','','La création et la composition des expéditions se font dans Hub Live. La remise au transitaire est confirmée ici avec preuve réelle. '));
      const link=put(hint,text(doc,'a','kmc-workspace-ref','Ouvrir Hub Live · Approvisionnement'));
      link.href='/admin/hub-live?view=execute';
    }
    const s=rows.find(item=>item.reference===ctx.journeyRef);
    if(!s)return section;
    const dossier=put(section,doc.createElement('div'));dossier.className='kmc-journey-dossier';
    put(dossier,text(doc,'h3','',s.reference+' · '+(STAGE_LABEL[s.stage]||s.stage)));
    // Décision-first : la prochaine étape est déjà déduite du parcours canonique.
    // Ce bandeau n'exécute aucune transition ; il pointe vers le writer et sa preuve.
    const step=nextStage(s);
    const stepTab=step==='customs_released'?'arrival':
      ['local_delivery','relay_received'].includes(step)?'relay':'transport';
    const canAct=Boolean(step&&canTransition(ctx,step));
    const inCorrectTab=ctx.journeyTab===stepTab;
    let transitionTask=null;
    const nextBox=put(dossier,doc.createElement('section'));
    nextBox.className='kmc-journey-next';
    nextBox.setAttribute('data-journey-next-action','');
    put(nextBox,text(doc,'strong','kmc-journey-next-heading','À faire maintenant'));
    const nextCopy=put(nextBox,doc.createElement('div'));
    nextCopy.className='kmc-journey-next-copy';
    put(nextCopy,text(doc,'span','kmc-journey-next-state','Actuel : '+(STAGE_LABEL[s.stage]||s.stage)));
    put(nextCopy,text(doc,'span','kmc-journey-next-state',
      step?'Prochaine preuve : '+(STAGE_LABEL[step]||step):
        'Parcours physique terminé : vérifier les pièces et la clôture économique si nécessaire.'));
    if(step){
      if(canAct){
        const label=inCorrectTab?'Ouvrir la prochaine action':'Aller à '+(TABS.find(tab=>tab[0]===stepTab)||[])[1];
        const go=put(nextBox,text(doc,'button','kmc-journey-next-button',label));
        go.type='button';go.setAttribute('data-journey-next-cta',inCorrectTab?'open':'switch-tab');
        go.addEventListener('click',()=>{
          if(!inCorrectTab){ctx.journeyTab=stepTab;ctx.reload();return;}
          if(!transitionTask)return;
          transitionTask.open=true;
          transitionTask.scrollIntoView?.({block:'start',behavior:'auto'});
        });
      } else put(nextBox,text(doc,'small','kmc-journey-next-wait',
        'Action réservée à l’acteur habilité : suivi disponible en lecture seule.'));
    }
    if(carrier){
      const manifest=put(dossier,doc.createElement('section'));manifest.className='kmc-journey-carrier-manifest';
      manifest.setAttribute('data-carrier-v42-manifest','');
      put(manifest,text(doc,'h3','','KOMBOX confiées · manifeste'));
      // Ne pas substituer l'état global de l'expédition aux preuves de chaque KOMBOX.
      if(!Array.isArray(detail?.hub_units)||detail?.shipment?.reference!==s.reference){
        put(manifest,text(doc,'p','kmc-workspace-note','Manifeste : Non disponible'));
      }else{
        const boxes=detail.hub_units;
        const journey=Array.isArray(detail.box_journey?.boxes)?detail.box_journey.boxes:null;
        const findProofs=box=>journey?.find(b=>String(b.unit_id)===String(box.unit_id))?.proofs;
        const has=(box,event)=>Array.isArray(findProofs(box))&&findProofs(box).some(p=>p.event_type===event);
        const proofsKnown=Boolean(journey&&boxes.every(box=>Array.isArray(findProofs(box))));
        const summary=put(manifest,doc.createElement('div'));summary.className='kmc-journey-facts';
        const accepted=proofsKnown?boxes.filter(b=>has(b,'CARRIER_ACCEPTED')).length:null;
        const loaded=proofsKnown?boxes.filter(b=>has(b,'CARRIER_LOADED')).length:null;
        const weights=boxes.map(physicalWeight);
        const totalWeight=weights.some(w=>w===null)?null:weights.reduce((sum,w)=>sum+w,0);
        const accepting=s.stage==='handed_over';
        const completed=accepting?accepted:loaded;
        for(const [label,value] of [['Au manifeste',boxes.length],['Prises en charge',accepted??'Non disponible'],['Chargées',loaded??'Non disponible'],[accepting?'Restent à réceptionner':'Restent à charger',completed==null?'Non disponible':boxes.length-completed],['Poids du manifeste',weightLabel(totalWeight)]]){
          const metric=put(summary,doc.createElement('div'));
          put(metric,text(doc,'span','kmc-journey-label',label));put(metric,text(doc,'strong','',value));
        }
        if(completed!==null&&boxes.length){
          const progress=put(manifest,doc.createElement('progress'));
          progress.max=boxes.length;progress.value=completed;
          progress.setAttribute('aria-label',accepting?'Prise en charge du manifeste':'Chargement du manifeste');
          progress.setAttribute('data-carrier-manifest-progress','');
          put(manifest,text(doc,'p','kmc-workspace-note',completed+'/'+boxes.length+(accepting?' KOMBOX prises en charge':' KOMBOX chargées')));
        }
        for(const box of boxes){
          const row=put(manifest,doc.createElement('article'));row.className='kmc-journey-carrier-box';
          row.setAttribute('data-carrier-v42-box',box.reference);
          put(row,text(doc,'strong','',box.reference||'KOMBOX · Non disponible'));
          const qty=Array.isArray(box.contents)&&box.contents.every(c=>c.quantity!=null&&Number.isFinite(Number(c.quantity)))?box.contents.reduce((n,c)=>n+Number(c.quantity),0):null;
          put(row,text(doc,'span','kmc-workspace-note',qty==null?'Articles : Non disponible':qty+' article(s) au manifeste'));
          const weight=put(row,text(doc,'span','kmc-workspace-note','Poids : '+weightLabel(physicalWeight(box))));
          weight.setAttribute('data-carrier-box-weight','');
          const proofs=findProofs(box);
          const label=!Array.isArray(proofs)?'Preuves : Non disponible':has(box,'CARRIER_LOADED')?'Chargement attesté':has(box,'CARRIER_ACCEPTED')?'Prise en charge attestée':has(box,'HUB_HANDOVER')?'Remise Hub attestée · à accepter':'Aucune prise en charge attestée';
          put(row,text(doc,'strong','',label));
          const last=Array.isArray(proofs)?proofs.filter(p=>p.occurred_at).at(-1):null;
          if(last)put(row,text(doc,'small','kmc-workspace-note','Dernière preuve : '+date(last.occurred_at)));
        }
        if(!boxes.length)put(manifest,text(doc,'p','kmc-workspace-note','Aucune KOMBOX au manifeste.'));
      }
    }
    const snapshot=put(dossier,doc.createElement('div'));snapshot.className='kmc-journey-facts';
    const facts=[
      ['Transport',s.transport_mode==='sea'?'Bateau':s.transport_mode==='air'?'Avion':'À définir'],
      ['Suivi',s.tracking_reference||s.bill_of_lading_ref||'Non reçu'],
      ['Conteneur',s.container_reference||'Non communiqué'],
      ['Départ constaté',date(s.departed_at)],['Arrivée estimée',date(s.estimated_arrival_at)],
      ['Facture fret',s.freight_invoice_ref||'En attente'],
      ['Fret estimé',money(s.freight_estimated_kmf)],
      ['Fret réel',money(s.freight_invoice_kmf)],
      ['Frais annexes',money(s.supplementary_costs_kmf)],
      ['Dossier douane',s.customs_reference||'Non lié'],
      ['Droits/taxes constatés',money(s.customs_paid_kmf)],
      ['Dépenses documentées de l’expédition',money(s.documented_total_kmf)],
      ['Clôture économique',s.financial_closed_at?'Clôturée le '+date(s.financial_closed_at):'Non clôturée'],
    ];
    for(const [name,value] of (carrier?facts.slice(0,5):facts)){
      const item=put(snapshot,doc.createElement('div'));
      put(item,text(doc,'span','kmc-journey-label',name));
      put(item,text(doc,'strong','',value));
    }
    const status=s.cost_reconciliation||'not_reconciled';
    const message=status==='closed'
      ?'Dépenses réelles clôturées pour cette expédition, sans ventilation artificielle par article.'
      :status==='pending_reconciliation'
        ?'Nouvelles données financières : actualiser le relevé de l’expédition.'
        :status==='partial'
          ?'Montants documentés à ce jour, certains postes peuvent encore être inconnus.'
          :'Dépenses encore à rapprocher. Un coût inconnu ne signifie jamais zéro.';
    if(!carrier){const alert=put(dossier,text(doc,'p','kmc-journey-cost-alert',message));alert.setAttribute('role','status');}
    const ref=encodeURIComponent(s.reference);
    if(actorCan(ctx,['admin'])&&s.customs_reference){
      const action=put(dossier,text(doc,'button','kmc-workspace-action','Actualiser les coûts constatés de l’expédition'));
      action.type='button';
      const feedback=put(dossier,text(doc,'p','kmc-journey-feedback',''));
      feedback.setAttribute('role','status');
      action.addEventListener('click',async()=>{
        action.disabled=true;feedback.textContent='Contrôle des factures et justificatifs…';
        try{
          const response=await ctx.fetch(endpoint(ctx,ref+'/reconcile-costs'),{
            method:'POST',credentials:'include',headers:{Accept:'application/json'},
          });
          const body=await response.json().catch(()=>({}));
          if(!response.ok)throw Error(body.error||'Contrôle refusé');
          feedback.textContent='Dépenses constatées : '+money(body.result?.documented_total_kmf);
          await ctx.reload();
        }catch(error){feedback.textContent=error.message||'Contrôle impossible';action.disabled=false;}
      });
      if(s.stage==='relay_received'&&!s.financial_closed_at)
        task(doc,ctx,dossier,{
          title:'Clôturer économiquement l’expédition (après toutes les factures)',
          action:ref+'/reconcile-costs',
          fields:[{name:'complete_attested',label:'Toutes les factures et absences de frais ont été vérifiées',required:true,
            options:[['','Sélectionnez'],['yes','Oui, dossier de frais complet']]},proof],
          transform:raw=>({...raw,complete_attested:raw.complete_attested==='yes',close:true}),
        });
    }
    // A QR read identifies a COMBOX. The agent must explicitly confirm each custody event;
    // the shipment transition is a separate action, guarded by manifest-wide coverage.
    const custodyStep=s.stage==='hub_ready'?'HUB_HANDOVER':
      s.stage==='handed_over'?'CARRIER_ACCEPTED':
      s.stage==='forwarder_received'?'CARRIER_LOADED':null;
    const custodyRole=custodyStep==='HUB_HANDOVER'?['admin','agent_hub']:['admin','agent_transitaire'];
    if(ctx.journeyTab==='transport'&&s.hub_draft&&custodyStep&&actorCan(ctx,custodyRole)){
      renderCustodyTask(doc,ctx,dossier,detail,custodyStep,ref);
    }
    if(canTransition(ctx,step)&&(
       ctx.journeyTab==='transport'&&['handed_over','forwarder_received','in_transit','arrived'].includes(step)||
       ctx.journeyTab==='arrival'&&step==='customs_released'||
       ctx.journeyTab==='relay'&&['local_delivery','relay_received'].includes(step))){
      transitionTask=renderTransitionTask(doc,ctx,dossier,s,step,ref);
    }
    if(ctx.journeyTab==='transport'){
      if(actorCan(ctx,['admin','agent_transitaire']))task(doc,ctx,dossier,{
        title:'Suivi conteneur / connaissement et ETA',
        action:ref+'/tracking',fields:[
          {name:'tracking_reference',label:'Référence de suivi',value:s.tracking_reference},
          {name:'container_reference',label:'Conteneur (si connu)',value:s.container_reference},
          {name:'bill_of_lading_ref',label:'Connaissement / BL',value:s.bill_of_lading_ref},
          {name:'estimated_arrival_date',label:'Nouvelle ETA',type:'date',value:date(s.estimated_arrival_at)==='—'?'':date(s.estimated_arrival_at)},
          proof,
        ],
      });
      if(actorCan(ctx,['admin'])&&s.freight_invoice_kmf==null)task(doc,ctx,dossier,{
        title:'Enregistrer la facture réelle du fret (sans double imputation)',
        action:ref+'/freight',fields:[
          {name:'amount_kmf',label:'Montant facture (KMF)',type:'number',required:true},
          {name:'invoice_ref',label:'Référence facture',required:true},
          {name:'volume_m3',label:'Volume facturé (m³)',type:'number',value:s.volume_m3},
          {name:'rate_kmf_per_m3',label:'Tarif réel (KMF/m³)',type:'number',value:s.freight_rate_kmf_per_m3},
        ],
      });
    }
    if(ctx.journeyTab==='arrival'&&actorCan(ctx,['admin'])){
      if(!s.customs_reference)task(doc,ctx,dossier,{
        title:'Lier le dossier douane existant',action:ref+'/link-customs',
        fields:[{name:'customs_reference',label:'Référence douane',required:true},proof],
      });
      if(s.customs_reference&&s.customs_paid_kmf==null&&STAGES.indexOf(s.stage)>=STAGES.indexOf('arrived'))
        task(doc,ctx,dossier,{
          title:'Constater les droits et taxes de douane du dossier (sans imputation aux articles)',
          action:ref+'/customs-amount',
          fields:[{name:'amount_kmf',label:'Droits et taxes réels (KMF, 0 confirmé possible)',type:'number',required:true},proof],
        });
      if(STAGES.indexOf(s.stage)>=STAGES.indexOf('arrived'))
        task(doc,ctx,dossier,{
          title:'Constater un frais à l’arrivée (justificatif obligatoire)',
          action:ref+'/costs',
          fields:[{name:'fee_type',label:'Nature',options:FEES.filter(x=>x[0]!=='local_transport')},
            {name:'amount_kmf',label:'Montant réel (KMF)',type:'number',required:true},
            {name:'idempotency_key',label:'Clé unique de la facture',required:true},proof,note],
        });
    }
    if(ctx.journeyTab==='relay'){
      put(dossier,text(doc,'p','kmc-workspace-note',
        'Transport local seulement après mainlevée. La réception relais physique continue d’être contrôlée dans Hub & Relais.'));
      if(actorCan(ctx,['admin'])&&STAGES.indexOf(s.stage)>=STAGES.indexOf('customs_released'))
        task(doc,ctx,dossier,{
          title:'Coût du transport local jusqu’au relais',action:ref+'/costs',
          fields:[{name:'fee_type',label:'Type',options:[['local_transport','Transport local']]},
            {name:'amount_kmf',label:'Montant réel (KMF)',type:'number',required:true},
            {name:'idempotency_key',label:'Clé unique facture',required:true},proof,note],
        });
    }
    if(detail){
      const extra=put(dossier,doc.createElement('details'));extra.className='kmc-journey-task';
      extra.setAttribute('data-journey-task',JSON.stringify([ctx.marketCode,ctx.journeyTab,s.reference,'history']));
      const history=carrier?(detail.events||[]).filter(e=>['opened','stage_changed','tracking_updated'].includes(e.event_type)):(detail.events||[]);
      put(extra,text(doc,'summary','','Preuves et historique · '+history.length+' événement(s)'));
      const eventLabel=e=>e.event_type==='stage_changed'?(STAGE_LABEL[e.to_stage]||'Étape non disponible'):e.event_type==='opened'?'Expédition ouverte':e.event_type==='tracking_updated'?'Suivi actualisé':e.event_type==='freight_recorded'?'Facture fret enregistrée':e.event_type==='customs_linked'?'Dossier douane lié':e.event_type==='customs_amount_confirmed'?'Droits de douane attestés':'Événement métier';
      for(const e of history)
        put(extra,text(doc,'p','kmc-journey-history',date(e.occurred_at)+' · '+eventLabel(e)+' · '+(e.proof_ref||'Événement sans preuve de remise')));
      for(const c of (carrier?[]:detail.charges||[]))
        put(extra,text(doc,'p','kmc-journey-history',c.fee_type+' · '+money(c.amount_kmf)+' · '+c.proof_ref));
    }
    return section;
  }
  return Object.freeze({render,renderHubHandover,capture,restore,STAGES,STAGE_LABEL,TABS,nextStage,endpoint});
});
