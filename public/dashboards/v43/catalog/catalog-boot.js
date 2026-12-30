/** Read-only catalogue iframe. Shell scope is a selection, never an authorization. */
(function () {
  'use strict';
  const main=document.getElementById('main'), others=document.getElementById('other-actions');
  const surface=window.V43CatalogSurface;
  if(window.parent!==window&&new URLSearchParams(location.search).get('v44_shell')==='1')main.dataset.v44CatalogLayout='';
  let generation=0, scope=null, view={}, shellMarket=null, deciding=false, priceDialog=null, registryScroll=0;
  const fetchJson=async url=>{
    const r=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json'},cache:'no-store'});
    if(!r.ok){const e=new Error('Lecture indisponible');e.status=r.status;throw e;}
    return r.json();
  };
  function marketFilters(){
    return {page:view.pricePage,search:view.priceSearch,reviewPage:view.reviewPage,reviewSearch:view.reviewSearch};
  }
  async function show(market,nextView={}){
    const current=++generation;
    if(priceDialog?.open)priceDialog.close();
    // Clear previous scope before any async request. Ignore stale responses.
    main.textContent='Lecture serveur…';others.textContent='';
    if(typeof market!=='string'||(!/^[A-Z]{2}$/.test(market)&&market!=='ALL')){scope=null;view={};main.textContent='Périmètre non disponible.';return;}
    try{
      scope=market;view=nextView;
      const statuses={work:'arbitration',approved:'validated'};
      const req=market==='ALL'?{mode:'global',refinery:true,ui:{tab:view.tab,status:view.status,q:view.q},filters:{status:statuses[view.status],search:view.q},productRef:view.productRef}:{mode:'market',market,ui:{tab:view.tab,priceSearch:view.priceSearch,priceOpen:view.priceOpen,reviewSearch:view.reviewSearch,assortmentSearch:view.assortmentSearch,assortmentPage:view.assortmentPage},filters:marketFilters()};
      const r=await surface.load(fetchJson,req);
      if(current!==generation)return;
      main.innerHTML=r.body;others.innerHTML=r.others;
      if(market==='ALL'){enhanceRegistry(r.productImages||[]);if(r.globalProduct)void mountGlobalActions(current,r.globalProduct,r.globalCategories);else if(view.tab==='taxonomy')void mountTaxonomy(current,r.globalCategories);}
      if(nextView.restoreRegistryScroll){window.scrollTo?.(0,registryScroll);delete view.restoreRegistryScroll;}
      else if(nextView.productRef)window.scrollTo?.(0,0);
      if(market!=='ALL')void appendPriceEntry(current,market);
    }catch(e){if(current===generation){main.textContent='Lecture impossible ou accès refusé.';others.textContent='';}}
  }
  async function mountGlobalActions(version,product,categories){
    const base='/api/admin/workspaces/catalog',ref=product.productRef;
    if(product.denied||!product.available||!ref||ref!==view.productRef)return;
    const valid=()=>generation===version&&scope==='ALL'&&view.productRef===ref;
    const header=main.querySelector('.cg-detail-head');
    if(!header||!valid())return;
    const add=(parent,tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;parent.append(n);return n;};
    const slot=document.createElement('section');slot.className='panel km-global-catalog-actions';slot.dataset.globalCatalogActions='';header.after(slot);
    add(slot,'h2','Actions Catalogue global');
    const status=add(slot,'p','Vérification de l’autorisation d’écriture…');status.setAttribute('role','status');
    const current=()=>valid()&&slot.isConnected;
    const authority=async()=>{const result=await fetchJson(base+'?write_authority=1');return current()&&result.can_write===true;};
    try{if(!await authority()){if(current())status.textContent='Consultation uniquement : autorisation Catalogue requise.';return;}}
    catch{if(current())status.textContent='Autorisation d’écriture non vérifiée. Consultation uniquement.';return;}
    if(!current())return;status.textContent='Autorisation Catalogue vérifiée. Les décisions pays restent indépendantes.';
    const path=encodeURIComponent(ref),adapter=window.V43CatalogAdapter;
    const read=async()=>{if(!current())throw Error('Contexte modifié');const fresh=await adapter.loadDossier(fetchJson,ref);if(!current()||fresh.denied||!fresh.available||fresh.productRef!==ref)throw Error('Dossier non relu');return fresh;};
    const btn=(parent,label,fn)=>{const b=add(parent,'button',label);b.type='button';b.className='button';b.addEventListener('click',fn);return b;};
    const field=(parent,label,value,max)=>{const l=add(parent,'label',label),n=add(l,'textarea');n.setAttribute('aria-label',label);n.rows=3;if(max)n.maxLength=max;n.value=value||'';return n;};
    const candidate=d=>d.availability?.lifecycle_status==='candidate'&&d.availability?.is_active===false;
    let busy=false,uncertain=false;
    const run=async fn=>{
      if(busy||uncertain||!current())return;busy=true;deciding=true;
      const controls=[...slot.querySelectorAll('button,input,textarea,select')].map(n=>[n,n.disabled]);controls.forEach(([n])=>n.disabled=true);
      try{await fn();}catch(e){if(current()){status.textContent=e.message+' — relire la fiche avant de reprendre.';if(uncertain)btn(slot,'Actualiser la fiche',()=>void show('ALL',{...view,status:'all',q:'',productRef:ref}));}}
      finally{busy=false;deciding=false;if(current()&&!uncertain)controls.forEach(([n,disabled])=>{if(n.isConnected)n.disabled=disabled;});}
    };
    const write=async(url,body,verify,{endpoint=base,multipart=false,visual=false}={})=>{
      if(!await authority())throw Error('Autorisation Catalogue non confirmée');
      // One explicit POST. Even on a lost response, verify the exact resulting
      // dossier and never repeat the write automatically.
      let acknowledgement=false,receipt=null;
      try{const r=await fetch(endpoint+url,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(multipart?{}:{'Content-Type':'application/json'})},body:multipart?body:JSON.stringify(body)});const result=await r.json();acknowledgement=r.ok&&(visual?['VISUAL_FR_REVIEW_RECORDED','VIDEO_REVIEW_RECORDED','DEMONSTRATION_RECORDED','DEMONSTRATION_REMOVED'].includes(result.code):result.ok===true);if(acknowledgement)receipt=visual?result:result.result;}
      catch{/* readback below */}
      let after;
      try{after=await read();}catch{uncertain=true;throw Error('Résultat inconnu : aucun rejeu automatique');}
      if(!verify(after,receipt)){uncertain=true;throw Error('État attendu non confirmé : aucun rejeu automatique');}
      if(current())status.textContent=acknowledgement?'État enregistré et relu.':'État attendu relu ; accusé non confirmé.';
      // Require a fresh page before another write, because a product may have
      // left the selected registry filter or changed lifecycle.
      uncertain=true;
      if(current()){const reload=btn(slot,'Actualiser la fiche',()=>void show('ALL',{...view,status:'all',q:'',productRef:ref}));reload.focus();}
    };
    const editorial=add(slot,'details');add(editorial,'summary','Présentation éditoriale');
    const short=field(editorial,'Accroche boutique (240 caractères)',product.editorial?.short_description,240);
    btn(editorial,'Enregistrer l’accroche',()=>void run(async()=>{
      const value=short.value.trim();if((product.editorial?.short_description||'')===value){status.textContent='Aucun changement.';return;}
      await read();await write('/products/'+path+'/update',{editorial:{short_description:value}},d=>(d.editorial?.short_description||'')===value);
    }));
    const choose=(parent,label,options)=>{const l=add(parent,'label',label),n=add(l,'select');n.setAttribute('aria-label',label);for(const [value,title] of options){const o=add(n,'option',title);o.value=value;}return n;};
    const taxonomy=Array.isArray(categories)?categories.filter(c=>c.is_active===true&&typeof c.key==='string'&&Array.isArray(c.subcategories)&&c.subcategories.some(s=>s.is_active===true)): [];
    if(taxonomy.length&&product.availability?.lifecycle_status!=='rejected'){
      const section=add(slot,'details');add(section,'summary','Classement boutique');
      add(section,'p','Le classement boutique ne modifie ni la famille douanière ni les décisions des marchés.');
      const cat=choose(section,'Catégorie boutique',[['','Choisir…'],...taxonomy.map(c=>[c.key,c.label||c.key])]);
      const sub=choose(section,'Sous-catégorie boutique',[['','Choisir…']]);
      const sync=()=>{sub.replaceChildren();for(const [key,label] of [['','Choisir…'],...(taxonomy.find(c=>c.key===cat.value)?.subcategories||[]).filter(s=>s.is_active===true).map(s=>[s.key,s.label||s.key])]){const o=add(sub,'option',label);o.value=key;}};
      cat.value=product.identity?.boutique_category_key||'';sync();sub.value=product.identity?.boutique_subcategory_key||'';cat.addEventListener('change',sync);
      btn(section,'Enregistrer le classement',()=>void run(async()=>{
        const c=cat.value,s=sub.value;if(!taxonomy.some(x=>x.key===c&&x.subcategories.some(y=>y.key===s&&y.is_active===true)))throw Error('Paire de classement invalide');
        const before=await read();if(before.identity?.boutique_category_key===c&&before.identity?.boutique_subcategory_key===s){status.textContent='Aucun changement.';return;}
        await write('/products/'+path+'/classify',{category:c,subcategory:s},d=>d.identity?.boutique_category_key===c&&d.identity?.boutique_subcategory_key===s&&d.identity?.customs_category===before.identity?.customs_category);
      }));
    }
    const media=product.media?.gallery||[],eligible=media.filter(m=>m.media_id&&m.cover_eligible===true);
    if(eligible.length){
      const section=add(slot,'details');add(section,'summary','Photo de couverture');
      add(section,'p','Seuls les médias actifs dont le contrôle visuel est validé peuvent devenir la couverture.');
      const chosen=choose(section,'Photo de couverture',[['','Choisir…'],...eligible.map((m,i)=>[m.media_id,(m.alt||'Photo')+' · '+(i+1)])]);
      const preview=add(section,'div');const showPhoto=()=>{preview.replaceChildren();const m=eligible.find(x=>x.media_id===chosen.value);if(!m)return;try{const u=new URL(m.url);if(u.protocol==='https:'&&!u.username&&!u.password){const img=add(preview,'img');img.src=u.href;img.alt=m.alt||'Photo sélectionnée';img.referrerPolicy='no-referrer';img.className='km-catalog-cover-preview';}}catch{}};
      chosen.addEventListener('change',showPhoto);const cover=eligible.find(m=>m.display_order===-1);if(cover){chosen.value=cover.media_id;showPhoto();}
      btn(section,'Enregistrer la couverture',()=>void run(async()=>{
        const id=chosen.value,before=await read();if(!before.media?.gallery?.some(m=>m.media_id===id&&m.cover_eligible===true))throw Error('Média non éligible');
        if(before.media.gallery.some(m=>m.media_id===id&&m.display_order===-1)){status.textContent='Aucun changement.';return;}
        await write('/products/'+path+'/update',{editorial:{cover_media_id:id}},d=>d.media?.gallery?.some(m=>m.media_id===id&&m.display_order===-1)===true);
      }));
    }
    if(product.quality?.product_ref===ref&&typeof product.quality.frozen==='boolean'){
      const section=add(slot,'details');add(section,'summary','Qualité et gel des ventes');
      const q=product.quality;add(section,'p',q.frozen?'Ventes gelées globalement':'Aucun gel actif');
      add(section,'p','Les commandes déjà engagées restent inchangées. Un retour client ne déclenche pas automatiquement un gel.');
      if(q.activeHold)add(section,'p',[q.activeHold.reason,q.activeHold.comment].filter(Boolean).join(' · '));
      const note=field(section,'Remarque qualité','',2000);
      btn(section,'Enregistrer la remarque',()=>void run(async()=>{
        const comment=note.value.trim();if(comment.length<5)throw Error('Remarque : 5 caractères minimum');
        await read();await write('/products/'+path+'/quality/note',{comment},(d,r)=>r?.product_ref===ref&&r.action==='note'&&!!r.noted_at&&d.quality?.notes?.some(n=>n.note===comment&&new Date(n.created_at).getTime()===new Date(r.noted_at).getTime())===true);
      }));
      const reason=q.frozen?null:choose(section,'Motif de gel',[['','Choisir…'],['safety','Sécurité'],['defect','Défaut'],['repeated_returns','Retours répétés'],['quality_review','Contrôle qualité'],['other','Autre']]);
      const comment=field(section,q.frozen?'Motif de levée du gel':'Justification du gel','',2000);
      const confirmation=add(section,'label',q.frozen?'Je confirme la levée du gel global.':'Je confirme le gel des ventes sur tous les marchés.');const check=add(confirmation,'input');check.type='checkbox';
      btn(section,q.frozen?'Lever le gel':'Geler les ventes',()=>void run(async()=>{
        const c=comment.value.trim(),r=reason?.value;if(!check.checked||c.length<10||(!q.frozen&&!r))throw Error('Confirmation et justification explicite requises');
        const before=await read();if(before.quality?.frozen!==q.frozen)throw Error('État qualité modifié');
        const action=q.frozen?'release':'freeze';
        await write('/products/'+path+'/quality/'+action,{comment:c,...(reason?{reason:r}:{})},(d,receipt)=>{
          if(d.quality?.frozen!==!q.frozen||receipt?.product_ref!==ref||receipt.action!==action)return false;
          return q.frozen?d.quality.history?.some(h=>h.release_comment===c&&!!receipt.released_at&&new Date(h.released_at).getTime()===new Date(receipt.released_at).getTime())===true:d.quality.activeHold?.comment===c&&d.quality.activeHold?.reason===r&&!!receipt.frozen_at&&new Date(d.quality.activeHold.frozen_at).getTime()===new Date(receipt.frozen_at).getTime();
        });
      }));
    }
    const activeRecheck=d=>d.availability?.lifecycle_status==='active'&&d.availability?.is_active===true&&(!String(d.identity?.description_fr||'').trim()||d.identity?.needs_review===true||(d.identity?.content_source==='connector_raw'&&!/^fr(?:[-_]|$)/i.test(d.identity?.locale||'')));
    if(activeRecheck(product)){
      const french=add(slot,'details');add(french,'summary','Réexamen éditorial du produit actif');
      add(french,'p','Correction française uniquement : aucune nouvelle approbation, aucun changement de prix ou d’exposition.');
      const title=field(french,'Titre français du produit actif',product.identity?.title_fr),desc=field(french,'Description française du produit actif',product.identity?.description_fr);
      const l=add(french,'label','Je valide explicitement la présentation française.');const checked=add(l,'input');checked.type='checkbox';
      btn(french,'Valider la correction française',()=>void run(async()=>{
        const n=title.value.trim(),d=desc.value.trim();if(!checked.checked||!n||!d)throw Error('Titre, description et confirmation requis');
        if(!activeRecheck(await read()))throw Error('Réexamen non requis ou contexte modifié');
        await write('/refinery/'+path+'/prepare-fr',{name:n,description:d,decision:'accept'},fresh=>fresh.availability?.is_active===true&&fresh.availability?.lifecycle_status==='active'&&fresh.identity?.title_fr===n&&fresh.identity?.description_fr===d&&fresh.identity?.content_source==='manual'&&fresh.identity?.needs_review===false);
      }));
    }
    const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const mediaAuthority=async()=>{const r=await fetchJson(base+'?write_authority=media');return current()&&r.can_write===true;};
    if(candidate(product)&&product.media?.sourcing_linked===true){
      const section=add(slot,'details');add(section,'summary','Ajouter ou récupérer les médias');
      const info=add(section,'p','Vérification de la double autorisation…');
      try{
        if(await mediaAuthority()){
          info.textContent='Brouillon uniquement. Les médias ajoutés ne sont pas automatiquement certifiés.';
          const file=add(section,'input');file.type='file';file.accept='image/jpeg,image/png,image/webp,image/gif';file.setAttribute('aria-label','Image à téléverser');
          btn(section,'Téléverser l’image',()=>void run(async()=>{
            if(!file.files?.[0])throw Error('Sélectionnez une image');
            const before=await read();if(!candidate(before)||!await mediaAuthority())throw Error('Autorisation média non confirmée');
            const body=new FormData();body.append('image',file.files[0]);
            await write('/products/'+path+'/media',body,(d,r)=>!!r?.media_id&&d.media?.gallery?.some(m=>m.media_id===r.media_id&&m.url===r.image_url)===true,{multipart:true});
          }));
          btn(section,'Récupérer les médias de la source',()=>void run(async()=>{
            const before=await read();if(!candidate(before)||!await mediaAuthority())throw Error('Autorisation média non confirmée');
            const ids=new Set((before.media?.gallery||[]).map(m=>m.media_id));
            await write('/products/'+path+'/recover-source-media',{},(d,r)=>r?.product_ref===ref&&r.media_recovered>0&&d.media?.gallery?.some(m=>m.media_id&&!ids.has(m.media_id))===true);
          }));
        }else if(current())info.textContent='Double autorisation Catalogue et Sourcing requise.';
      }catch{if(current())info.textContent='Autorisation média indisponible.';}
    }
    if(!current())return;
    const clip=product.media?.video;
    if(uuid.test(product.media?.product_id||'')&&uuid.test(clip?.media_id||'')&&/^https:\/\//i.test(clip.url||'')){
      const section=add(slot,'details');add(section,'summary','Vidéo du fournisseur · '+({PENDING:'à valider',APPROVED:'validée',REJECTED:'refusée'}[clip.state]||clip.state));
      const player=add(section,'video');player.controls=true;player.preload='none';player.playsInline=true;player.poster=clip.poster_url||'';player.src=clip.url;player.className='km-catalog-review-image';
      const l=add(section,'label','J’ai regardé la vidéo en entier : c’est ce produit, sans prix, contact ni marque d’un autre vendeur.');const check=add(l,'input');check.type='checkbox';
      const decide=decision=>()=>void run(async()=>{
        if(decision==='APPROVED'&&!check.checked)throw Error('Confirmez avoir regardé la vidéo');
        await write('/'+encodeURIComponent(product.media.product_id)+'/media/'+encodeURIComponent(clip.media_id)+'/video-review',{decision,video_url:clip.url,confirmed:check.checked},(d,r)=>r?.state===decision&&d.media?.video?.state===decision,{endpoint:'/api/admin/catalog/approval-queue',visual:true});
      });
      if(clip.state!=='APPROVED')btn(section,'Valider la vidéo',decide('APPROVED'));
      if(clip.state!=='REJECTED')btn(section,'Refuser la vidéo',decide('REJECTED'));
    }
    const link=product.editorial?.demonstration_url||'';
    if(uuid.test(product.media?.product_id||'')&&(link||clip?.state!=='APPROVED')){
      const section=add(slot,'details');add(section,'summary','Lien de démonstration · '+(link?'en place':'aucun'));
      add(section,'p',clip?.state==='APPROVED'?'La vidéo du fournisseur est validée : le client voit la vidéo, pas ce lien.':'Seulement si le produit a besoin d’être expliqué. Le client voit « Voir la démonstration du produit ».');
      const address=field(section,'Adresse de la démonstration (https)',link,2000);
      const l=add(section,'label','J’ai ouvert ce lien : il montre ce type de produit, sans prix ni autre vendeur.');const check=add(l,'input');check.type='checkbox';
      const save=url=>void run(async()=>{
        if(url!==null&&(!/^https:\/\//i.test(url)||!check.checked))throw Error('Adresse https et confirmation requises');
        await write('/'+encodeURIComponent(product.media.product_id)+'/demonstration',{url,confirmed:check.checked},(d,r)=>(r?.code==='DEMONSTRATION_RECORDED'||r?.code==='DEMONSTRATION_REMOVED')&&(d.editorial?.demonstration_url||null)===(r.demonstration_url||null),{endpoint:'/api/admin/catalog/approval-queue',visual:true});
      });
      btn(section,'Enregistrer le lien',()=>save(address.value.trim()));
      if(link)btn(section,'Retirer le lien',()=>save(null));
    }
    if(uuid.test(product.media?.product_id||'')){
      const reviewable=media.filter(m=>uuid.test(m.media_id||'')&&m.source_media_id&&m.url&&m.option_values!==null);
      if(reviewable.length){
        const section=add(slot,'details');add(section,'summary','Contrôle visuel humain');
        const image=choose(section,'Média à contrôler',[['','Choisir…'],...reviewable.map((m,i)=>[m.media_id,(m.alt||'Photo')+' · '+(i+1)])]);
        const preview=add(section,'div'),presence=choose(section,'Texte dans l’image',[['','Choisir…'],['NONE','Aucun texte'],['PRESENT','Texte présent'],['UNREADABLE','Illisible / douteux']]);
        const transcription=field(section,'Transcription exacte',''),translation=field(section,'Traduction française vérifiée','');
        const l=add(section,'label','Je confirme avoir examiné cette image et cette variante.');const check=add(l,'input');check.type='checkbox';
        const sync=()=>{preview.replaceChildren();check.checked=false;presence.value='';transcription.value=translation.value='';const m=reviewable.find(x=>x.media_id===image.value);if(!m)return;const img=add(preview,'img');img.src=m.url;img.alt=m.alt||'Média à contrôler';img.referrerPolicy='no-referrer';img.className='km-catalog-review-image';add(preview,'p','Variante : '+JSON.stringify(m.option_values));};
        image.addEventListener('change',sync);
        btn(section,'Enregistrer la revue humaine',()=>void run(async()=>{
          const m=reviewable.find(x=>x.media_id===image.value),p=presence.value,t=transcription.value.trim(),f=translation.value.trim();
          if(!m||!check.checked||!['NONE','PRESENT','UNREADABLE'].includes(p)||(p==='PRESENT'&&(!t||!f)))throw Error('Examen, état et traduction si nécessaire requis');
          const before=await read();if(!before.media?.gallery?.some(x=>x.media_id===m.media_id&&x.source_media_id===m.source_media_id&&x.url===m.url&&JSON.stringify(x.option_values)===JSON.stringify(m.option_values)))throw Error('Source ou variante modifiée');
          const body={execution_mode:'HUMAN',source_media_id:m.source_media_id,source_url:m.url,option_values:m.option_values,text_presence:p,source_transcription:p==='PRESENT'?t:null,french_translation:p==='PRESENT'?f:null,french_presentation:p==='PRESENT'?{reviewed:true,kind:'caption',text:f}:null};
          await write('/'+encodeURIComponent(product.media.product_id)+'/media/'+encodeURIComponent(m.media_id)+'/visual-fr-review',body,(d,r)=>r?.media_id===m.media_id&&r.human_attestation===true&&d.media?.gallery?.some(x=>x.media_id===m.media_id&&x.source_media_id===m.source_media_id&&x.url===m.url&&x.review?.text_presence===p&&!!x.review.reviewed_at&&(p!=='PRESENT'||x.review.source_transcription===t&&x.review.french_translation===f))===true,{endpoint:'/api/admin/catalog/approval-queue',visual:true});
        }));
      }
    }
    if(candidate(product)&&product.media?.sourcing_linked===true&&uuid.test(product.media?.product_id||'')){
      // Fiche issue du Sourcing : code SKU puis fournisseur commandable. Routes existantes ; une ligne déjà faite n'est jamais réécrite.
      const pid=product.media.product_id,suppliersUrl='/api/purchasing/suppliers?active=true&product_id='+pid,skusUrl='/api/products/'+pid+'/skus';
      const links=async()=>{const [s,k]=await Promise.all([fetchJson(suppliersUrl),fetchJson(skusUrl)]);if(!current()||!Array.isArray(s)||!Array.isArray(k?.skus))throw Error('Rattachement non relu');return {suppliers:s,skus:k.skus.filter(x=>x.is_active)};};
      const before=await links().catch(()=>null);if(!current())return;
      const mapped=before?.suppliers.find(s=>s.matching_product_supplier_id),bare=before?.skus.length===1&&!before.skus[0].variant_combo&&!before.skus[0].sku?before.skus[0]:null;
      if(before&&(!mapped||bare)){
        const section=add(slot,'details');add(section,'summary','Rattachement fournisseur');
        add(section,'p','Sans code SKU ni fournisseur rattaché, la fiche ne peut pas être approuvée : le produit ne serait pas commandable.');
        const line=(label,type='text')=>{const l=add(section,'label',label),n=add(l,'input');n.type=type;n.setAttribute('aria-label',label);return n;};
        const code=bare?line('Code SKU KOMERCE'):null;
        const label=header.textContent||'',own=before.suppliers.filter(s=>s.name&&label.includes(s.name)).sort((a,b)=>b.name.length-a.name.length)[0];
        const supplier=mapped?null:choose(section,'Fournisseur',[['','Choisir…'],...before.suppliers.map(s=>[s.id,s.name])]);if(supplier&&own)supplier.value=own.id;
        const reference=mapped?null:line('Référence chez le fournisseur'),price=mapped?null:line('Prix fournisseur (AED)','number');if(price){price.min='0';price.step='any';}
        btn(section,'Rattacher',()=>void run(async()=>{
          const c=code?.value.trim(),r=reference?.value.trim(),amount=Number(price?.value);
          if(code&&!/^[A-Za-z0-9._-]{2,100}$/.test(c))throw Error('Code SKU : lettres, chiffres, point, tiret ou souligné');
          if(supplier&&(!supplier.value||!r||!(amount>0)))throw Error('Fournisseur, référence et prix AED positif requis');
          const fresh=await links();if(!candidate(await read())||!await authority())throw Error('Fiche ou autorisation modifiée');
          const post=async(url,body)=>{let ok=false;try{const x=await fetch(url,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(body)});ok=x.ok;if(!ok&&x.status<500)throw Object.assign(Error((await x.json().catch(()=>null))?.error||'Rattachement refusé'),{refused:true});}catch(e){if(e.refused)throw e;uncertain=true;}};
          if(code&&fresh.skus.some(x=>x.id===bare.id&&!x.sku))await post(skusUrl,{sku:c,stock:Number(bare.stock)||0,price_kmf:bare.price_kmf??null,is_active:true});
          if(supplier&&!fresh.suppliers.some(s=>s.matching_product_supplier_id))await post('/api/purchasing/suppliers/'+encodeURIComponent(supplier.value)+'/map',{product_id:pid,supplier_sku:r,supplier_price_aed:amount});
          const after=await links();uncertain=true;
          if((code&&!after.skus.some(x=>x.id===bare.id&&x.sku===c))||(supplier&&!after.suppliers.some(s=>s.id===supplier.value&&s.matching_product_supplier_id)))throw Error('Rattachement non confirmé par la relecture');
          status.textContent='Rattachement enregistré et relu.';btn(slot,'Actualiser la fiche',()=>void show('ALL',{...view,status:'all',q:'',productRef:ref})).focus();
        }));
      }
    }
    if(!current())return;
    if(candidate(product)){
      const french=add(slot,'details');add(french,'summary','Préparation française');
      const name=field(french,'Titre français',product.identity?.title_fr),description=field(french,'Description française',product.identity?.description_fr);
      btn(french,'Enregistrer le français',()=>void run(async()=>{
        const n=name.value.trim(),d=description.value.trim();if(!n||!d)throw Error('Titre et description requis');
        if(!candidate(await read()))throw Error('La fiche n’est plus un candidat inactif');
        await write('/approval/'+path+'/prepare-fr',{name:n,description:d},fresh=>candidate(fresh)&&fresh.identity?.title_fr===n&&fresh.identity?.description_fr===d&&fresh.identity?.content_source==='manual'&&fresh.identity?.needs_review===false);
      }));
      const approval=add(slot,'details');add(approval,'summary','Approbation Catalogue');
      add(approval,'p','Contrôler les prérequis, relire la fiche, puis approuver. Aucun prix ni marché ne sera activé.');
      const proof=add(approval,'p','Contrôle non effectué.');proof.setAttribute('role','status');
      const confirmLabel=add(approval,'label','Je confirme avoir relu le titre, la description, les médias et le classement.');const check=add(confirmLabel,'input');check.type='checkbox';check.disabled=true;
      const approve=btn(approval,'Valider le Catalogue',()=>void run(async()=>{
        if(!check.checked||!candidate(await read()))throw Error('Fiche ou confirmation invalide');
        if(!await diagnose())throw Error('Prérequis non confirmés');
        await write('/approval/'+path+'/approve',{},d=>d.availability?.lifecycle_status==='active'&&d.availability?.is_active===true);
      }));approve.disabled=true;
      const diagnose=async()=>{const data=await fetchJson(base+'?diagnose_product_ref='+path);if(!current())throw Error('Contexte modifié');const ok=data.product_ref===ref&&data.phase==='catalog_approval'&&data.certification?.certified===true;proof.textContent=ok?'Prérequis techniques satisfaits.':('Prérequis non démontrés : '+(data.certification?.reasons||[]).join(' · '));return ok;};
      btn(approval,'Contrôler les prérequis',async()=>{if(busy||uncertain||!current())return;check.checked=false;check.disabled=approve.disabled=true;busy=true;deciding=true;try{check.disabled=!await diagnose();}catch{proof.textContent='Contrôle indisponible.';}finally{busy=false;deciding=false;}});
      check.addEventListener('change',()=>{approve.disabled=!check.checked||check.disabled;});
      for(const b of main.querySelectorAll('button[disabled]'))if(b.textContent.trim()==='Approuver la fiche')b.remove();
    }
  }
  async function mountTaxonomy(version,categories){
    const base='/api/admin/workspaces/catalog',adapter=window.V43CatalogAdapter;
    const valid=()=>generation===version&&scope==='ALL'&&view.tab==='taxonomy'&&!view.productRef;
    const authority=async()=>{const r=await fetchJson(base+'?write_authority=1');return valid()&&r.can_write===true;};
    if(!Array.isArray(categories)||!valid())return;
    const add=(parent,tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;parent.append(n);return n;};
    const slot=document.createElement('section');slot.className='panel km-global-catalog-actions';slot.dataset.nativeTaxonomy='';
    const previous=[...main.querySelectorAll('.cg-panel')].find(n=>n.querySelector('h2')?.textContent==='Taxonomie boutique');
    if(!previous)return;
    const status=add(slot,'p','');status.setAttribute('role','status');
    try{if(!await authority())return;}catch{return;}
    if(!valid())return;
    previous.replaceWith(slot);const title=add(slot,'h2','Taxonomie boutique');slot.insertBefore(title,status);
    add(slot,'p','Clés stables, libellés, activation. Référentiel global, sans duplication pays ni suppression physique.');
    const current=()=>valid()&&slot.isConnected;
    const button=(parent,label,fn)=>{const n=add(parent,'button',label);n.type='button';n.className='button';n.addEventListener('click',fn);return n;};
    const field=(parent,label,value='',max=80)=>{const l=add(parent,'label',label),n=add(l,'input');n.setAttribute('aria-label',label);n.value=value;n.maxLength=max;return n;};
    const read=async()=>{const r=await adapter.loadGlobal(fetchJson,{});if(!current()||r.denied||!r.available||!Array.isArray(r.categories))throw Error('Référentiel non relu');return r.categories;};
    let busy=false,uncertain=false;
    const reload=()=>button(slot,'Actualiser la taxonomie',()=>void show('ALL',{...view,tab:'taxonomy',productRef:null}));
    async function write(url,body,verify,beforeCheck){
      if(busy||uncertain||!current())return;busy=true;deciding=true;
      const controls=[...slot.querySelectorAll('button,input')].map(n=>[n,n.disabled]);controls.forEach(([n])=>n.disabled=true);
      try{
        const before=await read();if(!beforeCheck(before)||!await authority())throw Error('État ou autorisation modifié');
        let acknowledged=false;
        try{const response=await fetch(base+url,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify(body)});const result=await response.json();acknowledged=response.ok&&result.ok===true;}catch{}
        uncertain=true;
        const after=await read();if(!verify(after))throw Error('État attendu non confirmé : aucun rejeu automatique');
        if(current())status.textContent=acknowledged?'Référentiel enregistré et relu.':'État attendu relu ; accusé non confirmé.';
      }catch(e){if(current())status.textContent=e.message;}
      finally{busy=false;deciding=false;if(current()){if(uncertain)reload();else controls.forEach(([n,disabled])=>{if(n.isConnected)n.disabled=disabled;});}}
    }
    const keyValid=k=>/^[a-z0-9][a-z0-9_-]{0,79}$/.test(k);
    const find=(rows,key)=>rows.find(c=>c.key===key);
    const child=(rows,key,sub)=>find(rows,key)?.subcategories?.find(s=>s.key===sub);
    function create(parent,cat){
      const section=add(parent,'details');add(section,'summary',cat?'Ajouter une sous-catégorie':'Créer une catégorie');
      const key=field(section,'Clé stable'),label=field(section,'Libellé');
      button(section,cat?'Créer la sous-catégorie':'Créer la catégorie',()=>{
        const k=key.value.trim(),l=label.value.trim();if(!keyValid(k)||!l){status.textContent='Clé stable et libellé requis.';return;}
        const target=rows=>cat?child(rows,cat.key,k):find(rows,k),url=cat?'/categories/'+encodeURIComponent(cat.key)+'/subcategories':'/categories';
        void write(url,{key:k,label:l},rows=>target(rows)?.label===l&&target(rows)?.is_active===true,rows=>!target(rows)&&(!cat||find(rows,cat.key)?.is_active===true));
      });
    }
    function edit(parent,row,cat){
      const target=rows=>cat?child(rows,cat.key,row.key):find(rows,row.key),url='/categories/'+encodeURIComponent(cat?cat.key:row.key)+(cat?'/subcategories/'+encodeURIComponent(row.key):'');
      const group=add(parent,'div');group.className='km-taxonomy-entry';
      const label=field(group,'Libellé · '+row.key,row.label||'');
      add(group,'p',row.is_active===true?'Actif':row.is_active===false?'Inactif':'État non disponible');
      button(group,'Enregistrer le libellé',()=>{const l=label.value.trim();if(!l||l===row.label){status.textContent='Libellé inchangé ou vide.';return;}void write(url+'/update',{label:l},rows=>target(rows)?.label===l,rows=>target(rows)?.label===row.label);});
      if(typeof row.is_active==='boolean'){
        const l=add(group,'label','Je confirme '+(row.is_active?'la désactivation':'la réactivation')+' de '+row.key);const check=add(l,'input');check.type='checkbox';
        button(group,row.is_active?'Désactiver':'Réactiver',()=>{
          if(!check.checked){status.textContent='Confirmation explicite requise.';return;}
          void write(url+(row.is_active?'/deactivate':'/update'),row.is_active?{}:{is_active:true},rows=>target(rows)?.is_active===!row.is_active,rows=>target(rows)?.is_active===row.is_active);
        });
      }
    }
    create(slot,null);
    for(const category of categories){
      if(!keyValid(category.key||''))continue;
      const section=add(slot,'details');add(section,'summary',(category.label||category.key)+' · '+category.key+' · '+(category.is_active===true?'Actif':category.is_active===false?'Inactif':'Non disponible'));
      edit(section,category,null);if(category.is_active===true)create(section,category);
      for(const sub of category.subcategories||[]){if(!keyValid(sub.key||''))continue;const detail=add(section,'details');add(detail,'summary',sub.label||sub.key);edit(detail,sub,category);}
    }
  }
  function enhanceRegistry(images){
    const rows=main.querySelectorAll?.('.cg-table tbody tr')||[];
    for(const row of rows){
      const action=row.querySelector('button[data-catalog-read="product"][data-catalog-ref]');
      const identity=row.querySelector('.cg-product');if(!action||action.disabled||!identity)continue;
      const title=identity.querySelector('b');if(!title)continue;
      const link=document.createElement('button');link.type='button';link.className='km-product-link';
      link.dataset.catalogRead='product';link.dataset.catalogRef=action.dataset.catalogRef;
      const media=images.find(x=>x.ref===link.dataset.catalogRef);
      if(media?.url){try{const u=new URL(media.url);if(u.protocol==='https:'&&!u.username&&!u.password){const img=document.createElement('img');img.src=u.href;img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';link.append(img);}}catch{}}
      const copy=identity.querySelector('div');if(copy){link.append(copy);identity.replaceWith(link);action.remove();}
    }
  }
  window.addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==window.parent||e.data?.type!=='km-v43-catalog-market')return;
    const requested=e.data.market;
    const current=++generation;
    if(priceDialog?.open)priceDialog.close();
    const previous=shellMarket;
    shellMarket=requested;
    if(requested!=='ALL'){void show(requested,requested===scope?view:{});return;}
    main.textContent='Lecture serveur…';others.textContent='';
    fetchJson('/api/market-delegation/session/capabilities').then(caps=>{
      if(current!==generation)return;
      const codes=window.V43CatalogAdapter.scopes(caps);
      const market=caps.role==='admin'?'ALL':previous===requested&&codes.includes(scope)?scope:codes[0];
      return show(market,market===scope?view:{});
    }).catch(()=>{if(current===generation){scope=null;main.textContent='Lecture impossible ou accès refusé.';}});
  });
  async function appendPriceEntry(current,market){
    if(!scope||scope==='ALL'||scope!==market||!others.innerHTML)return;
    const details=others.querySelector('details');
    // Dans le back-office V44, le prix se décide dans la fiche : onglets « À publier » et « En vente ».
    if(!details||new URLSearchParams(globalThis.location?.search).has('v44_shell'))return;
    let caps;
    try{caps=await fetchJson('/api/market-delegation/session/capabilities');}catch{return;}
    if(current!==generation||scope!==market||!details.isConnected)return;
    const held=new Set((caps.markets||[]).find(m=>m.market_code===market)?.capabilities||[]);
    // Canonical pricing list itself checks the same three capabilities before any decision.
    if(!['pricing.decide','pricing.activate','catalog.expose'].every(c=>held.has(c)))return;
    const host=others.ownerDocument?.getElementById('main')?.querySelector('[data-market-price-entry-host]')||details;
    if(host.querySelector('[data-v44-price-entry]'))return;
    for(const [label,open] of [['Décider les prix pays',openPricing]]){
      const entry=document.createElement('button');
      entry.type='button';
      entry.className='button';
      entry.textContent=label;
      entry.setAttribute('data-v44-price-entry','');
      entry.addEventListener('click',()=>void open());
      host.append(entry);
    }
  }
  let pricingAssets;
  async function openPricing(){
    if(deciding||priceDialog?.open||!scope||scope==='ALL')return;
    const selected=scope,v=generation,adapter=window.V43CatalogAdapter;
    let component;
    const dialog=document.createElement('dialog'),root=document.createElement('div'),status=document.createElement('p'),close=document.createElement('button');
    priceDialog=dialog;
    close.type='button';close.textContent='Fermer';status.setAttribute('role','status');
    let revision=0,locked=false,closed=false,dirty=false;
    const current=()=>!closed&&v===generation&&scope===selected&&root.isConnected;
    const notice=message=>{if(current())status.textContent=message;};
    close.addEventListener('click',()=>{if(!locked)dialog.close();});
    dialog.addEventListener('cancel',e=>{if(locked)e.preventDefault();});
    dialog.addEventListener('close',()=>{closed=true;revision++;dialog.remove();if(priceDialog===dialog)priceDialog=null;if(v===generation&&dirty)void show(selected,{...view,priceOpen:true});},{once:true});
    root.id='market-catalog-root';root.dataset.workspaceKind='market-catalog';dialog.className='km-market-price-dialog';
    dialog.append(close,status,root);document.body.append(dialog);dialog.showModal();
    async function render(filters={}){
      if(!current())return;
      const serial=++revision;
      root.textContent='Lecture serveur…';
      view={...view,pricePage:filters.page??view.pricePage,priceSearch:filters.search??view.priceSearch,priceOpen:true};
      const valid=()=>current()&&serial===revision;
      const read=async url=>{if(!valid())throw Error('Contexte modifié');const data=await fetchJson(url);if(!valid())throw Error('Contexte modifié');return data;};
      try{
        const data=await adapter.loadMarketPayload(read,selected,marketFilters());
        if(!valid())return;
        if(data.denied||data.ready_to_sell?.market?.code!==selected||data.ready_to_sell.market.currency!==data.market.currency){root.textContent='Accès ou lecture des prix indisponible.';return;}
        const request=async(url,options={})=>{
          if(!valid())throw Error('Contexte modifié');
          const method=options.method||'GET';
          const prefix='/api/admin/workspaces/pricing/market/'+encodeURIComponent(selected)+'/products/';
          const catalog='/api/market-delegation/markets/'+encodeURIComponent(selected)+'/catalog/';
          const pricing=url.startsWith(prefix)&&/^[^/]+\/local-price(?:\/(?:price-preview|activate|change-active))?$/.test(url.slice(prefix.length));
          const exposure=url.startsWith(catalog)&&/^(?:exposure\/[^/]+|review\/[^/]+\/validate)$/.test(url.slice(catalog.length));
          if(!pricing&&!exposure)throw Error('Route hors périmètre du prix pays');
          const mutation=method!=='GET'&&!url.endsWith('/price-preview');
          if(mutation){if(!locked)throw Error('Décision inactive');dirty=true;}
          const response=await fetch(url,{method,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','Content-Type':'application/json'},body:options.body==null?undefined:JSON.stringify(options.body)});
          const body=await response.json();
          if(!valid())throw Error('Contexte modifié');
          if(!response.ok||(mutation&&body?.ok!==true&&body?.success!==true))throw Object.assign(Error(body?.error||'Accusé indisponible'),{status:response.status,code:body?.code});
          return body;
        };
        root.textContent='';
        component.render({root,payload:data,marketCode:selected,request,feedback:notice,initialSearch:view.priceSearch||'',
          navigate:filters=>{if(!locked)void render(filters);},reload:()=>render(),
          beginDecision:()=>{if(!valid()||locked)return false;locked=true;close.disabled=true;return true;},
          endDecision:()=>{locked=false;close.disabled=false;},
          verify:expected=>adapter.verifyPrice(read,{market:selected,...expected}),
          recover:async()=>{if(valid()){notice('Décision non confirmée. Lecture serveur actualisée avant reprise.');await render();}}});
      }catch{if(valid())root.textContent='Lecture des prix impossible. Fermez puis rouvrez le dossier.';}
    }
    try {
      pricingAssets ||= (async()=>{
        const load=(tag,url)=>new Promise((resolve,reject)=>{const el=document.createElement(tag);el.onload=resolve;el.onerror=()=>{el.remove();reject(Error('Ressource de prix indisponible'));};if(tag==='link'){el.rel='stylesheet';el.href=url;}else el.src=url;document.head.append(el);});
        await load('link','/dashboards/canonical/css/market-catalog-pricing-list.css');
        if(!window.KomerceMarketReadyToSell)await load('script','/dashboards/canonical/js/market-ready-to-sell.js');
        if(!window.KomerceMarketCatalogPricingList)await load('script','/dashboards/canonical/js/market-catalog-pricing-list.js');
      })().catch(error=>{pricingAssets=null;throw error;});
      await pricingAssets;
      component=window.KomerceMarketCatalogPricingList;
      if(current())await render();
    } catch {notice('Actions de prix indisponibles. Fermez puis rouvrez le dossier.');}
  }
  function receiptMatches(proof,record){
    const row=proof?.receipt;
    return proof?.market?.code===record.market&&proof.idempotency_key===record.key&&row?.location==='KM_MAIN'
      &&Object.entries(record.body).every(([key,value])=>(row[key]??null)===value)
      &&Number.isSafeInteger(row.qty_before)&&Number.isSafeInteger(row.qty_after)
      &&row.qty_after-row.qty_before===record.body.qty_received;
  }
  async function openLocalOffer(){
    if(deciding||priceDialog?.open||!scope||scope==='ALL')return;
    const selected=scope,v=generation;
    const dialog=document.createElement('dialog'),root=document.createElement('div'),status=document.createElement('p'),resume=document.createElement('button'),close=document.createElement('button');
    let component;
    root.className='kmc-workspace';priceDialog=dialog;
    close.type=resume.type='button';close.textContent='Fermer';resume.textContent='Relire / reprendre la réception';resume.hidden=true;status.setAttribute('role','status');
    let busy=false,closed=false,dirty=false,actor=null,storage=null,locks=null,storeKey=null,revision=0;
    const current=()=>!closed&&v===generation&&scope===selected&&root.isConnected;
    const note=message=>{if(current())status.textContent=message;};
    const base='/api/markets/'+encodeURIComponent(selected)+'/local-stock';
    const offerBase='/api/market-delegation/markets/'+encodeURIComponent(selected)+'/local-offer/';
    const identity=async()=>{
      if(!current())throw Error('Contexte modifié');
      const me=await fetchJson('/api/auth/me');
      if(!current()||!me?.id||(actor&&actor!==me.id))throw Error('Acteur modifié.');
      return me.id;
    };
    const pending=()=>{
      if(!storage)return null;
      const raw=storage.getItem(storeKey);if(!raw)return null;
      const p=JSON.parse(raw);
      if(p?.actor!==actor||p.market!==selected||typeof p.key!=='string'||!p.body)throw Error('Réception locale incohérente : intervention nécessaire.');
      return p;
    };
    const sync=()=>{try{resume.hidden=!pending();}catch(e){note(e.message);resume.hidden=true;}};
    const save=p=>{storage.setItem(storeKey,JSON.stringify(p));sync();};
    const raw=async(url,options={})=>{
      if(!current())throw Error('Contexte modifié');
      const response=await fetch(url,{method:options.method||'GET',credentials:'same-origin',cache:'no-store',
        headers:{Accept:'application/json',...(options.headers||{}),...(options.body==null?{}:{'Content-Type':'application/json'})},
        body:options.body==null?undefined:JSON.stringify(options.body)});
      const body=await response.json().catch(()=>null);
      if(!current())throw Error('Contexte modifié');
      if(!response.ok||!body)throw Object.assign(Error(body?.error||'Réponse indisponible'),{status:response.status,code:body?.code});
      return body;
    };
    const read=async url=>{
      const data=await raw(url);
      if(url!=='/api/admin/dashboard/context'&&data?.market?.code!==selected)throw Error('Périmètre relu divergent.');
      return data;
    };
    const proof=async p=>{
      await identity();
      try{
        const result=await raw(base+'/receipts/'+encodeURIComponent(p.key),{headers:{'X-Local-Stock-Actor':actor}});
        if(!receiptMatches(result,p))throw Error('Preuve de réception divergente.');
        return result;
      }catch(e){if(e.status===404)return null;throw e;}
    };
    async function settle(p,{replay=false}={}){
      let confirmed=await proof(p);
      if(!confirmed){
        if(p.ack)throw Error('Accusé enregistré, preuve non retrouvée. Aucun nouveau POST.');
        if(replay&&!window.confirm('Reprendre exactement la réception '+p.body.proof_ref+' : '+p.body.qty_received+' article(s), '+(p.label||'produit '+p.body.product_id)+' ?'))throw Error('Reprise annulée.');
        await identity();
        let reply;
        try{
          reply=await raw(base+'/receipts',{method:'POST',headers:{'Idempotency-Key':p.key,'X-Local-Stock-Actor':actor},body:p.body});
        }catch(e){
          // Even after a lost response, attempt the exact proof; never issue a second POST automatically.
          confirmed=await proof(p);
          if(!confirmed)throw e; // Absence of proof is not a terminal decision, even on 4xx.
        }
        if(reply){p={...p,ack:true};save(p);}
        if(!confirmed)confirmed=await proof(p);
      }
      if(!confirmed)throw Error('Réception non confirmée. Conservez la clé et relisez avant reprise.');
      await read(base); // refresh the current pool, not a reconstruction of the receipt from its balance
      await identity();
      if(JSON.stringify(pending())!==JSON.stringify(p))throw Error('Préparation locale modifiée.');
      storage.removeItem(storeKey);sync();dirty=true;note('Réception relue dans l’audit du marché : '+p.body.proof_ref+'.');
      return confirmed.receipt;
    }
    const begin=()=>{if(busy||!current())throw Error('Une opération est déjà en cours.');busy=true;close.disabled=resume.disabled=true;};
    const end=()=>{busy=false;close.disabled=resume.disabled=false;sync();};
    const receipt=async options=>{
      if(!storage||!locks||!storeKey)throw Error('Reprise sécurisée indisponible.');
      begin();
      try{
        return await locks.request(storeKey,{mode:'exclusive'},async()=>{
          await identity();
          if(pending())throw Error('Une réception est en attente. Utilisez la reprise dédiée.');
          const x=options.body||{},key=options.headers?.['Idempotency-Key'];
          const body={product_id:x.product_id,sku_id:x.sku_id??null,relais_id:x.relais_id,qty_received:x.qty_received,proof_ref:String(x.proof_ref||'').trim(),note:x.note==null?null:String(x.note).slice(0,500)};
          if(!key||!body.product_id||!body.relais_id||!Number.isSafeInteger(body.qty_received)||body.qty_received<1||body.qty_received>1000000||!body.proof_ref||body.proof_ref.length>200)throw Error('Réception incomplète.');
          if(!window.confirm('Confirmer la réception '+body.proof_ref+' : '+body.qty_received+' article(s), '+(options.label||'produit '+body.product_id)+' ?'))throw Error('Réception annulée.');
          const p={actor,market:selected,key,body,label:String(options.label||'').slice(0,200),ack:false};save(p);
          return settle(p);
        });
      }finally{end();}
    };
    async function render(){
      const serial=++revision;
      root.replaceChildren();
      const requestImpl=async(url,options={})=>{
        if(!current()||serial!==revision)throw Error('Contexte modifié');
        const method=options.method||'GET';
        if(method==='GET'&&(url==='/api/admin/dashboard/context'||url===base||url.startsWith(base+'/products?search=')||url===offerBase+'services'||url===offerBase+'physical-offers'))return read(url);
        if(method==='POST'&&url===base+'/receipts')return receipt(options);
        const stock=url.startsWith(base+'/')&&/^[^/]+\/exposure$/.test(url.slice(base.length+1));
        const match=url.startsWith(offerBase)?/^(services|physical-offers)\/([^/]+)$/.exec(url.slice(offerBase.length)):null;
        if(method!=='PUT'||(!stock&&!match))throw Error('Route hors périmètre.');
        begin();
        try{
          await identity();
          const expected=options.body?.commercial_exposure;
          if(!['ENABLED','DISABLED'].includes(expected))throw Error('Décision invalide.');
          const id=decodeURIComponent(stock?url.slice(base.length+1).split('/')[0]:match[2]);
          const result=await raw(url,options);
          if(result.success!==true)throw Error('Accusé incomplet.');
          const data=await read(stock?base:offerBase+match[1]);
          const rows=stock?data.stock:match[1]==='services'?data.services:data.physical_offers;
          const item=rows?.find(row=>String(stock?row.product_id:row.id)===id&&(!stock||row.location==='KM_MAIN'));
          if(item?.commercial_exposure!==expected)throw Error('Exposition non confirmée par la relecture.');
          dirty=true;note('Exposition relue sur le marché '+selected+'.');return result;
        }catch(e){
          // A stale row cannot offer a second mutation after an uncertain result.
          revision++;root.replaceChildren();note('Décision non confirmée. Fermez puis rouvrez pour relire.');throw e;
        }finally{end();}
      };
      await component.mount({root,marketCode:selected,requestImpl,receiptReady:Boolean(storage&&locks&&storeKey)});
      if(current()&&serial===revision&&!root.childElementCount)note('Offres locales indisponibles pour ce marché.');
    }
    close.addEventListener('click',()=>{if(!busy)dialog.close();});
    dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
    dialog.addEventListener('close',()=>{closed=true;revision++;dialog.remove();if(priceDialog===dialog)priceDialog=null;if(v===generation&&dirty)void show(selected,{...view,priceOpen:true});},{once:true});
    resume.addEventListener('click',async()=>{
      try{begin();try{
        await locks.request(storeKey,{mode:'exclusive'},async()=>{await identity();const p=pending();if(p)await settle(p,{replay:true});});
        if(current())await render();
      }finally{end();}}catch(e){note(e.message);}
    });
    dialog.append(close,resume,status,root);others.querySelector('details').append(dialog);dialog.showModal();
    try{
      actor=await identity();
      try{storage=window.localStorage;locks=window.navigator?.locks;storeKey='km-v43-local-receipt:'+actor+':'+selected;storage.getItem(storeKey);if(typeof locks?.request!=='function')locks=null;}catch{storage=null;locks=null;}
      if(!current())return;
      const legacy=await window.V43B5LegacyFrame(root,'Offres et stock locaux',['market-team'],['admin-context','market-local-offer']);
      component=legacy.KomerceMarketLocalOffer;
      if(current()){sync();await render();}
    }catch(e){note(e.message);}
  }
  async function decide(button){
    if(deciding||!scope||scope==='ALL'||(!others.contains(button)&&!main.contains(button)))return;
    const { marketDecision:action, productId:id }=button.dataset;
    const message={enable:'Exposer ce produit sur le marché ?',disable:'Masquer ce produit sur le marché ?',
      validate:'Valider et exposer ce produit sur le marché ? La première validation peut aussi publier sa fiche globale.'}[action];
    if(!message||!window.confirm(message))return;
    const selected=scope;
    const current=generation;
    const adapter=window.V43CatalogAdapter;
    const requests=[...others.querySelectorAll('[data-market-decision]'),...main.querySelectorAll('[data-market-decision]')];
    requests.forEach(control=>{control.disabled=true;});
    deciding=true;
    const requestJson=async(url,method,body)=>{
      if(current!==generation)throw Error('Périmètre modifié');
      const response=await fetch(url,{method,credentials:'same-origin',headers:{
        Accept:'application/json','Content-Type':'application/json',
      },body:JSON.stringify(body)});
      const payload=await response.json();
      if(!response.ok||payload?.success!==true){
        const error=new Error(payload?.error||'Accusé de réception indisponible.');
        error.status=response.status;
        throw error;
      }
    };
    let feedback;
    try{
      const result=await adapter.decide(fetchJson,requestJson,{market:selected,id,action,filters:marketFilters()});
      if(current!==generation)return;
      const rendered=surface.renderMarket(result.current,view);
      main.innerHTML=rendered.body;others.innerHTML=rendered.others;
      void appendPriceEntry(current,selected);
      feedback=result.refused?'Ce geste est indisponible sur ce produit.'
        :[result.feedback,result.confirmed?'État relu sur le marché.':'État attendu non confirmé par la relecture.'].filter(Boolean).join(' ');
    }catch{
      if(current!==generation)return;
      feedback='Relecture impossible. Actualisez le catalogue avant de reprendre.';
    }finally{
      deciding=false;
      if(current===generation&&feedback){
        const status=document.createElement('p');
        status.className='note';status.setAttribute('role','status');status.textContent=feedback;
        main.prepend(status);
      }
    }
  }
  const marketClick=event=>{
    const button=event.target.closest?.('[data-market-decision]');
    if(button&&!button.disabled){void decide(button);return;}
    const pageButton=event.target.closest?.('[data-catalog-queue-page]');
    if(!pageButton||pageButton.disabled||deciding||!scope||scope==='ALL')return;
    const {catalogQueue:kind,catalogQueuePage}=pageButton.dataset;
    if(!['price','review','assortment'].includes(kind))return;
    const page=Number(catalogQueuePage);
    if(Number.isSafeInteger(page)&&page>=1&&page<=10000)
      void show(scope,{...view,[kind+'Page']:page,priceOpen:true});
  };
  others.addEventListener('click',marketClick);main.addEventListener('click',marketClick);
  const marketSearch=event=>{
    if(!event.target.matches('[data-catalog-queue-search]'))return;
    event.preventDefault();
    if(deciding||!scope||scope==='ALL')return;
    const kind=event.target.dataset.catalogQueueSearch;
    if(!['price','review','assortment'].includes(kind))return;
    const search=event.target.elements.namedItem('search').value.trim().slice(0,120);
    void show(scope,{...view,[kind+'Search']:search,[kind+'Page']:1,priceOpen:true});
  };
  others.addEventListener('submit',marketSearch);main.addEventListener('submit',marketSearch);
  document.addEventListener('click',e=>{
    const el=e.target.closest?.('[data-catalog-read]');
    if(!el||el.disabled||!main.contains(el)||!scope||deciding)return;
    const action=el.getAttribute('data-catalog-read');
    if(scope==='ALL'){
      if(action==='registry'||action==='taxonomy')void show(scope,{...view,tab:action,productRef:null});
      else if(action==='back')void show(scope,{...view,tab:'registry',productRef:null,restoreRegistryScroll:true});
      else if(action==='search')search();
      else if(action==='reset')void show(scope,{tab:'registry',q:'',status:'all'});
      else if(action==='status')setStatus(el.dataset.catalogStatus);
      else if(action==='product'){
        const ref=el.getAttribute('data-catalog-ref');if(!ref)return;registryScroll=window.scrollY||0;
        let open=null;try{if(window.parent!==window&&new URLSearchParams(location.search).get('v44_shell')==='1')open=window.frameElement?.__v44OpenCatalogueProduct;}catch{}
        if(typeof open==='function'){
          const captured=generation,previous={...view,tab:'registry',productRef:null};
          const unchanged=()=>generation===captured&&scope==='ALL';
          // A denied or stale V44 opening never silently routes to the old dossier.
          open(ref,{onReturn:()=>{if(unchanged())void show('ALL',{...previous,restoreRegistryScroll:true});},onTechnical:()=>{if(unchanged())void show('ALL',{...previous,productRef:ref});}});return;
        }
        void show(scope,{...view,tab:'registry',productRef:ref});
      }
    }else if(action==='market-tab'){
      const tab=el.getAttribute('data-catalog-tab');
      if(!deciding&&['Assortiment','Marchés & prix','Produits entrants','À revoir','Masqués','Suspendus'].includes(tab))void show(scope,{...view,tab,assortmentPage:1});
    }
  });
  function search(){
    if(scope!=='ALL'||!main.querySelector('#cg-q'))return;
    void show(scope,{...view,tab:'registry',productRef:null,q:main.querySelector('#cg-q').value.trim()});
  }
  function setStatus(status){
    if(scope!=='ALL'||!['all','work','approved'].includes(status))return;
    void show(scope,{...view,tab:'registry',productRef:null,status});
  }
  main.addEventListener('keydown',e=>{if(e.target.id==='cg-q'&&e.key==='Enter'){e.preventDefault();search();}});
  main.addEventListener('change',e=>{if(e.target.matches('select[data-catalog-status]'))setStatus(e.target.value);});
  // No default market, no implicit global read. Wait for trusted shell selection.
  main.textContent='Périmètre en attente.';
  window.parent.postMessage({type:'km-v43-catalog-ready'},location.origin);
})();
