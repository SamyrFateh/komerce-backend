/* V44 Hub: server projection and action dispatch for the frozen embedded engine. */
(function () {
  'use strict';

  const READ_ONLY = new Set([
    'view', 'open', 'close-tab', 'dir-back', 'dir-jump', 'drawer', 'drawer-mode', 'close-drawer',
    'search', 'choice', 'v12-panel', 'v14-physical', 'v14-purchase', 'v21-management', 'v19-follow',
    'dispatch-mode', 'pack-withdraw-mode', 'phone-toggle', 'phone-resume', 'hub-tab-focus',
    'hub-tab-close', 'hub-tab-others', 'v44-hub-alerts', 'hub-review-tab',
  ]);

  async function fetchJson(url) {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({}));
      throw new Error(problem.error || problem.message || 'Lecture Hub indisponible (' + response.status + ').');
    }
    return response.json();
  }

  function replaceObject(target, source) {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, source);
  }

  window.KomerceV44Hub = async function connect() {
    const G = window.V43HubGestures;
    const W = window.V43HubWriter;
    const adapter = window.V43HubAdapter;
    let contextSession=null;
    const load = async () => {
      const dossiers=new Map();
      const fresh=await adapter.load(async url=>{
        const result=await fetchJson(url);
        if(url==='/api/auth/me')contextSession=result;
        const match=/^\/api\/hub\/dossier\?market=([A-Z]{2})$/.exec(url);
        if(match)dossiers.set(match[1],result);
        return result;
      }, window.V42Adapter);
      if(fresh._hub)fresh._hub.exceptionProjection=window.KomerceV44HubPost.projectExceptions(dossiers,fresh._hub);
      return fresh;
    };
    let blocked = true;
    let bannerText = '';
    let bannerObserver = null;
    let requested = null;
    let hydrated = false;

    function applyScope(scope) {
      if (scope === 'ALL' || S._hub.markets.includes(scope)) filter = scope;
      if (filter !== 'ALL' && !S._hub.markets.includes(filter)) filter = S._context.market;
    }

    function project(fresh) {
      if (!fresh._hub || fresh.denied || fresh.boardOnly) throw new Error('Dossier Hub indisponible pour cette session.');
      replaceObject(product, fresh._product);
      for(const unit of fresh.units||[]){
        const key=String(unit.sku);
        if(!Object.prototype.hasOwnProperty.call(product,key)){
          Object.defineProperty(product,key,{value:['Article non disponible','Identité produit à vérifier',''],enumerable:true,configurable:true,writable:true});
        }
      }
      v36Orders.splice(0, v36Orders.length, ...fresh._upstream.orders);
      replaceObject(v37Details, fresh._upstream.details);
      // The embedded mock dictionary is not an authorization source.
      // Only label markets projected by the authenticated Hub reader.
      for (const code of fresh._hub.markets || []) {
        if (/^[A-Z]{2}$/.test(code) && !Object.hasOwn(markets,code)) markets[code]=code;
      }
      document.body.querySelector('[data-h03-context-dialog]')?.close();
      S = fresh;
      // Frozen mock sync runs before every render and deletes real orders that
      // are not in its demo cash rows. The connected Hub owns the upstream
      // projection above. Never synthesize rows or bypass server scope.
      if (typeof v43SyncUpstream !== 'function') throw new Error('Hub: synchronisation native introuvable.');
      v43SyncUpstream = () => {};
      hubConsultation = fresh._context.consultation;
      // Bandeau du shell : « Consultation · lecture seule » est le libellé figé de la maquette (réécrit à chaque navigation) ; un responsable
      // de marché qui détient des gestes d'exécution sur ce Hub n'est pas en consultation seule (le serveur reste l'autorité de chaque geste).
      try {
        const held = fresh._hub.exec ? [...new Set(Object.values(fresh._hub.exec).flat())].sort() : [];
        const banner = window.parent.document.getElementById('integrated-label');
        if (banner && held.length) {
          bannerText = 'Gestes d’exécution délégués · ' + held.join(' + ');
          const apply = () => { if (window.frameElement?.offsetParent && banner.textContent !== bannerText) banner.textContent = bannerText; };
          apply();
          if (!bannerObserver) {
            bannerObserver = new window.parent.MutationObserver(apply);
            bannerObserver.observe(banner, { childList: true, characterData: true, subtree: true });
          }
        }
      } catch { /* bandeau facultatif */ }
      applyScope(requested || filter);
      if (!hydrated) {
        integratedHubScope = 'server|' + fresh.actor + '|' + filter;
        hubTabRestore(integratedHubScope);
        hydrated = true;
      }
      tabs = tabs.filter(hubTabAllowed);
      if (!window.KomerceV44HubPost.keepView(view,tabs)) view = 'board';
      render();
      const actorControl = $('#actor');
      actorControl.replaceChildren(new Option(fresh._session.label || 'Profil connecté', S.actor));
      actorControl.disabled = true;
      document.querySelectorAll('[data-do="reset"], .demo').forEach(element => { element.hidden = true; });
      const marketControl = $('#market');
      if (marketControl) marketControl.disabled = true;
    }

    const reread = async () => project(await load());
    const report = (message, error) => {
      tell(message, error);
    };
    // Reuse the V43 contract controls inside the corresponding native V44 panels.
    let auxiliaryBusy = false;
    const departures = new Map();
    const V = window.V43HubViews;
    const findPo = id => S._hub.pos.find(p => p.reference === id && marketOK(p.market));
    const message = result => (result.code ? result.code + ' · ' : '') + result.message;
    // Responsable de marché : droits par capability effective (S._hub.exec), jamais par rôle. Les gestes d'achat restent réservés
    // à l'agent Hub ; la réception au scan et le code physique sont offerts par execution.parcel.receive (panneau data-v44-rmr).
    const operator = () => Boolean(S._hub?.exec);
    const SHIP_GESTURES = new Set(['new-box', 'scan-unit', 'add-unit', 'scan-remove', 'remove-unit', 'verify-box', 'seal',
      'shipment-open', 'shipment-attach', 'shipment-detach', 'identify-box', 'release-box']);
    const heldHere = capability => !operator() ? false : (filter === 'ALL' ? S._hub.exec[capability].length > 0
      : S._hub.exec[capability].includes(filter));
    const shipWritable = () => !blocked && S._hub.canWrite && !hubConsultation && (!operator() || heldHere('ship'));
    const writable = () => shipWritable() && !operator();
    const allowedGesture = name => !operator() || (SHIP_GESTURES.has(name) && heldHere('ship'));
    const openPrint = url => window.frameElement.dispatchEvent(new window.parent.CustomEvent('v44-hub-print', { bubbles: true, detail: url }));
    // V44_AGENT_CANONICAL_QR_V4: never encode a server box reference using the frozen 32-byte demo renderer.
    const physicalQrView=()=>view.startsWith('pack:')||view.startsWith('ship:');
    const exactQrBox=code=>{
      const matches=(S._hub?.boxes||[]).filter(row=>row.reference===code&&marketOK(row.market)&&uuid.test(row.id||''));
      return matches.length===1?matches[0]:null;
    };
    const qrTooLong=code=>new TextEncoder().encode(String(code)).length>32;
    if(typeof qrSvg==='function'){
      const legacyQrSvg=qrSvg;
      qrSvg=function(code){
        if(physicalQrView()){
          if(exactQrBox(code))return '<span class="v44-server-qr-link" data-v44-server-qr>Étiquette serveur</span>';
          if(qrTooLong(code))return '<span class="v44-server-qr-unavailable" data-v44-server-qr-unavailable>Aperçu indisponible</span>';
        }
        return legacyQrSvg(code);
      };
    }
    function openPhysicalQr(code){
      if(!physicalQrView())return false;
      const row=exactQrBox(code);
      if(row){
        if(!writable())report('Étiquette indisponible dans cette session.',true);
        else openPrint(W.printUrl(row.market,'boxes',row.id));
        return true;
      }
      if(qrTooLong(code)){report('Aperçu indisponible : utiliser l’étiquette physique officielle.',true);return true;}
      return false;
    }
    function describePhysicalQr(){
      if(!physicalQrView())return;
      for(const button of app.querySelectorAll('button[data-do="qr-open"]')){
        const row=exactQrBox(button.dataset.id);
        if(row&&button.querySelector('[data-v44-server-qr]')){
          button.title='Afficher l’étiquette officielle';button.setAttribute('aria-label','Afficher l’étiquette officielle '+row.reference);
        }else if(button.querySelector('[data-v44-server-qr-unavailable]')){
          button.disabled=true;button.title='Utiliser l’étiquette physique officielle';button.setAttribute('aria-label','Aperçu indisponible');
        }
      }
    }
    const field = (node, selector) => node.querySelector(selector)?.value || '';
    const buttonFor = (node, selector) => node.querySelector(selector);
    const setDataDo = (node, attribute, id = '') => {
      for (const button of node.querySelectorAll('button[' + attribute + ']')) {
        button.dataset.do = button.getAttribute(attribute);
        button.dataset.id = id;
      }
    };

    async function receipt(panel, target) {
      panel.dataset.r1 = 'receipt';
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      status.textContent = 'Lecture du contrôle qualité…';
      panel.replaceChildren(status);
      const current = () => panel.isConnected && view === target.reference && marketOK(target.market);
      try {
        const supply = await W.run(leaseSend, W.readSupply(target.market));
        if (!current()) return;
        if (!supply.ok) throw new Error(message(supply));
        if (supply.data?.market?.code !== target.market ||
            typeof supply.data?.supplier_quality_v3_enabled !== 'boolean') {
          throw new Error('Disponibilité du contrôle qualité non disponible.');
        }
        // The V3 reader itself is gated by this server feature flag. A disabled
        // feature uses the existing legacy receipt contract, not a failed V3 call.
        let legacy = supply.data.supplier_quality_v3_enabled === false;
        if (!legacy) {
          const eligibility = await W.run(leaseSend, W.readReceiptChecks(target.market, target.id));
          if (!current()) return;
          if (!eligibility.ok) throw new Error(message(eligibility));
          if (typeof eligibility.data?.eligible !== 'boolean') throw new Error('Éligibilité de réception non disponible.');
          legacy = !eligibility.data.eligible;
        }
        let rows;
        if (legacy) {
          const receivable = await W.run(leaseSend, W.readReceivable());
          if (!current()) return;
          if (!receivable.ok) throw new Error(message(receivable));
          const matches = (receivable.data?.purchase_orders || []).filter(po => po.purchase_order_id === target.id);
          if (matches.length !== 1) throw new Error('PO absente ou ambiguë dans les réceptions à traiter.');
          const active = matches[0].lines.filter(line => line.remaining_quantity > 0);
          const skus = active.map(line => line.product_sku_id);
          if (new Set(skus).size !== skus.length || active.some(line =>
            !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(line.product_sku_id || '') ||
            !Number.isSafeInteger(line.remaining_quantity))) throw new Error('Variante ou quantité serveur non univoque.');
          rows = active.map(line => ({ sku: line.product_sku_id, product: line.product_name, quantity: line.remaining_quantity }));
        } else {
          rows = V.receiptRows(supply.data, target);
        }
        if (!rows.length) throw new Error('Aucune quantité supplémentaire à contrôler.');
        panel.innerHTML = V.receiptPanel(rows);
        const submit = buttonFor(panel, '[data-quality-submit]');
        submit.dataset.do = legacy ? 'receive-legacy' : 'receive-quality';
        submit.dataset.id = target.reference;
        function payload() {
          const values = rows.map((row, i) => {
            const line = panel.querySelector('[data-quality-row="' + i + '"]');
            const proof = panel.querySelector('[data-quality-proof="' + i + '"]');
            return {
              choice: field(line, 'input[type=radio]:checked'), good: field(line, '[data-quality-good]'),
              bad: field(line, '[data-quality-bad]'), confirmed: !!proof.querySelector('[data-quality-confirmed]')?.checked,
              mode: field(proof, '[data-quality-mode]'), proof: field(proof, '[data-quality-code]'),
            };
          });
          const checked = V.receiptPayload(rows, values, field(panel, '[data-quality-reference]').trim(),
            !!panel.querySelector('[data-quality-physical]')?.checked);
          if (!legacy) return checked;
          if (checked.observations.some(observation => observation.rejected_quantity > 0)) {
            throw new Error('La réception historique ne traite pas les articles en défaut.');
          }
          return {
            reference: checked.reference,
            contents: checked.observations.filter(observation => observation.received_quantity > 0).map(observation => ({
              purchase_order_id: target.id,
              product_sku_id: observation.product_sku_id,
              quantity: observation.received_quantity,
              evidence_method: observation.evidence_method,
              ...(observation.evidence_code ? { evidence_code: observation.evidence_code } : {}),
              ...(observation.evidence_ref ? { evidence_ref: observation.evidence_ref } : {}),
            })),
          };
        }
        panel.r1Context = () => ({ market: target.market, id: target.id, current, payload: payload() });
        const syncNative = () => {
          try { payload(); submit.disabled = !writable(); }
          catch { submit.disabled = true; }
        };
        submit.v44ReceiptNativeSync=syncNative;
        const sync = () => {
          const ctx=leaseContext();
          if(ctx?.kind==='receipt'&&ctx.shell.contains(submit)){
            leaseReceiptPaint(submit,leaseOwns(leaseCurrent()));
          }else syncNative();
        };
        panel.addEventListener('input', sync);
        panel.addEventListener('change', sync);
        sync();
      } catch (error) {
        if (current()) status.textContent = error.message;
      }
    }

    async function supplierReturns(labels, target) {
      const holder = document.createElement('section');
      holder.className = 'card';
      holder.dataset.r1 = 'returns';
      const current = () => holder.isConnected && view === target.reference && marketOK(target.market);
      labels.before(holder);
      // V44_SUPPLIER_RETURNS_CAPABILITY_V5: respect the same feature projection as receipt().
      const supply = await W.run(leaseSend, W.readSupply(target.market));
      if (!current()) return;
      if (!supply.ok || supply.data?.market?.code !== target.market || typeof supply.data?.supplier_quality_v3_enabled !== 'boolean') {
        holder.textContent = 'Disponibilité des retours fournisseur non confirmée.';
        return;
      }
      if (supply.data.supplier_quality_v3_enabled === false) { holder.remove(); return; }
      const readChecks = () => W.run(leaseSend, W.readReceiptChecks(target.market, target.id));
      const first = await readChecks();
      if (!current()) return;
      if (!first.ok) {
        holder.textContent = 'Lecture des retours fournisseur indisponible.';
        console.warn('[V44_SUPPLIER_RETURNS_READ]', target.market, first.status || 0, String(first.code || 'UNKNOWN').replace(/[^A-Z0-9_]/g,'').slice(0,100));
        return;
      }
      if (first.data?.eligible !== true) { holder.remove(); return; }
      let rows;
      try { rows = V.supplierReturnRows(first.data); }
      catch (error) { holder.textContent = error.message; return; }
      if (!rows.length) { holder.remove(); return; }
      holder.innerHTML = V.supplierReturnPanel(rows);
      const syncReturns = () => {
        for (const row of holder.querySelectorAll('[data-return-row]')) {
          const send = row.querySelector('[data-return-submit]');
          if (!send) continue;
          try {
            V.supplierReturnPayload(rows[Number(row.dataset.returnRow)], field(row, '[data-return-ref]'),
              field(row, '[data-return-qty]'), !!row.querySelector('[data-return-confirm]')?.checked);
            send.disabled = !writable() || G.isBusy() || auxiliaryBusy;
          } catch { send.disabled = true; }
        }
      };
      holder.addEventListener('input', syncReturns);
      holder.addEventListener('change', syncReturns);
      syncReturns();
      holder.addEventListener('click', async event => {
        const button = event.target.closest('[data-return-submit]');
        if (!button || !current() || !writable() || auxiliaryBusy || G.isBusy()) return;
        const row = button.closest('[data-return-row]');
        const source = rows[Number(row.dataset.returnRow)];
        let payload;
        try {
          payload = V.supplierReturnPayload(source, field(row, '[data-return-ref]'), field(row, '[data-return-qty]'),
            !!row.querySelector('[data-return-confirm]')?.checked);
        } catch (error) { return report(error.message, true); }
        auxiliaryBusy = true;
        button.disabled = true;
        try {
          const result = await W.run(leaseSend, W.supplierReturn(target.market, source.line, payload));
          if (!result.ok) {
            if (!result.status || result.status >= 500) blocked = true;
            return report(message(result), true);
          }
          try {
            const readback = await readChecks();
            if (!readback.ok) throw new Error(message(readback));
            const confirmed = V.supplierReturnRows(readback.data).find(item => item.line === source.line);
            if (!confirmed || confirmed.returned < source.returned + payload.quantity) throw new Error('Retour non confirmé.');
            await reread();
            report('Retour physique attesté et relu.');
          } catch {
            blocked = true;
            report('Retour envoyé ; relecture non confirmée. Ne pas rejouer le geste.', true);
          }
        } finally {
          auxiliaryBusy = false;
          if (button.isConnected) button.disabled = false;
        }
      });
    }

    function departure(head, market) {
      head.dataset.r1 = 'departure';
      const panels = app.querySelectorAll('.dispatch-panel');
      if (panels.length !== 2) return;
      const nativeCreate = app.querySelector('[data-do="new-ship"]');
      if (nativeCreate) nativeCreate.hidden = true;
      const draw = () => {
        const selected = departures.get(market) || '';
        const parts = V.departurePanel({ ...S._hub, canWrite: shipWritable() }, market, selected);
        head.innerHTML = parts.create + parts.nav;
        panels[0].innerHTML = parts.current;
        const handover = panels[0].querySelector('a[data-do="handover"]');
        if (handover) {
          const entry = new URL('/admin', window.parent.location.origin);
          entry.hash = new URLSearchParams({ shippingMarket: market, shipment: selected }).toString();
          handover.href = entry.href;
        }
        panels[1].innerHTML = parts.available;
        setDataDo(head, 'data-c14');
        setDataDo(panels[1], 'data-c14');
        head.querySelector('[data-c14-select]').addEventListener('change', event => {
          departures.set(market, event.target.value);
          draw();
        });
        for (const panel of [head, panels[1]]) {
          panel.r1Departure = name => {
            const reference = name === 'shipment-open' ? '' : selected;
            const code = field(panels[1], '[data-c14-scan]');
            return { market, reference, code, current: () => panel.isConnected && marketOK(market) &&
              (name === 'shipment-open' ? true :
                departures.get(market) === reference && field(panels[1], '[data-c14-scan]') === code) };
          };
        }
      };
      draw();
    }

    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
    async function openPurchaseLines() {
      const data = await fetchJson('/api/purchasing/open-lines');
      const groups = [];
      for (const group of data.groups) {
        const market = group.market_code;
        if (!S._hub.markets.includes(market) || !marketOK(market) ||
            !uuid.test(group.supplier_id) || typeof group.procurement_hub_ref !== 'string' ||
            !group.procurement_hub_ref.trim()) continue;
        const byOrder = new Map();
        for (const line of group.lines) {
          if (!uuid.test(line.order_id) || !uuid.test(line.line_id) || line.market_code !== market ||
              line.groupable !== true || line.cancelled !== false || line.purchase_order_id !== null) continue;
          if (!byOrder.has(line.order_id)) byOrder.set(line.order_id, []);
          byOrder.get(line.order_id).push(line);
        }
        for (const [order, lines] of byOrder) groups.push({
          order, market, reference: lines[0].order_reference,
          supplier: group.supplier_name, lines,
          payload: { supplier_id: group.supplier_id, procurement_hub_ref: group.procurement_hub_ref,
            line_ids: lines.map(line => line.line_id).sort() },
        });
      }
      return groups;
    }

    // V44_ATELIERS_COMMUN_V1 — presentation only, no API or business writer.
    const atelierUI=(()=>{
      const make=(tag,cls,value)=>{const n=app.ownerDocument.createElement(tag);if(cls)n.className=cls;if(value!=null)n.textContent=String(value);return n;};
      const button=(cls,label)=>{const n=make('button',cls,label);n.type='button';return n;};
      function card(row,onSelect){
        const n=button('v44-purchase-order','');n.dataset.atelierKey=row.key;n.setAttribute('aria-pressed',String(!!row.selected));
        const head=make('span','v44-purchase-order-head');head.append(make('strong','code',row.reference),make('strong','v44-purchase-qty',row.amount||row.quantity||''));n.append(head);
        if(row.subtitle)n.append(make('span','v44-purchase-product-name',row.subtitle));
        if(row.supplier)n.append(make('span','v44-purchase-order-supplier',row.supplier));
        if(row.status)n.append(make('small','muted',row.status));
        // Only a verified server projection may populate ownership. No browser-local claim.
        if(row.claim?.active===true&&typeof row.claim.ownerLabel==='string'&&row.claim.ownerLabel.trim()){
          const owner=make('small','v44-atelier-owner','✓ '+(row.claim.mine?'Moi':row.claim.ownerLabel)+' · En cours');n.append(owner);
        }
        n.addEventListener('click',()=>onSelect(row,n));return n;
      }
      function sections(parent,files,onSelect){
        parent.replaceChildren();let total=0;const keys=new Set();
        for(const file of files){
          if(!Array.isArray(file.rows)||!file.rows.length)continue;
          const section=make('section','v44-atelier-file');section.dataset.atelierFile=file.id;
          section.append(make('h4','',file.title));
          for(const row of file.rows){if(!row.key||keys.has(row.key))throw Error('Identifiant de dossier ambigu.');keys.add(row.key);section.append(card(row,onSelect));total++;}
          parent.append(section);
        }
        if(!total)parent.append(make('p','muted','Aucun dossier à traiter.'));return total;
      }
      return Object.freeze({make,button,card,sections});
    })();
    let pendingWorkshopGroup=null;
    const purchaseGroupKey=group=>JSON.stringify([group.order,group.market,group.payload.supplier_id,group.payload.procurement_hub_ref,group.payload.line_ids]);
    const purchaseAmount=target=>target.amount!=null&&target.amount!==''&&Number.isFinite(Number(target.amount))&&/^[A-Z]{3}$/.test(target.currency||'')?new Intl.NumberFormat('fr-FR',{minimumFractionDigits:2,maximumFractionDigits:2}).format(Number(target.amount))+' '+target.currency:'';
    const purchaseStep=target=>target.status==='draft'?(target.commitment?'Achat à lancer':'Engagement à autoriser'):target.status==='notified'?'Confirmation fournisseur':'Règlement à autoriser';
    function purchasePOFile(selected){
      const rows=(S._hub.pos||[]).filter(p=>marketOK(p.market)&&hubTabAllowed(p.reference)&&['draft','notified','confirmed'].includes(p.status)&&!p.payment).map(p=>({
        key:'po:'+p.id,reference:p.reference,subtitle:[...new Set((p.lines||[]).map(l=>l.order).filter(Boolean))].join(' · '),supplier:po(p.reference)?.supplier||'',amount:purchaseAmount(p),quantity:p.ordered==null?'':p.ordered+' art.',status:purchaseStep(p),selected:p.reference===selected,kind:'po',target:p
      }));return {id:'purchase-active',title:'Achats en cours',rows};
    }
    function purchaseGroupFile(groups){return {id:'purchase-prepare',title:'Achats à préparer',rows:groups.map(group=>({key:'prepare:'+purchaseGroupKey(group),reference:group.reference||'Référence non disponible',subtitle:group.lines.map(l=>l.product_name||'Article non renseigné').join(' · '),supplier:group.supplier||'',quantity:group.lines.every(l=>l.effective_quantity!=null&&Number.isSafeInteger(Number(l.effective_quantity)))?'× '+group.lines.reduce((n,l)=>n+Number(l.effective_quantity),0):'',kind:'prepare',group}))};}

    function mountPreparation() {
      if (view !== 'board' || !writable() || S._hub.rights?.po !== true ||
          app.querySelector('[data-v44-purchase-preparation]')) return;
      const panel = document.createElement('details');
      panel.className = 'card v44-purchase-workshop';
      panel.dataset.v44PurchasePreparation = '';
      const title = document.createElement('summary');
      title.textContent = 'Atelier Achats';
      const list = document.createElement('div');
      list.setAttribute('aria-live', 'polite');
      const header=document.createElement('h2');header.className='v44-purchase-workshop-title';header.textContent='Atelier Achats';
      list.className='v44-purchase-workshop-body';
      const feedback=document.createElement('p');feedback.className='v44-purchase-feedback';feedback.setAttribute('role','status');
      const workshopReport=(message,error)=>{feedback.textContent=String(message);feedback.classList.toggle('warn',!!error);report(message,error);};
      panel.append(title,header,list,feedback);
      app.prepend(panel);
      const current = () => panel.isConnected && view === 'board' && writable() && S._hub.rights?.po === true;

      async function prepare(group, button) {
        if (!current() || !panel.open || !marketOK(group.market) || blocked || auxiliaryBusy || G.isBusy()) return;
        auxiliaryBusy = true;
        panel.setAttribute('aria-busy','true');
        button.disabled = true;
        let sent = false;
        try {
          const fresh = await openPurchaseLines();
          if (!current() || !panel.open) return;
          const matches = fresh.filter(candidate => candidate.order === group.order && candidate.market === group.market &&
            JSON.stringify(candidate.payload) === JSON.stringify(group.payload));
          if (matches.length !== 1) {
            button.remove();
            return workshopReport('Les lignes ont changé. Rouvrez les achats à préparer.', true);
          }
          sent = true;
          const result = await W.run(leaseSend, W.preparePo(group.payload));
          if (!result.ok) {
            if (!result.status || result.status >= 500) blocked = true;
            return workshopReport(message(result), true);
          }
          const id = result.data?.purchase_order?.id;
          if (!uuid.test(id)) throw new Error('Brouillon sans identifiant relisible.');
          const proof = await fetchJson('/api/purchasing/po/' + id);
          if (proof.purchase_order?.id !== id || proof.purchase_order.status !== 'draft' || proof.purchase_order.supplier_id !== group.payload.supplier_id ||
              proof.purchase_order.procurement_hub_ref !== group.payload.procurement_hub_ref ||
              proof.lines?.length !== group.payload.line_ids.length || proof.lines.some(line => line.order_id !== group.order) ||
              JSON.stringify(proof.lines.map(line => line.line_id).sort()) !== JSON.stringify(group.payload.line_ids)) {
            throw new Error('Le brouillon relu ne correspond pas à la commande.');
          }
          await reread();
          const prepared = S._hub.pos.find(po => po.id === id && po.market === group.market && marketOK(po.market));
          if (view === 'board' && prepared && hubTabAllowed(prepared.reference)) open(prepared.reference);
          workshopReport('Brouillon préparé.');
        } catch (error) {
          if (sent) blocked = true;
          workshopReport(sent ? 'Résultat à vérifier avant toute nouvelle préparation. ' + error.message : error.message, true);
        } finally {
          auxiliaryBusy = false;
          panel.removeAttribute('aria-busy');
          if (button.isConnected) button.disabled = blocked;
        }
      }

      let loadSequence=0;
      const make=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!=null)el.textContent=String(text);return el;};
      const button=(cls,text)=>{const el=make('button',cls,text);el.type='button';return el;};
      const total=group=>group.lines.every(l=>l.effective_quantity!=null&&l.effective_quantity!==''&&Number.isSafeInteger(Number(l.effective_quantity))&&Number(l.effective_quantity)>=0)?String(group.lines.reduce((n,l)=>n+Number(l.effective_quantity),0)):'—';
      const describe=group=>group.lines.map(l=>l.product_name||'Article non renseigné').join(' · ');
      // The native board may carry a stronger display rule than a sibling CSS selector.
      // Save only its presentation property; restore the precise original value/priority.
      const hiddenBoards=new Map();
      const syncWorkshop=()=>{
        const active=panel.isConnected&&panel.open&&current();
        if(!active){
          for(const [board,previous] of hiddenBoards){
            if(board.style.getPropertyValue('display')==='none'&&board.style.getPropertyPriority('display')==='important'){
              if(previous.value)board.style.setProperty('display',previous.value,previous.priority);
              else board.style.removeProperty('display');
            }
          }
          hiddenBoards.clear();
          if(app.getAttribute('data-v44-purchase-workshop-open')==='true')app.removeAttribute('data-v44-purchase-workshop-open');
          return;
        }
        app.setAttribute('data-v44-purchase-workshop-open','true');
        for(const board of app.querySelectorAll('.board')){
          if(panel.contains(board))continue;
          if(!hiddenBoards.has(board))hiddenBoards.set(board,{value:board.style.getPropertyValue('display'),priority:board.style.getPropertyPriority('display')});
          board.style.setProperty('display','none','important');
        }
      };
      const workshopObserver=new MutationObserver(()=>{syncWorkshop();if(!panel.isConnected)workshopObserver.disconnect();});
      workshopObserver.observe(app,{childList:true,subtree:true});
      title.addEventListener('click',ev=>{if(auxiliaryBusy||G.isBusy())ev.preventDefault();});
      panel.addEventListener('toggle',async()=>{
        syncWorkshop();
        const sequence=++loadSequence;
        title.textContent=panel.open?'← Vue d’ensemble':'Atelier Achats';
        if(!panel.open||!current())return;
        feedback.textContent='';list.textContent='Lecture des lignes à acheter…';
        try{
          const groups=await openPurchaseLines();
          if(!current()||!panel.open||sequence!==loadSequence)return;
          list.replaceChildren();
          const queue=make('section','v44-purchase-queue');queue.setAttribute('aria-label','Commandes à préparer');
          const qhead=make('div','v44-purchase-queue-head');qhead.append(make('h3','','Dossiers à traiter'),make('span','muted',String(groups.length+purchasePOFile(null).rows.length)+' dossier(s)'));queue.append(qhead);
          const detail=make('section','v44-purchase-detail');detail.setAttribute('aria-label','Préparation du dossier sélectionné');
          const rows=make('div','v44-purchase-queue-rows');queue.append(rows);list.append(queue,detail);
          const cards=[];let selected=-1;
          const clear=()=>{selected=-1;list.removeAttribute('data-selected');for(const card of cards)card.setAttribute('aria-pressed','false');detail.replaceChildren(make('h3','','Préparation de l’achat'),make('p','muted','Sélectionnez une commande à préparer.'));};
          const select=index=>{
            if(!current()||!panel.open||blocked||auxiliaryBusy||G.isBusy()||!groups[index])return;
            const group=groups[index];selected=index;list.dataset.selected='true';
            for(let i=0;i<cards.length;i++)cards[i].setAttribute('aria-pressed',String(i===index));
            const back=button('v44-purchase-back-list','← Commandes');back.addEventListener('click',()=>{if(!auxiliaryBusy&&!G.isBusy()){clear();cards[index]?.focus();}});
            const head=make('div','v44-purchase-detail-head');head.append(make('h3','','Préparation de l’achat'),back);
            const identity=make('div','v44-purchase-identity');identity.append(make('small','muted','Commande'),make('strong','code',group.reference||'Référence non disponible'));
            const supplier=make('div','v44-purchase-supplier');supplier.append(make('small','muted','Fournisseur'),make('strong','',group.supplier||'Non renseigné'));
            const products=make('div','v44-purchase-products');products.append(make('small','muted','Articles'));
            for(const line of group.lines){const row=make('div','v44-purchase-product');row.append(make('span','',line.product_name||'Article non renseigné'),make('strong','',line.effective_quantity==null?'—':'× '+line.effective_quantity));products.append(row);}
            const action=button('primary v44-purchase-submit','Préparer le bon fournisseur');action.dataset.v44PrepareOrder=group.order;
            action.addEventListener('click',()=>{if(selected===index)void prepare(group,action);});
            const footer=make('div','v44-purchase-footer');footer.append(action);
            detail.replaceChildren(head,identity,supplier,products,footer);
          };
          clear();
          atelierUI.sections(rows,[purchaseGroupFile(groups),purchasePOFile(null)],row=>{
            if(!current()||!panel.open||blocked||auxiliaryBusy||G.isBusy())return;
            if(row.kind==='po'){open(row.target.reference);return;}
            select(groups.indexOf(row.group));
          });
          const groupCards=rows.querySelectorAll('[data-atelier-file="purchase-prepare"] button[data-atelier-key]');
          if(groupCards.length!==groups.length)throw Error('File de préparation incohérente.');
          groupCards.forEach((card,index)=>{card.dataset.v44PrepareSelect=groups[index].order;cards.push(card);});
          if(pendingWorkshopGroup!==null){const key=pendingWorkshopGroup;pendingWorkshopGroup=null;const index=groups.findIndex(group=>purchaseGroupKey(group)===key);if(index>=0)select(index);else feedback.textContent='Le dossier n’est plus disponible. Sélectionnez une autre commande.';}
        }catch(error){if(current()&&sequence===loadSequence)list.textContent=error.message;}
      });
      if(pendingWorkshopGroup!==null)panel.open=true;
    }

    // A manual purchase without a supplier quote needs actual prices, currencies and
    // seller allocations. Reuse the canonical purchase form, never synthesize its values.
    function manualCaptureRequired(detail) {
      const po = detail.purchase_order;
      const qualified = po.trigger_mode !== 'auto' && ['local','whatsapp'].includes(po.supplier_platform) && po.supplier_system_key !== 'central_hub';
      return qualified || (po.trigger_mode === 'manual' &&
        detail.lines.some(line => line.expected_unit_price == null || !line.supplier_currency));
    }

    function mountManualCapture(panel, po, detail, current, read) {
      const form = window.KomerceCanonicalPurchasingWorkspace?.renderConfirmForm;
      if (typeof form !== 'function') throw new Error('Formulaire d’achat détaillé indisponible.');
      const fingerprint = data => JSON.stringify({
        po: [data.purchase_order.id, data.purchase_order.status, data.purchase_order.trigger_mode, data.purchase_order.sent_at],
        lines: data.lines.map(line => [line.line_id, line.market_code, line.quantity, line.cancelled, line.confirmed_quantity,
          line.expected_unit_price, line.supplier_currency, line.simulation_scope]),
        recipe: data.g6_recipe?.eligible === true,
      });
      const snapshot = fingerprint(detail);
      const simulated = detail.lines.every(line => line.simulation_scope === 'G6-BUYER');
      const feedback = document.createElement('p');
      feedback.setAttribute('data-workspace-feedback', '');
      feedback.setAttribute('role', 'status');
      const slot = document.createElement('section');
      slot.dataset.purchasingPo = po.id;
      panel.replaceChildren(feedback, slot);
      const busy = new Set();
      form(document, slot, detail.purchase_order, detail.lines, {
        root: panel, busy, embedded: true,
        async act(button, lock, spec) {
          if (!current() || auxiliaryBusy || G.isBusy()) {
            busy.delete(lock); button.disabled = true;
            return report('Dossier d’achat modifié ou occupé. Relisez le dossier.', true);
          }
          auxiliaryBusy = true;
          let sent = false;
          try {
            const fresh = await read();
            if (!current() || !fresh || !manualCaptureRequired(fresh) || fingerprint(fresh) !== snapshot)
              throw new Error('Dossier d’achat modifié. Relisez le dossier.');
            const ids = detail.lines.map(line => line.line_id);
            const payload = spec.body;
            if (lock !== 'confirm' || spec.url !== '/api/purchasing/po/' + po.id + '/confirm' ||
                !Array.isArray(payload?.lines) || payload.lines.length !== ids.length ||
                new Set(payload.lines.map(line => line.purchase_line_id)).size !== ids.length ||
                payload.lines.some(line => !ids.includes(line.purchase_line_id)) ||
                (simulated ? payload.simulated !== true : payload.simulated !== undefined))
              throw new Error('Confirmation hors du dossier courant.');
            sent = true;
            const result = await W.run(leaseSend, { method: 'POST', url: spec.url, body: payload });
            if (!result.ok) {
              if (!result.status || result.status >= 500) blocked = true;
              return report(message(result), true);
            }
            await reread();
            report('Confirmation enregistrée ; lecture rafraîchie.');
          } catch (error) {
            if (sent) blocked = true;
            report(error.message, true);
          } finally {
            busy.delete(lock);
            auxiliaryBusy = false;
            if (button.isConnected) button.disabled = blocked || !current() || sent;
          }
        },
      });
    }

    // Commande de recette G6 au prix déjà connu : le serveur n'accepte que la preuve simulée, jamais une saisie vendeur.
    const simulatedQuote = detail => detail.g6_recipe?.eligible === true && detail.lines.every(line =>
      line.simulation_scope === 'G6-BUYER' && line.expected_unit_price != null && Boolean(line.supplier_currency));

    async function mountSupplierSimulation(panel, po) {
      const current = () => panel.isConnected && view === po.reference && marketOK(po.market) && writable();
      const read = async () => {
        const detail = await fetchJson('/api/purchasing/po/' + po.id);
        const header = detail.purchase_order;
        const lines = detail.lines;
        if (header?.id !== po.id || header.status !== 'notified' ||
            header.trigger_mode === 'auto' || !lines?.length ||
            lines.some(line => line.market_code !== po.market ||
              line.cancelled !== false || !uuid.test(line.line_id))) return null;
        const scopes = new Set(lines.map(line => line.simulation_scope || null));
        const local=scopes.has('G6-LOCAL')&&detail.local_recipe?.scope==='G6-LOCAL'&&detail.local_recipe?.eligible===true;
        if (scopes.size !== 1 || (!scopes.has(null) && !local &&
            (!scopes.has('G6-BUYER') || detail.g6_recipe?.eligible !== true))) return null;
        return detail;
      };
      try {
        const detail = await read();
        if (!current() || !detail) return;
        const local=detail.local_recipe?.scope==='G6-LOCAL'&&detail.local_recipe?.eligible===true&&detail.lines.every(line=>line.simulation_scope==='G6-LOCAL');
        const qualifiedHuman=local&&detail.local_recipe?.qualified_human===true;
        if(qualifiedHuman&&(!manualCaptureRequired(detail)||detail.lines.length!==1||!uuid.test(detail.purchase_order.supplier_id)))return;
        if (manualCaptureRequired(detail)&&!qualifiedHuman&&!simulatedQuote(detail)) {
          if(local)return; // A qualified vendor must be admitted by the server.
          mountManualCapture(panel, po, detail, current, read);
          return;
        }
        // The original fixed-quote simulation is unchanged and remains recipe-only.
        if (!local&&(detail.g6_recipe?.eligible !== true || !detail.lines.every(line => line.simulation_scope === 'G6-BUYER'))) return;
        const confirming = Boolean(detail.purchase_order.sent_at);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'primary';
        button.dataset.v44VendorSimulation = confirming ? 'confirm' : 'sent';
        button.textContent = confirming ? 'Confirmer l’achat fournisseur simulé' : 'Attester l’envoi fournisseur simulé';
        const note = document.createElement('p');
        note.textContent = qualifiedHuman?'Recette locale isolée · vendeur qualifié exact · aucun contact fournisseur ni paiement externe.':local?'Recette locale isolée · aucun contact fournisseur.':'Recette staging · aucun contact fournisseur.';
        panel.replaceChildren(note, button);
        button.addEventListener('click', async () => {
          if (!current() || auxiliaryBusy || G.isBusy()) return;
          auxiliaryBusy = true;
          button.disabled = true;
          let sent = false;
          try {
            const fresh = await read();
            if (!current()) return;
            const scoped=fresh&&(local?fresh.local_recipe?.scope==='G6-LOCAL'&&fresh.local_recipe?.eligible===true&&fresh.lines.every(line=>line.simulation_scope==='G6-LOCAL'):fresh.g6_recipe?.eligible===true&&fresh.lines.every(line=>line.simulation_scope==='G6-BUYER'));
            if (!scoped || (local&&Boolean(fresh.local_recipe?.qualified_human)!==qualifiedHuman) || (qualifiedHuman?(fresh.lines.length!==1||fresh.purchase_order.supplier_id!==detail.purchase_order.supplier_id||!manualCaptureRequired(fresh)):manualCaptureRequired(fresh)&&!simulatedQuote(fresh)) ||
                Boolean(fresh.purchase_order.sent_at) !== confirming ||
                (confirming && fresh.purchase_order.supplier_order_id !== (local?'SIM-LOCAL-':'SIM-STAGING-') + po.id))
              throw new Error('Dossier fournisseur modifié. Relisez le dossier.');
            const lines = confirming ? fresh.lines.map(line => {
              if (!Number.isSafeInteger(Number(line.quantity)) || Number(line.quantity) <= 0 ||
                  !(Number(line.expected_unit_price) > 0) || !/^[A-Z]{3}$/.test(line.supplier_currency || ''))
                throw new Error('Quantité, prix ou devise fournisseur indisponible.');
              return { purchase_line_id: line.line_id, confirmed_quantity: Number(line.quantity),...(qualifiedHuman?{confirmed_unit_price:Number(line.expected_unit_price),confirmed_currency:line.supplier_currency}:{}) };
            }) : null;
            sent = true;
            const result = await W.run(leaseSend, W.simulateVendor(po.id, lines, local?'G6-LOCAL':undefined,confirming&&(qualifiedHuman||(!local&&manualCaptureRequired(fresh)))?fresh.purchase_order.supplier_id:null));
            if (!result.ok) {
              if (!result.status || result.status >= 500) blocked = true;
              return report(message(result), true);
            }
            await reread();
            report('Étape fournisseur simulée enregistrée.');
          } catch (error) {
            if (sent) blocked = true;
            report(error.message, true);
          } finally {
            auxiliaryBusy = false;
            if (button.isConnected) button.disabled = blocked;
          }
        });
      } catch {
        // Detail may be unavailable to a consultation role. The original form
        // and its own server authorization remain authoritative.
      }
    }

    // Both operational Hub profiles: agent and Hub director with actual grants.
    // Central and delegated consultation remain unchanged.
    let hubPostMode = 'work', hubPostFilter = null;
    const hubReadingView = () => ['exceptions','archive'].includes(view) || view.startsWith('ex:') || (view==='board' && hubPostMode==='follow');
    // The global physical scanner belongs to an opened dossier, never the Kanban.
    const hubScannerBlocked = () => view === 'board' || hubReadingView() || !!document.body.querySelector('[data-h03-context-dialog]');
    function syncHubScannerContext(){
      const reading=hubScannerBlocked();
      app.toggleAttribute?.('data-v44-hub-reading',reading);
      if(reading)scannerEnabled=false;
    }
    const dossierTasks = new Map();
    // H03: consult projected references without changing native tabs, filters,
    // draft forms or physical actions. Reuse the canonical 360 return policy.
    const contextAllowed=()=>isDir()&&!operator()&&!hubConsultation;
    const contextMarket=code=>contextAllowed()&&S._hub.markets.includes(code)&&marketOK(code);
    const contextData=()=>contextAllowed()?{
      order:S._hub.activeOrders||[],delivered:S._hub.deliveredOrders||[],
      po:S._hub.pos||[],box:S._hub.boxes||[],shipment:S._hub.shipments||[],
    }:{};
    const contextAPI=window.KomerceV44HubPost;
    const contextKey='komerce.hub.h03.return';
    function contextOrderLink(key, save, prior=[]){
      if(auxiliaryBusy||G.isBusy()||!['order','delivered'].includes(key.kind)||!contextAPI.contextObject(contextData(),key,contextMarket))return null;
      try{
        const parent=window.parent, nav=parent.KomerceCanonicalNavigation, loc=parent.location;
        if(!['/admin','/admin/hub'].includes(loc.pathname)||!contextSession?.id)return null;
        // The frozen V44 shell need not mount canonical navigation. Only an
        // authenticated admin may use that fallback; no Hub role is upgraded.
        if(nav?.canAccessSurface){
          if(!nav.canAccessSurface(parent.KOMERCE_CANONICAL_AUTH_USER||contextSession,'order-360',parent.KOMERCE_CANONICAL_ADMIN_CONTEXT,key.market))return null;
        }else if(contextSession.role!=='admin')return null;
        const origin=new URL(loc.href);
        origin.searchParams.delete('hub_resume');
        if(filter==='ALL')origin.searchParams.delete('market');else origin.searchParams.set('market',filter);
        // R0 reads its entry from the hash, not the canonical market query.
        const entry=new URLSearchParams(origin.hash.slice(1));entry.set('page','hub');entry.set('market',filter);origin.hash=entry.toString();
        // Keep the search and exact object in same-tab session storage, never in the URL.
        if(save){
          const token=parent.crypto.randomUUID();
          parent.sessionStorage.setItem(contextKey,JSON.stringify({token,actor:contextSession.id,filter,mode:hubPostMode,lane:hubPostFilter,search,view,key,prior,at:Date.now()}));
          origin.searchParams.set('hub_resume',token);
        }
        const target='/admin/orders/'+encodeURIComponent(key.reference)+'?market_code='+encodeURIComponent(key.market)+'&market='+encodeURIComponent(key.market);
        const back=origin.pathname+origin.search+origin.hash;
        return nav?.withReturnTo ? nav.withReturnTo(target,back,'Retour au Hub') :
          target+'&'+new URLSearchParams({return_to:back,return_label:'Retour au Hub'}).toString();
      }catch{return null;}
    }
    const hubContext={
      data:contextData,marketOK:contextMarket,
      open:(key,trigger,prior=[])=>{if(contextAllowed()&&!auxiliaryBusy&&!G.isBusy())contextAPI.openContextDossier(app,key,trigger,hubContext,prior);},
      orderLink:contextOrderLink,navigate:url=>window.parent.location.assign(url),
    };
    function resumeHubContext(){
      if(!contextAllowed())return;
      try{
        const parent=window.parent, loc=parent.location;
        if(!['/admin','/admin/hub'].includes(loc.pathname)||!contextSession?.id)return;
        const url=new URL(loc.href), token=url.searchParams.get('hub_resume');
        if(!token)return;
        const saved=JSON.parse(parent.sessionStorage.getItem(contextKey)||'null');
        url.searchParams.delete('hub_resume');
        parent.history.replaceState(parent.history.state,'',url.pathname+url.search+url.hash);
        if(!saved||saved.token!==token)return;
        parent.sessionStorage.removeItem(contextKey);
        if(saved.actor!==contextSession.id||saved.filter!==filter||Date.now()-saved.at>3600000||
          !contextAPI.contextObject(contextData(),saved.key,contextMarket))return;
        hubPostMode=['work','follow','operations'].includes(saved.mode)?saved.mode:'work';
        hubPostFilter=typeof saved.lane==='string'?saved.lane:null;
        search=typeof saved.search==='string'?saved.search:'';
        view='board';
        if(typeof saved.view==='string'&&findPo(saved.view)&&hubTabAllowed(saved.view)){open(saved.view);}
        else render();
        hubContext.open(saved.key,app.querySelector('#search'),Array.isArray(saved.prior)?saved.prior:[]);
      }catch{ /* no restore if storage or scope unavailable */ }
    }

    // H04: real operational blockers use existing PO/packing gestures only.
    let exceptionReturn=null;
    const exceptionAllowed=()=> (isAgent()||isDir())&&!operator()&&!hubConsultation;
    const exceptionMarket=code=>exceptionAllowed()&&S._hub.markets.includes(code)&&marketOK(code);
    function exceptionRoute(ref){
      if(!ref||!exceptionMarket(ref.market))return null;
      if(ref.kind==='po'){
        const matches=S._hub.pos.filter(p=>p.market===ref.market&&p.reference===ref.reference);
        if(matches.length===1&&hubTabAllowed(ref.reference))return ref.reference;
      }
      if(ref.kind==='box'){
        const projected=S._hub.boxes.filter(b=>b.market===ref.market&&b.reference===ref.reference);
        const physical=S.boxes.filter(b=>b.id===ref.reference&&b.group?.split('|')[0]===ref.market&&!b.ship);
        if(projected.length===1&&physical.length===1){
          const route='pack:'+physical[0].group;
          if(hubTabAllowed(route))return route;
        }
      }
      return null;
    }
    function mountExceptionPost(){
      if(!exceptionAllowed())return;
      if(view==='exceptions'){
        exceptionReturn=null;
        const host=app.querySelector('.exception-board');
        if(!host)return;
        contextAPI.mountExceptions(host,S._hub.exceptionProjection,exceptionMarket,search,{
          label:ref=>exceptionRoute(ref)?(ref.kind==='po'?'Ouvrir PO · '+ref.reference:'Atelier KomBox · '+ref.reference)
            :contextAllowed()&&contextAPI.contextObject(contextData(),ref,contextMarket)?'Consulter · '+ref.reference:null,
          open:(row,ref,trigger)=>{
            if(view!=='exceptions'||!exceptionAllowed()||auxiliaryBusy||G.isBusy())return;
            const live=contextAPI.filterExceptions(S._hub.exceptionProjection,exceptionMarket,search).rows;
            if(!live.some(r=>r.key===row.key&&r.market===row.market&&r.refs.some(k=>k.kind===ref.kind&&k.reference===ref.reference&&k.market===ref.market)))return;
            const route=exceptionRoute(ref);
            if(route){
              exceptionReturn={scope:filter,route,search};
              open(route);
            } else if(contextAllowed())hubContext.open(ref,trigger);
          }
        });
      }else if(exceptionReturn&&exceptionReturn.scope===filter&&(view===exceptionReturn.route||view==='pack:all'&&exceptionReturn.route.startsWith('pack:'))){
        const header=app.querySelector('.v22nav .top');
        if(header&&!header.querySelector('[data-h04-return]')){
          const button=app.ownerDocument.createElement('button');button.type='button';button.className='pill';
          button.dataset.h04Return='';button.textContent='Retour aux exceptions';
          button.addEventListener('click',()=>{
            if(!exceptionReturn||exceptionReturn.scope!==filter||auxiliaryBusy||G.isBusy())return;
            search=exceptionReturn.search;exceptionReturn=null;action('view','exceptions');
          });
          header.append(button);
        }
      }else{
        exceptionReturn=null;
        app.querySelector('[data-h04-return]')?.remove();
      }
    }
    function mountHubPost() {
      if (view !== 'board' || !(isAgent() || isDir()) || operator() || hubConsultation || !app.querySelector('.board')) return;
      app.dataset.v44MockView=hubPostMode==='operations'?'operations':hubPostMode==='follow'?'follow':'work';
      syncHubScannerContext();
      window.KomerceV44HubPost?.mount(app, hubPostMode, mode => {
        if(auxiliaryBusy||G.isBusy())return;
        hubPostMode = mode;
        hubPostFilter = null;
        mountHubPost();
      }, hubPostFilter, filter => {
        hubPostFilter = filter;
        mountHubPost();
      }, isDir(), isDir() ? S.boxes.filter(b => b.id && b.group && marketOK(b.group.split('|')[0]) && ['open','sealed'].includes(b.state) && !b.ship).map(b => { const market=b.group.split('|')[0]; const matches=(S._hub?.boxes||[]).filter(x=>x.market===market&&x.reference===b.id); const row=matches.length===1?matches[0]:null; return {...b,market,destination:b.group.split('|').slice(1).join(' · '),weight:row?.gross_weight_kg??null,contents:row?.contents??null}; }) : [], isDir() ? (S._hub?.shipments || []).filter(s => s.reference && marketOK(s.market)).map(s => ({...s, boxes: window.KomerceV44HubPost.shipmentBoxes(S._hub?.boxes, s)})) : [], isDir() ? window.KomerceV44HubPost.filterDeliveredOrders(S._hub?.deliveredOrders, marketOK, search) : null, isDir() && Array.isArray(S._hub?.activeOrders) ? S._hub.activeOrders.filter(o => marketOK(o.market)) : null, isDir() ? S.pos.filter(p => marketOK(p.market) && ['commitment','buy','arrival'].includes(p.stage) && (p.stage !== 'arrival' || !settled(p)) && (!search || [p.id,p.supplier,...p.lines.map(l=>l.order)].join(' ').toLowerCase().includes(search.toLowerCase()))).map(p=>({id:p.id,supplier:p.supplier,market:p.market,stage:p.stage,remaining:rem(p)})) : null, contextAllowed()?hubContext:null);
    }

    // V44_COMPACT_PO_WORKSHOP_V1 — unified queue + native purchase form.
    let compactPoState=null;
    function restoreCompactPo(){
      const st=compactPoState;if(!st)return;compactPoState=null;
      for(const [node,previous] of st.hidden){if(node.style.getPropertyValue('display')==='none'&&node.style.getPropertyPriority('display')==='important'){
        if(previous.value)node.style.setProperty('display',previous.value,previous.priority);else node.style.removeProperty('display');
      }}
      for(const [node,marker] of st.moved){if(marker.isConnected)marker.replaceWith(node);}
      st.shell.remove();
    }
    function mountCompactPurchase(target){
      const work=app.querySelector('[data-r1="purchase"]'),nav=app.querySelector('.v22nav');
      const board=nav?.querySelector('[data-do="view"][data-id="board"]');
      const active=target&&work&&nav&&board&&writable()&&S._hub.rights?.po===true&&!hubConsultation&&
        ['draft','notified','confirmed'].includes(target.status)&&!target.payment&&view===target.reference;
      if(!active){restoreCompactPo();return;}
      if(compactPoState&&(compactPoState.work!==work||!compactPoState.shell.isConnected||compactPoState.ref!==target.reference))restoreCompactPo();
      if(!compactPoState){
        const {make,button,sections}=atelierUI,doc=app.ownerDocument;
        const shell=make('section','v44-po-workshop');shell.dataset.v44CompactPurchaseDossier=target.reference;
        const toolbar=make('div','v44-atelier-toolbar');const home=button('v44-atelier-return','← Vue d’ensemble');home.addEventListener('click',()=>{if(!auxiliaryBusy&&!G.isBusy()){pendingWorkshopGroup=null;board.click();}});toolbar.append(make('h2','','Atelier Achats'),home);
        const body=make('div','v44-purchase-workshop-body');body.dataset.selected='true';
        const queue=make('section','v44-purchase-queue');queue.setAttribute('aria-label','Dossiers à traiter');const qhead=make('div','v44-purchase-queue-head');const count=make('span','muted','');qhead.append(make('h3','','Dossiers à traiter'),count);const rows=make('div','v44-purchase-queue-rows');queue.append(qhead,rows);
        const panel=make('section','v44-purchase-detail');panel.dataset.v44PoAction='';
        const mobileBack=button('v44-purchase-back-list','← Dossiers');mobileBack.addEventListener('click',()=>{if(!auxiliaryBusy&&!G.isBusy()){delete body.dataset.selected;}});panel.append(mobileBack);
        const header=make('div','v44-atelier-context');header.append(make('strong','code',target.reference));
        const refs=[...new Set((target.lines||[]).map(l=>l.order).filter(r=>typeof r==='string'&&r))];if(refs.length)header.append(make('p','',refs.join(' · ')));
        const supplier=po(view)?.supplier;if(supplier)header.append(make('p','muted',supplier));
        const facts=make('div','v44-po-workshop-facts');const fact=(label,value)=>{const n=make('div','');n.append(make('small','muted',label),make('strong','',value));return n;};
        if(target.ordered!=null)facts.append(fact('Articles',String(target.ordered)));const amount=purchaseAmount(target);if(amount){const f=fact('Montant fournisseur',amount);f.dataset.v44PoAmount='';facts.append(f);}header.append(facts);panel.append(header);
        const more=make('details','v44-po-workshop-more');more.append(make('summary','','Justificatifs complémentaires et commandes liées'));
        const moved=[];const move=(node,dest)=>{const marker=doc.createComment('v44-po-native-position');node.before(marker);moved.push([node,marker]);dest.append(node);};
        const proof=[...app.querySelectorAll('h2,h3')].find(n=>n.textContent.trim().startsWith('Justificatifs d’achat'))?.closest('.card');
        const linked=[...app.querySelectorAll('button,a')].find(n=>n.textContent.trim()==='Commandes liées');
        if(proof&&!proof.contains(work)&&!proof.contains(nav))move(proof,more);
        if(linked&&linked.isConnected&&!more.contains(linked)&&!nav.contains(linked)&&!work.contains(linked))move(linked,more);
        move(work,panel);if(more.children.length>1)panel.append(more);body.append(queue,panel);shell.append(toolbar,body);
        const st=compactPoState={shell,work,ref:target.reference,moved,hidden:new Map(),nav};app.append(shell);
        const draw=groups=>{if(compactPoState!==st||!shell.isConnected)return;const n=sections(rows,[purchasePOFile(target.reference),purchaseGroupFile(groups)],row=>{
          if(auxiliaryBusy||G.isBusy()||blocked)return;
          if(row.kind==='po'){if(row.target.reference===view){body.dataset.selected='true';return;}open(row.target.reference);}
          else{pendingWorkshopGroup=purchaseGroupKey(row.group);board.click();}
        });count.textContent=n+' dossier(s)';};
        draw([]);void openPurchaseLines().then(draw).catch(()=>{if(compactPoState===st&&shell.isConnected)rows.append(make('p','muted','Préparations non relues. Retour à la vue d’ensemble pour réessayer.'));});
      }
      const st=compactPoState;const keep=[st.shell];
      const hide=node=>{if(!st.hidden.has(node))st.hidden.set(node,{value:node.style.getPropertyValue('display'),priority:node.style.getPropertyPriority('display')});if(node.style.getPropertyValue('display')!=='none'||node.style.getPropertyPriority('display')!=='important')node.style.setProperty('display','none','important');};
      const prune=parent=>{for(const child of parent.children){if(keep.includes(child))continue;if(keep.some(k=>child.contains(k)))prune(child);else hide(child);}};prune(app);
      if(st.shell.querySelector('[data-v44-po-amount]'))for(const line of work.querySelectorAll(':scope > p'))if(line.textContent.trim().startsWith('Montant du dossier ·'))hide(line);
    }

    // V44_ATELIERS_AGENTS_V1 — reuse the common list and the native action DOM.
    // V44_ATELIERS_AGENTS_V2 — native navigation and diagnostic presentation.
    let agentWorkshopMode=null, agentWorkshopState=null;
    const agentFiles=[['receipt','Réception & contrôle'],['labels','Étiquetage'],['packing','KOMBOX'],['shipping','Départs']];
    const agentEligible=()=>isAgent()&&!isDir()&&!operator()&&!hubConsultation&&writable()&&S._hub.rights?.po!==true;
    function agentQueueFiles(){
      const files=new Map(agentFiles.map(([id,title])=>[id,{id:'hub-'+id,title,rows:[]}]));
      const add=(mode,row)=>{const f=files.get(mode);if(!f.rows.some(r=>r.key===row.key))f.rows.push(row);};
      for(const p of S._hub.pos||[]){
        if(!marketOK(p.market)||!hubTabAllowed(p.reference))continue;
        const native=po(p.reference);if(!native||native.stage!=='arrival')continue;
        const base={reference:p.reference,subtitle:[...new Set((p.lines||[]).map(l=>l.order).filter(Boolean))].join(' · '),supplier:native.supplier||'',route:p.reference};
        const remaining=rem(native);
        // Grouped arrivals keep their dedicated native journey. Do not bypass it.
        if(Number.isFinite(remaining)&&remaining>0&&!deliveryOf(native))add('receipt',{...base,key:'receipt:'+p.id,quantity:remaining+' art. attendus'});
        const allocations=V.articleLabelRows(S._hub,p);
        if(allocations.length)add('labels',{...base,key:'labels:'+p.id,quantity:allocations.reduce((n,r)=>n+r.quantity,0)+' art. à placer'});
      }
      // The physical lanes are the canonical native projection of destinations/rails.
      // Re-render into an inert template: no event, HTTP request or writer is executed.
      const template=app.ownerDocument.createElement('template');template.innerHTML=board();
      for(const tile of template.content.querySelectorAll('.board .ticket[data-do="open"][data-id]')){
        const route=tile.dataset.id,mode=route.startsWith('pack:')?'packing':route.startsWith('ship:')?'shipping':null;
        if(!mode||!hubTabAllowed(route))continue;
        const group=route.slice(5);if(group!=='all'&&(group.split('|').length!==3||!marketOK(group.split('|')[0])))continue;
        const ref=group==='all'?'Toutes les destinations':window.KomerceV44LogisticsPresentation?.boxContext(group)||tile.querySelector('strong')?.textContent?.trim();
        if(!ref)continue;
        add(mode,{key:mode+':'+route,reference:ref,subtitle:tile.querySelector('.meta')?.textContent?.trim()||'',route});
      }
      return files;
    }
    function restoreAgentWorkshop(){
      const st=agentWorkshopState;if(!st)return;agentWorkshopState=null;
      for(const [node,old] of st.hidden){if(node.style.getPropertyValue('display')==='none'&&node.style.getPropertyPriority('display')==='important'){
        if(old.value)node.style.setProperty('display',old.value,old.priority);else node.style.removeProperty('display');
      }}
      for(const [node,marker] of st.moved){if(marker.isConnected)marker.replaceWith(node);}
      st.shell.remove();
    }
    // V44_ATELIERS_AGENTS_V3 — route and workshop are separate states.
    let agentNavigation=false;
    function compactAgentLabels(pane){
      for(const table of pane.querySelectorAll('.receipt-table > table')){
        const headers=[...table.querySelectorAll('thead th')].map(n=>n.textContent.trim());
        if(JSON.stringify(headers)!==JSON.stringify(['Article / commande','Destination','À placer','Étiquettes émises (allocation)','Action']))continue;
        const rows=[...table.querySelectorAll('tbody > tr')];
        if(!rows.length||rows.some(row=>row.cells.length!==5))continue;
        const list=atelierUI.make('div','v44-agent-label-cards');list.setAttribute('role','list');
        for(const row of rows){
          const card=atelierUI.make('div','v44-agent-label-card');card.setAttribute('role','listitem');
          [...row.cells].forEach((cell,i)=>{
            const slot=atelierUI.make('div','v44-agent-label-field');slot.dataset.labelField=String(i);
            if(i===2||i===3)slot.append(atelierUI.make('small','muted',headers[i]));
            // Move existing child nodes, including buttons, not copies or new writers.
            while(cell.firstChild)slot.append(cell.firstChild);
            card.append(slot);
          });list.append(card);
        }
        table.replaceWith(list);
      }
    }
    function agentListOnly(){
      restoreAgentWorkshop();view='board';render();mountAgentWorkshops(null);
    }
    function selectAgentDossier(row,mode){
      if(agentNavigation)return;
      agentNavigation=true;agentWorkshopMode=mode;
      delete app.dataset.v44AgentRenderError;
      const previousTabs=[...tabs],previousFilter=packFilter;
      try{
        restoreAgentWorkshop();
        if(row.route==='pack:all')packFilter='ALL';
        open(row.route);
        // Synchronously bind the native panel, before the next browser paint.
        mountContracts();
        const expected={receipt:'.receipt-work',labels:'[data-r1="labels"]',packing:'.workbench',shipping:'.dispatch-panel'}[mode];
        const shell=app.querySelector('[data-v44-agent-workshop="'+mode+'"]');
        const selected=[...shell?.querySelectorAll('[data-atelier-key][aria-pressed=true]')||[]];
        if(!shell?.querySelector(expected)||selected.length!==1||selected[0].dataset.atelierKey!==row.key)throw Error('LOCAL_AGENT_NATIVE_PANEL_NOT_RENDERED');
      }catch(error){
        const message=String(error?.message||'Rendu natif indisponible').slice(0,200);
        // Native open can set view before render throws. Roll back only navigation.
        tabs=previousTabs;packFilter=previousFilter;agentWorkshopMode=mode;
        agentListOnly();app.dataset.v44AgentRenderError=message;
        const detail=app.querySelector('[data-v44-agent-action]');
        if(detail){const status=atelierUI.make('p','muted','Dossier non ouvert. Relisez la file ou choisissez un autre dossier.');status.setAttribute('role','alert');detail.append(status);}
        console.error('[V44_AGENT_NATIVE_RENDER]',error?.name||'Error',message,String(error?.stack||'').split('\n').slice(1,5).join(' '));
      }finally{agentNavigation=false;}
    }
    function mountAgentWorkshops(target){
      if(!agentEligible()){agentWorkshopMode=null;restoreAgentWorkshop();return;}
      const nav=app.querySelector('.v22nav'),home=nav?.querySelector('[data-do="view"][data-id="board"]');
      if(!home){restoreAgentWorkshop();return;}
      const {make,button,sections}=atelierUI;
      const busy=()=>blocked||auxiliaryBusy||G.isBusy();
      const files=agentQueueFiles();
      const selectedRoute=view.startsWith('pack:')?(packFilter==='ALL'?'pack:all':'pack:'+packFilter):view;
      const hasRoute=mode=>files.get(mode)?.rows.some(r=>r.route===selectedRoute);
      // After a successful action, the current dossier may leave its file.
      // Stay in that file and show the remaining queue, never jump to another task.
      const operational=view.startsWith('pack:')||view.startsWith('ship:')||!!target;
      if(view!=='board'&&operational&&agentWorkshopMode&&!hasRoute(agentWorkshopMode)&&!agentNavigation){agentListOnly();return;}
      let mode=view==='board'?agentWorkshopMode:agentWorkshopMode&&hasRoute(agentWorkshopMode)?agentWorkshopMode:view.startsWith('pack:')?'packing':view.startsWith('ship:')?'shipping':target&&po(view)?.stage==='arrival'?(hasRoute('receipt')?'receipt':hasRoute('labels')?'labels':null):null;
      if(!mode||!files.has(mode)){
        restoreAgentWorkshop();agentWorkshopMode=null;
        if(view==='board'){
          const toolbar=app.querySelector('.toolbar');if(!toolbar)return;
          let shortcuts=toolbar.querySelector('[data-v44-agent-workshop-shortcuts]');
          if(!shortcuts){shortcuts=make('div','v44-agent-shortcuts');shortcuts.dataset.v44AgentWorkshopShortcuts='';toolbar.append(shortcuts);}
          const sig=JSON.stringify([...files].map(([id,f])=>[id,f.rows.length]));
          if(shortcuts.dataset.signature!==sig){shortcuts.dataset.signature=sig;shortcuts.replaceChildren();for(const [id,title] of agentFiles){const f=files.get(id),b=button('',''+title+' · '+f.rows.length);b.dataset.v44AgentFile=id;b.addEventListener('click',()=>{if(busy())return;agentWorkshopMode=id;mountAgentWorkshops(null);});shortcuts.append(b);}}
        }return;
      }
      const detailMode=view!=='board';
      let panes=[];
      if(detailMode){
        if(mode==='receipt'||mode==='labels'){
          const task=mode==='receipt'?'receipt':'labels';
          const pane=app.querySelector(mode==='receipt'?'.receipt-work':'[data-r1="labels"]');
          if(!pane){restoreAgentWorkshop();return;}
          const taskControl=app.querySelector('[data-v44-hub-dossier-tasks] [data-hub-task="'+task+'"]');
          if(taskControl&&taskControl.getAttribute('aria-pressed')!=='true')taskControl.click();
          if(mode==='labels')compactAgentLabels(pane);
          panes=[pane];
        }else if(mode==='packing')panes=[...app.querySelectorAll('.pack-head:not(.dispatch-head),.workbench')].filter(n=>!n.parentElement.closest('.workbench'));
        else panes=[...app.querySelectorAll('.dispatch-head,.dispatch-panel')];
        // Do not conceal a physical operation when its canonical surface is absent.
        if(!panes.length){restoreAgentWorkshop();return;}
      }
      agentWorkshopMode=mode;
      const signature=JSON.stringify([mode,view,selectedRoute]);
      if(agentWorkshopState&&(!agentWorkshopState.shell.isConnected||agentWorkshopState.signature!==signature||panes.length!==agentWorkshopState.panes.length||panes.some((p,i)=>p!==agentWorkshopState.panes[i])))restoreAgentWorkshop();
      if(!agentWorkshopState){
        const shell=make('section','v44-po-workshop v44-agent-workshop');shell.dataset.v44AgentWorkshop=mode;
        const toolbar=make('div','v44-atelier-toolbar');const back=button('v44-atelier-return','← Vue d’ensemble');back.addEventListener('click',()=>{if(busy())return;agentWorkshopMode=null;restoreAgentWorkshop();if(view==='board')mountAgentWorkshops(null);else home.click();});toolbar.append(make('h2','',files.get(mode).title),back);
        const body=make('div','v44-purchase-workshop-body');if(detailMode)body.dataset.selected='true';
        const queue=make('section','v44-purchase-queue');queue.setAttribute('aria-label','Dossiers à traiter');const qhead=make('div','v44-purchase-queue-head'),count=make('span','muted','');qhead.append(make('h3','','Dossiers à traiter'),count);const rows=make('div','v44-purchase-queue-rows');queue.append(qhead,rows);
        const panel=make('section','v44-purchase-detail');panel.dataset.v44AgentAction='';
        const mobileBack=button('v44-purchase-back-list','← Dossiers');mobileBack.addEventListener('click',()=>{if(!busy())delete body.dataset.selected;});panel.append(mobileBack);
        const moved=[];const move=(node)=>{const marker=app.ownerDocument.createComment('v44-agent-native-position');node.before(marker);moved.push([node,marker]);panel.append(node);};
        if(detailMode){const header=make('div','v44-atelier-context');const row=files.get(mode).rows.find(r=>r.route===selectedRoute);header.append(make('strong','code',row?.reference||target?.reference||selectedRoute));if(row?.subtitle)header.append(make('p','muted',row.subtitle));if(row?.supplier)header.append(make('p','muted',row.supplier));panel.append(header);
          const scanner=app.querySelector('.scannerbar');if(scanner&&!panes.some(p=>p.contains(scanner)))move(scanner);
          panes.forEach(move);
        }else panel.append(make('p','muted','Sélectionnez un dossier dans la file.'));
        body.append(queue,panel);shell.append(toolbar,body);
        const st=agentWorkshopState={shell,signature,panes,moved,hidden:new Map(),rows,count,body};app.append(shell);
      }
      const st=agentWorkshopState, f=files.get(mode);
      const projected=f.rows.map(r=>({...r,selected:detailMode&&r.route===selectedRoute}));
      const sig=JSON.stringify(projected);
      if(st.queueSignature!==sig){st.queueSignature=sig;const n=sections(st.rows,[{...f,rows:projected}],row=>{if(busy()||!hubTabAllowed(row.route))return;agentWorkshopMode=mode;if(detailMode&&row.route===selectedRoute){st.body.dataset.selected='true';return;}selectAgentDossier(row,mode);});st.count.textContent=n+' dossier(s)';}
      // Keep native nodes attached; the original delegated handlers and scanner IDs survive.
      for(const child of app.children){if(child===st.shell)continue;if(!st.hidden.has(child))st.hidden.set(child,{value:child.style.getPropertyValue('display'),priority:child.style.getPropertyPriority('display')});if(child.style.getPropertyValue('display')!=='none'||child.style.getPropertyPriority('display')!=='important')child.style.setProperty('display','none','important');}
    }

    // V44_TASK_LEASE_PILOT_V1 — V44_TASK_LEASE_HUB_SHARED_V2. Consultation is not a reservation.
    const leaseToken=window.crypto.randomUUID();
    const leaseURL='/api/hub/task-leases';
    let leaseRows=[], leaseHeld=null, leaseWorking=false, leaseFresh=false, leaseFailure='', leaseLastRead=0;
    const leaseSame=(a,b)=>!!a&&!!b&&a.market===b.market&&a.kind===b.kind&&a.resource===b.resource;
    const leaseLive=l=>!!l&&Number.isFinite(Date.parse(l.expires_at))&&Date.parse(l.expires_at)>Date.now();
    const leaseOwner=scope=>leaseFresh?leaseRows.find(l=>leaseSame(l,scope)&&leaseLive(l)):null;
    const leaseKinds=new Set(['purchase','receipt','labels','packing','shipping']);
    const leaseValid=(kind,key)=>kind==='shipping'?/^[A-Za-z0-9_.:-]{3,96}$/.test(key||''):uuid.test(key||'');
    const leaseScope=(market,kind,resource)=>leaseKinds.has(kind)&&S._hub.markets.includes(market)&&marketOK(market)&&leaseValid(kind,resource)?{market,kind,resource}:null;
    function leaseScopeForCard(card){
      const key=card?.dataset.atelierKey||'',match=key.match(/^(receipt|labels|purchase):(.+)$/);
      if(!match)return null;
      const p=(S._hub.pos||[]).find(p=>p.id===match[2]&&marketOK(p.market));
      return p?leaseScope(p.market,match[1],p.id):null;
    }
    const leaseVisible=n=>!!n?.getClientRects().length&&getComputedStyle(n).visibility!=='hidden';
    function leaseContext(){
      if(!S._hub||!window.frameElement?.getClientRects().length||hubConsultation||operator()||!writable())return null;
      const shell=app.querySelector('[data-v44-agent-workshop]');
      if(agentEligible()&&leaseVisible(shell)){
        const kind=shell.dataset.v44AgentWorkshop;
        if(['receipt','labels','packing','shipping'].includes(kind))return {shell,kind,header:shell.querySelector('.v44-atelier-context')};
      }
      const purchase=app.querySelector('[data-v44-compact-purchase-dossier]');
      if(S._hub.rights?.po===true&&leaseVisible(purchase)&&purchase.dataset.v44CompactPurchaseDossier===view&&leaseVisible(purchase.querySelector('[data-r1="purchase"]'))){
        return {shell:purchase,kind:'purchase',header:purchase.querySelector('.v44-atelier-context')||purchase.querySelector('[data-v44-po-action]')};
      }
      return null;
    }
    function leasePackingOptions(){
      const group=packFilter;
      if(!view.startsWith('pack:'))return [];
      return (S._hub.boxes||[]).filter(b=>{
        if(!leaseScope(b.market,'packing',b.id))return false;
        const native=box(b.reference);
        return native&&native.group&&(group==='ALL'||native.group===group)&&!['DELIVERED','HANDED_OVER','CANCELLED'].includes(b.state);
      });
    }
    function leaseCurrent(){
      const context=leaseContext();if(!context?.header)return null;
      const {shell,kind}=context;
      if(kind==='labels'||kind==='receipt'){
        const card=shell.querySelector('[data-atelier-key][aria-pressed="true"]');
        const scope=leaseScopeForCard(card),p=scope&&findPo(view);
        if(!p||scope.kind!==kind||p.id!==scope.resource||p.market!==scope.market||!shell.querySelector('[data-r1="'+kind+'"]'))return null;
        return scope;
      }
      if(kind==='purchase'){
        const p=findPo(view);return p?leaseScope(p.market,kind,p.id):null;
      }
      if(kind==='packing'){
        const key=context.header.querySelector('[data-v44-lease-box-select]')?.value;
        const selected=leasePackingOptions().find(b=>b.id===key);
        return selected?leaseScope(selected.market,kind,selected.id):null;
      }
      if(kind==='shipping'){
        const panel=shell.querySelector('.dispatch-head');
        if(typeof panel?.r1Departure!=='function')return null;
        const d=panel.r1Departure('shipment-attach');
        const matches=(S._hub.shipments||[]).filter(s=>s.market===d.market&&s.reference===d.reference);
        return matches.length===1&&d.current()?leaseScope(d.market,kind,d.reference):null;
      }
      return null;
    }
    function leaseBusy(){return G.isBusy()||auxiliaryBusy;}
    const leaseActionKind=(name,id)=>({
      'article-issue':'labels','receive-legacy':'receipt','receive-quality':'receipt',
      'engage':'purchase','dir-pay':'purchase','buy':'purchase','v4-launch':'purchase','po-sent':'purchase','v11-pay':'purchase','v11-confirm':'purchase',
      'scan-unit':'packing','add-unit':'packing','scan-remove':'packing','remove-unit':'packing','seal':'packing','verify-box':'packing',
      'shipment-attach':'shipping','shipment-detach':'shipping'
    })[name]||(name==='aux-write'?({receiptQuality:'receipt',receivePackage:'receipt',issueBoxLabel:'packing'})[id]:null);
    function leasePackSelector(context){
      if(context.kind!=='packing'||!context.header)return;
      let select=context.header.querySelector('[data-v44-lease-box-select]');
      if(!select){
        const label=atelierUI.make('label','muted','KOMBOX à prendre en charge');
        select=atelierUI.make('select','');select.dataset.v44LeaseBoxSelect='';label.append(select);context.header.append(label);
        select.addEventListener('change',()=>{leasePaint();void leaseTick(true);});
      }
      const rows=leasePackingOptions(),sig=JSON.stringify(rows.map(b=>[b.id,b.reference,b.state]));
      if(select.dataset.signature!==sig){
        const prior=select.value;
        select.replaceChildren(new Option('Choisir une KOMBOX',''),...rows.map(b=>new Option(b.reference+' · '+b.state,b.id)));
        if(rows.some(b=>b.id===prior))select.value=prior;
        else if(leaseHeld?.kind==='packing'&&rows.some(b=>b.id===leaseHeld.resource))select.value=leaseHeld.resource;
        else if(rows.length===1)select.value=rows[0].id;
        select.dataset.signature=sig;
      }
      select.disabled=leaseBusy()||leaseWorking;
    }
    function leaseOwns(scope){
      const row=leaseOwner(scope);
      return leaseSame(leaseHeld,scope)&&leaseLive(leaseHeld)&&row?.mine===true;
    }
    async function leaseRequest(operation,scope){
      const headers={Accept:'application/json','X-Hub-Task-Session':leaseToken};
      const options={method:operation?'POST':'GET',credentials:'same-origin',cache:'no-store',headers};
      if(operation){headers['Content-Type']='application/json';options.body=JSON.stringify({...scope,operation});}
      const response=await fetch(leaseURL,options);
      const body=await response.json().catch(()=>({}));
      if(!response.ok)throw Object.assign(Error('Réservation non confirmée.'),{status:response.status,code:body.code});
      return body;
    }
    // V44_RECEIPT_LEASE_SYNC_V5: native validation and lease state are composed synchronously.
    function leaseReceiptPaint(node,own){
      if(!own){
        if(!node.hasAttribute('data-v44-lease-aria'))node.dataset.v44LeaseAria=node.getAttribute('aria-disabled')??'__none__';
        node.setAttribute('aria-disabled','true');node.dataset.v44LeaseBlocked='';node.disabled=true;
        return;
      }
      if(node.hasAttribute('data-v44-lease-aria')){
        const prior=node.dataset.v44LeaseAria;delete node.dataset.v44LeaseAria;
        if(prior==='__none__')node.removeAttribute('aria-disabled');else node.setAttribute('aria-disabled',prior);
      }
      delete node.dataset.v44LeaseBlocked;
      if(!leaseBusy()&&typeof node.v44ReceiptNativeSync==='function')node.v44ReceiptNativeSync();
    }
    function leasePaint(){
      const context=leaseContext();if(!context)return;
      const {shell,kind,header}=context,{make,button}=atelierUI;
      leasePackSelector(context);
      for(const card of shell.querySelectorAll('[data-atelier-key]')){
        const owner=leaseOwner(leaseScopeForCard(card));
        let marker=card.querySelector('[data-v44-label-lease-owner]');
        if(!owner||typeof owner.owner!=='string'||!owner.owner.trim()){marker?.remove();continue;}
        if(!marker){marker=make('small','v44-atelier-owner');marker.dataset.v44LabelLeaseOwner='';card.append(marker);}
        const label='✓ '+owner.owner;
        if(marker.textContent!==label)marker.textContent=label;
        marker.dataset.mine=String(owner.mine===true);
      }
      if(!header)return;
      const scope=leaseCurrent();
      if(kind==='labels'&&!scope)return;
      let bar=header.querySelector('[data-v44-label-lease-control]');
      if(!bar){bar=make('div','row');bar.dataset.v44LabelLeaseControl='';
        const control=button('btn ghost','Prendre en charge');control.dataset.v44LabelLeaseToggle='';
        const status=make('small','muted');status.setAttribute('role','status');status.dataset.v44LabelLeaseStatus='';
        control.addEventListener('click',()=>{void leaseChange();});bar.append(control,status);header.append(bar);
      }
      const control=bar.querySelector('[data-v44-label-lease-toggle]'),status=bar.querySelector('[data-v44-label-lease-status]');
      const owner=scope?leaseOwner(scope):null,own=!!scope&&leaseOwns(scope);
      bar.dataset.v44LeaseKind=kind;bar.dataset.v44LeaseResource=scope?.resource||'';bar.dataset.v44LeaseMarket=scope?.market||'';
      bar.dataset.mine=String(own);bar.dataset.occupied=String(!!owner);
      const label=own?'Libérer':'Prendre en charge';if(control.textContent!==label)control.textContent=label;
      control.hidden=!scope||!!owner&&!own;
      control.disabled=!scope||leaseWorking||leaseBusy()||!leaseFresh||!!leaseHeld&&!leaseSame(leaseHeld,scope)||(!own&&!!owner);
      const msg=!scope?'Sélectionnez un dossier précis.':leaseFailure||(!leaseFresh?'Lecture de la réservation indisponible.':owner&&!own?'✓ '+owner.owner+' · consultation':own?'':'');
      if(status.textContent!==msg)status.textContent=msg;
      for(const node of shell.querySelectorAll('button[data-do]')){
        const target=leaseActionKind(node.dataset.do,node.dataset.id);
        if(target!==kind)continue;
        if(kind==='receipt'&&typeof node.v44ReceiptNativeSync==='function'){
          leaseReceiptPaint(node,own);continue;
        }
        if(kind==='labels'){
          if(node.dataset.do!=='article-issue')continue;
          if(!own){if(!node.disabled){node.disabled=true;node.dataset.v44LeaseDisabled='';}}
          else if(node.hasAttribute('data-v44-lease-disabled')&&!leaseBusy()){delete node.dataset.v44LeaseDisabled;node.disabled=false;}
        }else{
          // Do not change the native disabled state of input-dependent controls.
          // The capture guard and the sender guard independently refuse the mutation.
          if(!own){if(!node.hasAttribute('data-v44-lease-aria')&&node.getAttribute('aria-disabled')!=='true'){node.dataset.v44LeaseAria=node.getAttribute('aria-disabled')??'__none__';node.setAttribute('aria-disabled','true');}node.dataset.v44LeaseBlocked='';}
          else{if(node.hasAttribute('data-v44-lease-aria')){const prior=node.dataset.v44LeaseAria;delete node.dataset.v44LeaseAria;if(node.getAttribute('aria-disabled')==='true'){if(prior==='__none__')node.removeAttribute('aria-disabled');else node.setAttribute('aria-disabled',prior);}}delete node.dataset.v44LeaseBlocked;}
        }
      }
    }
    async function leaseRead(){
      const data=await leaseRequest(null);
      if(!Array.isArray(data.leases))throw Error('Projection de réservation invalide.');
      leaseRows=data.leases.filter(l=>leaseKinds.has(l.kind)&&leaseValid(l.kind,l.resource)&&S._hub.markets.includes(l.market)&&typeof l.mine==='boolean'&&leaseLive(l));
      leaseFresh=true;leaseLastRead=Date.now();
      if(leaseHeld&&!leaseRows.some(l=>leaseSame(l,leaseHeld)&&l.mine))leaseHeld=null;
    }
    async function leaseRelease(){
      if(!leaseHeld)return;
      const held=leaseHeld;
      const result=await leaseRequest('release',{market:held.market,kind:held.kind,resource:held.resource});
      if(typeof result.released!=='boolean')throw Error('Libération non confirmée.');
      leaseHeld=null;
    }
    async function leaseTick(force=false){
      if(leaseWorking)return;
      if(!S._hub||(!leaseHeld&&!leaseContext()))return;
      if(!force&&!leaseHeld&&Date.now()-leaseLastRead<1800){leasePaint();return;}
      leaseWorking=true;
      try{
        const scope=leaseCurrent();
        if(leaseHeld&&!leaseBusy()){
          if(!leaseSame(scope,leaseHeld)||!leaseLive(leaseHeld)){await leaseRelease();}
          else if(Date.parse(leaseHeld.expires_at)-Date.now()<90000){
            const renewed=await leaseRequest('renew',scope);
            if(renewed.mine!==true||!leaseLive(renewed))throw Error('Renouvellement non confirmé.');
            leaseHeld={...scope,expires_at:renewed.expires_at};
          }
        }
        await leaseRead();leaseFailure='';
      }catch(error){leaseFresh=false;leaseRows=[];leaseFailure='Réservation indisponible. Relisez le dossier.';if(error.code==='HUB_TASK_LEASE_LOST')leaseHeld=null;}
      finally{leaseWorking=false;leasePaint();}
    }
    async function leaseChange(){
      const scope=leaseCurrent();if(!scope||leaseWorking||leaseBusy()||!leaseFresh)return;
      leaseWorking=true;leaseFailure='';leasePaint();
      try{
        if(leaseOwns(scope))await leaseRelease();
        else {
          if(leaseHeld||leaseOwner(scope))throw Error('Dossier déjà réservé.');
          const result=await leaseRequest('claim',scope);
          if(result.mine!==true||!leaseLive(result))throw Error('Prise en charge non confirmée.');
          leaseHeld={...scope,expires_at:result.expires_at};
          if(!leaseSame(scope,leaseCurrent()))await leaseRelease();
        }
        await leaseRead();
      }catch(error){leaseFresh=false;leaseRows=[];leaseFailure=error.code==='HUB_TASK_BUSY'?'Dossier déjà pris en charge.':'Réservation non confirmée.';}
      finally{leaseWorking=false;leasePaint();}
    }
    function leaseWriterScope(url,options){
      const u=new URL(url,window.parent.location.origin);
      if(options?.method!=='POST'||u.origin!==window.parent.location.origin)return null;
      let body={};try{body=JSON.parse(options.body||'{}');}catch{return {kind:'invalid'};}
      let m=u.pathname.match(/^\/api\/purchasing\/po\/([^/]+)\/(submit|sent|confirm|authorize-commitment|authorize-payment|variance-decision)$/);
      if(m){const key=decodeURIComponent(m[1]),p=(S._hub.pos||[]).find(p=>p.id===key);return p?{market:p.market,kind:'purchase',resource:p.id}:{kind:'purchase'};}
      if(/^\/api\/scans\/hub\/(receive|reconcile)$/.test(u.pathname)){
        const keys=new Set((Array.isArray(body.contents)?body.contents:[]).map(r=>String(r.purchase_order_id||'').toLowerCase()));
        const tag=String(body.komerce_inbound_tag||'').match(/^KOM-IN-([0-9A-F]{32})$/i);
        if(tag){const s=tag[1].toLowerCase();keys.add(s.slice(0,8)+'-'+s.slice(8,12)+'-'+s.slice(12,16)+'-'+s.slice(16,20)+'-'+s.slice(20));}
        if(keys.size===1){const p=(S._hub.pos||[]).find(p=>p.id===[...keys][0]);return p?{market:p.market,kind:'receipt',resource:p.id}:{kind:'receipt'};}
        return {kind:'receipt'}; // no PO or multiple PO: not a single leased dossier
      }
      m=u.pathname.match(/^\/api\/admin\/workspaces\/operations\/market\/([^/]+)\/(.+)$/);
      if(!m)return null;
      const market=decodeURIComponent(m[1]),tail=m[2];
      if(tail==='supply/receipt-checks'||/^supply\/receipts\/[^/]+\/quality$/.test(tail))return {market,kind:'receipt',resource:body.purchase_order_id};
      let x=tail.match(/^labels\/articles\/([^/]+)\/issue$/);
      if(x){const p=findPo(view);return {market,kind:'labels',resource:p?.id,valid:!!p&&V.articleLabelRows(S._hub,p).some(row=>row.allocation===decodeURIComponent(x[1]))};}
      x=tail.match(/^labels\/boxes\/([^/]+)\/issue$/)||tail.match(/^boxes\/([^/]+)\/(fill|unfill|close|advance)$/);
      if(x)return {market,kind:'packing',resource:decodeURIComponent(x[1])};
      x=tail.match(/^boxes\/([^/]+)\/(shipment|detach)$/);
      if(x){const b=(S._hub.boxes||[]).find(b=>b.market===market&&b.id===decodeURIComponent(x[1]));return {market,kind:'shipping',resource:x[2]==='shipment'?body.shipment_reference:b?.shipment,valid:!!b};}
      return null; // creation, returns, handover and other unguarded paths are outside this delta
    }
    function leaseSend(url,options){
      if(options?.method!=='POST')return fetch(url,options);
      const context=leaseContext();
      if(context){
        const required=leaseWriterScope(url,options);
        if(required){
          const scope=leaseCurrent();
          if(!scope||required.valid===false||!leaseSame(scope,required)||!leaseOwns(scope))throw Error('Réservation ou dossier modifié.');
          const headers=new Headers(options.headers);headers.set('X-Hub-Task-Session',leaseToken);
          return fetch(url,{...options,headers});
        }
      }
      return fetch(url,options);
    }

    function mountContracts() {
      if (!V || !S._hub) return;
      app.dataset.v44MockView=String(view);
      syncHubScannerContext();
      mountExceptionPost();
      // Frozen V44 removes the exceptions/archive controls from the toolbar.
      // Restore real native view commands for operational Hub profiles only.
      // The shell clicks these controls; no endpoint or write is introduced.
      if ((isAgent() || isDir()) && !operator() && !hubConsultation) {
        const header=app.querySelector('.v22nav .top');
        if(header && !header.querySelector('[data-v44-hub-native-navigation]')){
          const nav=app.ownerDocument.createElement('span');
          nav.dataset.v44HubNativeNavigation='';
          // Keep the native commands attached for the agent's sidebar.
          nav.hidden=isAgent();
          for(const [id,label] of [['exceptions','Exceptions opérationnelles'],['archive','Historique PO']]){
            const control=app.ownerDocument.createElement('button');
            control.type='button';control.className='pill';
            control.dataset.do='view';control.dataset.id=id;control.textContent=label;
            if(view===id)control.setAttribute('aria-current','page');
            nav.append(control);
          }
          header.append(nav);
        }
        window.KomerceV44HubPost?.mountScanSurfaces?.(app, header, isDir());
        const nativeMenu=header?.querySelector("[data-v44-hub-native-navigation]"); if(nativeMenu){let shellOwnsHub=false;try{const shell=window.parent.document.querySelector("[data-v44-post-sidebar]");shellOwnsHub=!!shell?.querySelector("[data-v44-mock-entry=history][data-v44-mock-page=hub]:not([disabled])")&&!!shell?.querySelector("[data-v44-mock-entry=exceptions][data-v44-mock-page=hub]:not([disabled])");}catch{}const hide=isAgent()||shellOwnsHub;nativeMenu.hidden=hide;if(hide)nativeMenu.style.setProperty("display","none","important");else nativeMenu.style.removeProperty("display");}
      }
      // Le moteur natif compte la carte permanente « Atelier multi-KOMBOX » comme un dossier : on ne compte que les vrais.
      if(view==='board'){
        const packing=app.querySelector('.board > .lane .ticket[data-id="pack:all"]')?.closest('.lane');
        const badge=packing?.querySelector(':scope > h3 .count');
        const real=packing?String(packing.querySelectorAll('.ticket[data-do="open"]:not([data-id="pack:all"])').length):null;
        if(badge&&badge.textContent!==real)badge.textContent=real;
      }
      // V44_PACKED_QR_WORKSHOP_ENTRY: a sealed KOMBOX still needs its QR check,
      // even after its destination disappeared from the open packing queue.
      // Group the actual authorized tasks by destination; keep the native writer.
      if(view==='board' && writable() && isAgent() && !hubReadingView()){
        const lane=[...app.querySelectorAll('.board > .lane')].find(n=>{
          const h=n.querySelector(':scope > h3');
          return h && [...h.childNodes].filter(t=>t.nodeType===3).map(t=>t.textContent).join('').trim()==='Emballage';
        });
        if(lane){
          const groups=new Map();
          for(const b of S.boxes){
            if(b.state!=='sealed'||b.verified===true||typeof b.group!=='string')continue;
            const parts=b.group.split('|');
            if(parts.length!==3||!marketOK(parts[0])||!S._hub.markets.includes(parts[0])||!parts[1]||!['SEA','AIR'].includes(parts[2]))continue;
            const projected=(S._hub.boxes||[]).filter(x=>x.reference===b.id&&x.market===parts[0]&&x.state==='PACKED');
            if(projected.length!==1)continue;
            groups.set(b.group,(groups.get(b.group)||0)+1);
          }
          for(const node of lane.querySelectorAll('[data-v44-verify-workshop]')){
            if(!groups.has(node.dataset.v44VerifyWorkshop))node.remove();
          }
          for(const [group,count] of groups){
            const key='pack:'+group;
            const native=[...lane.querySelectorAll('.ticket[data-do="open"]')].find(n=>n.dataset.id===key&&!n.hasAttribute('data-v44-verify-workshop'));
            const previous=[...lane.querySelectorAll('[data-v44-verify-workshop]')].find(n=>n.dataset.v44VerifyWorkshop===group);
            if(native){previous?.remove();continue;}
            if(previous){const label=previous.querySelector('.meta');const value=count+' KOMBOX à vérifier';if(label&&label.textContent!==value)label.textContent=value;continue;}
            const btn=app.ownerDocument.createElement('button');btn.type='button';btn.className='ticket';btn.dataset.do='open';btn.dataset.id=key;btn.dataset.v44VerifyWorkshop=group;
            const title=app.ownerDocument.createElement('strong');
            title.textContent='Contrôle QR · '+(window.KomerceV44LogisticsPresentation?.boxContext(group)||group);
            const meta=app.ownerDocument.createElement('div');meta.className='meta';meta.textContent=count+' KOMBOX à vérifier';
            btn.append(title,meta);lane.append(btn);
          }
          const counter=lane.querySelector(':scope > h3 .count, :scope > h3 .v36-count');
          // La carte permanente « Atelier multi-KOMBOX » est un raccourci, pas un dossier à emballer.
          const total=String(lane.querySelectorAll('.ticket[data-do="open"]:not([data-id="pack:all"])').length);
          if(counter&&counter.textContent!==total)counter.textContent=total;
        }
      }
      mountHubPost();
      mountPreparation();
      // Project exact group keys rather than parsing the frozen renderer's labels.
      const physicalPresentation=window.KomerceV44LogisticsPresentation;
      if(physicalPresentation){
        for(const button of app.querySelectorAll('.ticket[data-do="open"][data-id^="pack:"],.ticket[data-do="open"][data-id^="ship:"]')){
          const key=button.dataset.id.slice(5);
          if(key.split('|').length!==3||!marketOK(key.split('|')[0]))continue;
          const title=button.querySelector(':scope > strong');
          if(title)title.textContent=physicalPresentation.boxContext(key);
        }
        for(const option of app.querySelectorAll('#packFilter option')){
          const key=option.value;
          if(key.split('|').length===3&&marketOK(key.split('|')[0]))option.textContent=physicalPresentation.boxContext(key);
        }
      }
      if(view.startsWith('pack:')){
        const presentation=window.KomerceV44LogisticsPresentation;
        const other=app.querySelector('.other-boxes'),summary=other?.querySelector(':scope > summary');
        const lookup=node=>{const ref=node.querySelector('b.code')?.textContent?.trim();return S.boxes.find(b=>b.id===ref&&marketOK(b.group.split('|')[0])&&(packFilter==='ALL'||b.group===packFilter));};
        const cards=[...app.querySelectorAll('.workspace-box')];
        if(presentation&&summary){
          const rows=[...other.querySelectorAll('.workspace-box')].map(lookup).filter(Boolean);
          // Count the exact cards shown, never label closed boxes as open.
          if(rows.length===other.querySelectorAll('.workspace-box').length)summary.textContent=presentation.boxSummary(rows);
        }
        for(const node of cards){
          const b=lookup(node);
          if(!presentation||!b)continue;
          const identity=node.querySelector('b.code'),meta=identity?.parentElement;
          const context=meta?.querySelector(':scope > .muted');
          if(context)context.textContent=presentation.boxContext(b.group);
          const label=node.querySelector(':scope > .qr-label');
          // Keep the emitted physical label and its controls when usable; in consultation
          // only, the identical printed reference need not occupy a second column.
          if(label&&!label.querySelector('button,a,input,[data-do]')){
            const printed=label.querySelector('.code');
            if(printed?.textContent.trim()===b.id)printed.remove();
            label.classList.add('v44-label-issued-only');
          }
          if(meta)meta.classList.add('v44-box-meta');
          presentation.boxDetails(identity,boxContents(b).map(u=>[u.id,u.po].filter(Boolean).join(' · ')));
          node.classList.add('v44-kombox-card');
          // V44_CONTEXTUAL_KOMBOX_PRINT: an existing QR label belongs to its physical dossier.
          // Reuse the authorized server projection and the original print handler. No writer.
          const boxMarket=b.group.split('|')[0];
          const projected=(S._hub.boxes||[]).filter(row=>row.reference===b.id&&row.market===boxMarket);
          const existingPrint=node.querySelector('[data-v44-print-kombox]');
          const eligible=writable()&&marketOK(boxMarket)&&projected.length===1&&
            /^[a-f0-9-]{36}$/i.test(projected[0].id||'');
          if(!eligible){existingPrint?.remove();}
          else if(!existingPrint){
            const id=projected[0].id,ref=b.id;
            const print=app.ownerDocument.createElement('button');
            print.type='button';print.className='btn';print.textContent='Imprimer l’étiquette KOMBOX';
            print.dataset.v44PrintKombox=id;
            print.addEventListener('click',event=>{
              event.preventDefault();event.stopPropagation();
              const current=(S._hub.boxes||[]).filter(row=>row.id===id&&row.reference===ref&&row.market===boxMarket);
              if(!view.startsWith('pack:')||!writable()||!marketOK(boxMarket)||current.length!==1||!print.isConnected)return;
              openPrint(W.printUrl(boxMarket,'boxes',id));
            });
            node.append(print);
          }
        }
        const heading=app.querySelector('.pack-head');if(heading)heading.classList.add('v44-logistics-post-context');
      }
      const target = findPo(view);
      if (target) {
        const quality = app.querySelector('.receipt-work');
        if (quality && !quality.dataset.r1 && writable()) void receipt(quality, target);
        const labels = [...app.querySelectorAll('h2')].find(el => el.textContent.trim() === 'Étiquetage & vérification')?.closest('.card');
        if (labels && !labels.dataset.r1) {
          labels.dataset.r1 = 'labels';
          labels.innerHTML = V.articleLabelPanel(S._hub, target, writable() && isAgent());
          setDataDo(labels, 'data-c10', target.reference);
          if (writable() && isAgent()) void supplierReturns(labels, target);
        }
        let work = app.querySelector('.v12work, [data-r1="purchase"]');
        if (!work && !hubConsultation && writable() && S._hub.rights?.po === true) {
          const card = app.querySelector('.v21po-right > .v21facet');
          const heading = card?.querySelector(':scope > .v21facet-head');
          if (heading?.querySelector('h2')?.textContent.trim() === 'Achats') {
            work = document.createElement('div');
            card.replaceChildren(heading, work);
          }
        }
        if (work && !work.dataset.r1 && !hubConsultation) {
          work.dataset.r1 = 'purchase';
          work.innerHTML = V.purchaseActions(S._hub, target.reference);
          if (writable() && S._hub.rights?.po === true && target.status === 'notified' && uuid.test(target.id))
            void mountSupplierSimulation(work, target);
        }
      }
      const head = app.querySelector('.dispatch-head');
      const code = view.startsWith('ship:') ? view.slice(5).split('|')[0] : '';
      if (head && !head.dataset.r1 && S._hub.markets.includes(code) && marketOK(code)) departure(head, code);
      if ((isAgent() || isDir()) && !operator() && !hubConsultation) {
        const kind=view==='board'?'board':target?'po':view.startsWith('pack:')?'packing':
          view.startsWith('ship:')?'shipping':view.startsWith('delivery:')?'delivery':
          view.startsWith('ex:')?'exception':'reading';
        const key=integratedHubScope+'|'+view;
        const nativePo=target&&po(view);
        const preferred=target&&nativePo?.stage==='arrival'
          ? (rem(nativePo)>0?'receipt':'labels'):'purchase';
        // Keep only the presentation preference, never an unsubmitted proof,
        // amount or scanned identity. Native tabs preserve the actual dossier.
        const signature=target?[target.status,target.commitment,target.sentAt,target.payment,nativePo?.stage, nativePo?rem(nativePo):null].join('|'):kind;
        const prior=dossierTasks.get(key);
        window.KomerceV44HubPost?.mountDossier(app,{
          key,kind,preferred,revision:signature,saved:prior?.signature===signature?prior.task:null,
          remember:task=>dossierTasks.set(key,{signature,task}),
          busy:()=>auxiliaryBusy||G.isBusy(),
        });
      }
      const contextBar=app.querySelector('[data-v44-hub-dossier-tasks]');
      if(target&&contextBar&&contextAllowed()&&!contextBar.querySelector('[data-h03-context-link]'))
        contextAPI.contextButton(contextBar,{kind:'po',market:target.market,reference:target.reference},hubContext);
      mountCompactPurchase(target);
      mountAgentWorkshops(target);
      leasePaint();
      describePhysicalQr();
      // General reception/label gestures belong to the work queue, not the
      // exception or historical readers. Keep their existing writers intact.
      const auxiliaryVisible = view === 'board';
      const previousAux = app.querySelector('[data-r1-aux]');
      if (!auxiliaryVisible && previousAux) previousAux.remove();
      if (writable() && auxiliaryVisible && !previousAux) {
        const holder = document.createElement('template');
        holder.innerHTML = V.gestures(S._hub);
        const controls = holder.content.querySelector('[data-v43-gestures]');
        if (!controls) return;
        controls.dataset.r1Aux = '';
        for (const button of controls.querySelectorAll('[data-w]')) {
          button.dataset.do = 'aux-write';
          button.dataset.id = button.dataset.w;
        }
        for (const link of controls.querySelectorAll('[data-print]')) link.dataset.do = 'aux-print';
        // One contextual action at a time; original forms and delegated
        // controls stay mounted, with no change to the write contract.
        for (const form of [...controls.querySelectorAll('[data-wform]')]) {
          const title = form.querySelector('h3');
          if (!title) continue;
          const disclosure = app.ownerDocument.createElement('details');
          disclosure.dataset.v44HubAuxTask = '';
          const label = app.ownerDocument.createElement('summary');
          label.textContent = title.textContent;
          form.before(disclosure);
          disclosure.append(label, form);
          title.hidden = true;
          label.addEventListener('click', event => { if (auxiliaryBusy || G.isBusy()) event.preventDefault(); });
          disclosure.addEventListener('toggle', () => {
            if (!disclosure.open) return;
            for (const other of controls.querySelectorAll('[data-v44-hub-aux-task][open]')) {
              if (other !== disclosure) other.open = false;
            }
          });
        }
        app.append(controls);
      }
    }

    async function auxiliary(name, button) {
      const form = button.closest('[data-wform]');
      if (!form) return;
      const fields = Object.fromEntries([...form.querySelectorAll('[name]')].map(input => [input.name, input.value]));
      const [code, id] = String(fields.target || '').split('|');
      if (code && (!S._hub.markets.includes(code) || !marketOK(code))) return report('Marché hors du périmètre.', true);
      const ops = {
        receivePackage: () => W.receivePackage(fields),
        receiptQuality: () => W.receiptQuality(code, fields.unit_id, { ...fields, purchase_order_id: id }),
        physicalCode: () => W.physicalCode(fields),
        issueBoxLabel: () => W.issueBoxLabel(code, id, fields),
      };
      if (!ops[name] || auxiliaryBusy || G.isBusy()) return;
      auxiliaryBusy = true;
      button.disabled = true;
      try {
        const result = await W.run(leaseSend, ops[name]());
        if (!result.ok) {
          if (!result.status || result.status >= 500) blocked = true;
          return report(message(result), true);
        }
        try { await reread(); }
        catch { blocked = true; return report('Enregistré par le serveur ; relecture impossible.', true); }
        return report('Enregistré par le serveur ; lecture rafraîchie.');
      } finally {
        auxiliaryBusy = false;
        if (button.isConnected) button.disabled = false;
      }
    }

    G.configure({
      W, send: leaseSend, reread, hub: () => S._hub,
      invalidate: () => { blocked = true; },
      otherBusy: () => blocked || auxiliaryBusy,
    });

    dirSeed = () => {};
    save = () => {};
    if (typeof v44SaveHub === 'function') {
      v44SaveHub = event => {
        event.preventDefault();
        report('En cours de raccordement', true);
      };
    }
    const nativeOpen = open;
    open = id => { if (hubTabAllowed(id)) return nativeOpen(id); };
    const nativeAction = action;
    action = (name, id, button) => {
      if(/^ex-(working|supplier|reintegrate|resolve)$/.test(name))return report('Utilisez le dossier métier associé. Aucun état local d’exception.',true);
      if (document.body.querySelector('[data-h03-context-dialog]') && !READ_ONLY.has(name)) return;
      if (hubScannerBlocked() && ['phone-toggle','phone-resume','phone-submit'].includes(name)) return;
      if (hubReadingView() && ['aux-write','aux-print'].includes(name)) return;
      if (name==='qr-open'&&openPhysicalQr(id))return;
      if (READ_ONLY.has(name)) return nativeAction(name, id, button);
      if (!shipWritable()) return report('Écriture indisponible dans cette session.', true);
      if (!allowedGesture(name)) return report('Geste non délégué à ce responsable de marché.', true);
      if(name==='article-issue'&&app.querySelector('[data-v44-agent-workshop="labels"]')&&!leaseOwns(leaseCurrent()))return report('Prenez en charge ce dossier avant d’émettre les étiquettes.',true);
      const leasedKind=leaseActionKind(name,id),leasedContext=leaseContext();
      if(leasedContext&&leasedKind){
        const scope=leaseCurrent();
        if(!scope||scope.kind!==leasedKind||!leaseOwns(scope))return report('Prenez en charge ce dossier précis avant de poursuivre.',true);
      }
      if (name === 'aux-write') return auxiliary(id, button);
      if (name === 'aux-print') {
        const [code, ref] = String(button.closest('[data-wform]')?.querySelector('[name=target]')?.value || '').split('|');
        if (S._hub.markets.includes(code) && marketOK(code) && ref) openPrint(W.printUrl(code, button.dataset.print, ref));
        return;
      }
      if (name !== 'article-print' && name !== 'article-preview' && !G.has(name)) return report('Geste sans writer raccordé sur ce poste.', true);
      const target = po(id);
      if (target && !marketOK(target.market)) return report('PO hors du marché courant.', true);
      const contract = { po, box, unit, $, tell: report, activeBox,
        select: box => { activeByActor[S.actor] = box.id; packFilter = box.group; render(); } };
      try {
        if (name === 'engage' || name === 'v11-pay') {
          const purchase = button?.closest('[data-r1="purchase"]');
          if (!purchase?.isConnected || view !== id || !findPo(id)) throw new Error('Dossier d’achat modifié.');
          contract.$ = selector => purchase.querySelector(selector);
        }
        if (name === 'receive-quality' || name === 'receive-legacy') {
          const receipt = button?.closest('[data-r1="receipt"]');
          if (!receipt?.isConnected || view !== id || !findPo(id)) throw new Error('Dossier de réception modifié.');
          contract.receipt = receipt.r1Context();
        }
        if (name.startsWith('shipment-')) {
          contract.departure = button.closest('.dispatch-head, .dispatch-panel').r1Departure(name);
        }
        if (name.startsWith('article-')) {
          const poRef = id;
          const currentPo = findPo(poRef);
          const labelPanel = button.closest('[data-r1="labels"]');
          if (!labelPanel || !labelPanel.isConnected) throw new Error('Contexte étiquetage modifié.');
          const input = labelPanel.querySelector('#c10LabelScan');
          const code = input?.value || '';
          const allocation = button.dataset.allocation;
          if (!currentPo) throw new Error('PO hors du dossier courant.');
          if (name === 'article-print' || name === 'article-preview') {
            if (!V.articleLabelRows(S._hub, currentPo).some(row => row.allocation === allocation && row.issued > 0)) return;
            openPrint(W.printUrl(currentPo.market, 'articles', allocation) + '?format=thermal');
            return;
          }
          contract.labelWork = { market: currentPo.market, poId: currentPo.id, poRef, code,
            current: () => labelPanel.isConnected && view === poRef && marketOK(currentPo.market) && (!input || input.value === code) };
          id = allocation || '';
        }
      } catch (error) { return report(error.message, true); }
      if (name === 'shipment-open') {
        const { market } = contract.departure;
        contract.tell = (msg, error) => {
          const reference = contract.generated;
          if (!error && reference && S._hub.shipments.some(ship => ship.market === market && ship.reference === reference)) {
            departures.set(market, reference);
            const select = app.querySelector('[data-c14-select]');
            if (select && marketOK(market)) {
              select.value = reference;
              select.dispatchEvent(new Event('change'));
            }
          }
          report(msg, error);
        };
      }
      return G.run(name, id, button, contract);
    };
    processPhoneScan = raw => {
      if (hubScannerBlocked() || !scannerEnabled || blocked || !S._hub?.canWrite || !isAgent() || (operator() && !heldHere('ship'))) return;
      const code = String(raw || '').trim();
      if (!code || !view.startsWith('pack:')) return report('Ouvrez l’atelier KOMBOX pour scanner.', true);
      const current = activeBox();
      if (!current || box(code)) {
        const input = $('#boxScan');
        if (!input) return report('Champ KOMBOX indisponible.', true);
        input.value = code;
        return action('identify-box', '');
      }
      const input = $('#unitScan');
      if (!input) return report('Champ article indisponible.', true);
      input.value = code;
      return action(scannerMode === 'remove' ? 'scan-remove' : 'scan-unit', current.id);
    };

    window.addEventListener('v44-hub-context', event => {
      if (event.detail?.type !== 'komerce-mock-context' || !S._hub) return;
      requested = event.detail.market;
      const previous = filter;
      applyScope(requested);
      if (previous !== filter) {
        exceptionReturn=null;
        document.body.querySelector('[data-h03-context-dialog]')?.close();
        hubPostMode='work'; hubPostFilter=null;
        integratedHubScope = 'server|' + S.actor + '|' + filter;
        hubTabRestore(integratedHubScope);
      }
      if (event.detail.hubDossier && hubTabAllowed(event.detail.hubDossier)) action('open', event.detail.hubDossier);
      else {
        tabs = tabs.filter(hubTabAllowed);
        if (!window.KomerceV44HubPost.keepView(view,tabs)) view = 'board';
        render();
        if ($('#market')) $('#market').disabled = true;
      }
    });
    requested = window.frameElement.dataset.hubMarket;
    tabs = [];
    view = 'board';
    activeByActor = {};
    packFilter = 'ALL';
    await reread();
    blocked = !S._hub.canWrite;
    // Distribution et affectation d'inventaire : routes serveur existantes, offertes selon la capability détenue sur le marché courant.
    let operatorBusy = false;
    let operatorStale = false;
    const operatorPanel = () => {
      if (!operator()) return;
      for (const node of app.querySelectorAll('[data-do]')) {
        const name = node.dataset.do;
        if (!READ_ONLY.has(name) && !allowedGesture(name)) node.hidden = true;
      }
      const existing = app.querySelector('[data-v44-rmx]');
      const distribute = filter !== 'ALL' && marketOK(filter) && heldHere('distribute');
      const assign = filter !== 'ALL' && marketOK(filter) && heldHere('assign');
      if (existing && existing.dataset.market === filter && existing.dataset.distribute === String(distribute) &&
          existing.dataset.assign === String(assign)) return;
      existing?.remove();
      if (view !== 'board' || (!distribute && !assign)) return;
      const section = document.createElement('section');
      section.className = 'card';
      section.dataset.v44Rmx = '';
      Object.assign(section.dataset, { market: filter, distribute: String(distribute), assign: String(assign) });
      const loading = '<option value="">Lecture en cours…</option>';
      section.innerHTML = '<h2>Distribution et affectation · ' + filter + '</h2>' +
        (distribute ? '<p><button type="button" data-rmx="run">Lancer la distribution du marché</button></p>' +
          '<p><label>Commande à répartir <select data-rmx-field="order">' + loading + '</select></label> ' +
          '<button type="button" data-rmx="distribute" disabled>Distribuer cette commande</button></p>' : '') +
        (assign ? '<p><label>Article d’inventaire <select data-rmx-field="item">' + loading + '</select></label> ' +
          '<label>Colis ouvert <select data-rmx-field="parcel">' + loading + '</select></label> ' +
          '<button type="button" data-rmx="assign" disabled>Affecter au colis</button></p>' : '') +
        '<p role="status" data-rmx-out></p>';
      // Listes de choix : lecture existante du dossier Opérations du marché (GET workspace, operations.read) ; jamais d'identifiant brut affiché seul.
      let choices = { order: new Set(), item: new Set(), parcel: new Set() };
      const fillChoices = async () => {
        const market = section.dataset.market;
        const esc = text => String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
        const paint = (name, rows, empty) => {
          const select = section.querySelector('[data-rmx-field="' + name + '"]');
          if (select) select.innerHTML = rows.length ? rows.map(row => '<option value="' + esc(row.value) + '">' + esc(row.label) + '</option>').join('') : '<option value="">' + esc(empty) + '</option>';
          choices[name] = new Set(rows.map(row => row.value));
        };
        const toggle = (kind, enabled) => { const button = section.querySelector('[data-rmx="' + kind + '"]'); if (button) button.disabled = !enabled; };
        const out = section.querySelector('[data-rmx-out]');
        let work;
        try {
          work = await fetchJson('/api/admin/workspaces/operations/market/' + encodeURIComponent(market));
          if (work?.scope?.code !== market || !Array.isArray(work.distribution?.unassigned) || !Array.isArray(work.inventory?.items) || !Array.isArray(work.inventory?.open_parcels)) throw new Error('Lecture du marché incohérente.');
        } catch (error) {
          if (app.querySelector('[data-v44-rmx]') !== section) return;
          const text = 'Lecture des listes impossible : ' + (error?.message || 'erreur inconnue') + '.';
          for (const name of ['order', 'item', 'parcel']) paint(name, [], 'Liste indisponible');
          toggle('distribute', false); toggle('assign', false);
          if (out) out.textContent = text;
          return report(text, true);
        }
        if (app.querySelector('[data-v44-rmx]') !== section) return;
        const orders = work.distribution.unassigned.filter(row => row?.reference).map(row => ({ value: row.reference,
          label: row.reference + ' · ' + (row.client_name || 'client non renseigné') + ' · ' + (row.item_count ?? 0) + ' article(s)' }));
        const items = work.inventory.items.filter(row => row?.item_id).map(row => ({ value: row.item_id,
          label: (row.product_name || 'Article') + ' · commande ' + (row.order_ref || '—') + ' · ' + (row.status || '') }));
        const parcels = work.inventory.open_parcels.filter(row => row?.reference).map(row => ({ value: row.reference,
          label: row.reference + ' · commande ' + (row.order_ref || '—') + ' · ' + (row.item_count ?? 0) + ' article(s)' }));
        paint('order', orders, 'Aucune commande à répartir sur ce marché');
        paint('item', items, 'Aucun article d’inventaire à affecter sur ce marché');
        paint('parcel', parcels, 'Aucun colis ouvert sur ce marché');
        toggle('distribute', orders.length > 0); toggle('assign', items.length > 0 && parcels.length > 0);
        if (out) out.textContent = '';
      };
      section.addEventListener('click', async event => {
        const button = event.target.closest?.('[data-rmx]');
        if (!button || operatorBusy || operatorStale) return;
        const kind = button.dataset.rmx;
        const market = section.dataset.market;
        const value = name => (section.querySelector('[data-rmx-field="' + name + '"]')?.value || '').trim();
        const say = (text, error) => { section.querySelector('[data-rmx-out]').textContent = text; report(text, error); };
        const capability = kind === 'assign' ? 'assign' : 'distribute';
        if (market !== filter || !marketOK(market) || !S._hub.exec[capability].includes(market)) return say('Geste non délégué sur ce marché.', true);
        let request;
        if (kind === 'run') request = W.runDistribution(market);
        else if (kind === 'distribute') {
          if (!choices.order.has(value('order'))) return say('Commande absente de la lecture du marché.', true);
          request = W.distributeOrder(market, value('order'));
        } else if (kind === 'assign') {
          if (!choices.item.has(value('item')) || !choices.parcel.has(value('parcel'))) return say('Article ou colis absent de la lecture du marché.', true);
          request = W.assignInventory(market, value('item'), value('parcel'));
        } else return;
        operatorBusy = true;
        button.disabled = true;
        try {
          const result = await W.run(leaseSend, request);
          if (!result.ok) {
            if (!result.status || result.status >= 500) operatorStale = true;
            return say(message(result), true);
          }
          try { await reread(); } catch { operatorStale = true; return say('Enregistré par le serveur ; relecture impossible.', true); }
          await fillChoices();
          return report('Enregistré par le serveur ; lecture rafraîchie.');
        } finally {
          operatorBusy = false;
          if (button.isConnected) button.disabled = kind === 'distribute' ? !choices.order.size : kind === 'assign' ? !(choices.item.size && choices.parcel.size) : false;
        }
      });
      app.append(section);
      void fillChoices();
    };
    // Réception au scan et code physique : routes serveur existantes, offertes par execution.parcel.receive sur le marché courant.
    // Le serveur re-prouve la capability sur le marché de la PO ; aucune PO hors du marché affiché n'est proposée.
    let receiveBusy = false;
    let receiveStale = false;
    const receivePanel = () => {
      if (!operator()) return;
      const allowed = filter !== 'ALL' && marketOK(filter) && heldHere('receive');
      const existing = app.querySelector('[data-v44-rmr]');
      if (existing && existing.dataset.market === filter && existing.dataset.allowed === String(allowed)) return;
      existing?.remove();
      if (view !== 'board' || !allowed) return;
      const pos = (S._hub.pos || []).filter(po => po.market === filter);
      const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
      const options = pos.length ? pos.map(po => '<option value="' + escapeHtml(po.id) + '">' + escapeHtml(po.reference || po.id) + '</option>').join('')
        : '<option value="">Aucune commande fournisseur lue</option>';
      const section = document.createElement('section');
      section.className = 'card';
      section.dataset.v44Rmr = '';
      Object.assign(section.dataset, { market: filter, allowed: String(allowed) });
      section.innerHTML = '<h2>Réception et code physique · ' + filter + '</h2>' +
        '<p><label>Commande fournisseur <select data-rmr-field="po">' + options + '</select></label></p>' +
        '<p><label>Quantité reçue <input data-rmr-field="qty" type="number" min="1" step="1" value="1"></label> ' +
        '<label>Variante (si commande regroupée) <select data-rmr-field="sku"></select></label> ' +
        '<label>Suivi transporteur <input data-rmr-field="tracking" maxlength="120"></label> ' +
        '<button type="button" data-rmr="receive">Réceptionner au scan</button></p>' +
        '<p><label>Code <input data-rmr-field="code" maxlength="200"></label> ' +
        '<label>Type <select data-rmr-field="type"><option value="EAN_GTIN">EAN / GTIN</option><option value="SUPPLIER_BARCODE">Code-barres fournisseur</option><option value="KOM_LOT_LABEL">Étiquette lot Komerce</option></select></label> ' +
        '<label>Preuve <input data-rmr-field="proof" maxlength="240"></label> ' +
        '<button type="button" data-rmr="code">Confirmer le code physique</button></p>' +
        '<p role="status" data-rmr-out></p>';
      // Variantes : lignes de la PO choisie (lecture du dossier) ; liste vide = aucune variante proposée, le code physique est refusé.
      const paintSkus = () => {
        const select = section.querySelector('[data-rmr-field="sku"]');
        const chosen = (S._hub.pos || []).find(row => row.market === filter && String(row.id) === section.querySelector('[data-rmr-field="po"]').value);
        const seen = new Set();
        const lines = (chosen?.lines || []).filter(line => line.sku && !seen.has(line.sku) && seen.add(line.sku));
        select.innerHTML = '<option value="">' + (lines.length ? 'Aucune (commande non regroupée)' : 'Aucune variante lue pour cette commande') + '</option>' +
          lines.map(line => '<option value="' + escapeHtml(line.sku) + '">' + escapeHtml((line.product || 'Variante') + (line.order ? ' · commande ' + line.order : '')) + '</option>').join('');
      };
      section.querySelector('[data-rmr-field="po"]').addEventListener('change', paintSkus);
      paintSkus();
      section.addEventListener('click', async event => {
        const button = event.target.closest?.('[data-rmr]');
        if (!button || receiveBusy || receiveStale) return;
        const kind = button.dataset.rmr;
        const market = section.dataset.market;
        const value = name => (section.querySelector('[data-rmr-field="' + name + '"]')?.value || '').trim();
        const say = (text, error) => { section.querySelector('[data-rmr-out]').textContent = text; report(text, error); };
        if (market !== filter || !marketOK(market) || !S._hub.exec.receive.includes(market)) return say('Geste non délégué sur ce marché.', true);
        const po = (S._hub.pos || []).find(row => row.market === market && String(row.id) === value('po'));
        if (!po) return say('Commande fournisseur absente de la lecture du marché.', true);
        let request;
        if (kind === 'receive') {
          if (value('sku') && !(po.lines || []).some(line => line.sku === value('sku'))) return say('Variante absente de la lecture de cette commande.', true);
          const quantity = Number(value('qty'));
          if (!Number.isInteger(quantity) || quantity < 1) return say('Quantité entière requise.', true);
          request = W.receivePackage({ tracking_ref: value('tracking'),
            contents: [{ purchase_order_id: po.id, quantity, ...(value('sku') ? { product_sku_id: value('sku') } : {}) }] });
        } else if (kind === 'code') {
          if (!value('code') || !value('sku') || !value('proof')) return say('Code, variante et preuve requis.', true);
          if (!(po.lines || []).some(line => line.sku === value('sku'))) return say('Variante absente de la lecture de cette commande.', true);
          request = W.physicalCode({ code: value('code'), code_type: value('type'), product_sku_id: value('sku'), purchase_order_id: po.id, proof_ref: value('proof') });
        } else return;
        receiveBusy = true;
        button.disabled = true;
        try {
          const result = await W.run(leaseSend, request);
          if (!result.ok) {
            if (!result.status || result.status >= 500) receiveStale = true;
            return say(message(result), true);
          }
          try { await reread(); } catch { receiveStale = true; return say('Enregistré par le serveur ; relecture impossible.', true); }
          return report('Enregistré par le serveur ; lecture rafraîchie.');
        } finally {
          receiveBusy = false;
          if (button.isConnected) button.disabled = false;
        }
      });
      app.append(section);
    };
    if (operator()) {
      new MutationObserver(receivePanel).observe(app, { childList: true });
      receivePanel();
    }
    if (operator()) {
      new MutationObserver(operatorPanel).observe(app, { childList: true });
      operatorPanel();
    }
    if (V) {
      app.addEventListener('click', event => {
        if (event.target.closest('[data-do="aux-print"]')) event.preventDefault();
      });
      new MutationObserver(mountContracts).observe(app, { childList: true });
      mountContracts();
      resumeHubContext();
      // Server projection refreshed every two seconds; TTL remains the ultimate release guarantee.
      const leaseTimer=window.setInterval(()=>{void leaseTick();},2000);
      window.addEventListener('pagehide',()=>{
        window.clearInterval(leaseTimer);
        if(leaseHeld&&!leaseWorking&&!leaseBusy()){
          const {market,kind,resource}=leaseHeld;
          void fetch(leaseURL,{method:'POST',credentials:'same-origin',keepalive:true,headers:{'Content-Type':'application/json','X-Hub-Task-Session':leaseToken},body:JSON.stringify({market,kind,resource,operation:'release'})}).catch(()=>{});
        }
      },{once:true});
    }
  };
})();
