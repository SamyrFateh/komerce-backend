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
    if(view.mode==='central')return action==='READY'||action==='PAID'&&['READY','REQUESTED'].includes(row?.status);
    const caps=view.data.actor_capabilities||[];
    return action==='RECEIVED'&&row?.status==='PAID'&&caps.includes('settlement.receive');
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
    const sum=(amount,currency)=>Number(amount).toLocaleString('fr-FR',{maximumFractionDigits:2})+' '+currency;
    const when=v=>v?new Date(v).toLocaleDateString('fr-FR'):null;
    const STATE={READY:'À payer',REQUESTED:'À payer · le marché l’a réclamé',PAID:'Payé · à confirmer par le marché',RECEIVED:'Reçu'};
    const GESTURE={READY:'somme due',REQUESTED:'demande de règlement',PAID:'paiement',RECEIVED:'réception'};
    /** Trois étapes : dû, payé, reçu. Une carte par geste attendu ; le reste se lit en une ligne. */
    function draw(message=''){
      if(!current())return;host.replaceChildren();
      host.appendChild(make('h2','Règlements du marché · '+state.market));
      const note=make('p',message,'v4-status');note.setAttribute('role','status');host.appendChild(note);
      if(blocked||!view)return;
      const card=(title,text)=>{const c=make('section',null,'kmc-cash-gesture');c.appendChild(make('h3',title));if(text)c.appendChild(make('p',text,'muted'));host.appendChild(c);return c;};
      if(targetSettlement&&op){host.appendChild(make('p','Un geste précédent attend encore sa confirmation. Terminez-le dans la page Argent.','muted'));return;}
      if(op){
        const known=op.id&&view.data.settlements.find(r=>r.id===op.id),amount=op.body.amount||known?.amount;
        const c=card('Un geste attend sa confirmation','La connexion a coupé pendant l’enregistrement : '+GESTURE[op.action]+(amount?' de '+sum(amount,op.currency):'')+'. Reprendre ne compte jamais deux fois.');
        c.appendChild(button(op.receiptId?'Vérifier l’enregistrement':'Reprendre ce geste',()=>submit()));
        if(!op.receiptId&&view.data.assignment_id===op.assignment&&view.mode===op.mode){
          const displayed=JSON.stringify(op),b=button('Abandonner ce geste',()=>closePending(displayed));
          b.className='is-secondary';c.appendChild(b);
        }
        return;
      }
      const rows=targetSettlement?view.data.settlements.filter(row=>row.id===targetSettlement):view.data.settlements;
      if(targetSettlement&&!rows.length){host.appendChild(make('p','Dossier indisponible dans la lecture autorisée.','muted'));return;}
      const why=row=>[row.source_reference,when(row.period_start)&&when(row.period_end)?'du '+when(row.period_start)+' au '+when(row.period_end):null].filter(Boolean).join(' · ');
      const lines=[];
      for(const row of rows){
        const pay=canAct(view,'PAID',row),receive=canAct(view,'RECEIVED',row);
        if(!pay&&!receive){lines.push(row);continue;}
        const c=card((pay?'À payer : ':'Payé par la Finance : ')+sum(row.amount,row.currency),[why(row),receive?'Paiement '+row.payment_reference:null].filter(Boolean).join(' · '));
        if(targetSettlement)c.setAttribute('data-recipe-settlement',row.id);
        const f=field(c,pay?'N° du virement ou de la transaction':'Remarque (facultatif)');
        c.appendChild(pay?button('J’ai payé '+sum(row.amount,row.currency),()=>start('PAID',row,{payment_reference:f.value.trim()}))
          :button('J’ai reçu '+sum(row.amount,row.currency),()=>start('RECEIVED',row,{receipt_note:f.value.trim()||null})));
      }
      if(!targetSettlement&&canAct(view,'READY')){
        const form=card('Noter une somme due au marché'),amount=field(form,'Somme ('+view.data.market.currency+')'),reference=field(form,'Pour quoi (facultatif)'),from=field(form,'Du (facultatif)','date'),to=field(form,'Au (facultatif)','date');
        form.appendChild(button('Noter cette somme',()=>start('READY',null,{amount:amount.value.replace(/[\s\u202f\u00a0]/g,'').replace(',','.'),source_reference:reference.value.trim()||null,period_start:from.value||null,period_end:to.value||null,attestation_note:null})));
      }
      if(!rows.length)host.appendChild(make('p','Aucun règlement pour ce marché.','muted'));
      for(const row of lines){
        const line=make('p',sum(row.amount,row.currency)+' · '+STATE[row.status]+(why(row)?' · '+why(row):'')+(row.payment_reference?' · paiement '+row.payment_reference:''),'panel');
        if(targetSettlement)line.setAttribute('data-recipe-settlement',row.id);host.appendChild(line);
      }
    }
    async function start(action,row,body){
      if(op){draw('Terminez d’abord le geste précédent.');return;}
      if(targetSettlement&&row?.id!==targetSettlement)return;
      if(!bodyValid(action,body)){draw(action==='PAID'?'Indiquez le numéro du virement ou de la transaction.':action==='READY'?'Indiquez une somme et, s’il y en a, des dates dans l’ordre.':'Remarque trop longue.');return;}
      const before=view;
      view=await read();
      const actual=row&&view.data.settlements.find(r=>r.id===row.id);
      if(before.mode!==view.mode||before.data.assignment_id!==view.data.assignment_id||before.data.market.currency!==view.data.market.currency||!canAct(view,action,actual)){draw('Ce règlement vient de changer. Relisez-le avant de continuer.');return;}
      const next={actor,market:state.market,mode:view.mode,assignment:view.data.assignment_id,currency:view.data.market.currency,action,id:row?.id||null,key:uuid(),body,receiptId:null};
      if(!validOperation(next,actor,state.market))throw Error('Opération invalide.');
      save(next);
      await submit();
    }
    async function closePending(displayed){
      if(!op||op.receiptId||JSON.stringify(op)!==displayed){draw('Ce geste vient de changer. Relisez-le.');return;}
      try{
        view=await read();
        if(view.mode!==op.mode||view.data.assignment_id!==op.assignment||view.data.market.currency!==op.currency||
          (op.mode==='delegated'&&!view.data.actor_capabilities.includes(op.action==='REQUESTED'?'finance.act':'settlement.receive')))
          throw Error('Autorité ou affectation modifiée. Clôture interdite.');
        if(!confirm('Abandonner ce geste ? Vérifiez d’abord que l’argent n’est pas déjà parti : un virement fait à la banque n’est pas annulé ici.'))return;
        const terminal=await request(listUrl(op.mode,op.market)+'/operations/'+op.action+'/'+encodeURIComponent(op.key)+'/close',
          {...op,body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',currency:op.currency,settlement_id:op.id,content:op.body}});
        if(!terminalMatches(terminal,op))throw Error('Accusé terminal incohérent.');
        view=await read();
        if(!current()||view.mode!==op.mode||JSON.stringify(loadPending())!==JSON.stringify(op))throw Error('Contexte modifié.');
        clear();draw('Geste abandonné : rien n’a été enregistré.');
      }catch(e){draw(e.message+' · Opération conservée.');}
    }
    async function submit(){
      if(!op)return;
      draw('Enregistrement…');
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
        const done=op.action;clear();draw({READY:'Somme due notée.',REQUESTED:'Règlement demandé.',PAID:'Paiement enregistré. Le marché doit confirmer la réception.',RECEIVED:'Réception enregistrée. Règlement terminé.'}[done]);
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
