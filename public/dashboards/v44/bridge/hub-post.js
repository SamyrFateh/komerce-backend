/* Hub presentation only. The existing Kanban, cards and writers remain authoritative. */
(function (root) {
  'use strict';
  // The native headings are the business vocabulary; never invent a stage.
  function classify(title) {
    return { label: title, downstream: /^réception relais$/i.test(title) };
  }
  function visibleLanes(rows, mode, filter) {
    // Default view preserves the entire native board, including downstream visibility.
    const eligible = mode === 'follow' ? rows.filter(row => row.downstream)
      : mode === 'operations' ? rows.filter(row => !row.downstream) : rows;
    return filter && eligible.some(row => row.title === filter) ? eligible.filter(row => row.title === filter) : eligible;
  }
  function keepView(view,tabs) {
    return ['board','management','exceptions','archive'].includes(view)||tabs.includes(view);
  }
  function horizontalTracks(count) {
    return Number.isInteger(count)&&count>0?'repeat('+count+', minmax(165px, 1fr))':'';
  }
  // H01a: director-only layout scaffold. Native cards remain authoritative.
  const objectColumns = ['Commandes', 'PO', 'KomBox', 'Expéditions', 'Commandes livrées'];
  function shipmentBoxes(boxes, shipment) {
    if (!Array.isArray(boxes) || !shipment?.market || !shipment?.reference) return null;
    return boxes.filter(box => box && box.market === shipment.market && box.shipment === shipment.reference);
  }
  function objectColumn(title) {
    return ({'Commandes clients':1,'Achats':2,'Réception Hub':2,'Emballage':3,'Expédition':4})[title] || 0;
  }
  function filterDeliveredOrders(orders, marketOK, search = '') {
    if (!Array.isArray(orders)) return null;
    const term = String(search || '').trim().toLocaleLowerCase('fr');
    return orders.filter(o => o && typeof o.reference === 'string' && marketOK(o.market) &&
      (!term || [o.reference, o.market, ...(o.items || []).flatMap(i => [i.product, ...(i.parcels || []).flatMap(p=>[p.reference,p.relay])])].filter(Boolean).join(' ').toLocaleLowerCase('fr').includes(term)));
  }
  // H03: only projected objects and exact, market-qualified relationships.
  const contextKinds = ['order','delivered','po','box','shipment'];
  const contextLabels = {order:'Commande',delivered:'Commande livrée',po:'PO',box:'KomBox',shipment:'Expédition'};
  function contextRef(kind, row) { return row?.reference; }
  function contextObject(data, key, marketOK) {
    if (!key || !contextKinds.includes(key.kind) || !key.reference || !marketOK(key.market)) return null;
    const matches=(data[key.kind] || []).filter(r=>r.market===key.market && contextRef(key.kind,r)===key.reference);
    return matches.length===1 ? matches[0] : null;
  }
  function contextRelations(data, key, marketOK) {
    const row=contextObject(data,key,marketOK);
    if(!row)return [];
    const ref=key.reference, market=key.market, result=[];
    const match=(kind,predicate)=>{
      for(const r of data[kind]||[]) {
        const target={kind,market,reference:contextRef(kind,r)};
        if(r.market===market && target.reference && predicate(r) && contextObject(data,target,marketOK)===r &&
            !result.some(k=>k.kind===kind&&k.reference===target.reference))result.push(target);
      }
    };
    const hasOrder=(p,o)=>Array.isArray(p.lines)&&p.lines.some(l=>l.order===o);
    const contains=(b,field,value)=>Array.isArray(b.contents)&&b.contents.some(c=>c[field]===value);
    if(key.kind==='order'||key.kind==='delivered'){
      match('po',p=>hasOrder(p,ref));match('box',b=>contains(b,'order',ref));
    } else if(key.kind==='po'){
      match('order',o=>hasOrder(row,o.reference));match('delivered',o=>hasOrder(row,o.reference));
      match('box',b=>contains(b,'po',ref));
    } else if(key.kind==='box'){
      match('order',o=>contains(row,'order',o.reference));match('delivered',o=>contains(row,'order',o.reference));
      match('po',p=>contains(row,'po',p.reference));match('shipment',s=>row.shipment===s.reference);
    } else if(key.kind==='shipment'){
      match('box',b=>b.shipment===ref);
    }
    return result;
  }
  function contextButton(parent, key, context, label='Dossiers liés') {
    if(!context || !contextObject(context.data(),key,context.marketOK))return;
    const button=parent.ownerDocument.createElement('button');button.type='button';button.className='pill';
    button.textContent=label;button.dataset.h03ContextLink='';
    button.addEventListener('click',()=>context.open(key,button));
    parent.append(button);return button;
  }
  function openContextDossier(app, initial, trigger, context, prior = []) {
    const host=app.ownerDocument.body;
    if(host.querySelector('[data-h03-context-dialog]') || !contextObject(context.data(),initial,context.marketOK))return;
    const doc=app.ownerDocument, dialog=doc.createElement('dialog'), stack=[...prior.filter(k=>contextObject(context.data(),k,context.marketOK)),initial];
    dialog.dataset.h03ContextDialog='';dialog.className='card';
    dialog.style.cssText='width:min(680px,92vw);max-height:85vh;overflow:auto;padding:20px;border:1px solid #cbd5e1;border-radius:12px;background:#fff;color:#203449';
    const add=(parent,tag,value,cls)=>{const n=doc.createElement(tag);if(value!=null)n.textContent=value;if(cls)n.className=cls;parent.append(n);return n;};
    function paint(){
      const key=stack.at(-1), data=context.data(), row=contextObject(data,key,context.marketOK);
      dialog.replaceChildren();
      const head=add(dialog,'div',null,'row'), title=add(head,'h2',contextLabels[key.kind]+' · '+key.reference);
      title.id='h03-title';dialog.setAttribute('aria-labelledby',title.id);
      const close=add(head,'button','Fermer');close.type='button';close.onclick=()=>dialog.close();
      if(stack.length>1){const back=add(head,'button','Retour au dossier précédent');back.type='button';back.onclick=()=>{stack.pop();paint();};}
      if(!row){add(dialog,'p','Dossier indisponible dans le périmètre actuel.');close.focus();return;}
      add(dialog,'p',[key.market,row.status||row.state||row.phase,row.supplier,row.forwarder].filter(Boolean).join(' · '));
      for(const line of row.items||row.lines||row.contents||[]){
        add(dialog,'p',[line.product||'Article',line.quantity!=null?'× '+line.quantity:null,line.order,line.po].filter(Boolean).join(' · '));
      }
      if(key.kind==='delivered')for(const i of row.items||[])for(const parcel of i.parcels||[])
        add(dialog,'p',[parcel.reference,parcel.quantity+' remis',parcel.relay,deliveredTime(parcel.collected_at)].filter(Boolean).join(' · '));
      const linked=contextRelations(data,key,context.marketOK);
      if(linked.length){
        add(dialog,'h3','Dossiers associés');
        for(const target of linked){
          const button=add(dialog,'button',contextLabels[target.kind]+' · '+target.reference,'pill');button.type='button';
          button.onclick=()=>{if(contextObject(context.data(),target,context.marketOK)){stack.push(target);paint();}};
        }
      } else add(dialog,'p','Aucun dossier associé visible.','muted');
      if(['order','delivered'].includes(key.kind)&&context.orderLink){
        const href=context.orderLink(key,false);
        if(href){const a=add(dialog,'a','Ouvrir Commande 360','pill');a.href=href;a.target='_top';
          a.onclick=event=>{event.preventDefault();const url=context.orderLink(key,true,stack.slice(0,-1));if(url)context.navigate(url);};}
      }
      close.focus();
    }
    dialog.addEventListener('close',()=>{dialog.remove();if(trigger?.isConnected)trigger.focus();},{once:true});
    host.append(dialog);paint();dialog.showModal();dialog.querySelector('button')?.focus();
  }
  // H04: operational exceptions are server observations, not a local ticket lifecycle.
  const exceptionLabels={
    ORDER_SOURCING_REQUIRED:'Sourcing manquant',PO_ISSUED_NOT_SENT:'PO non envoyée',
    PO_SENT_UNCONFIRMED:'PO non confirmée',PO_MISSING_QTY:'Réception incomplète',
    UNIT_QUARANTINED:'Colis en quarantaine',BOX_UNSHIPPED:'KomBox sans expédition',
    REVIEW_ANOMALY:'Écart qualité',RECONCILE_PARCEL:'Colis à rapprocher',
    BLOCKED_BY_SHORTFALL:'Rupture bloquante',PARCEL_CAPACITY_WAIT:'Capacité relais saturée',
  };
  const exceptionTasks=new Set(['REVIEW_ANOMALY','RECONCILE_PARCEL','BLOCKED_BY_SHORTFALL','PARCEL_CAPACITY_WAIT','BOX_UNSHIPPED']);
  function projectExceptions(dossiers, hub) {
    const rows=[], coverage={};
    const safe=v=>typeof v==='string'&&v.trim()?v:null;
    const list=v=>Array.isArray(v)?v:[];
    for(const market of hub?.markets||[]){
      const d=dossiers.get(market);
      coverage[market]=Array.isArray(d?.to_handle)&&Array.isArray(d?.cockpit?.todo);
      if(!d)continue;
      const po=id=>list(hub.pos).filter(p=>p.market===market&&p.id===id);
      const box=id=>list(hub.boxes).filter(b=>b.market===market&&b.id===id);
      const order=id=>list(d.orders).filter(o=>o.id===id);
      const unique=matches=>matches.length===1?matches[0]:null;
      const seen=new Map();
      function add(t, task){
        const kind=t?.kind;if(!Object.hasOwn(exceptionLabels,kind)||(task&&!exceptionTasks.has(kind)))return;
        const subject=task?t.subject||{}:t;
        const poId=safe(subject.po_id), boxId=safe(subject.box_unit_id||(kind==='BOX_UNSHIPPED'?subject.unit_id:null));
        const unitId=safe(subject.parcel_unit_id||(kind==='UNIT_QUARANTINED'?subject.unit_id:null));
        const orderId=safe(subject.order_id), itemId=safe(subject.order_item_id);
        const identity=kind==='ORDER_SOURCING_REQUIRED'?itemId:poId||boxId||unitId||orderId;
        if(!identity)return; // never turn a label or free text into an identity
        const key=kind+'|'+identity;
        const p=poId?unique(po(poId)):null,b=boxId?unique(box(boxId)):null,o=orderId?unique(order(orderId)):null;
        const receipt=unitId&&kind==='UNIT_QUARANTINED'?unique(list(d.receipts).filter(r=>r.id===unitId)):null;
        const orderRef=safe(o?.reference)||(!task?safe(t.order_ref):null);
        const refs=[];
        if(p?.reference)refs.push({kind:'po',market,reference:p.reference});
        for(const id of list(receipt?.po_ids)){
          const linked=unique(po(id));if(linked?.reference&&!refs.some(r=>r.reference===linked.reference))refs.push({kind:'po',market,reference:linked.reference});
        }
        if(b?.reference)refs.push({kind:'box',market,reference:b.reference});
        if(orderRef)refs.push({kind:'order',market,reference:orderRef});
        const receiptProof=list(d.receipts).filter(r=>p&&list(r.po_ids).includes(p.id)||receipt&&r.id===receipt.id)
          .map(r=>({reference:safe(r.reference),state:safe(r.state),date:safe(r.received_at)}));
        const row={key,kind,market,reason:safe(task?t.missing:t.reason),why:task?safe(t.why):null,
          since:task?safe(t.since):null,owner:task?safe(t.owner):null,refs,receipts:receiptProof,
          reference:safe(p?.reference)||safe(b?.reference)||safe(receipt?.reference)||orderRef||null};
        if(seen.has(key)){
          const old=seen.get(key);
          // same observation in two server feeds: keep the dated task context
          if(task)Object.assign(old,{why:row.why,since:row.since,owner:row.owner,reason:row.reason||old.reason});
          return;
        }
        seen.set(key,row);rows.push(row);
      }
      for(const row of list(d.to_handle))add(row,false);
      for(const row of list(d.cockpit?.todo))add(row,true);
    }
    return {rows,coverage};
  }
  function filterExceptions(projection, marketOK, term='') {
    const q=String(term||'').trim().toLocaleLowerCase('fr'), visible=[];
    const incomplete=Object.entries(projection?.coverage||{}).filter(([m,ok])=>marketOK(m)&&!ok).map(([m])=>m);
    for(const r of projection?.rows||[]){
      if(!marketOK(r.market))continue;
      if(q&&![exceptionLabels[r.kind],r.reference,r.reason,r.why,r.market,...r.refs.map(k=>k.reference)].filter(Boolean).join(' ').toLocaleLowerCase('fr').includes(q))continue;
      if(r.kind==='RECONCILE_PARCEL'){
        const existing=visible.find(x=>x.key===r.key);
        if(existing){existing.markets.push(r.market);continue;}
      }
      visible.push({...r,markets:[r.market]});
    }
    visible.sort((a,b)=>a.kind.localeCompare(b.kind)||a.market.localeCompare(b.market)||String(a.reference||a.reason).localeCompare(String(b.reference||b.reason)));
    return {rows:visible,incomplete,available:Object.keys(projection?.coverage||{}).some(m=>marketOK(m))};
  }
  function mountExceptions(host, projection, marketOK, search, actions) {
    if(!host)return;
    const doc=host.ownerDocument, data=filterExceptions(projection,marketOK,search);
    const signature=JSON.stringify(data);
    if(host.dataset.h04Signature===signature)return;
    host.dataset.h04Signature=signature;
    host.style.cssText='display:block';
    host.replaceChildren();
    const add=(parent,tag,value,cls)=>{const n=doc.createElement(tag);if(value!=null)n.textContent=value;if(cls)n.className=cls;parent.append(n);return n;};
    add(host,'h2','Exceptions opérationnelles');
    if(!data.available||data.incomplete.length)add(host,'p','Lecture incomplète'+(data.incomplete.length?' · '+data.incomplete.join(', '):'')+'. Une absence ne vaut pas résolution.','notice');
    add(host,'p',data.rows.length+' blocage(s) visible(s) · actualisés par les lectures serveur','muted');
    for(const row of data.rows){
      const card=add(host,'section',null,'card');
      const heading=add(card,'h3',exceptionLabels[row.kind]+(row.reference?' · '+row.reference:''));
      heading.style.marginBottom='4px';
      add(card,'p',row.markets.join(' · ')+(row.owner?' · '+({agent_hub:'Agent Hub',responsable_hub:'Responsable Hub'}[row.owner]||row.owner):''),'muted');
      if(row.reason)add(card,'p',row.reason);
      if(row.why)add(card,'p',row.why);
      if(row.since)add(card,'p','Constaté depuis · '+deliveredTime(row.since),'muted');
      for(const proof of row.receipts||[])add(card,'p',['Réception',proof.reference,proof.state,deliveredTime(proof.date)].filter(Boolean).join(' · '),'muted');
      const bar=add(card,'div',null,'row');
      for(const ref of row.refs){
        const label=actions.label(ref);
        if(!label)continue;
        const button=add(bar,'button',label,'pill');button.type='button';
        button.addEventListener('click',()=>actions.open(row,ref,button));
      }
      if(row.kind==='RECONCILE_PARCEL'&&!bar.children.length){
        add(card,'p','Rapprochement physique au poste de scan. Aucune PO présumée.','muted');
        const scan=add(bar,'a','Ouvrir le poste de scan','pill');
        scan.href='/admin/hub-poste';scan.target='_blank';scan.rel='noopener';
      }
      if(!bar.children.length&&row.kind!=='RECONCILE_PARCEL')add(card,'p','Aucun dossier de traitement directement accessible ici.','muted');
    }
    if(!data.rows.length&&data.available&&!data.incomplete.length)add(host,'p','Aucun blocage remonté dans ce périmètre.');
  }
  function deliveredTime(value) {
    if (!value) return 'Date non renseignée';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return 'Date non renseignée';
    return date.toLocaleString('fr-FR',{timeZone:'UTC',dateStyle:'short',timeStyle:'short'})+' UTC';
  }
  function openDeliveredOrder(container, trigger, order, context = null) {
    if (container.querySelector('[data-h02-delivered-dialog]')) return;
    const doc=container.ownerDocument, dialog=doc.createElement('dialog');
    dialog.dataset.h02DeliveredDialog='';
    dialog.className='card';
    dialog.style.cssText='width:min(720px,92vw);max-height:85vh;overflow:auto;padding:20px;border:1px solid #cbd5e1;border-radius:12px;color:#203449;background:#fff';
    const append=(parent,tag,text,cls)=>{const n=doc.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent.append(n);return n;};
    const header=append(dialog,'div',null,'row');
    const title=append(header,'h2',order.reference);title.id='h02-delivered-title';
    dialog.setAttribute('aria-labelledby',title.id);
    const close=append(header,'button','Fermer');close.type='button';close.addEventListener('click',()=>dialog.close());
    append(dialog,'p',order.market+' · '+order.quantity+'/'+order.quantity+' articles remis');
    append(dialog,'p','Remise intégrale · '+deliveredTime(order.collected_at),'muted');
    for (const item of order.items || []) {
      const row=append(dialog,'section',null,'ticket');
      append(row,'strong',(item.product||'Article non renseigné')+' · '+item.quantity+' remis');
      if(item.fulfillment_source==='IMPORT')append(row,'p','Circuit import','muted');
      const parcels=Array.isArray(item.parcels)?item.parcels:null;
      if(!parcels)append(row,'p','Détail des colis indisponible.','muted');
      else for(const parcel of parcels){
        append(row,'p',[parcel.reference||'Colis · référence non renseignée',parcel.quantity+' remis',parcel.relay||'Relais non renseigné',deliveredTime(parcel.collected_at)].join(' · '));
      }
    }
    if(context){const key={kind:'delivered',market:order.market,reference:order.reference};
      const button=append(dialog,'button','Dossiers liés');button.type='button';button.addEventListener('click',()=>{dialog.close();context.open(key,trigger);});}
    dialog.addEventListener('close',()=>{dialog.remove();if(trigger.isConnected)trigger.focus();},{once:true});
    container.append(dialog);dialog.showModal();close.focus();
  }
  function mountObjectLayout(board, rows, enabled, delivered = null, context = null) {
    board.querySelectorAll('[data-h01-heading]').forEach(n => n.remove());
    for (const {lane} of rows) {
      if (lane.dataset.h01Placed !== undefined) {
        lane.style.removeProperty('grid-column'); lane.style.removeProperty('grid-row');
        lane.style.removeProperty('border-top-color');
        delete lane.dataset.h01Placed;
      }
    }
    if (!enabled || !['Commandes clients','Achats','Réception Hub','Emballage','Expédition','Réception Relais'].every(t => rows.some(r => r.title === t))) return;
    board.style.gridTemplateColumns = 'repeat(5, minmax(180px, 1fr))';
    const palette = ['#25475f','#2563a6','#087e82','#b47719','#21845b'];
    objectColumns.forEach((title,i) => {
      const heading = board.ownerDocument.createElement('div');
      heading.dataset.h01Heading = '';
      heading.textContent = title;
      heading.style.cssText = 'font-weight:700;padding:14px 12px;border-radius:10px 10px 0 0;background:#f1f5f9;color:#203449;border-top:4px solid '+palette[i]+';grid-row:1;grid-column:'+(i+1);
      heading.setAttribute('role','heading'); heading.setAttribute('aria-level','3');
      board.append(heading);
    });
    for (const {lane,title} of rows) {
      const col = objectColumn(title);
      lane.dataset.h01Placed = '';
      if (col) lane.style.borderTopColor = palette[col-1];
      lane.style.gridColumn = col ? String(col) : '1 / -1';
      lane.style.gridRow = !col ? '4' : title === 'Achats' ? '2' : title === 'Réception Hub' ? '3' : '2 / 4';
    }
    const pending = board.ownerDocument.createElement('div');
    pending.dataset.h01Heading = '';
    pending.style.cssText = 'grid-column:5;grid-row:2 / 4;padding:12px;border:1px dashed #94a3b8;border-radius:8px';
    if (!Array.isArray(delivered)) pending.textContent = 'Historique des remises indisponible.';
    else if (!delivered.length) pending.textContent = 'Aucune commande avec remise intégrale attestée.';
    else for (const order of delivered) {
      const card = board.ownerDocument.createElement('button'); card.className = 'ticket';card.type='button';
      card.dataset.h02DeliveredOrder='';
      card.style.cssText='width:100%;text-align:left;display:block;margin-bottom:8px;cursor:pointer';
      const ref=board.ownerDocument.createElement('strong');ref.textContent=order.reference;
      const meta=board.ownerDocument.createElement('div');meta.className='meta';meta.textContent=order.market+' · '+order.quantity+'/'+order.quantity+' remis';
      const date=board.ownerDocument.createElement('div');date.className='muted';date.textContent=deliveredTime(order.collected_at);
      card.append(ref,meta,date);
      card.addEventListener('click',()=>openDeliveredOrder(pending,card,order,context));
      pending.append(card);
    }
    board.append(pending);
  }
  function mount(app, selected = 'work', onChange = () => {}, filter = null, onFilter = () => {}, director = false, boxes = [], shipments = [], delivered = null, activeOrders = null, purchaseRows = null, context = null) {
    const board = app.querySelector('.board');
    const toolbar = app.querySelector('.toolbar');
    if (!board || !toolbar) return;
    const lanes = [...board.querySelectorAll(':scope > .lane')].map(lane => {
      const heading = lane.querySelector(':scope > h3');
      // Keep count elements, cards, attributes and native event delegation untouched.
      const text = heading && [...heading.childNodes].find(node => node.nodeType === 3);
      if (!text) return null;
      const title = lane.dataset.v44OriginalLane || text.textContent.trim();
      lane.dataset.v44OriginalLane = title;
      const model = classify(title);
      if (text.textContent.trim() !== model.label) text.textContent = model.label + ' ';
      const count = heading.querySelector('.count, .v36-count')?.textContent.trim();
      return { lane, title, count: /^\d+$/.test(count || '') ? count : null, ...model };
    }).filter(Boolean);
    const downstream = lanes.some(lane => lane.downstream);
    const mode = downstream && selected === 'follow' ? 'follow' : selected === 'operations' ? 'operations' : 'work';
    const eligible = visibleLanes(lanes, mode, null);
    const visible = visibleLanes(lanes, mode, filter);
    board.dataset.v44HubWorkbench = '';
    board.dataset.v44HubMode=mode;
    app.dataset.v44HubFilter=filter&&eligible.some(row=>row.title===filter)?filter:'';
    for (const row of lanes) {
      row.lane.dataset.v44HubScope = row.downstream ? 'follow' : 'native';
      row.lane.hidden = !visible.includes(row);
      row.lane.style.display = row.lane.hidden ? 'none' : '';
    }
    // Same horizontal Kanban in both operational views. Never stack stages.
    if (lanes.length && visible.length) board.style.gridTemplateColumns =
      horizontalTracks(visible.length);
    mountObjectLayout(board, lanes, director && mode === 'work' && !filter, delivered, context);
    // H02a: expose the exact native pending-order scope, without changing its actions.
    if (director) {
      const orders = lanes.find(row => row.title === 'Commandes clients');
      if (orders) {
        let note = orders.lane.querySelector('[data-h02-order-scope]');
        if (!note) {
          note = board.ownerDocument.createElement('p');
          note.dataset.h02OrderScope = '';
          note.className = 'muted';
          orders.lane.querySelector('h3').after(note);
        }
        note.textContent = 'Actions achats · commandes en attente de rattachement fournisseur';
        orders.lane.querySelector('[data-h02-active-orders]')?.remove();
        const list = board.ownerDocument.createElement('section');
        list.dataset.h02ActiveOrders = '';
        const heading = board.ownerDocument.createElement('h4');
        heading.textContent = Array.isArray(activeOrders) ? 'Commandes import actives · ' + activeOrders.length : 'Liste complète indisponible';
        list.append(heading);
        for (const order of activeOrders || []) {
          const card = board.ownerDocument.createElement('details'); card.className = 'ticket';
          const title = board.ownerDocument.createElement('summary');
          title.textContent = order.reference + ' · ' + order.market + ' · ' + order.quantity + ' articles import';
          card.append(title);
          const status = board.ownerDocument.createElement('p'); status.textContent = order.phase + ' · ' + order.status; card.append(status);
          for (const item of order.items || []) { const line = board.ownerDocument.createElement('p'); line.textContent = (item.product || 'Article') + ' · ' + item.quantity; card.append(line); }
          contextButton(card,{kind:'order',market:order.market,reference:order.reference},context);
          list.append(card);
        }
        orders.lane.append(list);
      }
    }
    // H02b: preserve native PO cards and actions; clarify the two native queues.
    if (director) {
      for (const [title, label] of [['Achats', 'PO · Achats et engagements'], ['Réception Hub', 'PO · Réception et contrôle']]) {
        const row = lanes.find(item => item.title === title);
        if (!row) continue;
        const heading = row.lane.querySelector(':scope > h3');
        const text = heading && [...heading.childNodes].find(node => node.nodeType === 3);
        if (text) text.textContent = label + ' ';
      }
    }
    // H02b: one native PO dossier per reference, including grouped receipts.
    board.querySelector('[data-h02-po-list]')?.remove();
    const purchaseLanes = lanes.filter(row => ['Achats','Réception Hub'].includes(row.title));
    if (director && mode === 'work' && !filter && purchaseLanes.length === 2 && Array.isArray(purchaseRows) && board.querySelector('[data-h01-heading]')) {
      const list = board.ownerDocument.createElement('section');
      list.dataset.h02PoList = ''; list.className = 'lane';
      list.style.cssText = 'grid-column:2;grid-row:2 / 4';
      const heading = board.ownerDocument.createElement('h3');
      const unique = new Map(purchaseRows.map(p => [p.id,p]));
      heading.textContent = unique.size + ' PO actives'; list.append(heading);
      for (const p of unique.values()) {
        const card = board.ownerDocument.createElement('button');
        card.type = 'button'; card.className = 'ticket'; card.dataset.do = 'open'; card.dataset.id = p.id;
        const ref = board.ownerDocument.createElement('strong'); ref.textContent = p.id;
        const meta = board.ownerDocument.createElement('div'); meta.className = 'meta';
        meta.textContent = [p.supplier,p.market,p.stage === 'arrival' ? 'Réception · '+p.remaining+' restant(s)' : p.stage === 'commitment' ? 'Engagement' : 'Achat fournisseur'].filter(Boolean).join(' · ');
        card.append(ref,meta); list.append(card);
      }
      // Grouped supplier receipt is a distinct operational action, not a PO.
      const grouped = purchaseLanes.flatMap(r => [...r.lane.querySelectorAll('.ticket[data-id^="delivery:"]')]);
      if (grouped.length) {
        const label = board.ownerDocument.createElement('p'); label.textContent = 'Réceptions groupées · accès opérationnel'; list.append(label);
        for (const card of grouped) list.append(card.cloneNode(true));
      }
      for (const row of purchaseLanes) row.lane.style.display = 'none';
      board.append(list);
    }
    // H02c: individual real KomBox references; native destination actions remain available.
    const packing = lanes.find(row => row.title === 'Emballage');
    if (packing) {
      packing.lane.querySelector('[data-h02-boxes]')?.remove();
      if (director && mode === 'work' && !filter && Array.isArray(boxes)) {
        const list = board.ownerDocument.createElement('div');
        list.dataset.h02Boxes = '';
        const label = board.ownerDocument.createElement('p');
        label.textContent = 'KomBox individuelles · ' + boxes.length;
        list.append(label);
        for (const box of boxes) {
          const card = board.ownerDocument.createElement('button');
          card.type = 'button'; card.className = 'ticket';
          card.dataset.do = 'open'; card.dataset.id = 'pack:' + box.group;
          const ref = board.ownerDocument.createElement('strong'); ref.textContent = box.id;
          const meta = board.ownerDocument.createElement('div'); meta.className = 'meta';
          meta.textContent = (box.state === 'open' ? 'Ouverte' : box.state === 'sealed' ? 'Fermée' : box.state) + ' · Atelier de destination';
          card.append(ref, meta); list.append(card);
          const detail = board.ownerDocument.createElement('details');
          const summary = board.ownerDocument.createElement('summary');
          summary.textContent = 'Contenu · ' + (Array.isArray(box.contents) ? box.contents.reduce((n,c)=>n+(Number(c.quantity)||0),0)+' article(s)' : 'non disponible');
          detail.append(summary);
          const context = board.ownerDocument.createElement('p');
          context.textContent = [box.market, box.destination, box.weight == null ? null : 'Poids brut : '+box.weight+' kg', 'Capacité non renseignée'].filter(Boolean).join(' · ');
          detail.append(context);
          for (const c of box.contents || []) {
            const line = board.ownerDocument.createElement('p');
            line.textContent = [c.product || 'Produit non renseigné', c.quantity == null ? null : '× '+c.quantity, c.order, c.po].filter(Boolean).join(' · ');
            detail.append(line);
          }
          contextButton(detail,{kind:'box',market:box.market,reference:box.id},context);
          list.append(detail);
        }
        packing.lane.append(list);
      }
    }
    // H02d: real open shipment references; retain native destination actions.
    const shipping = lanes.find(row => row.title === 'Expédition');
    if (shipping) {
      shipping.lane.querySelector('[data-h02-shipments]')?.remove();
      if (director && mode === 'work' && !filter && Array.isArray(shipments)) {
        const list = board.ownerDocument.createElement('div');
        list.dataset.h02Shipments = '';
        const label = board.ownerDocument.createElement('p');
        label.textContent = 'Expéditions ouvertes · ' + shipments.length;
        list.append(label);
        for (const shipment of shipments) {
          const card = board.ownerDocument.createElement('div'); card.className = 'ticket';
          const ref = board.ownerDocument.createElement('strong'); ref.textContent = shipment.reference;
          const meta = board.ownerDocument.createElement('div'); meta.className = 'meta';
          meta.textContent = [shipment.market, shipment.forwarder, shipment.mode, shipment.boxCount == null ? null : shipment.boxCount + ' KomBox'].filter(Boolean).join(' · ');
          card.append(ref, meta);
          const detail = board.ownerDocument.createElement('details');
          const summary = board.ownerDocument.createElement('summary');
          summary.textContent = 'Dossier expédition';
          detail.append(summary);
          const info = board.ownerDocument.createElement('p');
          info.textContent = Array.isArray(shipment.boxes)
            ? 'KomBox associées visibles · ' + shipment.boxes.length
            : 'Liste des KomBox indisponible';
          detail.append(info);
          for (const box of shipment.boxes || []) {
            const line = board.ownerDocument.createElement('p');
            line.textContent = [box.reference || box.id, box.state, box.shipmentStage || 'Suivi non renseigné'].filter(Boolean).join(' · ');
            detail.append(line);
          }
          const history = board.ownerDocument.createElement('p');
          history.textContent = 'Historique horodaté indisponible dans cette vue.';
          detail.append(history);
          contextButton(detail,{kind:'shipment',market:shipment.market,reference:shipment.reference},context);
          card.append(detail); list.append(card);
        }
        shipping.lane.append(list);
      }
    }
    // Recreate the mock's metric filters from the native lane counts.
    // The existing cards, search and dossier opening remain authoritative.
    toolbar.querySelector('[data-v44-hub-lane-shortcuts]')?.remove();
    const shortcuts = app.ownerDocument.createElement('div');
    shortcuts.dataset.v44HubLaneShortcuts = '';
    shortcuts.setAttribute('role','group');
    shortcuts.setAttribute('aria-label','Accès aux files du Hub');
    if (filter && eligible.some(row => row.title === filter)) {
      const reset = app.ownerDocument.createElement('button');
      reset.type = 'button';
      reset.textContent = 'Toutes les étapes de cette vue';
      reset.addEventListener('click', () => onFilter(null));
      shortcuts.append(reset);
    }
    for (const row of eligible) {
      const button = app.ownerDocument.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed',String(filter === row.title));
      if (row.count !== null) {
        const count = app.ownerDocument.createElement('strong');
        count.textContent = row.count;
        button.append(count);
      }
      const label = app.ownerDocument.createElement('span');
      label.textContent = row.label;
      if (row.downstream) {
        const scope = app.ownerDocument.createElement('small');
        scope.textContent = 'Suivi aval · consultation';
        button.append(scope);
      }
      if(row.count!==null) button.insertBefore(label,button.querySelector('small'));
      else button.prepend(label);
      button.addEventListener('click', () => {
        if (row.lane.isConnected) onFilter(filter === row.title ? null : row.title);
      });
      shortcuts.append(button);
    }
    if (eligible.length) toolbar.append(shortcuts);
    let controls = toolbar.querySelector('[data-v44-hub-post-switch]');
    if (!controls) {
      controls = app.ownerDocument.createElement('div');
      controls.dataset.v44HubPostSwitch = '';
      controls.setAttribute('role', 'group');
      controls.setAttribute('aria-label', 'Vue du Kanban Hub');
      controls.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
      for (const [value, label] of [['work', 'Vision générale'], ['operations','Étapes Hub'], ['follow', 'Suivi aval (lecture)']]) {
        const button = app.ownerDocument.createElement('button');
        button.type = 'button';
        button.dataset.hubPostView = value;
        button.textContent = label;
        button.addEventListener('click', () => onChange(value));
        controls.append(button);
      }
      toolbar.append(controls);
    }
    for (const button of controls.querySelectorAll('button')) {
      button.hidden=button.dataset.hubPostView==='follow'&&!downstream;
      const active = button.dataset.hubPostView === mode;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('primary', active);
    }
  }
  // A task is a native panel, not a second dossier or a new writer. Keep
  // its DOM, IDs and listeners intact when switching between related tasks.
  function chooseTask(keys, preferred, saved) {
    return keys.includes(saved) ? saved : keys.includes(preferred) ? preferred : keys[0] || null;
  }
  const dossierBindings = new WeakMap();
  function mountDossier(app, {key, kind, preferred, saved, revision, remember = () => {}, busy = () => false}) {
    const nav=app.querySelector('.v22nav');
    const boardButton=nav?.querySelector('[data-do="view"][data-id="board"]');
    if(boardButton && boardButton.textContent.trim()==='Tableau') boardButton.textContent='Kanban';
    app.dataset.v44HubDossier=kind;
    if(!nav || kind==='board'){
      app.querySelector('[data-v44-hub-dossier-tasks]')?.remove();
      return;
    }
    const find=selector=>app.querySelector(selector);
    const purchase=find('[data-r1="purchase"]');
    const purchasePanel=purchase?.closest('.v21facet,.v12work') || purchase;
    const receipt=find('.receipt-work');
    const labels=find('[data-r1="labels"]');
    const tasks=kind==='po' ? [
      ['purchase','Achat fournisseur',purchasePanel],
      ['receipt','Réception & contrôle',receipt],
      ['labels','Étiquetage & vérification',labels],
    ].filter(row=>row[2]) : [];
    // The physical workbenches already coordinate several native controls
    // and scanners. Keep them intact, with a single active work object.
    const active=kind==='packing'?find('.box-current'):kind==='shipping'?find('.dispatch-panel'):null;
    if(active)active.dataset.v44HubPrimary='';
    const existing=find('[data-v44-hub-dossier-tasks]');
    const previous=existing&&dossierBindings.get(existing);
    // A native refresh may replace a task panel without replacing its tab bar.
    // Rebind only if the task DOM or the preferred task actually changed.
    if(existing?.dataset.dossierKey===key&&previous&&previous.preferred===preferred&&previous.revision===revision&&
      previous.tasks.length===tasks.length&&previous.tasks.every(([name,,panel],i)=>name===tasks[i][0]&&panel===tasks[i][2]))return;
    if(previous)for(const [,,panel] of previous.tasks){
      panel.removeAttribute('data-v44-hub-task-hidden');panel.removeAttribute('data-v44-hub-primary');
    }
    existing?.remove();
    if(!tasks.length)return;
    const selected=chooseTask(tasks.map(row=>row[0]),preferred,saved);
    const bar=app.ownerDocument.createElement('section');
    bar.dataset.v44HubDossierTasks='';bar.dataset.dossierKey=key;
    bar.setAttribute('aria-label','Tâche du dossier actif');
    const caption=app.ownerDocument.createElement('strong');
    caption.textContent='Action du dossier';
    bar.append(caption);
    const buttons=app.ownerDocument.createElement('div');
    buttons.className='v44-hub-task-buttons';bar.append(buttons);
    const apply=id=>{
      if(!tasks.some(row=>row[0]===id))return;
      for(const [name,,panel] of tasks){
        panel.toggleAttribute('data-v44-hub-task-hidden',name!==id);
        panel.toggleAttribute('data-v44-hub-primary',name===id);
      }
      for(const button of buttons.children){
        const current=button.dataset.hubTask===id;
        button.setAttribute('aria-pressed',String(current));
        button.classList.toggle('primary',current);
      }
      remember(id);
    };
    for(const [id,title] of tasks){
      const button=app.ownerDocument.createElement('button');
      button.type='button';button.textContent=title;button.dataset.hubTask=id;
      button.addEventListener('click',()=>{if(!busy())apply(id);});
      buttons.append(button);
    }
    dossierBindings.set(bar,{tasks,preferred,revision});
    nav.after(bar);
    apply(selected);
  }
  // Hub Scan First : trois écrans séparés (poste à la douchette, mural passif, supervision). Des liens, jamais un geste dans le Kanban.
  function mountScanSurfaces(app, header, direction) {
    if (!header || header.querySelector('[data-v44-hub-scan-surfaces]')) return;
    const nav = app.ownerDocument.createElement('span');
    nav.dataset.v44HubScanSurfaces = '';
    nav.setAttribute('role', 'group'); nav.setAttribute('aria-label', 'Écrans du Hub');
    for (const [path, label] of [['/admin/hub-poste', 'Poste de scan'], ['/admin/hub-mural', 'Kanban géant'], ...(direction ? [['/admin/hub-responsable', 'Supervision du tri']] : [])]) {
      const link = app.ownerDocument.createElement('a');
      link.href = path; link.target = '_blank'; link.rel = 'noopener'; link.className = 'pill'; link.textContent = label;
      nav.append(link);
    }
    header.append(nav);
  }
  const api = { projectExceptions, filterExceptions, mountExceptions, contextObject, contextRelations, contextButton, openContextDossier, filterDeliveredOrders, deliveredTime, openDeliveredOrder, shipmentBoxes, objectColumn, mountScanSurfaces, classify, visibleLanes, horizontalTracks, keepView, mount, chooseTask, mountDossier };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KomerceV44HubPost = Object.freeze(api);
})(typeof window !== 'undefined' ? window : globalThis);
