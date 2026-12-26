/**
 * @komerce-arch
 * @role          canonical-hub-workstation
 * @domain        admin-dashboard
 * @layer         ui-orchestration
 * @criticality   high
 * @inputs        authenticated_user, canonical_admin_context, purchasing_and_hub_read_models
 * @outputs       hub_two_branch_integrated_workstation
 * @depends       purchasing-workspace, operations-workspace, canonical shell, hub dossier
 * @used-by       public/dashboards/canonical/js/app.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      two_branches_one_hub_no_parallel_business_truth, server_permissions_authoritative
 * @impact-areas  admin-dashboard, hub, purchasing
 * @version       2026-11-hub-workstation-v2
 */
'use strict';

(function initHubWorkstation(global) {
  // Poste de travail : les deux panneaux sont des LECTURES. Les mutations
  // restent exclusivement dans Purchasing et OperationsWorkspace.
  const HUB_PATH = '/admin/hub';
  const BRANCHES = Object.freeze({
    administrative: { label: 'Administration', hint: 'Achats, fournisseurs et engagements' },
    operations: { label: 'Kanban', hint: 'Suivre les commandes et leurs prochaines actions' },
    // Vue de supervision, pas une troisième branche métier ni un nouveau writer.
    direction: { label: 'Direction Hub', hint: 'Décisions, paiements et arbitrages' },
    requests: { label: 'Demandes partagées', hint: 'Conversations partagées avec le Hub' },
  });
  const PO_STAGE = Object.freeze({
    draft: 'À préparer', notified: 'En cours', confirmed: 'En cours',
    shipped: 'Fournisseur expédié', hub_received: 'Réceptionnée', cancelled: 'Annulée',
    issued_not_sent: 'À envoyer', sent: 'Envoyée', partially_received: 'Partiellement reçue',
    received: 'Reçue',
  });
  const safe = value => String(value == null ? '' : value);
  const parseBranch = search => {
    const value = new URLSearchParams(safe(search)).get('branch');
    return Object.prototype.hasOwnProperty.call(BRANCHES, value) ? value : 'operations';
  };
  const href = (branch, search) => {
    const params = new URLSearchParams(safe(search));
    params.set('branch', branch);
    if (branch !== 'administrative') params.delete('po');
    // Changer de poste ferme le deep link ; le Kanban reste global.
    for(const key of ['market','sel','decision','atelier','client_request_ref'])params.delete(key);
    return HUB_PATH + '?' + params.toString();
  };
  const make = (doc, tag, css, textContent) => {
    const node = doc.createElement(tag);
    if (css) node.className = css;
    if (textContent !== undefined) node.textContent = safe(textContent);
    return node;
  };
  // V42 : aucune référence de réception générée ne devient un libellé métier.
  const receiptDisplayRef=reference=>{
    const value=safe(reference).trim();
    if(!value)return 'Non disponible';
    if(/^SUPPLIER_PACKAGE-/i.test(value)||/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))return 'Réception fournisseur';
    return value;
  };
  const receiptStateLabel=state=>({RECEIVED:'Reçue',IDENTIFIED:'Identifiée',QUALITY_CHECKED:'Contrôlée',LOCATED:'Localisée',ALLOCATED:'Affectée',PICKED:'Prélevée',PACKED:'Fermée',DISPATCHED:'Expédiée',QUARANTINED:'En quarantaine',SUPERSEDED:'Remplacée'})[state]||'Non disponible';
  const projected=value=>value==null||value===''?'Non disponible':safe(value);
  // Une seule paire d'écouteurs par tableau : les rafraîchissements n'empilent pas
  // des handlers document (ouvertures/clics extérieurs) devenus obsolètes.
  const boardDisposers = new WeakMap();
  function installMenuDismiss(root, doc, menu, close, onMove, restoreFocus) {
    const previous = boardDisposers.get(root);
    if (previous) previous();
    const outside = event => {
      if (!menu.hidden && !menu.contains(event.target)) close();
    };
    const escape = event => {
      if (event.key === 'Escape' && !menu.hidden) {
        // Returning focus avoids leaving keyboard users on a hidden button.
        restoreFocus?.();
        close();
      }
    };
    doc.addEventListener('pointerdown', outside, true);
    doc.addEventListener('keydown', escape);
    // Capture les scrolls horizontaux ET verticaux des parents du Kanban.
    // Le menu est positionné à partir de la cellule, jamais des anciennes coordonnées souris.
    // Scrolling the popup's own content must never reposition or dismiss it.
    const onContainerScroll = event => {
      if (event.target === menu || menu.contains(event.target)) return;
      onMove?.();
    };
    if(onMove) {
      doc.addEventListener('scroll', onContainerScroll, true);
      doc.defaultView?.addEventListener('resize',onMove);
      menu.addEventListener?.('hub:menu-state',onMove);
    }
    boardDisposers.set(root, () => {
      doc.removeEventListener('pointerdown', outside, true);
      doc.removeEventListener('keydown', escape);
      if(onMove) {
        doc.removeEventListener('scroll', onContainerScroll, true);
        doc.defaultView?.removeEventListener('resize',onMove);
        menu.removeEventListener?.('hub:menu-state',onMove);
      }
    });
  }

  function anchoredMenu(menu, scroll, doc, close) {
    let target=null;
    const move=()=>{
      if(menu.hidden || !target || menu.classList.contains('is-sourcing-inline'))return;
      const viewport=doc.defaultView;
      const width=viewport?.innerWidth||1440;
      const height=viewport?.innerHeight||900;
      if(menu.classList.contains('is-editing')) {
        // Saisie complexe : volet fixe à droite, en conservant la commande et l'étape en titre.
        const panel=Math.min(menu.offsetWidth||470,width-16);
        menu.style.left=Math.max(8,width-panel-12)+'px';
        menu.style.top='64px';
        return;
      }
      if(!target.isConnected){close();return;}
      const cell=target.getBoundingClientRect();
      const clip=scroll.getBoundingClientRect();
      const visible=cell.right>Math.max(clip.left,0)+2 &&
        cell.left<Math.min(clip.right,width)-2 &&
        cell.bottom>Math.max(clip.top,0)+2 &&
        cell.top<Math.min(clip.bottom,height)-2;
      if(!visible){close();return;}
      const popupWidth=Math.min(menu.offsetWidth||360,width-16);
      const popupHeight=Math.min(menu.offsetHeight||260,height-16);
      const x=Math.max(8,Math.min(cell.left,width-popupWidth-8));
      const below=cell.bottom+6;
      const above=cell.top-popupHeight-6;
      const y=below+popupHeight<=height-8?below:
        above>=8?above:Math.max(8,Math.min(below,height-popupHeight-8));
      menu.style.left=Math.round(x)+'px';
      menu.style.top=Math.round(y)+'px';
    };
    return {
      select(element){target=element;move();},
      move,
      restoreFocus(){if(target?.isConnected) target.focus?.({preventScroll:true});},
      clear(){target=null;}
    };
  }
  // Journal de suivi d'une étape : lecture de la vérité order_comments,
  // append-only, et jamais une preuve de transition métier.
  function mountStageJournal(menu, {doc, fetch:fetchFn, user, order, stageKey, isCurrent}) {
    if (!stageKey || !['admin','agent_hub','market_operator'].includes(user?.role)) return;
    const canWrite = ['admin','agent_hub'].includes(user?.role);
    const section = make(doc,'section','kmc-hub-stage-journal');
    section.setAttribute('data-hub-stage-journal',stageKey);
    const heading = make(doc,'button','kmc-hub-journal-toggle','Journal de suivi · Voir les notes');
    heading.type='button';
    heading.setAttribute('aria-expanded','false');
    heading.setAttribute('data-hub-stage-journal-toggle','');
    section.appendChild(heading);
    const content = make(doc,'div','kmc-hub-journal-content');
    content.hidden=true;
    section.appendChild(content);
    menu.appendChild(section);

    async function load() {
      content.replaceChildren();
      content.appendChild(make(doc,'p','kmc-hub-journal-hint','Chargement de la traçabilité…'));
      try {
        const detail=await requestJSON(fetchFn,'/api/hub-dash/orders/'+encodeURIComponent(order.id));
        if (!isCurrent()) return;
        const all=Array.isArray(detail.comments)?detail.comments:[];
        const entries=all.filter(note=>note.hub_stage_key===stageKey).slice(0,50);
        content.replaceChildren();
        content.appendChild(make(doc,'p','kmc-hub-journal-hint',
          entries.length ? entries.length+' note(s) enregistrée(s) · non modifiables'
            : 'Aucun commentaire sur cette étape pour le moment.'));
        if (entries.length) {
          const list=make(doc,'ol','kmc-hub-journal-list');
          list.setAttribute('aria-label','Historique immuable de cette étape');
          entries.forEach(note=>{
            const item=make(doc,'li','kmc-hub-journal-item');
            const stamp=note.created_at ? new Date(note.created_at).toLocaleString('fr-FR',{
              day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'
            }) : 'Date indisponible';
            item.appendChild(make(doc,'span','kmc-hub-journal-meta',
              (note.author_name || 'Équipe Hub')+' · '+stamp));
            item.appendChild(make(doc,'p','kmc-hub-journal-note',note.text||''));
            item.appendChild(make(doc,'small','kmc-hub-journal-seal','✓ Publiée · non modifiable'));
            list.appendChild(item);
          });
          content.appendChild(list);
        }
        if (!canWrite) {
          content.appendChild(make(doc,'p','kmc-hub-journal-hint',
            'Consultation seulement : publication réservée aux opérateurs Hub.'));
          return;
        }
        const form=make(doc,'form','kmc-hub-journal-form');
        form.setAttribute('data-hub-journal-form','');
        const lbl=make(doc,'label','kmc-hub-journal-label','Ajouter une note de suivi');
        const input=make(doc,'textarea','kmc-hub-journal-textarea');
        input.setAttribute('aria-label','Commentaire de suivi immuable');
        input.setAttribute('data-hub-journal-input','');
        input.rows=3;
        input.minLength=3;input.maxLength=1500;input.required=true;
        input.placeholder='Ex. : Fournisseur relancé, réponse attendue lundi…';
        lbl.appendChild(input);form.appendChild(lbl);
        form.appendChild(make(doc,'p','kmc-hub-journal-help',
          'Après publication, cette note ne pourra ni être modifiée ni supprimée. '+
          'Elle ne valide aucune étape physique ou financière.'));
        const footer=make(doc,'div','kmc-hub-journal-actions');
        const submit=make(doc,'button','kmc-hub-journal-publish','Publier la note');
        submit.type='submit';
        submit.setAttribute('data-hub-journal-publish','');
        footer.appendChild(submit);
        const status=make(doc,'span','kmc-hub-journal-feedback');
        status.setAttribute('role','status');status.setAttribute('aria-live','polite');
        footer.appendChild(status);form.appendChild(footer);
        form.addEventListener('submit',async event=>{
          event.preventDefault();
          const message=input.value.trim();
          if(message.length<3||message.length>1500){
            status.textContent='Saisir entre 3 et 1 500 caractères.';return;
          }
          submit.disabled=true;status.textContent='Publication…';
          try {
            const response=await fetchFn('/api/hub-dash/orders/'+encodeURIComponent(order.id)+'/comment',{
              method:'POST',credentials:'include',
              headers:{Accept:'application/json','Content-Type':'application/json'},
              body:JSON.stringify({content:message,hub_stage_key:stageKey}),
            });
            const result=await response.json().catch(()=>({}));
            if(!response.ok) throw new Error(result.error||'Publication refusée');
            if(!isCurrent())return;
            await load();
          }catch(err){
            if(!isCurrent())return;
            status.textContent=err.message||'Publication impossible';
            submit.disabled=false;
          }
        });
        content.appendChild(form);
      }catch(err){
        if(!isCurrent())return;
        content.replaceChildren();
        content.appendChild(make(doc,'p','kmc-hub-journal-error',
          'Journal indisponible : '+(err.message||'accès impossible')));
      }
    }
    const openJournal=()=>{
      if(!content.hidden) return;
      content.hidden=false;
      heading.setAttribute('aria-expanded','true');
      heading.textContent='Journal de suivi · Masquer les notes';
      void load();
    };
    heading.addEventListener('click',()=>{
      if(content.hidden) return openJournal();
      content.hidden=true;
      heading.setAttribute('aria-expanded','false');
      heading.textContent='Journal de suivi · Voir les notes';
    });
    return {open:openJournal, section};
  }
  const smallRef = value => safe(value).slice(0, 8);
  const getPO = location => new URLSearchParams(safe(location && location.search)).get('po') || '';

  function requestJSON(fetchFn, url) {
    return Promise.resolve(fetchFn(url, {
      method: 'GET', credentials: 'include', headers: { Accept: 'application/json' },
    })).then(async response => {
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(body.error || 'Données indisponibles');
        error.status = response.status;
        throw error;
      }
      return body;
    });
  }


  // H4 #3998 : la directrice voit les tâches de TOUS les marchés sur /admin/hub.
  // Une seule file de supervision, intégrée aux branches existantes. Cette vue
  // ne déclenche aucune action métier : l'API serveur reste la seule vérité.
  async function renderDirectorQueue(host, { document:doc, fetch:fetchFn, user, renderEconomy } = {}) {
    if (!['admin', 'agent_hub'].includes(user && user.role) || !doc || typeof fetchFn !== 'function') return null;
    const existing=host.querySelector?.('[data-hub-director-todo]') || null;
    const panel=make(doc,'details','hlc-director');
    panel.setAttribute('data-hub-director-todo','');
    panel.open=true;
    panel.setAttribute('data-hub-director-state','loading');
    const heading=make(doc,'summary','hlc-director-summary','Direction Hub · Tous marchés · Chargement…');
    panel.appendChild(heading);
    const body=make(doc,'div','hlc-director-body','Chargement des tâches et de leur ancienneté…');
    body.setAttribute('role','status');
    panel.appendChild(body);
    if (!existing) host.appendChild(panel);
    try {
      const payload=await requestJSON(fetchFn,'/api/hub/director-todo');
      // Une navigation a pu détruire le poste. Ne rien injecter dans l'ancien document.
      if (host.isConnected === false || (!existing && panel.isConnected === false)) return null;
      if (payload.scope !== 'ALL_MARKETS' || !Array.isArray(payload.tasks)) throw new Error('Réponse direction Hub invalide');
      // Ne pas repeindre les cartes si la vérité métier n'a pas changé.
      // La date de génération seule ne doit jamais déclencher un saut de page.
      const signature=JSON.stringify([payload.tasks, payload.overdue_count]);
      if (existing && existing._directorSignature === signature) {
        existing.removeAttribute('data-hub-director-stale');
        existing.querySelector?.('[data-hub-director-refresh-error]')?.remove?.();
        return payload;
      }
      if (existing) {
        // Un clic en cours reste prioritaire : le prochain tick relira la vérité.
        if (doc.activeElement && existing.contains?.(doc.activeElement) && doc.activeElement.matches?.('input, textarea, select, [contenteditable="true"]')) {
          existing.setAttribute('data-hub-director-update-pending','true');
          return payload;
        }
        panel.open=existing.open;
        host.replaceChildren(panel);
      }
      panel._directorSignature=signature;
      panel.setAttribute('data-hub-director-state','ready');
      const retiredKinds=new Set(['PREPARE_BAG','CLOSE_BAG','DEPOSIT_BAG','BOX_BAGS']);
      const activeTasks=payload.tasks.filter(task=>!retiredKinds.has(task.kind));
      const legacyCount=payload.tasks.length-activeTasks.length;
      heading.textContent='Direction Hub · Tous marchés · '+activeTasks.length+
        ' tâche(s) · '+activeTasks.filter(task=>task.overdue).length+' alerte(s) ≥ 48 h';
      body.replaceChildren();
      // Une seule identité par dossier et marché ; les tâches restent distinctes.
      const groupOf=task=>['AUTHORIZE_COMMITMENT','AUTHORIZE_PAYMENT'].includes(task.kind)?'decide'
        : task.severity==='anomaly'||task.kind==='REVIEW_ANOMALY'||task.kind==='BLOCKED_BY_SHORTFALL'||task.owner==='responsable_hub'?'resolve':'control';
      const cases=new Map();
      activeTasks.forEach((task,index)=>{
        const subject=task.subject||{}, market=safe(task.market?.code||'—');
        const identity=['po_id','order_id','box_unit_id','parcel_unit_id','batch_key'].find(key=>subject[key]!=null&&safe(subject[key])!=='');
        const key=market+':'+(identity?identity+':'+safe(subject[identity]):'task:'+safe(task.id||task.kind)+':'+index);
        if(!cases.has(key))cases.set(key,{key,market,identity,ref:identity?safe(subject[identity]):'',tasks:[]});
        cases.get(key).tasks.push(task);
      });
      const dossiers=[...cases.values()];
      const specs=[['all','Tous'],['decide','À décider'],['control','À contrôler'],['resolve','À résoudre']];
      const matches=(d,key)=>key==='all'||d.tasks.some(task=>groupOf(task)===key);
      const pilot=make(doc,'section','kmc-hub-v3-pilotage');
      pilot.setAttribute('data-hub-v3-pilotage','');
      const metrics=make(doc,'div','kmc-hub-admin-stats');
      const metric=make(doc,'div','kmc-hub-admin-stat');
      metric.append(make(doc,'strong','',String(dossiers.length)),make(doc,'span','','Dossiers actifs'));
      metrics.appendChild(metric);
      const alertMetric=make(doc,'div','kmc-hub-admin-stat');
      alertMetric.append(make(doc,'strong','',String(dossiers.filter(d=>d.tasks.some(t=>t.overdue)).length)),make(doc,'span','','Dossiers en alerte ≥ 48 h'));
      metrics.appendChild(alertMetric);pilot.appendChild(metrics);
      const gestion=make(doc,'section','kmc-hub-v3-gestion');
      gestion.setAttribute('data-hub-v3-gestion','');
      const tabs=make(doc,'nav','kmc-hub-admin-tabs kmc-hub-direction-tabs');
      tabs.setAttribute('aria-label','Direction Hub');
      const filters=make(doc,'div','kmc-hub-admin-tabs kmc-hub-director-filters');
      const list=make(doc,'div','hlc-director-list');
      list.setAttribute('data-hub-director-list','');
      const buttons=[],filterButtons=[],entries=[];
      let selectedGroup=specs.some(([key])=>key===host._directionGroup)?host._directionGroup:'all';
      let selectedView=host._directionView||'pilotage';
      const apply=()=>{
        host._directionView=selectedView;host._directionGroup=selectedGroup;
        pilot.hidden=selectedView!=='pilotage';gestion.hidden=selectedView!=='gestion';
        for(const [key,button] of buttons){button.classList.toggle('is-active',key===selectedView);button.setAttribute('aria-pressed',String(key===selectedView));}
        for(const [key,button] of filterButtons){button.classList.toggle('is-active',key===selectedGroup);button.setAttribute('aria-pressed',String(key===selectedGroup));}
        for(const [d,node] of entries)node.hidden=!matches(d,selectedGroup);
        empty.hidden=dossiers.some(d=>matches(d,selectedGroup));
      };
      for(const [key,label] of [['pilotage','Pilotage'],['gestion','Gestion']]){
        const b=make(doc,'button','kmc-hub-admin-tab',label);b.type='button';b.setAttribute('data-hub-v3-view',key);
        b.addEventListener('click',()=>{selectedView=key;apply();});tabs.appendChild(b);buttons.push([key,b]);
      }
      for(const [key,label] of specs){
        const count=dossiers.filter(d=>matches(d,key)).length;
        const b=make(doc,'button','kmc-hub-admin-tab',label+' ('+count+')');b.type='button';b.setAttribute('data-hub-v3-filter',key);
        b.addEventListener('click',()=>{selectedGroup=key;selectedView='gestion';apply();});filters.appendChild(b);filterButtons.push([key,b]);
        if(key!=='all'){
          const card=make(doc,'button','kmc-hub-admin-stat');card.type='button';card.setAttribute('data-hub-v3-pilot-filter',key);
          card.append(make(doc,'strong','',String(count)),make(doc,'span','',label));
          card.addEventListener('click',()=>{selectedGroup=key;selectedView='gestion';apply();});metrics.appendChild(card);
        }
      }
      if(legacyCount){
        const notice=make(doc,'p','kmc-hub-action-explanation',legacyCount+' dossier(s) historiques à rapprocher. Consulter les preuves existantes ; aucun ancien geste de préparation n’est disponible.');
        notice.setAttribute('data-hub-legacy-review','');gestion.appendChild(notice);
      }
      const proofs=make(doc,'a','kmc-hub-app-branch','Preuves et documents administratifs');
      proofs.setAttribute('href',HUB_PATH+'?branch=administrative');
      proofs.setAttribute('data-hub-v3-proofs','');
      gestion.append(filters,list,proofs);
      // ECO owns both views; this host only mounts the authorized shared reader.
      if(user.role==='admin'&&typeof renderEconomy==='function'){
        const economy=make(doc,'details','kmc-hub-v42-economy');
        economy.setAttribute('data-hub-v42-economy','');
        economy.append(make(doc,'summary','kmc-hub-admin-tab','Finance & coûts'));
        const economicHost=make(doc,'div','kmc-hub-v42-economy-content');economy.append(economicHost);
        let loaded=false;
        economy.addEventListener('toggle',async()=>{
          host._directionEconomyOpen=economy.open;
          if(!economy.open||loaded)return;
          loaded=true;
          try{await renderEconomy(economicHost);}catch(e){loaded=false;economicHost.replaceChildren(make(doc,'p','hlc-director-empty','Données économiques indisponibles.'));}
        });
        gestion.append(economy);
        if(host._directionEconomyOpen)economy.open=true;
      }
      const opened=host._directionOpened||(host._directionOpened=new Set());
      for(const d of dossiers){
        const dossier=make(doc,'details','hlc-director-group');
        dossier.setAttribute('data-hub-v3-dossier',d.key);
        dossier.open=opened.has(d.key);
        dossier.addEventListener('toggle',()=>{if(dossier.open)opened.add(d.key);else opened.delete(d.key);});
        const summary=make(doc,'summary','hlc-director-group-heading');
        const identity=d.identity==='po_id'?'PO '+smallRef(d.ref):d.identity==='order_id'?'Commande '+smallRef(d.ref):d.tasks[0].missing||'Dossier Hub';
        summary.append(make(doc,'strong','',d.market+' · '+identity),make(doc,'span','hlc-director-group-count',d.tasks.length+' tâche(s)'));
        dossier.appendChild(summary);
        const rows=make(doc,'div','hlc-director-group-rows');
        for(const task of d.tasks){
          const row=make(doc,'div','hlc-director-task'+(task.overdue?' is-overdue':'')+
            (task.viewer_can_act===false?' is-readonly':''));
          row.setAttribute('data-hub-director-task',safe(task.kind||'TASK'));
          const market=safe(task.market&&task.market.code||'—');
          row.appendChild(make(doc,'strong','hlc-director-market',market));
          const detail=make(doc,'span','hlc-director-detail');
          detail.appendChild(make(doc,'strong','hlc-director-name',task.missing||task.kind||'Tâche Hub'));
          if (task.why) detail.appendChild(make(doc,'span','hlc-director-why',task.why));
          if (task.viewer_can_act===false) detail.appendChild(make(doc,'small','hlc-director-access',
            task.blocked_reason||'Action réservée à un profil habilité'));
          row.appendChild(detail);
          const age=task.age_hours == null?'Âge inconnu':
            task.age_hours>=48?Math.floor(task.age_hours/24)+' j':task.age_hours+' h';
          row.appendChild(make(doc,'span','hlc-director-age'+(task.overdue?' is-overdue':''),
            (task.overdue?'⚠ ':'')+age));
          if (/^[A-Z]{2}$/.test(market)) {
            const subject=task.subject||{};
            const id=(subject.po_id && /^[A-Za-z0-9-]{1,128}$/.test(String(subject.po_id)))
              ? 'po:'+String(subject.po_id)
              : (subject.order_id && /^[A-Za-z0-9-]{1,128}$/.test(String(subject.order_id)))
                ? 'order:'+String(subject.order_id) : '';
            const link=make(doc,'a','hlc-director-open',
              id.startsWith('po:')?(task.kind==='AUTHORIZE_COMMITMENT'?'Examiner l’engagement':task.kind==='AUTHORIZE_PAYMENT'?'Examiner le paiement':'Examiner la PO'):id.startsWith('order:')?'Examiner la commande':'Ouvrir le marché');
            const isDecision=['AUTHORIZE_COMMITMENT','AUTHORIZE_PAYMENT','SUBMIT_PO','RECORD_SENT','CONFIRM_PO'].includes(task.kind)&&id.startsWith('po:');
            link.setAttribute('href',isDecision
              ? HUB_PATH+'?branch=operations&sel='+encodeURIComponent(id)+'&decision='+(task.kind==='AUTHORIZE_COMMITMENT'?'commitment':task.kind==='AUTHORIZE_PAYMENT'?'payment':'buy')
              : '/admin/hub-live?view=execute&market='+encodeURIComponent(market)+(id?'&sel='+encodeURIComponent(id):''));
            row.appendChild(link);
          }

          rows.appendChild(row);
        }
        dossier.appendChild(rows);list.appendChild(dossier);entries.push([d,dossier]);
      }
      const empty=make(doc,'p','hlc-director-empty','Aucun dossier dans ce filtre.');
      list.appendChild(empty);
      // V42 : même en-tête de parcours à six étapes que les autres phases (lecture seule).
      if(globalThis.KomerceHubPhaseHeader)body.append(globalThis.KomerceHubPhaseHeader.render(doc,{active:'purchasing'}));
      body.append(tabs,pilot,gestion);apply();
      return payload;
    } catch(error) {
      if (error.status === 401 || error.status === 403) {
        // Autorité révoquée : le dernier Kanban est désormais interdit, pas simplement stale.
        host.replaceChildren();
        const notice=make(doc,'p','hlc-director-access-denied',
          'Accès expiré ou non autorisé. Rechargez votre session.');
        notice.setAttribute('role','alert');
        host.appendChild(notice);
      } else if (existing && existing.isConnected !== false) {
        // Conserver la dernière photo, clairement marquée périmée, jamais la remplacer par zéro.
        existing.setAttribute('data-hub-director-stale','true');
        let notice=existing.querySelector?.('[data-hub-director-refresh-error]');
        if (!notice) {
          notice=make(doc,'small','hlc-director-stale');
          notice.setAttribute('data-hub-director-refresh-error','');
          existing.appendChild(notice);
        }
        notice.textContent='Actualisation indisponible — données affichées non garanties à jour.';
      } else if (panel.isConnected !== false) {
        heading.textContent='Direction Hub · Tous marchés · Indisponible';
        body.textContent='La supervision ne peut pas être chargée : '+safe(error.message||error);
        panel.setAttribute('data-hub-director-state','error');
      }
      return null;
    }
  }

  // Le Hub est une entité centrale : ce tableau agrège TOUS les marchés
  // sans sélecteur de marché. Les opérations utilisent ensuite, si besoin,
  // le marché d'une commande pour cibler leur writer canonique.
  async function renderGlobalBoard(root, { document:doc, fetch:fetchFn, user, location = global.location } = {}) {
    if (!root || !doc || typeof fetchFn !== 'function') {
      throw new Error('hub_global_board_context_missing');
    }
    boardDisposers.get(root)?.();
    boardDisposers.delete(root);
    root.replaceChildren();
    const header = make(doc, 'div', 'kmc-hub-global-toolbar');
    const headerTitle = make(doc, 'strong', '', user?.role === 'market_operator'
      ? 'Commandes import · Mes marchés autorisés' : 'Toutes les commandes import · Tous les marchés');
    const headerCount = make(doc, 'span', 'kmc-hub-global-count', 'Chargement…');
    header.appendChild(headerTitle);
    header.appendChild(headerCount);
    root.appendChild(header);
    const search = make(doc, 'input', 'kmc-hub-app-search');
    search.type = 'search';
    search.placeholder = 'Rechercher une commande ou un marché';
    search.setAttribute('aria-label', search.placeholder);
    root.appendChild(search);
    const scroll = make(doc, 'div', 'kmc-hub-board-scroll');
    const table = make(doc, 'table', 'kmc-hub-board kmc-hub-global-table');
    table.setAttribute('aria-label', user?.role === 'market_operator'
      ? 'Suivi Hub, marchés autorisés' : 'Tableau central Hub, tous les marchés');
    const head = make(doc, 'thead');
    const titleRow = make(doc, 'tr');
    for (const label of ['Commande / Marché', 'PO', 'Fournisseur', 'Réception', 'Cartons', 'Départ', 'Reste à solder']) {
      titleRow.appendChild(make(doc, 'th', '', label));
    }
    head.appendChild(titleRow);
    table.appendChild(head);
    const body = make(doc, 'tbody');
    table.appendChild(body);
    scroll.appendChild(table);
    root.appendChild(scroll);

    const menu = make(doc, 'div', 'kmc-hub-board-menu');
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', 'Actions et preuves du Hub');
    menu.setAttribute('data-hub-global-menu', '');
    menu.hidden = true;
    root.appendChild(menu);

    const canOperate = ['admin', 'agent_hub'].includes(user && user.role);
    const marketReadOnly = user?.role === 'market_operator';
    let anchor;
    let menuSerial = 0;
    const closeMenu = () => {
      menu.hidden = true;
      menu.setAttribute('data-hub-request', String(++menuSerial));
      anchor?.clear();
    };
    const openMenu = (order, label, value, event) => {
      // Ce menu appartient à UNE étape. Aucun lien universel injecté à toutes
      // les cellules avant la lecture de l'autorité métier.
      const requestId = String(++menuSerial);
      menu.setAttribute('data-hub-request', requestId);
      menu.replaceChildren();
      menu.scrollTop = 0;
      menu.classList.remove('is-editing','is-sourcing-inline','is-purchasing-flow');
      menu.removeAttribute('data-hub-menu-stage-state');
      menu.appendChild(make(doc, 'strong', 'kmc-hub-board-menu-title',
        order.reference + ' · ' + label));
      menu.appendChild(make(doc, 'p', 'kmc-hub-board-menu-summary', value));
      const stageKey = ({ PO:'po', Fournisseur:'supplier', Réception:'reception', Cartons:'cartons', Départ:'departure', 'Reste à solder':'remaining' })[label];
      const state = stageKey && order.stage_states && order.stage_states[stageKey];
      const locked = state === 'locked' || state === 'complete';
      menu.setAttribute('data-hub-menu-stage-state', state || 'unknown');
      if (stageKey === order.current_key && order.current_phase) {
        menu.appendChild(make(doc, 'p', 'kmc-hub-board-menu-current',
          '▶ Étape actuelle · ' + order.current_phase + ' — ' + (order.current_status || 'À vérifier')));
        if (order.current_detail && !safe(order.remaining_detail).includes(order.current_detail)) {
          menu.appendChild(make(doc,'p','kmc-hub-board-menu-summary',order.current_detail));
        }
        if (order.current_expected) {
          menu.appendChild(make(doc, 'p', 'kmc-hub-board-menu-expected',
            'Attendu : ' + order.current_expected));
        }
      }
      if (stageKey && order.stage_notes && order.stage_notes[stageKey]) {
        menu.appendChild(make(doc, 'p', 'kmc-hub-board-menu-summary', order.stage_notes[stageKey]));
      }
      if (locked) {
        menu.appendChild(make(doc, 'p', 'kmc-hub-action-explanation',
          '✓ Étape terminée et verrouillée : consultation des faits uniquement. Aucune réouverture depuis ce tableau.'));
      }
      const close = make(doc, 'button', 'kmc-hub-board-menu-action is-dismiss', 'Fermer');
      close.type = 'button';
      close.addEventListener('click', closeMenu);
      menu.appendChild(close);
      menu.hidden = false;
      if (locked) {
        // Le geste physique attesté est irréversible ; le détail reste consultable.
      } else if (canOperate && global.KomerceHubContextActions) {
        global.KomerceHubContextActions.operations(menu, {
          doc, fetch:fetchFn, user, order, stage:label,
        });
      } else {
        menu.appendChild(make(doc, 'p', 'kmc-hub-action-explanation',
          !canOperate
            ? 'Consultation seule : cette étape ne peut pas être modifiée avec ce profil.'
            : 'Les actions de cette étape ne sont pas chargées. Actualiser la page.'));
      }
      const journal=mountStageJournal(menu, {doc, fetch:fetchFn, user, order, stageKey,
        isCurrent:()=>!menu.hidden && menu.getAttribute('data-hub-request')===requestId});
      if (locked && canOperate && journal) {
        // Un commentaire de suivi n'est jamais une réouverture d'étape.
        const comment=make(doc,'button','kmc-hub-board-menu-action is-comment','Ajouter un commentaire à cette étape');
        comment.type='button';
        comment.setAttribute('data-hub-completed-comment','');
        comment.addEventListener('click',()=>{
          menu.classList.add('is-editing');
          journal.open();
          anchor.move();
        });
        menu.insertBefore(comment,journal.section);
      }
      anchor.select(event?.currentTarget);
      menu.querySelector?.('a,button')?.focus?.({preventScroll:true});
    };
    anchor=anchoredMenu(menu,scroll,doc,closeMenu);
    installMenuDismiss(root, doc, menu, closeMenu, anchor.move, anchor.restoreFocus);

    let rows = [];
    let poRows = null;
    let poMode = false;
    let pilotRequest = 0;
    const receiveRefs=new Map();
    const boxCreateKeys=new Map(),hubVerifiedBoxes={};
    let activeBoxDetails=null;
    const updatePORows=new Map();
    const orderHeader = headerTitle.textContent;
    const setHeaders = labels => {
      titleRow.replaceChildren();
      labels.forEach(label => titleRow.appendChild(make(doc,'th','',label)));
    };
    const renderPOs = () => {
      body.replaceChildren();
      updatePORows.clear();
      const term=safe(search.value).trim().toLocaleLowerCase('fr');
      const filtered=(poRows || []).filter(p => !p.cancelled && [p.reference,p.market,p.supplier,...(p.order_references || [])]
        .some(v=>safe(v).toLocaleLowerCase('fr').includes(term)));
      headerCount.textContent=filtered.length+' PO';
      setHeaders(['PO / Fournisseur','Commandes associées','Achat','Réception','COMBOX','Départ']);
      if (!filtered.length) {
        const tr=make(doc,'tr'), td=make(doc,'td','','Aucune PO correspondante.');
        td.colSpan=6;tr.appendChild(td);body.appendChild(tr);return;
      }
      for (const p of filtered) {
        const tr=make(doc,'tr');tr.setAttribute('data-hub-pilot-po',p.id);
        const identity=make(doc,'td');
        identity.appendChild(make(doc,'strong','',p.reference));
        identity.appendChild(make(doc,'small','',p.market+' · '+(p.supplier||'Fournisseur non renseigné')));
        tr.appendChild(identity);
        const linked=make(doc,'td'), details=make(doc,'details');
        details.appendChild(make(doc,'summary','',p.order_count+' commande(s) · '+p.ordered+' unité(s)'));
        for(const ref of p.order_references || []) details.appendChild(make(doc,'div','',ref));
        linked.appendChild(details);tr.appendChild(linked);
        const purchase=make(doc,'td'), purchaseDetails=make(doc,'details');
        const purchaseLabel=({draft:'Engagement à valider',validation:'Engagement validé · à soumettre',engaged:'Envoi à attester',sent:'Suivi fournisseur',received:'Réception constatée'})[p.purchase_step] || PO_STAGE[p.purchase_stage] || 'À vérifier';
        const purchaseSummary=make(doc,'summary','',purchaseLabel);
        purchaseDetails.appendChild(purchaseSummary);
        const purchaseHost=make(doc,'div','kmc-hub-inline-purchase');
        purchaseHost.setAttribute('data-hub-inline-purchase',p.id);
        purchaseDetails.appendChild(purchaseHost);
        let handle=null, loading=false;
        purchaseDetails.addEventListener('toggle',async()=>{
          if(!purchaseDetails.open || loading || handle?.busy())return;
          loading=true;
          try{
            if(handle){await handle.reload();return;}
            const module=global.KomerceCanonicalOperationsWorkspace;
            if(!module?.mountPurchaseActions)throw new Error('Module achats indisponible');
            purchaseHost.replaceChildren(make(doc,'p','','Chargement du dossier…'));
            handle=await module.mountPurchaseActions(purchaseHost,{
              document:doc,fetch:fetchFn,user,marketCode:p.market,poId:p.id,
              onChange:refreshRow,
            });
          }catch(error){purchaseHost.replaceChildren(make(doc,'p','','Dossier achat indisponible : '+error.message));handle=null;}
          finally{loading=false;}
        });
        purchase.appendChild(purchaseDetails);tr.appendChild(purchase);
        const reception=make(doc,'td'), receiptDetails=make(doc,'details');
        const quantity=p.received+' / '+p.expected+' reçus';
        const receiptSummary=make(doc,'summary','',quantity+(p.missing?' · '+p.missing+' attendus':'')+(p.anomalies?' · '+p.anomalies+' écarts':''));
        receiptDetails.appendChild(receiptSummary);
        const receiptHost=make(doc,'div','kmc-hub-inline-reception');
        receiptHost.setAttribute('data-hub-inline-reception',p.id);
        receiptDetails.appendChild(receiptHost);
        let current=p, receiptHandle=null, receiptLoading=false;
        const refreshRow=async()=>{
          const data=await requestJSON(fetchFn,'/api/hub/board?view=po');
          if(data.scope!=='HUB_GLOBAL'||!Array.isArray(data.purchase_orders))throw Error('Projection PO indisponible');
          poRows=data.purchase_orders;
          for(const [id,update] of updatePORows)update(poRows.find(row=>row.id===id));
        };
        const updateRow=fresh=>{
          if(!fresh){purchaseSummary.textContent='PO indisponible';receiptSummary.textContent='PO indisponible';return;}
          current=fresh;
          purchaseSummary.textContent=({draft:'Engagement à valider',validation:'Engagement validé · à soumettre',engaged:'Envoi à attester',sent:'Suivi fournisseur',received:'Réception constatée'})[fresh.purchase_step] || PO_STAGE[fresh.purchase_stage] || 'À vérifier';
          receiptSummary.textContent=fresh.received+' / '+fresh.expected+' reçus'+(fresh.missing?' · '+fresh.missing+' attendus':'')+(fresh.anomalies?' · '+fresh.anomalies+' écarts':'');
          boxSummary.textContent=boxLabel(fresh);
          departureSummary.textContent=departureLabel(fresh);
        };
        receiptDetails.addEventListener('toggle',async()=>{
          if(!receiptDetails.open||receiptLoading||receiptHandle?.busy())return;
          if(!current.sent&&!(current.received>0)){
            receiptHost.replaceChildren(make(doc,'p','','Achat / envoi à vérifier.'));return;
          }
          receiptLoading=true;
          try{
            if(receiptHandle){await receiptHandle.reload();return;}
            const module=global.KomerceCanonicalOperationsWorkspace;
            if(!module?.mountReceptionActions)throw Error('Module réception indisponible');
            receiptHost.replaceChildren(make(doc,'p','','Chargement de la réception…'));
            receiptHandle=await module.mountReceptionActions(receiptHost,{
              document:doc,fetch:fetchFn,user,marketCode:p.market,poId:p.id,receiveRefs,onChange:refreshRow,
            });
          }catch(error){receiptHost.replaceChildren(make(doc,'p','','Réception indisponible : '+error.message));receiptHandle=null;}
          finally{receiptLoading=false;}
        });
        reception.appendChild(receiptDetails);tr.appendChild(reception);
        const boxCell=make(doc,'td'),boxDetails=make(doc,'details');
        const boxLabel=row=>row.boxed_quantity==null?'Préparation COMBOX':row.boxed_quantity+' / '+row.received+' en COMBOX · '+row.box_count+' carton(s)';
        const boxSummary=make(doc,'summary','',boxLabel(p));
        boxDetails.appendChild(boxSummary);
        const boxHost=make(doc,'div','kmc-hub-inline-boxes');
        boxHost.setAttribute('data-hub-inline-combox',p.id);
        boxDetails.appendChild(boxHost);
        let boxHandle=null,boxLoading=false;
        boxDetails.addEventListener('toggle',async()=>{
          if(!boxDetails.open||boxLoading||boxHandle?.busy())return;
          if(activeBoxDetails&&activeBoxDetails!==boxDetails)activeBoxDetails.open=false;
          activeBoxDetails=boxDetails;
          if(!(current.received>0)){
            boxHost.replaceChildren(make(doc,'p','','Aucun article reçu pour cette PO.'));return;
          }
          boxLoading=true;
          try{
            if(boxHandle){await boxHandle.reload();return;}
            const module=global.KomerceCanonicalOperationsWorkspace;
            if(!module?.mountBoxActions)throw Error('Module COMBOX indisponible');
            boxHost.replaceChildren(make(doc,'p','','Chargement des COMBOX…'));
            boxHandle=await module.mountBoxActions(boxHost,{
              document:doc,fetch:fetchFn,user,marketCode:p.market,poId:p.id,boxCreateKeys,hubVerifiedBoxes,onChange:refreshRow,
            });
          }catch(error){boxHost.replaceChildren(make(doc,'p','','COMBOX indisponibles : '+error.message));boxHandle=null;}
          finally{boxLoading=false;}
        });
        boxCell.appendChild(boxDetails);tr.appendChild(boxCell);
        const departure=make(doc,'td'),departureDetails=make(doc,'details');
        const departureLabel=row=>row.handed_quantity==null?'Départ Hub':row.handed_quantity+' / '+row.expected+' remis · '+row.dispatched_quantity+' sorti(s)';
        const departureSummary=make(doc,'summary','',departureLabel(p));
        departureDetails.appendChild(departureSummary);
        const departureHost=make(doc,'div','kmc-hub-inline-departure');
        departureHost.setAttribute('data-hub-inline-departure',p.id);
        departureDetails.appendChild(departureHost);
        let departureHandle=null,departureLoading=false;
        departureDetails.addEventListener('toggle',async()=>{
          if(!departureDetails.open||departureLoading||departureHandle?.busy())return;
          if(activeBoxDetails&&activeBoxDetails!==departureDetails)activeBoxDetails.open=false;
          activeBoxDetails=departureDetails;
          if(!(current.received>0)){
            departureHost.replaceChildren(make(doc,'p','','Aucun article reçu pour cette PO.'));return;
          }
          departureLoading=true;
          try{
            if(departureHandle){await departureHandle.reload();return;}
            const module=global.KomerceCanonicalOperationsWorkspace;
            if(!module?.mountDepartureActions)throw Error('Module départ indisponible');
            departureHost.replaceChildren(make(doc,'p','','Chargement du départ…'));
            departureHandle=await module.mountDepartureActions(departureHost,{
              document:doc,fetch:fetchFn,user,marketCode:p.market,poId:p.id,hubVerifiedBoxes,onChange:refreshRow,
            });
          }catch(error){departureHost.replaceChildren(make(doc,'p','','Départ indisponible : '+error.message));departureHandle=null;}
          finally{departureLoading=false;}
        });
        departure.appendChild(departureDetails);tr.appendChild(departure);
        updatePORows.set(p.id,updateRow);
        body.appendChild(tr);
      }
    };
    // Poste PO opérationnel par défaut ; ancienne lecture accessible en secours.
    // Les ateliers canoniques restent les seuls writers. Aucun état métier local.
    const visualPO = (canOperate || marketReadOnly) && new URLSearchParams(safe(location?.search)).get('ux')!=='legacy';
    let visualScannerPanel=null, visualScannerDock=null, visualScannerHost=null, visualHost, visualFoot, visualTitle, visualTabs, visualBoard, visualPanels, visualChrome, visualControls, visualMarketSelect, visualConnectionNotice, visualActive=null,visualMarket='ALL',visualView='board',visualMarkets=[],visualWork=null,visualOrders=null,visualRelay=null;
    // Ne jamais exposer la table historique pendant la première lecture PO.
    // Exécuté synchroniquement avant toute attente réseau ou paint.
    const visualLoading=visualPO?make(doc,'section','kmc-hub-po-loading'):null;
    if(visualLoading){
      header.hidden=true;search.hidden=true;scroll.hidden=true;
      visualLoading.setAttribute('role','status');visualLoading.setAttribute('aria-live','polite');
      visualLoading.appendChild(make(doc,'p','','Chargement du Hub…'));
      root.appendChild(visualLoading);
    }
    const visualOpen=new Map();
    const initialParams=new URLSearchParams(safe(location?.search));
    const initialPO=/^po:[A-Za-z0-9-]{1,128}$/.test(initialParams.get('sel')||'')?initialParams.get('sel').slice(3):null;
    const initialDecision=canOperate && ['commitment','payment','review','variance','buy'].includes(initialParams.get('decision'))?initialParams.get('decision'):null;
    const initialMarket=initialParams.get('market');
    const marketQuery=marketReadOnly && initialMarket ? '&market='+encodeURIComponent(initialMarket) : '';
    const visualBoardEndpoint='/api/hub/board?view=po'+marketQuery;
    // Même route et même tableau des commandes en complément du Kanban ;
    // les commandes non encore rattachées à une PO restent consultables.
    const boardHref=HUB_PATH+'?branch=operations'+(marketReadOnly&&initialMarket?'&market='+encodeURIComponent(initialMarket):'');
    let initialSelectionHandled=false;
    const visualLanes=['Engagement','Soumission','Envoi fournisseur','Confirmation & suivi','Réception & QR','Bilan PO'];
    const poNoteStages=['commitment','submission','send','confirmation','reception','summary'];
    function createPONotes(p){
      const panel=make(doc,'details','kmc-hub-po-v8-proofs');
      panel.setAttribute('data-hub-po-notes','');
      panel.appendChild(make(doc,'summary','','Notes'));
      const body=make(doc,'div','kmc-hub-journal-content');
      const select=make(doc,'select','');select.setAttribute('aria-label','Étape de la note');
      const list=make(doc,'div','kmc-hub-journal-list');
      const form=make(doc,'form','kmc-hub-journal-form');
      const input=make(doc,'textarea','kmc-hub-journal-textarea');input.rows=2;input.required=true;input.minLength=3;input.maxLength=1500;input.placeholder='Ajouter une note';input.setAttribute('aria-label','Note interne');
      const submit=make(doc,'button','kmc-hub-journal-publish','Publier');submit.type='submit';
      const status=make(doc,'span','kmc-hub-journal-feedback');status.setAttribute('role','status');
      form.append(input,submit,status);body.append(select,list,form);panel.appendChild(body);
      let active=-1,request=0,selectedStage='';const drafts=new Map();
      const url=key=>'/api/purchasing/po/'+encodeURIComponent(p.id)+'/stage-notes/'+key;
      const load=async()=>{
        const key=select.value;if(!key)return;
        const ticket=++request;
        try{
          const data=await requestJSON(fetchFn,url(key));if(ticket!==request)return;
          list.replaceChildren();
          for(const note of data.notes||[]){
            const row=make(doc,'div','kmc-hub-journal-item');
            row.append(make(doc,'small','kmc-hub-journal-meta',note.author_name+' · '+new Date(note.created_at).toLocaleString('fr-FR')),make(doc,'p','kmc-hub-journal-note',note.body));
            list.appendChild(row);
          }
          status.textContent='';
        }catch(err){if(ticket===request){list.replaceChildren();status.textContent=err.message||'Notes indisponibles';}}
      };
      panel.addEventListener('toggle',()=>{if(panel.open)void load();});
      select.addEventListener('change',()=>{if(selectedStage)drafts.set(selectedStage,input.value);selectedStage=select.value;input.value=drafts.get(selectedStage)||'';void load();});
      form.addEventListener('submit',async event=>{
        event.preventDefault();const key=select.value,content=input.value.trim();
        if(!key||content.length<3||content.length>1500||submit.disabled)return;
        submit.disabled=true;select.disabled=true;
        try{
          const response=await fetchFn(url(key),{method:'POST',credentials:'include',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({content})});
          const data=await response.json();if(!response.ok)throw Error(data.error||'Publication refusée');
          drafts.delete(key);input.value='';await load();
        }catch(err){status.textContent=err.message||'Publication impossible';}
        finally{submit.disabled=false;select.disabled=false;}
      });
      return {panel,sync(stage){
        if(stage===active||submit.disabled)return;
        const old=select.value;if(old)drafts.set(old,input.value);active=stage;select.replaceChildren();
        poNoteStages.forEach((key,i)=>{if(i<=stage){const option=make(doc,'option','',visualLanes[i]);option.value=key;select.appendChild(option);}});
        select.value=poNoteStages.indexOf(old)>=0&&poNoteStages.indexOf(old)<=stage?old:poNoteStages[stage]||'';
        selectedStage=select.value;input.value=drafts.get(selectedStage)||'';
        panel.hidden=stage<0;
        if(panel.open)void load();
      }};
    }
    // V42 : six colonnes de la maquette. Le sous-titre dit qui agit (Actions) et qui consulte (Consultation).
    const isDirection=user?.role!=='agent_hub';
    const workLanes=[
      {key:'orders',label:'Commandes clients',kind:'orders'},
      {key:'purchasing',label:'Achats',stages:[0,1,2,3],role:isDirection?'Responsable Hub · Actions':'Responsable Hub · Consultation'},
      {key:'hub_receipt',label:'Réception Hub',stages:[4],role:isDirection?'Agents Hub · Consultation':'Agents Hub · Actions'},
      {key:'packing',label:'Emballage',kind:'boxes',role:isDirection?'Agents Hub · Consultation':'Agents Hub · Actions'},
      {key:'shipping',label:'Expédition',kind:'departure',role:isDirection?'Agents Hub · Consultation':'Agents Hub · Actions'},
      {key:'relay_receipt',label:'Réception Relais',kind:'relay',role:'Agents Relais · Consultation'},
    ];
    const railLabel=rail=>rail==='SEA_STANDARD'?'M – Maritime':rail==='AIR_EXPRESS'?'A – Aérien express':'À affecter';
    const visualStage=p=>{
      if(p.physical_settled===true)return 5;
      if(p.reception_complete)return 4;
      if(p.received>0 || p.purchase_step==='received' || ['confirmed','partially_received','hub_received'].includes(p.purchase_stage))return 4;
      const step=({draft:0,validation:1,engaged:2,sent:3})[p.purchase_step];
      if(step!=null)return step;
      // Le marché ne reçoit pas les autorisations centrales : les étapes
      // affichées sont les faits de la portion locale, sans faux engagement validé.
      return marketReadOnly ? ({draft:0,issued_not_sent:2,sent:3})[p.purchase_stage]??-1 : -1;
    };
    // Le scan d'entrée identifie uniquement le dossier, sans mutation métier.
    const displayPORef=p=>{const ref=safe(p.reference).trim();return !ref||/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(ref)?p.market+' · PO non disponible':ref.startsWith(p.market+'-')?ref:p.market+'-'+ref;};
    const poHealth=p=>p.anomalies>0||(p.exceptions||[]).length>0||visualStage(p)<0?'issue':'unknown';
    const healthLabel=p=>poHealth(p)==='issue'?'Souci à traiter':'Délai non qualifié';
    const receiptDate=p=>{const dates=(p.receipt_evidence||[]).map(r=>r.received_at).filter(d=>d&&Number.isFinite(Date.parse(d))).sort((a,b)=>Date.parse(b)-Date.parse(a));return dates[0]?new Date(dates[0]).toLocaleDateString('fr-FR',{day:'numeric',month:'short'}):null;};
    // Date d'un fait de la PO, et non date de naissance de l'exception.
    const lastPOFact=p=>{
      const facts=[['Envoi fournisseur',p.sent_at],['Confirmation fournisseur',p.confirmed_at],...(p.receipt_evidence||[]).map(r=>['Réception',r.received_at])];
      const latest=facts.filter(([,date])=>date&&Number.isFinite(Date.parse(date))).sort((a,b)=>Date.parse(b[1])-Date.parse(a[1]))[0];
      return latest?latest[0]+' · '+new Date(latest[1]).toLocaleDateString('fr-FR',{day:'numeric',month:'short',year:'numeric'}):null;
    };
    // Le focus d'un bouton ou d'un filtre ne doit jamais immobiliser le Kanban.
    const editingPO=()=>{
      const element=doc.activeElement;
      return Boolean(element && root.contains?.(element) &&
        element.closest?.('.kmc-hub-po-v8-actions') &&
        element.matches?.('input:not([type="button"]):not([type="submit"]), textarea, select, [contenteditable="true"]'));
    };
    let visualSignature=null, visualRead=null;
    const visualRefresh=async({background=false}={})=>{
      if(visualRead)return visualRead;
      visualRead=(async()=>{
        const data=await requestJSON(fetchFn,visualBoardEndpoint);
        if(data.scope!=='HUB_GLOBAL'||!Array.isArray(data.purchase_orders))throw Error('Projection PO indisponible');
        if(marketReadOnly && (data.audience!=='MARKET_SCOPED' ||
          data.purchase_orders.some(p=>p.market_scoped!==true)))throw Error('Projection marché invalide');
        if(root.isConnected===false)return null;
        const signature=JSON.stringify([data.purchase_orders,data.markets||[],data.logistics_work??null,data.customer_orders_pending??null,data.relay_reception??null]);
        if(background&&signature===visualSignature&&!headerCount.hasAttribute('data-hub-v8-stale')&&!root.hasAttribute('data-hub-v8-access-denied'))return data;
        // Ne pas remplacer les actions pendant une saisie ou une mutation.
        const active=visualOpen.get(visualActive);
        if(background&&(active?.loading||active?.handle?.busy?.()||editingPO()))return null;
        poRows=data.purchase_orders;
        visualMarkets=Array.isArray(data.markets)?data.markets:[];
        visualWork=Array.isArray(data.logistics_work)?data.logistics_work:null;
        visualOrders=Array.isArray(data.customer_orders_pending)?data.customer_orders_pending:null;
        visualRelay=Array.isArray(data.relay_reception)?data.relay_reception:null;
        renderVisualPO();
        if(background&&active?.handle&&!active.loading&&!active.handle.busy?.()){
          await active.handle.reload?.();
        }
        visualSignature=signature;
        return data;
      })();
      try{return await visualRead;}
      catch(error){
        if(marketReadOnly){
          // Un refus ou une projection inattendue ne doit jamais laisser
          // consultable le dernier dossier d'un droit révoqué.
          poRows=[];rows=[];visualMarkets=[];visualWork=null;visualOrders=null;visualRelay=null;visualSignature=null;
          for(const entry of visualOpen.values())entry.panel.remove();
          visualOpen.clear();visualActive=null;
          if(visualHost)visualHost.hidden=true;
          header.hidden=false;search.hidden=true;
          root.setAttribute('data-hub-v8-access-denied','true');
        }
        throw error;
      }finally{visualRead=null;}
    };
    const visualSelect=id=>{
      visualActive=id;
      renderVisualPO();
    };
    // Un dossier logistique porte sur un marché, et non sur une PO.
    // Les groupes relais/rail sont construits par les adaptateurs canoniques.
    const openLogistics=(market,kind,railFilter,work)=>{
      const id='logistics:'+market+':'+kind+(railFilter===undefined?'':':'+railFilter)+(work?':'+work.group_key:'');
      if(!visualOpen.has(id)){
        const panel=make(doc,'section','kmc-hub-po-v8-panel');
        const summary=make(doc,'div','kmc-hub-po-v8-summary');
        const actions=make(doc,'div','kmc-hub-po-v8-actions');
        panel.append(summary,actions);visualPanels.appendChild(panel);
        visualOpen.set(id,{kind,market,railFilter,groupKey:work?.group_key,id,panel,summary,actions,handle:null,loading:false,
          po:{reference:(kind==='boxes'?'COMBOX':'Expédition')+' · '+market+(work?' · '+work.relay_code:'')+(railFilter===undefined?'':railFilter==='SEA_STANDARD'?' · Maritime':railFilter==='AIR_EXPRESS'?' · Aérien':' · À affecter')}});
      }
      visualSelect(id);
    };
    // V42 : les cartes transversales ouvrent un dossier dans le même poste.
    function openSupplement(kind,record,members=[]){
      const key=kind==='customer'?'customer:'+record.market+':'+record.order_ref:
        'arrival:'+JSON.stringify([record.reference,...members.map(p=>poTabKey(p)).sort()]);
      if(!visualOpen.has(key)){
        const panel=make(doc,'section','kmc-hub-po-v8-panel');
        const summary=make(doc,'div','kmc-hub-po-v8-summary');
        const actions=make(doc,'div','kmc-hub-po-v8-actions');
        const content=make(doc,'div','kmc-hub-v42-supplement');
        actions.appendChild(content);
        panel.append(summary,actions);visualPanels.appendChild(panel);
        visualOpen.set(key,{kind,id:key,panel,summary,actions,content,
          po:{reference:kind==='customer'?record.order_ref:receiptDisplayRef(record.reference)},
          record,members:members.map(p=>poTabKey(p)),handle:null,loading:false});
      }
      visualSelect(key);
    }
    function supplementalHeader(entry,title,context,facts,states){
      const identity=make(doc,'div','');
      identity.append(make(doc,'small','kmc-hub-po-v8-muted',context),make(doc,'h2','',title));
      const head=make(doc,'div','kmc-hub-po-v8-dossier-head');
      head.append(identity,compactMetrics(facts,'data-hub-supplement-metrics'));
      entry.summary.replaceChildren(head);
      const journey=global.KomerceHubPhaseHeader;
      if(journey)entry.summary.appendChild(journey.render(doc,{states,compact:true}));
    }
    function renderCustomerDossier(entry){
      const {record}=entry;
      const row=(visualOrders||[]).find(o=>o.market===record.market&&o.order_ref===record.order_ref);
      const detail=row?.detail;
      supplementalHeader(entry,'Commande '+record.order_ref,'Commandes clients · '+record.market+' · Lecture seule',
        [['Commandés',detail?.ordered],['En PO',detail?.in_po],['À rattacher',row?.articles]],
        row?{orders:'current',purchasing:detail?.in_po>0?'current':'upcoming',hub_receipt:'unknown',packing:'unknown',shipping:'unknown',relay_receipt:'unknown'}:{});
      entry.content.replaceChildren();
      if(!row){entry.content.appendChild(make(doc,'p','','Commande sortie de la file à rattacher ou indisponible dans ce périmètre.'));return;}
      const layout=make(doc,'div','kmc-hub-v42-customer-layout');
      const articles=make(doc,'section','kmc-hub-po-receipt');
      articles.setAttribute('data-hub-customer-dossier','');
      articles.appendChild(make(doc,'h3','','Articles import'));
      if(Array.isArray(detail?.items)&&detail.items.length){
        const table=make(doc,'table','kmc-hub-po-receipt-table');
        table.setAttribute('role','table');
        const thead=make(doc,'thead',''),hr=make(doc,'tr',''),tbody=make(doc,'tbody','');
        for(const label of ['Article','Commandé','En PO','Libre','À sourcer']){
          const th=make(doc,'th','',label);th.setAttribute('scope','col');hr.appendChild(th);
        }
        thead.appendChild(hr);table.append(thead,tbody);
        for(const item of detail.items){
          const tr=make(doc,'tr',''),cell=make(doc,'td','');
          cell.appendChild(make(doc,'strong','',projected(item.product)));
          for(const ref of item.po_references||[]){
            const linked=(poRows||[]).filter(p=>!p.cancelled&&p.market===row.market&&p.reference===ref&&(p.order_references||[]).includes(row.order_ref));
            if(linked.length===1){
              const btn=make(doc,'button','kmc-hub-app-branch',displayPORef(linked[0]));btn.type='button';
              btn.addEventListener('click',()=>visualSelect(createVisualEntry(linked[0])));cell.appendChild(btn);
            }else cell.appendChild(make(doc,'small','kmc-hub-po-v8-muted',ref));
          }
          tr.append(cell,...[item.ordered,item.in_po,item.free,item.to_source].map(v=>make(doc,'td','',projected(v))));
          tbody.appendChild(tr);
        }
        articles.appendChild(table);
      }else articles.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Détail des articles : Non disponible'));
      const side=make(doc,'div','kmc-hub-v42-customer-side');
      const client=make(doc,'section','kmc-hub-po-v8-order-card');
      client.append(make(doc,'h3','','Client'),make(doc,'p','','Marché : '+row.market),make(doc,'p','kmc-hub-po-v8-muted','Identité : Non disponible'));
      const payment=make(doc,'section','kmc-hub-po-v8-order-card');
      payment.append(make(doc,'h3','','Paiement'),make(doc,'p','kmc-hub-po-v8-muted','Attestation, montant et mode : Non disponible'));
      side.append(client,payment);layout.append(articles,side);entry.content.appendChild(layout);
    }
    function renderArrivalDossier(entry,all){
      const pos=all.filter(p=>entry.members.includes(poTabKey(p))&&(p.receipt_evidence||[]).some(r=>r.reference===entry.record.reference));
      const sum=key=>pos.length&&pos.every(p=>Number.isSafeInteger(p[key])&&p[key]>=0)?pos.reduce((n,p)=>n+p[key],0):null;
      const journey=global.KomerceHubPhaseHeader;
      const projectedStates=journey?pos.map(p=>journey.projectPurchaseOrder(p)):[];
      const states=journey?Object.fromEntries(journey.PHASES.map(phase=>{
        const values=projectedStates.map(s=>s[phase.key]);
        return [phase.key,!values.length?'unknown':values.every(v=>v==='done')?'done':values.includes('critical')?'critical':values.includes('warning')?'warning':values.includes('current')||values.includes('done')?'current':values.every(v=>v==='upcoming')?'upcoming':'unknown'];
      })):{};
      supplementalHeader(entry,'Arrivage '+receiptDisplayRef(entry.record.reference),'Hub · Réception groupée',
        [['PO',pos.length],['Attendus',sum('expected')],['Reçus',sum('received')],['Reliquat',sum('missing')]],states);
      if(!entry.groupList){
        entry.groupList=make(doc,'section','kmc-hub-po-receipt');
        entry.groupList.setAttribute('data-hub-arrival-dossier','');
        entry.groupActions=make(doc,'section','kmc-hub-po-receipt');
        entry.content.append(entry.groupList,entry.groupActions);
      }
      entry.groupList.replaceChildren(make(doc,'h3','','Bons de commande de cet arrivage'));
      if(!pos.length)entry.groupList.appendChild(make(doc,'p','','Arrivage indisponible dans ce périmètre.'));
      const busy=()=>Boolean(entry.loading||entry.handle?.busy?.()||editingPO());
      for(const p of pos){
        const card=make(doc,'div','kmc-hub-po-v42-arrival-row');
        const identity=make(doc,'div','');identity.append(make(doc,'strong','',displayPORef(p)),
          make(doc,'small','kmc-hub-po-v8-muted',[p.market,p.supplier||'Non disponible'].join(' · ')));
        const button=make(doc,'button','kmc-hub-app-branch',user?.role==='agent_hub'&&visualStage(p)===4?'Réceptionner cette PO':'Consulter la PO');
        button.type='button';button.setAttribute('data-hub-arrival-po',displayPORef(p));
        button.disabled=busy()&&entry.selected!==poTabKey(p);
        button.addEventListener('click',()=>{
          if(busy())return;
          if(user?.role!=='agent_hub'||visualStage(p)!==4){visualSelect(createVisualEntry(p));return;}
          if(entry.selected===poTabKey(p)&&entry.handle)return;
          entry.selected=poTabKey(p);entry.handle=null;entry.groupActions.replaceChildren();renderVisualPO();
        });
        card.append(identity,compactMetrics([['Attendus',p.expected],['Reçus',p.received],['Reliquat',p.missing]]),button);
        entry.groupList.appendChild(card);
      }
      if(visualActive!==entry.id)return;
      const selected=pos.find(p=>poTabKey(p)===entry.selected);
      if(!selected||visualStage(selected)!==4){
        if(!busy()){
          entry.handle=null;entry.selected=null;
          entry.groupActions.replaceChildren(make(doc,'p','kmc-hub-po-v8-muted',user?.role==='agent_hub'?'Sélectionner une PO pour enregistrer sa réception. Chaque validation reste propre à cette PO.':'Consultation uniquement. Les agents Hub enregistrent chaque réception.'));
        }
        return;
      }
      if(entry.loading||entry.handle)return;
      const mount=global.KomerceCanonicalOperationsWorkspace?.mountReceptionActions;
      if(!mount){entry.groupActions.replaceChildren(make(doc,'p','','Atelier canonique indisponible.'));return;}
      entry.loading=true;
      entry.groupActions.replaceChildren(make(doc,'h3','','Réception · '+displayPORef(selected)));
      const host=make(doc,'div','kmc-hub-po-v8-action-host');entry.groupActions.appendChild(host);
      Promise.resolve().then(()=>mount(host,{document:doc,fetch:fetchFn,user,marketCode:selected.market,poId:selected.id,receiveRefs,compactPO:true,
        onChange:async()=>{if(!visualRead)await visualRefresh();}}))
        .then(handle=>{entry.handle=handle;})
        .catch(error=>{host.replaceChildren(make(doc,'p','','Action indisponible : '+error.message));})
        .finally(()=>{entry.loading=false;});
    }
    // V42 : mêmes compteurs et même en-tête pour tous les dossiers du poste.
    function compactMetrics(facts, attribute){
      const metrics=make(doc,'div','kmc-hub-v42-head-metrics');
      if(attribute)metrics.setAttribute(attribute,'');
      for(const [label,value] of facts){
        const metric=make(doc,'div','kmc-hub-v42-head-metric');
        metric.append(make(doc,'strong','',projected(value)),make(doc,'small','',label));
        metrics.appendChild(metric);
      }
      return metrics;
    }
    function renderLogistics(entry){
      const title=entry.kind==='boxes'?'Atelier multi-KOMBOX':'Constitution du départ';
      const identity=make(doc,'div','');
      identity.append(make(doc,'small','kmc-hub-po-v8-muted','Hub / '+(entry.kind==='boxes'?'Emballage':'Expédition')),make(doc,'h2','',title),make(doc,'p','kmc-hub-po-v8-muted',entry.po.reference));
      const header=make(doc,'div','kmc-hub-po-v8-dossier-head');header.appendChild(identity);
      entry.summary.replaceChildren(header);
      const facts=entry.kind==='boxes'
        ? [['Articles à placer','to_pack'],['COMBOX en cours','boxes_in_progress'],['COMBOX à sortir','boxes_to_dispatch']]
        : [['COMBOX à sortir','boxes_to_dispatch'],['À rattacher','boxes_to_attach'],['À remettre','boxes_to_handover']];
      const work=Array.isArray(visualWork)?visualWork.filter(w=>w.market===entry.market&&(entry.groupKey===undefined||w.group_key===entry.groupKey)&&(entry.railFilter===undefined||w.rail===entry.railFilter)):null;
      header.appendChild(compactMetrics(facts.map(([label,key])=>[label,work&&work.length&&work.every(w=>Number.isSafeInteger(w[key])&&w[key]>=0)?work.reduce((n,w)=>n+w[key],0):null]),'data-hub-logistics-summary'));
      const journey=global.KomerceHubPhaseHeader;
      if(journey)entry.summary.appendChild(journey.render(doc,{active:work?.length?(entry.kind==='boxes'?'packing':'shipping'):null,compact:true,previousDone:false}));
      if(marketReadOnly){
        const work=(visualWork||[]).find(w=>w.market===entry.market && w.group_key===entry.groupKey);
        entry.actions.replaceChildren(make(doc,'h3','','Suivi logistique · Lecture seule'));
        if(work){
          const facts=entry.kind==='boxes'
            ? [['Articles à emballer',work.to_pack],['COMBOX en cours',work.boxes_in_progress]]
            : [['COMBOX à sortir',work.boxes_to_dispatch],['À rattacher',work.boxes_to_attach],['À remettre',work.boxes_to_handover]];
          for(const [label,value] of facts)entry.actions.appendChild(make(doc,'p','',label+' : '+value));
        }else entry.actions.appendChild(make(doc,'p','','Aucune tâche active dans ce périmètre.'));
        return;
      }
      if(visualActive!==entry.id||entry.loading||entry.handle)return;
      const module=global.KomerceCanonicalOperationsWorkspace;
      const mount=entry.kind==='boxes'?module?.mountBoxActions:module?.mountDepartureActions;
      if(!mount){entry.actions.replaceChildren(make(doc,'p','','Atelier canonique indisponible.'));return;}
      entry.loading=true;
      entry.actions.replaceChildren(make(doc,'p','','Chargement…'));
      Promise.resolve().then(()=>mount(entry.actions,{document:doc,fetch:fetchFn,user,
        marketCode:entry.market,marketWide:true,railFilter:entry.railFilter,groupKey:entry.groupKey,boxCreateKeys,hubVerifiedBoxes,
        // An automatic board refresh already awaits this atelier reload. Do not await it recursively.
        onChange:async()=>{if(!visualRead)await visualRefresh();}}))
        .then(handle=>{entry.handle=handle;})
        .catch(error=>{entry.actions.replaceChildren(make(doc,'p','','Action indisponible : '+error.message));})
        .finally(()=>{entry.loading=false;});
    }
    const poTabKey=p=>'po:'+p.market+':'+p.id;
    // Récapitulatif V42 : consultation de la PO déjà projetée, sans fetch ni writer.
    function paintRecap(entry){
      const p=entry.po, host=entry.recapBody;
      if(!host)return;
      host.replaceChildren();
      const stats=make(doc,'div','kmc-hub-po-v8-metrics');
      for(const [label,value] of [['Commandés',p.ordered],['Reçus',p.received],['Reliquat',p.missing]]){
        const metric=make(doc,'div','kmc-hub-po-v8-metric');
        metric.append(make(doc,'small','',label),make(doc,'strong','',projected(value)));stats.appendChild(metric);
      }
      host.appendChild(stats);
      host.appendChild(make(doc,'h3','','Contenu du dossier'));
      const segments=make(doc,'div','kmc-hub-po-recap-segments');segments.setAttribute('role','group');segments.setAttribute('aria-label','Vue du récapitulatif');
      for(const [key,label] of [['articles','Articles'],['orders','Commandes'],['dest','Destinations']]){
        const button=make(doc,'button','kmc-hub-app-branch',label);button.type='button';
        button.setAttribute('data-hub-po-recap-mode',key);button.setAttribute('aria-pressed',String(entry.recapMode===key));
        button.addEventListener('click',()=>{entry.recapMode=key;paintRecap(entry);entry.recapBody.querySelector('[data-hub-po-recap-mode="'+key+'"]')?.focus?.();});
        segments.appendChild(button);
      }
      host.appendChild(segments);
      const content=make(doc,'div','kmc-hub-po-recap-content');content.setAttribute('data-hub-po-recap-content','');
      const lines=Array.isArray(p.order_lines)?p.order_lines:[];
      const destinationLabel=line=>projected(line.relais_code)+' · '+({SEA_STANDARD:'Maritime',AIR_EXPRESS:'Aérien'}[line.requested_transport_rail]||'Non disponible');
      const lineCard=(line,includeOrder)=>{

        const card=make(doc,'div','kmc-hub-po-v8-order');
        card.appendChild(make(doc,'strong','',line.product||'Non disponible'));
        if(includeOrder)card.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Commande · '+projected(line.order_ref)));
        card.appendChild(make(doc,'p','kmc-hub-po-v8-muted',destinationLabel(line)));
        card.appendChild(make(doc,'p','',projected(line.received)+' reçus / '+projected(line.ordered)+' commandés · Reliquat '+projected(line.missing)));
        return card;
      };
      if(entry.recapMode==='dest'){
        // Groupement des seules lignes de cette PO ; aucune déduction à
        // partir du marché, d'une autre PO ou d'un article similaire.
        const groups=new Map();
        for(const line of lines){
          const key=destinationLabel(line);
          if(!groups.has(key))groups.set(key,[]);
          groups.get(key).push(line);
        }
        for(const [label,group] of groups){
          const card=make(doc,'section','kmc-hub-po-v8-order');card.appendChild(make(doc,'h4','',label));
          for(const line of group)card.appendChild(lineCard(line,true));
          content.appendChild(card);
        }
      }else if(entry.recapMode==='orders'){
        for(const ref of p.order_references||[]){
          const card=make(doc,'section','kmc-hub-po-v8-order');
          card.appendChild(make(doc,'h4','',ref));
          const linked=lines.filter(line=>line.order_ref===ref);
          for(const line of linked)card.appendChild(lineCard(line,false));
          if(!linked.length)card.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Articles : Non disponible'));
          content.appendChild(card);
        }
      }else for(const line of lines)content.appendChild(lineCard(line,true));
      if(!content.children.length)content.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Non disponible'));
      host.appendChild(content);
      host.appendChild(make(doc,'h3','','Décisions et preuves'));
      if(p.market_scoped!==true){
        const purchaseMode=p.trigger_mode==='auto'?'Automatique (exécution API)':p.trigger_mode==='manual'?(p.sent_at?'Manuel · envoi fournisseur enregistré':'Manuel · aucun envoi fournisseur enregistré'):null;
        for(const [label,value] of [['Mode d’achat',purchaseMode],['Envoi fournisseur',p.sent_at],['Confirmation fournisseur',p.confirmed_at]]){
          host.appendChild(make(doc,'p','',label+' · '+projected(value)));
        }
        for(const receipt of p.receipt_evidence||[])host.appendChild(make(doc,'p','',receiptDisplayRef(receipt.reference)+' · '+receiptStateLabel(receipt.state)+' · '+projected(receipt.received_at)));
      }else host.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Non disponible'));
      host.appendChild(make(doc,'h3','','Traçabilité physique'));
      for(const [label,value] of [['En KOMBOX',p.boxed_quantity],['Sortis du Hub',p.dispatched_quantity],['Remis au transitaire',p.handed_quantity]]){
        host.appendChild(make(doc,'p','',label+' · '+projected(value)));
      }
      host.appendChild(make(doc,'h3','','KOMBOX associées'));
      if(Array.isArray(p.box_references)){
        if(!p.box_references.length)host.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Aucune KOMBOX associée.'));
        for(const box of p.box_references){
          const card=make(doc,'div','kmc-hub-po-v8-order');
          card.append(make(doc,'strong','',projected(box.reference)),
            make(doc,'p','kmc-hub-po-v8-muted',projected(box.relais_code)+' · '+railLabel(box.requested_transport_rail)),
            make(doc,'p','',projected(box.quantity)+' article(s) de cette PO · '+receiptStateLabel(box.state)),
            make(doc,'p','kmc-hub-po-v8-muted','Expédition : '+projected(box.shipment_ref)));
          host.appendChild(card);
        }
      }else host.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Non disponible'));
      host.appendChild(make(doc,'h3','','Historique métier'));
      host.appendChild(make(doc,'p','kmc-hub-po-v8-muted',lastPOFact(p)||'Non disponible'));
    }
    function createRecap(entry){
      const dialog=make(doc,'dialog','kmc-hub-po-recap');
      dialog.setAttribute('aria-label','Récapitulatif du dossier PO');
      dialog.setAttribute('data-hub-po-recap','');
      const head=make(doc,'div','kmc-hub-po-recap-head');
      const identity=make(doc,'div','');
      const close=make(doc,'button','kmc-hub-app-branch','Fermer');close.type='button';
      close.addEventListener('click',()=>dialog.close());
      dialog.addEventListener('close',()=>entry.recapTrigger?.focus?.());
      head.append(identity,close);dialog.appendChild(head);
      entry.recapIdentity=identity;entry.recapBody=make(doc,'div','kmc-hub-po-recap-body');
      dialog.appendChild(entry.recapBody);
      entry.panel.appendChild(dialog);entry.recap=dialog;entry.recapMode='articles';
      return dialog;
    }
    // Lire les incidents fournisseurs depuis l'autorité canonique C3, à la demande.
    // Les statuts génériques d'incident ne sont pas assimilés aux cinq états du mock.
    function createPOAnomalies(p){
      const section=make(doc,'details','kmc-hub-po-v8-proofs');
      section.setAttribute('data-hub-po-anomaly-history','');
      section.appendChild(make(doc,'summary','','Anomalies fournisseur · historique'));
      const content=make(doc,'div','');content.setAttribute('aria-live','polite');section.appendChild(content);
      let sequence=0;
      const load=async()=>{
        const serial=++sequence;
        content.replaceChildren(make(doc,'p','','Chargement…'));
        try{
          const data=await requestJSON(fetchFn,'/api/purchasing/po/'+encodeURIComponent(p.id)+'/anomalies');
          if(serial!==sequence||!section.open)return;
          if(!Array.isArray(data.anomalies))throw Error('Projection incidents indisponible');
          content.replaceChildren();
          const states={todo:'À traiter',working:'En traitement',supplier:'Attente fournisseur',
            reintegrate:'À réintégrer',resolved:'Clôturée',dismissed:'Classée sans suite',closed:'Clôturée'};
          for(const incident of data.anomalies){
            const active=['open','investigating'].includes(incident.status);
            const stage=active?(incident.workflow_stage||(incident.status==='open'?'todo':'working')):incident.status;
            const card=make(doc,'div','kmc-hub-po-v8-order');
            card.append(make(doc,'strong','',incident.title||'Anomalie fournisseur'),
              make(doc,'p','',projected(incident.description)),
              make(doc,'small','kmc-hub-po-v8-muted',states[stage]||'État : Non disponible'),
              make(doc,'p','kmc-hub-po-v8-muted','Signalée le '+(incident.created_at&&Number.isFinite(Date.parse(incident.created_at))?new Date(incident.created_at).toLocaleString('fr-FR'):'Non disponible')));
            if(incident.resolution_reference){
              card.appendChild(make(doc,'p','','Référence de régularisation · '+incident.resolution_reference));
            }
            for(const event of incident.workflow_history||[]){
              const date=event.at&&Number.isFinite(Date.parse(event.at))?new Date(event.at).toLocaleString('fr-FR'):'';
              card.appendChild(make(doc,'p','kmc-hub-po-v8-muted',
                [states[event.stage],event.reference,date].filter(Boolean).join(' · ')));
            }
            if(stage==='reintegrate'){
              card.appendChild(make(doc,'p','','Réceptionner et contrôler le remplacement dans la réception de cette PO.'));
            }
            if(data.can_resolve===true&&active){
              const form=make(doc,'form','kmc-hub-journal-form');
              const label=make(doc,'label','',stage==='reintegrate'?'Référence du contrôle de réception':'Référence de décision');
              const input=make(doc,'input','');
              input.required=true;input.maxLength=200;label.appendChild(input);
              const progression={
                todo:['take_charge','Prendre en charge'],
                working:['await_supplier','Attendre le fournisseur'],
                supplier:['confirm_replacement','Remplacement confirmé'],
              }[stage];
              const availableActions=stage==='reintegrate'?[['close_replacement','Clôturer après réintégration']]:[progression,['resolve','Attester la régularisation']].filter(Boolean);
              const buttons=availableActions.map(([action,text])=>{
                const button=make(doc,'button','kmc-hub-journal-publish',text);
                button.type='submit';button.value=action;
                return button;
              });
              const feedback=make(doc,'p','');feedback.setAttribute('role','status');
              form.append(label,...buttons,feedback);card.appendChild(form);
              form.addEventListener('submit',async event=>{
                event.preventDefault();
                const reference=input.value.trim();
                const action=event.submitter?.value;
                if(!reference||!action||buttons.some(button=>button.disabled))return;
                buttons.forEach(button=>{button.disabled=true;});
                try{
                  const response=await fetchFn('/api/purchasing/po/'+encodeURIComponent(p.id)+'/anomalies/'+encodeURIComponent(incident.id)+'/resolve',{
                    method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({reference,action}),
                  });
                  const result=await response.json();
                  if(!response.ok)throw Error(result.error||'Action refusée');
                  await load();
                }catch(error){feedback.textContent=error.message||'Action impossible';}
                finally{buttons.forEach(button=>{button.disabled=false;});}
              });
            }
            content.appendChild(card);
          }
          if(!data.anomalies.length)content.appendChild(make(doc,'p','','Aucune anomalie fournisseur enregistrée.'));
        }catch(error){if(serial===sequence&&section.open)content.replaceChildren(make(doc,'p','','Historique des anomalies : Non disponible'));}
      };
      section.addEventListener('toggle',()=>{if(section.open)void load();else{sequence++;content.replaceChildren();}});
      return section;
    }
    function createVisualEntry(p,decision=null){
          const key=poTabKey(p);
          if(!visualOpen.has(key)){
            const panel=make(doc,'section','kmc-hub-po-v8-panel');
            const summary=make(doc,'div','kmc-hub-po-v8-summary');
            const actions=make(doc,'div','kmc-hub-po-v8-actions');
            const content=make(doc,'div','kmc-hub-po-v8-content');
            const orders=make(doc,'div','kmc-hub-po-v8-order-card');
            const proofs=make(doc,'div','kmc-hub-po-v8-proofs');
            const main=make(doc,'div','kmc-hub-po-v8-main');const contextPanel=!decision||decision==='buy'?make(doc,'div','kmc-hub-po-context'):null;
            if(!contextPanel){main.append(orders,actions);content.append(main,proofs);}else{contextPanel.append(orders,proofs);main.append(actions);content.append(contextPanel,main);}
            const notes=canOperate?createPONotes(p):null;
            if(notes)main.appendChild(notes.panel);
            const anomalyHistory=canOperate&&p.market_scoped!==true&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(p.id))
              ? createPOAnomalies(p) : null;
            if(anomalyHistory)main.appendChild(anomalyHistory);
            panel.append(summary,content);visualPanels.appendChild(panel);
            visualOpen.set(key,{decision,po:p,panel,summary,actions,orders,proofs,contextPanel,notes,anomalyHistory,contextOpen:true,handle:null,mode:null,loading:false});
          }
          return key;
    }
    function renderVisualPO(){
      if(!visualHost){
        visualHost=make(doc,'section','kmc-hub-po-visual');
        visualHost.setAttribute('data-hub-po-v8','');
        if(initialDecision&&initialDecision!=='buy')visualHost.classList.add('is-direction-decision');
        visualTabs=make(doc,'nav','kmc-hub-po-v8-tabs');visualTabs.setAttribute('aria-label','Dossiers PO ouverts');
        visualBoard=make(doc,'div','kmc-hub-po-v8-board');
        visualPanels=make(doc,'div','kmc-hub-po-v8-panels');
        visualChrome=make(doc,'section','kmc-hub-po-v8-chrome');
        const top=make(doc,'div','kmc-hub-po-v8-topline');
        // V42 : titre du poste, bouton Gestion, onglet unique Opérations, puis filtres et accès Exceptions / Historique.
        const heading=make(doc,'div','kmc-hub-po-v8-heading');
        heading.append(make(doc,'h2','kmc-hub-po-v8-title',user?.role==='admin'?'Direction Hub · Tous les marchés':marketReadOnly?'Hub · Mes marchés':'Hub · Tous les marchés'));
        top.appendChild(heading);
        if(user?.role==='admin'){
          const manage=make(doc,'a','kmc-hub-po-v8-manage','Gestion');
          manage.setAttribute('href',HUB_PATH+'?branch=direction&view=management');manage.setAttribute('data-hub-v8-manage','');top.appendChild(manage);
        }
        visualControls=make(doc,'div','kmc-hub-po-v8-board-controls');
        const toolbar=make(doc,'div','kmc-hub-po-v8-toolbar');
        visualMarketSelect=make(doc,'select','');visualMarketSelect.setAttribute('aria-label','Filtrer les PO par marché');visualMarketSelect.setAttribute('data-hub-v8-market','');
        visualMarketSelect.addEventListener('change',()=>{visualMarket=visualMarketSelect.value;renderVisualPO();});
        search.remove();search.placeholder='Rechercher une PO, commande, QR…';search.setAttribute('aria-label',search.placeholder);toolbar.append(visualMarketSelect,search);
        // Identification d'un dossier par code exact : même chemin pour la recherche, « Ouvrir » et le scanner téléphone.
        const openByCode=raw=>{
          const code=safe(raw).trim().toUpperCase();if(!code)return null;
          const matches=(poRows||[]).filter(p=>!p.cancelled&&(visualMarket==='ALL'||p.market===visualMarket)&&(displayPORef(p).toUpperCase()===code||safe(p.reference).toUpperCase()===code));
          const customerMatches=(visualOrders||[]).filter(o=>(visualMarket==='ALL'||o.market===visualMarket)&&safe(o.order_ref).toUpperCase()===code);
          if(matches.length===0&&customerMatches.length===1){openSupplement('customer',customerMatches[0]);return {ok:true,message:'Commande '+code+' ouverte'};}
          if(matches.length===1&&customerMatches.length===0){visualSelect(createVisualEntry(matches[0]));return {ok:true,message:'PO '+displayPORef(matches[0])+' ouverte'};}
          return {ok:false,message:matches.length>1?'Plusieurs PO correspondent à '+code+'.':'Aucune PO ne correspond à '+code+'.'};
        };
        search.addEventListener('keydown',event=>{if(event.key!=='Enter')return;event.preventDefault();openByCode(search.value);});
        const openCode=make(doc,'button','kmc-hub-po-v8-open','Ouvrir');openCode.type='button';openCode.setAttribute('data-hub-v8-open','');
        openCode.addEventListener('click',()=>search.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown',{key:'Enter',cancelable:true})));
        toolbar.append(openCode,visualControls);
        if(user?.role==='agent_hub'&&global.KomerceHubPhoneScanner){
          // Scanner téléphone : composant partagé, même identification que la recherche, aucune mutation métier.
          const scannerHost=make(doc,'div','kmc-hub-scanner-host');
          scannerHost.innerHTML=global.KomerceHubPhoneScanner.html({caption:'Scanner une PO, une référence de commande ou une KOMBOX ouverte.'});
          global.KomerceHubPhoneScanner.attach(scannerHost,{onScan:code=>openByCode(code)});
          visualScannerPanel=scannerHost.querySelector('[data-hub-scanner]');visualScannerDock=scannerHost.querySelector('[data-hub-scanner-dock]');
          // Le panneau et le bouton flottant partagent le même conteneur d'écoute.
          visualScannerPanel.parentNode.className='kmc-hub-scanner-host';visualScannerHost=scannerHost;
        }
        visualTitle=top;
        visualChrome.append(toolbar,headerCount);
        visualConnectionNotice=make(doc,'p','kmc-hub-connection-notice','Connexion interrompue · données potentiellement périmées. Reconnexion automatique.');visualConnectionNotice.setAttribute('role','status');visualConnectionNotice.hidden=true;
        visualFoot=make(doc,'p','kmc-hub-po-v8-footnote','Les PO avancent indépendamment. Les ateliers d’emballage et d’expédition regroupent les articles par marché, relais et rail, quelle que soit leur PO.');
        visualHost.append(visualConnectionNotice,visualTitle,visualTabs,...(visualScannerHost?[visualScannerHost]:[]),visualChrome,visualBoard,visualFoot,visualPanels);
        root.insertBefore(visualHost,scroll);
      }
      scroll.hidden=true;visualHost.hidden=false;
      visualLoading?.remove();search.hidden=false;header.hidden=true;
      if(headerCount.parentNode!==visualChrome)visualChrome.appendChild(headerCount);
      visualConnectionNotice.hidden=true;
      const all=(poRows||[]).filter(p=>!p.cancelled);
      if(!initialSelectionHandled){
        initialSelectionHandled=true;
        if(initialPO){
          const selected=all.find(p=>String(p.id)===initialPO&&(!initialMarket||p.market===initialMarket));
          if(selected){visualActive=createVisualEntry(selected,initialDecision);}
          else{const notice=make(doc,'p','kmc-hub-action-explanation','PO indisponible dans votre périmètre.');notice.setAttribute('role','alert');visualHost.insertBefore(notice,visualChrome);}
        }
      }
      const term=safe(search.value).trim().toLocaleLowerCase('fr');
      const filtered=all.filter(p=>(visualMarket==='ALL'||p.market===visualMarket)&&[displayPORef(p),p.reference,p.market,p.supplier,...(p.order_references||[])].some(v=>safe(v).toLocaleLowerCase('fr').includes(term)));
      const markets=[...new Set([...visualMarkets,...all.map(p=>p.market),...rows.map(o=>o.market)].filter(m=>/^[A-Z]{2}$/.test(String(m||''))))].sort();
      if(visualMarket!=='ALL'&&!markets.includes(visualMarket))visualMarket='ALL';
      visualMarketSelect.replaceChildren();
      for(const market of ['ALL',...markets]){const option=make(doc,'option','',market==='ALL'?(marketReadOnly?'Mes marchés autorisés':'Tous les marchés'):market);option.value=market;visualMarketSelect.appendChild(option);}
      visualMarketSelect.value=visualMarket;
      const exceptionPOs=filtered.filter(p=>p.anomalies>0||(p.exceptions||[]).length||visualStage(p)<0);
      const archived=filtered.filter(p=>p.physical_settled===true);
      headerCount.textContent=visualView==='exceptions'?'Exceptions · '+exceptionPOs.length+' PO':visualView==='archive'?'Historique · '+archived.length+' PO soldée(s)':'';
      headerCount.hidden=visualView==='board'&&!headerCount.hasAttribute('data-hub-v8-stale');
      visualChrome.hidden=Boolean(visualActive);
      if(visualScannerPanel)visualScannerPanel.hidden=Boolean(visualActive);
      visualControls.replaceChildren();
      for(const [view,label] of [['exceptions','Exceptions ('+exceptionPOs.length+')'],['archive','Historique PO']]){
        const button=make(doc,'button','kmc-hub-app-branch',label);button.type='button';button.setAttribute('data-hub-v8-view',view);button.setAttribute('aria-pressed',String(visualView===view));
        button.addEventListener('click',()=>{visualView=visualView===view?'board':view;renderVisualPO();});visualControls.appendChild(button);
      }
      visualTabs.replaceChildren();
      visualTabs.hidden=false;
      const back=make(doc,'button','kmc-hub-app-branch',visualView==='exceptions'?'Retour Exceptions':visualView==='archive'?'Retour Historique':'Opérations');
      back.setAttribute('data-hub-v8-return','');back.classList.add('kmc-hub-po-v8-tab-ops');
      back.type='button';back.setAttribute('aria-pressed',String(!visualActive));back.addEventListener('click',()=>visualSelect(null));const backGroup=make(doc,'div','kmc-hub-po-v8-tab');backGroup.appendChild(back);visualTabs.appendChild(backGroup);
      for(const [id,entry] of visualOpen){
        const tabReference=entry.kind?entry.po.reference:displayPORef(entry.po);
        const tab=make(doc,'button','kmc-hub-app-branch',tabReference);
        tab.type='button';tab.setAttribute('aria-pressed',String(id===visualActive));tab.addEventListener('click',()=>visualSelect(id));
        const tabGroup=make(doc,'div','kmc-hub-po-v8-tab');tabGroup.appendChild(tab);
        const close=make(doc,'button','kmc-hub-po-v8-close','×');
        close.type='button';close.setAttribute('aria-label','Fermer '+tabReference);
        close.disabled=Boolean(entry.loading||entry.handle?.busy?.());
        close.addEventListener('click',()=>{if(entry.loading||entry.handle?.busy?.())return;entry.panel.remove();visualOpen.delete(id);if(visualActive===id)visualActive=null;renderVisualPO();});
        tabGroup.appendChild(close);visualTabs.appendChild(tabGroup);
      }
      if(visualActive){
        if(initialParams.get('from')==='management'&&user?.role==='admin'){
          const back=make(doc,'a','kmc-hub-app-branch','Retour à la gestion');
          back.setAttribute('href',HUB_PATH+'?branch=direction&view=management&managementTab='+encodeURIComponent(initialParams.get('managementTab')||'activity')+'&managementMarket='+encodeURIComponent(initialParams.get('managementMarket')||'ALL'));visualTabs.appendChild(back);
        }else if(visualOpen.get(visualActive)?.decision){
          const backDirection=make(doc,'a','kmc-hub-app-branch','Retour Direction Hub');backDirection.setAttribute('href',HUB_PATH+'?branch=direction');visualTabs.appendChild(backDirection);
        }

      }
      visualBoard.hidden=Boolean(visualActive);visualFoot.hidden=Boolean(visualActive)||visualView!=='board';
      visualBoard.className='kmc-hub-po-v8-board'+(visualView==='board'?'':' is-list');
      visualBoard.replaceChildren();
      // Ton par bordure gauche : vert (normal) ou ambre (attention). Aucune pastille de santé.
      const tone=p=>poHealth(p)==='issue'?'attention':'normal';
      function ticket(p,stage,lane){
        const card=make(doc,'button','kmc-hub-po-v8-card kmc-hub-tone-'+tone(p));
        card.type='button';card.setAttribute('data-hub-po-v8-card',p.id);card.setAttribute('data-hub-tone',tone(p));
        const recv=Number(p.received),exp=Number(p.expected);
        const status=stage===0?'PO à transmettre':stage===1?'À soumettre':stage===2?'Envoi à attester':stage===3?'Confirmation fournisseur attendue':stage===5?'Bilan soldé':p.reception_complete?'Réception complète · bilan à vérifier':stage===4?(recv>0&&exp>0?recv+' / '+exp+' reçus':'Arrivage attendu'):'Étape à vérifier';
        card.appendChild(make(doc,'strong','kmc-hub-po-card-ref',displayPORef(p)));
        card.appendChild(make(doc,'small','kmc-hub-po-v8-muted',status));
        if(lane==='purchasing'||visualView==='archive'){
          card.appendChild(make(doc,'strong','kmc-hub-po-card-supplier',p.supplier||'Fournisseur non renseigné'));
          const mode=p.trigger_mode==='auto'?'Auto':p.trigger_mode==='manual'?'Manuel':'Mode non disponible';
          // Montant projeté par le serveur (somme des lignes, devise de la PO) ; sinon « non disponible », jamais reconstitué.
          let money='Montant non disponible';
          if(p.amount&&Number.isFinite(Number(p.amount.value))){try{money=new Intl.NumberFormat('fr-FR',{style:'currency',currency:p.amount.currency}).format(p.amount.value);}catch(_){money=p.amount.value+' '+p.amount.currency;}}
          card.appendChild(make(doc,'small','kmc-hub-po-card-amount',money+' · '+mode));
        }else if(lane==='hub_receipt'&&p.supplier)card.appendChild(make(doc,'strong','kmc-hub-po-card-supplier',p.supplier));
        if(visualView==='exceptions'){
          const labels={
            PO_ISSUED_NOT_SENT:'Envoi fournisseur à attester',
            PO_SENT_UNCONFIRMED:'Confirmation fournisseur attendue',
            PO_MISSING_QTY:'Écart de réception',
          };
          const signals=(p.exceptions||[]).map(e=>[labels[e.kind]||'Signal opérationnel',e.reason]);
          if(!signals.length||stage<0)signals.push([stage<0?'Étape à vérifier':'Écart de réception',
            p.anomalies>0?p.anomalies+' article(s) avec un écart constaté':null]);
          for(const [label,reason] of signals){
            const state=make(doc,'strong','kmc-hub-po-exception-status',label);
            state.setAttribute('data-hub-po-exception-status','');card.appendChild(state);
            if(reason)card.appendChild(make(doc,'small','',reason));
          }
          const fact=lastPOFact(p);
          const marker=make(doc,'small','kmc-hub-po-v8-muted',fact?'Dernier fait attesté : '+fact:'Date du dernier fait non disponible');
          marker.setAttribute('data-hub-po-exception-date','');card.appendChild(marker);
        }
        card.addEventListener('click',()=>{
          const key=createVisualEntry(p);
          const history=visualOpen.get(key)?.anomalyHistory;
          if(visualView==='exceptions'&&history)history.open=true;
          visualSelect(key);
        });return card;
      }
      if(visualView==='board'){
        const availableMarkets=markets.filter(m=>visualMarket==='ALL'||m===visualMarket);
        const groupsFor=work=>(visualWork||[]).filter(w=>availableMarkets.includes(w.market)
          &&(work.kind==='boxes'?w.to_pack+w.boxes_in_progress>0:w.boxes_to_dispatch+w.boxes_to_attach+w.boxes_to_handover>0)
          &&(!term||[w.market,w.relay_code].some(v=>safe(v).toLocaleLowerCase('fr').includes(term))));
        const notProjected=lane=>{const n=make(doc,'p','kmc-hub-po-v8-empty kmc-hub-not-projected','Non disponible');n.setAttribute('data-hub-not-projected',lane);return n;};
        for(const [i,work] of workLanes.entries()){
          const lane=make(doc,'section','kmc-hub-po-v8-lane');
          lane.setAttribute('data-hub-v8-lane',String(i));lane.setAttribute('data-hub-lane',work.key);
          const title=make(doc,'h3','kmc-hub-po-v8-lanehead');
          title.appendChild(make(doc,'span','',work.label));
          const body=[];let count=null;
          if(work.kind==='orders'){
            // Commandes dont des articles attendent leur rattachement à une PO (lignes d'achat sans PO).
            if(visualOrders===null)body.push(notProjected('orders'));
            else{
              const rowsO=visualOrders.filter(o=>(visualMarket==='ALL'||o.market===visualMarket)&&(!term||[o.order_ref,o.market].some(v=>safe(v).toLocaleLowerCase('fr').includes(term))));
              for(const o of rowsO){
                const card=make(doc,'button','kmc-hub-po-v8-card kmc-hub-tone-normal');card.type='button';card.setAttribute('data-hub-customer-order',o.order_ref);
                card.addEventListener('click',()=>openSupplement('customer',o));
                const head=make(doc,'div','kmc-hub-po-card-row');head.append(make(doc,'strong','',o.order_ref),make(doc,'span','kmc-hub-po-v8-muted',o.market));
                card.append(head,make(doc,'small','kmc-hub-po-v8-muted',o.articles+' article(s) à rattacher'));
                body.push(card);
              }
              count=rowsO.length;
            }
          }else if(work.kind==='relay'){
            // Expéditions arrivées ou en attente de réception par le relais (lecture seule, l'attestation reste au poste Relais).
            if(visualRelay===null)body.push(notProjected('relay_receipt'));
            else{
              const rowsR=visualRelay.filter(r=>(visualMarket==='ALL'||r.market===visualMarket)&&(!term||[r.market,r.relay_code,r.shipment_ref].some(v=>safe(v).toLocaleLowerCase('fr').includes(term))));
              for(const r of rowsR){
                const card=make(doc,'div','kmc-hub-po-v8-card kmc-hub-tone-normal');card.setAttribute('data-hub-relay-shipment',r.shipment_ref);
                card.append(make(doc,'strong','',r.market+' · '+r.relay_code),make(doc,'small','kmc-hub-po-v8-muted',r.shipment_ref),
                  make(doc,'small','kmc-hub-po-v8-muted',r.boxes_waiting+' KOMBOX à réceptionner · '+r.boxes_received+' reçues'));
                body.push(card);
              }
              count=rowsR.length;
            }
          }else if(work.kind){
            if(visualWork===null){
              // Compatibilité pendant déploiement : accès sans compteur, jamais faux zéro.
              body.push(notProjected(work.key));
              for(const market of (marketReadOnly?[]:availableMarkets)){
                const card=make(doc,'button','kmc-hub-po-v8-card kmc-hub-tone-normal');
                card.type='button';card.setAttribute('data-hub-workshop',work.kind);
                card.append(make(doc,'strong','',market),make(doc,'small','kmc-hub-po-v8-muted','Ouvrir l’atelier'));
                card.addEventListener('click',()=>openLogistics(market,work.kind));
                body.push(card);
              }
            }else{
              const tasks=groupsFor(work);
              if(work.kind==='boxes'&&tasks.length){
                const open=tasks.reduce((n,w)=>n+w.boxes_in_progress,0),toPlace=tasks.reduce((n,w)=>n+w.to_pack,0);
                const multi=make(doc,user?.role==='agent_hub'&&!marketReadOnly?'button':'div','kmc-hub-po-v8-card kmc-hub-tone-normal kmc-hub-multi-kombox');
                multi.setAttribute('data-hub-multi-kombox','');
                if(multi.tagName==='BUTTON'||multi.type==='button'){
                  multi.type='button';
                  // L'atelier canonique est lu par marché : un onglet par marché concerné, le premier est affiché.
                  multi.addEventListener('click',()=>{const marketsOpen=[...new Set(tasks.map(w=>w.market))].sort();for(const m of marketsOpen.slice().reverse())openLogistics(m,'boxes');});
                }
                multi.append(make(doc,'strong','','Atelier multi-KOMBOX'),make(doc,'small','kmc-hub-po-v8-muted',open+' ouvertes · '+toPlace+' articles à placer'));
                body.push(multi);
              }
              for(const task of tasks){
                const card=make(doc,'button','kmc-hub-po-v8-card kmc-hub-tone-normal');
                card.type='button';card.setAttribute('data-hub-workshop',work.kind);
                card.append(make(doc,'strong','',task.market+' · '+task.relay_code+' · '+railLabel(task.rail)));
                card.appendChild(make(doc,'small','kmc-hub-po-v8-muted',work.kind==='boxes'
                  ?task.to_pack+' articles à placer · '+task.boxes_in_progress+' en cours'
                  :task.boxes_to_dispatch+' à sortir · '+task.boxes_to_attach+' à rattacher · '+task.boxes_to_handover+' à remettre'));
                card.addEventListener('click',()=>openLogistics(task.market,work.kind,task.rail,task));
                body.push(card);
              }
              count=tasks.length+(work.kind==='boxes'&&tasks.length?1:0);
            }
          }else{
            const list=filtered.filter(p=>work.stages.includes(visualStage(p)));
            if(work.key==='hub_receipt'){
              // Arrivage groupé : une même réception (LIV-…) couvrant plusieurs PO du Hub.
              const byReceipt=new Map();
              for(const p of list)for(const r of p.receipt_evidence||[]){if(!r.reference)continue;if(!byReceipt.has(r.reference))byReceipt.set(r.reference,new Map());byReceipt.get(r.reference).set(p.id+':'+p.market,p);}
              const grouped=new Map([...byReceipt].filter(([,m])=>m.size>1));
              const inGroup=new Set([...grouped.values()].flatMap(m=>[...m.keys()]));
              const groupCards=[];// V42 : les PO isolées précèdent les arrivages groupés.
              for(const [reference,members] of grouped){
                const pos=[...members.values()];
                const card=make(doc,'button','kmc-hub-po-v8-card kmc-hub-tone-normal kmc-hub-arrival-group');
                card.type='button';card.setAttribute('data-hub-arrival-group',reference);
                const expected=pos.reduce((n,p)=>n+Number(p.missing>0?p.missing:p.expected),0);
                card.append(make(doc,'strong','',receiptDisplayRef(reference)),
                  make(doc,'small','kmc-hub-po-v8-muted',[...new Set(pos.map(p=>p.supplier).filter(Boolean))].join(', ')+' · '+pos.length+' PO / '+[...new Set(pos.map(p=>p.market))].join(' · ')),
                  make(doc,'small','kmc-hub-po-v8-muted',expected+' articles attendus · Livraison groupée'));
                card.addEventListener('click',()=>openSupplement('arrival',{reference},pos));
                groupCards.push(card);
              }
              for(const p of list)if(!inGroup.has(p.id+':'+p.market))body.push(ticket(p,visualStage(p),work.key));
              body.push(...groupCards);
              count=grouped.size+list.filter(p=>!inGroup.has(p.id+':'+p.market)).length;
            }else{
              for(const p of list)body.push(ticket(p,visualStage(p),work.key));
              count=list.length;
            }
          }
          if(count!==null)title.appendChild(make(doc,'span','kmc-hub-po-v8-count',String(count)));
          lane.appendChild(title);
          if(work.role){const role=make(doc,'p','kmc-hub-po-v8-lane-role',work.role);role.setAttribute('data-hub-lane-role','');lane.appendChild(role);}
          for(const node of body)lane.appendChild(node);
          if(count===0&&!body.length)lane.appendChild(make(doc,'p','kmc-hub-po-v8-empty','Aucun dossier actif'));
          visualBoard.appendChild(lane);
        }
      }else{
        const list=visualView==='exceptions'?exceptionPOs:archived;
        for(const p of list)visualBoard.appendChild(ticket(p,visualStage(p),'list'));
        if(!list.length)visualBoard.appendChild(make(doc,'p','kmc-hub-po-v8-empty',visualView==='archive'?(filtered.some(p=>p.physical_settled==null)?'Bilan physique soldé : Non disponible':'Aucun bilan physique soldé attesté par le moteur.'):'Aucune exception PO dans ce périmètre.'));
      }
      for(const [id,entry] of visualOpen){
        entry.panel.hidden=visualActive!==id;
        if(entry.kind==='customer'){renderCustomerDossier(entry);continue;}
        if(entry.kind==='arrival'){renderArrivalDossier(entry,all);continue;}
        if(entry.kind){renderLogistics(entry);continue;}
        const p=all.find(row=>row.id===entry.po.id&&row.market===entry.po.market);
        entry.summary.replaceChildren();
        if(!p){if(entry.recap?.open)entry.recap.close();entry.summary.appendChild(make(doc,'p','','PO indisponible ou annulée.'));entry.actions.hidden=true;continue;}
        entry.po=p;entry.actions.hidden=false;
        const stage=visualStage(p);
        entry.notes?.sync(stage);
        const dossierHead=make(doc,'div','kmc-hub-po-v8-dossier-head');
        const identity=make(doc,'div','');identity.append(make(doc,'small','kmc-hub-po-v8-muted','Dossier fournisseur · '+p.market),make(doc,'h2','',displayPORef(p)));if(p.market_scoped!==true)identity.append(make(doc,'small','kmc-hub-po-v8-muted',p.supplier||'Non disponible'));
        dossierHead.appendChild(identity);
        const dossierTools=make(doc,'div','kmc-hub-po-dossier-tools');
        if(poHealth(p)==='issue'){const health=make(doc,'span','kmc-hub-po-dossier-health',healthLabel(p));health.setAttribute('data-hub-health',poHealth(p));dossierTools.appendChild(health);}
        const recapTrigger=make(doc,'button','kmc-hub-app-branch','Récapitulatif');recapTrigger.type='button';recapTrigger.setAttribute('data-hub-po-recap-open','');recapTrigger.setAttribute('aria-haspopup','dialog');entry.recapTrigger=recapTrigger;
        recapTrigger.addEventListener('click',()=>{const dialog=entry.recap||createRecap(entry);entry.recapIdentity.replaceChildren(make(doc,'small','kmc-hub-po-v8-muted','Consultation · '+p.market),make(doc,'h2','',displayPORef(entry.po)));paintRecap(entry);if(!dialog.open)dialog.showModal();});dossierTools.appendChild(recapTrigger);
        if(entry.recap?.open)paintRecap(entry);
        // La réception utilise toute la largeur ; le récapitulatif natif existant
        // reste accessible, sans second panneau redondant.
        const purchaseLayout=entry.decision==='buy'||(!entry.decision&&stage<4);
        if(entry.contextPanel)entry.contextPanel.hidden=!purchaseLayout;
        entry.panel.classList.toggle('is-v42-purchase-dossier', purchaseLayout);
        if(stage>=4&&!entry.decision)entry.panel.setAttribute('data-hub-v42-reception','');
        else entry.panel.removeAttribute('data-hub-v42-reception');
        const metrics=compactMetrics(stage<4?[['Commandés',p.ordered]]:[['Commandés',p.ordered],['Reçus',p.received],['Reliquat',p.missing]],'data-hub-po-head-metrics');
        dossierTools.insertBefore(metrics,recapTrigger);
        dossierHead.appendChild(dossierTools);entry.summary.appendChild(dossierHead);
        const journey=global.KomerceHubPhaseHeader;
        if(journey)entry.summary.appendChild(journey.render(doc,{states:journey.projectPurchaseOrder(p),compact:true}));
        if(stage<0)entry.summary.appendChild(make(doc,'small','kmc-hub-po-v8-muted','Étape non déterminée'));
        if(poHealth(p)==='issue'){
          const attention=make(doc,'aside','kmc-hub-po-attention');attention.setAttribute('aria-label','Point d’attention du dossier');attention.setAttribute('data-hub-po-attention','');attention.setAttribute('data-hub-attention','');
          attention.appendChild(make(doc,'h3','','Point d’attention'));
          for(const exception of p.exceptions||[])attention.appendChild(make(doc,'p','',projected(exception.reason)));
          if(p.anomalies>0)attention.appendChild(make(doc,'p','',p.anomalies+' article(s) avec un écart constaté'));
          if(stage<0)attention.appendChild(make(doc,'p','','Étape non déterminée par le serveur'));
          const lastFact=lastPOFact(p);if(lastFact)attention.appendChild(make(doc,'small','kmc-hub-po-v8-muted','Dernier fait PO : '+lastFact));
          entry.summary.appendChild(attention);
        }
        if(p.reception_complete&&stage!==5)entry.summary.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Réception complète · contrôle qualité, QR et bilan à vérifier.'));
        const previousOpen=new Set(entry.openOrders||[]);
        const orders=entry.orders;orders.replaceChildren();
        orders.appendChild(make(doc,'h3','','Commandes ('+p.order_count+')'));
        orders.appendChild(make(doc,'p','kmc-hub-po-v8-muted',p.ordered+' articles · Cette PO'));
        for(const ref of p.order_references||[]){
          const lines=(p.order_lines||[]).filter(l=>l.order_ref===ref);
          const details=make(doc,'details','kmc-hub-po-v8-order');details.open=previousOpen.has(ref);
          const qty=lines.reduce((n,l)=>n+Number(stage<4?l.ordered:l.expected),0);
          const got=lines.reduce((n,l)=>n+Number(l.received),0);
          const title=ref+(lines.length?' · '+(stage<4?qty+' attendus':got+' / '+qty+' reçus'):'');
          details.appendChild(make(doc,'summary','',title));
          for(const line of lines){
            const q=stage<4?line.ordered+' attendus':line.received+' / '+line.expected+' reçus'+(line.missing?' · '+line.missing+' attendus':'');
            const fifo=stage>=4&&line.missing>0&&line.fifo_next?' · Prochaine attribution FIFO de cette référence':'';
            details.appendChild(make(doc,'p','', (line.product||'Article')+' · '+q+fifo));
          }
          details.addEventListener('toggle',()=>{const set=new Set(entry.openOrders||[]);if(details.open)set.add(ref);else set.delete(ref);entry.openOrders=[...set];});
          orders.appendChild(details);
        }
        const proofs=entry.proofs;proofs.replaceChildren(make(doc,'h3','','Décisions, preuves & historique'));
        // V42 (C4) : mode d'achat dérivé des données existantes (trigger_mode, sent_at), jamais saisi ni inventé.
        const purchaseMode=p.trigger_mode==='auto'?'Automatique (exécution API)':p.trigger_mode==='manual'?(p.sent_at?'Manuel · envoi fournisseur enregistré':'Manuel · aucun envoi fournisseur enregistré'):null;
        for(const [label,proof] of [['Mode d’achat',purchaseMode],['Envoi fournisseur',p.sent_at?[p.sent_channel,p.sent_at].filter(Boolean).join(' · '):null],['Confirmation fournisseur',p.confirmed_at],...(p.receipt_evidence||[]).map(r=>['Réception · '+receiptDisplayRef(r.reference),[receiptStateLabel(r.state),r.received_at].filter(Boolean).join(' · ')])]){
          if(!proof)continue;const disclosure=make(doc,'details');disclosure.append(make(doc,'summary','',label),make(doc,'p','',proof));proofs.appendChild(disclosure);
        }
        if(proofs.children.length===1)proofs.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Aucune preuve de ces étapes disponible.'));
        if(visualActive!==id)continue;
        if(stage>=4&&!entry.decision&&(user?.role!=='agent_hub'||stage===5)){
          // Direction, marché et dossier soldé : faits en lecture seule.
          // Reçu ne signifie ni conforme, ni étiquette imprimée ou vérifiée.
          // V42 : page du dossier (maquette). Chiffres lus dans la projection du tableau ; ce qui n'y est pas reste « Non disponible ».
          const stats=make(doc,'section','kmc-hub-po-stats');stats.setAttribute('data-hub-po-stats','');
          for(const [label,value] of [['Commandés',p.ordered],['Conformes',null],['Encore attendus',p.missing],['À étiqueter',null]]){
            const stat=make(doc,'div','kmc-hub-po-stat');stat.setAttribute('data-hub-stat','');stat.append(make(doc,'span','',label),make(doc,'b','',projected(value)));stats.appendChild(stat);
          }
          const receipt=make(doc,'section','kmc-hub-po-receipt');receipt.setAttribute('data-hub-po-receipt','');
          const receiptHead=make(doc,'div','kmc-hub-po-card-head');receiptHead.appendChild(make(doc,'h2','','Réception & contrôle des articles'));
          receipt.appendChild(receiptHead);
          receipt.appendChild(make(doc,'p','kmc-hub-po-v8-muted kmc-hub-po-receipt-help','Indiquer les articles conformes et en défaut. Le nombre non reçu est calculé automatiquement.'));
          const lines=Array.isArray(p.order_lines)?p.order_lines:[];
          if(lines.length){
            const wrap=make(doc,'div','kmc-hub-po-table-wrap');
            const table=make(doc,'table','kmc-hub-po-receipt-table'),head=make(doc,'thead',''),hr=make(doc,'tr',''),body=make(doc,'tbody','');
            table.setAttribute('role','table');head.setAttribute('role','rowgroup');body.setAttribute('role','rowgroup');hr.setAttribute('role','row');
            for(const label of ['Article','Attendus','Conformes','En défaut','Non reçus']){
              const th=make(doc,'th','',label);th.setAttribute('scope','col');th.setAttribute('role','columnheader');hr.appendChild(th);
            }
            head.appendChild(hr);table.append(head,body);
            for(const line of lines){
              const row=make(doc,'tr',Number(line.missing)>0?'is-gap':'');row.setAttribute('role','row');
              const article=make(doc,'td','');
              article.append(make(doc,'b','',line.product||'Article · Non disponible'),
                make(doc,'div','kmc-hub-po-hint','Commande '+projected(line.order_ref)+' · '+projected(line.relais_code)+' · '+({SEA_STANDARD:'Maritime',AIR_EXPRESS:'Aérien'}[line.requested_transport_rail]||'Non disponible')),
                make(doc,'div','kmc-hub-po-hint',projected(line.ordered)+' commandé(s) · '+projected(line.received)+' reçu(s)'));
              const expected=make(doc,'td','');const exp=make(doc,'div','kmc-hub-po-receipt-expected');exp.append(make(doc,'b','',projected(line.expected)),make(doc,'span','','à contrôler'));expected.appendChild(exp);
              const control=make(doc,'td','','Lecture seule');control.colSpan=3;control.classList.add('kmc-hub-po-readonly');
              row.append(article,expected,control);
              for(const cell of row.children)cell.setAttribute('role','cell');
              body.appendChild(row);
            }
            wrap.appendChild(table);receipt.appendChild(wrap);
          }else receipt.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Articles : Non disponible'));
          const labels=make(doc,'section','kmc-hub-po-receipt');labels.setAttribute('data-hub-po-labels','');
          const labelsHead=make(doc,'div','kmc-hub-po-card-head');labelsHead.appendChild(make(doc,'h2','','Étiquetage & vérification'));
          labels.append(labelsHead,make(doc,'p','kmc-hub-po-v8-muted','Émission, impression et vérification physique : Non disponible dans ce dossier.'));
          const nodes=[stats,receipt,labels];
          if(p.physical_settled===true)nodes.unshift(make(doc,'p','kmc-hub-po-notice','Bilan physique soldé. Les articles restent traçables dans les KOMBOX et expéditions.'));
          entry.actions.replaceChildren(...nodes);
          continue;
        }
        if(!canOperate){
          // Même dossier et mêmes composants de présentation, aucun montage
          // des ateliers writers ni chargement de preuves centrales.
          entry.actions.replaceChildren(make(doc,'h3','','Suivi opérationnel · Lecture seule'));
          for(const [label,value] of [['En COMBOX',p.boxed_quantity],['Sortis du Hub',p.dispatched_quantity],['Remis au transitaire',p.handed_quantity]]){
            if(value!=null)entry.actions.appendChild(make(doc,'p','',label+' : '+value));
          }
          continue;
        }
        // Quantités reçues complètes ne prouvent pas le contrôle qualité ni l'étiquetage.
        const mode=entry.decision==='variance'?'variance':entry.decision?'purchase':stage===4?'reception':stage>=0&&stage<4?'purchase':null;
        entry.panel.classList.toggle('is-direction-decision',Boolean(entry.decision&&entry.decision!=='buy'));
        const actionLabel=entry.decision==='commitment'?'Validation de l’engagement':entry.decision==='payment'?'Autorisation de paiement':entry.decision==='review'?'Décisions PO':entry.decision==='buy'?'Achats fournisseur':entry.decision==='variance'?'Arbitrage d’écart fournisseur':mode==='reception'?'Réception & contrôle des articles':stage>=0&&stage<4?'Achats fournisseur':'À vérifier';
        if(entry.loading||entry.handle?.busy?.())continue;
        if(entry.mode===mode && entry.handle){
          if(entry.actionTitle){entry.actionTitle.textContent=actionLabel;entry.actionTitle.hidden=mode==='reception';}
          if(entry.actionEyebrow)entry.actionEyebrow.textContent='Action en cours';
          continue;
        }
        entry.mode=mode;entry.handle=null;
        entry.actionEyebrow=make(doc,'small','kmc-hub-po-v8-eyebrow','');entry.actionEyebrow.hidden=true;
        entry.actionTitle=make(doc,'h3','',actionLabel);
        entry.actionTitle.hidden=mode==='reception';
        entry.actions.replaceChildren(entry.actionEyebrow,entry.actionTitle);
        const actionHost=make(doc,'div','kmc-hub-po-v8-action-host');entry.actions.appendChild(actionHost);
        if(!mode){entry.actions.appendChild(make(doc,'p','',stage===5?'Réception complète. Les opérations logistiques restent accessibles dans le parcours existant.':'Étape non déterminée par le serveur.'));continue;}
        const module=global.KomerceCanonicalOperationsWorkspace;
        const mount=mode==='variance'?module?.mountVarianceActions:mode==='purchase'?module?.mountPurchaseActions:module?.mountReceptionActions;
        if(!mount){entry.actions.appendChild(make(doc,'p','','Atelier canonique indisponible.'));continue;}
        entry.loading=true;
        actionHost.appendChild(make(doc,'p','','Chargement…'));
        const changed=async()=>{
          // Background refresh already awaits this PO's canonical reload.
          if(!visualRead)await visualRefresh();
          // Le writer canonique termine sa requête après onChange. Ne pas
          // démonter un formulaire en cours de POST ; attendre sa libération.
          const win=doc.defaultView;
          if(win?.setTimeout){
            let attempts=0;
            const settle=()=>{
              if(!root.contains(visualHost)||visualOpen.get(id)!==entry)return;
              if(entry.loading||entry.handle?.busy?.()){
                if(++attempts<40)win.setTimeout(settle,100);
                return;
              }
              if(poMode)renderVisualPO();
            };
            win.setTimeout(settle,0);
          }
        };
        Promise.resolve().then(()=>mount(actionHost,{document:doc,fetch:fetchFn,user,marketCode:p.market,poId:p.id,receiveRefs,compactPO:true,decisionOnly:entry.decision,onChange:changed})).then(handle=>{entry.handle=handle;}).catch(error=>{entry.actions.replaceChildren(make(doc,'p','','Action indisponible : '+error.message));}).finally(()=>{entry.loading=false;});
      }
    }

    const renderRows = () => {
      if(visualPO){if(poMode)renderVisualPO();return;}
      if(poMode){renderPOs();return;}
      if(visualHost)visualHost.hidden=true;
      header.hidden=false;scroll.hidden=false;
      setHeaders(['Commande / Marché','PO','Fournisseur','Réception','Cartons','Départ','Reste à solder']);
      body.replaceChildren();
      const term = safe(search.value).trim().toLocaleLowerCase('fr');
      const filtered = rows.filter(o => [o.reference, o.market, o.market_name, o.relay_name]
        .some(v => safe(v).toLocaleLowerCase('fr').includes(term)));
      headerCount.textContent = filtered.length + ' / ' + rows.length + ' commande(s)';
      if (!filtered.length) {
        const tr = make(doc, 'tr');
        const td = make(doc, 'td', '', term ? 'Aucune commande correspondante.' : 'Aucune commande import active.');
        td.colSpan = 7;
        tr.appendChild(td);
        body.appendChild(tr);
        return;
      }
      for (const order of filtered) {
        const tr = make(doc, 'tr');
        tr.setAttribute('data-hub-global-order', order.reference);
        const identity = make(doc, 'td');
        const idBox = make(doc, 'div', 'kmc-hub-board-identity');
        idBox.appendChild(make(doc, 'strong', '', order.reference));
        idBox.appendChild(make(doc, 'small', '', order.market + ' · ' + (order.market_name || order.market)));
        if (order.relay_name) {
          const relay=make(doc,'small','kmc-hub-destination','Relais · '+order.relay_name);
          relay.setAttribute('data-hub-relay-destination','');
          idBox.appendChild(relay);
        }
        if (order.current_key && !['locked','complete'].includes(order.stage_states?.[order.current_key])) {
          tr.classList.add('is-hub-active-order');
        }
        if (order.current_phase) {
          const phase = make(doc, 'div', 'kmc-hub-phase-summary');
          phase.appendChild(make(doc, 'span', 'kmc-hub-phase-title',
            order.current_phase + ' · ' + (order.current_status || 'Situation à vérifier')));
          // Le détail du prochain geste appartient au menu de l’étape ;
          // le reliquat et les anomalies restent visibles dans leur colonne.
          idBox.appendChild(phase);
        }
        if (order.next_action) {
          const next = make(doc, 'small', 'kmc-hub-next-action', order.next_action);
          next.setAttribute('data-hub-next-action','');
          idBox.appendChild(next);
        }
        identity.appendChild(idBox);
        tr.appendChild(identity);
        for (const [label, key] of [
          ['PO', 'po'], ['Fournisseur', 'supplier'], ['Réception', 'reception'],
          ['Cartons', 'cartons'], ['Départ', 'departure'], ['Reste à solder', 'remaining'],
        ]) {
          const td = make(doc, 'td');
          const button = make(doc, 'button', 'kmc-hub-board-cell');
          button.appendChild(make(doc, 'strong', 'kmc-hub-stage-primary', order[key] || '—'));
          button.type = 'button';
          button.setAttribute('data-hub-global-stage', label);
          button.setAttribute('aria-label', order.reference + ' · ' + label + ' · ' + (order[key] || '—'));
          const state = order.stage_states && order.stage_states[key];
          if (['muted','waiting','progress','warning','ready','complete','critical','locked'].includes(state)) {
            button.classList.add('is-stage-'+state);
          }
          if (order.current_key === key && !['locked','complete'].includes(state)) {
            button.classList.add('is-stage-current');
            button.setAttribute('aria-current', 'step');
            // Le texte porte le sens indépendamment du halo et de la couleur.
            const focusLabel = state === 'critical' ? 'INCIDENT À TRAITER'
              : state === 'warning' ? 'POINT À RÉSOUDRE'
              : state === 'waiting' ? 'EN ATTENTE'
              : state === 'ready' ? 'PRÊT À AGIR'
              : state === 'progress' ? 'EN COURS'
              : 'À TRAITER';
            const focusSignal = make(doc, 'span', 'kmc-hub-stage-focus-label', focusLabel);
            focusSignal.setAttribute('data-hub-focus-signal', state || 'unknown');
            button.insertBefore(focusSignal, button.firstChild);
          }
          if (state === 'locked') {
            button.setAttribute('aria-label', order.reference + ' · ' + label + ' · Terminée, verrouillée · ' + (order[key] || '—'));
            button.appendChild(make(doc, 'small', 'kmc-hub-stage-proof', '✓ Terminée · verrouillée · voir la preuve'));
          } else if (state === 'complete') {
            button.appendChild(make(doc, 'small', 'kmc-hub-stage-proof', '✓ Terminée · consulter'));
          } else if (order.current_key === key) {
            button.appendChild(make(doc, 'small', 'kmc-hub-stage-proof', '▶ À faire / suivre maintenant'));
          } else if (state === 'muted') {
            button.appendChild(make(doc, 'small', 'kmc-hub-stage-proof', 'À venir'));
          } else if (state === 'waiting') {
            button.appendChild(make(doc, 'small', 'kmc-hub-stage-proof', '◷ En attente'));
          }
          if (key === 'remaining' && order.attention) button.classList.add('is-attention');
          if (key === 'remaining' && order.remaining_detail) {
            button.appendChild(make(doc, 'small', '', order.remaining_detail));
          }
          button.addEventListener('click', event => openMenu(order, label, order[key], event));
          button.addEventListener('contextmenu', event => {
            event.preventDefault();
            openMenu(order, label, order[key], event);
          });
          const actions = make(doc,'div','kmc-hub-kanban-stage-actions');
          actions.appendChild(button);
          // Raccourci de navigation : ouvre les liens vers l’atelier canonique.
          const nextText = safe(order.next_action);
          const isWaitingOnly = /^(attendr|attente|suivre|consulter|aucune)/i.test(nextText);
          if (canOperate && order.current_key===key && !['locked','complete'].includes(state) && !isWaitingOnly) {
            const command = make(doc,'button','kmc-hub-kanban-action','Ouvrir l’atelier · '+label);
            command.type='button';
            command.setAttribute('data-hub-inline-action',key);
            command.setAttribute('aria-label',order.reference+' · Ouvrir l’atelier : '+label);
            command.addEventListener('click',event=>{
              event.stopPropagation();
              openMenu(order,label,order[key],event);
            });
            actions.appendChild(command);
          }
          td.appendChild(actions);
          tr.appendChild(td);
        }
        body.appendChild(tr);
      }
    };
    if(marketReadOnly && !visualPO){
      const kanbanLink=make(doc,'a','kmc-hub-app-branch','Vue PO · Kanban');
      kanbanLink.setAttribute('href',boardHref);header.appendChild(kanbanLink);
    }
    if(canOperate && !visualPO){
      const pilot=make(doc,'button','kmc-hub-app-branch','Vue PO · pilote');
      pilot.type='button';pilot.setAttribute('data-hub-po-pilot-toggle','');
      pilot.setAttribute('aria-pressed','false');
      header.replaceChildren(headerTitle,pilot,headerCount);
      pilot.addEventListener('click',async()=>{
        closeMenu();
        const serial=++pilotRequest;
        if(poMode){
          poMode=false;pilot.setAttribute('aria-pressed','false');pilot.textContent='Vue PO · pilote';
          headerTitle.textContent=orderHeader;search.placeholder='Rechercher une commande ou un marché';
          search.setAttribute('aria-label',search.placeholder);renderRows();return;
        }
        pilot.disabled=true;
        try{
          const data=await requestJSON(fetchFn,'/api/hub/board?view=po');
          if(serial!==pilotRequest)return;
          if(data.scope!=='HUB_GLOBAL'||!Array.isArray(data.purchase_orders))throw new Error('Projection PO indisponible');
          poRows=data.purchase_orders;poMode=true;
          pilot.setAttribute('aria-pressed','true');pilot.textContent='Revenir aux commandes';
          headerTitle.textContent=marketReadOnly?'PO · Mes marchés autorisés':'PO fournisseurs · Tous les marchés';
          search.placeholder='Rechercher PO, fournisseur, commande ou marché';search.setAttribute('aria-label',search.placeholder);
          renderRows();
        }catch(error){headerCount.textContent='Vue PO indisponible : '+error.message;}
        finally{pilot.disabled=false;}
      });
    }
    if(visualPO){
      const refresh=make(doc,'button','kmc-hub-app-branch','Réessayer');
      refresh.type='button';
      refresh.setAttribute('data-hub-v8-retry','');
      refresh.addEventListener('click',async()=>{
        refresh.disabled=true;
        try{
          await visualRefresh();
          poMode=true;search.hidden=false;search.placeholder='Rechercher une PO, commande, QR…';search.setAttribute('aria-label',search.placeholder);headerTitle.textContent=marketReadOnly?'PO · Mes marchés autorisés':'PO fournisseurs · Tous les marchés';
          const entry=visualOpen.get(visualActive);
          if(entry?.handle && !entry.loading && !entry.handle.busy?.())await entry.handle.reload?.();
        }catch(error){headerCount.textContent=error.message;}
        finally{refresh.disabled=false;}
      });
      header.appendChild(refresh);
      // Ouverture directe sur le Kanban PO depuis le menu normal.
      try{await visualRefresh();poMode=true;headerTitle.textContent=marketReadOnly?'PO · Mes marchés autorisés':'PO fournisseurs · Tous les marchés';search.placeholder='Rechercher une PO, commande, QR…';search.setAttribute('aria-label',search.placeholder);renderVisualPO();
      }catch(error){visualLoading?.remove();if(visualHost)visualHost.hidden=true;scroll.hidden=true;header.hidden=false;search.hidden=true;headerTitle.textContent='Hub indisponible';header.appendChild(headerCount);headerCount.textContent='Vue PO indisponible : '+error.message;}
      // Même signal inter-instances que la Direction, mais relecture ciblée
      // du Kanban : aucun remontage du poste ni perte des onglets ouverts.
      global.KomerceDashboardFreshness?.watch?.({
        root, pollMs:30000, streamEnabled: !marketReadOnly,
        isBusy:()=>Boolean(visualRead||visualOpen.get(visualActive)?.loading||visualOpen.get(visualActive)?.handle?.busy?.()||editingPO()),
        refresh:async()=>{
          try{
            const data=await visualRefresh({background:true});
            if(data){poMode=true;search.hidden=false;if(visualConnectionNotice)visualConnectionNotice.hidden=true;headerCount.removeAttribute('data-hub-v8-stale');root.removeAttribute('data-hub-v8-access-denied');}
            return data;
          }catch(error){
            headerCount.setAttribute('data-hub-v8-stale','true');
            if(visualConnectionNotice)visualConnectionNotice.hidden=false;
            else headerCount.textContent='Chargement indisponible — reconnexion automatique.';
            if(error.status===401||error.status===403){
              if(visualHost)visualHost.hidden=true;
              header.hidden=false;headerTitle.textContent='Accès au Hub indisponible';header.appendChild(headerCount);headerCount.textContent='Session ou autorisation à vérifier.';root.setAttribute('data-hub-v8-access-denied','true');
            }
            return null;
          }
        },
      });
    }
    search.addEventListener('input', ()=>{closeMenu();renderRows();});
    try {
      const payload = await requestJSON(fetchFn, '/api/hub/board'+(marketQuery?'?'+marketQuery.slice(1):''));
      if (payload.scope !== 'HUB_GLOBAL' || !Array.isArray(payload.orders)
        || (marketReadOnly && payload.audience!=='MARKET_SCOPED')) {
        throw new Error('Réponse globale Hub invalide');
      }
      if (user?.role === 'market_operator'
        && payload.audience === 'MARKET_SCOPED'
        && Array.isArray(payload.markets)) {
        const scopeLabel = doc.querySelector?.('.kmc-hub-global-scope');
        if (scopeLabel) {
          const markets = [...new Set(payload.markets.map(market => safe(market).trim()).filter(Boolean))];
          scopeLabel.textContent = markets.length
            ? 'Hub · ' + markets.join(', ')
            : 'Hub · Aucun marché autorisé';
        }
      }
      rows = payload.orders;
      renderRows();
      return payload;
    } catch (error) {
      if(visualPO)return null;
      body.replaceChildren();
      headerCount.textContent = 'Indisponible';
      const tr = make(doc, 'tr');
      const td = make(doc, 'td', 'kmc-hub-app-list-error',
        'Impossible de charger la vue centrale Hub : ' + error.message);
      td.colSpan = 7;
      tr.appendChild(td);
      body.appendChild(tr);
      return null;
    }
  }


  const ADMIN_PO_STAGE = Object.freeze({
    draft: 'Brouillon à préparer',
    issued_not_sent: 'Envoi à prouver',
    sent: 'En attente fournisseur',
    confirmed: 'Confirmée fournisseur',
    partially_received: 'Réception partielle',
    received: 'Réceptionnée',
    cancelled: 'Annulée',
  });

  async function renderAdministrationBoard(root, {document:doc, fetch:fetchFn, user} = {}) {
    if (!root || !doc || typeof fetchFn !== 'function') throw new Error('hub_admin_board_context_missing');
    if (!['admin','agent_hub'].includes(user && user.role)) throw new Error('hub_admin_board_role_not_allowed');
    boardDisposers.get(root)?.();
    boardDisposers.delete(root);
    root.replaceChildren();

    const top = make(doc, 'div', 'kmc-hub-global-toolbar');
    top.appendChild(make(doc, 'strong', '', 'Achats fournisseurs · Tous les marchés'));
    const count = make(doc, 'span', 'kmc-hub-global-count', 'Chargement…');
    top.appendChild(count);
    root.appendChild(top);
    const stats = make(doc, 'div', 'kmc-hub-admin-stats');
    stats.setAttribute('data-hub-admin-stats', '');
    root.appendChild(stats);

    const tools = make(doc, 'div', 'kmc-hub-admin-toolbar');
    const tabs = make(doc, 'div', 'kmc-hub-admin-tabs');
    const views = [
      {id:'engagements', label:'PO & engagements'},
      {id:'payments', label:'Paiements fournisseurs'},
    ];
    const buttons = [];
    let view = 'engagements';
    for (const option of views) {
      const button = make(doc, 'button', 'kmc-hub-admin-tab', option.label);
      button.type = 'button';
      button.setAttribute('data-hub-admin-view', option.id);
      button.addEventListener('click', () => {view=option.id; renderRows();});
      tabs.appendChild(button);
      buttons.push(button);
    }
    tools.appendChild(tabs);
    const search = make(doc, 'input', 'kmc-hub-app-search');
    search.type = 'search';
    search.placeholder = 'Rechercher PO, fournisseur ou marché';
    search.setAttribute('aria-label', search.placeholder);
    tools.appendChild(search);
    root.appendChild(tools);

    const scroll = make(doc, 'div', 'kmc-hub-board-scroll');
    const table = make(doc, 'table', 'kmc-hub-board kmc-hub-admin-table');
    table.setAttribute('aria-label', 'Ordres d’achat et engagements fournisseurs du Hub');
    const head = make(doc, 'thead');
    const body = make(doc, 'tbody');
    table.appendChild(head);
    table.appendChild(body);
    scroll.appendChild(table);
    root.appendChild(scroll);

    const note = make(doc, 'p', 'kmc-hub-admin-note',
      'Autorisation de la directrice : deux décisions distinctes (engagement d’achat, paiement fournisseur), ' +
      'tracées avec décideur, date, montant et pièce. Aucune validation n’est déduite du statut de PO ni d’un débit.');
    root.appendChild(note);

    const menu = make(doc, 'div', 'kmc-hub-board-menu');
    menu.setAttribute('role', 'dialog');
    menu.setAttribute('aria-label', 'Actions et justificatifs de la PO');
    menu.setAttribute('data-hub-admin-menu', '');
    menu.hidden = true;
    root.appendChild(menu);
    let anchor;
    const closeMenu = () => {
      menu.hidden = true;
      menu.setAttribute('data-hub-request', String(Date.now()) + '-closed');
      anchor?.clear();
    };
    anchor=anchoredMenu(menu,scroll,doc,closeMenu);
    installMenuDismiss(root, doc, menu, closeMenu, anchor.move, anchor.restoreFocus);
    const openMenu = (po, field, value, event) => {
      menu.replaceChildren();
      menu.scrollTop = 0;
      menu.classList.remove('is-editing','is-purchasing-flow');
      menu.appendChild(make(doc, 'strong', 'kmc-hub-board-menu-title',
        'PO ' + smallRef(po.id) + ' · ' + field));
      menu.appendChild(make(doc, 'p', 'kmc-hub-board-menu-summary', value));
      // Pas de lien "Ouvrir la PO" répété dans toutes les colonnes. Chaque
      // cellule exprime une action possible ou une dépendance précise.
      const close = make(doc, 'button', 'kmc-hub-board-menu-action is-dismiss', 'Fermer');
      close.type = 'button';
      close.addEventListener('click', closeMenu);
      menu.appendChild(close);
      menu.hidden = false;
      if (global.KomerceHubContextActions) {
        global.KomerceHubContextActions.administration(menu,{
          doc,fetch:fetchFn,user,po,field,grants:viewerGrants,
          refresh:()=>renderAdministrationBoard(root,{document:doc,fetch:fetchFn,user}),
        });
      } else {
        menu.appendChild(make(doc,'p','kmc-hub-action-explanation',
          'Les actions de cette étape ne sont pas chargées. Actualiser la page.'));
      }
      anchor.select(event?.currentTarget);
      menu.querySelector?.('a,button')?.focus?.({preventScroll:true});
    };
    // Échap et clic extérieur gérés par installMenuDismiss().

    let rows = [];
    let viewerGrants = {};
    const cellAction = (tr, po, field, value, hint) => {
      const td = make(doc, 'td');
      const button = make(doc, 'button', 'kmc-hub-board-cell', value || '—');
      button.type = 'button';
      button.setAttribute('data-hub-admin-stage', field);
      if (field==='Engagement'||field==='Autorisation') {
        button.classList.add('is-stage-decision');
      } else if (field==='Paiement') {
        button.classList.add(value==='Débit constaté'?'is-stage-complete':'is-stage-warning');
      } else if (field==='Fournisseur') {
        button.classList.add(po.sent_at?'is-stage-complete':'is-stage-warning');
      } else if (field==='Réception') {
        button.classList.add(po.received >= po.expected && po.expected>0?'is-stage-complete':
          po.received>0?'is-stage-progress':'is-stage-muted');
      }
      if (hint) button.appendChild(make(doc, 'small', '', hint));
      button.addEventListener('click', event => openMenu(po, field, value, event));
      button.addEventListener('contextmenu', event => {event.preventDefault(); openMenu(po,field,value,event);});
      td.appendChild(button);
      tr.appendChild(td);
    };
    const renderRows = () => {
      body.replaceChildren();
      head.replaceChildren();
      buttons.forEach((button, i) => {
        const active = views[i].id === view;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', String(active));
      });
      const labels = view === 'engagements'
        ? ['PO / Fournisseur','Marché','Commandes','Engagement','Envoi fournisseur','Réception','Paiement']
        : ['PO / Fournisseur','Marché','Débit fournisseur','Autorisation directrice','Preuve'];
      const hrow = make(doc,'tr');
      for (const label of labels) hrow.appendChild(make(doc,'th','',label));
      head.appendChild(hrow);
      const term = safe(search.value).trim().toLocaleLowerCase('fr');
      const matching = rows.filter(po => [po.id,po.supplier,po.market,po.stage,po.payment_evidence]
        .some(v=>safe(v).toLocaleLowerCase('fr').includes(term)));
      count.textContent = matching.length + ' / ' + rows.length + ' PO';
      if (!matching.length) {
        const tr = make(doc,'tr');
        const td = make(doc,'td','',term ? 'Aucune PO correspondante.' : 'Aucune PO fournisseur pour les marchés actifs.');
        td.colSpan=labels.length;
        tr.appendChild(td);
        body.appendChild(tr);
        return;
      }
      for (const po of matching) {
        const tr = make(doc,'tr');
        tr.setAttribute('data-hub-admin-po',po.id);
        const identity = make(doc,'td');
        const wrap = make(doc,'div','kmc-hub-board-identity');
        wrap.appendChild(make(doc,'strong','', 'PO ' + smallRef(po.id)));
        wrap.appendChild(make(doc,'small','', po.supplier));
        const next = po.stage==='draft'?'Préparer la PO':
          po.stage==='issued_not_sent'?'Attester l’envoi':
          po.stage==='sent'?'Suivre le fournisseur':
          po.payment_evidence==='Débit à rapprocher'?'Rapprocher le débit':'Suivre la réception';
        wrap.appendChild(make(doc,'small','kmc-hub-next-action',next));
        identity.appendChild(wrap);
        tr.appendChild(identity);
        tr.appendChild(make(doc,'td','',po.market || '—'));
        if (view === 'engagements') {
          tr.appendChild(make(doc,'td','',String(po.order_count || 0)));
          cellAction(tr,po,'Engagement', ADMIN_PO_STAGE[po.stage] || po.stage || 'À vérifier',
            po.commitment_authorization || 'À valider');
          cellAction(tr,po,'Fournisseur',po.sent_at ? 'Envoi enregistré' : 'Envoi non prouvé');
          cellAction(tr,po,'Réception',
            po.received ? po.received + ' / ' + po.expected + ' reçu(s)' : 'Non reçue',
            po.anomalies ? po.anomalies + ' à contrôler' : '');
          cellAction(tr,po,'Paiement',po.payment_evidence);
        } else {
          cellAction(tr,po,'Paiement',po.payment_evidence,
            po.payment_count ? po.verified_debit_count + ' / ' + po.payment_count + ' preuve(s) de débit' : '');
          cellAction(tr,po,'Autorisation',po.payment_authorization);
          cellAction(tr,po,'Justificatifs',
            po.payment_count ? po.payment_count + ' paiement(s) référencé(s)' : 'Aucun débit référencé');
        }
        body.appendChild(tr);
      }
    };
    search.addEventListener('input',renderRows);
    try {
      const payload = await requestJSON(fetchFn,'/api/hub/administration');
      if (payload.scope !== 'HUB_ADMINISTRATION_GLOBAL' || !Array.isArray(payload.purchase_orders))
        throw new Error('Réponse Administration Hub invalide');
      rows=payload.purchase_orders;
      viewerGrants=payload.viewer_grants || {};
      const metrics=[
        ['PO',payload.kpis?.purchase_orders],
        ['Brouillons',payload.kpis?.drafts],
        ['Envois à prouver',payload.kpis?.to_send],
        ['Suivis fournisseurs',payload.kpis?.supplier_waiting],
        ['Débits à rapprocher',payload.kpis?.payment_to_reconcile],
      ];
      stats.replaceChildren();
      for(const [label,value] of metrics){
        const box = make(doc,'div','kmc-hub-admin-stat');
        box.appendChild(make(doc,'strong','',String(Number(value)||0)));
        box.appendChild(make(doc,'span','',label));
        stats.appendChild(box);
      }
      renderRows();
      return payload;
    } catch (error) {
      count.textContent='Indisponible';
      const tr = make(doc,'tr');
      const td = make(doc,'td','kmc-hub-app-list-error','Administration indisponible : ' + error.message);
      td.colSpan=7;
      tr.appendChild(td);
      body.replaceChildren(tr);
      return null;
    }
  }

  // V42 Gestion : rubriques du mock, données issues des deux lecteurs existants.
  async function renderV42Management(host,{document:doc,fetch:fetchFn,user,location,renderEconomy}={}){
    if(user?.role!=='admin')throw Error('Accès Gestion Hub réservé');
    const tabs=[['activity','Activité'],['purchases','Achats & fournisseurs'],['finance','Finance & coûts'],['settings','Administration']];
    const params=new URLSearchParams(safe(location?.search));
    const state=host._v42Management||(host._v42Management={tab:tabs.some(([key])=>key===params.get('managementTab'))?params.get('managementTab'):'activity',market:params.get('managementMarket')||'ALL'});
    const [br,ar]=await Promise.allSettled([requestJSON(fetchFn,'/api/hub/board?view=po'),requestJSON(fetchFn,'/api/hub/administration')]);
    if(host.isConnected===false)return null;
    const board=br.status==='fulfilled'&&br.value.scope==='HUB_GLOBAL'&&Array.isArray(br.value.purchase_orders)?br.value:null;
    const admin=ar.status==='fulfilled'&&ar.value.scope==='HUB_ADMINISTRATION_GLOBAL'&&Array.isArray(ar.value.purchase_orders)?ar.value:null;
    const markets=[...new Set([...(board?.markets||[]),...(admin?.markets||[])])].filter(m=>/^[A-Z]{2}$/.test(m)).sort();
    if(state.market!=='ALL'&&!markets.includes(state.market))state.market='ALL';
    const pos=(board?.purchase_orders||[]).filter(p=>!p.cancelled),adminRows=admin?.purchase_orders||[];
    const ref=p=>{const value=safe(p.reference).trim();return !value||/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)?'Non disponible':value;};
    const money=(amount,currency)=>Number.isFinite(amount)&&currency?new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(amount)+' '+currency:'Non disponible';
    const link=(label,href)=>{const a=make(doc,'a','kmc-hub-app-branch',label);a.setAttribute('href',href);return a;};
    const matchMarket=market=>state.market==='ALL'||safe(market).split(' · ').includes(state.market);
    const section=(title,key)=>{const node=make(doc,'section','kmc-hub-po-v8-summary');node.setAttribute('data-hub-management-section',key);node.appendChild(make(doc,'h3','',title));return node;};
    const table=(headers,rows,empty)=>{
      const viewport=make(doc,'div','kmc-hub-board-scroll'),t=make(doc,'table','kmc-hub-board kmc-hub-admin-table');
      const head=make(doc,'thead'),h=make(doc,'tr');headers.forEach(label=>h.appendChild(make(doc,'th','',label)));head.appendChild(h);t.appendChild(head);
      const body=make(doc,'tbody');
      for(const row of rows){const tr=make(doc,'tr');for(const value of row){const cell=make(doc,'td','');if(value&&typeof value==='object')cell.appendChild(value);else cell.textContent=projected(value);tr.appendChild(cell);}body.appendChild(tr);}
      if(!rows.length){const tr=make(doc,'tr'),td=make(doc,'td','',empty);td.colSpan=headers.length;tr.appendChild(td);body.appendChild(tr);}
      t.appendChild(body);viewport.appendChild(t);return viewport;
    };
    const frame=make(doc,'section','kmc-hub-po-visual kmc-hub-v42-management');frame.setAttribute('data-hub-v42-management','');
    const top=make(doc,'div','kmc-hub-po-v8-topline'),identity=make(doc,'div','kmc-hub-po-v8-heading');
    identity.append(make(doc,'h2','','Gestion du Hub'),make(doc,'p','kmc-hub-po-v8-muted','Pilotage et consultation · Les actions restent dans les Opérations.'));
    top.append(identity,link('Opérations',HUB_PATH+'?branch=operations'));frame.appendChild(top);
    const market=make(doc,'select','kmc-hub-app-search');market.setAttribute('aria-label','Marché de gestion');
    for(const code of ['ALL',...markets]){const opt=make(doc,'option','',code==='ALL'?'Tous les marchés':code);opt.value=code;market.appendChild(opt);}
    market.value=state.market;frame.appendChild(market);
    const nav=make(doc,'nav','kmc-hub-admin-tabs');nav.setAttribute('aria-label','Rubriques de gestion');
    const body=make(doc,'div','kmc-hub-management-content'),buttons=[];
    for(const [key,label] of tabs){const btn=make(doc,'button','kmc-hub-admin-tab',label);btn.type='button';btn.setAttribute('data-hub-management-tab',key);btn.addEventListener('click',()=>{state.tab=key;paint();});nav.appendChild(btn);buttons.push([key,btn]);}
    frame.append(nav,body);host.replaceChildren(frame);
    const sumKnown=(rows,key)=>rows.every(row=>Number.isSafeInteger(row[key])&&row[key]>=0)?rows.reduce((n,row)=>n+row[key],0):null;
    const poRefFor=p=>[...new Set(pos.filter(row=>row.id===p.id).map(ref))].join(' · ')||'Non disponible';
    function paint(){
      buttons.forEach(([key,btn])=>{btn.setAttribute('aria-pressed',String(state.tab===key));btn.classList.toggle('is-active',state.tab===key);});
      body.replaceChildren();
      if(state.tab==='activity'){
        const panel=section('Activité par marché','activity');
        panel.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Situation instantanée · sans consolidation périodique.'));
        const rows=(state.market==='ALL'?markets:[state.market]).map(code=>{
          const p=pos.filter(row=>row.market===code),work=Array.isArray(board?.logistics_work)?board.logistics_work.filter(row=>row.market===code):null;
          return [code,board?p.filter(row=>!row.sent_at).length:null,board?p.filter(row=>row.sent_at&&!row.confirmed_at).length:null,board?sumKnown(p,'missing'):null,work?sumKnown(work,'boxes_in_progress'):null,null,board?p.filter(row=>row.anomalies>0||(row.exceptions||[]).length>0).length:null];
        });
        panel.appendChild(table(['Marché','PO à transmettre','Confirmations attendues','Articles attendus','COMBOX en cours (flux projetés)','Expéditions parties','PO avec écart'],rows,board?'Aucun marché':'Non disponible'));
        body.appendChild(panel);
        const history=section('Historique opérationnel','operational-history');history.append(make(doc,'p','kmc-hub-po-v8-muted','Exceptions et PO soldées : consultation dans les Opérations.'),link('Retour aux Opérations',HUB_PATH+'?branch=operations'));body.appendChild(history);
      }else if(state.tab==='purchases'){
        const panel=section('Registre des PO','purchase-register');
        panel.appendChild(table(['PO / marché','Fournisseur','Mode','Confirmation','Règlement','Dossier'],pos.filter(p=>matchMarket(p.market)).map(p=>[
          ref(p)+' · '+p.market,p.supplier,p.trigger_mode==='auto'?'Auto':p.trigger_mode==='manual'?'Manuel':null,p.confirmed_at?'Confirmée':p.sent_at?'En attente':p.purchase_step==='draft'?'À transmettre':null,adminRows.find(a=>a.id===p.id)?.payment_evidence,
          link('Consulter',HUB_PATH+'?branch=operations&market='+encodeURIComponent(p.market)+'&sel='+encodeURIComponent('po:'+p.id)+'&from=management&managementTab='+encodeURIComponent(state.tab)+'&managementMarket='+encodeURIComponent(state.market))
        ]),board?'Aucune PO dans ce périmètre':'Non disponible'));body.appendChild(panel);
      }else if(state.tab==='finance'){
        const panel=section('Suivi des règlements fournisseurs','supplier-payment');
        panel.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Autorisation et preuve de débit distinctes. Finance reste l’autorité du montant dû et du règlement effectif.'));
        panel.appendChild(table(['PO / marché','Montant autorisé','Montant dû','Échéance','Reste à payer','État du débit'],adminRows.filter(p=>matchMarket(p.market)).map(p=>[poRefFor(p)+' · '+p.market,state.market==='ALL'||!p.multi_market_legacy?money(p.payment_decision?.amount,p.payment_decision?.currency):null,null,null,null,p.payment_evidence]),admin?'Aucun règlement fournisseur projeté':'Non disponible'));
        panel.appendChild(link('Preuves de règlement',HUB_PATH+'?branch=administrative'));body.appendChild(panel);
        // ECO V13 owns the economic projections; Gestion Hub is a read-only consumer.
        const economics=section('Activité du Hub · Refacturation marchés','hub-economics');
        economics.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Périmètre et période économiques pilotés dans la vue ECO ci-dessous.'));
        if(typeof renderEconomy==='function'){
          const economicHost=make(doc,'div','kmc-hub-v42-economy-content');
          economicHost.setAttribute('data-hub-v42-economy','');
          economics.appendChild(economicHost);
          Promise.resolve().then(()=>renderEconomy(economicHost)).catch(()=>{
            economicHost.replaceChildren(make(doc,'p','hlc-director-empty','Données économiques indisponibles.'));
          });
        }else economics.appendChild(make(doc,'p','hlc-director-empty','Données économiques indisponibles.'));
        body.appendChild(economics);
      }else{
        const settings=section('Réglages','settings');settings.appendChild(make(doc,'p','kmc-hub-po-v8-muted','Organisation fournisseurs : Non disponible'));body.appendChild(settings);
        const journal=section('Journal des décisions','decision-journal');
        const decisions=adminRows.filter(p=>matchMarket(p.market)).flatMap(p=>['commitment_decision','payment_decision'].filter(key=>p[key]).map(key=>{const d=p[key];return [poRefFor(p),p.market,key==='commitment_decision'?'Engagement':'Autorisation de règlement',d.decided_by_name,d.decided_at&&Number.isFinite(Date.parse(d.decided_at))?new Date(d.decided_at).toLocaleString('fr-FR'):null,d.proof_ref];}));
        journal.appendChild(table(['PO','Marché','Décision','Auteur','Date','Justificatif'],decisions,admin?'Aucune décision projetée':'Non disponible'));body.appendChild(journal);
      }
    }
    market.addEventListener('change',()=>{state.market=market.value;paint();});paint();return {board,admin};
  }

  function mount(options = {}) {
    const {root, user, document:doc, location, history, fetch:fetchFn,
      renderAdministrative, renderOperations, renderRequests, renderEconomy} = options;
    if (!root || !doc || !user) throw new Error('hub_workstation_context_missing');
    if (typeof renderAdministrative !== 'function' || typeof renderOperations !== 'function')
      throw new Error('hub_workstation_renderers_missing');
    const role = safe(user.role);
    const visibleRoles=['admin','agent_hub','market_operator','agent_relais','finance','sourcing','support'];
    if(!visibleRoles.includes(role)) throw new Error('hub_workstation_role_not_allowed');
    const administrativeAllowed = role === 'admin' || role === 'agent_hub';
    const params = new URLSearchParams(safe(location?.search));
    const scopedPO=/^po:[A-Za-z0-9-]{1,128}$/.test(params.get('sel')||'')&&/^[A-Z]{2}$/.test(params.get('market')||'')&&parseBranch(safe(location?.search))==='operations'&&administrativeAllowed;
    const scopedMarketRead = role === 'market_operator' && params.has('market') && parseBranch(safe(location?.search))==='operations';
    if (params.has('market') && !scopedPO && !scopedMarketRead && history?.replaceState) {
      params.delete('market');
      history.replaceState(null,'',HUB_PATH + (params.toString() ? '?' + params.toString() : ''));
    }
    const requested=parseBranch(safe(location?.search));
    const requestsAllowed=administrativeAllowed&&typeof renderRequests==='function';
    const branch=requestsAllowed&&params.has('client_request_ref')?'requests':requested==='requests'?(requestsAllowed?'requests':'operations'):(requested==='administrative'||requested==='direction')?(administrativeAllowed?'direction':'operations'):requested;
    const v42Management=role==='admin'&&branch==='direction'&&requested!=='administrative'&&params.get('view')==='management';
    root.replaceChildren();
    root.className='kmc-hub-app';
    const header=make(doc,'header','kmc-hub-app-header');
    const heading=make(doc,'div','kmc-hub-app-title');
    heading.appendChild(make(doc,'span','kmc-hub-app-eyebrow','KOMERCE · HUB'));
    heading.appendChild(make(doc,'h1','',role === 'market_operator' ? 'Hub · Mes marchés' : 'Hub · Tous les marchés'));
    heading.appendChild(make(doc,'p','','Achats fournisseurs, réception, préparation et expéditions'));
    header.appendChild(heading);
    // Mode plein poste : garder l'action dans le Kanban, libérer l'espace
    // occupé par le menu de navigation, sans perdre l'accès à ce menu.
    // Défaut pour les agents Hub sur la branche opérationnelle uniquement.
    const focusToggle=make(doc,'button','kmc-hub-focus-toggle');
    focusToggle.type='button';
    focusToggle.setAttribute('data-hub-focus-toggle','');
    let focusEnabled=((role==='agent_hub'||(role==='admin'&&params.get('ux')!=='legacy')) && branch==='operations')||v42Management;
    const applyFocus=() => {
      root.classList.toggle('is-focus-workspace',focusEnabled);
      doc.body?.classList?.toggle('kmc-hub-agent-focus',focusEnabled);
      focusToggle.setAttribute('aria-pressed',String(focusEnabled));
      focusToggle.textContent=focusEnabled?'↙ Réafficher la navigation':'⤢ Agrandir le Kanban';
      focusToggle.setAttribute('aria-label',focusEnabled
        ?'Quitter le mode concentré et réafficher la navigation':'Activer le mode concentré du Hub');
    };
    focusToggle.addEventListener('click',()=>{
      focusEnabled=!focusEnabled;
      applyFocus();
    });
    header.appendChild(focusToggle);
    applyFocus();
    const v42Chrome=((role==='admin'||role==='agent_hub')&&branch==='operations'&&params.get('ux')!=='legacy')||v42Management;
    if(v42Chrome)root.classList.add('is-v42-chrome');
    if(!v42Chrome)root.appendChild(header);
    // Postes Direction et Agent Hub : plein poste par défaut, navigation récupérable par un petit bouton discret (hors maquette).
    else root.appendChild(focusToggle);
    const nav=make(doc,'nav','kmc-hub-app-branches');
    nav.setAttribute('aria-label','Postes de travail Hub');
    for(const id of ['operations','direction',...(requestsAllowed?['requests']:[])]){
      if(id !== 'operations' && !administrativeAllowed)continue;
      const spec=BRANCHES[id];
      const link=make(doc,'a','kmc-hub-app-branch');
      const branchHref=href(id,safe(location?.search));
      const selectedMarket=params.get('market');
      link.setAttribute('href',scopedMarketRead&&id==='operations'&&selectedMarket
        ? branchHref+'&market='+encodeURIComponent(selectedMarket) : branchHref);
      link.setAttribute('data-hub-branch',id);
      if(id === branch){link.classList.add('is-active');link.setAttribute('aria-current','page');}
      const copy=make(doc,'span','kmc-hub-app-branch-copy');
      copy.appendChild(make(doc,'strong','',spec.label));
      copy.appendChild(make(doc,'small','',spec.hint));
      link.appendChild(copy);
      nav.appendChild(link);
    }
    if(!v42Chrome)root.appendChild(nav);
    const layout=make(doc,'div','kmc-hub-app-layout is-table');
    const content=make(doc,'section','kmc-hub-app-content');
    content.setAttribute('data-hub-active-branch',branch);
    // La Direction dispose d'un onglet de lecture propre. Le Kanban reste
    // le premier contenu de la vue Opérations, sans file déployée au-dessus.
    const host=make(doc,'div','kmc-hub-app-workspace');
    host.setAttribute('data-hub-branch-workspace',branch);
    content.appendChild(host);
    layout.appendChild(content);
    root.appendChild(layout);
    // Ancien lien direct conservé pour les preuves historiques, jamais un troisième onglet.
    const legacyAdministration=branch==='direction'&&requested==='administrative';

    const adminHost=legacyAdministration?make(doc,'div','kmc-hub-direction-administration'):null;
    const directorHost=make(doc,'div','kmc-hub-direction-decisions');
    if(branch==='direction'){
      if(legacyAdministration){
        const back=make(doc,'a','kmc-hub-app-branch','Retour à Direction Hub');
        back.setAttribute('href',HUB_PATH+'?branch=direction');
        host.append(back,adminHost);
      }else host.appendChild(directorHost);
    }
    const reloadCases=()=>Promise.resolve(
      branch === 'direction'
        ? (legacyAdministration?renderAdministrative(adminHost):v42Management?renderV42Management(directorHost,{document:doc,fetch:fetchFn,user,location,renderEconomy}):renderDirectorQueue(directorHost,{document:doc,fetch:fetchFn,user,renderEconomy}))
        :branch==='requests'?renderRequests(host):renderOperations(host)
    );
    const selected=reloadCases();
    const directorLoad=branch==='direction' ? selected : Promise.resolve(null);
    // Direction = vue read-only. SSE inter-instances + relecture de secours
    // restent strictement séparés des writers Achats/Opérations.
    const liveSync = branch==='direction' && !legacyAdministration && !v42Management && global.KomerceDashboardFreshness?.watch
      ? global.KomerceDashboardFreshness.watch({root:host, refresh:reloadCases, pollMs:60000})
      : null;
    selected.catch?.(()=>{});
    const selectPO=id=>{
      if(branch !== 'direction' || !adminHost)return;
      const cells=adminHost.querySelectorAll?.('[data-hub-admin-po]') || [];
      const row=[...cells].find(node=>node.getAttribute('data-hub-admin-po')===id);
      if(row?.scrollIntoView)row.scrollIntoView({block:'nearest'});
    };
    const selectOrder=id=>{
      if(branch !== 'operations')return;
      const rows=host.querySelectorAll?.('[data-hub-global-order]') || [];
      const row=[...rows].find(node=>node.getAttribute('data-hub-global-order')===id);
      if(row?.scrollIntoView)row.scrollIntoView({block:'nearest'});
    };
    return Object.freeze({branch,reloadCases,selectPO,selectOrder,directorLoad,liveSync});
  }

  global.KomerceCanonicalHubWorkstation = Object.freeze({
    mount, renderGlobalBoard, renderAdministrationBoard, renderDirectorQueue, renderV42Management, parseBranch, href, BRANCHES, PO_STAGE,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
