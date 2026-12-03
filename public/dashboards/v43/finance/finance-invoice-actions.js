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
  const amount=v=>typeof v==='string'&&/^\d{1,22}(?:\.\d{1,2})?$/.test(v);
  const isoDay=v=>typeof v==='string'?v.slice(0,10):'';
  function invoiceMatches(i,p){return i&&nonempty(i.id)&&isoDay(i.period_from)===p.from&&isoDay(i.period_to)===p.to&&amount(i.amount_kmf)&&['ISSUED','PAID'].includes(i.status)&&digest(i.evidence_hash);}
  function previewValid(v,p){return v&&typeof v.can_issue==='boolean'&&(v.invoice?invoiceMatches(v.invoice,p)&&v.can_issue===false:v.can_issue?digest(v.evidence_hash)&&amount(v.statement?.total_kmf):true);}
  function receiptMatches(i,op){
    if(!invoiceMatches(i,op.period))return false;
    if(op.kind==='issue')return i.evidence_hash===op.body.evidence_hash&&i.amount_kmf===op.amount;
    return i.id===op.id&&i.status==='PAID'&&i.payment_reference===op.body.reference&&i.amount_kmf===op.body.amount_kmf;
  }
  async function mount({root:host,document:doc,fetch:fetchFn,state,confirm,onBusyChange=()=>{},now=new Date()}){
    if(!eligible(state))throw Error('Actes de refacturation non autorisés');
    const endpoint=base+encodeURIComponent(state.market)+'/hub-invoices';
    const identity={};host.__hubInvoiceIdentity=identity;
    const current=()=>host.__hubInvoiceIdentity===identity&&host.isConnected!==false;
    let p=bounds(now),review=null,pending=false,operation=null,receipt=null;
    const make=(tag,cls,label)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(label!=null)n.textContent=String(label);return n;};
    const request=async(url,body)=>{
      const r=await fetchFn(url,{method:body?'POST':'GET',credentials:'same-origin',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
      const data=await r.json().catch(()=>null);
      if(!r.ok)throw Object.assign(Error(data?.error||'HTTP '+r.status),{status:r.status});
      return data;
    };
    const locked=()=>pending||!!operation;
    const run=async fn=>{if(pending||!current())return;pending=true;onBusyChange(true);try{await fn();}finally{pending=false;onBusyChange(!!operation);}};
    function button(label,fn,disabled=false){const b=make('button','primary',label);b.type='button';b.disabled=disabled;b.addEventListener('click',()=>{if(b.isConnected!==false&&!b.disabled)return run(fn);});return b;}
    function field(parent,label,type,value){const l=make('label','',label),n=make('input');n.type=type;n.value=value||'';l.appendChild(n);parent.appendChild(l);return n;}
    function draw(message=''){
      if(!current())return;
      host.replaceChildren();
      host.appendChild(make('h2','','Refacturation Hub · '+state.market));
      host.appendChild(make('p','muted','Le relevé et les montants proviennent du serveur. L’émission fige le relevé ; le règlement constate un paiement déjà reçu.'));
      const note=make('p','v4-status',message);note.setAttribute('role','status');host.appendChild(note);
      const filter=make('div','v4-form'),from=field(filter,'Du','date',p.from),to=field(filter,'Au (exclu)','date',p.to);
      from.disabled=to.disabled=!!operation;
      filter.appendChild(button('Lire le relevé',async()=>{
        if(operation)return;
        if(!period(from.value,to.value)){draw('Période invalide.');return;}
        p=Object.freeze({from:from.value,to:to.value});review=null;await read();
      },!!operation));host.appendChild(filter);
      if(review){
        const i=review.invoice,s=review.statement;
        const table=make('div','panel');
        if(i){
          table.appendChild(make('p','','Facture '+i.id+' · '+i.status+' · '+i.amount_kmf+' KMF'));
          table.appendChild(make('p','muted','Référence de règlement : '+(i.payment_reference||'—')));
          if(i.balance?.hub_receivable_kmf!=null)table.appendChild(make('p','','Reste dû : '+i.balance.hub_receivable_kmf+' KMF'));
          if(review.adjustment_required===true)table.appendChild(make('p','muted','Régularisation à examiner · '+(review.adjustment?.status||'Non projeté')+' · '+(review.adjustment?.delta_kmf??'Non projeté')+' KMF. Facture initiale inchangée.'));
          if(i.status==='ISSUED'&&!operation){
            const form=make('div','v4-form'),ref=field(form,'Référence du paiement reçu','text','');
            form.appendChild(button('Consigner le règlement',async()=>{
              if(operation)return;
              const reference=ref.value.trim();
              if(reference.length<3||reference.length>200){draw('Référence de règlement invalide.');return;}
              if(!confirm('Consigner le paiement déjà reçu de '+i.amount_kmf+' KMF pour cette facture ?'))return;
              operation=Object.freeze({kind:'payment',id:i.id,period:Object.freeze({...p}),url:endpoint+'/'+encodeURIComponent(i.id)+'/payment',body:Object.freeze({amount_kmf:i.amount_kmf,reference})});
              await submit();
            }));table.appendChild(form);
          }
        }else{
          table.appendChild(make('p','','Total du relevé : '+(s?.total_kmf??'Non projeté')+' KMF'));
          table.appendChild(make('p','muted','Couverture : '+(s?.coverage?.status||'Non projeté')));
          for(const c of ['EUR','XAF'])if(s?.informational_totals?.[c]?.amount!=null)table.appendChild(make('p','muted','Équivalent informatif '+c+' : '+s.informational_totals[c].amount));
          if(review.overlapping_invoice_id)table.appendChild(make('p','muted','Période chevauchante : '+review.overlapping_invoice_id));
          if(review.can_issue===true&&!operation){
            table.appendChild(button('Émettre la facture',async()=>{
              if(operation||!confirm('Émettre la facture sur le relevé vérifié de '+s.total_kmf+' KMF ?'))return;
              operation=Object.freeze({kind:'issue',period:Object.freeze({...p}),url:endpoint,amount:s.total_kmf,body:Object.freeze({from:p.from,to:p.to,evidence_hash:review.evidence_hash})});
              await submit();
            }));
          }else if(!operation)table.appendChild(make('p','muted','Émission non autorisée par le relevé serveur.'));
        }
        host.appendChild(table);
      }
      if(operation){
        host.appendChild(make('p','muted',receipt?'Accusé exact reçu : '+receipt.id:'Opération non confirmée. Seule la reprise de la même opération est proposée.'));
        host.appendChild(button(receipt?'Relire la facture':'Confirmer la même opération',async()=>{if(receipt)await finish();else await submit(true);}));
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
        review=data;const id=receipt.id;operation=null;receipt=null;draw('Facture confirmée · '+id);
      }catch(e){draw('Accusé reçu ; relecture non confirmée. '+e.message);}
    }
    async function submit(replay=false){
      draw('Opération en cours…');
      try{
        const data=await request(operation.url,operation.body);
        if(!receiptMatches(data?.invoice,operation))throw Error('Accusé incohérent');
        receipt=data.invoice;await finish();
      }catch(e){
        // Après une réponse incertaine, seul le writer idempotent exact
        // peut confirmer. Même un conflit ultérieur ne libère pas la saisie.
        if(!replay&&Number.isInteger(e.status)&&e.status>=400&&e.status<500&&e.status!==408){
          operation=null;receipt=null;review=null;draw(e.message+' · Relire le relevé avant une nouvelle opération.');
        }else draw(e.message+' · Reprendre strictement la même opération.');
      }
    }
    await run(read);
    return {locked};
  }
  const api={mount,eligible,period,receiptMatches,previewValid};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V43FinanceInvoiceActions=api;
})(typeof window!=='undefined'?window:globalThis);
