/**
 * @komerce-arch
 * @role          canonical-finance-journal-workspace-ui
 * @domain        admin-dashboard
 * @layer         ui-orchestration
 * @criticality   high
 * @inputs        authenticated_accounting_operator, server_admin_context, financial_journal_projection
 * @outputs       canonical_accounting_journal_dom
 * @depends       /api/admin/workspaces/accounting/market/:marketCode/journal/*, finance-accounting-workspace
 * @used-by       canonical admin entrypoint
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      server_scope_is_authority, projection_only_no_business_recompute, eur_never_invented, not_double_entry
 * @impact-areas  admin-dashboard, accounting, finance
 * @version       2026-11
 *
 * Comptabilité : Synthèse | Journal | Rapprochements | Pièces justificatives.
 * Tout vient de la projection serveur du journal ; aucune règle financière n'est recalculée ici.
 */
'use strict';

(function initFinanceJournalWorkspace(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomerceCanonicalFinanceJournalWorkspace = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createFinanceJournalWorkspace() {
  const PREFIX = '/api/admin/workspaces/accounting/market/';
  const MARKET_CODE = /^[A-Z]{2}$/;
  const TABS = Object.freeze([
    { id: 'summary', label: 'Synthèse' },
    { id: 'movements', label: 'Journal' },
    { id: 'reconciliation', label: 'Rapprochements' },
    { id: 'documents', label: 'Pièces justificatives' },
    // Point d'entrée réel du responsable marché vers la réception des dépôts de caisse (garde des espèces).
    { id: 'custody', label: 'Garde des espèces & dépôts' },
  ]);

  function text(doc, tag, className, value) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    node.textContent = value == null ? '' : String(value);
    return node;
  }

  function endpointFor(marketCode, view, filters = {}) {
    const code = String(marketCode || '').trim().toUpperCase();
    if (!MARKET_CODE.test(code)) throw new Error('canonical_accounting_journal_market_required');
    const query = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => { if (value) query.set(key, value); });
    const suffix = query.toString();
    return `${PREFIX}${encodeURIComponent(code)}/journal/${view}${suffix ? `?${suffix}` : ''}`;
  }

  async function getJson(fetchFn, url) {
    const response = await fetchFn(url, { method: 'GET', credentials: 'include', headers: { Accept: 'application/json' } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Erreur HTTP ${response.status}`);
    return body;
  }

  const money = (value, currency) => `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value) || 0)} ${currency}`;
  const day = value => (value ? String(value).slice(0, 10) : '—');

  function table(doc, headers, rows, emptyMessage) {
    if (!rows.length) return text(doc, 'p', 'kmc-workspace-empty', emptyMessage);
    const wrap = doc.createElement('div');
    wrap.style.overflowX = 'auto';
    wrap.style.maxWidth = '100%';
    wrap.style.minWidth = '0';
    const node = doc.createElement('table');
    node.className = 'kmc-com-table';
    const head = doc.createElement('tr');
    headers.forEach(label => head.appendChild(text(doc, 'th', '', label)));
    const thead = doc.createElement('thead');
    thead.appendChild(head);
    node.appendChild(thead);
    const body = doc.createElement('tbody');
    rows.forEach(cells => {
      const tr = doc.createElement('tr');
      cells.forEach(cell => tr.appendChild(text(doc, 'td', '', cell)));
      body.appendChild(tr);
    });
    node.appendChild(body);
    wrap.appendChild(node);
    return wrap;
  }

  const nativeText = list => (list || []).map(item => money(item.total != null ? item.total : item.remaining_native, item.currency)).join(' · ');
  const eurBanner = (doc, eurComplete, count) => (eurComplete ? null : text(doc, 'p', 'kmc-workspace-note kmc-journal-eur-warning',
    `${count} mouvement(s) sans conversion EUR (taux indisponible) : totaux EUR partiels, jamais estimés.`));

  const RENDERERS = {
    summary(doc, host, data) {
      if (data.journal_empty) { host.appendChild(text(doc, 'p', 'kmc-workspace-empty', 'Le journal est vide : la projection est périodique, aucune donnée inventée.')); return; }
      const warning = eurBanner(doc, data.eur_complete, data.eur_unavailable_movements);
      if (warning) host.appendChild(warning);
      host.appendChild(table(doc, ['Mouvement', 'État', 'Nb', 'Montant EUR', 'Montants natifs'],
        data.lines.map(line => [line.label, line.state_label, line.movements,
          line.eur_unavailable > 0 && line.eur_total === 0 ? '—' : money(line.eur_total, '€'), nativeText(line.native)]),
        'Aucun mouvement sur la période.'));
      const nf = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      host.appendChild(table(doc, ['Niveau de coût', 'État', 'Nb', 'Montant EUR', 'Montants natifs'],
        (data.cost_levels || []).flatMap(level => (level.source_missing
          ? [[level.label, 'Non alimenté', '—', '—', 'Aucune source journalisée (jamais affiché comme 0)']]
          : level.states.map(item => [level.label, item.state_label, item.movements,
            item.eur_unavailable > 0 && item.eur_total === 0 ? '—' : `${nf.format(item.eur_total)} €${item.eur_unavailable > 0 ? ' (partiel)' : ''}`, nativeText(item.native)]))),
        'Aucun coût sur la période.'));
      const remaining = data.supplier_remaining_native || [];
      host.appendChild(text(doc, 'p', 'kmc-workspace-note', remaining.length
        ? `Restant à décaisser fournisseurs (natif, jamais additionné entre devises) : ${nativeText(remaining)}.`
        : 'Aucun restant à décaisser fournisseur sur la période.'));
      host.appendChild(text(doc, 'p', 'kmc-workspace-note', 'Journal de mouvements, pas une comptabilité en partie double.'));
    },
    movements(doc, host, data) {
      host.appendChild(table(doc, ['Date', 'Mouvement', 'Réf.', 'État', 'Natif', 'EUR', 'Pièces'],
        data.rows.map(row => [day(row.occurred_at), row.label, row.reference || '—', row.state_label,
          money(row.amount_native, row.currency), row.amount_eur == null ? '—' : money(row.amount_eur, '€'), row.documents]),
        'Aucun mouvement sur la période.'));
      host.appendChild(text(doc, 'p', 'kmc-workspace-note', `${data.rows.length} sur ${data.total} mouvement(s).`));
    },
    reconciliation(doc, host, data) {
      host.appendChild(text(doc, 'p', `kmc-workspace-note ${data.ok ? 'is-ok' : 'is-ko'}`,
        data.ok ? 'Journal réconcilié avec les sources métier.' : 'Écarts détectés entre le journal et les sources : à traiter avant toute validation.'));
      host.appendChild(table(doc, ['Contrôle', 'Journal', 'Source', 'Résultat'],
        data.checks.map(check => [check.label, check.journal, check.source, check.ok ? 'Conforme' : 'ÉCART']), 'Aucun contrôle.'));
    },
    documents(doc, host, data) {
      host.appendChild(table(doc, ['Date', 'Mouvement', 'Pièce', 'Référence', 'Montant natif'],
        data.documents.map(row => [day(row.occurred_at), row.label, row.doc_kind, row.doc_ref, money(row.amount_native, row.currency)]),
        'Aucune pièce rattachée sur la période.'));
      host.appendChild(text(doc, 'h3', 'kmc-workspace-subtitle', `Décaissements réglés sans pièce (${data.missing_documents.length})`));
      host.appendChild(table(doc, ['Date', 'Mouvement', 'Réf.', 'Montant natif'],
        data.missing_documents.map(row => [day(row.occurred_at), row.label, row.reference || '—', money(row.amount_native, row.currency)]),
        'Aucun décaissement réglé sans pièce.'));
    },
  };

  async function mount(options = {}) {
    const rootNode = options.root;
    const doc = options.document;
    const ui = options.ui;
    const fetchFn = options.fetch;
    if (!rootNode || !doc || !ui || typeof fetchFn !== 'function') throw new Error('canonical_accounting_journal_dependencies_missing');
    const resolved = options.contextContract.resolveMarketView(options.adminContext, options.requestedMarket);
    if (!resolved.marketCode) throw new Error('canonical_accounting_journal_market_required');
    const marketCode = resolved.marketCode;
    const now = new Date();
    const state = { tab: 'summary', from: new Date(now.getTime() - 30 * 86400000).toISOString().slice(0, 10), to: now.toISOString().slice(0, 10) };

    rootNode.className = 'kmc-operations-workspace';
    rootNode.setAttribute('data-workspace-kind', 'accounting-journal');
    rootNode.replaceChildren();
    const header = doc.createElement('header');
    header.className = 'kmc-workspace-header';
    header.setAttribute('data-dashboard-role', 'hero');
    const copy = doc.createElement('div');
    copy.appendChild(text(doc, 'span', 'kmc-workspace-kicker', 'COMPTABILITÉ'));
    copy.appendChild(text(doc, 'h1', 'kmc-workspace-title', 'Journal financier'));
    copy.appendChild(text(doc, 'p', 'kmc-workspace-subtitle', `${marketCode} · mouvements, rapprochements et pièces — natif conservé, pivot EUR`));
    header.appendChild(copy);
    rootNode.appendChild(header);

    const tabs = doc.createElement('div');
    tabs.className = 'kmc-workspace-tabs';
    tabs.setAttribute('role', 'tablist');
    rootNode.appendChild(tabs);
    const content = doc.createElement('div');
    content.setAttribute('data-journal-content', '');
    content.style.minWidth = '0';
    content.style.maxWidth = '100%';
    rootNode.appendChild(content);

    function drawTabs() {
      tabs.replaceChildren();
      TABS.forEach(item => {
        const button = text(doc, 'button', `kmc-workspace-tab${item.id === state.tab ? ' is-active' : ''}`, item.label);
        button.type = 'button';
        button.setAttribute('role', 'tab');
        button.setAttribute('aria-selected', item.id === state.tab ? 'true' : 'false');
        button.setAttribute('data-journal-tab', item.id);
        button.addEventListener('click', () => { state.tab = item.id; load(); });
        tabs.appendChild(button);
      });
    }

    async function load() {
      drawTabs();
      content.replaceChildren();
      ui.UIState.render(content, 'loading', 'Chargement…');
      try {
        if (state.tab === 'custody') {
          const custodyView = options.accountingWorkspace
            || (typeof globalThis !== 'undefined' ? globalThis.KomerceCanonicalFinanceAccountingWorkspace : null);
          if (!custodyView) throw new Error('canonical_accounting_custody_module_missing');
          content.replaceChildren();
          await custodyView.mount({ ...options, root: content });
          return;
        }
        const data = await getJson(fetchFn, endpointFor(marketCode, state.tab, { from: state.from, to: state.to }));
        content.replaceChildren();
        RENDERERS[state.tab](doc, content, data);
      } catch (error) {
        ui.UIState.render(content, 'error', error.message);
      }
    }
    await load();
    return { reload: load };
  }

  // Central B4 workstation, separate from the market journal. No provider
  // request is initiated here; the existing supplier settlement writer records
  // a debit/refund already attested by its evidence.
  // Finance centrale : une opération par acteur, indépendamment du marché
  // affiché. La preuve d'origine et les montants natifs ne sont jamais recalculés.
  const supplierUuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
  const supplierDecimal=v=>typeof v==='string'&&/^\d{1,18}(?:\.\d{1,4})?$/.test(v);
  const supplierMoney=v=>supplierDecimal(v)?v.replace(/^0+(?=\d)/,'').replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,''):null;
  const supplierDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
  function supplierBodyValid(b){
    if(!b||Object.keys(b).sort().join(',')!=='amount_currency,currency,debit_amount,debit_at,debit_currency,fee_amount,fee_currency,idempotency_key,kind,proof_ref')return false;
    const c=['EUR','USD','AED','CNY','KMF','XAF','DJF'];
    const minor={EUR:2,USD:2,AED:2,CNY:2,KMF:0,XAF:0,DJF:0};
    const native=(value,currency)=>supplierMoney(value)!==null&&(supplierMoney(value).split('.')[1]||'').length<=minor[currency];
    return ['payment','goods_refund','fee_refund','other_refund'].includes(b.kind)&&/^[A-Z]{3}$/.test(b.currency)&&c.includes(b.debit_currency)&&c.includes(b.fee_currency)&&
      ['amount_currency','debit_amount','fee_amount'].every(k=>supplierMoney(b[k])!==null)&&supplierMoney(b.amount_currency)!=='0'&&supplierMoney(b.debit_amount)!=='0'&&
      native(b.debit_amount,b.debit_currency)&&native(b.fee_amount,b.fee_currency)&&
      (b.kind==='payment'||supplierMoney(b.fee_amount)==='0')&&supplierDate(b.debit_at)!==null&&Date.parse(b.debit_at)<=Date.now()&&
      typeof b.proof_ref==='string'&&b.proof_ref.trim()===b.proof_ref&&b.proof_ref.length>0&&b.proof_ref.length<=189&&(b.idempotency_key==='finance-ui:'+b.proof_ref||(typeof b.idempotency_key==='string'&&b.idempotency_key.startsWith('finance-ui:op:')&&supplierUuid(b.idempotency_key.slice(14))));
  }
  function supplierReceiptMatches(r,op){
    const b=op.body;
    return !!r&&supplierUuid(r.id)&&r.supplier_execution_payment_id===op.paymentId&&r.recorded_by===op.actor&&
      ['kind','currency','debit_currency','fee_currency','proof_ref','idempotency_key'].every(k=>r[k]===b[k])&&
      ['amount_currency','debit_amount','fee_amount'].every(k=>supplierMoney(r[k])===supplierMoney(b[k]))&&
      supplierDate(r.debit_at)===supplierDate(b.debit_at)&&(r.notes==null||r.notes==='')&&
      supplierMoney(r.amount_kmf)!==null&&supplierMoney(r.fees_kmf)!==null;
  }
  function supplierRecovery({storage,locks,actor,request}){
    if(!storage||!locks?.request||!supplierUuid(actor))throw Error('Reprise persistante Finance indisponible.');
    const key='komerce:v43:supplier-finance:'+actor;
    const prefix='/api/purchasing/supplier-payments';
    const valid=p=>p&&p.actor===actor&&supplierUuid(p.paymentId)&&supplierBodyValid(p.body)&&(p.receipt===null||supplierReceiptMatches(p.receipt,p));
    const load=()=>{const raw=storage.getItem(key);if(raw===null)return null;const p=JSON.parse(raw);if(!valid(p))throw Error('Preuve locale Finance invalide.');return p;};
    const save=p=>storage.setItem(key,JSON.stringify(p));
    const create=(paymentId,body)=>{
      const p={actor,paymentId,body:JSON.parse(JSON.stringify(body)),receipt:null};
      if(!valid(p))throw Error('Règlement invalide : vérifier les champs natifs et la preuve.');
      if(load())throw Error('Un règlement précédent doit être résolu.');
      save(p);return p;
    };
    async function resolve(p,authorize,reload){
      if(!valid(p)||JSON.stringify(load())!==JSON.stringify(p))throw Error('Règlement local modifié.');
      await authorize();
      const url=prefix+'/'+encodeURIComponent(p.paymentId)+'/finance-settlements';
      if(!p.receipt){
        const result=await request(url,p.body,{'X-Finance-Actor':actor});
        if(typeof result?.idempotent_replay!=='boolean'||!supplierReceiptMatches(result.settlement,p))throw Error('Accusé de règlement incohérent.');
        p={...p,receipt:result.settlement};save(p);
      }
      const proof=await request(url+'/'+encodeURIComponent(p.receipt.id));
      if(!supplierReceiptMatches(proof?.settlement,p)||proof.settlement.id!==p.receipt.id||
        supplierMoney(proof.settlement.amount_kmf)!==supplierMoney(p.receipt.amount_kmf)||
        supplierMoney(proof.settlement.fees_kmf)!==supplierMoney(p.receipt.fees_kmf))throw Error('Preuve de règlement incohérente.');
      await reload();
      if(JSON.stringify(load())!==JSON.stringify(p))throw Error('Preuve locale Finance modifiée.');
      storage.removeItem(key);return p.receipt;
    }
    async function close(p,authorize,reload){
      if(!valid(p)||p.receipt||JSON.stringify(load())!==JSON.stringify(p))throw Error('Règlement local modifié ou déjà confirmé.');
      await authorize();
      const url=prefix+'/'+encodeURIComponent(p.paymentId)+'/finance-settlements/close';
      const out=await request(url,{acknowledgement:'EXTERNAL_ACTION_RECONCILED',content:p.body},{'X-Finance-Actor':actor});
      const t=out?.terminal,q=t?.request,b=p.body;
      if(t?.status!=='CLOSED_NOT_EXECUTED'||t.actor_id!==actor||t.payment_id!==p.paymentId||t.operation_key!==b.idempotency_key||
         !Number.isFinite(Date.parse(t.closed_at))||!q||q.actor!==actor||q.payment_id!==p.paymentId||
         !['kind','currency','debit_currency','fee_currency','proof_ref','idempotency_key'].every(k=>q[k]===b[k])||
         !['amount_currency','debit_amount','fee_amount'].every(k=>supplierMoney(q[k])===supplierMoney(b[k]))||
         supplierDate(q.debit_at)!==supplierDate(b.debit_at))throw Error('Accusé terminal fournisseur incohérent.');
      await reload();await authorize();
      if(JSON.stringify(load())!==JSON.stringify(p))throw Error('Preuve locale Finance modifiée.');
      storage.removeItem(key);return t;
    }
    return {load,create,resolve,close,withLock:fn=>locks.request(key,{mode:'exclusive'},fn)};
  }

  async function mountSupplierPayments({root,document:doc,fetch:fetchFn,user,variant='canonical',postLayout=false,recoveryOptions,onBusyChange=()=>{}}={}) {
    if(user?.role!=='finance')return;
    const prefix='/api/purchasing/supplier-payments';
    const v43=variant==='v43', cls=(canonical,compact)=>v43?compact:canonical;
    let offset=0,pending=false,seq=0,blocked=false;
    let submitControls=[],recovery=null,actor=null,selectedPayment=null;
    const globalTaskUi=postLayout&&v43?await (()=>globalThis.KomerceGlobalTaskLease?Promise.resolve(globalThis.KomerceGlobalTaskLease):new Promise((resolve,reject)=>{const script=doc.createElement('script');script.src='/dashboards/canonical/js/global-task-lease-ui.js';script.onload=()=>resolve(globalThis.KomerceGlobalTaskLease);script.onerror=()=>reject(Error('Réservation indisponible.'));doc.head.append(script);}))():null;
    const leasePanels=new Map();
    const leaseFor=id=>leasePanels.get(id);
    function financeLeaseGate(){if(!globalTaskUi){financeLeaseGate();return;}for(const [id,p] of leasePanels){if(p.submit)p.submit.disabled=pending||(!p.recovery&&blocked)||!p.lease.mine();}}
    const split=v43&&postLayout===true;
    async function request(url,body,headers={}) {
      const target=String(url).match(/^\/api\/purchasing\/supplier-payments\/([^/]+)\/finance-settlements$/);
      if(globalTaskUi&&body&&target){const entry=leaseFor(decodeURIComponent(target[1]));if(!entry?.lease.mine())throw Error('Prenez en charge ce règlement.');headers={...headers,'X-Hub-Task-Session':entry.lease.token};}
      const r=await fetchFn(url,{method:body?'POST':'GET',credentials:'include',cache:'no-store',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
      const data=await r.json().catch(()=>({}));
      if(!r.ok)throw Object.assign(new Error(data.error||'HTTP '+r.status),{status:r.status});
      return data;
    }
    const identity={};root.__supplierFinanceIdentity=identity;
    const current=()=>root.__supplierFinanceIdentity===identity&&root.isConnected!==false;
    async function authorize(){
      const me=await request('/api/auth/me'),caps=await request('/api/market-delegation/session/capabilities');
      if(!current()||!supplierUuid(me?.id)||me.role!=='finance'||caps?.role!=='finance'||caps.financePosting!==true||(actor&&actor!==me.id))throw Error('Autorité Finance centrale modifiée.');
      actor=me.id;
      if(!recovery){if(typeof recoveryOptions?.uuid!=='function')throw Error('Clé de reprise Finance indisponible.');recovery=supplierRecovery({...recoveryOptions,actor,request});}
    }
    async function load(message='') {
      const n=++seq;
      if(v43)await authorize();
      const data=await request(prefix+'/finance-queue?limit=50&offset='+offset);
      if(!current()||n!==seq)return;
      if(!Array.isArray(data.payments))throw new Error('File Finance non projetée.');
      const saved=v43?recovery.load():null;
      blocked=!!saved;
      for(const p of leasePanels.values())p.lease.dispose();leasePanels.clear();
      root.replaceChildren();
      submitControls=[];
      if(!split)root.appendChild(text(doc,'h2',cls('kmc-workspace-title',''),'Règlements fournisseurs — Finance centrale'));
      root.appendChild(text(doc,'p',cls('kmc-workspace-note','muted'),'Constater un débit déjà vérifié, après engagement et autorisation Hub. Aucun paiement externe déclenché.'));
      const feedback=text(doc,'p',cls('kmc-workspace-note','v4-status'),message);feedback.setAttribute('role','status');root.appendChild(feedback);
      if(saved){
        const desc=saved.body.kind+' · Paiement '+saved.paymentId+' · '+saved.body.amount_currency+' '+saved.body.currency+' · Débit '+saved.body.debit_amount+' '+saved.body.debit_currency+' · Frais '+saved.body.fee_amount+' '+saved.body.fee_currency+' · Date '+saved.body.debit_at+' · Preuve '+saved.body.proof_ref;
        root.appendChild(text(doc,'p','muted','Règlement conservé : '+desc));
        const retry=text(doc,'button','primary',saved.receipt?'Relire le règlement':'Confirmer le même règlement');retry.type='button';
        const displayed=JSON.stringify(saved);
        retry.addEventListener('click',async()=>{
          if(pending||!current())return;
          pending=true;retry.disabled=true;onBusyChange(true);
          try{
            await recovery.withLock(async()=>{
              if(!current())return;
              const p=recovery.load();
              if(!p||JSON.stringify(p)!==displayed){await load('Règlement modifié dans un autre onglet.');return;}
              if(!p.receipt&&!recoveryOptions.confirm('Reprendre exactement ce règlement ? '+desc))return;
              const receipt=await recovery.resolve(p,authorize,()=>load());
              await load('Règlement enregistré · '+receipt.id+' · preuve '+receipt.proof_ref+'.');
            });
          }catch(err){feedback.textContent=err.message+' · Règlement conservé.';}
          finally{pending=false;retry.disabled=false;onBusyChange(false);financeLeaseGate();}
        });
        root.appendChild(retry);
        if(!saved.receipt){
          if(globalTaskUi){const box=doc.createElement('div');root.append(box);retry.disabled=true;
          const lease=globalTaskUi.attach({host:box,url:prefix+'/'+encodeURIComponent(saved.paymentId)+'/task-lease',fetcher:fetchFn,controls:()=>[retry],busy:()=>pending,onChange:own=>{retry.disabled=pending||!own;}});
          leasePanels.set(saved.paymentId,{lease,submit:retry,recovery:true});}
          const close=text(doc,'button','primary','Clôturer la clé sans règlement');close.type='button';
          root.appendChild(text(doc,'p','muted','Clôture de la clé uniquement après rapprochement bancaire. Elle n’annule aucun débit ni remboursement externe.'));
          close.addEventListener('click',async()=>{
            if(pending||!current())return;pending=true;close.disabled=true;onBusyChange(true);
            try{
              await recovery.withLock(async()=>{
                if(!current())return;const p=recovery.load();
                if(!p||JSON.stringify(p)!==displayed){await load('Règlement modifié dans un autre onglet.');return;}
                if(!recoveryOptions.confirm('Clôturer définitivement la clé ? Je confirme avoir rapproché le fait bancaire. Aucun débit externe n’est annulé ; ne pas le répéter. '+desc))return;
                const terminal=await recovery.close(p,authorize,()=>load());
                await load('Clé clôturée sans règlement · '+terminal.operation_key+'. Relire le dossier avant nouvelle décision.');
              });
            }catch(err){feedback.textContent=err.message+' · Règlement conservé.';}
            finally{pending=false;close.disabled=false;onBusyChange(false);}
          });
          root.appendChild(close);
        }
      }
      const entries=[];
      const workbench=split?doc.createElement('div'):null;
      const queue=split?doc.createElement('div'):null, detail=split?doc.createElement('div'):null;
      if(split){
        workbench.className='v44-native-workbench';queue.className='v44-native-queue';detail.className='v44-native-detail';
        queue.setAttribute('aria-label','File des règlements fournisseurs');detail.setAttribute('aria-label','Dossier sélectionné');
        queue.appendChild(text(doc,'h3','','Règlements fournisseurs · '+data.payments.length+' sur cette page'));
        workbench.append(queue,detail);root.appendChild(workbench);
      }
      function selectPayment(id){
        if(!split||pending||!current())return;
        if(selectedPayment!==id&&leaseFor(selectedPayment)?.lease.mine())return;
        selectedPayment=id;
        void leaseFor(id)?.lease.refresh();
        for(const entry of entries){const active=entry.id===id;entry.card.hidden=!active;entry.button.setAttribute('aria-pressed',String(active));}
      }
      for(const row of data.payments||[]) {
        const card=doc.createElement('section');card.className=cls('kmc-workspace-section','card');
        card.appendChild(text(doc,'h3',cls('kmc-workspace-subtitle',''),row.supplier_name+' · '+(row.payment_ref||row.id)));
        card.appendChild(text(doc,'p','', 'Attendu : '+row.expected_amount+' '+row.currency+' · Consigné : '+row.recorded_amount+' '+row.currency));
        // La route dossier PO est réservée à Achats/Hub. En V43 Finance
        // conserve l'identité et les preuves projetées par sa propre file.
        if(v43)card.appendChild(text(doc,'p','muted','PO : '+(row.purchase_order_id||'Non projeté')));
        else {
          const po=text(doc,'a','kmc-workspace-action','Dossier PO / preuves');
          po.href='/admin/workspaces/purchasing?po='+encodeURIComponent(row.purchase_order_id);card.appendChild(po);
        }
        const proofNote=text(doc,'p',cls('kmc-workspace-note','muted'),'Engagement : '+(row.commitment_proof||'absent')+' · Autorisation : '+(row.authorization_proof||'absente'));
        if(split){const proofs=doc.createElement('details');proofs.append(text(doc,'summary','','Engagement et autorisation'),proofNote);card.appendChild(proofs);}
        else card.appendChild(proofNote);
        if(row.can_record===true&&!blocked){
          const form=doc.createElement('form');
          form.setAttribute('data-finance-supplier-settlement', '');
          if(v43)form.className='v4-form';
          if(split){form.dataset.v44FinanceSettlement='';card.appendChild(text(doc,'p','muted','Consigner un fait bancaire déjà constaté. Aucun débit externe n’est déclenché.'));}
          const fields={};
          const add=(name,label,opts={})=>{
            const wrap=text(doc,'label','',label);
            const el=doc.createElement(opts.choices?'select':'input');el.name=name;el.required=opts.required!==false;
            if(opts.choices)for(const [v,l] of opts.choices){const option=text(doc,'option','',l);option.value=v;el.appendChild(option);}
            else {el.type='text';if(opts.decimal)el.inputMode='decimal';}
            wrap.appendChild(el);form.appendChild(wrap);fields[name]=el;
          };
          add('kind','Nature',{choices:[['payment','Débit'],['goods_refund','Remboursement marchandise'],['fee_refund','Remboursement frais'],['other_refund','Autre remboursement']]});
          add('amount_currency','Montant '+row.currency,{decimal:true});
          const currencies=['EUR','USD','AED','CNY','KMF','XAF','DJF'].map(c=>[c,c]);
          add('debit_currency','Devise réellement débitée',{choices:currencies});
          add('debit_amount','Montant réellement débité hors frais',{decimal:true});
          add('fee_currency','Devise des frais',{choices:currencies});
          add('fee_amount','Frais réels',{decimal:true,required:false});
          add('debit_at','Date de valeur (ISO avec fuseau, ex. 2026-01-01T10:00:00Z)');
          add('proof_ref','Référence unique du relevé / reçu');
          const submit=text(doc,'button',cls('kmc-workspace-action','primary'),'Consigner le règlement');submit.type='submit';form.appendChild(submit);submitControls.push(submit);
          let lease=null;if(globalTaskUi){const holder=doc.createElement('div');card.append(holder);submit.disabled=true;
          lease=globalTaskUi.attach({host:holder,url:prefix+'/'+encodeURIComponent(row.id)+'/task-lease',fetcher:fetchFn,controls:()=>[submit],busy:()=>pending,onChange:own=>{submit.disabled=pending||blocked||!own;}});
          leasePanels.set(row.id,{lease,submit});}
          form.addEventListener('submit',async e=>{
            e.preventDefault();if(pending||blocked||!current()||(globalTaskUi&&!lease?.mine()))return;
            const proof=fields.proof_ref.value.trim();if(!proof)return;
            pending=true;onBusyChange(true);submitControls.forEach(b=>{b.disabled=true;});
            const body=Object.freeze({kind:fields.kind.value,currency:row.currency,amount_currency:fields.amount_currency.value,debit_currency:fields.debit_currency.value,debit_amount:fields.debit_amount.value,fee_currency:fields.fee_currency.value,fee_amount:fields.fee_amount.value||'0',debit_at:fields.debit_at.value,proof_ref:proof,idempotency_key:v43?'finance-ui:op:'+recoveryOptions.uuid():'finance-ui:'+proof});
            const url=prefix+'/'+encodeURIComponent(row.id)+'/finance-settlements';
            if(v43){
              try{
                await recovery.withLock(async()=>{
                  if(!current())return;
                  await authorize();
                  if(recovery.load()){await load('Un règlement précédent doit être résolu.');return;}
                  if(!supplierBodyValid(body)||!supplierUuid(row.id))throw Error('Règlement invalide : vérifier les champs natifs et la preuve.');
                  if(!recoveryOptions.confirm('Consigner '+body.kind+' · '+body.amount_currency+' '+body.currency+' · Débit '+body.debit_amount+' '+body.debit_currency+' · Frais '+body.fee_amount+' '+body.fee_currency+' · Date '+body.debit_at+' · Preuve '+proof+' ?'))return;
                  const op=recovery.create(row.id,body);
                  const receipt=await recovery.resolve(op,authorize,()=>load());
                  await load('Règlement enregistré · '+receipt.id+' · preuve '+receipt.proof_ref+'.');
                });
              }catch(err){
                try{await load(err.message);}catch(_){blocked=true;feedback.textContent=err.message+' · Ne pas renouveler le règlement.';}
              }finally{pending=false;onBusyChange(false);financeLeaseGate();}
              return;
            }
            let receipt=null,retry=null;
            // Une relecture du total ne prouve pas l'acte. Seul l'accusé
            // du writer canonique (création ou rejeu identique) le confirme.
            async function attest(){
              const result=await request(url,body);
              const s=result?.settlement;
              if(!s?.id || s.supplier_execution_payment_id!==row.id ||
                 s.idempotency_key!==body.idempotency_key || s.proof_ref!==body.proof_ref ||
                 s.kind!==body.kind || s.currency!==body.currency ||
                 typeof result.idempotent_replay!=='boolean')throw Error('Accusé de règlement non exploitable');
              receipt=s;
            }
            const refresh=async()=>load('Règlement enregistré · '+receipt.id+' · preuve '+receipt.proof_ref+'.');
            const recover=message=>{
              blocked=true;feedback.textContent=message;
              submitControls.forEach(b=>{b.disabled=true;});
              if(retry)return;
              retry=text(doc,'button',cls('kmc-workspace-action','back'),'');
              retry.type='button';
              retry.addEventListener('click',async()=>{
                if(pending||!current())return;
                pending=true;onBusyChange(true);retry.disabled=true;
                try{
                  // Reprise volontaire, sans changer un seul champ ni la clé.
                  // Le serveur revalide le grant B4 et l'identité du règlement.
                  if(!receipt)await attest();
                  retry.textContent='Relire la file Finance';
                  await refresh();
                }catch(err){
                  feedback.textContent=receipt
                    ? 'Règlement confirmé · '+receipt.id+' ; relecture indisponible. Écritures bloquées.'
                    : 'Règlement non confirmé. '+err.message+' · Ne pas modifier la preuve ; reprendre le même règlement.';
                }finally{
                  pending=false;onBusyChange(blocked);retry.disabled=false;
                }
              });
              retry.textContent=receipt?'Relire la file Finance':'Confirmer le même règlement';
              root.appendChild(retry);
            };
            try{
              await attest();
              try{await refresh();}catch(_){recover('Règlement confirmé · '+receipt.id+' ; actualisation indisponible. Relire avant toute nouvelle écriture.');}
            }catch(err){
              if(Number.isInteger(err.status)&&err.status>=400&&err.status<500&&err.status!==408)feedback.textContent=err.message;
              else recover('Résultat non confirmé. Confirmer le même règlement, avec sa preuve et sa clé inchangées. Aucun nouveau débit externe.');
            }finally{pending=false;onBusyChange(blocked);if(!blocked)financeLeaseGate();}
          });
          card.appendChild(form);
        }else card.appendChild(text(doc,'p',cls('kmc-workspace-note','muted'),'Action indisponible : autorisation, séparation des acteurs ou preuve de débit non établie.'));
        if(split){
          const button=text(doc,'button','v44-native-record',row.payment_ref||row.id);button.type='button';
          button.appendChild(text(doc,'span','muted',row.supplier_name+' · '+row.expected_amount+' '+row.currency));
          button.addEventListener('click',()=>selectPayment(row.id));queue.appendChild(button);detail.appendChild(card);
          entries.push({id:row.id,button,card});
        }else root.appendChild(card);
      }
      if(split){
        if(!entries.length){selectedPayment=null;detail.appendChild(text(doc,'p','muted','Aucun règlement dans la file projetée.'));}
        else{
          // Refreshes can run while a settlement is pending; initialize the DOM
          // without invoking a user selection or changing the recovery lock.
          if(!entries.some(entry=>entry.id===selectedPayment))selectedPayment=entries[0].id;
          for(const entry of entries){const active=entry.id===selectedPayment;entry.card.hidden=!active;entry.button.setAttribute('aria-pressed',String(active));}
        }
      }
      const p=data.pagination||{};const count=(data.payments||[]).length;
      const nav=doc.createElement('nav');if(v43)nav.className='toolbar';
      for(const [label,start,disabled] of [['Précédent',Math.max(0,offset-50),offset===0],['Suivant',offset+50,count<50||(p.total!=null&&offset+count>=p.total)]]) {
        const b=text(doc,'button',cls('kmc-workspace-action','back'),label);b.type='button';b.disabled=disabled;
        b.addEventListener('click',async()=>{
          if(disabled||pending||blocked||!current())return;
          const previous=offset;
          pending=true;onBusyChange(true);submitControls.forEach(x=>{x.disabled=true;});
          offset=start;
          try{await load();}catch(err){offset=previous;feedback.textContent=err.message;}
          finally{pending=false;onBusyChange(blocked);if(!blocked)financeLeaseGate();}
        });nav.appendChild(b);
      }
      root.appendChild(nav);
      if(!v43)blocked=false;
    }
    try{await load();}catch(err){if(current()){root.replaceChildren();root.appendChild(text(doc,'p',cls('kmc-workspace-note','note'),err.message));}}
    return {reload:load};
  }

  return Object.freeze({ endpointFor, mount, mountSupplierPayments, supplierRecovery, TABS });
});
