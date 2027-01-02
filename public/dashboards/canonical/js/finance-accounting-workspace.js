/**
 * @komerce-arch
 * @role          canonical-finance-accounting-workspace-ui
 * @domain        admin-dashboard
 * @layer         ui-orchestration
 * @criticality   high
 * @inputs        server_resolved_admin_context, explicit_market_code, accounting_work_queue
 * @outputs       canonical_accounting_workspace_dom, authorized_cash_deposit_requests
 * @depends       canonical primitives, admin-context
 * @used-by       canonical admin entrypoint
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      workspace_acts_dashboard_observes, canonical_admin_no_legacy_imports, browser_never_supplies_market_id_authority
 * @impact-areas  admin-dashboard, payment, accounting
 * @version       2026-08
 */

'use strict';

(function initFinanceAccountingWorkspace(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomerceCanonicalFinanceAccountingWorkspace = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createFinanceAccountingWorkspace() {
  const ENDPOINT_PREFIX = '/api/admin/workspaces/accounting/market/';
  const MARKET_CODE = /^[A-Z]{2}$/;

  function contextualHref(path, returnTo, label) {
    const nav = globalThis.KomerceCanonicalNavigation;
    return nav && typeof nav.withReturnTo === 'function'
      ? nav.withReturnTo(path, returnTo, label)
      : path;
  }

  function endpointFor(marketCode, suffix = '', filters = null) {
    const code = String(marketCode || '').trim().toUpperCase();
    if (!MARKET_CODE.test(code)) throw new Error('canonical_accounting_workspace_market_required');
    const tail = suffix ? '/' + String(suffix).replace(/^\/+/, '') : '';
    const query = filters
      ? '?' + new URLSearchParams({ from: filters.from, to: filters.to, hours: String(filters.hours) }).toString()
      : '';
    return ENDPOINT_PREFIX + encodeURIComponent(code) + tail + query;
  }

  function text(doc, tag, className, value) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    node.textContent = value == null ? '' : String(value);
    return node;
  }

  function formatNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(number);
  }

  function formatKmf(value) {
    return value == null ? '—' : `${formatNumber(value)} KMF`;
  }

  /** Montant dans la devise du marché quand le serveur la fournit (`*_local`), sinon grand livre KMF annoncé comme tel. */
  function cash(row, key) {
    const local = row && row[key.replace(/_kmf$/, '_local')];
    return local != null && row.local_currency ? `${formatNumber(local)} ${row.local_currency}` : formatKmf(row && row[key]);
  }
  /** La devise voyage avec chaque ligne : aucun tableau ne peut afficher un montant sans elle. */
  function withCurrency(payload) {
    const currency = payload && payload.local_currency;
    if (!currency || currency === 'KMF') return payload;
    const tag = row => (row ? { ...row, local_currency: currency } : row);
    const custody = payload.custody || {};
    return {
      ...payload, summary: tag(payload.summary), reconciliation: tag(payload.reconciliation),
      collections: (payload.collections || []).map(tag), uncollected: (payload.uncollected || []).map(tag), deposits: (payload.deposits || []).map(tag), invoices: (payload.invoices || []).map(tag),
      custody: { ...custody, limits: tag(custody.limits), holders: (custody.holders || []).map(tag), transfers: (custody.transfers || []).map(tag), recipients: (custody.recipients || []).map(tag) },
    };
  }
  /** Lignes prêtes pour un tableau : la colonne garde sa clé, la valeur porte sa devise. */
  const cashRows = (rows, ...keys) => (rows || []).map(row => ({ ...row, ...Object.fromEntries(keys.map(key => [key, cash(row, key)])) }));

  function formatDate(value) {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return '—';
    return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(date);
  }

  async function jsonRequest(fetchFn, url, options = {}) {
    const response = await fetchFn(url, {
      method: options.method || 'GET',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(options.body == null ? {} : { 'Content-Type': 'application/json' }),
        ...(options.headers || {}),
      },
      body: options.body == null ? undefined : JSON.stringify(options.body),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.error || `Erreur HTTP ${response.status}`);
      error.code = body.code || null;
      error.status = response.status;
      throw error;
    }
    return body;
  }

  function setFeedback(rootNode, message, tone = 'neutral') {
    const target = rootNode.querySelector('[data-workspace-feedback]');
    if (!target) return;
    target.className = `kmc-workspace-feedback is-${tone}`;
    target.textContent = message || '';
  }

  function createHeader(doc, payload, context) {
    const header = doc.createElement('header');
    header.className = 'kmc-workspace-header';
    header.setAttribute('data-dashboard-role', 'hero');

    const copy = doc.createElement('div');
    copy.appendChild(text(doc, 'span', 'kmc-workspace-kicker', 'COMPTABILITÉ'));
    copy.appendChild(text(doc, 'h1', 'kmc-workspace-title', 'Cash & dépôts'));
    copy.appendChild(text(
      doc,
      'p',
      'kmc-workspace-subtitle',
      `${payload.scope.code} · ${payload.scope.name} · voir les écarts et dépôts à traiter`
    ));
    header.appendChild(copy);
    const feedback = text(doc, 'div', 'kmc-workspace-feedback', '');
    feedback.setAttribute('data-workspace-feedback', '');
    feedback.setAttribute('role', 'status');
    header.appendChild(feedback);
    return header;
  }

  function createSection(rootNode, ui, title, description, sectionId = null) {
    const section = ui.Section.create({ title, description });
    if (sectionId) section.element.id = sectionId;
    rootNode.appendChild(section.element);
    return section.slot;
  }

  function makeButton(doc, label, action) {
    const button = text(doc, 'button', 'kmc-workspace-action', label);
    button.type = 'button';
    button.setAttribute('data-workspace-action', action);
    return button;
  }

  function metricItems(summary = {}) {
    return [
      { key: 'expected', label: 'Cash attendu', value: cash(summary, 'expected_kmf'), tone: 'neutral' },
      { key: 'collected', label: 'Cash collecté', value: cash(summary, 'collected_kmf'), tone: 'neutral' },
      { key: 'held', label: 'Détenu (non clôturé)', value: cash(summary, 'held_kmf'), tone: summary.held_kmf ? 'warning' : 'neutral' },
      { key: 'closed', label: 'Clôturé (réception finale contrôlée)', value: cash(summary, 'closed_kmf'), tone: 'positive' },
      { key: 'toact', label: 'Remises à traiter', value: formatNumber(summary.transfers_to_act), tone: summary.transfers_to_act ? 'warning' : 'neutral' },
      { key: 'over-ceiling', label: 'Détenteurs hors plafond', value: formatNumber(summary.holders_over_ceiling), tone: summary.holders_over_ceiling ? 'critical' : 'neutral' },
      { key: 'overdue', label: 'Détenteurs hors délai', value: formatNumber(summary.holders_overdue), tone: summary.holders_overdue ? 'critical' : 'neutral' },
      { key: 'legacy', label: 'Historique à régulariser', value: formatKmf(summary.legacy_to_regularize_kmf), tone: summary.legacy_to_regularize ? 'warning' : 'neutral' },
      { key: 'pending', label: 'Dépôts historiques à vérifier', value: formatNumber(summary.pending_deposits), tone: summary.pending_deposits ? 'warning' : 'neutral' },
      { key: 'missing', label: 'Non encaissé', value: cash(summary, 'uncollected_kmf'), tone: summary.uncollected_kmf ? 'critical' : 'neutral' },
    ];
  }

  async function runAction(context, button, options) {
    if (context.secureCash) return runSecureCashAction(context, button, options);
    const confirmFn = context.confirm || (() => true);
    if (options.confirmMessage && !confirmFn(options.confirmMessage)) return null;
    const previous = button.textContent;
    button.disabled = true;
    button.textContent = 'En cours…';
    setFeedback(context.root, options.runningMessage || 'Action en cours…');
    try {
      const result = await jsonRequest(context.fetch, options.url, { method: 'POST', body: options.body });
      setFeedback(context.root, options.successMessage || 'Action appliquée.', 'positive');
      await context.reload();
      return result;
    } catch (error) {
      setFeedback(context.root, error.message, 'critical');
      button.disabled = false;
      button.textContent = previous;
      return null;
    }
  }

  // V43: un seul geste à la fois, aucun rejeu aveugle d'une écriture cash
  // (les déclarations et pertes ne disposent pas d'une clé idempotente).
  function cashReceipt(options, result) {
    const suffix=options.url.split('/').slice(6);
    // URL: /api/admin/workspaces/accounting/market/:code/...
    const tail=suffix.slice(1);
    const [family,ref,verb]=tail;
    let action, idField='deposit_ref';
    if(family==='deposits'&&!ref)action='create_cash_deposit';
    else if(family==='deposits'&&verb==='verify')action='verify_cash_deposit';
    else if(family==='deposits'&&verb==='dispute')action='dispute_cash_deposit';
    else if(family==='custody'&&ref==='losses'&&!verb){action='decide_custody_loss';idField='loss_id';}
    else if(family==='custody'&&verb==='receipt')action='record_custody_receipt';
    else if(family==='custody'&&verb==='control')action='control_final_reception';
    const receipt=result?.result;
    if(!action||result?.ok!==true||result.action!==action||typeof receipt?.[idField]!=='string'||!receipt[idField])throw Error('Accusé de garde non exploitable');
    if(verb&&receipt.deposit_ref!==decodeURIComponent(ref))throw Error('Référence de remise incohérente');
    if(verb==='verify'&&receipt.status!=='verified'||verb==='dispute'&&receipt.status!=='disputed')throw Error('État du dépôt incohérent');
    if(verb==='receipt'&&(!receipt.receipt_id||(options.body.outcome==='refused'?receipt.state!=='REFUSED':!['ACCEPTED','ACCEPTED_PARTIAL','TO_CONTROL'].includes(receipt.state))))throw Error('Réception incohérente');
    if(verb==='control'&&(!receipt.control_id||receipt.state!==(options.body.controlled_kmf>0?'CLOSED':'CONTROL_REJECTED')))throw Error('Contrôle incohérent');
    return receipt;
  }
  // Déclaration de remise : preuve originale dans l'audit, reprise explicite
  // et même verrou inter-onglets que les décisions centrales de garde.
  const cashUuid = v => typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
  const cashKeys = (actor, market) => ({
    declaration: 'komerce:v43:custody-declaration:' + actor + ':' + market,
    central: 'komerce:v43:custody-reversal:' + actor + ':' + market,
  });
  const stableJson = v => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map(k => [k,x[k]])) : x);
  function declarationValid(op, actor, market) {
    const b=op?.body;
    return !!op && op.actor===actor && op.market===market && cashUuid(op.key) && b &&
      typeof b==='object' && !Array.isArray(b) && Object.keys(b).every(k=>['recipient_user_id','destination_id','declared_amount','declared_currency','reference','regularizes_deposit_ref'].includes(k)) &&
      Boolean(b.recipient_user_id)!==Boolean(b.destination_id) &&
      cashUuid(b.recipient_user_id||b.destination_id) &&
      typeof b.declared_amount==='number' && Number.isFinite(b.declared_amount) && b.declared_amount>0 &&
      Number(b.declared_amount.toFixed(2))===b.declared_amount && /^[A-Z]{3}$/.test(b.declared_currency||'') &&
      ['reference','regularizes_deposit_ref'].every(k=>b[k]===undefined||typeof b[k]==='string') &&
      (op.receipt===null||typeof op.receipt?.deposit_ref==='string' && op.receipt.deposit_ref.length>0 &&
        op.receipt.kind===(b.recipient_user_id?'TRANSFER':'FINAL') && Number.isFinite(op.receipt.amount_kmf) && op.receipt.amount_kmf>0);
  }
  function declarationMatches(result,op) {
    const p=result?.proof, r=op.receipt;
    return result?.actor_id===op.actor&&result.market===op.market&&!!r&&p?.deposit_ref===r.deposit_ref&&
      p.kind===r.kind&&Number(p.amount_kmf)===r.amount_kmf&&stableJson(p.request)===stableJson(op.body);
  }
  function receiptOperationValid(op,actor,market) {
    const b=op?.body;
    const decimal=(v,zero)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&(zero||v>0)&&v<1e12&&Number(v.toFixed(2))===v;
    const reason=v=>typeof v==='string'&&v.trim().length>=3&&v.length<=2000;
    if(!op||op.actor!==actor||op.market!==market||!cashUuid(op.key)||!['receipt','control','verify','dispute'].includes(op.type)||
       typeof op.depositRef!=='string'||!op.depositRef||op.depositRef.length>200||!b||typeof b!=='object'||Array.isArray(b))return false;
    const fields=Object.keys(b).sort().join(',');
    if(op.type==='receipt'){
      if(b.outcome==='received'){
        if(!['outcome,received_amount','outcome,proof_ref,received_amount'].includes(fields)||!decimal(b.received_amount,false)||
           (b.proof_ref!==undefined&&(typeof b.proof_ref!=='string'||b.proof_ref.length>200)))return false;
      }else if(b.outcome!=='refused'||fields!=='outcome,reason'||!reason(b.reason))return false;
    }else if(op.type==='control'){
      if(!['controlled_kmf','controlled_kmf,reason'].includes(fields)||!decimal(b.controlled_kmf,true)||
        (b.controlled_kmf===0?!reason(b.reason):b.reason!==undefined&&!reason(b.reason)))return false;
    }else if(!/^KDP-\d{6,}$/.test(op.depositRef)||
      (op.type==='verify'?!(fields===''||fields==='notes'&&typeof b.notes==='string'&&b.notes.length<=2000):
      fields!=='reason'||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>2000))return false;
    return op.receipt===null||receiptResultValid(op.receipt,op);
  }
  function receiptResultValid(r,op){
    if(!r||r.deposit_ref!==op.depositRef)return false;
    if(['verify','dispute'].includes(op.type))return r.status===(op.type==='verify'?'verified':'disputed')&&typeof r.verified_at==='string'&&Number.isFinite(Date.parse(r.verified_at));
    if(op.type==='control')return cashUuid(r.control_id)&&r.controlled_kmf===op.body.controlled_kmf&&r.state===(r.controlled_kmf>0?'CLOSED':'CONTROL_REJECTED');
    if(!cashUuid(r.receipt_id))return false;
    if(op.body.outcome==='refused')return r.state==='REFUSED';
    return ['ACCEPTED','ACCEPTED_PARTIAL','TO_CONTROL'].includes(r.state)&&typeof r.received_kmf==='number'&&Number.isFinite(r.received_kmf)&&r.received_kmf>0&&
      /^[A-Z]{3}$/.test(r.received_currency||'')&&typeof r.discrepancy_kmf==='number'&&Number.isFinite(r.discrepancy_kmf)&&r.discrepancy_kmf>=0;
  }
  function receiptExpected(op,marketId){
    const b=op.body;
    if(['verify','dispute'].includes(op.type))return {actor:op.actor,market:marketId,deposit_ref:op.depositRef,target:op.type==='verify'?'verified':'disputed',note:(op.type==='verify'?b.notes:b.reason)||null};
    return {actor:op.actor,market:marketId,type:op.type,deposit_ref:op.depositRef,...(op.type==='control'
      ? {controlled_kmf:b.controlled_kmf,reason:b.reason??null}
      : {outcome:b.outcome,received_amount:b.received_amount??null,proof_ref:b.proof_ref??null,proof_url:null,reason:b.reason??null})};
  }
  function receiptOperationMatches(data,op){
    return data?.actor_id===op.actor&&data.market===op.market&&cashUuid(data.market_id)&&receiptResultValid(data.proof?.result,op)&&
      stableJson(data.proof.request)===stableJson(receiptExpected(op,data.market_id))&&stableJson(data.proof.result)===stableJson(op.receipt);
  }
  function declarationRecovery({storage,locks,uuid,fetch:fetchFn,actor,market}) {
    if(!storage||!locks?.request||typeof uuid!=='function'||!cashUuid(actor))throw Error('Reprise persistante indisponible.');
    const keys=cashKeys(actor,market),url=endpointFor(market,'deposits');
    const load=()=>{
      const raw=storage.getItem(keys.declaration);
      if(raw===null)return null;
      const p=JSON.parse(raw);
      if(!(p?.type?receiptOperationValid(p,actor,market):declarationValid(p,actor,market)))throw Error('Preuve locale de remise invalide.');
      return p;
    };
    const centralPending=()=>storage.getItem(keys.central)!==null;
    const save=op=>storage.setItem(keys.declaration,JSON.stringify(op));
    const create=(body,detail=null)=>{
      const op={actor,market,key:uuid(),body:JSON.parse(JSON.stringify(body)),receipt:null,...(detail||{})};
      if(!(op.type?receiptOperationValid(op,actor,market):declarationValid(op,actor,market)))throw Error(op.type?'Geste de garde invalide.':'Déclaration invalide.');
      if(centralPending()||load())throw Error('Une opération de garde antérieure doit être résolue.');
      save(op);return op;
    };
    async function resolve(op,reload,authorize){
      const valid=p=>p.type?receiptOperationValid(p,actor,market):declarationValid(p,actor,market);
      if(!valid(op)||centralPending()||stableJson(load())!==stableJson(op))throw Error('Preuve locale modifiée ou autre opération en attente.');
      await authorize(op);
      const review=['verify','dispute'].includes(op.type);
      const postUrl=op.type?endpointFor(market,(review?'deposits/':'custody/')+encodeURIComponent(op.depositRef)+'/'+op.type):url;
      const proofUrl=(review?endpointFor(market,'deposits/review'):op.type?endpointFor(market,'custody/'+op.type):url)+'/operation/'+encodeURIComponent(op.key);
      if(!op.receipt){
        const result=await jsonRequest(fetchFn,postUrl,{method:'POST',body:op.body,headers:{'Idempotency-Key':op.key,'X-Custody-Actor':actor}});
        const receipt=cashReceipt({url:postUrl,body:op.body},result);
        const next={...op,receipt:op.type?receipt:{deposit_ref:receipt.deposit_ref,kind:receipt.kind,amount_kmf:receipt.amount_kmf}};
        if(!valid(next))throw Error('Accusé de remise incohérent.');
        save(next);op=next;
      }
      const result=await jsonRequest(fetchFn,proofUrl);
      if(!(op.type?receiptOperationMatches(result,op):declarationMatches(result,op)))throw Error(op.type?'Preuve du geste de garde incohérente.':'Preuve de déclaration incohérente.');
      await reload();
      // La relecture a réussi, mais ne peut pas effacer une autre opération.
      if(stableJson(load())!==stableJson(op))throw Error('Preuve locale modifiée.');
      storage.removeItem(keys.declaration);
      return op.receipt;
    }
    async function close(op,reload,authorize){
      const valid=op.type?receiptOperationValid(op,actor,market):declarationValid(op,actor,market);
      if(!valid||op.receipt||centralPending()||stableJson(load())!==stableJson(op))throw Error('Geste local modifié, confirmé ou autre opération en attente.');
      await authorize(op);
      const type=op.type||'declare',target=op.depositRef||null,request={type,target,content:op.body};
      const response=await jsonRequest(fetchFn,endpointFor(market,'operations/'+type+'/close'),{method:'POST',
        body:{acknowledgement:'EXTERNAL_ACTION_RECONCILED',target,content:op.body},headers:{'Idempotency-Key':op.key,'X-Custody-Actor':actor}});
      const t=response?.terminal;
      if(response?.market!==market||t?.status!=='CLOSED_NOT_EXECUTED'||t.operation_key!==op.key||
         t.actor_id!==actor||!cashUuid(t.market_id)||!Number.isFinite(Date.parse(t.closed_at))||
         stableJson(t.request)!==stableJson(request))throw Error('Accusé terminal de garde incohérent.');
      await reload();await authorize(op);
      if(centralPending()||stableJson(load())!==stableJson(op))throw Error('Preuve locale modifiée.');
      storage.removeItem(keys.declaration);return t;
    }
    return {load,centralPending,create,resolve,close,withLock:fn=>locks.request(keys.central,{mode:'exclusive'},fn)};
  }

  async function runSecureCashAction(context,button,options) {
    if(!context.recovery){
      if(context.requiresRecovery){setFeedback(context.root,'Reprise persistante indisponible. Aucune écriture de garde.','critical');return null;}
      return runSecureCashActionLegacy(context,button,options);
    }
    if(!context.current()||context.pending||context.blocked||button.disabled||button.isConnected===false)return null;
    if(options.confirmMessage&&!context.confirm(options.confirmMessage))return null;
    context.pending=true;context.lock(true);
    try{
      return await context.recovery.withLock(async()=>{
        if(!context.current())return null;
        if(context.recovery.centralPending()||context.recovery.load()){
          await context.reload({message:'Une opération de garde antérieure doit être résolue.'});return null;
        }
        const prefix=endpointFor(context.marketCode,'custody')+'/';
        const tail=options.url.startsWith(prefix)?options.url.slice(prefix.length).split('/'):null;
        const reviewPrefix=endpointFor(context.marketCode,'deposits')+'/';
        const reviewTail=options.url.startsWith(reviewPrefix)?options.url.slice(reviewPrefix.length).split('/'):null;
        const detail=tail?.length===2&&['receipt','control'].includes(tail[1])?{type:tail[1],depositRef:decodeURIComponent(tail[0])}:
          reviewTail?.length===2&&['verify','dispute'].includes(reviewTail[1])?{type:reviewTail[1],depositRef:decodeURIComponent(reviewTail[0])}:null;
        if(!detail&&options.url!==endpointFor(context.marketCode,'deposits'))throw Error('Geste de garde sans contrat de reprise.');
        await context.authorizeDeclaration(detail||{});
        if(!context.current())return null;
        const op=context.recovery.create(options.body,detail);
        const receipt=await context.recovery.resolve(op,()=>context.reload(),context.authorizeDeclaration);
        await context.reload({message:(options.successMessage||'Geste confirmé')+' · '+receipt.deposit_ref});
        return receipt;
      });
    }catch(error){
      try{await context.reload({message:error.message});}
      catch(_){context.blocked=true;setFeedback(context.root,error.message+' · Ne pas renouveler la remise.','critical');}
      return null;
    }finally{context.pending=false;context.lock(context.blocked);}
  }

  async function runSecureCashActionLegacy(context, button, options) {
    if (!context.current() || context.pending || context.blocked || button.disabled || button.isConnected===false) return null;
    if (options.confirmMessage && !context.confirm(options.confirmMessage)) return null;
    context.pending = true;
    context.lock(true);
    let receipt = null;
    try {
      const result = await jsonRequest(context.fetch, options.url, { method: 'POST', body: options.body });
      receipt = cashReceipt(options,result);
      const ref = receipt.deposit_ref || receipt.loss_id;
      await context.reload({ message: (options.successMessage || 'Action confirmée.') + ' · ' + ref });
      return result;
    } catch (error) {
      // Un refus explicite n'est pas une preuve d'écriture. Une panne
      // réseau/serveur ou un accusé illisible reste une opération incertaine.
      if (!receipt && Number.isInteger(error.status) && error.status >= 400 && error.status < 500 && error.status !== 408) {
        setFeedback(context.root, error.message, 'critical');
      } else {
        context.blocked = true;
        const message = receipt
          ? 'Action confirmée · ' + (receipt.deposit_ref || receipt.loss_id) + '. Relecture indisponible.'
          : 'Résultat non confirmé. Ne pas renouveler cette opération. Faire vérifier la remise ou la décision dans le journal.';
        setFeedback(context.root, message, 'critical');
        const retry = text(context.document, 'button', 'back', receipt ? 'Relire la garde' : 'Consulter la garde sans écrire');
        retry.type = 'button';
        retry.addEventListener('click', async () => {
          if (!context.current() || context.pending) return;
          context.pending = true; context.lock(true); retry.disabled = true;
          try {
            // Only a previously validated receipt can restore actions on readback.
            // The pending flag keeps every action disabled until the read succeeds.
            context.blocked = !receipt;
            await context.reload({ readOnly: !receipt, message: receipt ? message + ' Lecture rétablie.' : message });
          } catch (_) { context.blocked = true; setFeedback(context.root, message + ' Lecture indisponible.', 'critical'); }
          finally { context.pending = false; context.lock(context.blocked); retry.disabled = false; }
        });
        context.root.appendChild(retry);
      }
      return null;
    } finally { context.pending = false; context.lock(context.blocked); }
  }

  function filterControls(doc, payload, context) {
    const form = doc.createElement('div');
    form.className = 'kmc-workspace-section-actions kmc-accounting-hero-controls';

    const from = doc.createElement('input');
    from.type = 'date';
    from.value = payload.filters.from;
    from.setAttribute('aria-label', 'Début de période');

    const to = doc.createElement('input');
    to.type = 'date';
    to.value = payload.filters.to;
    to.setAttribute('aria-label', 'Fin de période');

    const hours = doc.createElement('select');
    hours.setAttribute('aria-label', 'Seuil non encaissé');
    [24, 48, 72, 168].forEach(value => {
      const option = doc.createElement('option');
      option.value = String(value);
      option.textContent = value === 168 ? '7 jours' : `${value} h`;
      if (Number(payload.filters.hours) === value) option.selected = true;
      hours.appendChild(option);
    });

    const apply = makeButton(doc, 'Appliquer', 'apply-accounting-filters');
    form.appendChild(from);
    form.appendChild(to);
    form.appendChild(hours);
    form.appendChild(apply);

    apply.addEventListener('click', async () => {
      context.filters = { from: from.value, to: to.value, hours: Number(hours.value) };
      await context.reload();
    });
    return form;
  }

  function renderReconciliation(rootNode, ui, doc, payload) {
    payload = withCurrency(payload);
    const r = payload.reconciliation || {};
    const slot = createSection(rootNode, ui, 'Rapprochement cash', 'Calculé dans le marché sélectionné, depuis l’autorité unique de garde : seul un transfert accepté décharge, seule une réception finale contrôlée par un acteur indépendant clôt, une perte est une décision centrale distincte.');
    ui.DataTable.render(slot, {
      columns: [
        { key: 'expected', label: 'Attendu' },
        { key: 'collected', label: 'Collecté' },
        { key: 'transferred', label: 'Transféré (accepté)' },
        { key: 'closed', label: 'Clôturé' },
        { key: 'lost', label: 'Perte décidée' },
        { key: 'held', label: 'Détenu maintenant' },
        { key: 'gap_collection', label: 'Écart collecte' },
        { key: 'gap_closure', label: 'Écart (collecté − clôturé − perte)' },
      ],
      rows: [{
        expected: cash(r, 'expected_kmf'),
        collected: cash(r, 'collected_kmf'),
        transferred: cash(r, 'transferred_kmf'),
        closed: cash(r, 'closed_kmf'),
        lost: cash(r, 'lost_kmf'),
        held: cash(r, 'held_kmf'),
        gap_collection: cash(r, 'gap_collection_kmf'),
        gap_closure: cash(r, 'gap_closure_kmf'),
      }],
      emptyText: 'Aucune donnée de rapprochement.',
    });
  }

  const readAmount = value => { const raw = String(value ?? '').replace(/[\s\u202f\u00a0]/g, '').replace(',', '.'); return /^\d+(\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN; };
  /** Le style des cartes d'argent vit avec celui des remboursements ; le poste qui ne l'a pas le charge une fois. */
  function gestureStyle(doc) {
    if (!doc.head || doc.querySelector('link[href="/css/refund-desk.css"]')) return;
    const link = doc.createElement('link'); link.rel = 'stylesheet'; link.href = '/css/refund-desk.css'; doc.head.appendChild(link);
  }
  /** Un geste d'argent : une carte, ses champs, son bouton. Aucune fenêtre du navigateur ; un oubli se dit sur la carte. */
  function gestureCard(doc, title) {
    gestureStyle(doc);
    const element = text(doc, 'div', 'kmc-cash-gesture', ''), note = text(doc, 'p', 'kmc-cash-gesture-note', '');
    element.appendChild(text(doc, 'h3', '', title)); note.setAttribute('role', 'alert');
    const field = (label, control) => { const box = text(doc, 'label', '', label); box.appendChild(control); element.appendChild(box); control.box = box; return control; };
    const say = message => { note.textContent = message; return null; };
    return {
      element, say,
      input(label, value = '', number = false) { const control = doc.createElement('input'); control.value = value == null ? '' : String(value); control.maxLength = 200; if (number) control.inputMode = 'decimal'; return field(label, control); },
      select(label, options) { const control = doc.createElement('select'); for (const [value, name] of options) { const option = text(doc, 'option', '', name); option.value = value; control.appendChild(option); } control.value = options[0][0]; return field(label, control); },
      button(label, action, run) { const button = makeButton(doc, label, action); button.addEventListener('click', () => { say(''); return run(button); }); element.appendChild(button); element.appendChild(note); return button; },
      /** Refuser demande un motif : le champ n'apparaît qu'à ce moment. */
      refuse(label, action, run) { const why = this.input('Pourquoi ?'); why.box.hidden = true; const button = this.button(label, action, target => { if (why.box.hidden) { why.box.hidden = false; why.focus?.(); return null; } const reason = String(why.value || '').trim(); return reason.length < 3 ? say('Dites pourquoi.') : run(target, reason); }); button.className += ' is-secondary'; return button; },
    };
  }

  function pickOne(context, label, options) {
    if (!options.length) return null;
    const lines = options.map((option, index) => `${index + 1}. ${option.label}`).join('\n');
    const answer = (context.prompt || (() => null))(`${label}\n${lines}`, '1');
    const index = Number(answer) - 1;
    return Number.isInteger(index) && options[index] ? options[index] : null;
  }

  function renderDepositCreation(rootNode, ui, doc, payload, context) {
    const user = context.user || {};
    const custody = payload.custody || {};
    const isHolder = (custody.holders || []).some(row => String(row.holder_id) === String(user.id));
    const isRecipient = (custody.recipients || []).some(row => String(row.user_id) === String(user.id));
    if (context.secureCash && !context.actions.declare) return;
    if (user.role !== 'agent_relais' && !isHolder && !isRecipient) return;
    const solo = custody.solo === true, currency = payload.local_currency || payload.scope?.currency || 'KMF';
    const targets = [
      ...(custody.recipients || []).filter(row => String(row.user_id) !== String(user.id)).map(row => ({ label: row.full_name, body: { recipient_user_id: row.user_id }, currency })),
      ...(custody.destinations || []).filter(row => row.status === 'ACTIVE').map(row => ({ label: `${row.label} · ${DESTINATION_KIND_LABELS[row.kind] || row.kind}`, body: { destination_id: row.id }, currency: row.currency || currency, final: true })),
    ];
    const slot = createSection(rootNode, ui, 'Remettre des espèces', 'L’argent reste sous votre responsabilité jusqu’à ce que le destinataire confirme l’avoir reçu.');
    if (!targets.length) { slot.appendChild(text(doc, 'p', 'kmc-workspace-empty', 'Personne ne peut encore recevoir d’espèces sur ce marché. La direction doit désigner une personne ou un compte de dépôt.')); return; }
    const legacy = custody.legacy_to_regularize || [], held = (withCurrency(payload).custody.holders || []).find(row => String(row.holder_id) === String(user.id));
    if (!held) { slot.appendChild(text(doc, 'p', 'kmc-workspace-empty', 'Vous ne détenez pas d’espèces : rien à remettre.')); return; }
    const form = gestureCard(doc, `Vous détenez ${cash(held, 'balance_kmf')}`);
    const to = form.select('À qui', targets.map((target, index) => [String(index), target.label])), amount = form.input(`Somme remise (${currency})`, '', true);
    const reference = form.input('N° du reçu ou du bordereau' + (solo && targets.some(target => target.final) ? '' : ' (facultatif)'));
    const old = legacy.length ? form.select('Ancienne remise à régulariser', [['', 'Aucune'], ...legacy.map(row => [row.deposit_ref, row.deposit_ref])]) : null;
    form.button('Je remets cette somme', 'create-cash-deposit', async button => {
      const target = targets[Number(to.value || 0)], sum = readAmount(amount.value), paper = String(reference.value || '').trim();
      if (!(sum > 0)) return form.say('Indiquez la somme remise.');
      // « Seul », vers un compte : le bordereau suffit, la réception et le contrôle suivent sans second formulaire.
      const alone = solo && target.final;
      if (alone && paper.length < 3) return form.say('Indiquez le numéro du bordereau de dépôt.');
      const sent = await runAction(context, button, {
        url: endpointFor(context.marketCode, 'deposits'),
        body: { ...target.body, declared_amount: sum, declared_currency: target.currency, reference: paper || undefined, regularizes_deposit_ref: old?.value || undefined },
        successMessage: alone ? 'Dépôt enregistré.' : 'Remise annoncée : en attente de la réponse du destinataire.',
      });
      if (!alone || !context.secureCash || !sent?.deposit_ref) return;
      const step = (verb, body, successMessage) => runAction(context, {}, { url: endpointFor(context.marketCode, `custody/${encodeURIComponent(sent.deposit_ref)}/${verb}`), body, successMessage });
      const got = await step('receipt', { outcome: 'received', received_amount: sum, proof_ref: paper }, 'Dépôt enregistré.');
      if (got?.received_kmf > 0) await step('control', { controlled_kmf: got.received_kmf }, 'Dépôt enregistré et clôturé.');
    });
    slot.appendChild(form.element);
  }

  // Presentation of documented codes only. The original codes remain visible,
  // and all action guards continue to evaluate the raw server state.
  const ACCOUNTING_DEPOSIT_LABELS = Object.freeze({
    pending: 'En attente de vérification', verified: 'Vérifié', disputed: 'Contesté',
  });
  const ACCOUNTING_PAYMENT_LABELS = Object.freeze({
    pending: 'En attente', paid: 'Payé', failed: 'Échec',
    refunded: 'Remboursé', partially_paid: 'Partiellement payé',
  });
  function accountingCodeLabel(code, labels) {
    return typeof code === 'string' && Object.hasOwn(labels, code) ? labels[code] + ' · ' + code : code;
  }

  function renderDeposits(rootNode, ui, doc, payload, context) {
    payload = withCurrency(payload);
    const slot = createSection(rootNode, ui, 'Remises historiques', 'Anciennes remises vérifiées avant la garde canonique : elles ne déchargent pas l’agent et restent à régulariser par un transfert accepté avec preuve.', 'accounting-deposits');
    const rows = payload.deposits || [];
    if (!rows.length) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Aucun dépôt rattaché à ce marché.'));
      return;
    }
    const table = doc.createElement('table');
    table.className = 'kmc-workspace-table';
    table.innerHTML = '<thead><tr><th>Dépôt</th><th>Relais</th><th>Agent</th><th>Montant</th><th>Méthode</th><th>Période</th><th>Statut</th><th>Déposé</th><th></th></tr></thead>';
    const tbody = doc.createElement('tbody');
    rows.forEach(row => {
      const tr = doc.createElement('tr');
      [
        row.deposit_ref,
        row.relais_name,
        row.agent_name,
        cash(row, 'amount_kmf'),
        row.deposit_method,
        `${String(row.period_start || '').slice(0, 10)} → ${String(row.period_end || '').slice(0, 10)}`,
        accountingCodeLabel(row.status, ACCOUNTING_DEPOSIT_LABELS),
        formatDate(row.deposited_at),
      ].forEach(value => {
        const td = doc.createElement('td');
        td.textContent = value || '—';
        tr.appendChild(td);
      });
      const actionCell = doc.createElement('td');
      // Le serveur reste l'autorité (finance.act sur le Market) : l'UI n'affiche que les gestes de revue possibles.
      if (context.user && (context.user.role === 'admin' || context.user.role === 'market_operator') && (!context.secureCash || context.actions.review)) {
        if (row.status !== 'verified') {
          const verify = makeButton(doc, 'Vérifier', 'verify-cash-deposit');
          verify.addEventListener('click', () => runAction(context, verify, {
            url: endpointFor(context.marketCode, `deposits/${encodeURIComponent(row.deposit_ref)}/verify`),
            body: {},
            confirmMessage: `Valider le dépôt ${row.deposit_ref} ?`,
            successMessage: `${row.deposit_ref} vérifié.`,
          }));
          actionCell.appendChild(verify);
        }
        if (row.status === 'pending') {
          const dispute = makeButton(doc, 'Contester', 'dispute-cash-deposit');
          dispute.addEventListener('click', () => {
            const reason = (context.prompt || (() => null))(`Raison de la contestation pour ${row.deposit_ref}`);
            if (!reason) return;
            runAction(context, dispute, {
              url: endpointFor(context.marketCode, `deposits/${encodeURIComponent(row.deposit_ref)}/dispute`),
              body: { reason },
              confirmMessage: `Contester le dépôt ${row.deposit_ref} ?`,
              successMessage: `${row.deposit_ref} contesté.`,
            });
          });
          actionCell.appendChild(dispute);
        }
      }
      tr.appendChild(actionCell);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    const wrap = doc.createElement('div');
    wrap.className = 'kmc-workspace-table-wrap';
    wrap.appendChild(table);
    slot.appendChild(wrap);
  }

  const ROLE_LABELS = { admin: 'Direction', market_operator: 'Équipe du marché', agent_relais: 'Agent relais', finance: 'Finance' };
  const DESTINATION_KIND_LABELS = { BANK: 'Banque', MOBILE_MONEY: 'Mobile Money' };
  const DESTINATION_STATUS_LABELS = { PROPOSED: 'À activer (second acteur)', ACTIVE: 'Active', SUSPENDED: 'Suspendue', CLOSED: 'Clôturée' };

  const STATE_LABELS = {
    DECLARED: 'Annoncée — en attente du destinataire',
    ACCEPTED: 'Acceptée (intermédiaire : non clôturée)',
    ACCEPTED_PARTIAL: 'Acceptée partiellement — écart ouvert',
    REFUSED: 'Refusée',
    AWAITING_PROOF: 'Preuve de réception finale manquante',
    TO_CONTROL: 'Réception prouvée — contrôle indépendant à faire',
    CLOSED: 'Clôturée (réception finale contrôlée)',
    CONTROL_REJECTED: 'Contrôle négatif — rien de clôturé',
  };

  /** Ce que la personne connectée doit faire sur cette remise, sinon rien. */
  function transferGesture(doc, context, row) {
    const user = context.user || {}, solo = context.solo === true, mine = value => String(value) === String(user.id), other = value => solo || !mine(value);
    const post = (button, verb, body, successMessage) => runAction(context, button, { url: endpointFor(context.marketCode, `custody/${encodeURIComponent(row.deposit_ref)}/${verb}`), body, successMessage });
    const final = row.movement_kind === 'FINAL', where = row.destination_label || 'le compte';
    const canReceive = row.state === 'DECLARED' && mine(row.recipient_user_id), canProve = row.state === 'AWAITING_PROOF' && other(row.remitter_id);
    if ((canReceive || canProve) && (!context.secureCash || context.actions.receive)) {
      const card = gestureCard(doc, final ? `Vérifier le dépôt de ${row.remitter_name || 'l’agent'} sur ${where}` : `${row.remitter_name || 'Un collègue'} vous remet ${formatNumber(row.declared_amount)} ${row.declared_currency}`);
      const amount = card.input(`Somme ${final ? 'arrivée' : 'reçue et comptée'} (${row.declared_currency})`, Number(row.declared_amount), true), proof = card.input(final ? 'N° du bordereau ou de la transaction' : 'N° du reçu (facultatif)');
      card.button(final ? 'L’argent est arrivé' : 'J’ai reçu et compté', 'record-custody-receipt', button => {
        const sum = readAmount(amount.value), paper = String(proof.value || '').trim();
        if (!(sum > 0)) return card.say('Indiquez la somme reçue.');
        if (final && !paper) return card.say('Indiquez le numéro du bordereau ou de la transaction.');
        return post(button, 'receipt', { outcome: 'received', received_amount: sum, proof_ref: paper || undefined }, 'Réception enregistrée.');
      });
      card.refuse(final ? 'Rien n’est arrivé' : 'Refuser', 'refuse-custody-receipt', (button, reason) => post(button, 'receipt', { outcome: 'refused', reason }, 'Remise refusée : l’argent reste sous la responsabilité de celui qui l’a remis.'));
      return card.element;
    }
    if (row.state === 'TO_CONTROL' && (!context.secureCash || context.actions.review) && (user.role === 'admin' || user.role === 'market_operator') && other(row.remitter_id) && other(row.received_by)) {
      // La personne lit un relevé dans la monnaie de la remise. Le taux est celui figé à la déclaration.
      const native = row.declared_currency && row.declared_currency !== 'KMF' && row.received_net_local != null;
      const currency = native ? row.declared_currency : 'KMF', counted = Number(native ? row.received_net_local : row.received_net_kmf);
      const card = gestureCard(doc, `Contrôler ${formatNumber(counted)} ${currency} sur ${where}`), amount = card.input(`Somme vérifiée (${currency})`, counted, true);
      card.button('C’est juste, clôturer', 'control-final-reception', button => {
        const sum = readAmount(amount.value);
        if (!(sum > 0) || sum > counted) return card.say(`Indiquez une somme entre 1 et ${formatNumber(counted)} ${currency}.`);
        return post(button, 'control', { controlled_kmf: sum === counted ? Number(row.received_net_kmf) : native ? Math.round(sum * Number(row.fx_rate_to_kmf) * 100) / 100 : sum }, 'Réception finale contrôlée : remise clôturée.');
      });
      card.refuse('Ce n’est pas juste', 'reject-final-reception', (button, reason) => post(button, 'control', { controlled_kmf: 0, reason }, 'Contrôle négatif enregistré.'));
      return card.element;
    }
    return null;
  }

  /** Ce qui attend la personne passe avant tout tableau. */
  function renderTransferGestures(host, doc, context, custody) {
    context.solo = custody?.solo === true;
    for (const row of custody?.transfers || []) { const card = transferGesture(doc, context, row); if (card) host.appendChild(card); }
  }

  function renderTransfers(slot, doc, rows) {
    if (!rows.length) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Aucune remise de garde sur ce marché.'));
      return;
    }
    const table = doc.createElement('table');
    table.className = 'kmc-workspace-table';
    table.innerHTML = '<thead><tr><th>Remise</th><th>De</th><th>Vers</th><th>Annoncé</th><th>Reçu</th><th>Écart</th><th>Contrôlé</th><th>Preuve</th><th>État</th></tr></thead>';
    const tbody = doc.createElement('tbody');
    rows.forEach(row => {
      const tr = doc.createElement('tr');
      [
        row.deposit_ref + (row.regularizes_ref ? ` (régularise ${row.regularizes_ref})` : ''),
        row.remitter_name,
        row.recipient_name || `${row.destination_label} · destination finale`,
        // Une remise ancienne déclarée en base KMF se lit dans la monnaie du marché.
        row.declared_currency === 'KMF' && row.local_currency && row.amount_local != null ? cash(row, 'amount_kmf') : `${formatNumber(row.declared_amount)} ${row.declared_currency}`,
        row.received_net_kmf == null ? '—' : `${cash(row, 'received_net_kmf')}${row.received_by_name ? ` (${row.received_by_name})` : ''}`,
        row.discrepancy_kmf ? cash(row, 'discrepancy_kmf') : '—',
        row.controlled_net_kmf == null ? '—' : `${cash(row, 'controlled_net_kmf')}${row.controlled_by_name ? ` (${row.controlled_by_name})` : ''}`,
        row.proof_ref || '—',
        STATE_LABELS[row.state] || row.state,
      ].forEach(value => {
        const td = doc.createElement('td');
        td.textContent = value || '—';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    const wrap = doc.createElement('div');
    wrap.className = 'kmc-workspace-table-wrap';
    wrap.appendChild(table);
    slot.appendChild(wrap);
  }

  function renderCustody(rootNode, ui, doc, payload, context = {}) {
    payload = withCurrency(payload);
    const custody = payload.custody || {};
    const limits = custody.limits || {};
    // L'agent relais lit ses propres remises ; les tableaux du marché ne sont pas les siens.
    if (payload.scope?.relay_scoped) { renderTransfers(createSection(rootNode, ui, 'Mes remises', ''), doc, custody.transfers || []); return; }
    // DataTable.render vide son conteneur : un sous-conteneur par tableau, sinon seul le dernier survit.
    const slot = createSection(rootNode, ui, 'Garde des espèces',
      `Qui détient l’argent, depuis quand, à qui le remettre. Délai de garde : ${limits.market_max_days || '—'} jour(s) ; plafond central : ${cash(limits, 'max_holding_kmf')}. Une déclaration ne transfère rien ; aucun transfert intermédiaire ne clôture.`, 'accounting-custody');
    const part = () => { const node = doc.createElement('div'); slot.appendChild(node); return node; };
    ui.DataTable.render(part(), {
      columns: [
        { key: 'full_name', label: 'Détenteur' },
        { key: 'balance_kmf', label: 'Détient' },
        { key: 'since', label: 'Depuis', format: formatDate },
        { key: 'held_days', label: 'Jours' },
        { key: 'ceiling_kmf', label: 'Plafond' },
        { key: 'flags', label: 'Alerte' },
      ],
      rows: cashRows(custody.holders, 'balance_kmf', 'ceiling_kmf').map(row => ({
        ...row,
        flags: [row.over_ceiling ? 'Plafond dépassé' : null, row.overdue ? `Délai dépassé (${row.max_days} j)` : null].filter(Boolean).join(' · ') || '—',
      })),
      emptyText: 'Personne ne détient d’espèces non clôturées.',
    });
    renderTransfers(slot, doc, custody.transfers || []);
    if (context.user && context.user.role === 'admin' && (!context.secureCash || context.actions.loss) && (custody.holders || []).length) {
      const loss = makeButton(doc, 'Décider une perte (décision centrale)', 'decide-custody-loss');
      loss.addEventListener('click', async () => {
        if(context.secureCash && context.onCentralDecision){context.onCentralDecision();return;}
        const holder = pickOne(context, 'Détenteur concerné ? (numéro)', custody.holders.map(row => ({ label: `${row.full_name} — ${cash(row, 'balance_kmf')}`, id: row.holder_id, row })));
        if (!holder) return;
        // Saisie dans la monnaie du marché ; le grand livre reçoit l'équivalent, au taux de la position affichée.
        const held = holder.row, local = held.local_currency && Number(held.balance_local) > 0, unit = local ? held.local_currency : 'KMF';
        const amount = context.prompt(`Montant de la perte (${unit})`);
        if (!amount) return;
        const inKmf = !local ? Number(amount) : Number(amount) === Number(held.balance_local) ? Number(held.balance_kmf)
          : Math.round(Number(amount) * Number(held.balance_kmf) / Number(held.balance_local) * 100) / 100;
        const reason = context.prompt('Motif détaillé (10 caractères minimum) — décision tracée');
        if (!reason) return;
        await runAction(context, loss, {
          url: endpointFor(context.marketCode, 'custody/losses'),
          body: { holder_id: holder.id, amount_kmf: inKmf, reason },
          confirmMessage: `Constater ${amount} ${unit} de perte pour ${holder.label} ? Décision centrale, distincte des montants reçus.`,
          successMessage: 'Perte décidée et tracée.',
        });
      });
      loss.className += ' is-secondary'; slot.appendChild(loss);
    }
    if ((custody.legacy_to_regularize || []).length) ui.DataTable.render(part(), {
      columns: [
        { key: 'deposit_ref', label: 'Remise historique vérifiée' },
        { key: 'agent_name', label: 'Agent' },
        { key: 'remaining_kmf', label: 'Reste à régulariser', format: formatKmf },
        { key: 'verified_at', label: 'Vérifiée le', format: formatDate },
      ],
      rows: custody.legacy_to_regularize || [],
      emptyText: 'Aucune remise historique à régulariser.',
    });
    ui.DataTable.render(part(), {
      columns: [
        { key: 'full_name', label: 'Personne habilitée' },
        { key: 'role', label: 'Rôle' },
        { key: 'holding_limit_kmf', label: 'Plafond de détention' },
      ],
      rows: cashRows(custody.recipients, 'holding_limit_kmf').map(row => ({ ...row, role: ROLE_LABELS[row.role] || row.role })),
      emptyText: 'Aucune personne habilitée à recevoir des fonds : aucune remise ne peut être acceptée.',
    });
    ui.DataTable.render(part(), {
      columns: [
        { key: 'label', label: 'Destination finale' },
        { key: 'kind', label: 'Type', format: value => DESTINATION_KIND_LABELS[value] || value },
        { key: 'currency', label: 'Devise' },
        { key: 'status', label: 'État', format: value => DESTINATION_STATUS_LABELS[value] || value },
      ],
      rows: custody.destinations || [],
      emptyText: 'Aucune destination finale activée : aucune clôture n\'est possible.',
    });
  }

  function renderUncollected(rootNode, ui, doc, payload) {
    payload = withCurrency(payload);
    const slot = createSection(rootNode, ui, 'Cash non encaissé', 'Commandes cash qui dépassent le délai sélectionné.', 'accounting-uncollected');
    const rows = payload.uncollected || [];
    if (!rows.length) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Aucune commande cash en anomalie.'));
      return;
    }
    const table = doc.createElement('table');
    table.className = 'kmc-workspace-table';
    table.innerHTML = '<thead><tr><th>Commande</th><th>Client</th><th>Relais</th><th>Montant</th><th>Statut</th><th>Depuis</th></tr></thead>';
    const tbody = doc.createElement('tbody');
    rows.forEach(row => {
      const tr = doc.createElement('tr');
      const orderCell = doc.createElement('td');
      const link = text(doc, 'a', 'kmc-workspace-link', row.order_ref);
      link.setAttribute('href', contextualHref(`/admin/orders/${encodeURIComponent(row.order_ref)}`, '/admin/workspaces/accounting', 'Retour à la comptabilité'));
      orderCell.appendChild(link);
      tr.appendChild(orderCell);
      [row.client_name, row.relais_name, cash(row, 'total_kmf'), row.status, formatDate(row.created_at)].forEach(value => {
        const td = doc.createElement('td');
        td.textContent = value || '—';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    const wrap = doc.createElement('div');
    wrap.className = 'kmc-workspace-table-wrap';
    wrap.appendChild(table);
    slot.appendChild(wrap);
  }

  function renderCollections(rootNode, ui, doc, payload) {
    payload = withCurrency(payload);
    const slot = createSection(rootNode, ui, 'Encaissements récents', 'Traçabilité des cash_collections du marché et de la période.');
    ui.DataTable.render(slot, {
      columns: [
        { key: 'confirmed_at', label: 'Date', format: formatDate },
        { key: 'order_ref', label: 'Commande' },
        { key: 'relais_name', label: 'Relais' },
        { key: 'agent_name', label: 'Agent' },
        { key: 'amount_kmf', label: 'Montant' },
      ],
      rows: cashRows(payload.collections, 'amount_kmf'),
      emptyText: 'Aucun encaissement sur la période.',
    });
  }

  function renderInvoices(rootNode, ui, doc, payload) {
    const slot = createSection(rootNode, ui, 'Factures émises', 'Les factures sont des snapshots immuables : 4D les observe et renvoie vers Order 360, sans les éditer.');
    const rows = payload.invoices || [];
    if (!rows.length) {
      slot.appendChild(text(doc, 'div', 'kmc-workspace-empty', 'Aucune facture pour ce marché.'));
      return;
    }
    const table = doc.createElement('table');
    table.className = 'kmc-workspace-table';
    table.innerHTML = '<thead><tr><th>Facture</th><th>Commande</th><th>Montant</th><th>Paiement</th><th>Statut</th><th>Émise</th><th>PDF</th></tr></thead>';
    const tbody = doc.createElement('tbody');
    rows.forEach(row => {
      const tr = doc.createElement('tr');
      const invoiceCell = doc.createElement('td');
      invoiceCell.textContent = row.invoice_number || '—';
      tr.appendChild(invoiceCell);
      const orderCell = doc.createElement('td');
      const link = text(doc, 'a', 'kmc-workspace-link', row.order_ref);
      link.setAttribute('href', contextualHref(`/admin/orders/${encodeURIComponent(row.order_ref)}`, '/admin/workspaces/accounting', 'Retour à la comptabilité'));
      orderCell.appendChild(link);
      tr.appendChild(orderCell);
      const amount = row.payment_mode === 'stripe_eur' || row.payment_mode === 'paypal_eur'
        ? `${Number(row.total_eur || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2 })} €`
        : cash(row, 'total_kmf');
      [amount, row.payment_mode, accountingCodeLabel(row.payment_status, ACCOUNTING_PAYMENT_LABELS), formatDate(row.created_at), row.pdf_generated_at ? 'Disponible' : 'En attente'].forEach(value => {
        const td = doc.createElement('td');
        td.textContent = value || '—';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    const wrap = doc.createElement('div');
    wrap.className = 'kmc-workspace-table-wrap';
    wrap.appendChild(table);
    slot.appendChild(wrap);
  }

  function renderPayload(rootNode, ui, doc, payload, context) {
    rootNode.className = 'kmc-operations-workspace';
    rootNode.setAttribute('data-workspace-kind', 'accounting');
    rootNode.replaceChildren();
    rootNode.appendChild(createHeader(doc, payload, context));
    // G8: action visible pour l'administrateur uniquement ; l'API et les flags restent autoritaires.
    if (context.user && context.user.role === 'admin') {
      const link = doc.createElement('a');
      link.setAttribute('href', '/g8-remboursements.html');
      link.className = 'kmc-link-primary';
      link.textContent = 'Remboursements locaux · espèces / Mobile Money →';
      link.setAttribute('data-g8-refund-link', 'true');
      rootNode.appendChild(link);
    }
    // UX-04 : le filtre de période n'est plus dans le Hero, il ouvre la première section.
    createSection(rootNode, ui, 'Période', 'Dates et seuil de cash non encaissé appliqués à toute la page.')
      .appendChild(filterControls(doc, payload, context));
    const metrics = doc.createElement('section');
    metrics.className = 'kmc-workspace-metrics';
    rootNode.appendChild(metrics);
    ui.MetricStrip.render(metrics, { items: metricItems(withCurrency(payload).summary) });
    renderReconciliation(rootNode, ui, doc, payload);
    renderTransferGestures(rootNode, doc, context, payload.custody);
    renderDepositCreation(rootNode, ui, doc, payload, context);
    renderDeposits(rootNode, ui, doc, payload, context);
    renderCustody(rootNode, ui, doc, payload, context);
    renderUncollected(rootNode, ui, doc, payload);
  }

  async function mount(options = {}) {
    const rootNode = options.root;
    const doc = options.document;
    const ui = options.ui;
    const fetchFn = options.fetch;
    if (!rootNode || !doc || !ui || typeof fetchFn !== 'function') {
      throw new Error('canonical_accounting_workspace_dependencies_missing');
    }
    const resolved = options.contextContract.resolveMarketView(options.adminContext, options.requestedMarket);
    if (!resolved.marketCode) throw new Error('canonical_accounting_workspace_market_required');

    const now = new Date();
    const context = {
      root: rootNode,
      user: options.user || {},
      marketCode: resolved.marketCode,
      fetch: fetchFn,
      confirm: options.confirm || (typeof window !== 'undefined' ? window.confirm.bind(window) : () => true),
      prompt: options.prompt || (typeof window !== 'undefined' ? window.prompt.bind(window) : () => null),
      filters: {
        from: new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10),
        to: now.toISOString().slice(0, 10),
        hours: 48,
      },
      reload: null,
    };
    const workspaceBusy = () => {
      const active = doc.activeElement;
      return Boolean(active && rootNode.contains?.(active) &&
        active.matches?.('input,textarea,select,[contenteditable="true"]'));
    };
    context.reload = async ({ background = false } = {}) => {
      const payload = await jsonRequest(fetchFn, endpointFor(context.marketCode, '', context.filters));
      if (background && workspaceBusy()) return payload;
      context.filters = payload.filters || context.filters;
      renderPayload(rootNode, ui, doc, payload, context);
      rootNode.removeAttribute?.('data-dashboard-stale');
      return payload;
    };
    globalThis.KomerceDashboardFreshness?.watch?.({
      root:rootNode, pollMs:60000, streamEnabled:options.user?.role === 'admin',
      isBusy:workspaceBusy,
      refresh:async () => {
        try { return await context.reload({ background:true }); }
        catch (error) {
          if (error.status === 401 || error.status === 403) {
            rootNode.replaceChildren();
            const notice = doc.createElement('p');
            notice.setAttribute('role', 'alert');
            notice.textContent = 'Accès expiré ou non autorisé. Rechargez votre session.';
            rootNode.appendChild(notice);
            rootNode.removeAttribute?.('data-dashboard-stale');
          } else rootNode.setAttribute?.('data-dashboard-stale','true');
          throw error;
        }
      },
    });
    return context.reload();
  }

  // Adaptation de présentation : mêmes sections/actions canoniques, sans
  // réintroduire le shell historique ni ses lectures automatiques.
  async function mountCustodyActions({root, document:doc, fetch:fetchFn, marketCode, confirm, prompt, onCentralDecision, recoveryOptions, onBusyChange=()=>{},targetDeposit=null}) {
    if(targetDeposit!==null&&(typeof targetDeposit!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(targetDeposit)))throw Error('Dossier indisponible.');
    const url = endpointFor(marketCode);
    const identity={}; root.__cashIdentity=identity;
    const current=()=>root.__cashIdentity===identity&&root.isConnected!==false;
    const context={root,document:doc,marketCode,fetch:fetchFn,confirm,prompt,onCentralDecision,secureCash:true,requiresRecovery:Boolean(recoveryOptions),current,pending:false,blocked:false,actions:{},user:{}};
    const controls=()=>Array.from(root.querySelectorAll('[data-workspace-action]'));
    context.lock=value=>{
      controls().forEach(b=>{b.disabled=value;});
      // A non-persistent ambiguous action must keep navigation locked. A persisted
      // preparation remains recoverable across views; posting tracks only the in-flight action.
      onBusyChange(context.pending || (!recoveryOptions && context.blocked));
    };
    const ui={
      Section:{create({title,description}){
        const element=doc.createElement('section');element.className='panel';
        element.appendChild(text(doc,'h2','',title));
        if(description)element.appendChild(text(doc,'p','muted',description));
        const slot=doc.createElement('div');element.appendChild(slot);return {element,slot};
      }},
      DataTable:{render(slot,{columns,rows,emptyText}){
        slot.replaceChildren();
        if(!rows.length){slot.appendChild(text(doc,'p','muted',emptyText));return;}
        const wrap=doc.createElement('div');wrap.className='sheet';
        const table=doc.createElement('table');table.className='table';
        const thead=doc.createElement('thead'),hr=doc.createElement('tr');
        for(const c of columns)hr.appendChild(text(doc,'th','',c.label));
        thead.appendChild(hr);table.appendChild(thead);
        const tbody=doc.createElement('tbody');
        for(const row of rows){const tr=doc.createElement('tr');for(const c of columns)tr.appendChild(text(doc,'td','',c.format?c.format(row[c.key]):row[c.key]??'—'));tbody.appendChild(tr);}
        table.appendChild(tbody);wrap.appendChild(table);slot.appendChild(wrap);
      }}
    };
    context.authorizeDeclaration=async(op={})=>{
      const a=await jsonRequest(fetchFn,url+'/custody/actions');
      const capability=op.type==='receipt'?'receive':['control','verify','dispute'].includes(op.type)?'review':'declare';
      if(!current()||a?.market!==marketCode||a.actor?.id!==context.user.id||a.actor?.role!==context.user.role||a.actions?.[capability]!==true)throw Error('Autorité du geste de garde modifiée.');
    };
    context.reload=async({readOnly=false,message=''}={})=>{
      const [payload,authority]=await Promise.all([jsonRequest(fetchFn,url),jsonRequest(fetchFn,url+'/custody/actions')]);
      if(!current())return;
      if(payload?.scope?.code!==marketCode||authority?.market!==marketCode||!authority.actor?.id||
         (authority.actor.role==='agent_relais'?payload.scope.relay_scoped!==true:payload.scope.relay_scoped===true)||
         !['admin','finance','agent_relais','market_operator'].includes(authority.actor.role)||
         !['declare','receive','review','loss'].every(k=>typeof authority.actions?.[k]==='boolean')||
         !Array.isArray(payload.custody?.transfers)||!Array.isArray(payload.custody?.holders)||!Array.isArray(payload.deposits))
        throw Error('Périmètre de garde non disponible.');
      if(context.user.id && (context.user.id!==authority.actor.id || context.user.role!==authority.actor.role))throw Error('Session de garde modifiée.');
      context.user=authority.actor;
      let saved=null,central=false,storageError=null;
      if(recoveryOptions){
        try{
          if(!context.recovery)context.recovery=declarationRecovery({...recoveryOptions,fetch:fetchFn,actor:authority.actor.id,market:marketCode});
          saved=context.recovery.load();central=context.recovery.centralPending();
        }catch(e){storageError=e.message;}
        context.blocked=Boolean(saved||central||storageError||readOnly);
      }
      context.actions=(readOnly||context.blocked)?{declare:false,receive:false,review:false,loss:false}:authority.actions;
      root.replaceChildren();
      const feedback=text(doc,'p','v4-status',message);feedback.setAttribute('data-workspace-feedback','');feedback.setAttribute('role','status');root.appendChild(feedback);
      if(targetDeposit){
        const transfers=payload.custody.transfers.filter(row=>row.deposit_ref===targetDeposit);
        const deposits=payload.deposits.filter(row=>row.deposit_ref===targetDeposit);
        if(transfers.length>1||deposits.length>1)throw Error('Dossier ambigu.');
        if(transfers.length||deposits.length){
          const exact=doc.createElement('section');exact.className='panel';exact.setAttribute('data-recipe-deposit',targetDeposit);
          exact.appendChild(text(doc,'h2','','Dossier '+targetDeposit));root.appendChild(exact);
          if(transfers.length){renderTransferGestures(exact,doc,context,{...payload.custody,transfers});renderTransfers(exact,doc,transfers);}
          else renderDeposits(exact,ui,doc,{...payload,deposits},context);
        }else root.appendChild(text(doc,'p','muted','Dossier indisponible dans la lecture autorisée.'));
      }else{
        renderTransferGestures(root,doc,context,payload.custody);
        renderDepositCreation(root,ui,doc,payload,context);
        if((payload.deposits||[]).length)renderDeposits(root,ui,doc,payload,context);
        renderCustody(root,ui,doc,payload,context);
      }
      root.querySelectorAll('.kmc-workspace-table').forEach(n=>{n.className='table';});
      root.querySelectorAll('.kmc-workspace-table-wrap').forEach(n=>{n.className='sheet';});
      root.querySelectorAll('.kmc-workspace-empty').forEach(n=>{n.className='muted';});
      controls().forEach(n=>{n.className=String(n.className).includes('is-secondary')?'is-secondary':'primary';n.disabled=context.pending||context.blocked;});
      if(storageError)setFeedback(root,storageError+' · Aucune écriture de garde.','critical');
      else if(central)setFeedback(root,'Une décision centrale est en attente. Ouvrir Contre-écritures de garde pour la résoudre.','critical');
      else if(saved&&targetDeposit){setFeedback(root,'Une opération est déjà conservée. Revenez au poste Finance habituel pour la rapprocher avant toute nouvelle action.','critical');}
      else if(saved){
        const displayed=stableJson(saved);
        const description=saved.type
          ? ({control:'Contrôle',verify:'Vérification',dispute:'Contestation'}[saved.type]||(saved.body.outcome==='refused'?'Refus':'Réception'))+' conservé · '+saved.depositRef+' · '+(saved.body.controlled_kmf??saved.body.received_amount??'—')+' · Preuve '+(saved.body.proof_ref||'—')+' · Motif '+(saved.body.reason||saved.body.notes||'—')
          : 'Déclaration conservée : '+saved.body.declared_amount+' '+saved.body.declared_currency+' · '+(saved.body.recipient_user_id||saved.body.destination_id)+' · Référence '+(saved.body.reference||'—')+' · Régularisation '+(saved.body.regularizes_deposit_ref||'—');
        const summary=text(doc,'p','muted',description);
        root.appendChild(summary);
        const retry=text(doc,'button','primary',saved.type?(saved.receipt?'Relire le geste':'Reprendre le même geste'):(saved.receipt?'Relire la déclaration':'Reprendre la même déclaration'));
        retry.type='button';
        retry.addEventListener('click',async()=>{
          if(!current()||context.pending)return;
          context.pending=true;context.lock(true);retry.disabled=true;
          try{
            await context.recovery.withLock(async()=>{
              if(!current())return;
              const p=context.recovery.load();
              if(context.recovery.centralPending()||!p||stableJson(p)!==displayed){await context.reload({message:'Opération modifiée dans un autre onglet.'});return;}
              if(!p.receipt&&!confirm('Reprendre exactement ce geste ? '+description))return;
              const receipt=await context.recovery.resolve(p,()=>context.reload(),context.authorizeDeclaration);
              await context.reload({message:'Geste confirmé · '+receipt.deposit_ref});
            });
          }catch(e){setFeedback(root,e.message+' · Geste conservé.','critical');}
          finally{context.pending=false;context.lock(context.blocked);retry.disabled=false;}
        });
        root.appendChild(retry);
        if(!saved.receipt){
          const close=text(doc,'button','primary','Clôturer la clé sans écriture de garde');close.type='button';
          root.appendChild(text(doc,'p','muted','Rapprocher les mouvements physiques avant clôture. Ce geste ne décharge aucun détenteur et ne corrige aucun solde.'));
          close.addEventListener('click',async()=>{
            if(!current()||context.pending)return;
            context.pending=true;context.lock(true);close.disabled=true;
            try{
              await context.recovery.withLock(async()=>{
                if(!current())return;
                const p=context.recovery.load();
                if(!p||stableJson(p)!==displayed||context.recovery.centralPending()){await context.reload({message:'Opération modifiée dans un autre onglet.'});return;}
                if(!confirm('Clôturer définitivement cette clé ? Je confirme avoir rapproché les espèces réellement remises. Cette décision ne décharge aucun détenteur. '+description))return;
                const terminal=await context.recovery.close(p,()=>context.reload(),context.authorizeDeclaration);
                await context.reload({message:'Clé clôturée sans écriture · '+terminal.operation_key+'. Relire le dossier avant nouvelle décision.'});
              });
            }catch(e){setFeedback(root,e.message+' · Geste conservé.','critical');}
            finally{context.pending=false;context.lock(context.blocked);close.disabled=false;}
          });
          root.appendChild(close);
        }
      }
    };
    await context.reload();
    return {readOnly:()=>context.blocked};
  }

  return Object.freeze({ endpointFor, metricItems, mount, mountCustodyActions, declarationRecovery });
});
