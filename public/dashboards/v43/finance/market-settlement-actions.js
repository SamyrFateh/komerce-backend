/** F4 — règlements marché : gestes canoniques, reprise persistante bornée à l'acteur et au marché. */
(function(root){
  'use strict';
  const stages=['READY','REQUESTED','PAID','RECEIVED'];
  const id=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
  const decimal=v=>typeof v==='string'&&/^\d{1,18}(?:\.\d{1,6})?$/.test(v)&&/[1-9]/.test(v);
  const money=v=>String(v).replace(/^0+(?=\d)/,'').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
  const day=v=>v==null?null:String(v).slice(0,10);
  const validDay=v=>v==null||typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const optionalText=(v,max)=>v===null||typeof v==='string'&&v.length<=max;
  function mode(caps,market){
    if(!caps?.destinations?.includes('cash')||market==='ALL')return null;
    if(caps.role==='admin'&&caps.markets?.some(m=>m.market_code===market))return 'central';
    if(caps.role==='finance'&&caps.financePosting===true&&caps.financeMarkets?.includes(market))return 'central';
    if(['market_operator','finance'].includes(caps.role)&&caps.markets?.some(m=>m.market_code===market&&m.capabilities?.includes('finance.read')))return 'delegated';
    return null;
  }
  const eligible=s=>!!mode(s?.caps,s?.market);
  function listUrl(m,market){return (m==='central'?'/api/admin/market-settlements/markets/':'/api/market-delegation/markets/')+encodeURIComponent(market)+'/settlements';}
  function actionUrl(op){
    const base=listUrl(op.mode,op.market);
    if(op.action==='READY')return base+'/ready';
    if(op.action==='PAID')return '/api/admin/market-settlements/settlements/'+encodeURIComponent(op.id)+'/paid';
    return base+'/'+encodeURIComponent(op.id)+(op.action==='REQUESTED'?'/request':'/receive');
  }
  function bodyValid(action,b){
    if(!b||typeof b!=='object'||Array.isArray(b))return false;
    const keys=Object.keys(b).sort().join(',');
    if(action==='READY')return keys==='amount,attestation_note,period_end,period_start,source_reference'&&decimal(b.amount)&&validDay(b.period_start)&&validDay(b.period_end)&&(!b.period_start||!b.period_end||b.period_start<=b.period_end)&&optionalText(b.source_reference,200)&&optionalText(b.attestation_note,2000);
    if(action==='REQUESTED')return keys==='';
    if(action==='PAID')return keys==='payment_reference'&&typeof b.payment_reference==='string'&&b.payment_reference.length>0&&b.payment_reference.length<=200;
    return action==='RECEIVED'&&keys==='receipt_note'&&optionalText(b.receipt_note,2000);
  }
  function validOperation(op,actor,market){
    return !!op&&op.actor===actor&&op.market===market&&id(op.assignment)&&id(op.key)&&['central','delegated'].includes(op.mode)&&typeof op.currency==='string'&&
      (op.mode==='central'?['READY','PAID']:['REQUESTED','RECEIVED']).includes(op.action)&&
      (op.action==='READY'?op.id===null:id(op.id))&&bodyValid(op.action,op.body)&&
      (op.receiptId==null||id(op.receiptId))&&(op.action==='READY'||op.receiptId==null||op.receiptId===op.id);
  }
  function receiptMatches(row,op){
    if(!row||!id(row.id)||row.assignment_id!==op.assignment||row.currency!==op.currency||stages.indexOf(row.status)<stages.indexOf(op.action)||stages.indexOf(op.action)<0)return false;
    if(op.id&&row.id!==op.id||op.receiptId&&row.id!==op.receiptId)return false;
    if(op.action==='READY')return row.attested_by===op.actor&&row.source==='CENTRAL_ATTESTATION'&&decimal(String(row.amount))&&money(row.amount)===money(op.body.amount)&&(row.source_reference||null)===op.body.source_reference&&day(row.period_start)===op.body.period_start&&day(row.period_end)===op.body.period_end&&(row.attestation_note||null)===op.body.attestation_note;
    if(op.action==='REQUESTED')return row.requested_by===op.actor&&!!row.requested_at;
    if(op.action==='PAID')return row.paid_by===op.actor&&row.payment_reference===op.body.payment_reference&&!!row.paid_at;
    return row.received_by===op.actor&&(row.receipt_note||null)===op.body.receipt_note&&!!row.received_at;
  }
  function proofMatches(data,op){
    const p=data?.proof,r=p?.settlement,q=p?.request;
    if(data?.market!==op.market||data.actor_id!==op.actor||p?.operation_key!==op.key||p.action!==op.action||
      !receiptMatches(r,op)||!id(r.market_id)||!q)return false;
    const expected=op.action==='READY'?{actor:op.actor,market:r.market_id,assignment:op.assignment,currency:op.currency,...op.body}:
      {action:op.action,actor:op.actor,settlement:op.id,market:r.market_id,assignment:op.assignment,content:op.body};
    const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
    return stable(q)===stable(expected);
  }
  function terminalMatches(data,op){
    const t=data?.terminal,q=t?.request;
    if(data?.market!==op.market||t?.status!=='CLOSED_NOT_EXECUTED'||t.operation_key!==op.key||
      t.actor_id!==op.actor||t.assignment_id!==op.assignment||!id(t.market_id)||t.action!==op.action||
      !q||!Number.isFinite(Date.parse(t.closed_at)))return false;
    const expected=op.action==='READY'?{actor:op.actor,market:t.market_id,assignment:op.assignment,currency:op.currency,...op.body}:
      {action:op.action,actor:op.actor,settlement:op.id,market:t.market_id,assignment:op.assignment,content:op.body};
    const stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
    return stable(q)===stable(expected);
  }
  function canAct(view,action,row){
    if(view.mode==='central')return action==='READY'||action==='PAID'&&row?.status==='REQUESTED';
    const caps=view.data.actor_capabilities||[];
    return action==='REQUESTED'&&row?.status==='READY'&&caps.includes('finance.act')||action==='RECEIVED'&&row?.status==='PAID'&&caps.includes('settlement.receive');
  }
  function validList(data,market,m){
    return data?.market?.code===market&&typeof data.market.currency==='string'&&id(data.assignment_id)&&Array.isArray(data.settlements)&&
      (m==='central'||Array.isArray(data.actor_capabilities))&&data.settlements.every(r=>id(r.id)&&r.assignment_id===data.assignment_id&&r.currency===data.market.currency&&stages.includes(r.status)&&decimal(String(r.amount)))&&new Set(data.settlements.map(r=>r.id)).size===data.settlements.length;
  }
  async function mount({root:host,document:doc,fetch:fetchFn,state,storage,locks,uuid,confirm,onBusyChange=()=>{},targetSettlement=null}){
    if(targetSettlement!==null&&!id(targetSettlement))throw Error('Dossier indisponible.');
    if(!eligible(state))throw Error('Règlements non autorisés');
    let actor=null,view=null,op=null,busy=false,storeKey=null,blocked=false;
    const identity={};host.__settlementIdentity=identity;
    const current=()=>host.__settlementIdentity===identity&&host.isConnected!==false;
    const make=(tag,label,cls)=>{const n=doc.createElement(tag);if(label!=null)n.textContent=String(label);if(cls)n.className=cls;return n;};
    const request=async(url,pending)=>{
      const headers={Accept:'application/json'};
      if(pending)Object.assign(headers,{'Content-Type':'application/json','Idempotency-Key':pending.key,'X-Settlement-Context':pending.actor+':'+pending.assignment});
      const res=await fetchFn(url,{credentials:'same-origin',cache:'no-store',method:pending?'POST':'GET',headers,...(pending?{body:JSON.stringify(pending.body)}:{})});
      const data=await res.json().catch(()=>null);
      if(!res.ok)throw Object.assign(Error(data?.error||'HTTP '+res.status),{status:res.status});
      return data;
    };
    async function read(){
      const me=await request('/api/auth/me'),caps=await request('/api/market-delegation/session/capabilities');
      if(!id(me?.id)||me.role!==caps?.role||actor&&actor!==me.id)throw Error('Session modifiée.');
      const m=mode(caps,state.market);
      if(!m)throw Error('Marché ou habilitation indisponible.');
      const data=await request(listUrl(m,state.market));
      if(!validList(data,state.market,m))throw Error('Lecture des règlements incohérente.');
      actor=me.id;storeKey='komerce:v43:settlement:'+actor+':'+state.market;
      return {mode:m,data};
    }
    function loadPending(){
      const raw=storage.getItem(storeKey);
      if(raw===null)return null;
      const parsed=JSON.parse(raw);
      if(!validOperation(parsed,actor,state.market))throw Error('Preuve locale non exploitable. Aucune écriture autorisée.');
      return parsed;
    }
    function save(value){storage.setItem(storeKey,JSON.stringify(value));op=value;}
    function clear(){storage.removeItem(storeKey);op=null;}
    function button(label,fn,disabled=false){const b=make('button',label,'primary');b.type='button';b.disabled=disabled;b.addEventListener('click',()=>{if(!b.disabled&&b.isConnected!==false)return run(fn);});return b;}
    function field(parent,label,type='text'){const l=make('label',label),n=make('input');n.type=type;l.appendChild(n);parent.appendChild(l);return n;}
    async function run(fn){
      if(busy||blocked||!current())return;busy=true;onBusyChange(true);
      try{await locks.request(storeKey,{mode:'exclusive'},async()=>{if(!current())return;op=loadPending();await fn();});}
      catch(e){draw(e.message);}
      finally{busy=false;onBusyChange(false);}
    }
    function draw(message=''){
      if(!current())return;host.replaceChildren();
      host.appendChild(make('h2','Règlements marché · '+state.market));
      host.appendChild(make('p','Montants attestés par la Finance centrale. La consignation constate un paiement déjà réalisé ; elle ne déclenche aucun virement.','muted'));
      const note=make('p',message,'v4-status');note.setAttribute('role','status');host.appendChild(note);
      if(blocked||!view)return;
      if(targetSettlement&&op){host.appendChild(make('p','Une opération est déjà conservée. Revenez au poste Finance habituel pour la rapprocher avant toute nouvelle action.','muted'));return;}
      if(op){
        host.appendChild(make('p','Opération en attente : '+op.action+' · '+(op.id||op.body.amount+' '+op.currency),'muted'));
        host.appendChild(button(op.receiptId?'Relire le règlement':'Confirmer la même opération',()=>submit()));
        if(!op.receiptId&&view.data.assignment_id===op.assignment&&view.mode===op.mode){
          const displayed=JSON.stringify(op);
          host.appendChild(make('p','Clôture de la clé uniquement : si un fait existe, la clôture est refusée. Ce geste ne rembourse ni n’annule un paiement, une dette ou un transfert externe.','muted'));
          host.appendChild(button('Clôturer la clé sans écriture',()=>closePending(displayed)));
        }
        return;
      }
      host.appendChild(button('Actualiser',async()=>{view=await read();draw();}));
      if(!targetSettlement&&canAct(view,'READY')){
        const form=make('div',null,'v4-form'),amount=field(form,'Montant attesté ('+view.data.market.currency+')'),reference=field(form,'Référence source'),from=field(form,'Début de période','date'),to=field(form,'Fin de période','date'),noteField=field(form,'Note d’attestation');
        form.appendChild(button('Attester le montant',()=>start('READY',null,{amount:amount.value.trim(),source_reference:reference.value.trim()||null,period_start:from.value||null,period_end:to.value||null,attestation_note:noteField.value.trim()||null})));host.appendChild(form);
      }
      const rows=targetSettlement?view.data.settlements.filter(row=>row.id===targetSettlement):view.data.settlements;
      if(targetSettlement&&!rows.length){host.appendChild(make('p','Dossier indisponible dans la lecture autorisée.','muted'));return;}
      for(const row of rows){
        const panel=make('section',null,'panel');
        if(targetSettlement)panel.setAttribute('data-recipe-settlement',row.id);
        panel.appendChild(make('p',row.amount+' '+row.currency+' · '+row.status+' · '+row.id));
        panel.appendChild(make('p','Source : '+(row.source_reference||'—')+' · Paiement : '+(row.payment_reference||'—')+' · Réception : '+(row.receipt_note||'—'),'muted'));
        if(canAct(view,'REQUESTED',row))panel.appendChild(button('Demander le règlement',()=>start('REQUESTED',row,{})));
        if(canAct(view,'PAID',row)){const f=field(panel,'Référence du paiement réalisé');panel.appendChild(button('Consigner le paiement',()=>start('PAID',row,{payment_reference:f.value.trim()})));}
        if(canAct(view,'RECEIVED',row)){const f=field(panel,'Note de réception (facultative)');panel.appendChild(button('Confirmer la réception',()=>start('RECEIVED',row,{receipt_note:f.value.trim()||null})));}
        host.appendChild(panel);
      }
    }
    async function start(action,row,body){
      if(op){draw('Une opération antérieure doit être confirmée.');return;}
      if(targetSettlement&&row?.id!==targetSettlement)return;
      if(!bodyValid(action,body)){draw('Champs invalides.');return;}
      const before=view;
      view=await read();
      const actual=row&&view.data.settlements.find(r=>r.id===row.id);
      if(before.mode!==view.mode||before.data.assignment_id!==view.data.assignment_id||before.data.market.currency!==view.data.market.currency||!canAct(view,action,actual)){draw('Contexte ou état modifié.');return;}
      if(!confirm('Confirmer '+action+' · '+state.market+' ?'))return;
      const next={actor,market:state.market,mode:view.mode,assignment:view.data.assignment_id,currency:view.data.market.currency,action,id:row?.id||null,key:uuid(),body,receiptId:null};
      if(!validOperation(next,actor,state.market))throw Error('Opération invalide.');
      save(next);
      await submit();
    }
    async function closePending(displayed){
      if(!op||op.receiptId||JSON.stringify(op)!==displayed){draw('Opération modifiée. Relire le dossier.');return;}
      try{
        view=await read();
        if(view.mode!==op.mode||view.data.assignment_id!==op.assignment||view.data.market.currency!==op.currency||
          (op.mode==='delegated'&&!view.data.actor_capabilities.includes(op.action==='REQUESTED'?'finance.act':'settlement.receive')))
          throw Error('Autorité ou affectation modifiée. Clôture interdite.');
        if(!confirm('Clôturer définitivement cette clé de reprise ? Je confirme avoir rapproché les éventuels faits externes. Aucun paiement, dette ou transfert n’est annulé par ce geste. Ne pas répéter un paiement externe.'))return;
        const terminal=await request(listUrl(op.mode,op.market)+'/operations/'+op.action+'/'+encodeURIComponent(op.key)+'/close',
          {...op,body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',currency:op.currency,settlement_id:op.id,content:op.body}});
        if(!terminalMatches(terminal,op))throw Error('Accusé terminal incohérent.');
        view=await read();
        if(!current()||view.mode!==op.mode||JSON.stringify(loadPending())!==JSON.stringify(op))throw Error('Contexte modifié.');
        const key=op.key;clear();draw('Clé clôturée sans écriture de règlement · '+key+'. Vérifier le dossier avant toute nouvelle décision.');
      }catch(e){draw(e.message+' · Opération conservée.');}
    }
    async function submit(){
      if(!op)return;
      draw('Vérification en cours…');
      try{
        view=await read();
        if(view.mode!==op.mode)throw Error('Contexte modifié. Reprise interdite.');
        const sameAssignment=view.data.assignment_id===op.assignment&&view.data.market.currency===op.currency;
        if(op.mode==='delegated'&&!view.data.actor_capabilities.includes(op.action==='REQUESTED'?'finance.act':'settlement.receive'))throw Error('Habilitation retirée.');
        // A replaced assignment is read-only recovery, never a new POST.
        if(!op.receiptId&&sameAssignment){
          const result=await request(actionUrl(op),op);
          if(result?.success!==true||!receiptMatches(result.settlement,op))throw Error('Accusé non exploitable.');
          save({...op,receiptId:result.settlement.id});
        }
        const evidence=await request(listUrl(op.mode,op.market)+'/operations/'+op.action+'/'+encodeURIComponent(op.key));
        if(!proofMatches(evidence,op))throw Error('Preuve exacte du règlement non retrouvée.');
        if(!op.receiptId)save({...op,receiptId:evidence.proof.settlement.id});
        view=await read();
        if(view.mode!==op.mode||JSON.stringify(loadPending())!==JSON.stringify(op))throw Error('Contexte modifié.');
        const ref=op.receiptId;clear();draw('Règlement confirmé · '+ref);
      }catch(e){draw(e.message+' · Opération conservée, aucun nouveau geste.');}
    }
    try{
      if(!storage||!locks?.request||typeof uuid!=='function')throw Error('Reprise persistante indisponible sur ce navigateur.');
      view=await read();op=loadPending();draw();
    }catch(e){blocked=true;draw(e.message);}
    return {pending:()=>!!op};
  }
  const api={mode,eligible,validOperation,receiptMatches,proofMatches,terminalMatches,canAct,validList,actionUrl,mount};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V43MarketSettlementActions=api;
})(typeof window!=='undefined'?window:globalThis);
