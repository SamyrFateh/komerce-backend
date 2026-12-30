'use strict';
  // Le lieu est un identifiant technique commun à tous les marchés (KM_MAIN) : il n'est pas affiché.
  const exposure=value=>({ENABLED:'Oui',DISABLED:'Non'})[value]??value;

(async function(){
  const main=document.getElementById('main');
  const esc=value=>String(value??'Non disponible').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const read=async(url,signal)=>{
    const response=await fetch(url,{credentials:'same-origin',headers:{Accept:'application/json'},signal});
    if(!response.ok)throw Error('Lecture indisponible');
    return response.json();
  };
  const caps=await read('/api/market-delegation/session/capabilities').catch(()=>null);
  const central=caps?.role==='admin'&&caps.central===true;
  if((!central&&caps?.role!=='market_operator')||!caps.destinations?.includes('stock')){
    main.textContent='Accès indisponible.';
    return;
  }
  const codes=(caps.markets??[]).map(entry=>entry.market_code).filter(code=>/^[A-Z]{2}$/.test(code));
  const stockCodes=(caps.markets??[]).filter(entry=>central||entry.capabilities?.includes('local_offer.manage')).map(entry=>entry.market_code);
  let market='ALL',tab=central?'Disponible':'Invendus',search='',entries=null,note='',pending,mutationPending=false;
  const channels={whatsapp:'WhatsApp',reseller:'Revendeur',both:'Les deux'};
  const outcomes={sold_whatsapp:'Vendu sur WhatsApp',sold_reseller:'Vendu à un revendeur',donated:'Donné',destroyed:'Détruit'};
  const filtered=()=>entries?.filter(entry=>entry.cells.some(cell=>String(cell??'').toLocaleLowerCase('fr').includes(search.trim().toLocaleLowerCase('fr'))))??null;
  const countLabel=rows=>rows?rows.length+' dossier(s) affiché(s)':'';
  function view(rows){
    return window.V43StockView({tab,esc,rows:rows?.map(entry=>entry.cells)??null,note,search,countLabel:countLabel(rows),
      canOpen:index=>Boolean(rows?.[index]),scopeLabel:market==='ALL'||tab==='Invendus'?'Tous les marchés autorisés':'Marché '+market});
  }
  const imageUrl=value=>{try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}};
  function renderBusinessRows(rows){
    const target=main.querySelector?.('[data-stock-results]');if(!target||!rows)return;
    const available=tab==='Disponible',cols=['Produit','Marché',available?'État commercial':'État',available?'Stock physique':'Canal'];
    target.innerHTML='<div class="km-stock-register"><table class="table km-business-table"><thead><tr>'+cols.map(c=>'<th scope="col">'+esc(c)+'</th>').join('')+'</tr></thead><tbody>'+rows.map((entry,i)=>{
      const url=imageUrl(entry.image),identity='<button type="button" class="km-product-link" data-b4-open="'+i+'">'+(url?'<img loading="lazy" decoding="async" referrerpolicy="no-referrer" alt="" src="'+esc(url)+'">':'')+'<span>'+esc(entry.name??entry.cells[0])+'</span></button>';
      const label=available?({ENABLED:'Exposé',DISABLED:'Masqué'}[entry.cells[1]]??entry.cells[1]):entry.cells[1];
      return '<tr><td data-label="Produit">'+identity+'</td><td data-label="Marché">'+esc(entry.market??'Non disponible')+'</td><td data-label="'+cols[2]+'">'+esc(label)+'</td><td data-label="'+cols[3]+'"'+(available?' class="km-number"':'')+'>'+esc(available?entry.quantity??'Non disponible':entry.cells[2])+'</td></tr>';
    }).join('')+(rows.length?'':'<tr><td colspan="4">Aucun produit dans ce périmètre.</td></tr>')+'</tbody></table></div>';
  }
  function renderList(){const rows=filtered();main.innerHTML=view(rows).list();const bar=main.querySelector?.('.toolbar');if(bar)main.querySelector('.tabs')?.after(bar);renderBusinessRows(rows);}
  async function draw(){
    pending?.abort();
    pending=new AbortController();
    const {signal}=pending;
    const scoped=(market==='ALL'?codes:[market]).filter(code=>stockCodes.includes(code));
    const unsold=tab==='Invendus';
    let rows=null;
    let message='';
    entries=null;
    main.textContent='Chargement…';
    try{
      if(unsold){
        const data=await read('/api/unsold',signal);
        if(!Array.isArray(data))throw Error('Registre indisponible');
        message='Registre de tous les marchés autorisés. Le sélecteur de marché s’applique au stock disponible.';
        rows=data.map(row=>({id:row.id,name:row.product_name,market:row.market_code,cells:[row.product_name+(row.market_code?' · '+row.market_code:''),row.status,row.channel],detail:[
          ['Produit',row.product_name],['État',row.status],['Canal',row.channel],
          ['Référence commande',row.order_ref],['Prix proposé (KMF)',row.unsold_price_kmf]
        ]}));

      }else if(scoped.length){
        const pages=await Promise.all(scoped.map(async code=>{
          const page=await read('/api/markets/'+encodeURIComponent(code)+'/local-stock',signal);
          if(page?.market?.code!==code||!Array.isArray(page.stock))throw Error('Périmètre indisponible');
          return page.stock.map(row=>({name:row.name,market:code,image:row.image_url,quantity:row.qty_physical,cells:[row.name+' · '+code,exposure(row.commercial_exposure),row.qty_physical==null?'Non disponible':row.qty_physical+' unité(s) physiques'],detail:[
            ['Produit',row.name],['Marché',code],['En vente',exposure(row.commercial_exposure)],
            ['Unités physiques',row.qty_physical]
          ]}));
        }));
        rows=pages.flat();
        message='Jusqu’à 200 lignes par marché, selon le registre serveur.';
      }
    }catch(error){
      if(signal.aborted)return;
    }
    if(!signal.aborted){entries=rows;note=message;renderList();}
  }
  const options = (values, selected) => Object.entries(values).map(([key,label]) =>
    '<option value="'+esc(key)+'"'+(selected===key?' selected':'')+'>'+esc(label)+'</option>').join('');
  const validId = id => typeof id==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
  const actionable = row => row?.status==='available'&&Object.hasOwn(row,'payment_status')&&row.payment_status!=='paid';
  function unsoldForm(row){
    if(!central||!actionable(row))return '';
    return '<section class="panel"><h2>Actions sur l’invendu</h2>'
      +'<form data-unsold-action="edit"><label>Prix soldé (KMF) <input name="price" type="number" step="0.01" min="0" required value="'+esc(row.unsold_price_kmf??'')+'"></label>'
      +'<label>Canal <select name="channel" required><option value="">Choisir</option>'+options(channels,row.channel)+'</select></label>'
      +'<button type="submit">Enregistrer</button></form>'
      +'<form data-unsold-action="resolve"><label>Résolution <select name="outcome" required><option value="">Choisir</option>'+options(outcomes)+'</select></label>'
      +'<label>Prix obtenu (KMF) <input name="price" type="number" step="0.01" min="0"></label><button type="submit">Résoudre</button></form>'
      +'<button type="button" data-unsold-message>Préparer le message WhatsApp</button><pre data-unsold-preview hidden></pre></section>';
  }
  let exactMarket=null;
  async function openUnsold(id, feedback='', expected=null, acknowledged=false){
    pending?.abort();
    pending=new AbortController();
    const {signal}=pending;
    delete main.dataset.unsoldId;
    main.innerHTML='<button data-stock-back>Retour au stock</button><p role="status">Lecture du dossier…</p>';
    try{
      const actor=exactMarket?await read('/api/auth/me',signal):null;
      if(exactMarket&&(!validId(actor?.id)||actor.role!==caps.role))throw Error('Dossier indisponible.');
      const data=await read('/api/unsold/'+encodeURIComponent(id),signal);
      if(signal.aborted)return;
      if(data?.id!==id||exactMarket&&data.market_code!==exactMarket)throw Error('Dossier indisponible.');
      if(exactMarket){const current=await read('/api/market-delegation/session/capabilities',signal),me=await read('/api/auth/me',signal);if(signal.aborted)return;if(me?.id!==actor.id||me?.role!==current?.role||current?.role!==caps.role||current.central!==caps.central||!current?.destinations?.includes('stock')||!current.markets?.some(m=>m.market_code===exactMarket&&(current.role==='admin'&&current.central===true||current.role==='market_operator'&&m.capabilities?.includes('operations.read'))))throw Error('Dossier indisponible.');}
      let locked=false;
      if(expected){
        const confirmed=Object.entries(expected).every(([key,value])=>typeof value==='number'
          ? data[key]!=null&&Number(data[key])===value : (data[key]??null)===value);
        locked=!confirmed;
        feedback=[feedback,confirmed?(acknowledged?'État relu sur le dossier.':'État attendu observé, sans attribution certaine à cette demande.'):'État attendu non confirmé par la relecture. Revenez au registre avant toute reprise.'].filter(Boolean).join(' ');
      }
      const detail=window.V43StockView({tab,esc,detailTitle:data.product_name,detail:[
        ['Produit',data.product_name],['État',data.status],['Canal',data.channel],
        ['Référence commande',data.order_ref],['Prix proposé (KMF)',data.unsold_price_kmf],
        ['Prix obtenu (KMF)',data.resolved_price_kmf],['Marché',data.market_code],['Résolu le',data.resolved_at],['Notes',data.notes],['Revendeur (identifiant)',data.reseller_id],
      ]});
      main.innerHTML='<button class="link" data-stock-back>Retour au stock</button>'+detail.detail()
        +'<p role="status" data-unsold-feedback>'+esc(feedback)+'</p>'+(locked?'':unsoldForm(data));
      main.dataset.unsoldId=id;
    }catch{
      if(!signal.aborted)main.innerHTML='<button data-stock-back>Retour au stock</button><p role="status">'+esc(feedback?feedback+' Relecture indisponible.':'Dossier indisponible.')+'</p>';
    }
  }
  main.addEventListener('submit',async event=>{
    const form=event.target;
    const action=form.dataset.unsoldAction;
    if(!action)return;
    event.preventDefault();
    const id=main.dataset.unsoldId;
    if(!central||mutationPending||!validId(id)||tab!=='Invendus'||!form.reportValidity())return;
    const fields=new FormData(form);
    const raw=fields.get('price');
    const price=raw===''?null:Number(raw);
    if(price!==null&&(!Number.isFinite(price)||price<0))return;
    const value=fields.get(action==='edit'?'channel':'outcome');
    if(action==='edit'&&(!Object.hasOwn(channels,value)||price===null))return;
    if(action==='resolve'&&(!Object.hasOwn(outcomes,value)||!window.confirm('Confirmer la résolution de cet invendu ?')))return;
    if(action!=='edit'&&action!=='resolve')return;
    const {signal}=pending;
    const endpoint='/api/unsold/'+encodeURIComponent(id);
    mutationPending=true;
    main.querySelectorAll('button[type="submit"]').forEach(button=>{button.disabled=true;});
    let message, expected=null, acknowledged=false;
    try{
      const session=await read('/api/market-delegation/session/capabilities',signal);
      if(session?.role!=='admin'||session.central!==true||!session.destinations?.includes('stock'))throw Error('Accès retiré.');
      const fresh=await read(endpoint,signal);
      if(signal.aborted)return;
      if(fresh?.id!==id||exactMarket&&fresh.market_code!==exactMarket||!actionable(fresh))throw Error('Cet invendu n’est plus disponible.');
      expected=action==='edit'?{unsold_price_kmf:price,channel:value}:{status:value,resolved_price_kmf:price};
      const response=await fetch(endpoint+(action==='resolve'?'/resolve':''),{
        method:action==='edit'?'PATCH':'POST',credentials:'same-origin',
        headers:{Accept:'application/json','Content-Type':'application/json'},
        body:JSON.stringify(expected),
      });
      const result=await response.json();
      acknowledged=response.ok&&result?.id===id;
      message=!response.ok?(result.error||'Action refusée.'):acknowledged?'Accusé de réception reçu.':'Accusé de réception incomplet.';
    }catch(error){
      message=error.message==='Cet invendu n’est plus disponible.'?error.message:'Résultat incertain. Vérifiez le dossier.';
    }finally{
      mutationPending=false;
      if(!signal.aborted)void openUnsold(id,message,expected,acknowledged);
    }
  });
  async function prepareMessage(){
    const id=main.dataset.unsoldId;
    if(!central||!validId(id))return;
    const {signal}=pending;
    const feedback=main.querySelector('[data-unsold-feedback]');
    const preview=main.querySelector('[data-unsold-preview]');
    try{
      const result=await read('/api/unsold/'+encodeURIComponent(id)+'/whatsapp',signal);
      if(signal.aborted)return;
      if(result?.item?.id!==id||typeof result.message!=='string')throw Error('Message indisponible.');
      preview.textContent=result.message;preview.hidden=false;
    }catch{
      if(!signal.aborted)feedback.textContent='Message indisponible.';
    }
  }
  main.addEventListener('input',event=>{
    if(event.target.id!=='list-search')return;
    search=event.target.value;
    const rows=filtered();
    main.querySelector('#match-count').textContent=countLabel(rows);
    renderBusinessRows(rows);
  });
  main.addEventListener('click',event=>{
    if(event.target.closest('[data-unsold-message]')){void prepareMessage();return;}
    const row=event.target.closest('[data-b4-open]');
    if(row){
      const entry=filtered()?.[Number(row.dataset.b4Open)];
      if(!entry)return;
      if(tab==='Invendus'&&validId(entry.id)){void openUnsold(entry.id);return;}
      const detail=window.V43StockView({tab,esc,detailTitle:entry.cells[0],detail:entry.detail});
      main.innerHTML='<button class="link" data-stock-back>Retour au stock</button>'+detail.detail();
      main.querySelector('[data-stock-back]').focus();
      return;
    }
    if(event.target.closest('[data-stock-back]')){if(tab==='Invendus'){delete main.dataset.unsoldId;exactMarket=null;void draw();return;}renderList();main.querySelector('#list-search')?.focus();return;}
    const next=event.target.closest('[data-stock-tab]')?.dataset.stockTab;
    if(!['Disponible','Invendus'].includes(next)||next===tab)return;
    tab=next;search='';
    draw();
  });
  window.addEventListener('message',event=>{
    const next=event.data?.market;
    if(event.source!==window.parent||event.origin!==location.origin||event.data?.type!=='km-v43-stock-market')return;
    if((next!=='ALL'&&!codes.includes(next))||(market===next&&pending))return;
    market=next;search='';
    draw();
  });
  if(window.parent===window){
    const params=typeof location!=='undefined'&&location.search?new URLSearchParams(location.search):null;
    if(params?.get('recette')==='G12'){
      const code=params.get('market'),id=params.get('unsold');
      if(!validId(id)||!codes.includes(code)||!(central||caps.markets.some(m=>m.market_code===code&&m.capabilities?.includes('operations.read')))){main.textContent='Dossier indisponible.';return;}
      exactMarket=code;market=code;tab='Invendus';await openUnsold(id);return;
    }
    await draw();
  }
  else window.parent.postMessage({type:'km-v43-stock-ready'},location.origin);
})();
