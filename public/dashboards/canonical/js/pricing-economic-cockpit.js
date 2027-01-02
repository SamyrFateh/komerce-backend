/**
 * @komerce-arch
 * @role          canonical-pricing-economic-cockpit-ui
 * @domain        admin-dashboard
 * @layer         ui-orchestration
 * @criticality   high
 * @inputs        pricing_workspace_projection, server_market_corridor_projection, server_market_decision_projection
 * @outputs       economic_cockpit_dom, explicit_market_price_decision_requests
 * @depends       public/dashboards/canonical/js/pricing-workspace.js, public/dashboards/canonical/js/pricing-equilibrium-panel.js
 * @used-by       public/dashboards/canonical/index.html
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      mock_is_ui_contract, variable_or_fixed_is_nature_direct_or_mutualized_is_perimeter, mutualized_quote_part_is_market_scoped, calculated_values_are_read_only, final_market_price_is_primary_product_lever, browser_never_recomputes_economic_truth
 * @impact-areas  admin-dashboard, pricing, economic-engine, market-autonomy
 * @version       2026-09
 */

'use strict';

(function initPricingEconomicCockpit(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root) return;
  root.KomercePricingEconomicCockpit = api;
  api.install(root);
})(typeof globalThis !== 'undefined' ? globalThis : null, function createPricingEconomicCockpit() {
  const COCKPIT_ATTR = 'pricingEconomicCockpit';
  const MAX_CATEGORY_ROWS = 8;

  function el(doc, tag, className, value) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = String(value);
    return node;
  }

  // Recherche produit (nom, référence, SKU) : l'identifiant technique reste la valeur de la liste, jamais un texte à saisir.
  function createProductPicker(doc,kit,search){
    const query=kit.field({label:'Rechercher le produit',name:'product_search',required:false,placeholder:'Nom, référence ou SKU'});
    query.type='search';query.autocomplete='off';
    const product=kit.field({label:'Produit',name:'product_id',choices:[['','Recherchez puis choisissez un produit']]});
    const sku=kit.field({label:'SKU',name:'sku_id',required:false,choices:[['','Non précisé']]});
    const note=el(doc,'small','kmc-eco-hint','');note.setAttribute('role','status');product.parentNode?.append?.(note);
    let found=[],run=0,timer=null;
    const fill=(select,list)=>select.replaceChildren(...list.map(([v,t])=>{const o=el(doc,'option','',t);o.value=v;return o;}));
    const skus=()=>{
      const p=found.find(x=>x.id===product.value),list=p?.skus||[],term=query.value.trim().toUpperCase();
      const describe=k=>[k.sku,...Object.values(k.options||{})].filter(Boolean).join(' · ');
      fill(sku,[['',list.length>1?'Choisir un SKU (facultatif)':'Non précisé'],...list.map(k=>[k.id,describe(k)])]);
      sku.value=(list.length===1?list[0]:list.find(k=>String(k.sku).toUpperCase()===term))?.id||'';
    };
    const load=async()=>{
      const term=query.value.trim(),mine=++run;
      if(term.length<2||typeof search!=='function')return;
      note.textContent='Recherche…';
      try{
        const data=await search(term);if(mine!==run)return;
        found=data.products||[];
        fill(product,[['',found.length?'Choisir parmi '+found.length+' produit(s)':'Aucun produit actif trouvé'],...found.map(p=>[p.id,p.name+' · '+p.product_ref])]);
        product.value=found.length===1?found[0].id:'';skus();
        note.textContent=data.more?'Plus de 20 résultats : précisez la recherche.':'';
      }catch(error){if(mine===run)note.textContent=error.message||'Recherche indisponible.';}
    };
    query.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(load,300);});
    query.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();clearTimeout(timer);void load();}});
    product.addEventListener('change',skus);
    return {product,sku,load};
  }

  // V7 consultation reads the persistent server model; no business math.
  function v7Money(value, currency = 'EUR') {
    if (typeof value !== 'string' || !(/^-?\d+(?:\.\d+)?$/).test(value)) return 'Non disponible';
    const [integer, fraction=''] = value.split('.');
    const grouped=integer.replace(/\B(?=(\d{3})+(?!\d))/g,'\u202f');
    const decimals=currency==='EUR'?fraction.slice(0,2).padEnd(2,'0'):fraction.replace(/0+$/,'');
    return grouped+(decimals?','+decimals:'')+' '+currency;
  }

  function observationMoney(model,value){
    const p=model?.activityCurrencyProjection;
    // The historical model is kept for compatibility with offline fixtures.
    // Once a projection is present, never display the KMF source as a fallback.
    if(!p)return v7Money(typeof value==='number'&&Number.isFinite(value)?String(value):value,'KMF');
    if(value==null||p.fxStatus==='FX_UNAVAILABLE'||!p.currency)return 'Non disponible';
    return v7Money(p.amounts?.[String(value)],p.currency);
  }
  function observationCurrencyNote(model){
    const p=model?.activityCurrencyProjection;
    if(!p)return 'montants sources KMF';
    if(p.fxStatus==='FX_UNAVAILABLE')return 'projection monétaire indisponible, aucun repli sur la devise source';
    return 'montants en '+p.currency+' · projection à parité gouvernée, pas de reconstitution native historique';
  }

  function canCost(model,action){return model?.preparationOnly===true? ['reference','budget'].includes(action)&&model?.costCapabilities?.[action]===true : model?.central===true||model?.costCapabilities?.[action]===true;}

  function selectedCenterPost(posts,state){
    return (Array.isArray(posts)?posts:[]).find(p=>p.id===state?.postId&&p.center_id===state?.centerId&&p.family_id===state?.familyId)||null;
  }

  function createV7CostCenters(doc, model, actions={}) {
    const host=el(doc,'section','kmc-v7-centers');
    host.dataset.v7Centers='';
    const state=actions.centerState||{centerId:null,familyId:null,postId:null};
    const centers=Array.isArray(model?.centers)?model.centers:[];
    const analytical=Array.isArray(model?.analyticalCenters)?model.analyticalCenters:null;
    const canonicalCodes=new Set((analytical||[]).map(c=>c.code));
    const consolidated=model?.scope==='GROUP'?model.consolidatedReferences:null;
    const families=Array.isArray(model?.families)?model.families:[];
    const posts=Array.isArray(model?.posts)?model.posts:[];
    const resources=Array.isArray(model?.resources)?model.resources:[];
    function button(label,handler,className='kmc-v7-action'){
      const node=el(doc,'button',className,label);node.type='button';node.addEventListener('click',handler);return node;
    }
    function metric(label,value){
      const node=el(doc,'div','kmc-v7-metric');
      node.append(el(doc,'span','',label),el(doc,'strong','',value));return node;
    }
    function budgetText(summary){
      if(!summary)return 'Non disponible';
      if(summary.totalEur!=null)return v7Money(summary.totalEur);
      return summary.recordedEur==null?'Non renseigné':v7Money(summary.recordedEur)+' · partiel ('+summary.coveredPosts+'/'+summary.totalPosts+')';
    }
    function commitmentTotal(summary){
      if(!summary)return 'À rapprocher';
      if(summary.totalEur!=null)return v7Money(summary.totalEur);
      return summary.recordedEur==null?'À rapprocher':v7Money(summary.recordedEur)+' · partiel ('+summary.coveredCommitments+'/'+summary.totalCommitments+')';
    }
    function structureText(evidence){
      if(evidence?.amountEur!=null)return v7Money(evidence.amountEur,'EUR')+' · structure partielle';
      return evidence?.amountKmf!=null?v7Money(evidence.amountKmf,'KMF')+' · structure partielle (EUR indisponible)':'À rapprocher';
    }
    function sourceCostText(observation){
      if(!observation||observation.observedAmountKmf==null)return 'Aucune observation documentée';
      return observationMoney(model,observation.observedAmountKmf)+' · '+observation.coveredShipments+'/'+observation.totalShipments+' expéditions';
    }
    function sourceCostMetrics(centerCode){
      const row=el(doc,'div','kmc-v7-kpis');
      const labels={MARCHANDISES:'Marchandises',FRET:'Fret',DOUANE:'Douane'};
      const observations=Object.entries(model?.sourceCostObservations||{}).filter(([,o])=>o.centerCode===centerCode);
      for(const [code,o] of observations)row.append(metric(labels[code]||code,sourceCostText(o)));
      return observations.length?row:null;
    }
    function balanceText(balance){return balance?.recordedAvailableEur!=null?v7Money(balance.recordedAvailableEur)+' · sur faits enregistrés':'Non calculable';}
    function metrics(summary,commitments,evidence,balance){
      const row=el(doc,'div','kmc-v7-kpis');
      row.append(metric('Budget enregistré (EUR)',budgetText(summary)),metric('Engagements ouverts (EUR)',commitmentTotal(commitments)),
        metric('Charges constatées',structureText(evidence)),metric('Disponible',balanceText(balance)));return row;
    }
    function commitmentText(p){
      const list=p.commitments||[];
      if(!list.length)return 'Aucun engagement enregistré';
      return list.map(k=>v7Money(k.remaining_native,k.currency)+(k.requires_reconciliation?' · correction à rapprocher':'')).join(' ; ');
    }
    function render(){
      host.replaceChildren();
      const center=centers.find(c=>c.id===state.centerId);
      const heading=el(doc,'div','kmc-v7-heading');
      heading.append(el(doc,'h3','',center?center.label:'Centres de coûts'),
        el(doc,'p','',model?.scope==='GROUP'?(model.referenceScope==='CENTRAL_ONLY'?(consolidated&&!center?'Groupe · références consolidées, couverture partielle · ':'Références centrales · consolidation des centres à rapprocher · '):'Centres groupe · ')+(model.periodStart||''):('Marché '+(model?.marketCode||'')+' · '+(model?.periodStart||''))));
      if(center)heading.append(button('Tous les centres',()=>{state.centerId=null;state.familyId=null;state.postId=null;render();}));
      if(center&&!center.archived_at&&canCost(model,'reference')&&typeof actions.renameReference==='function')
        heading.append(createReferenceLabelForm(doc,'CENTER',center,actions));
      if(center?.archived_at)heading.append(el(doc,'p','kmc-v7-coverage','Centre archivé · consultation des écritures conservées'));
      if(center?.lifecycleAvailable&&!center.archived_at&&center.manuallyConfigured===true&&!canonicalCodes.has(center.code)&&canCost(model,'reference')&&typeof actions.changeLifecycle==='function')
        heading.append(createLifecycleForm(doc,'CENTER',center,centers.filter(c=>c.id!==center.id&&c.manuallyConfigured===true&&!c.archived_at&&!canonicalCodes.has(c.code)),actions));
      const total=!center&&consolidated?consolidated.totals:model;
      host.append(heading,metrics(center?center.budgetSummary:total?.budgetSummary,center?center.commitmentSummary:total?.commitmentSummary,center?center.structureEvidence:total?.structureEvidence,center?center.recordedBalance:total?.recordedBalance));
      if(center){
        const observed=sourceCostMetrics(center.code);
        if(observed)host.append(el(doc,'p','kmc-v7-coverage','Coûts sources observés · cohorte réception relais · hors résultat reconnu'),observed);
      }
      if(!center){
        const overBudget=(consolidated?consolidated.centers:centers).filter(c=>c.recordedBalance?.status==='RECORDED_OVER_BUDGET');
        if(!overBudget.length)state.onlyOverBudget=false;
        if(overBudget.length){
          host.append(button(state.onlyOverBudget?'Tous les centres':'Centres en écart',()=>{
            state.onlyOverBudget=!state.onlyOverBudget;
            render();
          }));
        }
        // V9 : une ligne par centre, ouverture du dossier dans le même espace.
        function centerTable(rows,title){
          const panel=el(doc,'section','kmc-eco-center-panel');
          panel.append(el(doc,'h4','',title));
          const wrap=el(doc,'div','kmc-eco-center-scroll'),table=el(doc,'table','kmc-eco-center-table');
          const head=el(doc,'thead',''),hr=el(doc,'tr','');
          for(const label of ['Centre / activité','Budget','Engagé','Constaté','Disponible','']){const th=el(doc,'th','',label);th.scope='col';hr.append(th);}
          head.append(hr);table.append(head);
          const body=el(doc,'tbody','');
          for(const c of rows){
            const tr=el(doc,'tr',''),name=el(doc,'td',''),title=el(doc,'strong','',c.label);
            name.append(title);
            if(c.code)name.append(el(doc,'small','kmc-eco-center-code',c.code+(c.archived_at?' · Archivé':'')));
            if(Array.isArray(c.sourceScopes)&&c.sourceScopes.length)name.append(el(doc,'small','kmc-eco-center-code','Périmètres sources : '+c.sourceScopes.join(', ')));
            tr.append(name);
            for(const value of [budgetText(c.budgetSummary),commitmentTotal(c.commitmentSummary),structureText(c.structureEvidence),balanceText(c.recordedBalance)]){
              tr.append(el(doc,'td','kmc-eco-center-amount',value));
            }
            const action=el(doc,'td','');
            if(c.id)action.append(button(consolidated&&canonicalCodes.has(c.code)?'Consulter référence centrale':'Ouvrir',()=>{
              state.centerId=c.id;state.familyId=null;state.postId=null;render();
            }));
            else action.append(el(doc,'small','kmc-v7-coverage','À configurer'));
            tr.append(action);body.append(tr);
          }
          if(!rows.length){const tr=el(doc,'tr',''),td=el(doc,'td','kmc-v7-empty','Aucun centre dans ce périmètre.');td.colSpan=6;tr.append(td);body.append(tr);}
          table.append(body);wrap.append(table);panel.append(wrap);host.append(panel);
        }
        const visible=state.onlyOverBudget?overBudget:centers;
        const canonicalCards=consolidated
          ? (state.onlyOverBudget?overBudget:consolidated.centers).map(d=>({...centers.find(c=>c.code===d.code),...d}))
          : analytical
          ? (state.onlyOverBudget?visible.filter(c=>canonicalCodes.has(c.code)):analytical.map(d=>centers.find(c=>c.code===d.code)||d))
          :visible;
        centerTable(canonicalCards,'Centres de coûts');
        if(analytical||consolidated){
          const additional=centers.filter(c=>c.id&&c.manuallyConfigured===true&&!canonicalCodes.has(c.code)&&(!state.onlyOverBudget||c.recordedBalance?.status==="RECORDED_OVER_BUDGET"));
          if(additional.length)centerTable(additional,'Centres complémentaires configurés');
        } if(consolidated){
          const u=consolidated.unclassified;
          host.append(el(doc,'h4','','À qualifier · groupe'),metrics(u?.budgetSummary,u?.commitmentSummary,u?.structureEvidence,u?.recordedBalance),el(doc,'p','kmc-v7-coverage','Faits non rattachés au référentiel V13. Charges non rapprochées : '+(u?.structureEvidence?.unmapped??'Non disponible')));
        }
        if(canCost(model,'reference')&&(typeof actions.initializeReferences==='function'||typeof actions.configureReference==='function')){
          const config=el(doc,'details','kmc-v7-commitment');config.dataset.ecoOpen='configure';
          config.append(el(doc,'summary','','Configurer les centres'));
          // Keep recovery available for incomplete references without promoting it above the cockpit.
          if(typeof actions.initializeReferences==='function'){
            const feedback=el(doc,'p','kmc-v7-coverage');feedback.setAttribute('role','status');
            const initialize=button('Initialiser les centres, familles et postes',async()=>{
              initialize.disabled=true;
              try{await actions.initializeReferences();}catch(e){feedback.textContent=e.message||'Initialisation refusée.';}finally{initialize.disabled=false;}
            });
            initialize.dataset.ecoInitialize='';config.append(initialize,feedback);
          }
          if(typeof actions.configureReference==='function')config.append(createV7ReferenceForm(doc,model,null,'CENTER',actions));
          host.append(config);
        }
        return;
      }
      host.append(metric('Responsable',center.responsible_label||'Non renseigné'));

      const fs=families.filter(f=>f.center_id===center.id);
      const family=fs.find(f=>f.id===state.familyId)||fs[0];
      state.familyId=family?.id||null;
      const selectors=el(doc,'div','kmc-v7-families');
      for(const f of fs){
        const btn=button(f.label,()=>{state.familyId=f.id;state.postId=null;render();},'kmc-v7-family');
        btn.setAttribute('aria-pressed',String(f.id===state.familyId));selectors.append(btn);
      }
      if(!center.archived_at&&canCost(model,'reference')&&typeof actions.createPost==='function'){
        host.append(el(doc,'p','kmc-v7-coverage','Catégorie du nouveau poste'),selectors);
      }
      if(!center?.archived_at&&canCost(model,'reference')&&typeof actions.configureReference==='function'){
        const config=el(doc,'details','kmc-v7-commitment');config.dataset.ecoOpen='configure';
        config.append(el(doc,'summary','','Configurer ce centre'));
        for(const kind of ['FAMILY','RESOURCE','RESPONSIBLE'])config.append(createV7ReferenceForm(doc,model,center,kind,actions));
        host.append(config);
      }
      if(!family){host.append(el(doc,'p','kmc-v7-empty','Aucune famille enregistrée.'));return;}
      const ps=posts.filter(p=>p.center_id===center.id);
      const table=el(doc,'table','kmc-v7-posts');
      const head=el(doc,'thead',''), hr=el(doc,'tr','');
      for(const label of ['Poste','Budget','Engagement restant','Réel','Situation']){
        const th=el(doc,'th','',label);th.scope='col';hr.append(th);
      }
      head.append(hr);table.append(head);
      const body=el(doc,'tbody','');
      for(const p of ps){
        const tr=el(doc,'tr',''),cell=el(doc,'td','');
        const choose=button(p.label+(p.archived_at?' · Archivé':''),()=>{state.postId=p.id;state.familyId=p.family_id;render();},'kmc-v7-post-button');
        choose.setAttribute('aria-pressed',String(state.postId===p.id));
        cell.append(choose);
        tr.append(cell,el(doc,'td','',p.budget?v7Money(p.budget.native,p.budget.currency):'Non renseigné'),
          el(doc,'td','',commitmentText(p)),el(doc,'td','',p.sourceCostObservation?sourceCostText(p.sourceCostObservation):structureText(p.structureEvidence)),el(doc,'td','',p.recordedBalance?.status==='RECORDED_OVER_BUDGET'?'Écart enregistré':p.recordedBalance?.recordedAvailableEur!=null?balanceText(p.recordedBalance):'Non décisionnel'));
        body.append(tr);
      }
      table.append(body);host.append(table);
      if(!center.archived_at&&canCost(model,'reference')&&typeof actions.createPost==='function')host.append(createV7PostForm(doc,model,family,resources.filter(r=>r.center_id===center.id),actions));
      if(!ps.length){
        for(const f of fs)host.append(el(doc,'p','kmc-v7-coverage',f.label));
        host.append(el(doc,'p','kmc-v7-empty','Aucun poste dans ce centre.'));
      }
      const post=ps.find(p=>p.id===state.postId);
      if(post){
        const detail=el(doc,'section','kmc-v7-post-detail');
        detail.setAttribute('aria-label','Détail du poste '+post.label);
        const resource=resources.find(r=>r.id===post.resource_id&&r.center_id===center.id);
        detail.append(el(doc,'h4','',post.label),metric('Ressource',resource?.label||'Non renseignée'),
          metric('Nature',({FIXED:'Fixe',VARIABLE:'Variable',MIXED:'Mixte'})[post.economic_nature]||'À qualifier'),
          metric('Périmètre',({DIRECT:'Direct',MUTUALIZED:'Mutualisé'})[post.allocation_perimeter]||'À qualifier'),
          metric('Clé d’imputation',post.allocation_basis||'Non renseignée'),
          metric('Budget',post.budget?v7Money(post.budget.native,post.budget.currency):'Non renseigné'),
          metric('Engagements',commitmentText(post)),metric(post.sourceCostObservation?'Coût source observé · réception relais':'Charges constatées',post.sourceCostObservation?sourceCostText(post.sourceCostObservation):structureText(post.structureEvidence)),metric('Disponible',balanceText(post.recordedBalance)),
          button('Fermer le détail',()=>{state.postId=null;render();}));
        if(!center.archived_at&&!post.archived_at&&canCost(model,'reference')&&typeof actions.updatePost==='function'){
          if(!post.budget&&!(post.commitments||[]).length&&!post.acceptsStructureActual)
            detail.append(createPostEditForm(doc,model,post,resources.filter(r=>r.center_id===center.id),actions));
          else if(typeof actions.renameReference==='function')detail.append(createReferenceLabelForm(doc,'POST',post,actions));
        }
        if(!center.archived_at&&!post.archived_at&&canCost(model,'budget')&&typeof actions.reviseBudget==='function')detail.append(createV7BudgetForm(doc,model,post,actions));
        if(!center.archived_at&&!post.archived_at&&(canCost(model,'commitment')||canCost(model,'actual'))&&typeof actions.openCommitment==='function'&&typeof actions.moveCommitment==='function')detail.append(createV7CommitmentForms(doc,model,post,actions));
        if(post.archived_at)detail.append(el(doc,'p','kmc-v7-coverage','Poste archivé · consultation des écritures conservées'));
        if(center.lifecycleAvailable&&!center.archived_at&&!post.archived_at&&!post.referenceSourceStatus&&!post.acceptsStructureActual&&canCost(model,'reference')&&typeof actions.changeLifecycle==='function')
          detail.append(createLifecycleForm(doc,'POST',post,[],actions));
        host.append(detail);
      }
    }
    render();return host;
  }

  // Kit unique des formulaires économiques internes : champ (libellé métier + unité), valeur actuelle distincte de la valeur
  // proposée, motif contextualisé, clé d'idempotence et action/retour homogènes. Aucune règle métier ici : le serveur tranche.
  const ECO_INVALID = Symbol('eco-form-invalid');
  function createEcoForm(doc,{title=null,submitLabel,okMessage=null,category=null}){
    const form=el(doc,'form','kmc-v7-budget-form kmc-eco-form');
    form.dataset.ecoForm='';
    if(category)form.dataset.ecoCategory=category;
    if(title)form.append(el(doc,'h4','',title));
    const submit=el(doc,'button','kmc-v7-action',submitLabel),feedback=el(doc,'p','kmc-v7-coverage');
    submit.type='submit';feedback.setAttribute('role','status');
    function field({label,unit=null,name,choices=null,value='',current=null,hint=null,required=true,readOnly=false,maxLength=null,placeholder=''}){
      const wrap=el(doc,'label','kmc-filter-field',label+(unit?' ('+unit+')':'')),input=el(doc,choices?'select':'input','kmc-filter-control');
      input.name=name;input.required=required;
      if(choices){for(const [v,t] of choices){const option=el(doc,'option','',t);option.value=v;input.append(option);}input.value=value!==''?value:choices[0][0];}
      else{input.value=value;input.placeholder=placeholder;input.readOnly=readOnly;if(maxLength)input.maxLength=maxLength;}
      wrap.append(input);
      if(current!=null)wrap.append(el(doc,'small','kmc-eco-current','Valeur actuelle : '+current));
      if(hint)wrap.append(el(doc,'small','kmc-eco-hint',hint));
      form.append(wrap);return input;
    }
    const reason=context=>field({label:'Motif',name:'reason',hint:context,placeholder:'Justification (3 caractères minimum)'});
    let key=null,fingerprint=null,busy=false;
    // Même demande = même clé ; toute modification du corps régénère la clé.
    function requestKey(body){
      const next=JSON.stringify(body);if(next!==fingerprint){key=null;fingerprint=next;}
      if(!key){if(typeof globalThis.crypto?.randomUUID!=='function')return null;key=globalThis.crypto.randomUUID();}
      return key;
    }
    const invalid=message=>{feedback.textContent=message;return ECO_INVALID;};
    function onSubmit(handler){
      form.addEventListener('submit',async e=>{
        e.preventDefault();if(busy)return;
        busy=true;submit.disabled=true;
        try{const result=await handler();if(result!==ECO_INVALID&&okMessage)feedback.textContent=okMessage;}
        catch(error){feedback.textContent=error.message||'Opération refusée.';}
        finally{busy=false;submit.disabled=false;}
      });
    }
    return {form,field,reason,requestKey,invalid,onSubmit,finish(){form.append(submit,feedback);return form;}};
  }

  // V7 consultation reads the persistent server model; no business math.
  function createPostEditForm(doc,model,post,resources,actions){
    const details=el(doc,'details','kmc-v7-commitment');
    details.append(el(doc,'summary','','Modifier le poste'));
    const kit=createEcoForm(doc,{submitLabel:'Enregistrer les modifications',category:'REFERENCE'});
    const label=kit.field({label:'Libellé',name:'label',value:post.label,maxLength:120});
    const nature=kit.field({label:'Nature',name:'nature',value:post.economic_nature,choices:[['FIXED','Fixe'],['VARIABLE','Variable'],['MIXED','Mixte']]});
    const perimeter=kit.field({label:'Attribution',name:'perimeter',value:post.allocation_perimeter,choices:[['DIRECT','Direct'],['MUTUALIZED','Mutualisé']]});
    const basis=kit.field({label:'Clé d’imputation',name:'basis',value:post.allocation_basis});
    const resource=kit.field({label:'Ressource',name:'resource',required:false,value:post.resource_id||'',choices:[['','Non renseignée'],...resources.map(r=>[r.id,r.label])]});
    const reason=kit.reason('Justifiez la modification du poste.');
    kit.finish();details.append(kit.form);
    kit.onSubmit(async()=>{
      const body={familyId:post.family_id,code:post.code,label:label.value.trim(),economicNature:nature.value,
        allocationPerimeter:perimeter.value,allocationBasis:basis.value.trim(),resourceId:resource.value||null,source:'CANONICAL_SOURCE',
        reason:reason.value.trim(),expectedLabel:post.label,expectedNature:post.economic_nature,
        expectedPerimeter:post.allocation_perimeter,expectedBasis:post.allocation_basis,expectedResourceId:post.resource_id||null};
      if(body.label.length<3||!body.allocationBasis||body.reason.length<3)return kit.invalid('Libellé, clé et motif requis.');
      await actions.updatePost(post.id,body);
    });
    return details;
  }

  function createLifecycleForm(doc,kind,reference,targets,actions){
    const wrapper=el(doc,'details','kmc-v7-commitment');
    wrapper.append(el(doc,'summary','',kind==='CENTER'?'Archiver / transférer le centre':'Archiver la ligne'));
    const kit=createEcoForm(doc,{submitLabel:'Confirmer',category:'REFERENCE'});
    const target=kind==='CENTER'?kit.field({label:'Action',name:'targetCenterId',choices:[['','Archiver et conserver les écritures'],...targets.map(c=>[c.id,'Transférer les lignes libres vers '+c.label])]}):null;
    const reason=kit.reason('Les écritures historiques restent consultables. Seules les lignes sans écriture ni source liée peuvent être transférées.');
    kit.finish();wrapper.append(kit.form);
    kit.onSubmit(async()=>{
      if(reason.value.trim().length<3)return kit.invalid('Motif obligatoire.');
      await actions.changeLifecycle({kind,id:reference.id,targetCenterId:target?.value||null,reason:reason.value.trim()});
    });
    return wrapper;
  }

  function createReferenceLabelForm(doc,kind,reference,actions){
    const details=el(doc,'details','kmc-v7-commitment');
    details.append(el(doc,'summary','',kind==='CENTER'?'Modifier le libellé du centre':'Modifier le libellé du poste'));
    const kit=createEcoForm(doc,{submitLabel:'Enregistrer le libellé',category:'REFERENCE'});
    const label=kit.field({label:'Libellé',name:'label',value:reference.label,maxLength:200,current:reference.label});
    const reason=kit.reason('Le libellé change sans déplacer les écritures ni modifier les montants.');
    kit.finish();details.append(kit.form);
    kit.onSubmit(async()=>{
      const body={kind,id:reference.id,expectedLabel:reference.label,label:label.value.trim(),reason:reason.value.trim()};
      if(!body.label||body.label.length>200||body.reason.length<3||body.reason.length>500)return kit.invalid('Libellé ou motif invalide.');
      await actions.renameReference(body);
    });
    return details;
  }

  function createV7ReferenceForm(doc,model,center,kind,actions){
    const labels={CENTER:'Ajouter un centre',FAMILY:'Ajouter une famille',RESOURCE:'Ajouter une ressource',RESPONSIBLE:'Affecter le responsable'};
    const details=el(doc,'details','kmc-v7-commitment');
    const kit=createEcoForm(doc,{submitLabel:'Enregistrer',category:{CENTER:'CENTRE',FAMILY:'REFERENCE',RESOURCE:'REFERENCE',RESPONSIBLE:'AFFECTATION'}[kind]});
    details.dataset.ecoOpen=kind==='CENTER'?'center':kind==='FAMILY'?'family':kind.toLowerCase();
    details.append(el(doc,'summary','',labels[kind]),kit.form);
    const noun={CENTER:'du centre',FAMILY:'de la famille',RESOURCE:'de la ressource',RESPONSIBLE:'du centre'}[kind];
    const fields={};
    if(kind==='RESPONSIBLE'){
      const candidates=model.responsibleCandidates||[];
      const holder=candidates.find(u=>u.id===center.responsible_user_id);
      fields.responsibleUserId=kit.field({label:'Responsable du centre',name:'responsibleUserId',required:false,
        choices:[['','Non affecté'],...candidates.map(u=>[u.id,u.label||'Responsable'])],value:center.responsible_user_id||'',
        current:center.responsible_user_id?(holder?.label||'Responsable affecté'):'Non affecté',hint:'Un poste métier = un responsable.'});
    }else{
      fields.code=kit.field({label:'Code',name:'code',hint:'Majuscules, chiffres et _ ; commence par une lettre.',placeholder:'EX_CODE'});
      fields.label=kit.field({label:'Libellé',name:'label'});
      if(kind==='RESOURCE')fields.resourceKind=kit.field({label:'Nature de la ressource',name:'resourceKind'});
    }
    fields.reason=kit.reason('Motif '+noun+(center?.label?' « '+center.label+' »':'')+'.');
    kit.finish();
    kit.onSubmit(async()=>{
      const body={kind,centerId:center?.id||null,reason:fields.reason.value.trim()};
      if(kind==='RESPONSIBLE'){
        body.responsibleUserId=fields.responsibleUserId.value||null;body.expectedResponsibleUserId=center.responsible_user_id||null;
      }else{
        body.code=fields.code.value.trim().toUpperCase();body.label=fields.label.value.trim();
        if(kind==='RESOURCE')body.resourceKind=fields.resourceKind.value.trim();
        if(!/^[A-Z][A-Z0-9_]{1,63}$/.test(body.code)||!body.label||(kind==='RESOURCE'&&!body.resourceKind))return kit.invalid('Référence invalide.');
      }
      if(body.reason.length<3)return kit.invalid('Motif obligatoire.');
      await actions.configureReference(body);
    });
    return details;
  }

  function createV7PostForm(doc,model,family,resources,actions){
    const details=el(doc,'details','kmc-v7-commitment');
    const kit=createEcoForm(doc,{submitLabel:'Créer le poste',okMessage:'Poste créé.',category:'IMPUTATION'});
    details.dataset.ecoOpen='post';
    details.append(el(doc,'summary','','Ajouter un poste'),kit.form);
    const group=model.scope==='GROUP';
    const label=kit.field({label:'Libellé du poste',name:'label'}),code=kit.field({label:'Code',name:'code',hint:'Majuscules, chiffres et _.'});
    const nature=kit.field({label:'Nature',name:'economicNature',choices:[['FIXED','Fixe'],['VARIABLE','Variable'],['MIXED','Mixte']]});
    const perimeter=kit.field({label:'Attribution',name:'allocationPerimeter',choices:group?[['MUTUALIZED','Mutualisé'],['DIRECT','Direct']]:[['DIRECT','Direct'],['MUTUALIZED','Mutualisé']]});
    const basis=kit.field({label:'Clé d’imputation',name:'allocationBasis',hint:'Base de répartition de la charge (ex. commandes, kg).'});
    const source=kit.field({label:'Source du réel',name:'source',choices:[['CANONICAL_SOURCE','Source métier propriétaire (pas de ressaisie)'],['STRUCTURE','Journal des charges de structure']]});
    const resource=kit.field({label:'Ressource',name:'resourceId',required:false,choices:[['','Non renseignée'],...resources.map(r=>[r.id,r.label])]});
    const reason=kit.reason('Motif de la création dans la famille « '+(family.label||'')+' ».');
    kit.finish();
    kit.onSubmit(async()=>{
      const body={label:label.value.trim(),code:code.value.trim().toUpperCase(),economicNature:nature.value,allocationPerimeter:perimeter.value,allocationBasis:basis.value.trim(),source:source.value,resourceId:resource.value||null,reason:reason.value.trim()};
      if(!/^[A-Z][A-Z0-9_]{1,63}$/.test(body.code)||body.label.length<3||!body.allocationBasis||body.reason.length<3)return kit.invalid('Libellé, code, clé ou motif invalide.');
      if(body.source==='STRUCTURE'&&(body.economicNature!=='FIXED'||body.allocationPerimeter!==(group?'MUTUALIZED':'DIRECT')))return kit.invalid('La structure doit être fixe et respecter le périmètre du centre.');
      await actions.createPost(family.id,body);
    });
    return details;
  }

  function createV7BudgetForm(doc,model,post,actions){
    const native=post.budget?.native||'';
    const clean=native.includes('.')?native.replace(/0+$/,'').replace(/\.$/,''):native;
    const currentCurrency=post.budget?.currency||'EUR';
    const kit=createEcoForm(doc,{title:'Réviser le budget du poste',submitLabel:'Valider le budget',okMessage:'Budget enregistré.',category:'BUDGET'});
    const amount=kit.field({label:'Montant proposé',unit:'montant natif',name:'amountNative',value:clean,placeholder:'0.00',
      current:post.budget?clean+' '+currentCurrency+' (révision '+(post.budget.revision||0)+')':'Aucun budget enregistré',hint:'Budget de la période '+model.periodStart+'.'});
    const currency=kit.field({label:'Devise',unit:'code ISO 4217',name:'currency',value:currentCurrency,placeholder:'EUR',maxLength:3});
    kit.form.dataset.ecoOpen='budget';
    const previous=post.budget?.forecast, prior=previous?.assumptions||{};
    const mode=kit.field({label:'Prévision',name:'forecastMode',choices:[['none','Sans hypothèses'],['forecast','Avec hypothèses']],value:previous?'forecast':'none',
      current:previous?v7Money(previous.amountNative,previous.currency)+' / mois':'Aucune prévision'});
    const fixed=['FIXED','MIXED'].includes(post.economic_nature),variable=['VARIABLE','MIXED'].includes(post.economic_nature);
    const fields={};
    if(fixed){
      fields.fixedAmount=kit.field({label:'Montant fixe de référence',name:'fixedAmount',value:prior.fixedAmount||''});
      fields.frequency=kit.field({label:'Périodicité',name:'frequency',choices:[['MONTH','Mensuelle'],['QUARTER','Trimestrielle'],['YEAR','Annuelle']],value:prior.frequency||'MONTH'});
    }
    if(variable){
      fields.variableBasis=kit.field({label:'Base de calcul variable',name:'variableBasis',choices:[['AMOUNT','Montant mensuel'],['KG','Par kg'],['UNIT','Par unité'],['ORDER','Par commande'],['PERCENT','Pourcentage']],value:prior.variableBasis||'AMOUNT'});
      fields.variableRate=kit.field({label:'Tarif / montant ou taux (%)',name:'variableRate',value:prior.variableRate||''});
      fields.volume=kit.field({label:'Volume ou assiette mensuelle',name:'volume',value:prior.volume||''});
    }
    if(post.allocation_perimeter==='MUTUALIZED')fields.sharePercent=kit.field({label:'Quote-part prévue (%)',name:'sharePercent',value:prior.sharePercent||''});
    function sync(){
      for(const [key,input] of Object.entries(fields)){
        const active=mode.value==='forecast'&&(key!=='volume'||fields.variableBasis.value!=='AMOUNT');
        input.disabled=!active;
        input.parentElement.hidden=!active;
      }
    }
    mode.addEventListener('change',sync);fields.variableBasis?.addEventListener('change',sync);sync();
    const reason=kit.reason('Motif de la révision du poste « '+(post.label||'')+' » pour '+model.periodStart+'.');
    kit.finish();
    kit.onSubmit(async()=>{
      const body={periodStart:model.periodStart,expectedRevision:post.budget?.revision||0,currency:currency.value.trim().toUpperCase(),amountNative:amount.value.trim().replace(',','.'),reason:reason.value.trim()};
      if(!/^(0|[1-9][0-9]{0,13})(\.[0-9]{1,4})?$/.test(body.amountNative)||!/^[A-Z]{3}$/.test(body.currency)||body.reason.length<3)return kit.invalid('Montant, devise ou motif invalide.');
      body.forecast=null;
      if(mode.value==='forecast'){
        body.forecast={sharePercent:'100'};
        for(const [k,input] of Object.entries(fields))if(!input.disabled)body.forecast[k]=input.value.trim().replace(',','.');
      }
      const requestKey=kit.requestKey(body);if(!requestKey)return kit.invalid('Identifiant de requête indisponible.');
      await actions.reviseBudget(post.id,{...body,requestKey});
    });
    return kit.form;
  }

  function createV7CommitmentForms(doc,model,post,actions){
    const section=el(doc,'section','kmc-v7-commitment-actions');
    function operation(label,submitLabel,defaults,run,choices){
      const kit=createEcoForm(doc,{title:label,submitLabel,okMessage:'Opération enregistrée.',category:label==='Charge constatée'?'CHARGE':'ENGAGEMENT'});
      if(label==='Charge constatée')kit.form.dataset.ecoOpen='charge';else if(label==='Nouvel engagement')kit.form.dataset.ecoOpen='engagement';
      const amount=kit.field({label:'Montant',unit:'montant natif',name:'amountNative',hint:defaults.remaining?'Reste disponible : '+defaults.remaining+'.':null});
      const currency=kit.field({label:'Devise',unit:'code ISO 4217',name:'currency',value:defaults.currency||'EUR',readOnly:Boolean(defaults.fixedCurrency),maxLength:3});
      const evidence=kit.field({label:'Référence du justificatif',name:'evidenceRef',hint:'Facture, bon ou décision qui justifie l’opération.'});
      let fact=null;
      if(choices){
        fact=kit.field({label:'Charge constatée à rapprocher',name:'structureEventId',
          choices:[['','Choisir une charge'],...choices.map(row=>[row.id,(row.evidenceRef||'Fait canonique')+' · '+v7Money(row.remainingNative,row.currency)])],value:''});
      }
      kit.finish();
      kit.onSubmit(async()=>{
        const body={periodStart:model.periodStart,amountNative:amount.value.trim().replace(',','.'),currency:currency.value.trim().toUpperCase(),evidenceRef:evidence.value.trim()};
        if(fact)body.structureEventId=fact.value;
        if(!/^(0|[1-9][0-9]{0,13})(\.[0-9]{1,4})?$/.test(body.amountNative)||!/[1-9]/.test(body.amountNative)||!/^[A-Z]{3}$/.test(body.currency)||body.evidenceRef.length<3||(fact&&!choices.some(f=>f.id===body.structureEventId)))return kit.invalid('Montant ou justificatif invalide.');
        const requestKey=kit.requestKey(body);if(!requestKey)return kit.invalid('Identifiant de requête indisponible.');
        await run({...body,requestKey});
      });
      return kit.form;
    }
    if(canCost(model,'actual')&&post.acceptsStructureActual===true&&typeof actions.recordActual==='function'){
      section.append(operation('Charge constatée','Enregistrer la charge',{currency:post.budget?.currency},({requestKey,...body})=>actions.recordActual(post.id,body)));
    }else if(post.acceptsStructureActual===false){
      const pending=post.referenceSourceStatus==='PENDING_MANUAL_AUTHORITY'||post.referenceSourceStatus==='PENDING_SOURCE_PROJECTION';
      section.append(el(doc,'p','kmc-v7-coverage',pending?'Alimentation du réel à raccorder ; aucune saisie de substitution.':'Réel alimenté par la source propriétaire ; aucune ressaisie.'));
    }
    if(!canCost(model,'commitment'))return section;
    section.append(operation('Nouvel engagement','Enregistrer l’engagement',{currency:post.budget?.currency},body=>actions.openCommitment(post.id,body)));
    for(const k of post.commitments||[]){
      if(typeof k.remaining_native!=='string'||!/[1-9]/.test(k.remaining_native))continue;
      const block=el(doc,'details','kmc-v7-commitment');
      block.append(el(doc,'summary','',(k.evidence_ref||'Engagement')+' · reste '+v7Money(k.remaining_native,k.currency)));
      if(k.requires_reconciliation)block.append(el(doc,'p','kmc-v7-coverage','Correction à rapprocher avant consommation.'));
      const remaining=v7Money(k.remaining_native,k.currency);
      block.append(operation('Libérer une partie','Libérer',{currency:k.currency,fixedCurrency:true,remaining},({currency,...body})=>actions.moveCommitment(k.id,{...body,kind:'RELEASE'})));
      const facts=(post.eligibleStructureFacts||[]).filter(f=>f.currency===k.currency);
      if(canCost(model,'consume')&&!k.requires_reconciliation&&facts.length)block.append(operation('Rapprocher une charge existante','Consommer l’engagement',{currency:k.currency,fixedCurrency:true,remaining},({currency,...body})=>actions.moveCommitment(k.id,{...body,kind:'CONSUME_STRUCTURE'}),facts));
      section.append(block);
    }
    return section;
  }

  // V6 activity: display only server projections; no browser aggregation.
  function createV6Activity(doc, model) {
    const host=el(doc,'section','kmc-v7-centers kmc-v6-activity');
    host.append(el(doc,'div','kmc-v7-heading','Activité'));
    const a=model?.activity;
    if(!a){host.append(el(doc,'p','kmc-v7-empty','Activité tous marchés non consolidée. Sélectionnez un marché autorisé.'));return host;}
    const amount=x=>observationMoney(model,x);
    const measure=(x,unit)=>typeof x==='string'?x.replace('.',',')+' '+unit:'Non disponible';
    const count=x=>x==null?'Non disponible':String(x);
    const coverage=(n,total)=>count(n)+' / '+count(total)+' expéditions';
    function metric(label,value,sub){
      const m=el(doc,'div','kmc-v7-metric');m.append(el(doc,'span','',label),el(doc,'strong','',value));
      if(sub)m.append(el(doc,'small','kmc-v7-coverage',sub));return m;
    }
    const kpis=el(doc,'div','kmc-v7-kpis');
    kpis.append(metric('Expéditions reçues',count(a.physicalClosedCount),count(a.financialClosedCount)+' clôturées financièrement'),
      metric('Poids / volume',measure(a.weightKg??a.measuredWeightSubtotalKg,'kg'),measure(a.volumeM3??a.volumeSubtotalM3,'m³')+' · poids '+coverage(a.measuredWeightCount,a.physicalClosedCount)+' · volume renseigné '+coverage(a.volumeCoveredCount,a.physicalClosedCount)),
      metric('Articles reçus / KOM-BOX',count(a.receivedArticles),count(a.expectedArticles)+' attendus · '+count(a.boxCount)+' KOM-BOX'),
      metric('Fret + douane constatés',amount(a.freightCustomsSubtotalKmf),coverage(a.financialClosedCount,a.physicalClosedCount)));
    host.append(kpis);
    const panel=el(doc,'section','kmc-v6-panel');panel.append(el(doc,'h4','','Expéditions de la période'),el(doc,'p','kmc-v7-coverage','Cohorte par réception relais UTC · '+observationCurrencyNote(model)+' · clôture financière distincte.'));
    const table=el(doc,'table','kmc-v7-posts kmc-v6-shipments'),head=el(doc,'thead',''),hr=el(doc,'tr','');
    for(const label of ['Référence / rail','Poids','Achats','Fret + douane','Coût transport/kg','Volume / articles','Clôture']){
      const th=el(doc,'th','',label);th.scope='col';hr.append(th);
    }
    head.append(hr);table.append(head);
    const body=el(doc,'tbody','');
    for(const s of a.shipments||[]){
      const row=el(doc,'tr','');
      for(const value of [s.reference+' · '+({sea:'Maritime',air:'Aérien'}[s.rail]||'Rail non renseigné'),measure(s.weightKg,'kg'),amount(s.purchaseKmf),amount(s.freightCustomsKmf),amount(s.costPerKgKmf),measure(s.volumeM3,'m³')+' · '+count(s.receivedArticles)+' articles',s.financialStatus==='DOCUMENTED_CLOSED'?'Financièrement clôturée':'Financier à rapprocher'])row.append(el(doc,'td','',value));
      body.append(row);
    }
    table.append(body);
    const foot=el(doc,'tfoot',''),fr=el(doc,'tr','');
    for(const value of ['Total / pondéré',measure(a.weightKg,'kg'),amount(a.purchaseKmf),amount(a.coverage==='TRANSPORT_DOCUMENTED'?a.freightCustomsSubtotalKmf:null),amount(a.costPerKgKmf),measure(a.volumeM3,'m³')+' · '+count(a.receivedArticles)+' articles',coverage(a.weightedShipmentCount,a.physicalClosedCount)])fr.append(el(doc,'td','',value));
    foot.append(fr);table.append(foot);panel.append(table);
    if(!(a.shipments||[]).length)panel.append(el(doc,'p','kmc-v7-empty','Aucune expédition attestée sur la période.'));
    host.append(panel);
    const cards=el(doc,'div','kmc-v7-center-grid'),rec=el(doc,'article','kmc-v6-panel'),variation=el(doc,'article','kmc-v6-panel');
    const obs=a.purchaseTransportObservation||{};
    rec.append(el(doc,'h4','','Rapprochement des coûts'),metric('Achats réels',amount(obs.purchaseKmf)),metric('Fret + douane',amount(obs.freightCustomsKmf)),metric('Autres frais de transport',amount(obs.otherTransportKmf)),metric('Sous-total documenté',amount(obs.documentedSubtotalKmf),coverage(obs.observations,a.physicalClosedCount)),metric('Coût complet de période',amount(obs.fullEconomicCostKmf),'Autres charges et imputations à rapprocher'));
    variation.append(el(doc,'h4','','Variabilité du coût logistique/kg'),metric('Minimum',amount(a.minCostPerKgKmf)),metric('Maximum',amount(a.maxCostPerKgKmf)),metric('Pondéré',amount(a.costPerKgKmf),coverage(a.weightedShipmentCount,a.physicalClosedCount)),el(doc,'p','kmc-v7-coverage','Coût documenté / poids brut mesuré, sur la même cohorte.'));
    cards.append(rec,variation);host.append(cards);return host;
  }

  // Only geometry is computed in the browser. All coefficient values and
  // window totals are the authoritative server observations.
  function createObservedCurve(doc,points){
    if(typeof doc.createElementNS!=='function')return null;
    const ns='http://www.w3.org/2000/svg',svg=doc.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 760 220');svg.setAttribute('role','img');
    svg.setAttribute('aria-label','Courbes du coefficient partiel achat et transport ; valeurs détaillées dans le tableau.');
    const series=[['monthly','#8795a1','5 4'],['cumulative','#157e78',''],['rolling3','#bd8b2f','']];
    const value=(p,k)=>p[k]?.coefficient==null?null:Number(p[k].coefficient);
    const all=points.flatMap(p=>series.map(([k])=>value(p,k))).filter(Number.isFinite);
    if(!all.length)return null;
    const low=Math.min(...all),high=Math.max(...all),span=Math.max(high-low,0.01),x=i=>40+i*680/Math.max(1,points.length-1),y=v=>170-(v-low)/span*140;
    function elem(tag,attrs,content){
      const n=doc.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(content!=null)n.textContent=content;svg.appendChild(n);return n;
    }
    elem('line',{x1:40,y1:170,x2:720,y2:170,stroke:'#dce3e9'});
    elem('text',{x:4,y:26,fill:'#526577','font-size':11},high.toFixed(4));
    elem('text',{x:4,y:168,fill:'#526577','font-size':11},low.toFixed(4));
    points.forEach((p,i)=>elem('text',{x:x(i),y:196,'text-anchor':'middle',fill:'#526577','font-size':11},p.periodStart.slice(5,7)));
    for(const [key,color,dash] of series){
      let prev=null;points.forEach((p,i)=>{const v=value(p,key);if(!Number.isFinite(v)){prev=null;return;}
        const point=[x(i),y(v)];if(prev)elem('line',{x1:prev[0],y1:prev[1],x2:point[0],y2:point[1],stroke:color,'stroke-width':2,'stroke-dasharray':dash});
        elem('circle',{cx:point[0],cy:point[1],r:3,fill:color});prev=point;});
    }
    return svg;
  }
  function createObservedCostPanel(doc, load) {
    const panel = el(doc, 'section', 'kmc-v6-panel');
    const button = el(doc, 'button', 'kmc-v7-family', 'Afficher les prix de revient');
    button.type = 'button';
    const output = el(doc, 'div', '');
    output.setAttribute('aria-live', 'polite');
    panel.append(el(doc, 'h4', '', 'Prix de revient par SKU et rail'), button, output);
    button.addEventListener('click', async () => {
      if (button.disabled) return;
      button.disabled = true;
      output.textContent = 'Chargement…';
      try {
        const model = await load();
        output.replaceChildren(el(doc, 'p', 'kmc-v7-coverage',
          '90 derniers jours · 3 expéditions ou lots locaux clôturés admissibles pour un coefficient décisionnel.'));
        const rows = model.products.flatMap(product => product.observed_landed_cost.map(cost => ({ ...cost, product })));
        if (!rows.length) output.append(el(doc, 'p', 'kmc-v7-empty', 'Aucune observation admissible sur ce marché.'));
        for (const cost of rows) {
          const card = el(doc, 'div', 'kmc-v7-metric');
          const rail = { sea: 'Maritime', air: 'Aérien', LOCAL_STOCK: 'Stock local' }[cost.rail] || cost.rail;
          card.append(el(doc, 'strong', '', cost.product.product_name + ' · ' + (cost.sku_reference || cost.sku_id) + ' · ' + rail));
          card.append(el(doc, 'span', '', 'Prix de revient réel : ' + v7Money(cost.unit_cost_kmf == null ? null : String(cost.unit_cost_kmf), 'KMF')));
          card.append(el(doc, 'span', '', 'Estimé avant vente : ' + v7Money(cost.estimated_unit_cost_kmf == null ? null : String(cost.estimated_unit_cost_kmf), 'KMF')));
          if (cost.display_currency) {
            const actual = v7Money(cost.unit_cost_local, cost.display_currency);
            const estimated = v7Money(cost.estimated_unit_cost_local, cost.display_currency);
            card.append(el(doc, 'span', '', cost.display_currency + ' · réel : ' + actual + ' · estimé : ' + estimated));
          }
          if (cost.observed_multiplier != null) card.append(el(doc, 'span', '',
            'Coefficient observé : × ' + new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 4 }).format(cost.observed_multiplier)));
          const delta = cost.estimated_vs_real_pct;
          card.append(el(doc, 'span', '', 'Écart réel / estimé : ' + (delta == null
            ? 'Indisponible' : new Intl.NumberFormat('fr-FR', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2 }).format(delta / 100))));
          const status = {
            DECISIONAL: 'Décisionnel',
            INSUFFICIENT_OBSERVATIONS: 'Indicatif — observations insuffisantes',
            TRUNCATED: 'Indicatif — résultats tronqués',
            PURCHASE_COST_UNAVAILABLE: 'Indicatif — achat non établi',
          }[cost.status] || 'Indicatif — non certifié';
          card.append(el(doc, 'small', 'kmc-v7-coverage', status + ' · ' + cost.observations + (cost.rail === 'LOCAL_STOCK' ? ' lot(s) · ' : ' expédition(s) · ') +
            cost.incomplete_lines + ' ligne(s) incomplète(s) · ' + cost.provisional_lines + ' provisoire(s)'));
          output.append(card);
        }
        if (model.truncated) output.append(el(doc, 'p', 'kmc-v7-coverage', 'Résultats tronqués. Coefficients indicatifs.'));
      } catch (error) {
        output.textContent = error.status === 403 ? 'Lecture des coûts non autorisée pour ce marché.' : 'Prix de revient indisponibles.';
      } finally {
        button.disabled = false;
      }
    });
    return panel;
  }

  function createLocalLotPanel(doc, actions) {
    const panel=el(doc,'section','kmc-v6-panel');
    const load=el(doc,'button','kmc-v7-family','Rapprocher les lots locaux');
    load.type='button';
    const out=el(doc,'div','');out.setAttribute('aria-live','polite');
    panel.append(el(doc,'h4','','Clôture des réceptions locales'),load,out);
    async function refresh(){
      load.disabled=true;
      try {
        const data=await actions.loadLocalLots();
        out.replaceChildren();
        const select=el(doc,'select');select.setAttribute('aria-label','Lot reçu');
        const empty=el(doc,'option','','Choisir une réception SKU attestée');empty.value='';select.append(empty);
        for(const row of data.receipts||[]){
          const option=el(doc,'option','',row.product_name+' · '+row.sku_reference+' · '+row.receipt_proof_ref+' · '+row.linked_quantity+'/'+row.quantity);
          option.value=row.receipt_id;select.append(option);
        }
        const detail=el(doc,'div','');
        out.append(select,detail);
        select.addEventListener('change',()=>{
          detail.replaceChildren();
          const receipt=data.receipts.find(row=>row.receipt_id===select.value);
          if(!receipt)return;
          const kit=createEcoForm(doc,{submitLabel:receipt.closed_at?'Rattacher la vente attestée':'Clôturer le coût d’achat du lot',category:'CIRCUIT_LOCAL'});
          const input=(name,label,{unit=null,type='text',hint=null,min=null,step=null}={})=>{const node=kit.field({label,unit,name,hint});node.type=type;if(min!=null)node.min=min;if(step!=null)node.step=step;return node;};
          let body;
          if(!receipt.closed_at){
            const amount=input('purchase_total_kmf','Montant total réellement réglé',{unit:'KMF',type:'number',min:'0',step:'0.01',hint:'Coût d’achat local réel ; aucun coût d’import ni de transport international.'});
            const proof=input('payment_proof_ref','Référence justificatif du règlement');
            body=()=>({purchase_total_kmf:amount.value,payment_proof_ref:proof.value});
          }else{
            detail.append(el(doc,'p','kmc-v7-coverage','Achat clôturé : '+receipt.purchase_total_kmf+' KMF. Rattacher uniquement une vente dont le lot est attesté.'));
            const saleWrap=el(doc,'label','kmc-filter-field','Vente du SKU');
            const sale=el(doc,'select','kmc-filter-control');sale.required=true;
            for(const row of data.sales.filter(row=>row.sku_id===receipt.sku_id && Date.parse(row.sold_at)>=Date.parse(receipt.received_at))){
              const option=el(doc,'option','',row.order_reference+' · '+row.remaining_quantity+' unité(s) à rattacher');option.value=row.order_item_id;sale.append(option);
            }
            saleWrap.append(sale);kit.form.append(saleWrap);
            const qty=input('quantity','Quantité attestée de ce lot',{unit:'unités',type:'number',min:'1',step:'1'});
            const proof=input('lot_proof_ref','Justificatif du rattachement physique');
            const setMax=()=>{const row=data.sales.find(row=>row.order_item_id===sale.value);qty.max=String(Math.min(Number(receipt.quantity)-Number(receipt.linked_quantity),Number(row?.remaining_quantity||0)));};
            sale.addEventListener('change',setMax);setMax();
            body=()=>({order_item_id:sale.value,quantity:Number(qty.value),lot_proof_ref:proof.value});
          }
          const form=kit.finish();
          kit.onSubmit(async()=>{await actions.writeLocalLot(receipt.receipt_id,receipt.closed_at?'link':'close',body());await refresh();});
          detail.append(form);
        });
      } catch(error){out.textContent=error.message||'Lots indisponibles.';}
      finally{load.disabled=false;}
    }
    load.addEventListener('click',refresh);
    return panel;
  }

  function createV6Profitability(doc,model,actions){
    const host=el(doc,'section','kmc-v7-centers kmc-v6-profitability'),data=model?.profitability;
    const groupResult = data?.groupPeriodResult||data?.marketPeriodResult;
    const marketResult=!!data?.marketPeriodResult;
    const amount=x=>observationMoney(model,x);
    const resultMoney=key=>groupResult?.display?v7Money(groupResult.display[key],groupResult.display.currency||''):v7Money(groupResult?.[key+'Kmf'],'KMF');
    const closed = groupResult?.status === 'CLOSED';
    const reopened = groupResult?.status === 'REOPENED';
    const provisional = groupResult?.status === 'PROVISIONAL' || reopened;
    host.append(el(doc,'h3','','Rentabilité'),el(doc,'p','kmc-v7-coverage',closed
      ? 'Résultat définitif. Période validée par la Direction.'
      : reopened ? 'Rapprochement rouvert après modification des preuves.'
      : provisional
      ? (marketResult?'Résultat marché provisoire sur faits documentés ; aucune clôture marché attestée. Projection en devise du marché.':'Résultat provisoire sur les faits documentés. Clôture Direction en attente.')
      : 'Résultat économique non calculable : rapprochement des ventes, charges variables et structure à compléter.'));
    if(model?.activityCurrencyProjection)host.append(el(doc,'p','kmc-v7-coverage',observationCurrencyNote(model)));
    if(groupResult?.display?.fxStatus==='GOVERNED_FIXED_PARITY_PROJECTION')host.append(el(doc,'p','kmc-v7-coverage','Résultat groupe en EUR : projection de la base KMF à parité gouvernée, pas une reconstitution native des flux historiques.'));
    if(groupResult?.display?.fxStatus==='FX_UNAVAILABLE')host.append(el(doc,'p','kmc-v7-coverage','Projection monétaire indisponible : aucune substitution par la devise source.'));
    if(actions?.loadObservedCost)host.append(createObservedCostPanel(doc,actions.loadObservedCost));
    if(actions?.loadLocalLots && actions?.writeLocalLot)host.append(createLocalLotPanel(doc,actions));
    if(!data){
      const observation=model?.activity?.purchaseTransportObservation;
      if(observation?.coefficient!=null)host.append(el(doc,'p','','Observation partielle achat + transport : '+observation.coefficient.replace('.',',')+' · non décisionnelle'));
      return host;
    }
    const metric=(label,value,sub)=>{const n=el(doc,'div','kmc-v7-metric');n.append(el(doc,'span','',label),el(doc,'strong','',value));if(sub)n.append(el(doc,'small','kmc-v7-coverage',sub));return n;};
    const fmt=v=>v==null?'Non disponible':String(v).replace('.',',');
    const kpis=el(doc,'div','kmc-v7-kpis');
    const sales=data.salesEvidence;
    kpis.append(metric('Ventes nettes observées',amount(sales?.observedNetSalesKmf),sales?sales.coveredOrderCount+' / '+sales.paidOrderCount+' commandes payées · cohorte commandes du mois':'Non disponible'),metric('Contribution variable',resultMoney('contribution')),metric('Résultat économique',resultMoney('result')),metric('Coefficient complet du mois','Non disponible'));
    host.append(kpis);
    if(sales)host.append(el(doc,'p','kmc-v7-coverage','Ventes : commandes créées au mois, avoirs wallet réintégrés, remboursements terminés déduits. '+sales.pendingRefundOrders+' commande(s) avec remboursement pendant ; '+sales.terminalExceptions+' exception(s) terminale(s) ; '+sales.invalidOrderCount+' montant(s) non rapproché(s). Cohorte distincte des expéditions, aucun résultat par soustraction.'));
    const recognition = data.recognitionEvidence;
    if (recognition) {
      const events = el(doc,'div','kmc-v7-kpis');
      events.append(
        metric('Articles remis avec preuve',String(recognition.attestedUnits),recognition.handoffParcelCount+' colis documentés ce mois'),
        metric('Ventes documentées à la remise',amount(recognition.documentedHandoffSalesKmf),
          recognition.pricedHandoffUnits+' / '+recognition.attestedUnits+' articles remis avec prix rapproché'),
        metric('Remboursements confirmés',amount(recognition.confirmedRefundKmf),'Nombre ce mois · '+recognition.confirmedRefundCount),
        metric('Coûts variables documentés des remises',amount(recognition.documentedParcelVariableCostKmf),
          recognition.parcelCostEvidenceCount+' / '+recognition.handoffParcelCount+' colis avec des coûts documentés')
      );
      host.append(events);
    }
    const panel=el(doc,'section','kmc-v6-panel'),controls=el(doc,'div','kmc-v7-families'),focus=el(doc,'div','kmc-v7-kpis'),chart=el(doc,'div','kmc-v6-chart');
    panel.append(el(doc,'h4','','Observation partielle achat + transport — non décisionnelle'),controls,focus,chart);
    const defs=[['month','Mois'],['quarter','Trimestre à date'],['ytd','Année à date']];const buttons=[];
    function render(key){
      const o=data.ranges[key],from=o.periodStart;
      for(const [k,b] of buttons)b.setAttribute('aria-pressed',String(k===key));
      const coverage=o.observations+' / '+o.physicalClosedCount+' expéditions';
      const dispersion=o.minCoefficient!=null&&o.maxCoefficient!=null
        ? coverage+' · min. '+fmt(o.minCoefficient)+' · max. '+fmt(o.maxCoefficient)
        : coverage;
      const weight=o.coefficientWeightKg;
      focus.replaceChildren();
      focus.append(metric('Coefficient observé',fmt(o.coefficient),dispersion),
        metric('Achats rapprochés',amount(o.purchaseKmf)),
        metric('Transport documenté',amount(o.transportKmf)),
        metric('Poids renseigné',fmt(weight)+(weight==null?'':' kg'),(o.coefficientWeightCount??0)+' / '+o.observations+' expéditions du coefficient'));
      chart.replaceChildren();const points=data.points.filter(p=>p.periodStart>=from);
      const svg=createObservedCurve(doc,points);if(svg)chart.append(svg);
      chart.append(el(doc,'p','kmc-v7-coverage','Mensuel (gris) · cumul année (teal) · glissant 3 mois (or). Lacunes non interpolées.'));
      const table=el(doc,'table','kmc-v7-posts'),head=el(doc,'thead',''),hr=el(doc,'tr','');
      for(const label of ['Mois','Mensuel','Cumul année','Glissant 3 mois','Couverture mensuelle']){
        const th=el(doc,'th','',label);th.scope='col';hr.append(th);}
      head.append(hr);table.append(head);const body=el(doc,'tbody','');
      for(const p of points){const tr=el(doc,'tr','');for(const v of [p.periodStart.slice(0,7),fmt(p.monthly.coefficient),fmt(p.cumulative.coefficient),fmt(p.rolling3.coefficient),p.monthly.observations+' / '+p.monthly.physicalClosedCount])tr.append(el(doc,'td','',v));body.append(tr);}
      table.append(body);chart.append(table);
    }
    for(const [key,label] of defs){const b=el(doc,'button','kmc-v7-family',label);b.type='button';b.addEventListener('click',()=>render(key));buttons.push([key,b]);controls.append(b);}
    render('ytd');host.append(panel);
    const cards=el(doc,'div','kmc-v7-center-grid'),result=el(doc,'article','kmc-v6-panel'),structure=el(doc,'article','kmc-v6-panel');
    const decision=data.periodDecisionEvidence,available=decision?.status==='AVAILABLE_ON_MATURE_COHORT';
    if(available){
      result.append(el(doc,'h4','','Formation du résultat — cohorte mature'),el(doc,'p','kmc-v7-coverage','Évaluation distincte du moteur canonique : '+fmt(decision.matureOrderCount)+' commandes matures · ce n’est pas le résultat complet du cockpit.'),
        metric('Ventes sur assiette du moteur',amount(decision.revenueBasisKmf)),metric('Coûts variables transactionnels',amount(decision.variableCostsKmf)),metric('Risque réel',amount(decision.actualRiskKmf)),
        metric('Contribution rapprochée',amount(decision.contributionKmf)),metric('Charges structurelles du moteur',amount(decision.structureKmf)),metric('Résultat de la cohorte mature',amount(decision.resultKmf)));
      structure.append(el(doc,'h4','','Couverture de structure — moteur canonique'),metric('Ratio de couverture',fmt(decision.coverageRatio)),metric('Reste à couvrir',amount(decision.remainingKmf)),el(doc,'p','kmc-v7-coverage','Évaluation séparée de la cohorte expéditions. Aucun calcul de prix automatique.'));
    }else if(provisional||closed){
      result.append(el(doc,'h4','',closed?'Formation du résultat définitif':'Formation du résultat provisoire'),
        metric('Ventes nettes documentées',resultMoney('netSales')),
        metric('Charges variables documentées',resultMoney('variableCost')),
        metric('Pertes sur périodes revues',resultMoney('actualRisk')),
        metric('Contribution variable',resultMoney('contribution')),
        metric('Charges de structure documentées',resultMoney('structure')),
        metric(closed?'Résultat définitif':'Résultat provisoire',resultMoney('result')));
      structure.append(el(doc,'h4','','Couverture de structure'),metric(marketResult?'Statut marché':'Clôture Direction',marketResult?'Provisoire':closed?'Validée':'À valider'));
    }else{
      result.append(el(doc,'h4','','Formation du résultat'),...['Ventes nettes','Achats du périmètre complet','Charges variables','Contribution variable','Charges de structure','Résultat économique'].map(k=>metric(k,'À rapprocher')));
      structure.append(el(doc,'h4','','Couverture de structure'),metric('Couverture','Non calculable'),metric('Reste à couvrir','Non calculable'),el(doc,'p','kmc-v7-coverage','Sous-activité : référence insuffisante. Le coefficient partiel ne détermine pas les prix.'));
      const documented=data.structureCoverage;
      if(documented?.recognizedKmf!=null)structure.append(
        metric('Charges de structure documentées',amount(documented.recognizedKmf),
          documented.evidenceCount==null?'Charges du marché rapprochées':documented.evidenceCount+' événement(s) de période'),
        metric('Charges directes des marchés',amount(documented.marketDirectKmf)),
        metric('Charges mutualisées du groupe',amount(documented.groupSharedKmf)));
      if(decision)structure.append(el(doc,'p','kmc-v7-coverage','Motif moteur : '+(decision.reason==='MARKET_DECISION_POLICY_REQUIRED'?'Politique de marché absente':decision.reason==='DECISION_SCOPE_MISMATCH'?'Périmètre de décision incohérent':'Rapprochement canonique indisponible')));
    }
    if (!marketResult && provisional && model.central && actions?.closePeriod && groupResult.evidenceHash) {
      const evidence = el(doc,'input','');
      evidence.required = true;
      evidence.maxLength = 1000;
      const evidenceLabel = el(doc,'label','','Référence du justificatif');
      evidenceLabel.append(evidence);
      const attestation = el(doc,'input','');
      attestation.type = 'checkbox';
      const attestationLabel = el(doc,'label','',' Ventes, remboursements, coûts et pertes du mois vérifiés');
      attestationLabel.append(attestation);
      const close = el(doc,'button','kmc-v7-family','Valider la clôture');
      close.type = 'button';
      const feedback = el(doc,'p','kmc-v7-coverage');
      feedback.setAttribute('role','status');
      close.addEventListener('click',async()=>{
        if (!attestation.checked || evidence.value.trim().length < 3) {
          feedback.textContent='Confirmez la revue et renseignez le justificatif.';
          return;
        }
        close.disabled = true;
        try {
          await actions.closePeriod({periodStart:model.periodStart,evidenceHash:groupResult.evidenceHash,
            evidenceRef:evidence.value.trim(),attested:true});
        } catch (error) {
          feedback.textContent=error.message;
          close.disabled = false;
        }
      });
      result.append(evidenceLabel,attestationLabel,close,feedback);
    }
    cards.append(result,structure);host.append(cards);return host;
  }

  // Exclusive three-tab contract: one server snapshot for all views.
  // V13 overview is a read-only projection of the same scoped period response.
  // Never synthesize a complete result, currency conversion or coverage here.
  function createV13Overview(doc,model,navigate,opts){
    const host=el(doc,'section','kmc-v7-centers kmc-v13-overview');
    const data=model?.profitability;
    const result=data?.groupPeriodResult||data?.marketPeriodResult;
    const display=result?.display;
    const money=key=>display?.currency?v7Money(display[key],display.currency):'Non disponible';
    const value=v=>v==null?'Non disponible':String(v).replace('.',',');
    const metric=(label,amount)=>{const n=el(doc,'div','kmc-v7-metric');n.append(el(doc,'span','',label),el(doc,'strong','',amount));return n;};
    const link=(label,key)=>{const b=el(doc,'button','kmc-v7-action',label);b.type='button';b.addEventListener('click',()=>navigate?.(key));return b;};
    const status=result?.status==='CLOSED'?'Période validée par la Direction':result?.status==='REOPENED'?'Rapprochement rouvert':result?.status==='PROVISIONAL'?'Résultat provisoire sur faits documentés':'Résultat à rapprocher';
    host.append(el(doc,'h3','','Situation économique'),el(doc,'p','kmc-v7-coverage',(model?.periodStart||'Période non disponible')+' · '+(model?.scope==='GROUP'?'Groupe · EUR':('Marché '+(model?.marketCode||'')))+' · '+status));
    const kpis=el(doc,'div','kmc-v13-overview-kpis');
    for(const [label,key,hint] of [['Ventes reconnues','netSales','Quantités remises'],['Contribution','contribution','Ventes moins coûts variables'],['Charges fixes','structure','Charges de période'],['Résultat économique','result','Après charges fixes']]){
      const button=el(doc,'button','kmc-v13-kpi');button.type='button';
      button.append(el(doc,'small','',label),el(doc,'strong','',money(key)),el(doc,'small','',hint+' ›'));
      button.addEventListener('click',()=>navigate?.('profit'));kpis.append(button);
    }
    host.append(kpis);
    if(opts&&opts.compact){
      // Synthese compacte : le detail (formation du resultat, couverture, activite) reste dans les onglets.
      const more=el(doc,'div','kmc-eco-overview-links');
      more.append(link('Comprendre le résultat','profit'),link('Consulter les rapprochements','activity'),link('Consulter les centres de coûts','centers'));
      host.append(more);
      return host;
    }
    const grid=el(doc,'div','kmc-v13-two'),formation=el(doc,'article','kmc-v6-panel'),coverage=el(doc,'article','kmc-v6-panel');
    formation.append(el(doc,'h4','','Comment se forme le résultat ?'));
    for(const [label,key] of [['Ventes reconnues','netSales'],['Coûts variables','variableCost'],['Contribution','contribution'],['Charges fixes','structure'],['Résultat','result']]){
      const line=el(doc,'div','kmc-v13-result-line'+(key==='result'?' is-total':''));line.append(el(doc,'span','',label),el(doc,'strong','',money(key)));formation.append(line);
    }
    formation.append(link('Comprendre le résultat','profit'));
    const coveragePercent=result?.fixedCoveragePercent;
    coverage.append(el(doc,'h4','','Couverture des charges fixes'),
      metric('Couverture',coveragePercent==null?'Non calculable':value(coveragePercent)+' %'),metric('Charges restant à rapprocher','À rapprocher'),
      metric('Capacité normale','Non établie'),
      el(doc,'p','kmc-v7-coverage','Couverture et rapprochements détaillés dans les vues économiques. Aucun montant manquant assimilé à zéro.'),
      link('Consulter les rapprochements','activity'));
    grid.append(formation,coverage);host.append(grid);
    const a=model?.activity;
    const activity=el(doc,'div','kmc-v7-kpis');
    activity.append(metric('Expéditions réceptionnées',value(a?.physicalClosedCount)),metric('Poids transporté',a?.measuredWeightSubtotalKg==null?'Non disponible':value(a.measuredWeightSubtotalKg)+' kg · mesuré'),metric('Articles réceptionnés',value(a?.receivedArticles)),metric('Coefficient rendu relais',a?.purchaseTransportObservation?.coefficient==null?'Non disponible':value(a.purchaseTransportObservation.coefficient)+' · partiel'));
    host.append(el(doc,'h4','','Activité de la période'),activity,link('Consulter les centres de coûts','centers'));
    return host;
  }

  function createV13Refacturation(doc,model,actions={}){
    const host=el(doc,'section','kmc-v7-centers kmc-v13-refacturation');
    host.append(el(doc,'h3','','Refacturation marchés'),el(doc,'p','kmc-v7-coverage','Factures internes, quotes-parts et règlements distincts. Aucune nouvelle charge créée par cette vue.'));
    const target=el(doc,'div','kmc-workspace');
    const render=async market=>{
      target.replaceChildren();
      if(!market||!actions.mountRefacturation){target.append(el(doc,'p','kmc-v7-coverage','Sélectionnez un marché autorisé pour consulter le relevé.'));return;}
      const isolated=el(doc,'div','kmc-workspace');target.append(isolated);
      try{await actions.mountRefacturation(isolated,market,model.periodStart);
        if(!isolated.children.length)isolated.append(el(doc,'p','kmc-v7-coverage','Relevé non disponible ou accès non autorisé.'));
      }catch(e){isolated.replaceChildren(el(doc,'p','kmc-v7-coverage','Relevé indisponible.'));}
    };
    if(model.scope==='GROUP'){
      const label=el(doc,'label','','Marché');
      const select=el(doc,'select','kmc-filter-control');select.setAttribute('aria-label','Marché de refacturation');
      const blank=el(doc,'option','','Choisir un marché');blank.value='';select.append(blank);
      for(const market of actions.allowedMarkets||[]){const opt=el(doc,'option','',market);opt.value=market;select.append(opt);}
      select.addEventListener('change',()=>render(select.value));label.append(select);host.append(label);
    }
    host.append(target);void render(model.marketCode);
    return host;
  }

  function createV13Rules(doc,model,navigate){
    const host=el(doc,'section','kmc-v7-centers kmc-v13-rules');
    const reference=model?.allocationReference;
    const centers=model?.analyticalCenters||[];
    let active=centers.some(c=>c.code==='LOG')?'LOG':centers[0]?.code;
    const header=el(doc,'div','kmc-v13-rule-head');
    const copy=el(doc,'div','');
    copy.append(el(doc,'p','kmc-v7-coverage','Paramétrage central · lecture seule'),el(doc,'h3','','Règles d’imputation'),
      el(doc,'p','kmc-v7-coverage',reference?.version?reference.version+' · '+reference.rules.length+' postes · 6 centres · mêmes règles pour tous les marchés':'Référentiel non disponible'));
    const back=el(doc,'button','kmc-v7-action','← Centres de coûts');back.type='button';back.addEventListener('click',()=>navigate('centers'));header.append(copy,back);
    host.append(header,el(doc,'p','kmc-v13-rule-hint','Affecter directement → répartir si la mesure le justifie → conserver en période sinon. Aucune clé locale arbitraire.'));
    const tabs=el(doc,'div','kmc-v13-rule-nav'),body=el(doc,'div','kmc-v13-rule-body');host.append(tabs,body);
    const labels={HYBRID:'Selon contrat / preuve',DIRECT:'Affectation directe',CONSUMPTION:'Consommation mesurée',CAPACITY:'Capacité normale',PERIOD:'Charge de période'};
    const fallback={HYBRID:'Conserver en période ; part directement attribuable à rapprocher',PERIOD:'Conserver dans la période et le périmètre source',CAPACITY:'Charge intégrale de période ; sous-activité non isolée tant que la capacité est inconnue'};
    function render(){
      tabs.replaceChildren();body.replaceChildren();
      for(const c of centers){const b=el(doc,'button','kmc-v7-family',c.code+' · '+c.label);b.type='button';b.setAttribute('aria-pressed',String(c.code===active));b.addEventListener('click',()=>{active=c.code;render();});tabs.append(b);}
      if(!reference){body.append(el(doc,'p','kmc-v7-coverage','Règles non disponibles.'));return;}
      body.append(el(doc,'h4','',centers.find(c=>c.code===active)?.label||'Centre'));
      const table=el(doc,'table','kmc-v13-rule-table'),thead=el(doc,'thead',''),head=el(doc,'tr','');
      for(const label of ['Famille / poste','Nature contractuelle','Objet / règle','Mesure attendue','Si mesure indisponible'])head.append(el(doc,'th','',label));
      thead.append(head);table.append(thead);
      const tbody=el(doc,'tbody','');
      for(const rule of reference.rules.filter(r=>r.centerCode===active)){
        const tr=el(doc,'tr',''),post=el(doc,'td',''),object=el(doc,'td','');
        post.append(el(doc,'strong','',rule.post),el(doc,'p','kmc-v7-coverage',rule.family));
        object.append(el(doc,'span','kmc-v13-rule-pill',labels[rule.mode]||'À qualifier'),el(doc,'p','',rule.target),el(doc,'p','kmc-v7-coverage',rule.basis));
        tr.append(post,el(doc,'td','','Selon contrat et horizon'),object,el(doc,'td','',rule.source),el(doc,'td','',fallback[rule.mode]||'Conserver le montant source ; part non justifiée à rapprocher'));tbody.append(tr);
      }
      table.append(tbody);body.append(table,el(doc,'p','kmc-v7-coverage','Référence métier V13 consultable ; ne vaut pas preuve de politique active ni d’imputation exécutée. Les politiques réelles restent sous autorité serveur et versionnées.'));
    }
    render();return host;
  }

  function createV13HubActivity(doc,model){
    const host=el(doc,'section','kmc-v7-centers kmc-v13-hub-activity');
    const data=model?.scope==='GROUP'?model.hubActivity:null;
    host.append(el(doc,'h3','','Activité du Hub'),el(doc,'p','kmc-v7-coverage','Charges documentées sur les références Hub uniquement. Services centraux et charges non qualifiées exclus. Sous-total de structure, couverture économique partielle.'));
    if(!data){host.append(el(doc,'p','kmc-v7-coverage','Données Hub non disponibles.'));return host;}
    const metric=(label,amount)=>{const n=el(doc,'div','kmc-v7-metric');n.append(el(doc,'span','',label),el(doc,'strong','',v7Money(amount)));return n;};
    const kpis=el(doc,'div','kmc-v7-kpis');
    kpis.append(metric('Budget enregistré',data.budgetSummary?.totalEur),metric('Engagements ouverts',data.commitmentSummary?.totalEur),metric('Charges constatées · structure partielle',data.structureEvidence?.amountEur),metric('Disponible · sur faits enregistrés',data.recordedBalance?.recordedAvailableEur));
    host.append(kpis);
    const table=el(doc,'table','kmc-v13-rule-table'),thead=el(doc,'thead',''),head=el(doc,'tr','');
    for(const label of ['Poste','Centre source','Réel EUR'])head.append(el(doc,'th','',label));
    thead.append(head);table.append(thead);const body=el(doc,'tbody','');
    for(const p of data.posts||[]){const tr=el(doc,'tr','');tr.append(el(doc,'td','',p.label),el(doc,'td','',p.centerCode||'À qualifier'),el(doc,'td','',v7Money(p.structureEvidence?.amountEur)));body.append(tr);}
    table.append(body);host.append(table);
    if(!data.posts?.length)host.append(el(doc,'p','kmc-v7-coverage','Aucun poste Hub explicitement identifié ; aucun zéro déduit.'));
    return host;
  }

  // Shared read-only adapter for Gestion Hub V42. The pricing route remains
  // the server authorization boundary; never call it for a delegated Hub actor.
  function mountV13HubManagement({root,document:doc,workspace,fetch,user,adminContext,mountRefacturation}={}){
    if(!root||!doc)throw new Error('hub_economy_context_missing');
    root.replaceChildren();
    if(user?.role!=='admin'||!workspace||typeof fetch!=='function')return Promise.resolve(false);
    const panel=el(doc,'section','kmc-v13-hub-management'), heading=el(doc,'h3','','Finance & coûts');
    const label=el(doc,'label','kmc-filter-field','Période économique');
    const period=el(doc,'input','kmc-filter-control');period.type='month';period.value=new Date().toISOString().slice(0,7);label.append(period);
    const status=el(doc,'p','kmc-v7-coverage');status.setAttribute('role','status');
    const body=el(doc,'div','kmc-v13-two');panel.append(heading,label,status,body);root.append(panel);
    let generation=0;
    async function refresh(){
      const token=++generation;body.replaceChildren();
      status.textContent='Chargement des données économiques…';
      try{
        const model=await fetchV7V6Model(workspace,{fetch,requestedMarket:null},period.value+'-01');
        if(token!==generation||root.isConnected===false)return false;
        if(model.scope!=='GROUP')throw new Error('Périmètre économique incohérent');
        body.append(createV13HubActivity(doc,model),createV13Refacturation(doc,model,{
          allowedMarkets:adminContext?.access?.allowedMarkets||[],mountRefacturation
        }));
        status.textContent='';return true;
      }catch(e){
        if(token!==generation||root.isConnected===false)return false;
        status.textContent='Données économiques non disponibles ou accès non autorisé.';return false;
      }
    }
    period.addEventListener('change',()=>void refresh());
    return refresh();
  }

  // Progression ECO.01→12 : projection de la lecture serveur, aucun calcul économique ici.
  const ECO_VALIDATION_KEY={'ECO.03':'charges','ECO.04':'coefficient','ECO.05':'floor','ECO.06':'margin','ECO.07':'simulation'};
  const ECO_VALIDATION_CATEGORY={'ECO.03':'CHARGE_VALIDATION','ECO.04':'COEFFICIENT','ECO.05':'PLANCHER','ECO.06':'MARGE','ECO.07':'SIMULATION'};
  // Validation préparatoire (ECO.03-07) : indépendante de l'approbation ECO.08 ; le serveur refuse si le fait observé manque.
  function createEcoValidationForm(doc,step,evidence,actions,reload,{open=false}={}){
    const details=el(doc,'details','kmc-v7-commitment');
    details.open=open;
    const kit=createEcoForm(doc,{submitLabel:'Valider cette étape',okMessage:'Validation préparatoire enregistrée.',category:ECO_VALIDATION_CATEGORY[step.id]});
    details.append(el(doc,'summary','',(step.status==='TODO'?'Valider ':'Renouveler la validation ')+step.id),kit.form);
    const observed=step.id==='ECO.03'&&evidence?'Observé : '+evidence.budgeted_posts+' poste(s) budgété(s) sur '+evidence.posts+'.':null;
    const p=step.proof,held=p?(p.source==='PREPARATION'?'validée le '+String(p.recorded_at||'').slice(0,10)+(p.evidence_ref?' · preuve '+p.evidence_ref:''):'portée par la politique en vigueur'):'aucune validation enregistrée';
    const why=kit.field({label:'Justification de la validation',name:'justification',current:held,placeholder:'10 caractères minimum',hint:'Ce que le responsable marché a vérifié pour « '+step.label+' ».'+(observed?' '+observed:'')});
    const ref=kit.field({label:'Référence de preuve',name:'evidence_ref',placeholder:'Ex. compte rendu du 12 janvier',hint:'Document ou décision qui atteste la vérification.'});
    kit.finish();
    kit.onSubmit(async()=>{
      const body={step:ECO_VALIDATION_KEY[step.id],justification:why.value.trim(),evidence_ref:ref.value.trim()};
      if(body.justification.length<10||body.evidence_ref.length<3)return kit.invalid('Justification (10 caractères) et preuve requises.');
      await actions.recordEcoValidation(body);
      if(typeof reload==='function')reload();
    });
    return details;
  }

  // Offre locale (responsable marché) : réception déclarée, publication, suspension, réactivation ; le serveur reste l'autorité (local_offer.manage).
  function createLocalOfferPanel(doc,actions){
    const LIMIT=10,panel=el(doc,'section','kmc-local-offer');
    panel.dataset.localOffer='';
    const body=el(doc,'div','kmc-local-offer-body'),note=text=>el(doc,'p','kmc-local-offer-note',text);
    panel.append(body);body.append(note('Lecture de l’offre locale…'));
    // Un formulaire ne s'ouvre qu'à la demande, au-dessus de la liste qu'il complète.
    const opener=(label,form)=>{
      const b=el(doc,'button','kmc-local-offer-open',label);b.type='button';form.hidden=true;b.setAttribute('aria-expanded','false');
      b.addEventListener('click',()=>{form.hidden=!form.hidden;b.textContent=form.hidden?label:'Fermer';b.setAttribute('aria-expanded',String(!form.hidden));if(!form.hidden)form.querySelector?.('input,select')?.focus?.();});
      return b;
    };
    const heading=(title,button)=>{const h=el(doc,'header','');h.append(el(doc,'h4','',title));if(button)h.append(button);return h;};
    const state=(on,yes,no)=>el(doc,'span','kmc-local-offer-state'+(on?' is-on':''),on?yes:no);
    function table(heads,items,line,searchLabel){
      const box=el(doc,'div','');let all=false,query='';
      const draw=()=>{
        const found=query?items.filter(x=>String(x.name||x.title||'').toLocaleLowerCase('fr').includes(query)):items,shown=all||query?found:found.slice(0,LIMIT);
        const t=el(doc,'table',''),head=el(doc,'tr',''),th=el(doc,'thead',''),tb=el(doc,'tbody','');
        for(const x of heads){const c=el(doc,'th','',x);c.setAttribute('scope','col');head.append(c);}
        th.append(head);for(const item of shown)tb.append(line(item));t.append(th,tb);
        const nodes=[t];if(!found.length)nodes.push(note('Aucun résultat.'));
        if(shown.length<found.length){const more=el(doc,'button','kmc-local-offer-more','Voir les '+found.length);more.type='button';more.addEventListener('click',()=>{all=true;draw();});nodes.push(more);}
        list.replaceChildren(...nodes);
      };
      const list=el(doc,'div','');
      if(items.length>LIMIT){const q=el(doc,'input','kmc-local-offer-search');q.type='search';q.placeholder=searchLabel;q.setAttribute('aria-label',searchLabel);q.addEventListener('input',()=>{query=q.value.trim().toLocaleLowerCase('fr');draw();});box.append(q);}
      box.append(list);draw();return box;
    }
    const cells=(tr,values)=>{for(const v of values){const td=el(doc,'td','');td.append(typeof v==='string'?el(doc,'span','',v):v);tr.append(td);}return tr;};
    const load=message=>Promise.resolve().then(()=>actions.loadLocalOffer()).then(data=>{
      const stock=data.stock||[],section=el(doc,'section','kmc-local-offer-card');
      const line=row=>{
        const tr=el(doc,'tr',''),enabled=row.commercial_exposure==='ENABLED',action=el(doc,'div','kmc-local-offer-action');tr.dataset.localOfferRow=row.product_id;
        if(data.can_manage){
          const b=el(doc,'button',enabled?'kmc-local-offer-quiet':'kmc-local-offer-open',enabled?'Suspendre':'Publier');b.type='button';b.dataset.localOfferToggle=enabled?'DISABLED':'ENABLED';
          b.addEventListener('click',async()=>{b.disabled=true;try{await actions.setLocalExposure(row.product_id,enabled?'DISABLED':'ENABLED');await load('« '+(row.name||'Article')+' » est '+(enabled?'suspendu.':'publié.'));}catch(e){action.append(el(doc,'small','',e.message||'Opération refusée.'));b.disabled=false;}});
          action.append(b);
        }
        return cells(tr,[el(doc,'strong','',row.name||'Article sans nom'),row.qty_physical+(Number(row.qty_physical)>1?' unités':' unité'),state(enabled,'En vente','Non publié'),action]);
      };
      let receipt=null;
      if(data.can_manage){
        const kit=createEcoForm(doc,{title:null,submitLabel:'Enregistrer la réception',okMessage:'Réception enregistrée.',category:'OFFRE_LOCALE'});
        receipt=kit.form;kit.form.dataset.localOfferReceipt='';
        const {product,sku}=createProductPicker(doc,kit,actions.searchLocalProducts);
        const relais=kit.field({label:'Relais de réception',name:'relais_id',choices:[['','Choisir un relais'],...(data.relais||[]).map(r=>[r.id,r.name])],value:''});
        const qty=kit.field({label:'Quantité reçue',unit:'unités',name:'qty_received'});qty.type='number';qty.min='1';qty.step='1';
        const proof=kit.field({label:'Référence justificatif de réception',name:'proof_ref',hint:'Bon de réception ou facture du fournisseur local.'});
        kit.finish();
        kit.onSubmit(async()=>{
          const body={product_id:product.value.trim(),relais_id:relais.value,qty_received:Number(qty.value),proof_ref:proof.value.trim()};
          if(sku.value.trim())body.sku_id=sku.value.trim();
          if(!body.product_id||!body.relais_id||!Number.isInteger(body.qty_received)||body.qty_received<1||!body.proof_ref)return kit.invalid('Produit, relais, quantité entière et justificatif requis.');
          const key=kit.requestKey(body);if(!key)return kit.invalid('Identifiant de requête indisponible.');
          await actions.declareLocalReceipt(body,key);await load('Réception enregistrée.');
        });
      }
      section.append(heading('Stock local',receipt&&opener('Déclarer une réception',receipt)));
      if(receipt)section.append(receipt);
      section.append(stock.length?table(['Article','Stock','État',''],stock,line,'Chercher un article'):note('Aucun article en stock local.'));
      const children=[];
      if(message){const m=el(doc,'p','kmc-local-offer-done',message);m.setAttribute('role','status');children.push(m);}
      children.push(section);
      if(!actions.loadLocalPhysicalOffers){body.replaceChildren(...children);return;}
      const partners=el(doc,'section','kmc-local-offer-card');partners.dataset.localPhysicalOffers='';
      body.replaceChildren(...children,partners);
      return Promise.resolve().then(()=>actions.loadLocalPhysicalOffers()).then(po=>{
        const names=new Map((po.providers||[]).map(x=>[x.id,x.name])),offers=po.offers||[];
        const offerLine=o=>{const tr=el(doc,'tr',''),on=o.commercial_exposure==='ENABLED';tr.dataset.localPhysicalOfferRow=o.id;
          return cells(tr,[el(doc,'strong','',o.title),names.get(o.provider_id)||'Prestataire non précisé',state(on,'En vente','Non publiée'),o.status==='draft'?'Brouillon':o.status==='active'?'Active':'Suspendue']);};
        let create=null;
        if(data.can_manage&&actions.createLocalPhysicalOffer){
          const kit=createEcoForm(doc,{title:null,submitLabel:'Créer l’offre (brouillon)',okMessage:'Offre créée en brouillon, non publiée, sans stock.',category:'OFFRE_LOCALE'});
          create=kit.form;kit.form.dataset.localPhysicalOfferCreate='';
          const qualified=(po.providers||[]).filter(x=>x.status==='active');
          const provider=kit.field({label:'Prestataire qualifié',name:'provider_id',choices:[['','Choisir un prestataire actif'],...qualified.map(x=>[x.id,x.name])],value:'',hint:'Seuls les prestataires actifs du marché sont proposés ; le serveur revérifie.'});
          const title=kit.field({label:'Titre de l’offre',name:'title'});
          const {product,sku}=createProductPicker(doc,kit,actions.searchLocalProducts);
          const zone=kit.field({label:'Zone de service',name:'zone',required:false});
          const desc=kit.field({label:'Description',name:'description',required:false});
          kit.finish();
          kit.onSubmit(async()=>{
            const b={provider_id:provider.value,title:title.value.trim(),product_id:product.value.trim()};
            if(sku.value.trim())b.sku_id=sku.value.trim();if(zone.value.trim())b.zone=zone.value.trim();if(desc.value.trim())b.description=desc.value.trim();
            if(!b.provider_id||b.title.length<3||!b.product_id)return kit.invalid('Prestataire, titre (3 caractères min.) et produit exact requis.');
            const key=kit.requestKey(b);if(!key)return kit.invalid('Identifiant de requête indisponible.');
            await actions.createLocalPhysicalOffer(b,key);await load('Offre créée en brouillon : ni stock, ni publication.');
          });
        }
        partners.append(heading('Offres de prestataires locaux',create&&opener('Créer une offre',create)));
        if(create)partners.append(create);
        partners.append(offers.length?table(['Offre','Prestataire','État','Statut'],offers,offerLine,'Chercher une offre'):note('Aucune offre de prestataire.'));
      }).catch(error=>{partners.append(heading('Offres de prestataires locaux'),note('Lecture impossible : '+(error.message||'erreur')));});
    }).catch(error=>{body.replaceChildren(note('Offre locale indisponible : '+(error.message||'erreur')));});
    load();
    return panel;
  }

  // Guide métier par étape : objectif et conséquence (texte d'aide), jamais une valeur ni un seuil.
  const ECO_GUIDE={
    'ECO.01':['Lire le diagnostic économique du marché.','Lecture seule : aucune écriture.'],
    'ECO.02':['Compléter les six centres de coûts canoniques et leurs responsables.','Sans centres complets, aucune validation ni ouverture n’est possible.'],
    'ECO.03':['Vérifier les charges, budgets et imputations des postes de coûts.','Valide la base de coûts ; n’approuve pas la politique.'],
    'ECO.04':['Examiner le coefficient calculé et celui appliqué, puis justifier le choix.','Trace la justification ; ne modifie aucun coefficient.'],
    'ECO.05':['Examiner le plancher économique et ses composantes.','Trace la validation ; ne modifie aucun prix.'],
    'ECO.06':['Examiner la marge cible souhaitée.','Trace la validation ; ne modifie aucune marge.'],
    'ECO.07':['Examiner la simulation des conséquences tarifaires (non persistante).','Trace la validation ; la simulation n’enregistre rien.'],
    'ECO.08':['Approuver une version de politique qui reprend les validations ECO.03 à ECO.07.','Version append-only à effet immédiat, jamais antidatée ; n’ouvre pas le marché.'],
    'ECO.09':['Faire contrôler par le serveur que le marché peut ouvrir.','Un refus serveur est légitime ; l’ouverture reste un geste distinct.'],
    'ECO.10':['Ajuster budgets et engagements après l’ouverture.','Chaque ajustement est versionné et postérieur à l’ouverture.'],
    'ECO.11':['Réviser la politique de façon ciblée, après prévisualisation.','La prévisualisation n’enregistre rien ; seule la validation crée une version.'],
    'ECO.12':['Reprendre l’historique, les habilitations et le cloisonnement.','Lecture de l’historique conservé ; aucun rétro-datage.'],
  };
  // Adaptateur ECO de l'assistant : geste natif, acteur et preuve attendue par étape. Aucune règle métier, aucune écriture.
  const ECO_INIT={do:'Ouvrez « Configurer les centres », puis cliquez sur « Initialiser les centres, familles et postes ». Aucun montant n’est créé.',proof:'Les six centres apparaissent et l’étape passe à « Fait ».',tab:'centers',target:'[data-eco-initialize]',right:'reference'};
  const ECO_REVIEW={tab:'overview',target:'[data-eco-policy-review] button',open:true};
  function ecoGuidance(step,evidence,model,costCenters){
    if(!step)return null;
    const waiting=costCenters?.awaiting_owner||[],created=!(costCenters?.canonical_missing||[]).some(c=>!waiting.includes(c)),next=waiting.length&&created?(model?.centers||[]).find(c=>waiting.includes(c.code)):null;
    const owner=next&&{do:'Ouvrez « Affecter le responsable » du centre « '+next.label+' », choisissez la personne et indiquez le motif. '+(waiting.length>1?'Il reste '+waiting.length+' centres à affecter : recommencez avec « Me guider ».':'C’est le dernier centre à affecter.'),
      proof:'Chaque centre a un responsable et l’étape passe à « Fait ».',tab:'centers',target:'details[data-eco-open="responsible"] select',centerId:next.id,right:'reference'};
    const form={tab:'overview',target:'[data-eco-current] form[data-eco-form]'};
    const all={
      'ECO.02':owner||ECO_INIT,
      'ECO.03':!evidence?.posts?(owner||ECO_INIT):!evidence.budgeted_posts?{do:'Ouvrez un centre, puis un poste, et enregistrez au moins un budget.',proof:'Au moins un poste budgété est constaté ; vous pourrez alors valider l’étape.',tab:'centers',target:'[data-v7-centers]',right:'budget'}:{do:'Relisez les budgets, puis renseignez la validation motivée.',proof:'La validation est enregistrée et relue.',...form},
      'ECO.04':{do:'Relisez le coefficient calculé et le coefficient appliqué, puis justifiez votre choix.',proof:'La validation est enregistrée et relue.',...form},
      'ECO.05':{do:'Relisez le prix plancher, puis justifiez votre accord.',proof:'La validation est enregistrée et relue.',...form},
      'ECO.06':{do:'Relisez la marge souhaitée, puis justifiez-la.',proof:'La validation est enregistrée et relue.',...form},
      'ECO.07':{do:'Lancez la simulation dans la revue de la politique, puis validez ce que vous avez constaté.',proof:'La validation est enregistrée et relue.',...form},
      'ECO.08':{do:'Ouvrez la revue de la politique économique et approuvez une version.',proof:'Une version approuvée apparaît.',...ECO_REVIEW},
      'ECO.09':{do:step.status==='BLOCKED'?'Terminez d’abord les centres de coûts et l’approbation de la politique.':'Aucun geste ici. L’ouverture du marché relève de l’administration centrale.',proof:'Le contrôle serveur d’ouverture est satisfait.',actor:'Administration centrale'},
      'ECO.10':{do:'Si un budget doit changer, ajustez-le dans le poste concerné. Sinon, rien à faire.',proof:'Le nouveau budget est daté et historisé.',tab:'centers',target:'[data-v7-centers]',right:'budget'},
      'ECO.11':{do:'Si votre politique doit changer, ouvrez sa revue et enregistrez une nouvelle version. Sinon, rien à faire.',proof:'La nouvelle version apparaît dans l’historique.',...ECO_REVIEW},
      'ECO.12':{do:'Aucun geste ici : l’historique commence avec la première politique approuvée.',proof:'Au moins une version est conservée.',...ECO_REVIEW},
    };
    const g=all[step.id];if(!g)return null;
    const refused=Boolean(g.right)&&!canCost(model,g.right);
    return {...g,actor:g.actor||(refused?'Une personne ayant le droit de modifier les coûts, ou l’administration centrale':'Vous'),available:Boolean(g.target)&&!refused};
  }
  const ECO_TAB_LABEL={overview:'la vue d’ensemble',centers:'Centres de coûts',activity:'Activité',profit:'Rentabilité',invoices:'Refacturation marchés',rules:'Règles d’imputation'};
  function createEcoJourney(doc,actions,navigate,model){
    const panel=el(doc,'section','kmc-v6-panel kmc-eco-journey');
    panel.dataset.ecoJourney='';
    const body=el(doc,'div','kmc-eco-pilot');panel.append(body);
    body.append(el(doc,'p','kmc-v7-coverage','Lecture du parcours…'));
    const reload=()=>load(true);
    const label={DONE:'Fait',TODO:'À faire',BLOCKED:'Bloqué',LATER:'Après ouverture'};
    const goTo=(tab,text)=>{const b=el(doc,'button','kmc-eco-link',text);b.type='button';b.addEventListener('click',()=>navigate?.(tab));return b;};
    const load=force=>Promise.resolve().then(()=>actions.loadEcoJourney(force)).then(journey=>{
      const steps=journey.steps||[],av=journey.availability||{},prog=journey.progress||{done:0,total:steps.length};
      const sel=actions.assistState?.selected,picked=sel?steps.find(x=>x.id===sel)||null:null;
      const current=picked||steps.find(x=>!x.optional&&(x.status==='TODO'||x.status==='BLOCKED'))||null;
      // 1. en-tête compact : progression + trois notions distinctes (le marché est déjà porté par le sélecteur de contexte)
      const head=el(doc,'header','kmc-eco-head');
      const meter=el(doc,'progress','kmc-eco-meter');meter.setAttribute('max',String(prog.total));meter.setAttribute('value',String(prog.done));meter.setAttribute('aria-label','Progression du parcours économique');
      const pills=el(doc,'ul','kmc-eco-pills');
      for(const [ok,yes,no] of [[av.policy_approved,av.policy_version?'Politique approuvée · version '+av.policy_version:'Politique approuvée','Politique non approuvée'],[av.observations_mature,'Observations mûres','Observations non mûres'],[av.real_result_available,'Résultat réel disponible','Résultat réel indisponible']])pills.append(el(doc,'li',ok?'is-ok':'is-wait',ok?yes:no));
      head.append(el(doc,'h4','','Parcours économique · '+prog.done+' / '+prog.total+' étapes'),meter,pills);
      // 2. action courante : objectif, conséquence, formulaire au moment utile, action principale puis accès aux ateliers
      const cur=el(doc,'article','kmc-eco-current-action');
      if(current){
        const g=ECO_GUIDE[current.id]||['',''],help=ecoGuidance(current,journey.evidence,model,journey.cost_centers);
        cur.dataset.ecoCurrent=current.id;
        cur.append(el(doc,'p','kmc-eco-kicker',(picked?'Étape consultée · ':'Étape en cours · ')+(label[current.status]||current.status)),el(doc,'h5','',current.id+' · '+current.label));
        const dl=el(doc,'dl','kmc-eco-facts');
        for(const [k,v] of [['Objectif',g[0]],['État constaté',current.detail||'—'],...(current.status==='DONE'||current.status==='LATER'||!help?[]:[['À faire',help.do],['Qui',help.actor],['Résultat attendu',help.proof]]),['Conséquence',g[1]]]){if(v)dl.append(el(doc,'dt','',k),el(doc,'dd','',v));}
        cur.append(dl);
        if(typeof actions.recordEcoValidation==='function'&&ECO_VALIDATION_KEY[current.id]&&(current.status==='TODO'||picked))cur.append(createEcoValidationForm(doc,current,journey.evidence,actions,reload,{open:true}));
        const links=el(doc,'div','kmc-eco-actions');
        if(current.tab&&current.tab!=='overview'){links.append(goTo(current.tab,'Ouvrir l’atelier '+(ECO_TAB_LABEL[current.tab]||current.tab)));cur.append(links);}
      }else cur.append(el(doc,'p','kmc-eco-kicker','Parcours terminé'),el(doc,'p','kmc-v7-coverage','Aucune action requise.'));
      // 3. étapes suivantes (conditions de disponibilité explicites) puis étapes acquises repliées et consultables
      const later=steps.filter(x=>x!==current&&(x.status==='TODO'||x.status==='BLOCKED'||x.status==='LATER'));
      const done=steps.filter(x=>x!==current&&x.status==='DONE');
      const nextBox=el(doc,'details','kmc-eco-group kmc-eco-upcoming');nextBox.append(el(doc,'summary','','Étapes suivantes ('+later.length+')'));
      const nextList=el(doc,'ol','kmc-eco-steps');
      for(const step of later){
        const li=el(doc,'li','kmc-eco-step is-'+String(step.status).toLowerCase());
        li.append(el(doc,'strong','',step.id+' · '+step.label),el(doc,'span','',' — '+(step.optional?'Si besoin':label[step.status]||step.status)+' · '+(step.status==='LATER'?'disponible après l’ouverture du marché':(step.detail||''))));
        nextList.append(li);
      }
      nextBox.append(nextList);
      const doneBox=el(doc,'details','kmc-eco-group kmc-eco-acquired');doneBox.append(el(doc,'summary','','Étapes acquises ('+done.length+')'));
      const doneList=el(doc,'ol','kmc-eco-steps');
      for(const step of done){
        const li=el(doc,'li','kmc-eco-step is-done');
        li.append(el(doc,'strong','',step.id+' · '+step.label),el(doc,'span','',' — '+(step.detail||'')));
        if(typeof actions.recordEcoValidation==='function'&&ECO_VALIDATION_KEY[step.id])li.append(createEcoValidationForm(doc,step,journey.evidence,actions,reload));
        doneList.append(li);
      }
      doneBox.append(doneList);
      body.replaceChildren(head,cur,...(later.length?[nextBox]:[]),...(done.length?[doneBox]:[]));
      if(actions.assistState?.focusForm){actions.assistState.focusForm=false;const f=cur.querySelector('form[data-eco-form] input,form[data-eco-form] select');if(f&&typeof f.focus==='function')f.focus();}
    }).catch(error=>{body.replaceChildren(el(doc,'p','kmc-v7-coverage','Parcours indisponible : '+error.message));});
    load();
    return panel;
  }

  function createDecisionReview(doc,actions){
    // Action explicite (plus de section depliable) : ouvre l'atelier natif de revue de la politique economique.
    const panel=el(doc,'section','kmc-v6-panel kmc-eco-policy-review');panel.dataset.ecoPolicyReview='';
    const head=el(doc,'div','kmc-eco-policy-head');
    const open=el(doc,'button','kmc-v7-action','Ouvrir la revue de la politique économique');open.type='button';open.setAttribute('aria-expanded','false');
    head.append(el(doc,'p','kmc-v7-coverage','Diagnostic et simulation de la politique décisionnelle. La validation complète des choix tarifaires et de l’ouverture reste à qualifier.'),open);
    const host=el(doc,'div','');host.hidden=true;panel.append(head,host);
    let loaded=false;
    open.addEventListener('click',async()=>{
      host.hidden=!host.hidden;open.setAttribute('aria-expanded',String(!host.hidden));
      open.textContent=host.hidden?'Ouvrir la revue de la politique économique':'Fermer la revue';
      if(host.hidden||loaded)return;
      loaded=true;
      try{await actions.mountDecisionReview(host);}catch(error){host.replaceChildren(el(doc,'p','kmc-v7-coverage','Revue indisponible : '+error.message));loaded=false;}
    });
    return panel;
  }

  function createV7V6Tabs(doc, model, initial='overview', onTabChange,actions){
    // Parcours ECO : une seule lecture partagée entre la file de l'assistant et le parcours natif.
    const share={journey:null,onJourney:null};
    if(actions?.assist&&typeof actions.loadEcoJourney==='function'){
      const raw=actions.loadEcoJourney;let pending=null;
      actions={...actions,loadEcoJourney:force=>{
        if(pending&&!force)return pending;
        pending=Promise.resolve().then(()=>raw()).then(j=>{share.journey=j;if(share.onJourney)share.onJourney();return j;});
        return pending;
      }};
    }
    const shell=el(doc,'section','kmc-v7v6-tabs kmc-v13-workspace'),nav=el(doc,'nav','kmc-v13-nav'),content=el(doc,'div','kmc-v7v6-content');
    nav.setAttribute('aria-label','Atelier économique');
    const defs=[['overview','Vue d’ensemble','Situation et alertes'],['centers','Centres de coûts','Budgets, engagements, dépenses'],['activity','Activité','Expéditions et rapprochements'],['profit','Rentabilité','Contribution et résultat'],['invoices','Refacturation marchés','Relations Hub / marchés'],['rules','Règles d’imputation',model.scope==='GROUP'?'Paramétrage central · lecture seule':'Référentiel commun · lecture seule']];
    let active=defs.some(d=>d[0]===initial)?initial:'overview';
    const tabs=[];
    let activityMode=actions?.initialHubActivity&&model.scope==='GROUP'?'hub':'shipments';
    function render(){
      for(const [key,btn] of tabs)btn.setAttribute('aria-pressed',String(key===active));
      content.replaceChildren();
      if(active==='overview'){if(actions?.loadEcoJourney)content.append(createEcoJourney(doc,actions,select,model));if(actions?.loadLocalOffer)content.append(createLocalOfferPanel(doc,actions));content.append(createV13Overview(doc,model,select,{compact:true}));if(actions?.mountDecisionReview)content.append(createDecisionReview(doc,actions));}
      else if(active==='centers')content.append(createV7CostCenters(doc,model,actions));
      else if(active==='activity'){
        if(model.scope==='GROUP'&&model.hubActivity){
          const nav=el(doc,'div','kmc-v13-activity-links');
          for(const [key,label] of [['shipments','Expéditions'],['hub','Activité du Hub']]){
            const b=el(doc,'button','kmc-v7-family',label);b.type='button';b.setAttribute('aria-pressed',String(activityMode===key));b.addEventListener('click',()=>{activityMode=key;actions?.onHubActivityChange?.(key==='hub');render();});nav.append(b);
          }
          content.append(nav);
        }
        content.append(activityMode==='hub'&&model.scope==='GROUP'&&model.hubActivity?createV13HubActivity(doc,model):createV6Activity(doc,model));
      }
      else if(active==='profit')content.append(createV6Profitability(doc,model,actions));
      else if(active==='invoices')content.append(createV13Refacturation(doc,model,actions));
      else content.append(createV13Rules(doc,model,select));
      if(typeof content.querySelectorAll==='function'){
        for(const n of content.querySelectorAll('.kmc-v13-kpi strong,.kmc-v7-metric strong,.kmc-v13-result-line strong'))n.dataset.state=/^(Non |À rapprocher|—|Indisponible)/.test(n.textContent.trim())?'unavailable':'value';
      }
      if(active==='profit'&&typeof content.append==='function'){
        const prices=el(doc,'button','kmc-v7-action kmc-eco-prices-open','Prix des produits');prices.type='button';prices.dataset.ecoPricesOpen='';
        prices.addEventListener('click',()=>{const host=doc.getElementById&&doc.getElementById('market-autonomy-root');if(!host)return;const open=host.dataset.v44Open!=='1';host.dataset.v44Open=open?'1':'0';prices.setAttribute('aria-expanded',String(open));prices.textContent=open?'Masquer les prix des produits':'Prix des produits';if(open&&host.scrollIntoView)host.scrollIntoView({block:'start'});});
        prices.setAttribute('aria-expanded','false');
        content.append(prices);
      }
    }
    function select(key){
      const V=doc.defaultView&&doc.defaultView.KomerceV44Interaction;
      if(key!==active&&V&&V.isDirty(content)&&!V.confirmLeave(content))return;
      active=key;render();if(typeof onTabChange==='function')onTabChange(key);
      if(V)V.enhanceSelects(content);
    }
    for(const [key,label,description] of defs){
      const btn=el(doc,'button','kmc-v13-nav-button'+(key==='rules'?' kmc-v13-nav-extra':''),label);btn.type='button';btn.setAttribute('aria-label',label);btn.append(el(doc,'small','',description));btn.addEventListener('click',()=>select(key));tabs.push([key,btn]);nav.append(btn);
    }
    const assisted=Boolean(actions?.assist&&typeof actions.loadEcoJourney==='function');
    {const V=doc.defaultView&&doc.defaultView.KomerceV44Interaction;if(V&&typeof MutationObserver==='function'&&doc.defaultView.MutationObserver)new doc.defaultView.MutationObserver(()=>V.enhanceSelects(content)).observe(content,{childList:true,subtree:true});}
    if(assisted)shell.append(content);else shell.append(nav,content);
    render();
    if(!assisted)return shell;
    return createEcoAssistant(doc,shell,{nav,actions,share,active:()=>active,select,rerender:render,model});
  }

  // Mode assistant ECO KM : même atelier natif, file ECO.01-12 à gauche et zone de validation permanente. La validation passe par
  // le formulaire natif (POST /eco-validations) ; ici aucune règle métier, aucune écriture propre, aucune simulation.
  const ECO_QUEUE_LABEL={'ECO.01':'Diagnostic','ECO.02':'Centres et responsables','ECO.03':'Budgets et charges','ECO.04':'Coefficient économique','ECO.05':'Prix plancher','ECO.06':'Marge souhaitée','ECO.07':'Simulation','ECO.08':'Approbation','ECO.09':'Ouverture','ECO.10':'Ajustements','ECO.11':'Révision','ECO.12':'Historique'};
  const ECO_ASSIST_KEY='kmc.eco.assistant';
  function readAssistMode(doc){try{return doc.defaultView.localStorage.getItem(ECO_ASSIST_KEY)==='on';}catch(e){return false;}}
  function writeAssistMode(doc,on){try{doc.defaultView.localStorage.setItem(ECO_ASSIST_KEY,on?'on':'off');}catch(e){}}
  // La pause est propre au marché et survit à l'actualisation ; l'étape, elle, vient toujours du serveur.
  const pauseKey=st=>ECO_ASSIST_KEY+'.pause.'+(st.market||'');
  function readAssistPause(doc,st){try{return doc.defaultView.localStorage.getItem(pauseKey(st))==='1';}catch(e){return false;}}
  function writeAssistPause(doc,st){try{if(st.paused)doc.defaultView.localStorage.setItem(pauseKey(st),'1');else doc.defaultView.localStorage.removeItem(pauseKey(st));}catch(e){}}
  function createEcoAssistant(doc,shell,{nav,actions,share,active,select,rerender,model}){
    const st=actions.assistState;
    if(st.paused===undefined)st.paused=readAssistPause(doc,st);
    let journey=null,on=readAssistMode(doc);
    const root=el(doc,'section','kmc-eco-assist');root.dataset.ecoAssist='';
    const bar=el(doc,'header','kmc-eco-assist-bar');
    const toggleLabel=el(doc,'label','kmc-eco-assist-toggle'),toggle=el(doc,'input','');
    toggle.type='checkbox';toggle.checked=on;toggle.dataset.ecoAssistToggle='';toggleLabel.append(toggle,el(doc,'span','',' Mode assistant'));
    const back=el(doc,'button','kmc-v7-action kmc-eco-back','← Retour à l’étape ECO courante');back.type='button';back.dataset.ecoBack='';
    bar.append(toggleLabel,back);
    const grid=el(doc,'div','kmc-eco-assist-grid');
    const queue=el(doc,'aside','kmc-eco-queue');queue.dataset.ecoQueue='';queue.setAttribute('aria-label','Parcours ECO.01 à ECO.12');
    const foot=el(doc,'footer','kmc-eco-validation');foot.dataset.ecoValidation='';
    grid.append(queue,shell);root.append(bar,nav,grid,foot);
    const stepsOf=()=>journey?.steps||[];
    const firstOpen=()=>stepsOf().find(x=>!x.optional&&(x.status==='TODO'||x.status==='BLOCKED'))||null;
    const target=()=>stepsOf().find(x=>x.id===st.selected)||firstOpen();
    const label={DONE:'Fait',TODO:'À faire',BLOCKED:'Bloqué',LATER:'Après ouverture'};
    function paint(){
      root.dataset.ecoAssistMode=on?'on':'off';root.className='kmc-eco-assist'+(on?'':' is-free');
      queue.hidden=!on;foot.hidden=!on;
      back.hidden=!(on&&(active()!=='overview'||(st.selected&&st.selected!==firstOpen()?.id)));
      if(!on)return;
      const steps=stepsOf(),cur=target(),counted=steps.filter(x=>!x.optional),total=counted.length||12,done=counted.filter(x=>x.status==='DONE').length;
      queue.replaceChildren();
      const h=el(doc,'h4','','Préparation du marché · '+done+' / '+total+' étapes');
      const meter=el(doc,'progress','kmc-eco-meter');meter.setAttribute('max',String(total));meter.setAttribute('value',String(done));meter.setAttribute('aria-label','Progression du parcours économique');
      const list=el(doc,'ol','kmc-eco-queue-list');
      for(const s of steps){
        const li=el(doc,'li','');const b=el(doc,'button','kmc-eco-queue-step is-'+String(s.status).toLowerCase()+(cur&&cur.id===s.id?' is-current':''),(s.status==='DONE'?'✓ ':cur&&cur.id===s.id?'● ':'○ ')+s.id.slice(4)+' · '+(ECO_QUEUE_LABEL[s.id]||s.label)+(s.optional?' · si besoin':''));
        b.type='button';b.dataset.ecoStep=s.id;b.dataset.ecoStatus=s.status;if(cur&&cur.id===s.id)b.setAttribute('aria-current','step');
        b.title=s.optional?'Si besoin':label[s.status]||s.status;
        b.addEventListener('click',()=>{st.selected=s.id;if(active()==='overview')rerender();else select('overview');paint();});
        li.append(b);list.append(li);
      }
      queue.append(h,meter,list);
      foot.replaceChildren();
      const info=el(doc,'div','kmc-eco-validation-info');
      const canValidate=Boolean(cur&&ECO_VALIDATION_KEY[cur.id]&&typeof actions.recordEcoValidation==='function'&&(cur.status==='TODO'||st.selected===cur.id));
      const statusText=!cur?'Parcours terminé · aucune validation requise':st.paused?'Assistant en pause':cur.id+' · '+(label[cur.status]||cur.status)+(canValidate?' · validation par preuve enregistrée côté serveur':' · cette étape se traite par son geste natif ou son atelier');
      const strong=el(doc,'strong','',statusText);strong.dataset.ecoValidationStatus='';
      info.append(strong);
      if(cur&&cur.detail)info.append(el(doc,'small','',' '+cur.detail));
      const actionsBox=el(doc,'div','kmc-eco-validation-actions');
      const pause=el(doc,'button','kmc-v7-action',st.paused?'Reprendre':'Pause');pause.type='button';pause.dataset.ecoPause='';
      pause.addEventListener('click',()=>{st.paused=!st.paused;writeAssistPause(doc,st);paint();});
      const ok=el(doc,'button','kmc-v7-action is-primary kmc-eco-validate','Valider l’étape');ok.type='button';ok.dataset.ecoValidate='';
      ok.disabled=!canValidate||st.paused;
      ok.addEventListener('click',()=>{
        if(active()!=='overview'){st.focusForm=true;select('overview');return;}
        const form=root.querySelector('[data-eco-current] form[data-eco-form]');
        if(!form){st.focusForm=true;rerender();return;}
        const d=form.closest('details');if(d)d.open=true;
        if(typeof form.requestSubmit==='function')form.requestSubmit();else form.dispatchEvent(new doc.defaultView.Event('submit',{cancelable:true,bubbles:true}));
      });
      const help=cur&&cur.status!=='DONE'&&cur.status!=='LATER'?ecoGuidance(cur,journey?.evidence,model,journey?.cost_centers):null;
      const guide=el(doc,'button','kmc-v7-action'+(canValidate?'':' is-primary'),'Me guider');guide.type='button';guide.dataset.ecoGuide='';guide.disabled=Boolean(st.paused);
      guide.addEventListener('click',()=>guideTo(help));
      actionsBox.append(pause);if(help?.available)actionsBox.append(guide);if(canValidate)actionsBox.append(ok);
      foot.append(info,actionsBox);
    }
    // Conduit au contrôle natif et le met en évidence ; le geste reste celui de la personne.
    function guideTo(help){
      if(!help?.target)return;
      if(help.centerId&&actions.centerState&&actions.centerState.centerId!==help.centerId){Object.assign(actions.centerState,{centerId:help.centerId,familyId:null,postId:null});select(help.tab);}
      else if(active()!==help.tab)select(help.tab);
      let tries=0;
      const show=()=>{
        const node=root.querySelector(help.target);
        if(!node){if(tries++<20&&root.isConnected)doc.defaultView.setTimeout(show,150);return;}
        for(let d=node.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;
        if(help.open&&node.getAttribute('aria-expanded')==='false')node.click();
        root.querySelectorAll('.is-guided').forEach(n=>n.classList.remove('is-guided'));
        node.classList.add('is-guided');node.scrollIntoView?.({block:'center'});
        (node.matches('button,input,select')?node:node.querySelector('input,select,button'))?.focus?.({preventScroll:true});
      };
      show();
    }
    toggle.addEventListener('change',()=>{on=toggle.checked;writeAssistMode(doc,on);paint();});
    back.addEventListener('click',()=>{st.selected=null;if(active()==='overview')rerender();else select('overview');paint();});
    share.onJourney=()=>{journey=share.journey;paint();};
    if(share.journey){journey=share.journey;}
    else Promise.resolve().then(()=>actions.loadEcoJourney()).catch(()=>{});
    root.addEventListener('click',()=>{Promise.resolve().then(paint);});
    paint();return root;
  }

  async function fetchV7V6Model(workspace, options, periodStart){
    if(typeof periodStart!=='string'||!/^\d{4}-(0[1-9]|1[0-2])-01$/.test(periodStart))throw new Error('Période mensuelle invalide');
    const endpoint=workspace.endpointFor({requestedMarket:options.requestedMarket});
    const result=await workspace.jsonRequest(options.fetch,endpoint+'/cost-centers?periodStart='+encodeURIComponent(periodStart));
    if(!result||result.periodStart!==periodStart||result.marketCode!==(options.requestedMarket||null))throw new Error('Périmètre économique incohérent');
    return result;
  }

  // Common read controller for the approved three-tab cockpit. The outer
  // workspace owns the market; never keep a model after a failed scope/period
  // change. Only the server supplies economic values.
  const V12D_MOCK_DOCUMENT = "<header class=\"kmc-cockpit-page-header\"><div class=\"kmc-cockpit-page-header-left\"><h2 class=\"kmc-cockpit-page-title\">Atelier économique</h2><p class=\"kmc-cockpit-page-subtitle\" id=\"eco-v12d-active-market\" data-eco-slot=\"active-market\">Marché KM</p></div><div class=\"kmc-cockpit-page-header-right\"><button class=\"kmc-cockpit-outline-action\" data-action=\"assistant\" id=\"eco-v12d-assistant-button\" data-eco-slot=\"assistant-button\" aria-expanded=\"false\">Assistant Komerce</button><label class=\"kmc-cockpit-period-wrap\">Période <select class=\"kmc-cockpit-period-select\" id=\"eco-v12d-period\" data-eco-slot=\"period\"><option value=\"12\">Décembre 2026</option><option value=\"13\">Janvier 2027</option><option value=\"11\">Novembre 2026</option><option value=\"10\">Octobre 2026</option></select></label></div></header><nav class=\"kmc-v13-nav\" id=\"eco-v12d-nav-shell\" data-eco-slot=\"nav-shell\" aria-label=\"Atelier économique\"><span id=\"eco-v12d-nav\" data-eco-slot=\"nav\" style=\"display:contents\"></span><details class=\"kmc-eco-nav-secondary\"><summary>Autres vues et paramètres</summary><div class=\"kmc-eco-secondary-buttons\"><button class=\"kmc-v13-nav-button\" data-action=\"settings\">Règles</button><button class=\"kmc-v13-nav-button\" data-action=\"scenario\" id=\"eco-v12d-mode-label\" data-eco-slot=\"mode-label\">Exploitation</button></div></details></nav><div class=\"work\" id=\"eco-v12d-work\" data-eco-slot=\"work\"><div class=\"page\" id=\"eco-v12d-page\" data-eco-slot=\"page\"></div><aside class=\"assistant\" id=\"eco-v12d-assistant\" data-eco-slot=\"assistant\" hidden></aside></div>\n<div class=\"sheet-back\" id=\"eco-v12d-sheet-back\" data-eco-slot=\"sheet-back\" aria-hidden=\"true\"><section class=\"sheet\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"eco-v12d-sheet-title\"><div class=\"sheet-head\"><div><small id=\"eco-v12d-sheet-context\" data-eco-slot=\"sheet-context\"></small><h2 id=\"eco-v12d-sheet-title\" data-eco-slot=\"sheet-title\"></h2></div><button class=\"close-x\" data-action=\"close\" aria-label=\"Fermer\">×</button></div><div class=\"sheet-content\" id=\"eco-v12d-sheet-content\" data-eco-slot=\"sheet-content\"></div></section></div><div class=\"toast\" id=\"eco-v12d-toast\" data-eco-slot=\"toast\" role=\"status\"></div>";
  // V12d uses the literal standalone mock document (markup + all six styles).
  // Only runtime bindings are replaced; the prototype runtime is never executed.
  function mountV12dMock(doc, model, actions, memory, onPeriod) {
    // Direct native mount inside the existing V44 canonical document: no nested frame.
    const host=el(doc,'section','kmc-v12d-live');
    host.dataset.ecoMock='V12d';
    host.innerHTML=V12D_MOCK_DOCUMENT;
    // Les vues secondaires sont des onglets comme les autres : rien à déplier.
    host.querySelectorAll('.kmc-eco-nav-secondary').forEach(fold=>{const tabs=fold.querySelector('.kmc-eco-secondary-buttons');tabs.style.display='contents';fold.replaceWith(tabs);});
    const document=doc,window=doc.defaultView;
    const $=s=>s.startsWith('#')?(host.querySelector('[data-eco-slot="'+s.slice(1)+'"]')||host.querySelector(s)):host.querySelector(s);
    const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      const state=memory;
      state.view=state.view||'overview';state.assist=!!state.assist;state.tab=state.tab||'all';
      state.mode=model.preparationOnly?'prep':'live';
      const market=model.marketCode||'Groupe',period=model.periodStart||'';
      const r=model.profitability?.marketPeriodResult||model.profitability?.groupPeriodResult,display=r?.display;
      const canonical=Array.isArray(model.analyticalCenters)?model.analyticalCenters:null,centers=model.centers||[],posts=model.posts||[],families=model.families||[],resources=model.resources||[];
      const keys=new Set((canonical||[]).map(x=>x.code));
      const consolidated=model.scope==='GROUP'?model.consolidatedReferences:null;
      const sourceRows=consolidated?consolidated.centers.map(c=>({...centers.find(s=>s.code===c.code),...c})):canonical?canonical.map(c=>centers.find(s=>s.code===c.code)||c):centers;
      const rows=sourceRows.concat(canonical||consolidated?centers.filter(c=>c.manuallyConfigured===true&&!keys.has(c.code)&&!sourceRows.some(x=>x.id===c.id)):[]);
      const total=consolidated?.totals||model;
      const center=()=>centers.find(c=>c.id===state.center);
      const centerPosts=c=>posts.filter(p=>p.center_id===c?.id);
      const budget=s=>s?.totalEur!=null?v7Money(s.totalEur):s?.recordedEur!=null?v7Money(s.recordedEur)+' · partiel ('+s.coveredPosts+'/'+s.totalPosts+')':'Non disponible';
      const committed=s=>s?.totalEur!=null?v7Money(s.totalEur):s?.recordedEur!=null?v7Money(s.recordedEur)+' · partiel':'Non disponible';
      const actual=c=>c?.recordedBalance?.recordedActualEur!=null?v7Money(c.recordedBalance.recordedActualEur)+' · enregistré':c?.structureEvidence?.amountEur!=null?v7Money(c.structureEvidence.amountEur)+' · partiel':'Non disponible';
      const available=c=>c?.recordedBalance?.recordedAvailableEur!=null?v7Money(c.recordedBalance.recordedAvailableEur)+' · enregistré':'Non calculable';
      const money=v=>esc(v==null?'Non disponible':v);
      const amount=v=>esc(v==null?'Non disponible':v);
      const result=k=>display?.currency?v7Money(display[k],display.currency):'Non disponible';
      const pct=r?.fixedCoveragePercent,percent=v=>v==null?'Non calculable':esc(String(v).replace('.',','))+' %';
      const navs=[['overview','Situation','⌂'],['costs','Centres de coûts','▤'],['profit','Rentabilité','▥']];
      // L'empreinte (data-geste) reprend le nom stable de l'action, sans l'identifiant de la ligne.
      const btn=(label,action,cls='',attrs='')=>'<button class="btn '+cls+'" data-geste="eco.'+action.split(':')[0]+'" data-action="'+action+'" '+attrs+'>'+label+'</button>';
const chip=(t,c='')=>'<span class="chip '+c+'">'+t+'</span>';
const head=(title,desc,action='')=>'<div class="page-head"><div><h1>'+title+'</h1><p>'+desc+'</p></div>'+action+'</div>';
const line=(label,value,cls='')=>'<div class="line '+cls+'"><span>'+label+'</span><strong>'+money(value)+'</strong></div>';
const kpi=(title,val,note='')=>'<div><small>'+title+'</small><strong class="metric">'+val+'</strong>'+(note?'<small>'+note+'</small>':'')+'</div>';
const task=(title,desc,action,label='Ouvrir',ok=false)=>'<div class="task"><span class="task-icon '+(ok?'green':'')+'">'+(ok?'✓':'!')+'</span><div class="task-copy"><strong>'+title+'</strong><p>'+desc+'</p></div>'+(action?btn(label,action,'secondary'):'')+'</div>';
function panel(title,body,action=''){return '<section class="panel"><div class="panel-head"><h2>'+title+'</h2>'+action+'</div>'+body+'</section>'}

      function navigate(view,detail=null){state.view=view;state.center=detail;state.tab='all';render();host.scrollIntoView?.({block:'start',behavior:'instant'})}
      function status(){return r?.status==='CLOSED'?chip('Période validée','green'):r?.status==='PROVISIONAL'?chip('Rapproché · provisoire','green'):chip('À rapprocher','amber')}
      let journey=null,journeyError=false;
      const steps=()=>journey?.steps||[];
      const next=()=>steps().find(x=>x.id===journey?.next_action?.step)||steps().find(x=>!['DONE','LATER'].includes(x.status));
      const writable=(c,action)=>!!c?.id&&!c.archived_at&&canCost(model,action);
      const writeRef=c=>writable(c,'reference');
      const centerLifecycle=c=>writeRef(c)&&c.lifecycleAvailable&&c.manuallyConfigured===true&&!keys.has(c.code)&&typeof actions.changeLifecycle==='function';
      const lineLifecycle=(c,p)=>writeRef(c)&&c.lifecycleAvailable&&!p.archived_at&&!p.referenceSourceStatus&&!p.acceptsStructureActual&&typeof actions.changeLifecycle==='function';
      const fromResult=k=>esc(result(k));
      // Mêmes conditions que le formulaire de clôture existant : la Direction, sur un mois groupe rapproché.
      const closable=()=>!model.profitability?.marketPeriodResult&&r?.status==='PROVISIONAL'&&model.central&&!!actions.closePeriod&&!!r.evidenceHash;
      function overview(){if(state.mode==='prep')return prepOverview();return head('Situation économique','Comprendre le mois et choisir les prochaines actions.',status())+
       '<section class="hero"><div class="hero-main"><small>Résultat économique du mois</small><div class="hero-value" style="color:'+(display?.result==null?'var(--muted)':Number(display.result)>=0?'var(--green)':'var(--red)')+'">'+fromResult('result')+'</div><p class="muted">Après coûts variables et charges fixes</p><div style="margin-top:16px">'+btn('Comprendre le résultat','profit','link')+'</div></div><div class="hero-side"><small>Couverture des charges fixes</small><strong class="coverage-value">'+percent(pct)+'</strong><div class="meter"><span class="done" style="width:'+Math.min(100,Math.max(0,Number(pct)||0))+'%"></span></div><small>'+(pct==null?'Rapprochement nécessaire':Number(pct)>=100?'Charges fixes couvertes sur les faits disponibles':'Contribution insuffisante pour couvrir la structure')+'</small></div></section>'+
       '<div class="kpis">'+kpi('Ventes reconnues',fromResult('netSales'),'Quantités remises aux clients')+kpi('Contribution variable',fromResult('contribution'))+kpi('Charges fixes',fromResult('structure'))+'</div>'+
       panel('À traiter',task('Rapprochements',r?.status==='CLOSED'?'Période validée':'Vérification des faits et justificatifs','activity','Traiter')+task('Centres et budgets','Budget, charges et engagements','costs','Ouvrir')+task('Politique économique',next()?esc(next().label):'Consulter la décision enregistrée','policy','Consulter'))}
      function prepOverview(){let list=steps().filter(s=>['ECO.02','ECO.03','ECO.07'].includes(s.id)),done=list.filter(s=>s.status==='DONE').length;return head('Préparer le marché','Configurer l’économie du marché avant toute activité.',chip('Préparation','blue'))+
       '<section class="panel prep-hero"><small>Préparation économique</small><h2>'+done+' sur 3 étapes de configuration</h2><div class="meter" style="margin:15px 0"><span class="done" style="width:'+done/3*100+'%"></span></div><p> Aucune vente reconnue. Aucun résultat ni coefficient réel ne peut être déduit.</p><div class="prep-list">'+task('Définir les centres et responsables','Vérifier le référentiel canonique et les responsables','configure','Configurer',list.some(s=>s.id==='ECO.02'&&s.status==='DONE'))+task('Construire les budgets','Enregistrer les hypothèses par centre','costs','Préparer',list.some(s=>s.id==='ECO.03'&&s.status==='DONE'))+task('Simuler et décider la politique','Consulter la politique et les validations','policy','Consulter',list.some(s=>s.id==='ECO.07'&&s.status==='DONE'))+'</div><p class="notice">L’ouverture commerciale demeure une décision séparée, avec ses contrôles serveur.</p></section>'}
      const eye='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></svg> ';
      const pen='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m14 5 5 5M4 20l5-1L20 8a2 2 0 0 0-5-5L4 14z"/></svg> ';
      const bin='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5"/></svg> ';
      const rowAction=c=>c.id?btn(eye+'Ouvrir','center:'+esc(c.id),'action-detail'):canCost(model,'reference')&&actions.initializeReferences?btn('À configurer','initialize','link'):'À configurer';
      function situation(x){const b=x.budgetSummary?.totalEur,e=x.commitmentSummary?.totalEur,a=x.recordedBalance?.recordedActualEur;if(b==null||e==null||a==null||Number(b)<=0||!['RECORDED_BALANCE','RECORDED_OVER_BUDGET'].includes(x.recordedBalance?.status))return '<small>'+esc(available(x))+'</small>';let done=Math.min(100,Math.max(0,Number(a)/Number(b)*100)),commit=Math.min(100-done,Math.max(0,Number(e)/Number(b)*100));return '<div class="tiny-meter"><div class="meter"><span class="done" style="width:'+done+'%"></span><span class="commit" style="width:'+commit+'%"></span></div><small>'+Math.round((Number(a)+Number(e))/Number(b)*100)+' % · enregistré</small></div>'}
      function costs(){if(state.center&&center())return centerDetail();return head('Centres de coûts','',canCost(model,'reference')&&actions.configureReference?btn('+ Ajouter un centre','newcenter'):'')+
       '<div class="kpis">'+kpi('Budget autorisé',money(budget(total.budgetSummary)))+kpi('Charges constatées',money(actual(total)))+kpi('Disponible',money(available(total)),'Budget − charges − engagements ouverts')+'</div>'+
       panel('Centres actifs','<div class="table-wrap"><table><thead><tr><th>Centre / activité</th><th class="num">Budget</th><th class="num">Engagé</th><th class="num">Réalisé</th><th>Situation</th><th></th></tr></thead><tbody>'+rows.map(x=>'<tr '+(x.id?'class="clickable" data-action="center:'+esc(x.id)+'" tabindex="0"':'')+'><td><span class="center-name">'+esc(x.label)+'</span><div class="center-code">'+esc(x.description||x.code)+(x.archived_at?' · Archivé':'')+'</div></td><td class="num">'+money(budget(x.budgetSummary))+'</td><td class="num">'+money(committed(x.commitmentSummary))+'</td><td class="num">'+money(actual(x))+'</td><td>'+situation(x)+'</td><td>'+rowAction(x)+'</td></tr>').join('')+'</tbody></table></div><div class="panel-body" style="padding-top:13px"><small>Montants consolidés en EUR lorsqu’ils sont disponibles. Vert : constaté · Or : engagement ouvert. Les achats restent identifiés distinctement des charges d’exploitation.</small></div>')+(consolidated?panel('À qualifier · groupe','<div class="panel-body">'+line('Budget',budget(consolidated.unclassified?.budgetSummary))+line('Disponible',available(consolidated.unclassified))+'</div>'):'')}
      function centerDetail(){let c=center(),ps=centerPosts(c);return '<div class="breadcrumb"><button data-action="costs">Centres de coûts</button><span>›</span><span>'+esc(c.label)+'</span></div>'+
       head(esc(c.label),'','<div style="display:flex;gap:8px;flex-wrap:wrap">'+(writeRef(c)&&actions.renameReference?btn(pen+'Éditer','editcenter','action-edit'):'')+(writable(c,'budget')&&actions.reviseBudget&&ps.some(p=>!p.archived_at)?btn('Budget','budget','secondary'):'')+(centerLifecycle(c)?btn(bin+'Archiver','delcenter','action-delete'):'')+'</div>')+
       '<div class="kpis">'+kpi('Budget',money(budget(c.budgetSummary)))+kpi('Réalisé',money(actual(c)))+kpi('Disponible',money(available(c)),money(committed(c.commitmentSummary))+' engagé')+'</div>'+
       panel('Lignes du centre','<div class="table-wrap"><table><thead><tr><th>Poste</th><th>Nature</th><th class="num">Budget ligne</th><th class="num">Constaté</th><th></th></tr></thead><tbody>'+ps.map((p,i)=>'<tr><td><strong>'+esc(p.label)+'</strong>'+(p.archived_at?' '+chip('Archivée',''):'')+'</td><td>'+esc(({FIXED:'Fixe',VARIABLE:'Variable',MIXED:'Mixte'})[p.economic_nature]||'À qualifier')+' · '+esc(({DIRECT:'Directe',MUTUALIZED:'Mutualisée'})[p.allocation_perimeter]||'À qualifier')+'</td><td class="num">'+money(p.budget?v7Money(p.budget.native,p.budget.currency):null)+'</td><td class="num">'+money(p.sourceCostObservation?.observedAmountKmf!=null?observationMoney(model,p.sourceCostObservation.observedAmountKmf):actual(p))+'</td><td><div class="action-group">'+btn(pen+(writeRef(c)&&!p.archived_at?'Éditer':'Consulter'),'editline:'+i,'action-edit')+(lineLifecycle(c,p)?btn(bin+'Archiver','delline:'+i,'action-delete'):'')+'</div></td></tr>').join('')+'</tbody></table></div>',writeRef(c)&&actions.createPost&&families.some(f=>f.center_id===c.id)?btn('+ Ajouter une ligne','addline','secondary'):'')+
       (writeRef(c)&&actions.configureReference?panel('Responsable et référentiel','<div class="panel-body">'+esc(c.responsible_label||'Non renseigné')+' '+btn('Configurer','configure','link')+'</div>'):'')}
      function profit(){if(state.mode==='prep')return head('Rentabilité','Aucun résultat réel avant l’activité.')+'<section class="panel empty"><h2>Résultat non disponible</h2><p>Préparer le modèle économique sans fabriquer de ventes.</p><div style="margin-top:15px">'+btn('Consulter la politique','policy')+'</div></section>';return head('Rentabilité','Des ventes reconnues au résultat, sans double comptage.','<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">'+status()+(closable()?btn('Valider la clôture','evidence'):'')+'</div>')+
       '<div class="two">'+panel('Formation du résultat','<div class="panel-body">'+line('Ventes nettes reconnues',result('netSales'))+line('− Coûts variables',result('variableCost'))+line('Contribution variable',result('contribution'),'group')+line('− Charges fixes',result('structure'))+line('Résultat économique',result('result'),'total')+'<p class="muted" style="font-size:12px;margin-top:14px">Résultat sur les faits documentés ; validation selon l’autorité compétente.</p></div>')+
       panel('Couverture des charges fixes','<div class="panel-body"><div class="coverage-value">'+percent(pct)+'</div><div class="meter" style="margin:12px 0"><span class="done" style="width:'+Math.min(100,Math.max(0,Number(pct)||0))+'%"></span></div><small>'+(pct==null?'Non calculable':Number(pct)>=100?'Charges couvertes':'Charges restant à couvrir')+'</small></div>')+'</div>'+
       panel('Prévision des charges','<div class="panel-body">'+(posts.filter(p=>p.budget?.forecast&&!p.archived_at).map(p=>line(esc(p.label),v7Money(p.budget.forecast.amountNative,p.budget.forecast.currency)+' / mois')).join('')||'<p class="muted">Aucune prévision disponible.</p>')+'<small>Hypothèses saisies, distinctes des charges constatées.</small></div>')+
       panel('Évolution de la contribution','<div class="panel-body">'+line(esc(period),result('contribution'))+'<small>Série historique non fournie par la projection.</small></div>')+
       '<section class="panel"><div class="panel-head"><div><h2>Politique économique</h2><p class="muted">Contribution souhaitée, prix plancher et simulation.</p></div>'+btn('Examiner la politique','policy','secondary')+'</div></section>'}
      function activity(){const hub=model.scope==='GROUP'&&!!model.hubActivity,a=model.activity||{},s=a.shipments||[],o=a.purchaseTransportObservation||{};return head('Activité économique','Observer les coûts issus des opérations, par cohorte de réception.')+
       (hub||actions.loadLocalLots?'<div class="tabs">'+btn('Import & logistique','activitytab:all')+(hub?btn('Activité du Hub','activitytab:hub'):'')+(actions.loadLocalLots?btn('Approvisionnement local','activitytab:local'):'')+'</div>':'')+
       (hub&&state.tab==='hub'?panel('Activité du Hub','<div id="hub-activity" class="panel-body"></div>'):state.tab==='local'?panel('Lots d’approvisionnement local','<div id="local-lots" class="panel-body"></div>'):
       '<div class="kpis">'+kpi('Expéditions réceptionnées',esc(a.physicalClosedCount??'Non disponible'))+kpi('Poids documenté',a.measuredWeightSubtotalKg==null?'Non disponible':esc(a.measuredWeightSubtotalKg)+' kg')+kpi('Fret + douane',money(observationMoney(model,a.freightCustomsSubtotalKmf)))+'</div>'+
       panel('Expéditions de la période','<div class="table-wrap"><table><thead><tr><th>Expédition</th><th>Transport</th><th class="num">Poids</th><th class="num">Achats</th><th class="num">Fret / douane</th><th>État</th></tr></thead><tbody>'+s.map((v,i)=>'<tr class="clickable" tabindex="0" data-action="shipment:'+i+'"><td><strong>'+esc(v.reference)+'</strong></td><td>'+esc(({sea:'Maritime',air:'Aérien'})[v.rail]||'Non renseigné')+'</td><td class="num">'+(v.weightKg==null?'—':esc(v.weightKg)+' kg')+'</td><td class="num">'+money(observationMoney(model,v.purchaseKmf))+'</td><td class="num">'+money(observationMoney(model,v.freightCustomsKmf))+'</td><td>'+chip(v.financialStatus==='DOCUMENTED_CLOSED'?'Rapproché':'À rapprocher',v.financialStatus==='DOCUMENTED_CLOSED'?'green':'amber')+'</td></tr>').join('')+(s.length?'':'<tr><td colspan="6" class="muted">Aucune expédition réceptionnée sur cette période.</td></tr>')+'</tbody></table></div>')+
       panel('Observation du coût logistique','<div class="panel-body">'+line('Fret et douane / kg documenté',observationMoney(model,a.costPerKgKmf))+line('Coefficient achat + transport (partiel)',o.coefficient??'Non disponible')+'<p class="muted">Observation partielle, référentiel non tarifaire. Les expéditions reçues et les ventes remises appartiennent à deux cohortes distinctes.</p></div>'))}
      function assistantContent(){const n=next();return '<div class="assistant-head"><strong>✦ Assistant Komerce</strong><button class="close-x" data-action="assistant" aria-label="Masquer l’assistant">×</button></div><div class="assistant-body"><small>Accompagnement contextuel</small><h3>'+esc(n?.label||(journeyError?'Assistant indisponible':'Situation économique'))+'</h3><p>'+esc(n?.detail||'Le geste se fait dans l’écran métier.')+'</p><ol class="step-list">'+steps().map((x,i)=>'<li class="'+(x.status==='DONE'?'complete':x===n?'current':'')+'"><span class="step-dot">'+(x.status==='DONE'?'✓':i+1)+'</span>'+esc(x.label)+'</li>').join('')+'</ol>'+(n?btn('Me guider','guide'):btn('Comprendre le résultat','profit'))+'<small>L’assistant ne crée ni coût ni validation à lui seul.</small></div>'}
      function apply(){const add=(q,...c)=>host.querySelectorAll(q).forEach(e=>e.classList.add(...c));add('.page .panel,.page .hero','kmc-v6-panel');add('.page .kpis','kmc-v13-overview-kpis');add('.page .kpis > div','kmc-v13-kpi');add('.page table','kmc-data-table');add('.page .table-wrap','kmc-table-wrap');add('.page .line','kmc-v13-result-line');add('.page .line.total','is-total');add('.chip','kmc-cockpit-badge');add('.chip.green','is-observed');add('.chip.amber','is-warning');add('.chip.blue','is-direct');add('.btn:not(.secondary):not(.link):not(.action-detail):not(.action-edit):not(.action-delete)','kmc-cockpit-primary-action');add('.btn.secondary,.btn.action-detail,.btn.action-edit','kmc-cockpit-outline-action');add('.sheet-content input:not([type=checkbox]):not([type=radio]),.sheet-content select,.sheet-content textarea','kmc-filter-control');}
      function render(){$('#active-market').textContent=market==='Groupe'?'Périmètre groupe':'Marché '+market;$('#nav').innerHTML=navs.map(([k,label])=>'<button data-geste="eco.onglet.'+k+'" data-action="'+k+'" class="kmc-v13-nav-button" aria-pressed="'+(state.view===k)+'" '+(state.view===k?'aria-current="page"':'')+'>'+label+'</button>').join('');
       $('#page').innerHTML=({overview,costs,activity,profit,invoices:()=>head('Refacturation marchés','Factures internes entre le Hub et les marchés.')+panel('Factures et règlements','<div class="panel-body" id="invoices-live"></div>') }[state.view]||overview)();
       $('#mode-label').textContent=state.mode==='prep'?'Préparation':'Exploitation';$('#mode-label').disabled=true;$('#mode-label').hidden=state.mode!=='prep';$('#assistant-button').setAttribute('aria-expanded',String(state.assist));$('#assistant-button').textContent=state.assist?'✦ Masquer l’assistant':'✦ Assistant';$('#work').classList.toggle('with-assistant',state.assist);$('#assistant').hidden=!state.assist;if(state.assist)$('#assistant').innerHTML=assistantContent();
       if($('#hub-activity'))$('#hub-activity').append(createV13HubActivity(document,model));
       if($('#local-lots')&&actions.loadLocalLots&&actions.writeLocalLot)$('#local-lots').append(createLocalLotPanel(document,actions));
       if($('#invoices-live')&&actions.mountRefacturation){
         // Le relevé ne se monte que dans un hôte « kmc-workspace » : sans lui la carte restait vide.
         const target=$('#invoices-live'),board=el(document,'div','kmc-workspace');
         const show=async code=>{board.replaceChildren(el(document,'p','kmc-v7-coverage','Chargement du relevé…'));const page=el(document,'div','kmc-workspace');
           try{await actions.mountRefacturation(page,code,period);}catch(e){page.replaceChildren(el(document,'p','kmc-v7-coverage','Relevé indisponible : '+e.message));}
           if(!page.children.length)page.append(el(document,'p','kmc-v7-coverage','Aucun relevé accessible pour ce mois.'));page.querySelectorAll?.('details').forEach(d=>{d.open=true;});board.replaceChildren(page);};
         if(!model.marketCode){const choice=el(document,'div','kmc-actions');for(const code of actions.allowedMarkets||[]){const b=el(document,'button','btn secondary',String(code));b.addEventListener('click',()=>{void show(code);});choice.append(b);}target.append(choice);}
         target.append(board);if(model.marketCode)void show(model.marketCode);}

       apply();
      }
      function openSheet(title,context,content,kind){state.sheet=kind;$('#sheet-title').textContent=title;$('#sheet-context').textContent=context;$('#sheet-content').innerHTML=content;$('#sheet-back').classList.remove('is-wide');$('#sheet-back').classList.add('open');$('#sheet-back').setAttribute('aria-hidden','false');$('#sheet-content').scrollTop=0;setTimeout(()=>{const zone=$('#sheet-content');if(!zone.contains(document.activeElement))zone.querySelector('input,select,button')?.focus();},30)}
function closeSheet(){state.sheet=null;$('#sheet-back').classList.remove('open');$('#sheet-back').setAttribute('aria-hidden','true')}
let toastTimer;function toast(t){$('#toast').textContent=t;$('#toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.remove('show'),3000)}
function form(label,body,action){return '<form data-form="'+action+'">'+body+'<div class="form-actions">'+btn('Annuler','close','secondary','type="button"')+'<button class="btn" type="submit">'+label+'</button></div></form>'}
function field(name,label,value='',type='text',extra=''){return '<label>'+label+'<input type="'+type+'" name="'+name+'" value="'+esc(value)+'" required '+extra+'></label>'}

      function sheetNodes(title,context,nodes){openSheet(title,context,'','live');for(const n of nodes){if(!n)continue;const isDetails=n.tagName==='DETAILS';if(isDetails){n.open=true;const form=n.querySelector(':scope > form');if(form){$('#sheet-content').append(form);continue;}}$('#sheet-content').append(n);}apply();}
      function choose(title,context,list,build){openSheet(title,context,'<div id="choices" class="panel-body"></div>','live');const host=$('#choices');for(const x of list){const b=el(document,'button','btn secondary',x.label);b.type='button';b.addEventListener('click',()=>sheetNodes(title,context,build(x)));host.append(b);}apply();}
      function act(a){const [kind,arg]=a.split(':'),c=center(),ps=centerPosts(c),p=ps[Number(arg)];if(['overview','costs','activity','profit','invoices'].includes(a)){closeSheet();navigate(a);return;}
       switch(kind){
       case 'assistant':state.assist=!state.assist;render();break;
       case 'close':closeSheet();break;
       case 'center':if(centers.some(x=>x.id===arg)){closeSheet();navigate('costs',arg);}break;
       case 'activitytab':state.tab=arg;render();break;
       case 'newcenter':if(canCost(model,'reference')&&actions.configureReference)sheetNodes('Ajouter un centre','Référentiel du marché',[createV7ReferenceForm(document,model,null,'CENTER',actions)]);break;
       case 'editcenter':if(writeRef(c)&&actions.renameReference)sheetNodes('Éditer le centre',c.label,[createReferenceLabelForm(document,'CENTER',c,actions)]);break;
       case 'delcenter':if(centerLifecycle(c))sheetNodes('Archiver / transférer le centre',c.label,[createLifecycleForm(document,'CENTER',c,centers.filter(x=>x.id!==c.id&&x.manuallyConfigured===true&&!x.archived_at&&!keys.has(x.code)),actions)]);break;
       case 'budget':if(writable(c,'budget')&&actions.reviseBudget)choose('Réviser le budget',c.label,ps.filter(x=>!x.archived_at),x=>[createV7BudgetForm(document,model,x,actions)]);break;
       case 'addline':if(writeRef(c)&&actions.createPost)choose('Ajouter une ligne',c.label,families.filter(f=>f.center_id===c.id),f=>[createV7PostForm(document,model,f,resources.filter(x=>x.center_id===c.id),actions)]);break;
       case 'editline':if(!p)break;{let forms=[el(document,'p','muted','Constaté : '+actual(p)+' · historique conservé')];if(writeRef(c)&&!p.archived_at){if(actions.updatePost&&!p.budget&&!(p.commitments||[]).length&&!p.acceptsStructureActual)forms.push(createPostEditForm(document,model,p,resources.filter(x=>x.center_id===c.id),actions));else if(actions.renameReference)forms.push(createReferenceLabelForm(document,'POST',p,actions));}
        if(writable(c,'budget')&&!p.archived_at&&actions.reviseBudget)forms.push(createV7BudgetForm(document,model,p,actions));if(!c.archived_at&&!p.archived_at&&(canCost(model,'actual')||canCost(model,'commitment'))&&actions.openCommitment&&actions.moveCommitment)forms.push(createV7CommitmentForms(document,model,p,actions));sheetNodes('Éditer la ligne',p.label,forms);}break;
       case 'delline':if(p&&lineLifecycle(c,p))sheetNodes('Archiver la ligne',p.label,[createLifecycleForm(document,'POST',p,[],actions)]);break;
       case 'configure':if(c&&writeRef(c)&&actions.configureReference)sheetNodes('Référentiel du centre',c.label,['FAMILY','RESOURCE','RESPONSIBLE'].map(k=>createV7ReferenceForm(document,model,c,k,actions)));else{closeSheet();navigate('costs');}break;
       case 'initialize':if(canCost(model,'reference')&&actions.initializeReferences){const b=el(document,'button','btn','Initialiser les centres, familles et postes');b.addEventListener('click',async()=>{b.disabled=true;try{await actions.initializeReferences();}catch(e){toast(e.message);}finally{b.disabled=false;}});sheetNodes('Référentiel économique','Centres',[b]);}break;
       case 'evidence':if(model.profitability){sheetNodes('Preuves et clôture',period,[createV6Profitability(document,model,actions)]);$('#sheet-back').classList.add('is-wide');}break;
       case 'localoffer':if(actions.loadLocalOffer){sheetNodes('Offre locale',market,[createLocalOfferPanel(document,actions)]);$('#sheet-back').classList.add('is-wide');}break;
       case 'observed':if(actions.loadObservedCost)sheetNodes('Prix de revient observés',market,[createObservedCostPanel(document,actions.loadObservedCost)]);break;
       case 'prices':{const root=doc.getElementById('market-autonomy-root');if(root){root.dataset.v44Open='1';root.scrollIntoView?.({block:'start'});}}break;
       case 'settings':openSheet('Règles & paramètres','Référentiel commun','<div class="panel table-wrap"><table class="settings-table"><tbody><tr><td>Coût direct</td><td>Rattachement à la source</td></tr><tr><td>Coût mutualisé</td><td>Clé causale documentée</td></tr><tr><td>Coût fixe</td><td>Période économique</td></tr><tr><td>Ventes reconnues</td><td>Remise attestée au client</td></tr><tr><td>Expéditions</td><td>Réception attestée</td></tr><tr><td>Inconnues</td><td>Jamais assimilées à zéro</td></tr></tbody></table></div>','settings');apply();break;
       case 'policy':{const nodes=[];if(actions.mountDecisionReview)nodes.push(createDecisionReview(document,actions));if(actions.loadEcoJourney)nodes.push(createEcoJourney(document,actions,key=>{closeSheet();navigate(key==='centers'?'costs':key);},model));if(!nodes.length)nodes.push(el(document,'p','muted','Politique non disponible pour ce périmètre.'));sheetNodes('Politique économique',market,nodes);}break;
       case 'guide':{const n=next();if(!n)break;const key=n.tab==='centers'?'costs':n.tab||'overview';closeSheet();navigate(key);if(key==='costs'&&!centers.length&&actions.initializeReferences)act('initialize');else if(n.id==='ECO.02'&&centers.length){const target=centers.find(x=>!x.responsible_user_id&&x.id);if(target){navigate('costs',target.id);act('configure');}}else if(key==='overview')act('policy');}break;
       case 'shipment':{const s=model.activity?.shipments?.[Number(arg)];if(s){openSheet(s.reference,'Observation par réception attestée','<div class="panel" style="padding:15px">'+line('Achats documentés',observationMoney(model,s.purchaseKmf))+line('Fret + douane',observationMoney(model,s.freightCustomsKmf))+'</div><p class="notice">La correction d’une facture se fait dans sa source métier.</p>','shipment');apply();}}break;
       }}
      host.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;if(b.closest('form')&&b.getAttribute('type')==='submit')return;e.preventDefault();act(b.dataset.action);});
      host.addEventListener('keydown',e=>{if(e.key==='Escape')closeSheet();if(e.target.matches('tr[data-action]')&&['Enter',' '].includes(e.key)){e.preventDefault();act(e.target.dataset.action);}});
      $('#sheet-back').addEventListener('click',e=>{if(e.target===$('#sheet-back'))closeSheet();});
      const pp=$('#period');pp.replaceChildren();const now=new Date();for(let i=0;i<12;i++){const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-i,1)),v=d.toISOString().slice(0,10),o=el(document,'option','',new Intl.DateTimeFormat('fr-FR',{month:'long',year:'numeric',timeZone:'UTC'}).format(d));o.value=v;pp.append(o);}if(![...pp.options].some(o=>o.value===period)){const o=el(document,'option','',period);o.value=period;pp.append(o);}pp.value=period;pp.addEventListener('change',()=>onPeriod(pp.value));
      const secondary=host.querySelector('.kmc-eco-secondary-buttons');secondary.prepend((()=>{const b=el(document,'button','kmc-v13-nav-button','Activité');b.dataset.action='activity';return b;})());if(actions.mountRefacturation&&(model.marketCode||actions.allowedMarkets?.length)){const b=el(document,'button','kmc-v13-nav-button','Refacturation');b.dataset.action='invoices';secondary.prepend(b);}
      for(const [label,key,enabled] of [['Preuves et clôture','evidence',model.profitability],['Offre locale','localoffer',actions.loadLocalOffer],['Prix de revient','observed',actions.loadObservedCost],['Prix des produits','prices',doc.getElementById('market-autonomy-root')]])if(enabled){const b=el(document,'button','kmc-v13-nav-button',label);b.dataset.action=key;secondary.append(b);}
      if(canCost(model,'reference')&&actions.initializeReferences){const b=el(document,'button','kmc-v13-nav-button','Configurer les centres');b.dataset.action='initialize';secondary.append(b);}
      if(actions.loadEcoJourney)Promise.resolve().then(actions.loadEcoJourney).then(j=>{journey=j;if(host.isConnected)render();}).catch(()=>{journeyError=true;if(host.isConnected)render();});
      try{render();}catch(e){const page=$('#page');if(page)page.textContent='Atelier V12d indisponible : '+e.message;throw e;}
    return host;
  }

  function createV7V6Session(doc, workspace, options, initialPeriod) {
    const host=el(doc,'section','kmc-v7v6-session');
    const status=el(doc,'p','kmc-v7-coverage');
    status.setAttribute('role','status');
    const content=el(doc,'div','kmc-v7v6-session-content');
    host.append(status,content);
    let generation=0, active=['invoices','activity'].includes(options.initialTab)?options.initialTab:'overview', disposed=false, currentModel=null;
    const context={...options,requestedMarket:options.requestedMarket||null};
    const centerState={centerId:null,familyId:null,postId:null};
    const showHubActivity=options.initialHubActivity===true;
    const mockMemory={view:active==='centers'?'costs':active,center:null,tab:showHubActivity?'hub':'all',assist:false};
    const assistState={selected:null,focusForm:false,market:options.requestedMarket||''};
    async function refresh(periodStart=initialPeriod){
      if(disposed)return false;
      const request=++generation;
      currentModel=null;
      content.replaceChildren();
      status.textContent='Chargement de la période '+periodStart+'…';
      host.setAttribute('aria-busy','true');
      try{
        const model=await fetchV7V6Model(workspace,context,periodStart);
        if(disposed||request!==generation)return false;
        currentModel=model;
        const mutate=async(action,path,body)=>{
          if(disposed||request!==generation||currentModel!==model||!canCost(model,action))throw new Error('Périmètre économique obsolète.');
          const endpoint=workspace.endpointFor({requestedMarket:context.requestedMarket});
          const result=await workspace.jsonRequest(context.fetch,endpoint+'/cost-centers'+path,{method:'POST',body});
          if(!disposed&&request===generation){
            const refreshed=await refresh(model.periodStart);
            if(refreshed)status.textContent='Opération enregistrée.';
          }
          return result;
        };
        const actions={centerState,assist:true,assistState,
          ...(context.requestedMarket && typeof workspace.mountDecisionReview==='function' ? {
            mountDecisionReview:root=>workspace.mountDecisionReview({...context,root,document:doc,
              isCurrent:()=>!disposed&&request===generation&&currentModel===model&&root.isConnected===true})
          }:{}),
          ...(context.requestedMarket?{loadEcoJourney:()=>workspace.jsonRequest(context.fetch,workspace.endpointFor({requestedMarket:context.requestedMarket})+'/eco-journey'),
            recordEcoValidation:body=>workspace.jsonRequest(context.fetch,workspace.endpointFor({requestedMarket:context.requestedMarket})+'/eco-validations',{method:'POST',body})}:{}),
          ...(context.requestedMarket&&options.user&&['admin','market_operator'].includes(options.user.role)?{
            loadLocalOffer:()=>workspace.jsonRequest(context.fetch,'/api/markets/'+encodeURIComponent(context.requestedMarket)+'/local-stock'),
            searchLocalProducts:term=>workspace.jsonRequest(context.fetch,'/api/markets/'+encodeURIComponent(context.requestedMarket)+'/local-stock/products?search='+encodeURIComponent(term)),
            declareLocalReceipt:(body,key)=>workspace.jsonRequest(context.fetch,'/api/markets/'+encodeURIComponent(context.requestedMarket)+'/local-stock/receipts',{method:'POST',body,headers:{'Idempotency-Key':key}}),
            loadLocalPhysicalOffers:()=>Promise.all([
              workspace.jsonRequest(context.fetch,'/api/market-delegation/markets/'+encodeURIComponent(context.requestedMarket)+'/local-offer/physical-offers'),
              workspace.jsonRequest(context.fetch,'/api/market-delegation/markets/'+encodeURIComponent(context.requestedMarket)+'/network/providers')
            ]).then(([a,b])=>({offers:a.physical_offers||[],providers:b.providers||[]})),
            createLocalPhysicalOffer:(body,key)=>workspace.jsonRequest(context.fetch,'/api/market-delegation/markets/'+encodeURIComponent(context.requestedMarket)+'/local-offer/physical-offers',{method:'POST',body,headers:{'Idempotency-Key':key}}),
            setLocalExposure:(productId,exposure)=>workspace.jsonRequest(context.fetch,'/api/markets/'+encodeURIComponent(context.requestedMarket)+'/local-stock/'+encodeURIComponent(productId)+'/exposure',{method:'PUT',body:{commercial_exposure:exposure}})
          }:{}),
          allowedMarkets:options.user?.role==='admin'?(options.adminContext?.access?.allowedMarkets||[]):[],
          mountRefacturation:options.mountRefacturation,

          loadObservedCost: context.requestedMarket ? () => workspace.jsonRequest(context.fetch,
            '/api/admin/costing/products/margin-steering?market_code='+encodeURIComponent(context.requestedMarket)+'&since_days=90') : null,
          ...(context.requestedMarket && options.user?.role==='admin' ? {
            loadLocalLots:()=>workspace.jsonRequest(context.fetch,'/api/admin/costing/local-stock/receipt-lots?market_code='+encodeURIComponent(context.requestedMarket),{method:'GET'}),
            writeLocalLot:(id,action,body)=>action==='close'
              ? workspace.jsonRequest(context.fetch,'/api/admin/costing/local-stock/receipt-lots/close',{method:'POST',body:{...body,receipt_id:id,market_code:context.requestedMarket}})
              : workspace.jsonRequest(context.fetch,'/api/admin/costing/local-stock/receipt-lots/link',{method:'POST',body:{...body,receipt_id:id,market_code:context.requestedMarket}})
          }:{}),
          closePeriod:body=>mutate('closePeriod','/close-period',body),
          reviseBudget:(id,body)=>mutate('budget','/posts/'+encodeURIComponent(id)+'/budget-revisions',body),
          openCommitment:(id,body)=>mutate('commitment','/posts/'+encodeURIComponent(id)+'/commitments',body),
          recordActual:(id,body)=>mutate('actual','/posts/'+encodeURIComponent(id)+'/actuals',body),
          createPost:(id,body)=>mutate('reference','/families/'+encodeURIComponent(id)+'/posts',body),
          updatePost:(id,body)=>mutate('reference','/posts/'+encodeURIComponent(id)+'/reference',body),
          initializeReferences:()=>mutate('reference','/initialize',{}),
          configureReference:body=>mutate('reference','/references',body),
          renameReference:body=>mutate('reference','/reference-labels',body),
          changeLifecycle:body=>mutate('reference','/reference-lifecycle',body),
          moveCommitment:(id,body)=>mutate(body.kind==='CONSUME_STRUCTURE'?'consume':'commitment','/commitments/'+encodeURIComponent(id)+'/movements',body)
        };
        content.append(mountV12dMock(doc,model,actions,mockMemory,value=>{options.onPeriodChange?.(value);return refresh(value);}));
        status.textContent='';
        return true;
      }catch(error){
        if(disposed||request!==generation)return false;
        content.replaceChildren();
        status.textContent='Données économiques indisponibles pour cette période.';
        return false;
      }finally{
        if(!disposed&&request===generation)host.setAttribute('aria-busy','false');
      }
    }
    function dispose(){
      disposed=true;generation++;currentModel=null;
      content.replaceChildren();
      status.textContent='';
      host.setAttribute('aria-busy','false');
    }
    return {element:host,refresh,dispose,get model(){return currentModel;}};
  }

  function finite(value) {
    if (value == null || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function formatNumber(value, digits = 0) {
    const number = finite(value);
    if (number == null) return '—';
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits }).format(number);
  }

  function formatKmf(value) {
    return finite(value) == null ? '—' : `${formatNumber(value)} KMF`;
  }

  function formatMoney(value, currency) {
    return finite(value) == null ? '—' : `${formatNumber(value, 2)} ${currency || ''}`.trim();
  }

  function formatDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' }).format(date);
  }

  function economicNature(component = {}) {
    if (component.economic_nature) return component.economic_nature;
    if (component.family === 'landed_relay') return 'variable';
    if (component.family === 'business' && component.category === 'fixed_overhead') return 'fixed';
    if (component.family === 'business') return 'variable';
    return null;
  }

  function allocationPerimeter(component = {}) {
    return component.allocation_perimeter || 'direct';
  }

  function allocationLabel(method) {
    return ({
      none: '—', per_order: 'Commande', per_item: 'Article', by_value: 'Valeur',
      by_weight: 'Poids', by_volume: 'Volume', by_taxable_weight: 'Poids taxable',
      by_quantity: 'Quantité', by_category_risk: 'Risque catégorie', manual: 'Manuelle',
    })[method] || String(method || '—').replaceAll('_', ' ');
  }

  function unitLabel(unit) {
    return ({
      kmf: 'KMF', pct: '%', kmf_per_kg: 'KMF/kg', kmf_per_m3: 'KMF/m³',
      kmf_per_order: 'KMF/commande', kmf_per_parcel: 'KMF/colis', kmf_per_shipment: 'KMF/expédition',
      eur: 'EUR', usd: 'USD', aed: 'AED',
    })[unit] || unit || '';
  }

  function componentValue(component, useGlobal = false) {
    const value = useGlobal ? component.base_default_value : component.default_value;
    return finite(value) == null ? '—' : `${formatNumber(value, 2)} ${unitLabel(component.unit)}`.trim();
  }

  function categoryLabel(category) {
    return String(category || 'Autres').replaceAll('_', ' ').replace(/^./, char => char.toUpperCase());
  }

  function marketFlagEmoji(code) {
    const normalized = String(code || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized)) return '';
    const base = 0x1f1e6;
    return String.fromCodePoint(...[...normalized].map(letter => base + letter.charCodeAt(0) - 65));
  }

  function classifyComponents(components = []) {
    const active = components.filter(component => component.is_active !== false && !component.is_exceptional && component.family !== 'exceptional');
    return {
      variable: active.filter(component => economicNature(component) === 'variable'),
      fixedDirect: active.filter(component => economicNature(component) === 'fixed' && allocationPerimeter(component) === 'direct'),
      fixedMutualized: active.filter(component => economicNature(component) === 'fixed' && allocationPerimeter(component) === 'mutualized'),
      exceptional: components.filter(component => component.is_exceptional || component.family === 'exceptional'),
    };
  }

  function badge(doc, text, tone = '') {
    return el(doc, 'span', `kmc-cockpit-badge${tone ? ` is-${tone}` : ''}`, text);
  }

  function tableCell(doc, value, className = '') {
    return el(doc, 'div', `kmc-cockpit-cell${className ? ` ${className}` : ''}`, value);
  }

  function costCardHeader(doc, icon, title, subtitle, actionText, actionKey, disabledHint) {
    const head = el(doc, 'div', 'kmc-cockpit-cost-head');
    const identity = el(doc, 'div', 'kmc-cockpit-cost-identity');
    identity.appendChild(el(doc, 'span', 'kmc-cockpit-cost-icon', icon));
    const copy = el(doc, 'div', '');
    copy.appendChild(el(doc, 'strong', '', title));
    copy.appendChild(el(doc, 'small', '', subtitle));
    identity.appendChild(copy);
    head.appendChild(identity);
    if (actionText) {
      const action = el(doc, 'button', 'kmc-cockpit-outline-action', actionText);
      action.type = 'button';
      action.dataset.openCostDetail = actionKey;
      head.appendChild(action);
    }
    return head;
  }

  function variableMarketShare(component) {
    if (allocationPerimeter(component) !== 'mutualized') return '—';
    const explicit = finite(component.market_share_kmf ?? component.market_quote_kmf ?? component.effective_market_share_kmf);
    return explicit == null ? componentValue(component) : formatKmf(explicit);
  }

  // Preview cards intentionally reuse server-sourced figures; no totals from
  // mixed units and no implicit fallback to 0 for missing values.
  function economicPreview(doc, items, footer) {
    const preview = el(doc, 'div', 'kmc-economic-family-preview');
    preview.dataset.costFamilyPreview = '';
    const list = el(doc, 'div', 'kmc-economic-family-preview-list');
    items.forEach(item => {
      const row = el(doc, 'div', 'kmc-economic-family-preview-row');
      const label = el(doc, 'span', 'kmc-economic-family-preview-label', item.label);
      const value = el(doc, 'strong', 'kmc-economic-family-preview-value', item.value);
      row.appendChild(label);
      row.appendChild(value);
      if (item.note || item.descriptionChargeId) {
        const note = el(doc, 'small', 'kmc-economic-family-preview-note', item.note || 'Description à compléter');
        if (item.descriptionChargeId) {
          const editNote = el(doc,'button','kmc-inline-cost-note-action','Modifier libellé et description');
          editNote.type='button';
          editNote.dataset.editFixedDescription = String(item.descriptionChargeId);
          note.appendChild(editNote);
        }
        row.appendChild(note);
      }
      if (item.editKey) {
        row.dataset.inlineCostRow = item.editKey;
        const edit = el(doc, 'button', 'kmc-inline-cost-action', 'Modifier');
        edit.type = 'button';
        edit.dataset.editInlineCost = item.editKey;
        edit.setAttribute('aria-label', `Modifier ${item.label}, valeur actuelle ${item.value}`);
        row.appendChild(edit);
      } else if (item.chargeId) {
        row.dataset.inlineStructureRow = String(item.chargeId);
        const edit = el(doc, 'button', 'kmc-inline-cost-action', 'Modifier');
        edit.type = 'button';
        edit.dataset.editStructureCharge = String(item.chargeId);
        edit.dataset.structureScope = item.structureScope || 'fixed-direct';
        edit.setAttribute('aria-label', `Modifier ${item.label} (période et justificatif obligatoires)`);
        row.appendChild(edit);
      }
      if (item.readOnly) {
        const status = el(doc, 'span', 'kmc-inline-cost-readonly', 'Lecture seule');
        status.title = item.readOnlyHint || 'Modification non autorisée sur ce périmètre.';
        status.setAttribute('aria-label', status.title);
        row.appendChild(status);
      }
      list.appendChild(row);
    });
    if (!items.length) list.appendChild(el(doc, 'p', 'kmc-economic-family-preview-empty', 'Données de période indisponibles.'));
    preview.appendChild(list);
    if (footer) preview.appendChild(el(doc, 'div', 'kmc-economic-family-preview-footer', footer));
    return preview;
  }

  function variableCostCard(doc, components, canManage) {
    const card = el(doc, 'section', 'kmc-cockpit-cost-card is-variable');
    card.dataset.costSummary = 'variable';
    card.appendChild(costCardHeader(doc, '🛒', 'Coûts variables', 'Valeur actuelle et modification directe de chaque poste.'));

    const previewItems = [
      { label: 'Achat fournisseur', value: 'Par produit', readOnly: true,
        readOnlyHint: 'Coût propre à chaque produit : modification depuis la source ou le produit, sans montant global inventé.',
        note: 'Sans montant forfaitaire inventé' },
      ...components.map(component => ({
        label: component.label || component.key,
        value: componentValue(component),
        editKey: canManage && component.key ? component.key : null,
        readOnly: !canManage || !component.key,
        readOnlyHint: !canManage
          ? 'Les paramètres variables sont en lecture seule pour ce profil.'
          : 'Aucune clé de composante modifiable disponible.',
        note: component.inherited === false
          ? (component.base_default_value != null
            ? `Paramètre marché · Base globale : ${componentValue(component, true)} (lecture seule)`
            : 'Paramètre marché')
          : component.inherited === true
            ? (component.base_default_value != null
              ? `Base globale héritée · Base globale : ${componentValue(component, true)} (lecture seule)`
              : 'Base globale héritée')
            : 'Origine à confirmer',
      })),
    ];
    card.appendChild(economicPreview(doc, previewItems, 'Coût variable complet calculé sur chaque produit'));
    const table = el(doc, 'div', 'kmc-cockpit-cost-table is-variable');
    ['Élément', 'Nature', 'Périmètre', 'Clé d’allocation', 'Valeur', 'Provenance', 'Quote-part marché'].forEach(label => table.appendChild(tableCell(doc, label, 'is-head')));

    // Le mock rappelle explicitement que l'achat fournisseur est un coût
    // variable direct. Sa valeur reste produit-spécifique : aucune moyenne
    // portefeuille n'est inventée ici.
    table.appendChild(tableCell(doc, 'Achat fournisseur'));
    const purchaseNature = tableCell(doc, '', 'is-badge-cell');
    purchaseNature.appendChild(badge(doc, 'Variable', 'variable'));
    table.appendChild(purchaseNature);
    const purchasePerimeter = tableCell(doc, '', 'is-badge-cell');
    purchasePerimeter.appendChild(badge(doc, 'Direct', 'direct'));
    table.appendChild(purchasePerimeter);
    table.appendChild(tableCell(doc, '—', 'is-derived'));
    table.appendChild(tableCell(doc, 'Par produit', 'is-derived'));
    table.appendChild(tableCell(doc, '—', 'is-derived'));
    table.appendChild(tableCell(doc, '—', 'is-derived'));

    components.forEach(component => {
      const perimeter = allocationPerimeter(component);
      table.appendChild(tableCell(doc, component.label || component.key));
      const natureCell = tableCell(doc, '', 'is-badge-cell');
      natureCell.appendChild(badge(doc, 'Variable', 'variable'));
      table.appendChild(natureCell);
      const perimeterCell = tableCell(doc, '', 'is-badge-cell');
      perimeterCell.appendChild(badge(doc, perimeter === 'mutualized' ? 'Mutualisé' : 'Direct', perimeter === 'mutualized' ? 'mutualized' : 'direct'));
      table.appendChild(perimeterCell);
      table.appendChild(tableCell(doc, allocationLabel(component.allocation_method), 'is-derived'));
      table.appendChild(tableCell(doc, componentValue(component), 'is-derived'));
      const provenance = component.inherited === false ? 'Surcharge pays' : component.inherited === true ? 'Global hérité' : '—';
      // L4/Q6 : un frais de paiement hérité du global n'est pas réputé applicable au marché tant que sa configuration n'est pas vérifiée.
      const paymentNotVerified = component.inherited === true && component.category === 'payment';
      const origin = tableCell(doc, paymentNotVerified ? `${provenance} · Applicabilité non vérifiée pour ce marché` : provenance, 'is-derived');
      if (component.base_default_value != null) origin.appendChild(el(doc, 'small', 'kmc-economic-global-value', `Base globale : ${componentValue(component, true)} · lecture seule`));
      table.appendChild(origin);
      table.appendChild(tableCell(doc, variableMarketShare(component), 'is-derived'));
    });

    const totalRow = el(doc, 'div', 'kmc-cockpit-cost-total-row');
    totalRow.appendChild(tableCell(doc, 'Coût variable complet (ex. moyen)', 'is-total-label'));
    // Une somme de composantes hétérogènes (% / commande / poids / valeur)
    // serait économiquement fausse. Le total exact reste calculé par SKU dans
    // le portefeuille, comme dans le mock.
    totalRow.appendChild(tableCell(doc, 'Calculé par produit', 'is-total-value is-textual'));
    table.appendChild(totalRow);
    // No second detail table: the compact list is the sole view.
    return card;
  }

  function fixedDirectCard(doc, structure, canManage) {
    const card = el(doc, 'section', 'kmc-cockpit-cost-card is-fixed-direct');
    card.dataset.costSummary = 'fixed-direct';
    card.appendChild(costCardHeader(doc, '🏠', 'Charges fixes directes', 'Ajustements tracés par période et justificatif.'));
    const table = el(doc, 'div', 'kmc-cockpit-cost-table is-fixed-direct');
    table.appendChild(tableCell(doc, 'Élément', 'is-head'));
    table.appendChild(tableCell(doc, 'Montant / mois', 'is-head'));
    const rows = Array.isArray(structure?.evidence)
      ? structure.evidence.filter(item => item.scope_kind === 'MARKET_DIRECT')
      : [];
    const directValid = rows.length > 0 && rows.every(item => finite(item.recognized_amount_kmf) != null);
    const directTotal = directValid ? rows.reduce((sum, item) => sum + Number(item.recognized_amount_kmf), 0) : null;
    const directPreview = rows.map(item => ({
      label: item.charge_name || item.charge_family || 'Charge structurelle',
      value: formatKmf(item.recognized_amount_kmf),
      chargeId: canManage ? item.charge_id : null,
      structureScope: 'fixed-direct',
      note: item.charge_description || null,
      descriptionChargeId: canManage && item.reference_is_market_owned ? item.charge_id : null,
      readOnly: !canManage || !item.charge_id,
      readOnlyHint: !canManage
        ? 'L’enregistrement des charges de période nécessite la permission structure.event.record.'
        : 'Référence de charge manquante : aucun événement ne peut être enregistré.',
    }));
    card.appendChild(economicPreview(doc, directPreview,
      directValid ? `Total direct : ${formatKmf(directTotal)}` : 'Total à confirmer pour la période'));
    if (canManage) {
      const add = el(doc,'button','kmc-inline-add-fixed','+ Ajouter une charge fixe');
      add.type='button'; add.dataset.addFixedDirect='';
      card.appendChild(add);
    }
    rows.forEach(item => {
      table.appendChild(tableCell(doc, item.charge_name || item.charge_family || 'Charge structurelle'));
      table.appendChild(tableCell(doc, formatKmf(item.recognized_amount_kmf), 'is-derived is-number'));
    });
    if (!rows.length) table.appendChild(el(doc, 'div', 'kmc-cockpit-empty-row', 'Donnée de période indisponible.'));
    else {
      const totalDirect = rows.reduce((sum, item) => sum + (Number(item.recognized_amount_kmf) || 0), 0);
      const totalRow = el(doc, 'div', 'kmc-cockpit-cost-total-row');
      totalRow.appendChild(tableCell(doc, 'Total fixes directes', 'is-total-label'));
      totalRow.appendChild(tableCell(doc, formatKmf(totalDirect), 'is-total-value'));
      table.appendChild(totalRow);
    }
    // No second detail table: the compact list is the sole view.
    return card;
  }

  function fixedMutualizedCard(doc, structure, marketLabel, canManageGroup = false) {
    const card = el(doc, 'section', `kmc-cockpit-cost-card is-fixed-mutualized${canManageGroup ? '' : ' is-readonly'}`);
    card.dataset.costSummary = 'fixed-mutualized';
    card.dataset.readOnly = String(!canManageGroup);
    card.setAttribute('aria-label', canManageGroup
      ? 'Charges fixes mutualisées · modification globale autorisée avec justificatif'
      : 'Charges fixes mutualisées · lecture seule sur ce marché');
    card.appendChild(costCardHeader(doc, '🔗', 'Charges fixes mutualisées', 'Charges fixes partagées entre marchés.'));
    const table = el(doc, 'div', 'kmc-cockpit-cost-table is-fixed-mutualized');
    ['Élément', 'Coût global', 'Clé d’allocation', '%', `Quote-part ${marketLabel}`].forEach(label => table.appendChild(tableCell(doc, label, 'is-head')));
    const charges = Array.isArray(structure?.allocation?.charges) ? structure.allocation.charges : [];
    const mutualValid = charges.length > 0 && charges.every(charge => finite(charge.market_share_kmf) != null);
    const mutualTotal = mutualValid ? charges.reduce((sum, charge) => sum + Number(charge.market_share_kmf), 0) : null;
    const mutualPreview = charges.map(charge => ({
      label: charge.charge_name || charge.charge_family || 'Charge mutualisée',
      value: formatKmf(charge.market_share_kmf),
      chargeId: canManageGroup ? charge.charge_id : null,
      structureScope: 'fixed-mutualized',
      readOnly: !canManageGroup || !charge.charge_id,
      readOnlyHint: !canManageGroup
        ? 'La charge globale est gérée par un administrateur habilité ; la quote-part marché reste calculée.'
        : 'Référence de charge manquante : aucun événement ne peut être enregistré.',
      note: `Quote-part ${charge.market_allocation_ratio == null ? 'non précisée' : `${formatNumber(Number(charge.market_allocation_ratio) * 100)} %`} · ${charge.policy?.basis_kind || 'Politique à confirmer'}`,
    }));
    card.appendChild(economicPreview(doc, mutualPreview,
      mutualValid ? `Quote-part marché : ${formatKmf(mutualTotal)}` : 'Quote-part marché à confirmer'));
    charges.slice(0, 6).forEach(charge => {
      table.appendChild(tableCell(doc, charge.charge_name || charge.charge_family || 'Charge mutualisée'));
      table.appendChild(tableCell(doc, formatKmf(charge.group_pool_kmf), 'is-derived'));
      const policy = charge.policy;
      table.appendChild(tableCell(doc, policy ? (policy.basis_kind || '—') : 'Politique manquante', 'is-derived'));
      const ratioText = charge.market_allocation_ratio != null ? `${formatNumber(Number(charge.market_allocation_ratio) * 100)} %` : '—';
      table.appendChild(tableCell(doc, ratioText, 'is-derived'));
      const shareText = charge.market_share_kmf == null ? '—' : formatKmf(charge.market_share_kmf);
      table.appendChild(tableCell(doc, shareText, `is-derived ${charge.market_share_kmf == null ? '' : 'is-market-share'}`.trim()));
    });
    if (!charges.length) table.appendChild(el(doc, 'div', 'kmc-cockpit-empty-row', 'Donnée de période indisponible.'));
    if (charges.length) {
      const totalMut = charges.reduce((sum, c) => sum + (Number(c.market_share_kmf) || 0), 0);
      const totalRow = el(doc, 'div', 'kmc-cockpit-cost-total-row is-mutualized');
      totalRow.appendChild(tableCell(doc, 'Total fixes mutualisées (imputé au marché)', 'is-total-label'));
      totalRow.appendChild(tableCell(doc, formatKmf(totalMut), 'is-total-value'));
      table.appendChild(totalRow);
    }
    // No second detail table: the compact list is the sole view.
    return card;
  }

  function principleCard(doc, marketCode) {
    const card = el(doc, 'details', 'kmc-cockpit-principle kmc-economic-principles-detail');
    const head = el(doc, 'summary', 'kmc-cockpit-principle-head');
    head.appendChild(el(doc, 'span', 'kmc-cockpit-cost-icon', '💡'));
    head.appendChild(el(doc, 'strong', '', 'Voir les règles de répartition (détail)'));
    card.appendChild(head);
    const list = doc.createElement('ul');
    [
      'Le prix est borné par le marché.',
      'Les coûts variables déterminent l’espace de contribution.',
      'Les charges fixes sont couvertes collectivement par le portefeuille.',
      `Toute quote-part mutualisée est calculée par Market ID.`,
      'Les charges mutualisées peuvent aussi être variables (ex. fret, SAV).',
    ].forEach(text => {
      const item = doc.createElement('li');
      item.textContent = text;
      list.appendChild(item);
    });
    card.appendChild(list);
    // Pas de lien vers /admin/docs/pricing-doctrine : aucune route réelle ne le sert.
    // Garder la doctrine affichée dans cette carte plutôt qu'un cul-de-sac 404.
    return card;
  }

  const COST_FAMILIES = [
    ['variable', 'Coûts variables'],
    ['fixed-direct', 'Charges fixes directes'],
    ['fixed-mutualized', 'Charges fixes mutualisées'],
  ];

  // Une contribution par vente, une couverture collective par période.
  // Aucun pourcentage synthétique n'est construit à partir d'unités hétérogènes.
  function costReading(doc, decision) {
    const mix = decision?.coverage?.cost_mix;
    // No arithmetic from mixed units in the browser: the four shares must
    // arrive as a complete, reconciled, server-authored projection.
    const percentages = ['variable_pct', 'fixed_pct', 'direct_pct', 'mutualized_pct'];
    const ready = mix?.status === 'READY' && mix?.basis === 'RECONCILED_MARKET_PERIOD'
      && Boolean(mix.period?.from && mix.period?.to)
      && percentages.every(key => mix[key] !== null && mix[key] !== undefined
        && Number.isFinite(Number(mix[key])) && Number(mix[key]) >= 0 && Number(mix[key]) <= 100);
    const percent = value => `${formatNumber(value, 1)} %`;
    const section = el(doc, 'section', 'kmc-economic-reading');
    section.dataset.economicCostReading = '';
    section.setAttribute('aria-label', 'Comment lire les coûts et la contribution');
    const introduction = el(doc, 'div', 'kmc-economic-reading-heading');
    introduction.appendChild(el(doc, 'span', 'kmc-economic-reading-eyebrow', 'LOGIQUE ÉCONOMIQUE'));
    introduction.appendChild(el(doc, 'strong', '', 'Le produit contribue. Le portefeuille couvre.'));
    introduction.appendChild(el(doc, 'p', '', 'On mesure ce que chaque vente apporte, puis on compare les contributions réconciliées aux charges fixes de la même période.'));
    section.appendChild(introduction);
    const grid = el(doc, 'div', 'kmc-economic-reading-grid');
    [
      { icon: '↗', tone: 'variable', title: 'Contribution par vente', value: 'Prix − coûts variables (N1 + N2)', detail: 'Estimée avant vente ; réconciliée après achat, expédition, douane et livraison.' },
      { icon: '◈', tone: 'fixed', title: 'Structure à couvrir (N3)', value: 'Fixes directs + fixes mutualisés', detail: 'Charges de période couvertes collectivement, jamais une dette automatique par SKU.' },
      { icon: '%', tone: 'mix', title: 'Part des coûts totaux',
        value: ready ? `Variables ${percent(mix.variable_pct)} · Fixes ${percent(mix.fixed_pct)}` : 'Non encore calculable',
        detail: ready ? `Second axe — Directs ${percent(mix.direct_pct)} · Mutualisés ${percent(mix.mutualized_pct)}. Même période réconciliée.`
          : 'Les proportions exigent une même période, des unités compatibles et des données suffisamment réconciliées.' },
    ].forEach(item => {
      const card = el(doc, 'article', `kmc-economic-reading-item is-${item.tone}`);
      card.appendChild(el(doc, 'span', 'kmc-economic-reading-icon', item.icon));
      const copy = el(doc, 'div', 'kmc-economic-reading-copy');
      copy.appendChild(el(doc, 'span', 'kmc-economic-reading-label', item.title));
      copy.appendChild(el(doc, 'strong', 'kmc-economic-reading-value', item.value));
      copy.appendChild(el(doc, 'small', '', item.detail));
      if (item.tone === 'mix' && ready) {
        const track = el(doc, 'div', 'kmc-economic-reading-mix-track');
        track.setAttribute('role', 'img');
        track.setAttribute('aria-label', `Coûts variables ${percent(mix.variable_pct)}, charges fixes ${percent(mix.fixed_pct)}`);
        const variable = el(doc, 'span', 'kmc-economic-reading-mix-variable');
        variable.style.width = `${Number(mix.variable_pct)}%`;
        const fixed = el(doc, 'span', 'kmc-economic-reading-mix-fixed');
        fixed.style.width = `${Number(mix.fixed_pct)}%`;
        track.appendChild(variable);
        track.appendChild(fixed);
        copy.appendChild(track);
      }
      card.appendChild(copy);
      grid.appendChild(card);
    });
    section.appendChild(grid);
    section.appendChild(el(doc, 'p', 'kmc-economic-reading-foot', 'Variable ou fixe décrit la nature ; direct ou mutualisé décrit la répartition. Un même coût n’est compté qu’une fois.'));
    return section;
  }

  function createCostPilotage(doc, payload, marketCode, decision, user, activeFamily) {
    const groups = classifyComponents(Array.isArray(payload.cost_components) ? payload.cost_components : []);
    const structure = decision?.coverage?.structure || null;
    const marketLabel = payload.scope?.market_name || marketCode;
    const section = el(doc, 'section', 'kmc-cockpit-costs');
    section.dataset.atelierViews = 'costs';
    section.appendChild(el(doc, 'p', 'kmc-economic-cost-intro',
      `Coûts et paramètres · ${marketLabel}. Les valeurs héritées et les charges propres au marché sont indiquées séparément. Les montants conservent leur unité de calcul.`));
    const canEditVariables = payload.capabilities?.cost_overrides === true || payload.capabilities?.can_manage_costs === true;
    const canEditStructure = payload.capabilities?.can_manage_structure_events === true;
    const canManageGroup = payload.access?.role === 'global_admin'
      && user?.role === 'admin';
    const cards = [variableCostCard(doc, groups.variable, canEditVariables),
      fixedDirectCard(doc, structure, canEditStructure),
      fixedMutualizedCard(doc, structure, marketLabel, canManageGroup)];
    section.dataset.costLayout = 'columns';
    const centers = globalThis.KomercePricingWorkshopPresentation;
    if (centers && typeof centers.createCostCenters === 'function') {
      section.appendChild(centers.createCostCenters(doc, payload.cost_components || []));
    }
    section.appendChild(costReading(doc, decision));
    const families = el(doc, 'div', 'kmc-economic-family-grid');
    cards.forEach(card => families.appendChild(card));
    section.appendChild(families);
    section.appendChild(principleCard(doc, marketCode));
    return section;
  }

  function corridorAmount(point, currency) {
    if (!point) return '—';
    return formatMoney(point.observed_amount, point.currency || currency);
  }

  function selectedAmount(corridor) {
    const selected = corridor?.selected || {};
    if (selected.local_amount != null) return formatMoney(selected.local_amount, selected.local_currency || corridor?.market?.currency);
    // L4 : aucun repli sur price_kmf (un prix KMF n'est pas le prix décidé du marché).
    return 'Non décidé';
  }

  function createPortfolioShell(doc, payload) {
    const section = el(doc, 'section', 'kmc-cockpit-portfolio');
    section.dataset.cockpitPortfolio = '';
    const head = el(doc, 'div', 'kmc-cockpit-portfolio-head');
    head.appendChild(el(doc, 'h3', '', 'Portefeuille produits'));
    const headActions = el(doc, 'div', 'kmc-cockpit-portfolio-head-actions');
    const search = doc.createElement('input');
    search.type = 'search';
    search.placeholder = 'Rechercher un produit…';
    search.dataset.cockpitSearch = '';
    headActions.appendChild(search);
    head.appendChild(headActions);
    section.appendChild(head);

    const tabs = el(doc, 'div', 'kmc-cockpit-tabs');
    tabs.dataset.cockpitTabs = '';
    const products = Array.isArray(payload.simulation_products) ? payload.simulation_products : [];
    const counts = new Map();
    products.forEach(product => counts.set(product.category || 'Autres', (counts.get(product.category || 'Autres') || 0) + 1));
    [...counts.entries()].forEach(([category, count], index) => {
      const button = el(doc, 'button', `kmc-cockpit-tab${index === 0 ? ' is-active' : ''}`, `${categoryLabel(category)} (${count})`);
      button.type = 'button';
      button.dataset.cockpitCategory = category;
      tabs.appendChild(button);
    });
    section.appendChild(tabs);

    const table = el(doc, 'div', 'kmc-cockpit-portfolio-table');
    table.dataset.cockpitPortfolioTable = '';
    section.appendChild(table);
    const detail = el(doc, 'div', 'kmc-cockpit-product-detail');
    detail.dataset.cockpitProductDetail = '';
    detail.appendChild(el(doc, 'div', 'kmc-cockpit-loading', 'Sélectionnez un produit pour lire sa décision économique.'));
    section.appendChild(detail);
    section.__products = products;
    section.__corridors = new Map();
    section.__activeCategory = counts.size ? [...counts.keys()][0] : null;
    return section;
  }

  function portfolioHeader(doc) {
    const headers = [
      // L4 : l'unité est portée par chaque valeur (KMF moteur, devise du marché pour bornes et prix) : aucun en-tête n'en impose une.
      'SKU', 'Coût d\u2019achat', 'Coûts variables\nhors achat', 'Coût variable\ncomplet',
      'Borne marché\nBasse', 'Cible', 'Haute',
      'Prix retenu', 'Contribution\nunitaire', 'Qté vendue', 'Contribution totale', '',
    ];
    const row = el(doc, 'div', 'kmc-cockpit-product-row is-head');
    headers.forEach(label => row.appendChild(tableCell(doc, label)));
    return row;
  }

  function portfolioLoadingRow(doc, product) {
    const row = el(doc, 'div', 'kmc-cockpit-product-row is-loading');
    row.dataset.productRef = product.product_ref;
    row.appendChild(tableCell(doc, product.name || product.product_ref));
    for (let i = 0; i < 10; i += 1) row.appendChild(tableCell(doc, '…', 'is-derived'));
    row.appendChild(tableCell(doc, ''));
    return row;
  }

  function portfolioProductRow(doc, product, corridor) {
    const row = el(doc, 'div', 'kmc-cockpit-product-row');
    row.dataset.productRef = product.product_ref;
    const economics = corridor?.selected?.economics || {};
    const local = corridor?.corridor?.local || {};
    const currency = corridor?.market?.currency || 'KMF';
    row.appendChild(tableCell(doc, product.name || corridor?.product?.name || product.product_ref, 'is-product'));
    row.appendChild(tableCell(doc, formatKmf(corridor?.product?.purchase_cost_kmf), 'is-derived'));
    row.appendChild(tableCell(doc, formatKmf(economics.variable_cost_outside_purchase_kmf), 'is-derived'));
    row.appendChild(tableCell(doc, formatKmf(economics.variable_cost_complete_kmf), 'is-derived'));
    row.appendChild(tableCell(doc, corridorAmount(local.low, currency), 'is-derived'));
    row.appendChild(tableCell(doc, corridorAmount(local.target, currency), 'is-derived'));
    row.appendChild(tableCell(doc, corridorAmount(local.high, currency), 'is-derived'));
    const priceCell = tableCell(doc, '', 'is-price-decision');
    const priceButton = el(doc, 'button', 'kmc-cockpit-price-button', `${selectedAmount(corridor)}  \u25be`);
    priceButton.type = 'button';
    priceButton.dataset.cockpitSelectProduct = product.product_ref;
    priceCell.appendChild(priceButton);
    row.appendChild(priceCell);
    const contribution = finite(economics.contribution_unit_kmf);
    const tone = contribution == null ? '' : contribution < 0 ? ' is-negative' : contribution === 0 ? ' is-zero' : '';
    row.appendChild(tableCell(doc, formatKmf(economics.contribution_unit_kmf), `is-derived is-contribution${tone}`));
    const qtySold = finite(economics.quantity_sold) ?? finite(product.quantity_sold);
    row.appendChild(tableCell(doc, qtySold == null ? '\u2014' : formatNumber(qtySold), 'is-derived'));
    // L4 : la contribution totale du portefeuille est servie par le serveur (E5) ; aucun calcul côté navigateur.
    const contribTotal = finite(economics.contribution_total_kmf) != null ? formatKmf(economics.contribution_total_kmf) : '\u2014';
    row.appendChild(tableCell(doc, contribTotal, 'is-derived is-contribution'));
    const menu = el(doc, 'button', 'kmc-cockpit-row-menu', '\u22ef');
    menu.type = 'button';
    menu.dataset.cockpitRowMenu = product.product_ref;
    row.appendChild(tableCell(doc, ''));
    row.lastChild.appendChild(menu);
    return row;
  }

  async function fetchCorridor(workspace, options, productRef) {
    const endpoint = workspace.endpointFor({ requestedMarket: options.requestedMarket });
    return workspace.jsonRequest(options.fetch, `${endpoint}/corridor?product_ref=${encodeURIComponent(productRef)}`);
  }

  async function fetchDecision(workspace, options, period) {
    const endpoint = workspace.endpointFor({ requestedMarket: options.requestedMarket });
    const qs = period ? `?period=${encodeURIComponent(period)}` : '';
    return workspace.jsonRequest(options.fetch, `${endpoint}/decision${qs}`);
  }

  function detailMetric(doc, label, value, editable = false) {
    const row = el(doc, 'div', `kmc-cockpit-detail-metric${editable ? ' is-editable' : ' is-derived'}`);
    row.appendChild(el(doc, 'span', '', label));
    row.appendChild(el(doc, 'strong', '', value));
    return row;
  }

  function sensitivityCard(doc, corridor) {
    const card = el(doc, 'section', 'kmc-cockpit-detail-card is-sensitivity');
    card.appendChild(el(doc, 'h4', '', 'Sensibilité prix'));
    const local = corridor?.corridor?.local || {};
    const currency = corridor?.market?.currency || 'KMF';
    const selectedContrib = finite(corridor?.selected?.economics?.contribution_unit_kmf);
    const points = [
      ['Basse', local.low], ['Cible', local.target], ['Haute', local.high],
    ];

    const table = el(doc, 'div', 'kmc-cockpit-sensitivity-table');
    const headerRow = el(doc, 'div', 'is-head');
    headerRow.appendChild(el(doc, 'span', '', 'Prix de vente'));
    headerRow.appendChild(el(doc, 'span', '', 'Contribution unitaire'));
    headerRow.appendChild(el(doc, 'span', '', 'Écart vs. actuel'));
    table.appendChild(headerRow);

    points.forEach(([label, point]) => {
      const price = finite(point?.observed_amount);
      const contrib = finite(point?.economics?.contribution_unit_kmf);
      const row = el(doc, 'div', '');
      row.appendChild(el(doc, 'strong', '', price != null ? formatKmf(price) : '—'));
      row.appendChild(el(doc, 'strong', 'is-positive', contrib != null ? formatKmf(contrib) : '—'));
      let ecartText = '—';
      let ecartCls = '';
      if (contrib != null && selectedContrib != null) {
        const diff = contrib - selectedContrib;
        ecartText = (diff >= 0 ? '+' : '') + formatKmf(diff);
        ecartCls = diff >= 0 ? 'is-positive' : 'is-negative';
      }
      row.appendChild(el(doc, 'span', ecartCls, ecartText));
      table.appendChild(row);
    });
    card.appendChild(table);
    card.appendChild(el(doc, 'p', 'kmc-cockpit-detail-note', 'Le prix marché retenu est le levier de décision sur cette page. La contribution varie en fonction du prix.'));
    return card;
  }

  function marketDataCard(doc, corridor) {
    const card = el(doc, 'section', 'kmc-cockpit-detail-card is-market');
    const cardTitle = el(doc, 'h4', 'kmc-cockpit-detail-card-title');
    cardTitle.appendChild(el(doc, 'span', 'kmc-cockpit-detail-card-icon is-blue', '📊'));
    cardTitle.appendChild(el(doc, 'span', '', 'Données marché'));
    card.appendChild(cardTitle);
    const local = corridor?.corridor?.local || {};
    const global = corridor?.corridor?.global_reference || {};
    const currency = corridor?.market?.currency || 'KMF';
    const localHead = el(doc, 'div', 'kmc-cockpit-market-head');
    const localIdentity = el(doc, 'strong', 'kmc-cockpit-market-identity');
    const flag = marketFlagEmoji(corridor?.market?.code);
    localIdentity.textContent = `${flag ? `${flag} ` : ''}${corridor?.market?.name || corridor?.market?.code || 'Marché'} (observé)`;
    localHead.appendChild(localIdentity);
    localHead.appendChild(badge(doc, local.sample_count ? 'Observé' : 'À alimenter', local.sample_count ? 'observed' : 'warning'));
    card.appendChild(localHead);
    card.appendChild(detailMetric(doc, 'Prix moyen observé', corridorAmount(local.target, currency)));
    card.appendChild(detailMetric(doc, 'Nb. observations', formatNumber(local.sample_count)));
    card.appendChild(detailMetric(doc, 'Dernière mise à jour', formatDate(local.observations?.[0]?.observed_at)));
    const globalBlock = el(doc, 'div', 'kmc-cockpit-global-reference');
    const globalTitle = el(doc, 'strong', 'kmc-cockpit-global-reference-title');
    globalTitle.appendChild(el(doc, 'span', 'kmc-cockpit-detail-card-icon is-blue', '🌐'));
    globalTitle.appendChild(el(doc, 'span', '', 'Référence globale (informative)'));
    globalBlock.appendChild(globalTitle);
    globalBlock.appendChild(detailMetric(doc, 'Prix moyen global', corridorAmount(global.target, 'KMF')));
    globalBlock.appendChild(el(doc, 'small', '', 'Non utilisée comme vérité locale.'));
    card.appendChild(globalBlock);
    return card;
  }

  function productDecisionCard(doc, corridor, canManage) {
    const economics = corridor?.selected?.economics || {};
    const local = corridor?.corridor?.local || {};
    const currency = corridor?.market?.currency || 'KMF';
    const card = el(doc, 'section', 'kmc-cockpit-detail-card is-product-decision');
    card.appendChild(el(doc, 'h4', '', 'Détail d’un produit'));

    const body = el(doc, 'div', 'kmc-cockpit-product-detail-body');
    const identity = el(doc, 'div', 'kmc-cockpit-product-identity');
    const imageUrl = corridor?.product?.image_url || corridor?.product?.thumbnail_url;
    if (imageUrl) {
      const img = doc.createElement('img');
      img.className = 'kmc-cockpit-product-image';
      img.src = imageUrl;
      img.alt = corridor?.product?.name || '';
      img.loading = 'lazy';
      identity.appendChild(img);
    } else {
      identity.appendChild(el(doc, 'div', 'kmc-cockpit-product-image-placeholder', '📦'));
    }
    const identityCopy = el(doc, 'div', 'kmc-cockpit-product-identity-copy');
    identityCopy.appendChild(el(doc, 'strong', '', corridor?.product?.name || corridor?.product?.product_ref || 'Produit'));
    identityCopy.appendChild(el(doc, 'small', '', `SKU : ${corridor?.product?.product_ref || ''}`));
    identityCopy.appendChild(el(doc, 'small', '', `Catégorie : ${categoryLabel(corridor?.product?.category)}`));
    const viewLink = el(doc, 'a', 'kmc-cockpit-product-link', 'Voir la fiche complète ↗');
    viewLink.href = `/admin/products/${encodeURIComponent(corridor?.product?.product_ref || '')}`;
    viewLink.target = '_blank';
    identityCopy.appendChild(viewLink);
    identity.appendChild(identityCopy);
    body.appendChild(identity);

    const metrics = el(doc, 'div', 'kmc-cockpit-detail-metrics');
    metrics.appendChild(detailMetric(doc, 'Coût d’achat', formatKmf(corridor?.product?.purchase_cost_kmf)));
    metrics.appendChild(detailMetric(doc, 'Coûts variables hors achat', formatKmf(economics.variable_cost_outside_purchase_kmf)));
    metrics.appendChild(detailMetric(doc, 'Coût variable complet', formatKmf(economics.variable_cost_complete_kmf)));
    metrics.appendChild(detailMetric(doc, 'Borne marché basse', corridorAmount(local.low, currency)));
    metrics.appendChild(detailMetric(doc, 'Borne marché cible', corridorAmount(local.target, currency)));
    metrics.appendChild(detailMetric(doc, 'Borne marché haute', corridorAmount(local.high, currency)));

    const priceRow = el(doc, 'div', 'kmc-cockpit-detail-metric is-editable is-price-row');
    priceRow.appendChild(el(doc, 'span', '', 'Prix retenu'));
    if (canManage) {
      const form = doc.createElement('form');
      form.dataset.cockpitPriceForm = corridor?.product?.product_ref || '';
      form.className = 'kmc-cockpit-final-price-form kmc-eco-form is-inline';
      const input = doc.createElement('input');
      input.type = 'number';
      input.name = 'amount';
      input.min = '0.01';
      input.step = '0.01';
      input.required = true;
      input.value = corridor?.selected?.local_amount != null ? corridor.selected.local_amount : '';
      input.placeholder = `Prix ${currency}`;
      input.dataset.finalMarketPrice = '';
      input.dataset.originalValue = input.value;
      form.appendChild(input);
      priceRow.appendChild(form);
    } else {
      priceRow.appendChild(el(doc, 'strong', 'kmc-cockpit-readonly-price', selectedAmount(corridor)));
    }
    metrics.appendChild(priceRow);
    metrics.appendChild(detailMetric(doc, 'Contribution unitaire', formatKmf(economics.contribution_unit_kmf)));
    body.appendChild(metrics);
    card.appendChild(body);
    return card;
  }

  function renderProductDetail(doc, portfolio, corridor, canManage, reveal) {
    const detail = portfolio.querySelector('[data-cockpit-product-detail]');
    if (!detail) return;
    // Panneau secondaire : fermé par défaut, ouvert si l'opérateur l'a ouvert ou agit sur un produit.
    const previous = detail.querySelector('details.kmc-cockpit-secondary');
    const wasOpen = Boolean(reveal) || Boolean(previous && previous.open);
    detail.replaceChildren();
    const panel = el(doc, 'details', 'kmc-cockpit-secondary');
    panel.open = wasOpen;
    panel.appendChild(el(doc, 'summary', '', 'Détail produit, sensibilité et données de marché'));
    const grid = el(doc, 'div', 'kmc-cockpit-detail-grid');
    grid.appendChild(productDecisionCard(doc, corridor, canManage));
    grid.appendChild(sensitivityCard(doc, corridor));
    grid.appendChild(marketDataCard(doc, corridor));
    panel.appendChild(grid);
    detail.appendChild(panel);
    portfolio.__selectedProductRef = corridor?.product?.product_ref || null;
  }

  async function loadCategory(doc, workspace, options, payload, portfolio, category) {
    const table = portfolio.querySelector('[data-cockpit-portfolio-table]');
    if (!table) return;
    portfolio.__activeCategory = category;
    const searchValue = String(portfolio.querySelector('[data-cockpit-search]')?.value || '').trim().toLowerCase();
    const effectiveLimit = portfolio.__categoryLimitOverride || MAX_CATEGORY_ROWS;
    const products = (portfolio.__products || [])
      .filter(product => (product.category || 'Autres') === category)
      .filter(product => !searchValue || `${product.name || ''} ${product.product_ref || ''}`.toLowerCase().includes(searchValue))
      .slice(0, effectiveLimit);
    table.replaceChildren(portfolioHeader(doc));
    products.forEach(product => table.appendChild(portfolioLoadingRow(doc, product)));
    if (!products.length) {
      table.appendChild(el(doc, 'div', 'kmc-cockpit-empty-row', 'Aucun produit dans cette catégorie.'));
      return;
    }

    const results = await Promise.all(products.map(async product => {
      try {
        const corridor = portfolio.__corridors.get(product.product_ref) || await fetchCorridor(workspace, options, product.product_ref);
        portfolio.__corridors.set(product.product_ref, corridor);
        return { product, corridor };
      } catch (error) {
        return { product, error };
      }
    }));

    results.forEach(result => {
      const current = table.querySelector(`[data-product-ref="${result.product.product_ref}"]`);
      if (!current) return;
      if (result.corridor) current.replaceWith(portfolioProductRow(doc, result.product, result.corridor));
      else current.replaceChildren(tableCell(doc, result.product.name || result.product.product_ref), tableCell(doc, `Indisponible · ${result.error?.message || 'erreur'}`, 'is-error'));
    });

    // Totals row
    let totalQty = 0, totalContrib = 0;
    results.forEach(r => {
      if (!r.corridor) return;
      const eco = r.corridor?.selected?.economics || {};
      const qty = Number(eco.quantity_sold ?? r.product.quantity_sold ?? 0);
      const unit = Number(eco.contribution_unit_kmf ?? 0);
      totalQty += qty;
      totalContrib += unit * qty;
    });
    const totalsRow = el(doc, 'div', 'kmc-cockpit-product-row is-totals');
    for (let i = 0; i < 9; i++) totalsRow.appendChild(tableCell(doc, ''));
    totalsRow.appendChild(tableCell(doc, formatNumber(totalQty), 'is-total-value'));
    totalsRow.appendChild(tableCell(doc, formatKmf(totalContrib), 'is-total-value'));
    totalsRow.appendChild(tableCell(doc, ''));
    table.appendChild(totalsRow);

    // "Voir tous les produits" link
    const allProducts = (portfolio.__products || []).filter(p => (p.category || 'Autres') === category);
    if (allProducts.length > effectiveLimit) {
      const overflow = el(doc, 'div', 'kmc-cockpit-portfolio-overflow');
      overflow.appendChild(el(doc, 'span', '', `… ${allProducts.length - effectiveLimit} autres produits`));
      const viewAll = el(doc, 'a', 'kmc-cockpit-view-all', 'Voir tous les produits →');
      viewAll.href = '#';
      viewAll.dataset.cockpitViewAll = category;
      overflow.appendChild(viewAll);
      table.appendChild(overflow);
    }

    const first = results.find(result => result.corridor);
    if (first && (!portfolio.__selectedProductRef || !portfolio.__corridors.has(portfolio.__selectedProductRef))) {
      renderProductDetail(doc, portfolio, first.corridor, payload.capabilities?.local_strategy_owner === true);
    }
  }


  function moveEquilibriumIntoCockpit(rootNode, cockpit) {
    const equilibrium = rootNode.querySelector('[data-pricing-flow-equilibrium]');
    if (!equilibrium) return;
    equilibrium.classList.add('kmc-flow-equilibrium-panel--cockpit');
    const label = Array.from(equilibrium.querySelectorAll('.kmc-flow-equilibrium-label')).find(node => node.textContent.trim() === 'Charges à couvrir');
    if (label) label.textContent = 'Charges structurelles à couvrir';
    cockpit.appendChild(equilibrium);
  }

  function styleEquilibriumForCockpit(equilibrium) {
    if (!equilibrium) return equilibrium;
    equilibrium.classList.add('kmc-flow-equilibrium-panel--cockpit');
    const label = Array.from(equilibrium.querySelectorAll('.kmc-flow-equilibrium-label')).find(node => node.textContent.trim() === 'Charges à couvrir');
    if (label) label.textContent = 'Charges structurelles à couvrir';
    return equilibrium;
  }

  function buildCockpitHeader(doc, payload, decision) {
    const header = el(doc, 'div', 'kmc-cockpit-page-header');
    const left = el(doc, 'div', 'kmc-cockpit-page-header-left');
    left.appendChild(el(doc, 'h2', 'kmc-cockpit-page-title', 'Atelier économique'));
    left.appendChild(el(doc, 'p', 'kmc-cockpit-page-subtitle', 'Pilotez votre rentabilité en temps réel. Toute modification est automatiquement recalculée.'));
    header.appendChild(left);

    const right = el(doc, 'div', 'kmc-cockpit-page-header-right');
    const periodWrap = el(doc, 'div', 'kmc-cockpit-period-wrap');
    periodWrap.appendChild(el(doc, 'span', 'kmc-cockpit-period-label', 'Période'));
    const periodSelect = doc.createElement('select');
    periodSelect.className = 'kmc-cockpit-period-select';
    periodSelect.dataset.cockpitPeriod = '';
    const now = new Date();
    for (let i = 0; i < 6; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const label = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(d);
      const opt = doc.createElement('option');
      opt.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      opt.textContent = label.charAt(0).toUpperCase() + label.slice(1);
      if (i === 0) opt.selected = true;
      periodSelect.appendChild(opt);
    }
    periodWrap.appendChild(periodSelect);
    right.appendChild(periodWrap);

    const badge = el(doc, 'div', 'kmc-cockpit-live-badge');
    badge.dataset.cockpitLiveBadge = '';
    const decisional = ['COVERED', 'UNCOVERED'].includes(decision?.decision_status)
      && decision?.coverage?.coverage_ratio != null && Number.isFinite(Number(decision.coverage.coverage_ratio));
    badge.classList.toggle('is-unavailable', !decisional);
    badge.appendChild(el(doc, 'strong', '', decisional ? 'Couverture réconciliée' : 'Couverture non décisionnelle'));
    const ts = decision?.evaluated_at;
    const ago = ts && !Number.isNaN(Date.parse(ts))
      ? `Dernière évaluation ${timeSince(new Date(ts))}` : 'Date d’évaluation indisponible';
    const badgeTime = el(doc, 'small', '', ago);
    badgeTime.dataset.cockpitLiveBadgeTime = '';
    badge.appendChild(badgeTime);
    right.appendChild(badge);
    header.appendChild(right);
    return header;
  }

  function timeSince(date) {
    const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
    if (seconds < 60) return 'à l\'instant';
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `il y a ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    return `il y a ${hours}h`;
  }

  function buildCockpit(doc, rootNode, payload, marketCode, decision, user) {
    const cockpit = el(doc, 'div', 'kmc-economic-cockpit');
    cockpit.dataset[COCKPIT_ATTR] = '';
    cockpit.appendChild(buildCockpitHeader(doc, payload, decision));
    moveEquilibriumIntoCockpit(rootNode, cockpit);
    cockpit.appendChild(createCostPilotage(doc, payload, marketCode, decision, user));
    cockpit.appendChild(createPortfolioShell(doc, payload));
    cockpit.appendChild(buildCockpitFooter(doc));
    return cockpit;
  }

  function buildCockpitFooter(doc) {
    const footer = el(doc, 'div', 'kmc-cockpit-footer');
    const info = el(doc, 'div', 'kmc-cockpit-footer-info');
    info.appendChild(el(doc, 'span', 'kmc-cockpit-footer-info-icon', 'ⓘ'));
    const note = el(doc, 'span', '', 'Les ajustements sont enregistrés automatiquement. Les valeurs grisées sont calculées par le moteur ; le prix final marché est le levier de décision.');
    note.dataset.cockpitFooterNote = '';
    info.appendChild(note);
    footer.appendChild(info);
    return footer;
  }

  // Ouvre le formulaire séparé pour un ajustement de charge structurelle
  // (N3) — jamais un champ inline dans l'Atelier économique. 'fixed-direct'
  // reste scopé au marché courant (manager du marché ou admin) ; le pool
  // 'fixed-mutualized' (GROUP) est admin only, il affecte tous les marchés.
  async function openStructureEventForm(rootObject, doc, workspace, options, detailKey, chargeId = null, inlineOptions = null) {
    const panelApi = rootObject && rootObject.KomerceCanonicalStructureEventPanel;
    if (!panelApi || typeof panelApi.open !== 'function') return;

    const isMutualized = detailKey === 'fixed-mutualized';
    const isAdmin = (options.user && options.user.role) === 'admin';
    if (isMutualized && !isAdmin) return; // bouton désactivé côté serveur de vérité — défense en profondeur

    const marketEndpoint = workspace.endpointFor({ requestedMarket: options.requestedMarket });
    const globalEndpoint = workspace.endpointFor({});
    const basePath = isMutualized ? globalEndpoint : marketEndpoint;

    await panelApi.open({
      document: doc,
      fetch: options.fetch,
      title: isMutualized ? 'Gérer les mutualisations' : 'Ajuster les charges fixes directes',
      subtitle: isMutualized
        ? 'Pool partagé entre marchés — l’ajustement s’applique à la quote-part de tous les marchés.'
        : `Charges propres au marché ${options.requestedMarket || ''}.`.trim(),
      chargesEndpoint: `${marketEndpoint}/charges`,
      eventsEndpoint: `${basePath}/structure-events`,
      submitEndpoint: `${basePath}/structure-events`,
      initialChargeId: chargeId,
      inline: Boolean(inlineOptions?.inlineContainer),
      container: inlineOptions?.inlineContainer || options.root,
      previousValue: inlineOptions?.previousValue || null,
      previousLabel: isMutualized ? 'Quote-part actuelle du marché' : 'Montant déjà enregistré',
      createChargeEndpoint: inlineOptions?.allowCreateMarketDirect && !isMutualized
        ? `${marketEndpoint}/structure-charges` : null,
      onClose: () => {
        if (typeof inlineOptions?.onClose === 'function') inlineOptions.onClose();
        const row = inlineOptions?.inlineContainer;
        const edit = row?.querySelector('[data-edit-structure-charge]');
        if (edit) { edit.hidden = false; }
      },
      onSaved: async () => {
        if (typeof rootObject.KomerceCanonicalPricingWorkspace?.mount === 'function') {
          await rootObject.KomerceCanonicalPricingWorkspace.mount({ ...options, refreshEconomicCockpit: true });
        }
      },
    });
  }


  async function openVariableCostPanel(rootObject, doc, workspace, options, payload) {
    const components = classifyComponents(Array.isArray(payload.cost_components) ? payload.cost_components : []).variable
      .filter(component => component && component.key);
    const overlay = el(doc, 'div', 'kmc-structure-panel-overlay');
    overlay.dataset.variableCostPanel = '';
    const panel = el(doc, 'div', 'kmc-structure-panel kmc-variable-cost-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    overlay.appendChild(panel);

    const header = el(doc, 'div', 'kmc-structure-panel-header');
    const titles = el(doc, 'div', '');
    titles.appendChild(el(doc, 'h2', 'kmc-structure-panel-title', 'Ajuster les coûts variables'));
    titles.appendChild(el(doc, 'p', 'kmc-structure-panel-subtitle', `Valeurs effectives du marché ${options.requestedMarket || ''}. Le moteur recalcule ensuite automatiquement la contribution.`.trim()));
    header.appendChild(titles);
    const close = el(doc, 'button', 'kmc-structure-panel-close', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fermer');
    header.appendChild(close);
    panel.appendChild(header);

    const body = el(doc, 'div', 'kmc-structure-panel-body');
    const form = doc.createElement('form');
    form.className = 'kmc-variable-cost-panel-form kmc-eco-form';
    const error = el(doc, 'div', 'kmc-structure-panel-error');
    error.hidden = true;
    form.appendChild(error);

    if (!components.length) form.appendChild(el(doc, 'div', 'kmc-cockpit-empty-row', 'Aucun coût variable actif à ajuster.'));

    components.forEach(component => {
      const row = el(doc, 'div', 'kmc-variable-cost-panel-row');
      const identity = el(doc, 'div', 'kmc-variable-cost-panel-identity');
      identity.appendChild(el(doc, 'small', '', `${allocationPerimeter(component) === 'mutualized' ? 'Mutualisé' : 'Direct'} · ${allocationLabel(component.allocation_method)}`));
      const editableIdentity = allocationPerimeter(component) !== 'mutualized';
      if (editableIdentity) {
        const labelEditor = doc.createElement('input');
        labelEditor.type = 'text';
        labelEditor.maxLength = 160;
        labelEditor.value = component.label || component.key;
        labelEditor.dataset.originalValue = labelEditor.value;
        labelEditor.dataset.variableCostLabel = component.key;
        labelEditor.setAttribute('aria-label', 'Libellé de ' + component.key);
        identity.appendChild(labelEditor);
        const descriptionEditor = doc.createElement('textarea');
        descriptionEditor.rows = 2;
        descriptionEditor.maxLength = 500;
        descriptionEditor.placeholder = 'Description courte du coût';
        descriptionEditor.value = component.description || '';
        descriptionEditor.dataset.originalValue = descriptionEditor.value;
        descriptionEditor.dataset.variableCostDescription = component.key;
        descriptionEditor.setAttribute('aria-label', 'Description de ' + component.key);
        identity.appendChild(descriptionEditor);
        identity.appendChild(el(doc, 'small', '', 'Libellé et description propres au marché : modification enregistrée automatiquement.'));
      } else {
        identity.appendChild(el(doc, 'strong', '', component.label || component.key));
        identity.appendChild(el(doc, 'small', '', 'Référence mutualisée en lecture seule ; modifiable au niveau global.'));
      }
      row.appendChild(identity);
      const control = el(doc, 'div', 'kmc-variable-cost-panel-control');
      const input = doc.createElement('input');
      input.type = 'number';
      input.step = 'any';
      input.value = component.default_value != null && Number.isFinite(Number(component.default_value)) ? String(component.default_value) : '';
      input.min = '0';
      input.required = true;
      input.dataset.originalValue = input.value;
      input.dataset.variableCostInput = component.key;
      input.setAttribute('aria-label', `Valeur de ${component.label || component.key}`);
      control.appendChild(input);
      control.appendChild(el(doc, 'span', '', unitLabel(component.unit) || component.unit || 'KMF'));
      const autosaveStatus = el(doc, 'small', 'kmc-autosave-status', '');
      autosaveStatus.dataset.autosaveStatus = '';
      autosaveStatus.setAttribute('aria-live', 'polite');
      control.appendChild(autosaveStatus);
      row.appendChild(control);
      form.appendChild(row);
    });
    body.appendChild(form);
    panel.appendChild(body);

    const footer = el(doc, 'div', 'kmc-structure-panel-footer');
    const cancel = el(doc, 'button', 'kmc-cockpit-outline-action', 'Annuler');
    cancel.type = 'button';
    const save = el(doc, 'button', 'kmc-cockpit-footer-save', 'Terminé');
    save.type = 'button';
    footer.appendChild(cancel);
    footer.appendChild(save);
    panel.appendChild(footer);

    function closePanel() {
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    }
    close.addEventListener('click', closePanel);
    cancel.addEventListener('click', closePanel);
    overlay.addEventListener('click', event => { if (event.target === overlay) closePanel(); });

    // Enregistrement automatique : chaque valeur validée (sortie du champ / Entrée) est écrite immédiatement.
    // Une valeur vide ou négative n'est jamais enregistrée (NULL ≠ 0) et l'erreur reste affichée.
    let autosaving = Promise.resolve();
    form.addEventListener('submit', event => event.preventDefault());
    form.addEventListener('change', event => {
      const input = event.target.closest('[data-variable-cost-label], [data-variable-cost-description]');
      if (!input || input.value === input.dataset.originalValue) return;
      const key = input.dataset.variableCostLabel || input.dataset.variableCostDescription;
      const property = input.dataset.variableCostLabel ? 'label' : 'description';
      if (property === 'label' && !input.value.trim()) {
        error.textContent = 'Le libellé ne peut pas être vide.';
        error.hidden = false;
        return;
      }
      autosaving = autosaving.then(async () => {
        const endpoint = workspace.endpointFor({ requestedMarket: options.requestedMarket });
        const status = input.closest('.kmc-variable-cost-panel-row')?.querySelector('[data-autosave-status]');
        if (status) status.textContent = 'Enregistrement…';
        try {
          await workspace.jsonRequest(options.fetch, `${endpoint}/cost-components/${encodeURIComponent(key)}/update`, {
            method: 'POST', body: { [property]: input.value.trim() },
          });
          input.dataset.originalValue = input.value;
          error.hidden = true;
          if (status) status.textContent = '✓ Libellé / description enregistré';
          await rootObject.KomerceCanonicalPricingWorkspace.mount(options);
        } catch (err) {
          if (status) status.textContent = '';
          error.textContent = `Non enregistré : ${err.message}`;
          error.hidden = false;
        }
      });
    });

    form.addEventListener('change', event => {
      const input = event.target.closest('[data-variable-cost-input]');
      if (!input || input.value === input.dataset.originalValue) return;
      autosaving = autosaving.then(async () => {
        const value = Number(input.value);
        const status = input.closest('.kmc-variable-cost-panel-row')?.querySelector('[data-autosave-status]');
        if (!input.value.trim() || !Number.isFinite(value) || value < 0) {
          error.textContent = 'Chaque coût doit être un nombre positif ou nul : valeur non enregistrée.';
          error.hidden = false;
          return;
        }
        error.hidden = true;
        if (status) status.textContent = 'Enregistrement…';
        const endpoint = workspace.endpointFor({ requestedMarket: options.requestedMarket });
        try {
          await workspace.jsonRequest(options.fetch, `${endpoint}/cost-components/${encodeURIComponent(input.dataset.variableCostInput)}/update`, {
            method: 'POST',
            body: { default_value: value, source: 'economic_cockpit_variable_cost_panel' },
          });
          input.dataset.originalValue = input.value;
          if (status) status.textContent = '✓ Enregistré automatiquement';
          await rootObject.KomerceCanonicalPricingWorkspace.mount(options);
        } catch (err) {
          if (status) status.textContent = '';
          error.textContent = `Non enregistré : ${err.message}`;
          error.hidden = false;
        }
      });
    });

    save.addEventListener('click', async () => {
      await autosaving;
      const inputs = Array.from(form.querySelectorAll('[data-variable-cost-input]'));
      const changed = inputs.filter(input => input.value !== input.dataset.originalValue);
      if (!changed.length) { closePanel(); return; }
      save.disabled = true;
      save.textContent = 'Enregistrement…';
      error.hidden = true;
      const endpoint = workspace.endpointFor({ requestedMarket: options.requestedMarket });
      try {
        for (const input of changed) {
          const value = Number(input.value);
          if (!input.value.trim() || !Number.isFinite(value) || value < 0) throw new Error('Chaque coût doit être un nombre positif ou nul.');
          await workspace.jsonRequest(options.fetch, `${endpoint}/cost-components/${encodeURIComponent(input.dataset.variableCostInput)}/update`, {
            method: 'POST',
            body: { default_value: value, source: 'economic_cockpit_variable_cost_panel' },
          });
        }
        closePanel();
        await rootObject.KomerceCanonicalPricingWorkspace.mount(options);
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
        save.disabled = false;
        save.textContent = 'Terminé';
      }
    });

    doc.body.appendChild(overlay);
    return overlay;
  }

  function bindCockpit(rootObject, workspace, options, payload, cockpit) {
    const portfolio = cockpit.querySelector('[data-cockpit-portfolio]');
    if (!portfolio) return;
    const doc = options.document;
    const marketCode = options.requestedMarket || payload.scope?.market_code || 'Marché';

    cockpit.addEventListener('click', async event => {
      const editInline = event.target.closest('[data-edit-inline-cost]');
      if (editInline) {
        const row = editInline.closest('[data-inline-cost-row]');
        const key = editInline.dataset.editInlineCost;
        const component = (payload.cost_components || []).find(item => item.key === key);
        const canUpdate = payload.capabilities?.cost_overrides === true || payload.capabilities?.can_manage_costs === true;
        if (!row || !component || !canUpdate) return;
        cockpit.querySelectorAll('[data-inline-cost-form]').forEach(form => {
          const other = form.closest('[data-inline-cost-row]');
          form.remove();
          if (other) other.querySelector('[data-edit-inline-cost]').hidden = false;
        });
        const form = el(doc, 'form', 'kmc-inline-cost-form');
        form.dataset.inlineCostForm = key;
        form.noValidate = true; // Show our clear inline error instead of browser-only required popup.
        const last = el(doc, 'span', 'kmc-inline-cost-last', `Valeur actuelle : ${componentValue(component)}`);
        form.appendChild(last);
        const input = doc.createElement('input');
        input.type = 'number';
        input.step = 'any';
        input.min = '0';
        input.required = true;
        input.name = 'value';
        input.dataset.inlineCostValue = '';
        input.value = finite(component.default_value) == null ? '' : String(component.default_value);
        input.setAttribute('aria-label', `Nouvelle valeur de ${component.label || key}`);
        form.appendChild(input);
        form.appendChild(el(doc, 'span', 'kmc-inline-cost-unit', unitLabel(component.unit)));
        const save = el(doc, 'button', 'kmc-inline-cost-save', 'Enregistrer');
        save.type = 'submit';
        form.appendChild(save);
        const cancel = el(doc, 'button', 'kmc-inline-cost-cancel', 'Annuler');
        cancel.type = 'button';
        cancel.dataset.cancelInlineCost = '';
        form.appendChild(cancel);
        const message = el(doc, 'small', 'kmc-inline-cost-message');
        message.dataset.inlineCostMessage = '';
        message.setAttribute('aria-live', 'polite');
        form.appendChild(message);
        row.appendChild(form);
        editInline.hidden = true;
        input.focus();
        return;
      }
      const cancelInline = event.target.closest('[data-cancel-inline-cost]');
      if (cancelInline) {
        const row = cancelInline.closest('[data-inline-cost-row]');
        row?.querySelector('[data-inline-cost-form]')?.remove();
        const edit = row?.querySelector('[data-edit-inline-cost]');
        if (edit) { edit.hidden = false; edit.focus(); }
        return;
      }
      const editDescription = event.target.closest('[data-edit-fixed-description]');
      if (editDescription) {
        const row = editDescription.closest('[data-inline-structure-row]');
        if (!row || payload.capabilities?.can_manage_structure_events !== true) return;
        const chargeId = editDescription.dataset.editFixedDescription;
        if (row.querySelector('[data-edit-fixed-description-form]')) return;
        const current = row.querySelector('.kmc-economic-family-preview-note')?.firstChild?.textContent?.trim() || '';
        const currentName = row.querySelector('.kmc-economic-family-preview-label')?.textContent?.trim() || '';
        const form = el(doc,'form','kmc-inline-cost-form kmc-structure-reference-form');
        form.dataset.editFixedDescriptionForm=chargeId;
        const nameLabel = el(doc,'label','kmc-structure-reference-field','Libellé');
        const name = doc.createElement('input');
        name.type='text'; name.maxLength=120; name.required=true;
        name.value=currentName; name.setAttribute('aria-label','Libellé du poste fixe');
        name.dataset.editFixedLabel='';
        nameLabel.appendChild(name); form.appendChild(nameLabel);
        const descriptionLabel = el(doc,'label','kmc-structure-reference-field','Description');
        const value = doc.createElement('textarea');
        value.rows=2; value.maxLength=500; value.value=current === 'Description à compléter' ? '' : current;
        value.setAttribute('aria-label','Description du poste fixe');
        descriptionLabel.appendChild(value); form.appendChild(descriptionLabel);
        const save = el(doc,'button','kmc-inline-cost-save','Enregistrer');
        save.type='submit';form.appendChild(save);
        const cancel = el(doc,'button','kmc-inline-cost-cancel','Annuler');
        cancel.type='button';form.appendChild(cancel);
        const message=el(doc,'small','kmc-inline-cost-message','');
        form.appendChild(message);
        cancel.addEventListener('click',()=>{form.remove();editDescription.hidden=false;});
        form.addEventListener('submit',async e=>{
          e.preventDefault();
          const newName=name.value.trim();
          if(newName.length<3||newName.length>120){
            message.textContent='Le libellé doit contenir de 3 à 120 caractères.';return;
          }
          save.disabled=true;message.textContent='Enregistrement…';
          try{
            const endpoint=workspace.endpointFor({requestedMarket:options.requestedMarket});
            await workspace.jsonRequest(options.fetch,
              `${endpoint}/structure-charges/${encodeURIComponent(chargeId)}/description`,
              {method:'PATCH',body:{name:newName,description:value.value.trim()}});
            message.textContent='Libellé et description enregistrés.';
            await rootObject.KomerceCanonicalPricingWorkspace.mount({...options,refreshEconomicCockpit:true});
          }catch(err){
            message.textContent='Non enregistré : '+err.message;save.disabled=false;
          }
        });
        row.appendChild(form);
        editDescription.hidden=true;
        name.focus();
        return;
      }
      const addFixed = event.target.closest('[data-add-fixed-direct]');
      if (addFixed) {
        if (payload.capabilities?.can_manage_structure_events !== true) return;
        const card = addFixed.closest('[data-cost-summary="fixed-direct"]');
        if (!card || card.querySelector('[data-new-fixed-editor-host]')) return;
        const host = el(doc,'div','kmc-new-fixed-editor-host');
        host.dataset.newFixedEditorHost = '';
        card.appendChild(host);
        addFixed.hidden = true;
        try {
          await openStructureEventForm(rootObject,doc,workspace,options,
            'fixed-direct',null,{
              inlineContainer:host, previousValue:'—', allowCreateMarketDirect:true,
              onClose() { addFixed.hidden = false; host.remove(); },
            });
        } catch(error) {
          addFixed.hidden = false;
          host.remove();
          card.appendChild(el(doc,'small','kmc-inline-cost-message',
            'Impossible d’ajouter cette charge : '+error.message));
        }
        return;
      }
      const structureLine = event.target.closest('[data-edit-structure-charge]');
      if (structureLine) {
        // Same inline editing affordance as N1/N2, with an audited N3 event.
        // Market scope is guarded by structure.event.record; GROUP by global authority.
        const row = structureLine.closest('[data-inline-structure-row]');
        const scope = structureLine.dataset.structureScope;
        const isGroup = scope === 'fixed-mutualized';
        const allowed = isGroup
          ? payload.access?.role === 'global_admin' && options.user?.role === 'admin'
          : payload.capabilities?.can_manage_structure_events === true;
        if (!row || !allowed) return;
        const existing = row.querySelector('[data-structure-inline-editor]');
        if (existing) { existing.querySelector('[data-structure-inline-cancel]')?.click(); return; }
        const current = row.querySelector('.kmc-economic-family-preview-value')?.textContent || '—';
        try {
          await openStructureEventForm(rootObject, doc, workspace, options, scope,
            structureLine.dataset.editStructureCharge, { inlineContainer: row, previousValue: current });
          structureLine.hidden = true;
        } catch (error) {
          let message = row.querySelector('[data-inline-structure-error]');
          if (!message) {
            message = el(doc, 'small', 'kmc-inline-cost-message');
            message.dataset.inlineStructureError = '';
            row.appendChild(message);
          }
          message.textContent = `Impossible d’ouvrir la modification : ${error.message}`;
        }
        return;
      }
      const expand = event.target.closest('[data-expand-cost-family]');
      if (expand) {
        const card = expand.closest('[data-cost-summary]');
        if (card) {
          const expanded = card.dataset.expanded !== 'true';
          cockpit.querySelectorAll('.kmc-economic-family-grid > [data-cost-summary]').forEach(other => {
            other.dataset.expanded = 'false';
            other.querySelector('[data-expand-cost-family]')?.setAttribute('aria-expanded', 'false');
            const label = other.querySelector('[data-expand-cost-family]');
            if (label) label.textContent = 'Voir le détail';
          });
          card.dataset.expanded = String(expanded);
          expand.setAttribute('aria-expanded', String(expanded));
          expand.textContent = expanded ? 'Masquer le détail' : 'Voir le détail';
        }
        return;
      }
      const openCosts = event.target.closest('[data-open-cost-detail]');
      if (openCosts) {
        const detailKey = openCosts.dataset.openCostDetail;
        if (detailKey === 'variable') {
          await openVariableCostPanel(rootObject, doc, workspace, options, payload);
          return;
        }
        if (detailKey === 'fixed-direct') {
          await openStructureEventForm(rootObject, doc, workspace, options, detailKey);
          return;
        }
        return;
      }

      const tab = event.target.closest('[data-cockpit-category]');
      if (tab) {
        cockpit.querySelectorAll('[data-cockpit-category]').forEach(node => node.classList.toggle('is-active', node === tab));
        portfolio.__categoryLimitOverride = null;
        await loadCategory(doc, workspace, options, payload, portfolio, tab.dataset.cockpitCategory);
        return;
      }

      const select = event.target.closest('[data-cockpit-select-product]');
      if (select) {
        const corridor = portfolio.__corridors.get(select.dataset.cockpitSelectProduct);
        if (corridor) {
          renderProductDetail(doc, portfolio, corridor, payload.capabilities?.local_strategy_owner === true, true);
          portfolio.querySelector('[data-cockpit-product-detail]')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        }
        return;
      }

      const activate = event.target.closest('[data-cockpit-activate-price]');
      if (activate) {
        const endpoint = workspace.endpointFor({ requestedMarket: options.requestedMarket });
        try {
          await workspace.jsonRequest(options.fetch, `${endpoint}/products/${encodeURIComponent(activate.dataset.cockpitActivatePrice)}/local-price/activate`, {
            method: 'POST',
            body: { reason: 'Activation depuis Atelier économique après contrôle du gate serveur.', source: 'economic_cockpit' },
          });
          portfolio.__corridors.delete(activate.dataset.cockpitActivatePrice);
          await loadCategory(doc, workspace, options, payload, portfolio, portfolio.__activeCategory);
        } catch (error) {
          portfolio.querySelector('[data-cockpit-product-detail]')?.prepend(el(doc, 'div', 'kmc-cockpit-error', `Activation refusée : ${error.message}`));
        }
        return;
      }

      const viewAll = event.target.closest('[data-cockpit-view-all]');
      if (viewAll) {
        event.preventDefault();
        portfolio.__categoryLimitOverride = Infinity;
        await loadCategory(doc, workspace, options, payload, portfolio, viewAll.dataset.cockpitViewAll);
        return;
      }

      const rowMenu = event.target.closest('[data-cockpit-row-menu]');
      if (rowMenu) {
        const corridor = portfolio.__corridors.get(rowMenu.dataset.cockpitRowMenu);
        if (corridor) {
          renderProductDetail(doc, portfolio, corridor, payload.capabilities?.local_strategy_owner === true, true);
          portfolio.querySelector('[data-cockpit-product-detail]')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
        }
        return;
      }

      const saveAll = event.target.closest('[data-cockpit-save-all]');
      if (saveAll) {
        const dirtyForms = Array.from(cockpit.querySelectorAll('[data-cockpit-price-form].is-dirty'));
        const footerNote = cockpit.querySelector('[data-cockpit-footer-note]');
        if (!dirtyForms.length) {
          if (footerNote) footerNote.textContent = 'Aucun ajustement en attente.';
          return;
        }
        saveAll.disabled = true;
        const originalLabel = saveAll.textContent;
        saveAll.textContent = '⏳ Enregistrement…';
        let savedCount = 0;
        let firstError = null;
        for (const form of dirtyForms) {
          const data = new FormData(form);
          const amount = Number(data.get('amount'));
          const reason = String(data.get('reason') || '').trim() || 'Ajustement du prix final marché depuis Atelier économique';
          const productRef = form.dataset.cockpitPriceForm;
          const endpoint = workspace.endpointFor({ requestedMarket: options.requestedMarket });
          try {
            await workspace.jsonRequest(options.fetch, `${endpoint}/products/${encodeURIComponent(productRef)}/local-price`, {
              method: 'POST', body: { amount, reason, source: 'economic_cockpit_final_market_price' },
            });
            portfolio.__corridors.delete(productRef);
            savedCount += 1;
          } catch (error) {
            firstError = error;
            break;
          }
        }
        saveAll.disabled = false;
        saveAll.textContent = originalLabel;
        await loadCategory(doc, workspace, options, payload, portfolio, portfolio.__activeCategory);
        if (footerNote) {
          footerNote.textContent = firstError
            ? `Échec après ${savedCount} ligne${savedCount > 1 ? 's' : ''} enregistrée${savedCount > 1 ? 's' : ''} · ${firstError.message}`
            : `${savedCount} ajustement${savedCount > 1 ? 's' : ''} enregistré${savedCount > 1 ? 's' : ''}.`;
        }
        return;
      }
    });

    cockpit.addEventListener('input', event => {
      const priceInput = event.target.closest('[data-final-market-price]');
      if (!priceInput) return;
      const form = priceInput.closest('[data-cockpit-price-form]');
      if (!form) return;
      const isDirty = priceInput.dataset.originalValue !== priceInput.value;
      form.classList.toggle('is-dirty', isDirty);
      const footerNote = cockpit.querySelector('[data-cockpit-footer-note]');
      if (footerNote) footerNote.textContent = isDirty ? 'Modification en cours : enregistrée automatiquement à la validation du champ.' : 'Les ajustements sont enregistrés automatiquement. Les valeurs grisées sont calculées par le moteur ; le prix final marché est le levier de décision.';
    });

    // Enregistrement automatique du prix final : à la validation du champ (Entrée / sortie), jamais à la frappe.
    cockpit.addEventListener('change', event => {
      const priceInput = event.target.closest('[data-final-market-price]');
      if (!priceInput) return;
      const form = priceInput.closest('[data-cockpit-price-form]');
      const footerNote = cockpit.querySelector('[data-cockpit-footer-note]');
      if (!form || priceInput.dataset.originalValue === priceInput.value) return;
      const amount = Number(priceInput.value);
      if (!priceInput.value.trim() || !Number.isFinite(amount) || amount <= 0) {
        if (footerNote) footerNote.textContent = 'Montant invalide : prix non enregistré.';
        return;
      }
      if (footerNote) footerNote.textContent = 'Enregistrement automatique…';
      form.requestSubmit();
    });

    cockpit.addEventListener('submit', async event => {
      const inlineForm = event.target.closest('[data-inline-cost-form]');
      if (inlineForm) {
        event.preventDefault();
        const input = inlineForm.querySelector('[data-inline-cost-value]');
        const note = inlineForm.querySelector('[data-inline-cost-message]');
        const key = inlineForm.dataset.inlineCostForm;
        const rawValue = input.value.trim();
        const value = Number(rawValue);
        if (!rawValue || !Number.isFinite(value) || value < 0) {
          note.textContent = 'Valeur invalide : rien n’a été enregistré.';
          return;
        }
        const buttons = [...inlineForm.querySelectorAll('button')];
        buttons.forEach(button => { button.disabled = true; });
        note.textContent = 'Enregistrement…';
        try {
          const endpoint = workspace.endpointFor({ requestedMarket: options.requestedMarket });
          await workspace.jsonRequest(options.fetch, `${endpoint}/cost-components/${encodeURIComponent(key)}/update`, {
            method: 'POST', body: { default_value: value, source: 'economic_cockpit_inline_row' },
          });
        } catch (error) {
          note.textContent = `Non enregistré : ${error.message}`;
          buttons.forEach(button => { button.disabled = false; });
          return;
        }
        // The backend has accepted the mutation. A subsequent read failure must
        // never be presented as a failed save (which could prompt duplicate writes).
        note.textContent = 'Enregistré. Actualisation…';
        try {
          await rootObject.KomerceCanonicalPricingWorkspace.mount({ ...options, refreshEconomicCockpit: true });
        } catch (error) {
          note.textContent = 'Enregistré côté serveur, mais actualisation indisponible. Rechargez cette page.';
        }
        return;
      }
      const priceForm = event.target.closest('[data-cockpit-price-form]');
      if (priceForm) {
        event.preventDefault();
        const data = new FormData(priceForm);
        const amount = Number(data.get('amount'));
        const reason = String(data.get('reason') || '').trim() || 'Ajustement du prix final marché depuis Atelier économique';
        const productRef = priceForm.dataset.cockpitPriceForm;
        const endpoint = workspace.endpointFor({ requestedMarket: options.requestedMarket });
        try {
          await workspace.jsonRequest(options.fetch, `${endpoint}/products/${encodeURIComponent(productRef)}/local-price`, {
            method: 'POST', body: { amount, reason, source: 'economic_cockpit_final_market_price' },
          });
          portfolio.__corridors.delete(productRef);
          await loadCategory(doc, workspace, options, payload, portfolio, portfolio.__activeCategory);
          const note = cockpit.querySelector('[data-cockpit-footer-note]');
          if (note) note.textContent = '✓ Prix enregistré automatiquement.';
        } catch (error) {
          const note = cockpit.querySelector('[data-cockpit-footer-note]');
          if (note) note.textContent = `Prix non enregistré : ${error.message}`;
          priceForm.closest('.kmc-cockpit-detail-card')?.prepend(el(doc, 'div', 'kmc-cockpit-error', `Décision refusée : ${error.message}`));
        }
        return;
      }

    });

    const search = cockpit.querySelector('[data-cockpit-search]');
    search?.addEventListener('input', () => loadCategory(doc, workspace, options, payload, portfolio, portfolio.__activeCategory));

    const periodSelect = cockpit.querySelector('[data-cockpit-period]');
    periodSelect?.addEventListener('change', async () => {
      const period = periodSelect.value;
      periodSelect.disabled = true;
      let newDecision;
      try {
        newDecision = await fetchDecision(workspace, options, period);
      } catch (error) {
        periodSelect.disabled = false;
        const badgeTime = cockpit.querySelector('[data-cockpit-live-badge-time]');
        if (badgeTime) badgeTime.textContent = `Erreur de chargement · ${error.message}`;
        return;
      }
      periodSelect.disabled = false;

      const badgeTime = cockpit.querySelector('[data-cockpit-live-badge-time]');
      if (badgeTime) {
        const ts = newDecision?.evaluated_at;
        badgeTime.textContent = `Mises à jour ${ts ? timeSince(new Date(ts)) : 'temps réel'}`;
      }

      const oldCosts = cockpit.querySelector('.kmc-cockpit-costs');
      if (oldCosts) {
        const newCosts = createCostPilotage(doc, payload, marketCode, newDecision, options.user, oldCosts.dataset.costLayout);
        newCosts.hidden = oldCosts.hidden;
        oldCosts.replaceWith(newCosts);
      }

      const oldEquilibrium = cockpit.querySelector('.kmc-flow-equilibrium-panel--cockpit');
      if (oldEquilibrium && rootObject.KomercePricingEquilibriumPanel?.buildPanel) {
        const newEquilibrium = styleEquilibriumForCockpit(rootObject.KomercePricingEquilibriumPanel.buildPanel(doc, workspace, newDecision));
        oldEquilibrium.replaceWith(newEquilibrium);
      }
    });
  }

  // Approved V7/V6 replaces the previous economic cockpit, rather than
  // wrapping it or mounting its write controls on a detached root.
  function createHubEconomyLinks(doc, { user, adminContext, requestedMarket }) {
    const role = user?.role;
    if (!['admin', 'market_operator'].includes(role)) return null;
    const nav = el(doc, 'nav', 'kmc-v7-families');
    nav.setAttribute('aria-label', 'Activité du Hub et refacturation marchés');
    const activity = el(doc, 'a', 'kmc-workspace-nav-link', 'Activité du Hub');
    activity.href = '/admin/hub';
    nav.append(activity);

    if (role !== 'admin') return nav;
    if (requestedMarket) {
      const invoice = el(doc, 'a', 'kmc-workspace-nav-link', 'Refacturation marchés');
      invoice.href = '#refacturation-marches';
      nav.append(invoice);
      return nav;
    }

    const markets = adminContext?.access?.allowedMarkets || [];
    if (!markets.length) return nav;
    const chooser = el(doc, 'details', '');
    chooser.append(el(doc, 'summary', 'kmc-workspace-nav-link', 'Refacturation marchés'));
    const links = el(doc, 'div', 'kmc-v7-families');
    for (const market of markets) {
      const link = el(doc, 'a', 'kmc-workspace-nav-link', market);
      link.href = '/admin/workspaces/pricing?market=' + encodeURIComponent(market) + '#refacturation-marches';
      links.append(link);
    }
    chooser.append(links);
    nav.append(chooser);
    return nav;
  }

  async function enhance(rootObject, workspace, options) {
    if (!options?.root || !options.document) return null;
    const doc=options.document, rootNode=options.root;
    rootNode.__economicV7V6Session?.dispose();
    const cockpit=el(doc,'div','kmc-economic-cockpit');
    globalThis.KomerceCanonicalCockpitPattern?.decorateDashboard(cockpit, 'economy');
    cockpit.dataset[COCKPIT_ATTR]='';
    cockpit.dataset.v44Grammar='gestion';
    const header=el(doc,'div','kmc-cockpit-page-header');
    const copy=el(doc,'div','kmc-cockpit-page-header-left');
    copy.append(el(doc,'h2','kmc-cockpit-page-title','Atelier économique'),
      el(doc,'p','kmc-cockpit-page-subtitle',options.requestedMarket?'Marché '+options.requestedMarket:'Périmètre groupe · consolidation à rapprocher'));
    const controls=el(doc,'label','kmc-cockpit-period-wrap','Période');
    const period=el(doc,'select','kmc-cockpit-period-select');
    period.dataset.cockpitPeriod='';
    period.setAttribute('aria-label','Période économique');
    const now=new Date();
    const selected=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1)).toISOString().slice(0,10);
    for(let i=0;i<12;i++){
      const d=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-i,1));
      const opt=el(doc,'option','',new Intl.DateTimeFormat('fr-FR',{month:'long',year:'numeric',timeZone:'UTC'}).format(d));
      opt.value=d.toISOString().slice(0,10);
      period.append(opt);
    }
    period.value=selected;
    controls.append(period);header.append(copy,controls);
    const session=createV7V6Session(doc,workspace,{...options,initialTab:rootObject?.location?.hash==='#refacturation-marches'?'invoices':rootObject?.location?.hash==='#activite-hub'?'activity':'overview',onPeriodChange:value=>{period.value=value;},initialHubActivity:rootObject?.location?.hash==='#activite-hub',mountRefacturation:rootObject?.KomerceMarketReadonlyViews?.mount
      ? (root,marketCode,periodStart)=>rootObject.KomerceMarketReadonlyViews.mount({root,marketCode,periodStart,viewKeys:['cost-statement']}) : null},selected);
    rootNode.__economicV7V6Session=session;
    period.addEventListener('change',()=>session.refresh(period.value));
    cockpit.append(header);
    // Refacturation is mounted inside its own exclusive V13 view, not a second cockpit.
    cockpit.append(session.element);
    options.root.replaceChildren(cockpit);
    options.root.dataset.pricingMockContract = 'exclusive';
    options.root.dataset.v44Grammar = 'gestion';
    await session.refresh(selected);
    return session.model;
  }

  function install(rootObject) {
    const workspace=rootObject && rootObject.KomerceCanonicalPricingWorkspace;
    if(!workspace||workspace.__economicCockpitInstalled||typeof workspace.mount!=='function')return false;
    workspace.mount=options=>enhance(rootObject,workspace,options);
    workspace.__economicCockpitInstalled=true;
    workspace.__economicV7V6Installed=true;
    return true;
  }

  return {
    selectedCenterPost,
    createV7CostCenters,
    createV7BudgetForm,
    createLocalOfferPanel,
    createV7PostForm,
    createV7CommitmentForms,
    createV6Activity,
    createHubEconomyLinks,
    createV6Profitability,
    createV7V6Tabs,
    createV13Overview,
    createV13HubActivity,
    createV13Refacturation,
    mountV13HubManagement,
    fetchV7V6Model,
    createV7V6Session,
    v7Money,
    classifyComponents,
    economicNature,
    allocationPerimeter,
    createCostPilotage,
    createPortfolioShell,
    portfolioProductRow,
    renderProductDetail,
    enhance,
    install,
  };
});
