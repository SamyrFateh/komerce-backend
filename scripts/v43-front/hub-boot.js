/** Démarrage du module Hub V43 : session et lectures sur le serveur, rendu de la maquette ; gestes (lot C) par V43HubWriter puis RELECTURE complète. Refus ou échec : message neutre, aucune donnée de remplacement. */
(async function () {
  'use strict';
  const app = document.getElementById('app');
  const fetchJson = async url => {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
    if (!r.ok) { const e = new Error(url + ' -> ' + r.status); e.status = r.status; throw e; }
    return r.json();
  };
  try {
    const state = await window.V43HubAdapter.load(fetchJson);
    if (state.denied) { app.innerHTML = '<section class="card"><h2>Poste non disponible</h2><p class="muted">Ce rôle n’a pas accès au Hub.</p></section>'; return; }
    const query = location.search ? new URLSearchParams(location.search) : null;
    const step = query?.get('recette'), marketRef = query?.get('market'), orderRef = query?.get('order');
    const recipeBox = query?.get('box'), recipeShipment = query?.get('shipment');
    if (query?.has('recette')) {
      const match = list => list?.some(row => row.market === marketRef && row.reference === orderRef);
      const H = state._hub;
      const boxes = H?.boxes?.filter(box => box.market === marketRef && box.contents.some(line => line.order === orderRef)) || [];
      const exact = step === 'G06' ? (state.boardOnly ? match(state.rows)
        : H?.markets.includes(marketRef) && (match(state._recipeOrders) || boxes.length || H.fillable.some(line => line.market===marketRef&&line.order===orderRef)))
        : step === 'G07' && H?.markets.includes(marketRef) && boxes.some(box => box.reference === recipeBox && box.shipment === recipeShipment)
          && H.shipments.some(ship => ship.market === marketRef && ship.reference === recipeShipment);
      if (!exact) {
        app.textContent = 'Dossier Hub indisponible dans ce périmètre.';
        return;
      }
      const context = document.createElement('p');
      context.setAttribute('role','status');
      context.textContent = step + ' · ' + marketRef + ' · ' + orderRef + (recipeBox ? ' · ' + recipeBox : '')
        + '. Fermez cet onglet pour retrouver la recette.';
      app.before(context);
      if (!state.boardOnly) state._context.market = marketRef;
    }
    const shellMarket = query?.get('v44_scope');
    if (state.boardOnly) {
      document.body?.classList.add('hub-consultation');
      const initialMarket = /^(ALL|[A-Z]{2})$/.test(shellMarket || '') ? shellMarket : 'ALL';
      let board=state,market=step?marketRef:initialMarket,query=step?orderRef:'',busy=false,denied=false,detail='',notice='';
      const draw=()=>{
        const scopeUnavailable=market!=='ALL'&&!board.markets.includes(market);
        app.innerHTML=scopeUnavailable&&!denied?'<section class="card"><h2>Consultation Hub indisponible sur ce marché</h2><p role="status">Le marché sélectionné n’est pas projeté. Aucun autre marché affiché.</p><button type="button" data-hub-consult-refresh>Relire le tableau</button></section>':denied?'<section class="card"><h2>Consultation Hub indisponible</h2><p role="status">Accès refusé ou lecture impossible. Aucune ancienne donnée conservée.</p><button type="button" data-hub-consult-refresh>Relire le tableau</button></section>':window.V43HubViews.boardConsultation(board,market,query,{busy,detail,notice});
      };
      async function refresh(){
        if(busy)return;
        busy=true;notice='';draw();
        try{
          const next=await window.V43HubAdapter.boardConsultation(fetchJson);
          if(next.denied||!next.boardOnly)throw Error('Accès indisponible');
          board=next;denied=false;
          if(market!=='ALL'&&!board.markets.includes(market)){detail='';}
          if(detail&&!board.rows.some(row=>row.market+'|'+row.reference===detail))detail='';
          notice='Tableau relu auprès du serveur.';
        }catch{board={markets:[],rows:[]};detail='';denied=true;}
        finally{busy=false;draw();}
      }
      app.addEventListener('change',event=>{
        if(denied||busy)return;
        if(event.target.id==='hub-consultation-market'){
          const requested=event.target.value;
          if(requested!=='ALL'&&!board.markets.includes(requested))return;
          market=requested;
        }
        else if(event.target.id==='hub-consultation-reference')query=event.target.value;
        else return;
        detail='';draw();
      });
      app.addEventListener('click',event=>{
        if(event.target.closest('[data-hub-consult-refresh]')){void refresh();return;}
        const target=event.target.closest('[data-hub-consult-detail]');
        if(target&&!denied&&!busy&&board.rows.some(row=>row.market+'|'+row.reference===target.dataset.hubConsultDetail)){
          detail=detail===target.dataset.hubConsultDetail?'':target.dataset.hubConsultDetail;draw();
        }
      });
      window.addEventListener('message',event=>{
        const requested=event.data?.market;
        if(event.origin!==location.origin||event.source!==window.parent||event.data?.type!=='km-v43-market')return;
        if(requested==='ALL'||board.markets.includes(requested)){market=requested;detail='';draw();}
      });
      draw();
      window.parent.postMessage({type:'km-v43-hub-ready'},location.origin);
      return;
    }
    // Gestes d'écriture : un envoi à la fois (bouton désactivé en vol), saisie conservée en cas de refus, message du serveur tel quel, relecture (GET) après 2xx, aucune mise à jour locale.
    const other = document.getElementById('other-actions');
    const paint = () => { other.innerHTML = writeBlocked ? '' : window.V43HubViews.gestures(state._hub); other.querySelectorAll?.('[data-wform]').forEach(form => window.V43HubViews.syncPicks?.(form)); };
    document.addEventListener('change', ev => { const form = ev.target.closest && ev.target.closest('[data-wform]'); if (form && other.contains?.(form)) window.V43HubViews.syncPicks?.(form); });
    const W = window.V43HubWriter;
    const split = v => String(v || '').split('|');
    // Les listes capturées par le moteur au démarrage sont resynchronisées en place (même référence).
    const inPlace = (a, b) => { if (Array.isArray(a) && Array.isArray(b)) { a.length = 0; a.push(...b); return a; } if (a && b && typeof a === 'object' && typeof b === 'object') { Object.keys(a).forEach(k => delete a[k]); Object.assign(a, b); return a; } return b; };
    const reread = async () => {
      const fresh = await window.V43HubAdapter.load(fetchJson);
      if (fresh.denied) throw new Error('denied');
      fresh._product = inPlace(state._product, fresh._product);
      if (state._upstream && fresh._upstream) { fresh._upstream.orders = inPlace(state._upstream.orders, fresh._upstream.orders); fresh._upstream.details = inPlace(state._upstream.details, fresh._upstream.details); }
      Object.keys(state).forEach(k => delete state[k]); Object.assign(state, fresh);
      window.V43HubApi.refresh(); paint();
    };
    let otherBusy=false, writeBlocked=false;
    const invalidate = message => {
      writeBlocked = true;
      app.innerHTML = '<section class="card"><h2>Relecture du Hub requise</h2><p role="status"></p></section>';
      app.querySelector('[role="status"]').textContent = message + ' Actualisez la page avant toute autre écriture.';
      other.innerHTML = '';
    };
    const REQ = {
      receivePackage: f => W.receivePackage(f),
      receiptQuality: f => { const [m, po] = split(f.target); return W.receiptQuality(m, f.unit_id, { ...f, purchase_order_id: po }); },
      physicalCode: f => W.physicalCode({ ...f, purchase_order_id: f.purchase_order_id }),
      issueArticleLabels: f => { const [m, alloc] = split(f.target); return W.issueArticleLabels(m, alloc); },
      issueBoxLabel: f => { const [m, unit] = split(f.target); return W.issueBoxLabel(m, unit, f); },
      createBox: f => W.createBox(f.market, f),
      boxFill: f => { const [m, unit] = split(f.box), [, alloc, from] = split(f.source); return W.boxFill(m, unit, { ...f, allocation_id: alloc, from_unit_id: from }); },
      boxUnfill: f => { const [m, unit] = split(f.box), [, alloc] = split(f.source); return W.boxUnfill(m, unit, { ...f, allocation_id: alloc }); },
      boxClose: f => { const [m, unit] = split(f.box); return W.boxClose(m, unit, f); },
    };
    document.addEventListener('click', async ev => {
      const pr = ev.target.closest && ev.target.closest('[data-print]');
      if (pr) { // impression = GET : ouverture d'un document, jamais un writer
        ev.preventDefault();
        const t = (pr.closest('[data-wform]').querySelector('[name=target]') || {}).value, [m, id] = split(t);
        if (m && id) window.open(W.printUrl(m, pr.getAttribute('data-print'), id), '_blank', 'noopener');
        return;
      }
      const b = ev.target.closest && ev.target.closest('[data-w]');
      if (!b || b.disabled || writeBlocked || otherBusy || window.V43HubGestures.isBusy()) return;
      const form = b.closest('[data-wform]'), kind = b.getAttribute('data-w'), name = form.getAttribute('data-wform');
      const f = {}; form.querySelectorAll('[name]').forEach(i => { f[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
      const out = b.nextElementSibling;
      if (window.V43HubViews.picksValid && !window.V43HubViews.picksValid(form)) { out.textContent = 'Choisissez un élément dans la liste (aucune saisie libre).'; return; }
      otherBusy=true;
      try {
      b.disabled = true; out.textContent = 'Envoi en cours…';
      const r = await W.run(fetch, REQ[kind](f));
      if (!r.ok) { if (r.status === 0 || r.status >= 500) { invalidate('Résultat non confirmé.'); return; } out.textContent = (r.code ? r.code + ' · ' : '') + r.message; b.disabled = false; return; }
      let msg = 'Enregistré par le serveur ; lecture rafraîchie.';
      try { await reread(); } catch (e) { invalidate('Enregistré par le serveur ; relecture impossible.'); return; }
      const again = document.querySelector('[data-wform="' + name + '"] [data-w="' + kind + '"]'); if (again && again.nextElementSibling) again.nextElementSibling.textContent = msg;
      }finally{otherBusy=false;}
    });
    let manifestDialog=null, selectedMarket=state._context?.market||'ALL';
    function closeManifest(){if(manifestDialog){manifestDialog.close();manifestDialog.remove();manifestDialog=null;}}
    function showManifest(box){
      if(!state._hub.canWrite||!state._hub.markets.includes(box.market)||(selectedMarket!=='ALL'&&selectedMarket!==box.market))return false;
      const markup=window.V43HubViews.boxManifest(box);
      if(!markup)return false;
      closeManifest();
      const dlg=document.createElement('dialog');
      dlg.className='card';dlg.setAttribute('aria-labelledby','kombox-manifest-title');
      dlg.innerHTML=markup+'<div class="footrow"><button type="button" class="btn" data-manifest-print>Imprimer le manifeste</button><button type="button" class="btn" data-manifest-close>Fermer</button></div><p data-manifest-status role="status"></p>';
      dlg.querySelector('[data-manifest-close]').addEventListener('click',closeManifest);
      dlg.addEventListener('cancel',e=>{e.preventDefault();closeManifest();});
      dlg.querySelector('[data-manifest-print]').addEventListener('click',()=>{
        if(manifestDialog!==dlg)return;
        const w=window.open('','_blank');
        if(!w){dlg.querySelector('[data-manifest-status]').textContent='Fenêtre d’impression bloquée.';return;}
        w.opener=null;
        w.document.title='Manifeste KOMBOX';
        const content=w.document.importNode(dlg.querySelector('[data-kombox-manifest]'),true);
        w.document.body.replaceChildren(content);
        w.focus();w.print();
      });
      document.body.appendChild(dlg);manifestDialog=dlg;dlg.showModal();
      return true;
    }
    window.V43HubGestures.configure({ W, send: fetch, reread, hub: () => state._hub, showManifest, invalidate, otherBusy:()=>otherBusy||writeBlocked });
    window.V43HubRender(state);
    // Le poste réel remplace uniquement le contenu du bloc de réception existant.
    // Aucun changement du rendu partagé Hub/Relais ni deuxième formulaire de contrôle.
    const V=window.V43HubViews,G=window.V43HubGestures;
    const receiptNotice=(panel,msg)=>{panel.innerHTML='<h2>Réception &amp; contrôle des articles</h2><p data-quality-status role="status"></p>';panel.querySelector('[data-quality-status]').textContent=msg;};
    async function mountReceipt(){
      const panel=app.querySelector('.receipt-work'),button=panel?.querySelector('[data-do="receive"]');
      if(!panel||panel.dataset.qualityMounted||!button||!state._hub.canWrite)return;
      const candidates=(state._hub.pos||[]).filter(p=>p.reference===button.dataset.id&&(selectedMarket==='ALL'||p.market===selectedMarket));
      panel.dataset.qualityMounted='true';
      receiptNotice(panel,'Lecture du contrôle qualité…');
      if(candidates.length!==1)return receiptNotice(panel,'PO absente ou ambiguë dans la lecture serveur.');
      const po=candidates[0],scope=selectedMarket;
      const current=()=>panel.isConnected&&app.querySelector('.receipt-work')===panel&&selectedMarket===scope&&state._hub.canWrite;
      const error=r=>(r.code?r.code+' · ':'')+r.message;
      const supply=await W.run(fetch,W.readSupply(po.market));
      if(!current())return;
      if(!supply.ok)return receiptNotice(panel,error(supply));
      let rows;
      try{rows=V.receiptRows(supply.data,po);}catch(e){return receiptNotice(panel,e.message);}
      if(!rows.length)return receiptNotice(panel,'Aucune quantité supplémentaire à contrôler.');
      const eligibility=await W.run(fetch,W.readReceiptChecks(po.market,po.id));
      if(!current())return;
      if(!eligibility.ok)return receiptNotice(panel,error(eligibility));
      if(eligibility.data?.eligible!==true)return receiptNotice(panel,'Contrôle V3 réservé aux PO groupées. Réception historique par scan fournisseur dans Autres actions.');
      panel.innerHTML=V.receiptPanel(rows);
      const read=(el,s)=>el.querySelector(s),status=read(panel,'[data-quality-status]'),submit=read(panel,'[data-quality-submit]');
      const collect=()=>rows.map((r,i)=>{
        const row=read(panel,'[data-quality-row="'+i+'"]'),proof=read(panel,'[data-quality-proof="'+i+'"]');
        return {choice:read(row,'input[type=radio]:checked')?.value,good:read(row,'[data-quality-good]')?.value,bad:read(row,'[data-quality-bad]')?.value,confirmed:read(proof,'[data-quality-confirmed]')?.checked,mode:read(proof,'[data-quality-mode]').value,proof:read(proof,'[data-quality-code]').value};
      });
      const payload=()=>V.receiptPayload(rows,collect(),read(panel,'[data-quality-reference]').value.trim(),read(panel,'[data-quality-physical]').checked);
      let sending=false;
      function sync(){
        let totals=[0,0,0],valid=true;
        const values=collect();
        rows.forEach((r,i)=>{
          const x=values[i],row=read(panel,'[data-quality-row="'+i+'"]');
          const good=r.quantity===1?(x.choice?Number(x.choice==='good'):NaN):x.good===''?NaN:Number(x.good);
          const bad=r.quantity===1?(x.choice?Number(x.choice==='bad'):NaN):x.bad===''?NaN:Number(x.bad);
          const ok=Number.isSafeInteger(good)&&Number.isSafeInteger(bad)&&good>=0&&bad>=0&&good+bad<=r.quantity;
          const missing=ok?r.quantity-good-bad:0;
          row.className=!ok?'receipt-defect':bad?'receipt-defect':missing?'receipt-gap':'receipt-complete';
          read(row,'[data-quality-missing]').textContent=ok?String(missing):'—';
          if(!ok)valid=false;else{totals[0]+=good;totals[1]+=bad;totals[2]+=missing;}
        });
        read(panel,'[data-quality-totals]').textContent=valid?totals[0]+' conformes · '+totals[1]+' en défaut · '+totals[2]+' non reçus':'Quantités à vérifier';
        try{payload();submit.disabled=sending||G.isBusy();}catch(e){submit.disabled=true;}
      }
      for(const type of ['input','change'])panel.addEventListener(type,sync);
      submit.addEventListener('click',async()=>{
        if(sending||!current()||G.isBusy()||otherBusy)return;
        let f;try{f=payload();}catch(e){status.textContent=e.message;return;}
        sending=true;for(const el of panel.querySelectorAll('input,select'))el.disabled=true;sync();
        await G.run('receive-quality',po.reference,submit,{receipt:{market:po.market,id:po.id,payload:f,current},tell:(msg,err)=>{
          if(panel.isConnected)status.textContent=msg;
          else{const toast=document.getElementById('toast');if(toast){toast.textContent=msg;toast.className='toast'+(err?' bad':'');toast.style.display='block';}}
        }});
        sending=false;if(current()){for(const el of panel.querySelectorAll('input,select'))el.disabled=false;sync();}
      });
      sync();
    }
    // C10 : remplacer les références synthétiques du panneau de la maquette
    // par les allocations réellement lues. Impression et preview = GET protégés.
    function mountLabels(){
      const heading=Array.from(app.querySelectorAll?.('h2')||[]).find(h=>h.textContent.trim()==='Étiquetage & vérification');
      const panel=heading?.closest('.card'), tab=app.querySelector('.tabs .tab.active [data-do="open"]');
      if(!panel||!tab||panel.dataset.c10Mounted)return;
      const candidates=(state._hub.pos||[]).filter(p=>p.reference===tab.dataset.id&&(selectedMarket==='ALL'||p.market===selectedMarket));
      if(candidates.length!==1)return;
      const po=candidates[0],scope=selectedMarket;
      const writable=state._hub.canWrite&&!state._context?.consultation&&state.actor!=='direction';
      panel.dataset.c10Mounted='true';
      panel.innerHTML=V.articleLabelPanel(state._hub,po,writable);
      const current=()=>panel.isConnected&&selectedMarket===scope&&app.querySelector('.tabs .tab.active [data-do="open"]')?.dataset.id===po.reference;
      const status=()=>panel.querySelector('[data-c10-status]');
      async function perform(b){
        if(!b||!current()||!writable||G.isBusy()||otherBusy)return;
        const action=b.dataset.c10,allocation=b.dataset.allocation;
        const rows=V.articleLabelRows(state._hub,po),row=rows.find(x=>x.allocation===allocation);
        if(['article-print','article-preview'].includes(action)){
          if(!row||!(row.issued>0))return;
          const href=W.printUrl(po.market,'articles',allocation)+'?format=thermal';
          if(action==='article-print'){
            window.open(href,'_blank','noopener');
            status().textContent='Document d’impression demandé · impression physique non attestée.';
            return;
          }
          otherBusy=true;b.disabled=true;
          try{
            const response=await fetch(href,{credentials:'same-origin',headers:{Accept:'text/html'}});
            if(!response.ok)throw Error('Lecture des QR refusée (HTTP '+response.status+').');
            const html=await response.text();
            if(!current())return;
            const parsed=new DOMParser().parseFromString(html,'text/html');
            const units=Array.from(parsed.querySelectorAll('section.ticket')).map(t=>({alias:t.querySelector('.alias')?.textContent.trim(),destination:t.querySelector('.destination')?.textContent.trim(),src:t.querySelector('img.qr')?.getAttribute('src')}));
            if(!units.length||units.some(x=>! /^[A-HJ-NP-Z2-9]{8}$/.test(x.alias||'')||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(x.src||'')))throw Error('Document QR incohérent.');
            const target=panel.querySelector('[data-c10-preview]');target.replaceChildren();
            for(const x of units){
              const ticket=document.createElement('section'),img=document.createElement('img'),alias=document.createElement('p'),dest=document.createElement('p');
              img.src=x.src;img.alt='QR article '+x.alias;img.width=144;img.height=144;
              alias.textContent=x.alias;dest.textContent=x.destination||'';
              ticket.append(img,alias,dest);target.append(ticket);
            }
            status().textContent='QR émis affichés · collage non attesté.';
          }catch(e){if(current())status().textContent=e.message;}
          finally{otherBusy=false;if(b.isConnected)b.disabled=false;}
          return;
        }
        const input=panel.querySelector('#c10LabelScan'),code=input?.value||'';
        if(action==='article-issue'&&!row)return;
        const fields=Array.from(panel.querySelectorAll('button,input'));fields.forEach(x=>x.disabled=true);
        let ok=false;
        try{
          await G.run(action,allocation||'',b,{labelWork:{market:po.market,poId:po.id,poRef:po.reference,code,current:()=>current()&&(!input||input.value===code)},tell:(msg,err)=>{
            ok=!err;
            if(current())status().textContent=msg;
            else{const toast=document.getElementById('toast');if(toast){toast.textContent=msg;toast.className='toast'+(err?' bad':'');toast.style.display='block';}}
          }});
          if(ok&&action==='article-check'&&current()&&input)input.value='';
        }finally{if(current())fields.forEach(x=>x.disabled=false);}
      }
      panel.addEventListener('click',ev=>{const b=ev.target.closest?.('[data-c10]');if(b)void perform(b);});
      panel.addEventListener('keydown',ev=>{if(ev.key==='Enter'&&ev.target.id==='c10LabelScan'){ev.preventDefault();void perform(panel.querySelector('[data-c10="article-check"]'));}});
    }
    // Retour V3 dans le dossier, même après solde de la réception.
    // Verrou commun via otherBusy ; un POST, puis GET de la ligne exacte.
    const uncertainReturns=new Map();
    async function mountReturns(){
      const labels=app.querySelector('[data-c10-mounted]'),tab=app.querySelector('.tabs .tab.active [data-do="open"]');
      if(!labels||!tab||labels.dataset.returnsMounted)return;
      const candidates=(state._hub.pos||[]).filter(p=>p.reference===tab.dataset.id&&(selectedMarket==='ALL'||p.market===selectedMarket));
      if(candidates.length!==1||state._context?.consultation||state.actor==='direction'||!state._hub.canWrite)return;
      const po=candidates[0],scope=selectedMarket,key=po.market+'|'+po.id;
      labels.dataset.returnsMounted='true';
      const panel=document.createElement('section');panel.className='card';panel.setAttribute('data-supplier-returns','');
      panel.innerHTML='<h2>Retours fournisseur</h2><p data-return-status role="status">Lecture des contrôles…</p>';
      labels.before(panel);
      const current=()=>panel.isConnected&&selectedMarket===scope&&app.querySelector('.tabs .tab.active [data-do="open"]')?.dataset.id===po.reference;
      const tell=msg=>{if(current())panel.querySelector('[data-return-status]').textContent=msg;};
      let rows=[];
      function recovery(msg){
        if(!current())return;
        panel.innerHTML='<h2>Retours fournisseur</h2><p data-return-status role="status"></p><button type="button" class="btn" data-return-reload>Relire le dossier</button>';
        tell(msg);
      }
      async function load(){
        const r=await W.run(fetch,W.readReceiptChecks(po.market,po.id));
        if(!current())return false;
        if(!r.ok){recovery((uncertainReturns.has(key)?'Retour envoyé ; relecture indisponible. Ne pas rejouer le POST. ':'')+(r.code?r.code+' · ':'')+r.message);return false;}
        if(r.data?.eligible!==true){panel.remove();return false;}
        try{rows=V.supplierReturnRows(r.data);}catch(e){recovery(e.message);return false;}
        const pending=uncertainReturns.get(key);
        if(pending&&!rows.some(x=>x.line===pending.line&&x.returned>=pending.expected)){
          recovery('Retour non confirmé par la relecture. Ne pas rejouer le POST ; vérifier la situation physique.');return false;
        }
        uncertainReturns.delete(key);
        panel.innerHTML=V.supplierReturnPanel(rows);
        if(pending)tell('Retour physique confirmé par la relecture.');
        return true;
      }
      function payload(row){return V.supplierReturnPayload(rows[Number(row.dataset.returnRow)],row.querySelector('[data-return-ref]').value,row.querySelector('[data-return-qty]').value,row.querySelector('[data-return-confirm]').checked);}
      function sync(){
        for(const row of panel.querySelectorAll('[data-return-row]')){
          const b=row.querySelector('[data-return-submit]');if(!b)continue;
          try{payload(row);b.disabled=G.isBusy()||otherBusy||uncertainReturns.has(key);}catch(e){b.disabled=true;}
        }
      }
      for(const type of ['input','change'])panel.addEventListener(type,sync);
      panel.addEventListener('click',async ev=>{
        const retry=ev.target.closest?.('[data-return-reload]'),button=ev.target.closest?.('[data-return-submit]');
        if((!retry&&!button)||!current()||G.isBusy()||otherBusy)return;
        if(retry){otherBusy=true;retry.disabled=true;try{await load();}finally{otherBusy=false;if(retry.isConnected)retry.disabled=false;sync();}return;}
        if(uncertainReturns.has(key)||!state._hub.canWrite)return;
        const row=button.closest('[data-return-row]'),r=rows[Number(row.dataset.returnRow)];
        let f;try{f=payload(row);}catch(e){tell(e.message);return;}
        otherBusy=true;
        const controls=Array.from(panel.querySelectorAll('input,button'));controls.forEach(x=>x.disabled=true);
        try{
          const result=await W.run(fetch,W.supplierReturn(po.market,r.line,f));
          if(!result.ok){
            if(result.status===0||result.status>=500){uncertainReturns.set(key,{line:r.line,expected:r.returned+f.quantity});recovery('Retour non confirmé · '+(result.code?result.code+' · ':'')+result.message+' Ne pas renvoyer avant relecture.');}
            else tell((result.code?result.code+' · ':'')+result.message);
            return;
          }
          uncertainReturns.set(key,{line:r.line,expected:r.returned+f.quantity});
          // Do not trust a successful POST alone. No re-POST on read failure.
          if(await load()){
            tell('Retour physique attesté et relu.');
            // Refresh the canonical Hub only once, not the physical writer.
            try{await reread();const toast=document.getElementById('toast');if(toast){toast.textContent='Retour physique attesté et relu.';toast.style.display='block';}}catch(e){if(current())tell('Retour relu ; actualisation générale indisponible.');}
          }
        }finally{
          otherBusy=false;if(current()){controls.forEach(x=>{if(x.isConnected)x.disabled=false;});sync();}
        }
      });
      await load();sync();
    }
    // Exceptions : lecteurs canoniques appelés à la demande, par PO connue.
    // Les cinq colonnes de la référence restent ; aucun incident synthétique.
    const anomalyUncertain=new Set(),pendingDecisions=new Map();
    function anomalyScope(){
      const h=state._hub;
      return (h.pos||[]).filter(p=>(h.markets||[]).includes(p.market)&&(selectedMarket==='ALL'||p.market===selectedMarket));
    }
    // Le signalement et la lecture d’incident restent autorisés au poste agent Hub
    // (groupedGuard serveur), même sans droit d’engagement d’achat. L’arbitrage
    // garde le grant purchase_commitment et l’autorité du serveur.
    const canReadAnomalies=()=>state._hub.rights?.po===true||state._hub.canWrite===true;
    function canReportAnomalies(){return canReadAnomalies()&&state._hub.canWrite&&!state._context?.consultation;}
    function canResolveAnomalies(){return canReportAnomalies()&&state.actor==='direction'&&state._hub.rights?.commitment===true;}
    async function readAnomalyPo(po){
      const r=await W.run(fetch,W.readAnomalies(po.id));
      if(!r.ok)throw Error((r.code?r.code+' · ':'')+r.message);
      return V.anomalyRows(r.data,po,state._hub.anomalyLines);
    }
    async function mountExceptions(){
      const board=app.querySelector('.exception-board');
      if(!board||board.dataset.anomalyMounted)return;
      board.dataset.anomalyMounted='true';
      const scope=selectedMarket,current=()=>board.isConnected&&selectedMarket===scope&&app.querySelector('.exception-board')===board;
      const notice=document.createElement('p');notice.setAttribute('role','status');notice.setAttribute('data-anomaly-board-status','');board.before(notice);
      const detail=document.createElement('section');detail.className='card';detail.hidden=true;board.after(detail);
      let rows=[],selected=null;
      board.innerHTML='';
      if(!canReadAnomalies()){notice.textContent='Lecture des incidents fournisseur non autorisée à ce poste.';return;}
      async function refresh(){
        const pos=anomalyScope(),next=[],errors=[];
        notice.textContent='Lecture des incidents fournisseur…';board.innerHTML='';detail.hidden=true;
        // Limit concurrency, no N+1 requests outside the Exceptions workspace.
        for(let i=0;i<pos.length&&current();i+=4){
          await Promise.all(pos.slice(i,i+4).map(async p=>{
            try{next.push(...await readAnomalyPo(p));}catch(e){errors.push(p.reference+' : '+e.message);}
          }));
        }
        if(!current())return;
        rows=next;board.innerHTML=V.anomalyBoard(rows);
        notice.textContent=(errors.length?'Lecture partielle · '+errors.join(' ; ')+' · ':'')+rows.length+' incident(s) lus'+(rows.some(x=>!x.stage)?' · '+rows.filter(x=>!x.stage).length+' état(s) non disponible(s) dans les colonnes':'');
        const x=rows.find(x=>x.id===selected);if(x)show(x);
      }
      function show(x){
        selected=x.id;detail.hidden=false;detail.innerHTML=V.anomalyDetail(x,canResolveAnomalies()&&!anomalyUncertain.has(x.id));
        if(anomalyUncertain.has(x.id)){detail.querySelector('[data-anomaly-detail-status]').textContent='Écriture précédente non confirmée. Vérifier la preuve avant toute nouvelle décision.';const retry=document.createElement('button');retry.type='button';retry.className='btn';retry.setAttribute('data-anomaly-reload','');retry.textContent='Relire le dossier';detail.appendChild(retry);}
      }
      board.addEventListener('click',ev=>{const b=ev.target.closest?.('[data-anomaly-open]');if(!b||G.isBusy()||otherBusy)return;const x=rows.find(x=>x.id===b.dataset.anomalyOpen);if(x)show(x);});
      detail.addEventListener('click',async ev=>{
        const b=ev.target.closest?.('[data-anomaly-action]'),retry=ev.target.closest?.('[data-anomaly-reload]');if((!b&&!retry)||!current()||G.isBusy()||otherBusy||!canResolveAnomalies())return;
        if(retry){const x=rows.find(x=>x.id===selected),pending=pendingDecisions.get(selected),po=x&&anomalyScope().find(p=>p.id===x.poId&&p.market===x.market);if(!po||!pending)return;otherBusy=true;retry.disabled=true;try{const fresh=await readAnomalyPo(po),next=fresh.find(z=>z.id===x.id);if(!V.anomalyDecisionConfirmed(next,pending.action,pending.ref))throw Error('Décision toujours non confirmée. Ne pas rejouer le POST.');anomalyUncertain.delete(x.id);pendingDecisions.delete(x.id);if(current()){rows=rows.filter(z=>z.poId!==x.poId||z.market!==x.market).concat(fresh);board.innerHTML=V.anomalyBoard(rows);show(next);detail.querySelector('[data-anomaly-detail-status]').textContent='Décision confirmée par la relecture.';}}catch(e){if(current())detail.querySelector('[data-anomaly-detail-status]').textContent=e.message;}finally{otherBusy=false;if(retry.isConnected)retry.disabled=false;}return;}
        const x=rows.find(x=>x.id===selected),ref=detail.querySelector('[data-anomaly-proof]')?.value.trim(),action=b.dataset.anomalyAction;
        const valid={todo:['take_charge','resolve'],working:['await_supplier','resolve'],supplier:['confirm_replacement','resolve'],reintegrate:['close_replacement']};
        const status=()=>detail.querySelector('[data-anomaly-detail-status]');
        if(!x||!x.canResolve||anomalyUncertain.has(x.id)||!anomalyScope().some(p=>p.id===x.poId&&p.market===x.market)||!valid[x.stage]?.includes(action))return;
        if(!ref||ref.length>200){status().textContent='Justificatif obligatoire (200 caractères maximum).';return;}
        otherBusy=true;const controls=Array.from(detail.querySelectorAll('input,button'));controls.forEach(z=>z.disabled=true);
        try{
          const r=await W.run(fetch,W.resolveAnomaly(x.poId,x.id,{reference:ref,action}));
          if(!r.ok){if(r.status===0||r.status>=500){anomalyUncertain.add(x.id);pendingDecisions.set(x.id,{action,ref});if(current())show(x);}if(current())status().textContent=(r.code?r.code+' · ':'')+r.message;return;}
          anomalyUncertain.add(x.id);pendingDecisions.set(x.id,{action,ref});
          const po=anomalyScope().find(p=>p.id===x.poId&&p.market===x.market);
          if(!po||!current())return;
          const fresh=await readAnomalyPo(po),next=fresh.find(z=>z.id===x.id);
          if(!V.anomalyDecisionConfirmed(next,action,ref))throw Error('Décision enregistrée ; état et référence non confirmés par la relecture. Ne pas rejouer.');
          anomalyUncertain.delete(x.id);pendingDecisions.delete(x.id);
          if(!current())return;
          rows=rows.filter(z=>z.poId!==x.poId||z.market!==x.market).concat(fresh);
          board.innerHTML=V.anomalyBoard(rows);show(next);status().textContent='Décision enregistrée et relue.';
        }catch(e){if(current()){if(anomalyUncertain.has(x.id))show(x);status().textContent=e.message;}}
        finally{otherBusy=false;if(current()){controls.forEach(z=>{if(z.isConnected)z.disabled=false;});if(anomalyUncertain.has(x.id))detail.querySelectorAll('[data-anomaly-action]').forEach(z=>z.disabled=true);}}
      });
      await refresh();
    }
    function mountAnomalyReport(){
      const tab=app.querySelector('.tabs .tab.active [data-do="open"]');
      if(!tab||!canReportAnomalies()||app.querySelector('[data-anomaly-report-panel]'))return;
      const pos=anomalyScope().filter(p=>p.reference===tab.dataset.id);
      if(pos.length!==1)return;
      const po=pos[0],scope=selectedMarket,lines=(state._hub.anomalyLines||[]).filter(l=>l.market===po.market&&l.poId===po.id);
      const anchor=app.querySelector('.v21po-right')||app.querySelector('.v41-head');
      if(!anchor||!lines.length)return;
      const panel=document.createElement('section');panel.className='card';panel.setAttribute('data-anomaly-report-panel','');panel.innerHTML=V.anomalyReportPanel(lines);
      if(anchor.matches('.v21po-right'))anchor.appendChild(panel);else anchor.after(panel);
      const current=()=>panel.isConnected&&selectedMarket===scope&&app.querySelector('.tabs .tab.active [data-do="open"]')?.dataset.id===po.reference;
      const key='report:'+po.id;
      const button=panel.querySelector('[data-anomaly-report]'),status=panel.querySelector('[data-anomaly-report-status]');
      if(anomalyUncertain.has(key)){button.disabled=true;status.textContent='Signalement précédent non confirmé. Consulter les Exceptions avant de renvoyer.';}
      button.addEventListener('click',async()=>{
        if(!current()||G.isBusy()||otherBusy||!canReportAnomalies()||anomalyUncertain.has(key))return;
        const line=panel.querySelector('[data-anomaly-line]').value,reason=panel.querySelector('[data-anomaly-reason]').value.trim();
        if(lines.filter(l=>l.line===line).length!==1||reason.length<4||reason.length>500){status.textContent='Choisir une ligne et saisir un motif de 4 à 500 caractères.';return;}
        otherBusy=true;button.disabled=true;
        try{
          const r=await W.run(fetch,W.reportAnomaly(po.id,line,reason));
          if(!r.ok){if(r.status===0||r.status>=500)anomalyUncertain.add(key);if(current())status.textContent=(r.code?r.code+' · ':'')+r.message;return;}
          anomalyUncertain.add(key);
          const id=r.data?.incident?.id,rows=await readAnomalyPo(po);
          if(!id||!rows.some(x=>x.id===id&&x.line===line))throw Error('Signalement enregistré ; incident non confirmé par la relecture. Consulter les Exceptions.');
          anomalyUncertain.delete(key);
          if(current()){status.textContent='Anomalie signalée et relue.';panel.querySelector('[data-anomaly-reason]').value='';}
        }catch(e){if(current())status.textContent=e.message;}
        finally{otherBusy=false;if(current())button.disabled=anomalyUncertain.has(key);}
      });
    }
    // C14 : montage dans les trois sections de constitution du départ, sans modifier
    // le moteur partagé Hub/Relais. Les seules écritures passent par G et W.
    const departureNotice=new Map();// message de création (référence générée) conservé au remontage du poste
    const departureSelection=new Map(step==='G07'?[[marketRef,recipeShipment]]:[]);
    function mountDeparture(){
      const head=app.querySelector('.dispatch-head');
      const tab=app.querySelector('.tabs .tab.active [data-do="open"]');
      if(!head||!tab||head.dataset.c14Mounted)return;
      const key=tab.dataset.id||'';
      if(!key.startsWith('ship:'))return;
      const market=key.slice(5).split('|')[0];
      if(!(state._hub.markets||[]).includes(market)||(selectedMarket!=='ALL'&&selectedMarket!==market))return;
      const panels=app.querySelectorAll('.dispatch-panel');
      if(panels.length!==2)return;
      // V41/V42 déplacent les actions de .top vers le bandeau unifié, hors .dispatch-head.
      const scope=selectedMarket,top=head.querySelector('.top')||app.querySelector('.v41-head .v41-actions');
      if(!top)return;
      head.dataset.c14Mounted='true';
      const old=top.querySelector('[data-do="new-ship"]'),writable=!!old&&!old.hidden&&!old.disabled&&state._hub.canWrite;if(old)old.remove();
      const counts=top.querySelector('.pack-counts');if(counts)counts.remove();
      if(head.contains(top)){while(top.nextSibling)top.nextSibling.remove();}
      else head.replaceChildren();
      const holder=document.createElement('div');head.appendChild(holder);
      let selection=departureSelection.get(market)||'';
      if(!(state._hub.shipments||[]).some(s=>s.market===market&&s.reference===selection))selection='';
      const current=()=>head.isConnected&&app.querySelector('.dispatch-head')===head&&selectedMarket===scope&&state._hub.markets.includes(market);
      function draw(){
        const h=V.departurePanel({...state._hub,canWrite:writable},market,selection);
        holder.innerHTML=h.create+h.nav;panels[0].innerHTML=h.current;panels[1].innerHTML=h.available;
        const notice=departureNotice.get(market);const st=notice&&panels[1].querySelector('[data-c14-status]');if(st)st.textContent=notice;
        const select=holder.querySelector('[data-c14-select]');
        select.addEventListener('change',()=>{if(G.isBusy()||otherBusy){select.value=selection;return;}selection=select.value;departureSelection.set(market,selection);draw();});
      }
      draw();
      async function runDeparture(ev){
        const b=ev.target.closest?.('[data-c14]');
        if(!b||!current()||!writable||!state._hub.canWrite||G.isBusy()||otherBusy)return;
        const action=b.dataset.c14,create=action==='shipment-open';departureNotice.delete(market);
        const ref=create?'':String(selection).trim();
        const code=panels[1].querySelector('[data-c14-scan]')?.value||'';
        const fields=[...holder.querySelectorAll('input,select,button'),...panels[1].querySelectorAll('input,button')];
        fields.forEach(x=>x.disabled=true);
        const context={market,reference:ref,code,current:()=>current()&&(create||(selection===ref&&panels[1].querySelector('[data-c14-scan]')?.value===code))};
        let success=false,lastMsg='';
        try{
          const run={departure:context,tell:(msg,err)=>{
            success=!err;lastMsg=msg;
            if(current())panels[1].querySelector('[data-c14-status]').textContent=msg;
            else{const toast=document.getElementById('toast');if(toast){toast.textContent=msg;toast.className='toast'+(err?' bad':'');toast.style.display='block';}}
          }};
          await G.run(action,ref,b,run);
          const made=run.generated;
          if(success&&create&&made&&selectedMarket===scope&&(state._hub.shipments||[]).some(s=>s.market===market&&s.reference===made)){
            departureSelection.set(market,made);const next=app.querySelector('[data-c14-select]');if(next&&Array.from(next.options).some(o=>o.value===made)){next.value=made;next.dispatchEvent(new Event('change'));}
            departureNotice.set(market,lastMsg);const status=app.querySelector('[data-c14-status]');if(status)status.textContent=lastMsg;
          }
        }finally{if(current())fields.forEach(x=>x.disabled=false);}
      }
      holder.addEventListener('click',runDeparture);panels[1].addEventListener('click',runDeparture);
    }
    if(typeof MutationObserver!=='undefined'){
      const observer=new MutationObserver(()=>{void mountReceipt();mountLabels();void mountReturns();mountDeparture();void mountExceptions();mountAnomalyReport();});
      observer.observe(app,{childList:true});
    }
    void mountReceipt();mountLabels();void mountReturns();mountDeparture();void mountExceptions();mountAnomalyReport();
    // Le générateur conserve le bouton de la référence initialement désactivé.
    // Les champs réels du poste, et eux seuls, commandent son activation.
    const updateSeal=()=>{
      const btn=app.querySelector('[data-do="seal"]'), check=app.querySelector('#sealChecked'), weight=app.querySelector('#weight'), status=app.querySelector('#sealStatus');
      if(!btn||!check||!weight||!status)return;
      const G=window.V43HubGestures;
      const reason=G.sealProblem(state._hub,btn.dataset.id,check.checked&&!check.disabled,weight.value);
      btn.disabled=G.isBusy()||!!reason;
      status.textContent=reason||'Contrôle physique confirmé · poids renseigné. Prêt à fermer et éditer le manifeste.';
    };
    for(const type of ['input','change'])app.addEventListener(type,ev=>{if(['weight','sealChecked'].includes(ev.target.id))updateSeal();});
    paint();
    window.addEventListener('message', e => {
      if (e.origin === location.origin && e.source === window.parent && e.data && e.data.type === 'km-v43-market' && window.V43HubApi) {
        const market=e.data.market;
        if(market!=='ALL'&&!state._hub.markets.includes(market))return;
        if(market!==selectedMarket)closeManifest();
        selectedMarket=market;window.V43HubApi.setMarket(market);
      }
    });
    if (step === 'G06') app.querySelector('[data-do="open"][data-id="pack:all"]')?.click();
    if (step === 'G07') [...app.querySelectorAll('[data-do="open"]')].find(button =>
      button.dataset.id?.startsWith('ship:'+marketRef+'|'))?.click();
    window.parent.postMessage({ type: 'km-v43-hub-ready' }, location.origin);
  } catch (err) {
    if (err && (err.status === 401 || err.status === 403)) { app.innerHTML = '<section class="card"><h2>Poste non disponible</h2><p class="muted">Ce rôle n’a pas accès au Hub.</p></section>'; return; }
    app.innerHTML = '<section class="card"><h2>Lecture impossible</h2><p class="muted">Les données du Hub ne sont pas disponibles pour le moment.</p></section>';
    console.error('v43-hub', err);
  }
})();
