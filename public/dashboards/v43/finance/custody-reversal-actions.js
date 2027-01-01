/** V43 : contre-écritures de garde, mêmes writers et preuves centrales. */
(function(root){
  'use strict';
  const id=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
  const decimal=v=>typeof v==='string'&&/^\d{1,12}(?:\.\d{1,2})?$/.test(v)&&Number(v)>0&&Number(v)<1e12;
  const money=v=>decimal(String(v))?Number(v).toFixed(2):null;
  const kinds=['RECEIVED','CONTROL','LOSS'], operationKinds=[...kinds,'DECLARE_LOSS'];
  const eligible=s=>s?.role==='admin'&&s.caps?.role==='admin'&&s.caps.destinations?.includes('cash')&&/^[A-Z]{2}$/.test(s.market)&&s.scopes?.includes(s.market);
  const base=market=>'/api/admin/workspaces/accounting/market/'+encodeURIComponent(market);
  const route=op=>op.kind==='DECLARE_LOSS'?base(op.market)+'/custody/losses':base(op.market)+'/custody/'+(op.kind==='LOSS'?'losses/'+encodeURIComponent(op.target):encodeURIComponent(op.depositRef))+'/reversal';
  const action=op=>op.kind==='DECLARE_LOSS'?'decide_custody_loss':op.kind==='LOSS'?'reverse_custody_loss':'reverse_custody_receipt';
  const body=op=>({...(op.kind==='DECLARE_LOSS'?{holder_id:op.target}:op.kind==='LOSS'?{}:{receipt_id:op.target}),amount_kmf:op.amount,reason:op.reason});
  const terminalRequest=op=>({type:op.kind==='DECLARE_LOSS'?'loss':op.kind==='LOSS'?'reverse_loss':'reversal',target:op.kind==='DECLARE_LOSS'?null:op.kind==='LOSS'?op.target:op.depositRef,content:body(op)});
  function terminalMatches(response,op){
    const t=response?.terminal,stable=x=>JSON.stringify(x,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
    return response?.market===op.market&&t?.status==='CLOSED_NOT_EXECUTED'&&t.actor_id===op.actor&&id(t.market_id)&&t.operation_key===op.key&&
      Number.isFinite(Date.parse(t.closed_at))&&stable(t.request)===stable(terminalRequest(op));
  }
  function targetValid(t){
    return !!t&&id(t.target_id)&&kinds.includes(t.kind)&&
      (t.kind==='LOSS'?id(t.holder_id):typeof t.deposit_ref==='string'&&t.deposit_ref.length>0)&&
      money(t.amount_kmf)!==null&&money(t.remaining_kmf)!==null&&Number(t.remaining_kmf)<=Number(t.amount_kmf);
  }
  function validOperation(op,actor,market){
    return !!op&&op.actor===actor&&op.market===market&&id(op.key)&&id(op.target)&&operationKinds.includes(op.kind)&&
      (['LOSS','DECLARE_LOSS'].includes(op.kind)?op.depositRef===null:typeof op.depositRef==='string'&&op.depositRef.length>0)&&
      typeof op.amount==='string'&&money(op.amount)===op.amount&&
      typeof op.reason==='string'&&op.reason===op.reason.trim()&&op.reason.length>=(['LOSS','DECLARE_LOSS'].includes(op.kind)?10:3)&&op.reason.length<=2000&&
      (op.reversalId===null||id(op.reversalId));
  }
  function receiptMatches(result,op){
    const r=result?.result;
    if(op.kind==='DECLARE_LOSS')return result?.ok===true&&result.action===action(op)&&id(r?.loss_id)&&r.holder_id===op.target&&money(r.amount_kmf)===op.amount;
    return result?.ok===true&&result.action===action(op)&&id(r?.reversal_id)&&
      money(r.amount_kmf)===op.amount&&(op.kind==='LOSS'||r.deposit_ref===op.depositRef);
  }
  function proofMatches(result,op){
    const p=result?.proof;
    if(op.kind==='DECLARE_LOSS')return result?.market===op.market&&result.actor_id===op.actor&&p?.loss_id===op.reversalId&&p.holder_id===op.target&&p.actor_id===op.actor&&p.kind==='LOSS'&&p.deposit_ref===null&&money(p.amount_kmf)===op.amount&&p.reason===op.reason;
    return result?.market===op.market&&result.actor_id===op.actor&&p?.reversal_id===op.reversalId&&
      p.target_id===op.target&&p.actor_id===op.actor&&p.kind===(op.kind==='LOSS'?'LOSS_REVERSAL':'REVERSAL')&&
      p.deposit_ref===op.depositRef&&money(p.amount_kmf)===op.amount&&p.reason===op.reason;
  }
  async function mount({root:host,document:doc,fetch:fetchFn,state,storage,locks,uuid,confirm,onBusyChange=()=>{}}){
    if(!eligible(state))throw Error('Contre-écritures non autorisées.');
    const market=state.market,url=base(market)+'/custody/reversals';
    let actor=null,key=null,op=null,list=null,busy=false,blocked=false;
    const token={};host.__reversalMount=token;
    const current=()=>host.__reversalMount===token&&host.isConnected!==false;
    const make=(tag,label,cls)=>{const n=doc.createElement(tag);if(label!=null)n.textContent=String(label);if(cls)n.className=cls;return n;};
    async function request(u,pending,override){
      const headers={Accept:'application/json'};
      if(pending)Object.assign(headers,{'Content-Type':'application/json','Idempotency-Key':pending.key,'X-Custody-Actor':pending.actor});
      const res=await fetchFn(u,{credentials:'same-origin',cache:'no-store',method:pending?'POST':'GET',headers,...(pending?{body:JSON.stringify(override||body(pending))}:{})});
      const json=await res.json().catch(()=>null);
      if(!res.ok)throw Error(json?.error||'HTTP '+res.status);
      return json;
    }
    async function read(){
      const data=await request(url);
      if(data?.market!==market||!id(data.actor_id)||actor&&data.actor_id!==actor||
         !Array.isArray(data.targets)||data.targets.length>200||typeof data.truncated!=='boolean'||
         !data.targets.every(targetValid)||new Set(data.targets.map(t=>t.target_id)).size!==data.targets.length)throw Error('Autorité ou lecture des cibles incohérente.');
      actor=data.actor_id;key='komerce:v43:custody-reversal:'+actor+':'+market;
      local=data.local_currency_projection||null;
      const workspace=await request(base(market));
      if(workspace?.scope?.code!==market||!Array.isArray(workspace.custody?.holders))throw Error('Détenteurs de garde non disponible.');
      const holders=workspace.custody.holders.filter(h=>id(h.holder_id)&&h.holder_id!==actor&&money(h.balance_kmf)!==null);
      if(new Set(holders.map(h=>h.holder_id)).size!==holders.length)throw Error('Détenteurs de garde ambigus.');
      return {...data,holders};
    }
    let local=null;
    const unit=()=>local?local.currency:'KMF';
    const shown=kmf=>!local?String(kmf):local.kmf_per_unit>0?String(Math.round(Number(kmf)/local.kmf_per_unit)):'—';
    const sum=kmf=>shown(kmf)+' '+unit();
    /** Saisie en monnaie du marché -> montant KMF ; la totalité affichée reprend le montant exact. */
    const toKmf=(typed,max)=>!local?typed:!(local.kmf_per_unit>0)||!/^\d+(?:\.\d{1,2})?$/.test(typed)?'':typed===shown(max)?String(max):(Math.round(Number(typed)*local.kmf_per_unit*100)/100).toFixed(2);
    function declarationPending(){return storage.getItem('komerce:v43:custody-declaration:'+actor+':'+market)!==null;}
    function load(){
      const raw=storage.getItem(key);
      if(raw===null)return null;
      const parsed=JSON.parse(raw);
      if(!validOperation(parsed,actor,market))throw Error('Preuve locale invalide. Aucune écriture autorisée.');
      return parsed;
    }
    function save(value){storage.setItem(key,JSON.stringify(value));op=value;}
    function clear(){storage.removeItem(key);op=null;}
    function button(label,fn){
      const b=make('button',label,'primary');b.type='button';
      b.addEventListener('click',()=>{if(!b.disabled&&b.isConnected!==false)return run(fn);});
      return b;
    }
    function input(parent,label){
      const l=make('label',label),n=make('input');n.type='text';l.appendChild(n);parent.appendChild(l);return n;
    }
    async function run(fn){
      if(busy||blocked||!current())return;busy=true;onBusyChange(true);
      try{
        await locks.request(key,{mode:'exclusive'},async()=>{
          if(!current())return;
          try{op=load();}catch(e){blocked=true;throw e;}
          if(declarationPending()){draw('Une déclaration de remise doit être résolue dans Gérer les remises.');return;}
          await fn();
        });
      }catch(e){draw(e.message);}
      finally{busy=false;onBusyChange(false);}
    }
    function draw(message=''){
      if(!current())return;
      host.replaceChildren();
      host.appendChild(make('h2','Pertes et contre-écritures de garde · '+market));
      host.appendChild(make('p','Décision centrale motivée. Les faits d’origine ne sont jamais supprimés. Le plafond restant n’est pas une autorisation : les règles de garde sont vérifiées par le serveur.','muted'));
      const feedback=make('p',message,'v4-status');feedback.setAttribute('role','status');host.appendChild(feedback);
      if(blocked||!list)return;
      if(declarationPending()){host.appendChild(make('p','Une déclaration de remise doit être résolue dans Gérer les remises.','muted'));return;}
      if(op){
        host.appendChild(make('p','Correction conservée : '+op.kind+' · '+(op.depositRef||op.target)+' · '+sum(op.amount)+' · '+op.reason));
        const displayed=JSON.stringify(op);
        host.appendChild(button(op.reversalId?'Relire la contre-écriture':'Reprendre la même correction',async()=>{
          if(!op||JSON.stringify(op)!==displayed){list=await read();draw('Correction modifiée depuis un autre onglet. Relire le geste affiché.');return;}
          if(!op.reversalId&&!confirm('Reprendre exactement '+sum(op.amount)+' sur '+(op.depositRef||op.target)+' · '+op.reason+' ?'))return;
          await submit();
        }));
        if(!op.reversalId){
          host.appendChild(make('p','Clôture de la clé uniquement après rapprochement du fait physique. Aucun solde ni aucune perte n’est modifié.','muted'));
          host.appendChild(button('Clôturer la clé sans correction',()=>closePending(displayed)));
        }
        return;
      }
      host.appendChild(button('Actualiser les cibles',async()=>{list=await read();draw();}));
      for(const h of list.holders){
        const p=make('section',null,'panel');
        p.appendChild(make('h3','Déclarer une perte · '+(h.full_name||h.holder_id)));
        p.appendChild(make('p','Détenteur : '+h.holder_id+' · Garde actuelle : '+sum(h.balance_kmf)));
        const form=make('div',null,'v4-form'),amount=input(form,'Montant de perte ('+unit()+')'),reason=input(form,'Motif détaillé (10 caractères minimum)');
        amount.setAttribute('inputmode','decimal');reason.setAttribute('maxlength','2000');
        form.appendChild(button('Enregistrer la perte',()=>startLoss(h,toKmf(amount.value.trim(),h.balance_kmf),reason.value.trim())));
        p.appendChild(form);host.appendChild(p);
      }
      if(list.truncated)host.appendChild(make('p','Liste limitée aux 200 cibles récentes. Les autres ne sont pas représentées ici.','muted'));
      if(!list.targets.length)host.appendChild(make('p','Aucune cible avec un montant restant positif.','muted'));
      for(const t of list.targets){
        const p=make('section',null,'panel');
        const kind={RECEIVED:'Réception',CONTROL:'Contrôle final',LOSS:'Perte'}[t.kind];
        p.appendChild(make('h3',kind+' · '+(t.deposit_ref||t.holder_name||t.target_id)));
        p.appendChild(make('p','ID : '+t.target_id+' · Initial : '+sum(t.amount_kmf)+' · Restant : '+sum(t.remaining_kmf)));
        p.appendChild(make('p','Date : '+(t.created_at||'—')+' · Preuve : '+(t.proof_ref||'—')+' · Motif : '+(t.reason||'—'),'muted'));
        const form=make('div',null,'v4-form'),amount=input(form,'Montant à contre-passer ('+unit()+')'),reason=input(form,'Motif détaillé');
        amount.setAttribute('inputmode','decimal');reason.setAttribute('maxlength','2000');
        form.appendChild(button('Enregistrer la contre-écriture',()=>start(t,toKmf(amount.value.trim(),t.remaining_kmf),reason.value.trim())));
        p.appendChild(form);host.appendChild(p);
      }
    }
    async function startLoss(h,amount,reason){
      if(op){draw('Une décision antérieure doit être résolue.');return;}
      if(!decimal(amount)||Number(amount)>Number(h.balance_kmf)||reason.length<10||reason.length>2000){draw('Montant ou motif invalide.');return;}
      list=await read();
      const actual=list.holders.find(x=>x.holder_id===h.holder_id);
      if(!actual||money(actual.balance_kmf)!==money(h.balance_kmf)){draw('La garde a changé. Relire avant de préparer la perte.');return;}
      const next={actor,market,kind:'DECLARE_LOSS',target:h.holder_id,depositRef:null,amount:money(amount),reason,key:uuid(),reversalId:null};
      if(!validOperation(next,actor,market))throw Error('Décision invalide.');
      if(!confirm('Constater '+sum(next.amount)+' de perte pour '+(h.full_name||h.holder_id)+' ?'))return;
      if(!current())return;
      save(next);await submit();
    }
    async function start(t,amount,reason){
      if(op){draw('Une correction antérieure doit être résolue.');return;}
      if(!decimal(amount)||Number(amount)>Number(t.remaining_kmf)||reason.length<(t.kind==='LOSS'?10:3)||reason.length>2000){draw('Montant ou motif invalide.');return;}
      list=await read();
      const actual=list.targets.find(x=>x.target_id===t.target_id);
      if(!actual||actual.kind!==t.kind||actual.deposit_ref!==t.deposit_ref||actual.holder_id!==t.holder_id||
        money(actual.remaining_kmf)!==money(t.remaining_kmf)||money(actual.amount_kmf)!==money(t.amount_kmf)){
        draw('La cible a changé. Relire avant de préparer une correction.');return;
      }
      const next={actor,market,kind:t.kind,target:t.target_id,depositRef:t.kind==='LOSS'?null:t.deposit_ref,
        amount:money(amount),reason,key:uuid(),reversalId:null};
      if(!validOperation(next,actor,market))throw Error('Correction invalide.');
      if(!confirm('Contre-passer '+sum(next.amount)+' sur '+(next.depositRef||next.target)+' ?'))return;
      if(!current())return;
      save(next);
      await submit();
    }
    async function closePending(displayed){
      if(!op||op.reversalId||JSON.stringify(op)!==displayed)throw Error('Correction modifiée ou déjà confirmée.');
      try{
        list=await read();
        if(!current()||declarationPending()||JSON.stringify(load())!==displayed)throw Error('Contexte modifié.');
        if(!confirm('Clôturer définitivement la clé ? Je confirme avoir rapproché le fait physique. Aucun solde ni aucune perte n’est modifié.'))return;
        const q=terminalRequest(op);
        const terminal=await request(base(market)+'/operations/'+q.type+'/close',op,{acknowledgement:'EXTERNAL_ACTION_RECONCILED',target:q.target,content:q.content});
        if(!terminalMatches(terminal,op))throw Error('Accusé terminal incohérent.');
        list=await read();
        if(!current()||declarationPending()||JSON.stringify(load())!==displayed)throw Error('Contexte modifié.');
        const k=op.key;clear();draw('Clé clôturée sans correction · '+k+'. Relire le dossier avant nouvelle décision.');
      }catch(e){draw(e.message+' · Correction conservée.');}
    }
    async function submit(){
      if(!op)return;
      draw('Vérification en cours…');
      try{
        // La cible peut avoir disparu après un commit : sur reprise, ne
        // jamais exiger qu'elle soit encore réversible. L'audit serveur tranche.
        list=await read();
        if(!op.reversalId){
          if(!current())return;
          const result=await request(route(op),op);
          if(!receiptMatches(result,op))throw Error('Accusé de contre-écriture incohérent.');
          save({...op,reversalId:op.kind==='DECLARE_LOSS'?result.result.loss_id:result.result.reversal_id});
        }
        const proof=await request(op.kind==='DECLARE_LOSS'?base(market)+'/custody/losses/'+encodeURIComponent(op.reversalId):url+'?reversal_id='+encodeURIComponent(op.reversalId));
        if(!proofMatches(proof,op))throw Error('Preuve exacte non retrouvée.');
        const workspace=await request(base(market));
        if(workspace?.scope?.code!==market||!Array.isArray(workspace.custody?.holders)||!Array.isArray(workspace.custody?.transfers))throw Error('Relecture de garde incohérente.');
        list=await read();
        const ref=op.reversalId,label=op.kind==='DECLARE_LOSS'?'Perte confirmée':'Contre-écriture confirmée';clear();draw(label+' · '+ref);
      }catch(e){draw(e.message+' · Correction conservée, aucun nouveau geste.');}
    }
    try{
      if(!storage||!locks?.request||typeof uuid!=='function')throw Error('Reprise persistante indisponible sur ce navigateur.');
      list=await read();op=load();draw();
    }catch(e){blocked=true;draw(e.message);}
    return {pending:()=>!!op};
  }
  const api={eligible,validOperation,receiptMatches,proofMatches,terminalMatches,mount};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V43CustodyReversalActions=api;
})(typeof window!=='undefined'?window:globalThis);
