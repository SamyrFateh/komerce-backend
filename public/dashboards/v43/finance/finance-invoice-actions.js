/** #5412 F4 — actes facture Hub : uniquement les preuves et writers canoniques.
 * Aucun calcul de montant, aucun changement de période implicite, aucun paiement externe.
 */
(function(root){
  'use strict';
  const base='/api/admin/market-settlements/markets/';
  const eligible=s=>s?.market!=='ALL' && (s?.role==='admin'||(s?.role==='finance'&&s.caps?.financePosting===true))&&s.scopes?.includes(s.market);
  const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
  const period=(from,to)=>date(from)&&date(to)&&from<to;
  const bounds=now=>{const y=now.getUTCFullYear(),m=now.getUTCMonth();return {from:new Date(Date.UTC(y,m,1)).toISOString().slice(0,10),to:new Date(Date.UTC(y,m+1,1)).toISOString().slice(0,10)};};
  const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
  const nonempty=v=>typeof v==='string'&&v.length>0;
  const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
  const amount=v=>typeof v==='string'&&/^\d{1,22}(?:\.\d{1,2})?$/.test(v);
  const isoDay=v=>typeof v==='string'?v.slice(0,10):'';
  function invoiceMatches(i,p){return i&&nonempty(i.id)&&isoDay(i.period_from)===p.from&&isoDay(i.period_to)===p.to&&amount(i.amount_kmf)&&['ISSUED','PAID'].includes(i.status)&&digest(i.evidence_hash);}
  function previewValid(v,p){return v&&typeof v.can_issue==='boolean'&&(v.invoice?invoiceMatches(v.invoice,p)&&v.can_issue===false:v.can_issue?digest(v.evidence_hash)&&amount(v.statement?.total_kmf):true);}
  /** Monnaie du marché (projection serveur) ; le fait enregistré reste le montant KMF exact. */
  const sum=(local,kmf)=>{if(!local)return kmf+' KMF';const v=local.amounts?.[String(kmf)]??(local.kmf_per_unit>0&&Number.isFinite(Number(kmf))?Math.round(Number(kmf)/local.kmf_per_unit):'—');return v+' '+local.currency;};
  function receiptMatches(i,op){
    if(!invoiceMatches(i,op.period))return false;
    if(op.kind==='issue')return i.issued_by===op.actor&&i.evidence_hash===op.body.evidence_hash&&i.amount_kmf===op.amount;
    return i.paid_by===op.actor&&i.id===op.id&&i.status==='PAID'&&i.payment_reference===op.body.reference&&i.amount_kmf===op.body.amount_kmf;
  }
  function validOperation(op,actor,market){
    if(!op||op.actor!==actor||op.market!==market||!period(op.period?.from,op.period?.to)||!op.body)return false;
    const keys=Object.keys(op.body).sort().join(',');
    const valid=op.kind==='issue'?keys==='evidence_hash,from,to'&&op.body.from===op.period.from&&op.body.to===op.period.to&&digest(op.body.evidence_hash)&&amount(op.amount):
      op.kind==='payment'&&keys==='amount_kmf,reference'&&uuid(op.id)&&amount(op.body.amount_kmf)&&typeof op.body.reference==='string'&&op.body.reference.trim()===op.body.reference&&op.body.reference.length>=3&&op.body.reference.length<=200;
    return valid&&(op.operationKey===undefined||uuid(op.operationKey))&&(op.receipt===null||uuid(op.receipt?.id)&&receiptMatches(op.receipt,op));
  }
  function terminalMatches(t,op){
    const q=t?.request,b=op.body;
    return t?.status==='CLOSED_NOT_EXECUTED'&&t.operation_key===op.operationKey&&t.actor_id===op.actor&&t.market===op.market&&uuid(t.market_id)&&t.kind===op.kind&&Number.isFinite(Date.parse(t.closed_at))&&q&&
      (op.kind==='issue'?Object.keys(q).sort().join(',')==='evidence_hash,from,to'&&q.from===b.from&&q.to===b.to&&q.evidence_hash===b.evidence_hash:
        Object.keys(q).sort().join(',')==='amount_kmf,invoice_id,reference'&&q.invoice_id===op.id&&q.amount_kmf===b.amount_kmf&&q.reference===b.reference);
  }
  async function mount({root:host,document:doc,fetch:fetchFn,state,confirm,storage,locks,uuidFactory=()=>root.crypto.randomUUID(),onBusyChange=()=>{},now=new Date()}){
    if(!eligible(state))throw Error('Actes de refacturation non autorisés');
    const endpoint=base+encodeURIComponent(state.market)+'/hub-invoices';
    const identity={};host.__hubInvoiceIdentity=identity;
    const current=()=>host.__hubInvoiceIdentity===identity&&host.isConnected!==false;
    let p=bounds(now),review=null,pending=false,operation=null,receipt=null,actor=null,key=null,blocked=false;
    let local=null;
    const make=(tag,cls,label)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(label!=null)n.textContent=String(label);return n;};
    const request=async(url,body)=>{
      const r=await fetchFn(url,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json','X-Finance-Actor':actor,...(operation?.operationKey?{'Idempotency-Key':operation.operationKey}:{})}:{})},...(body?{body:JSON.stringify(body)}:{})});
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw Object.assign(Error(data?.error||'HTTP '+r.status),{status:r.status});
      return data;
    };
    async function authorize(){
      const me=await request('/api/auth/me'),caps=await request('/api/market-delegation/session/capabilities');
      const scopes=caps?.role==='finance'?caps.financeMarkets:caps?.markets?.map(m=>m.market_code);
      if(!current()||!uuid(me?.id)||me.role!==state.role||caps?.role!==me.role||!eligible({...state,role:me.role,caps,scopes})||(actor&&actor!==me.id))throw Error('Autorité de facturation modifiée.');
      actor=me.id;key='komerce:v43:hub-invoice:'+actor+':'+state.market;
    }
    function load(){
      const raw=storage.getItem(key);if(raw===null)return null;
      const op=JSON.parse(raw);if(!validOperation(op,actor,state.market))throw Error('Preuve locale facture invalide.');return op;
    }
    function restore(op){operation=op;receipt=op?.receipt||null;if(op)p=op.period;}
    function save(op){if(!validOperation(op,actor,state.market))throw Error('Facture invalide.');storage.setItem(key,JSON.stringify(op));restore(op);}
    const locked=()=>pending||!!operation||blocked;
    const run=async fn=>{
      if(pending||blocked||!current())return;pending=true;onBusyChange(true);
      try{await locks.request(key,{mode:'exclusive'},async()=>{
        if(!current())return;
        const saved=load();
        if(JSON.stringify(saved)!==JSON.stringify(operation)){restore(saved);review=null;draw('Opération modifiée dans un autre onglet.');return;}
        await authorize();await fn();
      });}catch(e){blocked=true;draw(e.message+' · Aucune nouvelle écriture.');}
      finally{pending=false;onBusyChange(false);}
    };
    function button(label,fn,disabled=false){const b=make('button','primary',label);b.type='button';b.disabled=disabled;b.addEventListener('click',()=>{if(b.isConnected!==false&&!b.disabled)return run(fn);});return b;}
    function field(parent,label,type,value){const l=make('label','',label),n=make('input');n.type=type;n.value=value||'';l.appendChild(n);parent.appendChild(l);return n;}
    function draw(message=''){
      if(!current())return;
      host.replaceChildren();
      host.appendChild(make('h2','','Refacturation Hub · '+state.market));
      host.appendChild(make('p','muted','Le relevé et les montants proviennent du serveur. L’émission fige le relevé ; le règlement constate un paiement déjà reçu.'));
      const note=make('p','v4-status',message);note.setAttribute('role','status');host.appendChild(note);
      const filter=make('div','v4-form'),from=field(filter,'Du','date',p.from),to=field(filter,'Au (exclu)','date',p.to);
      from.disabled=to.disabled=!!operation||blocked;
      filter.appendChild(button('Lire le relevé',async()=>{
        if(operation)return;
        if(!period(from.value,to.value)){draw('Période invalide.');return;}
        p=Object.freeze({from:from.value,to:to.value});review=null;await read();
      },!!operation||blocked));host.appendChild(filter);
      if(blocked)return;
      if(review){
        const i=review.invoice,s=review.statement;local=review.local_currency_projection||local;
        const table=make('div','panel');
        if(i){
          table.appendChild(make('p','','Facture '+i.id+' · '+i.status+' · '+sum(local,i.amount_kmf)));
          table.appendChild(make('p','muted','Référence de règlement : '+(i.payment_reference||'—')));
          if(i.balance?.hub_receivable_kmf!=null)table.appendChild(make('p','','Reste dû : '+sum(local,i.balance.hub_receivable_kmf)));
          if(review.adjustment_required===true)table.appendChild(make('p','muted','Régularisation à examiner · '+(review.adjustment?.status||'Non disponible')+' · '+(review.adjustment?.delta_kmf==null?'Non disponible':sum(local,review.adjustment.delta_kmf))+'. Facture initiale inchangée.'));
          if(i.status==='ISSUED'&&!operation){
            const form=make('div','v4-form'),ref=field(form,'Référence du paiement reçu','text','');
            form.appendChild(button('Consigner le règlement',async()=>{
              if(operation)return;
              const reference=ref.value.trim();
              if(reference.length<3||reference.length>200){draw('Référence de règlement invalide.');return;}
              if(!confirm('Consigner le paiement déjà reçu de '+sum(local,i.amount_kmf)+' pour cette facture ?'))return;
              save({kind:'payment',operationKey:uuidFactory(),actor,market:state.market,id:i.id,period:{...p},body:{amount_kmf:i.amount_kmf,reference},receipt:null});
              await submit();
            }));table.appendChild(form);
          }
        }else{
          table.appendChild(make('p','','Total du relevé : '+(s?.total_kmf==null?'Non disponible':sum(local,s.total_kmf))));
          table.appendChild(make('p','muted','Couverture : '+({NO_CROSS_PERIOD_ATTRIBUTIONS:'complète, aucun coût à cheval sur deux périodes',CROSS_PERIOD_RECONCILIATION_REQUIRED:'à rapprocher : des coûts débordent sur une autre période',POOL_RECONCILIATION_REQUIRED:'à rapprocher : une mise en commun n’est pas soldée',UNKNOWN:'non vérifiable'}[s?.coverage?.status]||'Non disponible')));
          for(const c of ['EUR','XAF'])if(s?.informational_totals?.[c]?.amount!=null)table.appendChild(make('p','muted','Équivalent informatif '+c+' : '+s.informational_totals[c].amount));
          if(review.overlapping_invoice_id)table.appendChild(make('p','muted','Période chevauchante : '+review.overlapping_invoice_id));
          if(review.can_issue===true&&!operation){
            table.appendChild(button('Émettre la facture',async()=>{
              if(operation||!confirm('Émettre la facture sur le relevé vérifié de '+sum(local,s.total_kmf)+' ?'))return;
              save({kind:'issue',operationKey:uuidFactory(),actor,market:state.market,period:{...p},amount:s.total_kmf,body:{from:p.from,to:p.to,evidence_hash:review.evidence_hash},receipt:null});
              await submit();
            }));
          }else if(!operation)table.appendChild(make('p','muted','Émission non autorisée par le relevé serveur.'));
        }
        host.appendChild(table);
      }
      if(operation){
        const desc=operation.kind+' · '+operation.period.from+' → '+operation.period.to+' · '+sum(local,operation.amount||operation.body.amount_kmf)+' · '+(operation.body.reference||operation.body.evidence_hash);
        host.appendChild(make('p','muted','Opération conservée : '+desc));
        host.appendChild(make('p','muted',receipt?'Accusé exact reçu : '+receipt.id:'Opération non confirmée. Seule la reprise de la même opération est proposée.'));
        host.appendChild(button(receipt?'Relire la facture':'Confirmer la même opération',async()=>{if(receipt)await finish();else if(confirm('Reprendre exactement cette opération ? '+desc))await submit();}));
        if(!receipt&&operation.operationKey){
          host.appendChild(make('p','muted','Clôture de la clé uniquement après rapprochement. Elle n’annule ni facture, ni dette, ni paiement externe.'));
          host.appendChild(button('Clôturer la clé sans écriture',async()=>{if(confirm('Clôturer définitivement cette clé ? Je confirme avoir rapproché le dossier et les faits bancaires. Aucun paiement externe n’est annulé.'))await closePending();}));
        }
      }
    }
    async function read(){
      try{
        const data=await request(endpoint+'?from='+encodeURIComponent(p.from)+'&to='+encodeURIComponent(p.to));
        if(!previewValid(data,p))throw Error('Relevé non exploitable');
        review=data;draw();
      }catch(e){review=null;draw(e.message);}
    }
    async function finish(){
      try{
        const data=await request(endpoint+'?from='+encodeURIComponent(operation.period.from)+'&to='+encodeURIComponent(operation.period.to));
        if(!previewValid(data,operation.period)||!receiptMatches(data.invoice,operation)||data.invoice.id!==receipt.id)throw Error('Facture exacte non retrouvée');
        if(!current()||JSON.stringify(load())!==JSON.stringify(operation))throw Error('Preuve locale modifiée.');
        await authorize();storage.removeItem(key);review=data;const id=receipt.id;restore(null);draw('Facture confirmée · '+id);
      }catch(e){draw('Accusé reçu ; relecture non confirmée. '+e.message);}
    }
    async function closePending(){
      const op=operation;
      if(!op?.operationKey||op.receipt)return;
      try{
        const content=op.kind==='issue'?op.body:{...op.body,invoice_id:op.id};
        const data=await request(endpoint+'/operations/'+op.kind+'/close',{acknowledgement:'EXTERNAL_ACTION_RECONCILED',content});
        if(!terminalMatches(data?.terminal,op))throw Error('Accusé terminal facture incohérent.');
        const observed=await request(endpoint+'?from='+encodeURIComponent(op.period.from)+'&to='+encodeURIComponent(op.period.to));
        if(!previewValid(observed,op.period))throw Error('Relecture du relevé indisponible.');
        await authorize();
        if(!current()||JSON.stringify(load())!==JSON.stringify(op))throw Error('Preuve locale modifiée.');
        storage.removeItem(key);restore(null);review=observed;draw('Clé clôturée sans écriture · '+op.operationKey+'. Relire le dossier avant nouvelle décision.');
      }catch(e){draw(e.message+' · Opération conservée.');}
    }
    async function submit(){
      draw('Opération en cours…');
      try{
        const url=operation.kind==='issue'?endpoint:endpoint+'/'+encodeURIComponent(operation.id)+'/payment';
        const data=await request(url,operation.body);
        if(!uuid(data?.invoice?.id)||!receiptMatches(data.invoice,operation))throw Error('Accusé incohérent');
        save({...operation,receipt:data.invoice});await finish();
      }catch(e){draw(e.message+' · Reprendre strictement la même opération.');}
    }
    try{
      if(!storage||!locks?.request)throw Error('Reprise persistante indisponible.');
      await authorize();restore(load());
      if(operation)draw();else await run(read);
    }catch(e){blocked=true;draw(e.message);}
    return {locked};
  }
  const api={mount,eligible,period,receiptMatches,previewValid,terminalMatches};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V43FinanceInvoiceActions=api;
})(typeof window!=='undefined'?window:globalThis);
