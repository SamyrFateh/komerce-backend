/* V44-M1: presentation only; authorized destinations and navigation come from R0. */
(function (root) {
  'use strict';
  const shortcuts = {
    admin: ['orders', 'ops'],
    market_operator: ['orders', 'action'],
    agent_hub: ['hub', 'action'],
    agent_relais: ['relay', 'action'],
    agent_transitaire: ['shipping', 'action'],
    finance: ['cash', 'action'],
    sourcing: ['sourcing', 'catalog'],
    support: ['action', 'orders'],
  };

  function model(groups, destinations, actor, home) {
    const allowed = new Set(destinations);
    const seen = new Set();
    const menu = groups.map(group => ({
      ...group, keys: group.keys.filter(key => {
        if (!allowed.has(key) || seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    })).filter(group => group.keys.length);
    const landing = allowed.has(home) ? home : menu[0]?.keys[0];
    const quick = [...new Set([...(shortcuts[actor] || []), ...seen])]
      .filter(key => seen.has(key) && key !== landing).slice(0, 2);
    return { menu, landing, quick };
  }

  // Only V44-owned, same-origin consultation workspaces; physical posts remain M3.
  const consultation = new Set(['orders','clients','action','ops','purchase','sourcing','catalog','stock',
    'cash','eco','pilot','commerce','markets','users','providers','settings','docs','communications','relay']);
  function scannerAllowed(actor, destinations) {
    const required = { agent_hub:'hub', agent_relais:'relay', agent_transitaire:'shipping' };
    return Object.hasOwn(required, actor) && destinations.includes(required[actor]);
  }
  function physicalFrameAllowed(mode, page, actor, destinations) {
    return mode === page && destinations.includes(page) &&
      (mode === 'hub' && ['admin','agent_hub','market_operator'].includes(actor) ||
       mode === 'relay' && actor === 'agent_relais');
  }
  // The R0 Hub consultation reader is not a physical post. Keep its exact
  // route, current destination and role contract separate from srcdoc writers.
  function hubConsultationAllowed(key, page, actor, destinations, pathname) {
    return key === 'hub' && page === key && destinations.includes(key) &&
      ['agent_relais','finance','sourcing','support'].includes(actor) &&
      pathname === '/dashboards/v43/hub/index.html';
  }
  function workspacePath(key, pathname) {
    return consultation.has(key) && pathname === '/dashboards/v43/' +
      (key === 'cash' ? 'finance' : key) + '/index.html';
  }

  // A heading belongs to one layer. Keep the live reader's heading (and scope)
  // for these workspaces, but never suppress a shell heading containing actions.
  const readerHeading = new Set(['clients','cash','eco']);
  // D2: only literal duplicate copy is suppressed; context, controls and
  // unique summaries remain visible. These readers were observed in #5750.
  const repeatedReaderHeading = new Set(['pilot','action','ops','stock','users','providers','settings','docs','communications']);
  function sameHeadingText(left,right) {
    const normalize = value => String(value ?? '').normalize('NFC').replace(/\s+/gu,' ').trim();
    const text = normalize(left);
    return Boolean(text && text === normalize(right));
  }
  // A queued observer can outlive an iframe's previous document, even
  // when the iframe element itself is reused for another navigation.
  function liveWorkspaceDocument(frame,doc,host) {
    return Boolean(frame?.isConnected && host && frame.parentElement === host &&
      doc?.body && doc.defaultView && frame.contentDocument === doc);
  }
  function markDuplicateCopy(shell,reader) {
    if (!shell) return;
    const visible = el => Boolean(el?.isConnected && el.getClientRects().length &&
      el.ownerDocument.defaultView?.getComputedStyle(el).visibility === 'visible');
    for (const selector of ['h1','.sub']) {
      const outer = shell.querySelector(selector);
      const inner = reader?.querySelector(selector);
      if (!outer) continue;
      const interactive = outer.matches('a,button,input,select,textarea,[role=button]') ||
        outer.querySelector('a[href],button,input,select,textarea,[role=button],[tabindex],[contenteditable]');
      outer.toggleAttribute('data-v44-duplicate-copy',Boolean(!interactive && visible(inner) &&
        sameHeadingText(outer.textContent,inner.textContent)));
    }
  }
  function sourcingFramePath(pathname,search) {
    return pathname === '/dashboards/v43/sourcing/index.html' &&
      ['overview','passages'].includes(new URLSearchParams(search).get('v44_tab'));
  }
  const embeddedSourcingCss = `
    /* Compact moves the reader's tabs INTO the heading after render.
       Hide only duplicated copy and that exact navigation, never the header
       as a whole when it contains unique context, actions or return controls. */
    #main > .sl-root > .heading > div:has(> h1) > :is(h1,.sub):not(:has(button,a[href],input,select,textarea,[role=button])) { display:none; }
    #main > .sl-root > nav.tabs[aria-label="Rubriques Sourcing"],
    #main > .sl-root > .heading > nav.tabs[aria-label="Rubriques Sourcing"] { display:none; }
    #main > .sl-root > .heading:not(:has(:is(button,a[href],input,select,textarea,[role=button],.pill):not(nav.tabs[aria-label="Rubriques Sourcing"] *))) {
      min-height:0; margin:0; padding:0; gap:0;
    }
  `;
  // Some canonical action panels are appended after main, not inside it.
  // Limit the mobile adapter to known reader roots; never wrap shell/nav tables.
  const tableScopeSelector = 'main table, #app table, #other-actions table, #rm-client-case table, #rm-pricing-actions table, #rm-structure-actions table';
  const componentCss = `
@media (max-width:767px) {
  html.km-mobile-components :is(main, #app) { min-width:0; max-width:100%; overflow-wrap:anywhere; }
  html.km-mobile-components :is(main, #app) :is(.heading,.toolbar,.tabs,.v4-period,.cg-row,.sl-row,.km-compact-context,.cc-filters) {
    flex-wrap:wrap; gap:8px; min-width:0;
  }
  html.km-mobile-components :is(main, #app) :is(.heading,.toolbar,.cc-filters,.sl-row,.row,.sl-filters) > * { min-width:0; max-width:100%; }
  html.km-mobile-components :is(main, #app) :is(.sl-flow,.overview-kpis,.op-types) {
    grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px;
  }
  /* Six desktop workflow phases must wrap as readable cards, not narrow
     columns of vertically broken words. No state/filter button is removed. */
  html.km-mobile-components main .ops52-flow {
    grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr));
    gap:var(--km-space-sm,8px);
  }
  html.km-mobile-components main .ops52-col { min-width:0; max-width:100%; }
  html.km-mobile-components main .ops52-col::after { content:none; }
  html.km-mobile-components main .ops52-identity { flex-wrap:wrap; align-items:flex-start; min-width:0; }
  html.km-mobile-components main .ops52-identity .ops52-number { flex:none; }
  html.km-mobile-components main .ops52-identity b { flex:1 1 5rem; min-width:0; overflow-wrap:break-word; }
  html.km-mobile-components main .ops52-countline { min-width:0; gap:var(--km-space-xs,4px); }
  html.km-mobile-components :is(main, #app) .sl-flow button {
    min-width:0; max-width:100%; flex-wrap:wrap; overflow-wrap:anywhere; text-align:left;
  }
  html.km-mobile-components :is(main, #app) :is(.workspace,.two,.centers,.allocation-row) {
    grid-template-columns:minmax(0,1fr);
  }
  html.km-mobile-components :is(main, #app) :is(.workspace,.workspace aside,.content,#root,#context,.sl-filters,.sl-table-wrap,.tablewrap,.sheet) {
    min-width:0; max-width:100%; box-sizing:border-box;
  }
  html.km-mobile-components main .workspace aside { position:static; width:auto; }
  html.km-mobile-components main #context { flex-wrap:wrap; }
  html.km-mobile-components :is(main, #app) :is(.sl-table-wrap,.tablewrap,.sheet) {
    overflow-x:auto; overscroll-behavior-x:contain;
  }
  html.km-mobile-components :is(main, #app) :is(.allocation-row,.allocation-amount,.allocation-track) {
    grid-column:auto; grid-row:auto; min-width:0;
  }
  html.km-mobile-components :is(main, #app) :is(.sl-filters input,.sl-filters select,.toolbar input) {
    min-width:0; max-width:100%;
  }
  html.km-mobile-components :is(main, #app) .heading > :is(h1, :has(> h1)) {
    flex:1 0 100%;
  }
  html.km-mobile-components :is(main, #app) :is(.columns,.record-grid,.record-summary,.record-facts,.preview-layout,.mission-strip,.v4-period-pair,.sl-two,.sl-source-grid,.cg-layout,.cg-field-grid,.cg-facts,.cg-tax,.mk43 .split,.mk43 .fields,.mk43 .facts) {
    grid-template-columns:minmax(0,1fr);
  }
  html.km-mobile-components :is(main, #app) :is(.grid,.v4-pilot .grid,.sl-metrics,.cg-metrics,.mk43 .metrics) {
    grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px;
  }
  html.km-mobile-components :is(main, #app) :is(.panel,.card,.sheet,.cg-panel,.sl-metric,.cg-metric) {
    min-width:0; max-width:100%; overflow-wrap:anywhere;
  }
  html.km-mobile-components :is(main, #app, #other-actions, dialog) :is(button,select,input:not([type=checkbox]):not([type=radio]):not([type=hidden]),textarea) {
    min-height:44px; min-width:min(44px,100%); max-width:100%; box-sizing:border-box;
  }
  html.km-mobile-components :is(main, #app) :is(button,select) { white-space:normal; }
  html.km-mobile-components :is(main, #app) :is(.toolbar input,.cc-filter input,.cc-filter select,.v4-form textarea) {
    width:100%; min-width:0; max-width:100%;
  }
  html.km-mobile-components :is(main, #app) :is(.cc-filters,.v4-form) label { min-width:0; max-width:100%; }
  html.km-mobile-components :is(main, #app) .cc-filters > label { flex:1 1 100%; }
  html.km-mobile-components main:has(> [data-record-results]) { padding-inline:12px; }
  html.km-mobile-components main:has(> [data-record-results]) > .toolbar {
    align-items:flex-start;
  }
  html.km-mobile-components main:has(> [data-record-results]) > .tabs {
    display:grid;
    grid-template-columns:repeat(2,minmax(0,1fr));
  }
  html.km-mobile-components :is(main, #app) :is(.table,table) { max-width:100%; }
  /* Hub consultation: preserve both filters, explicit refresh and all columns.
     The common table scroll wrapper contains wide references locally. */
  html.km-mobile-components #app .card > div:has(> label #hub-consultation-market) {
    display:grid; grid-template-columns:minmax(0,1fr); gap:8px;
  }
  html.km-mobile-components #app .card > div:has(> label #hub-consultation-market) > label {
    display:grid; gap:4px; min-width:0; max-width:100%;
  }
  html.km-mobile-components #app :is(#hub-consultation-market,#hub-consultation-reference,[data-hub-consult-refresh]) {
    width:100%; min-width:0; max-width:100%;
  }
  /* Preserve table semantics, every column and native row actions; scroll complex tables locally. */
  html.km-mobile-components :is(main, #app, #other-actions, #rm-client-case, #rm-pricing-actions, #rm-structure-actions) .km-mobile-table-scroll {
    max-width:100%; min-width:0; overflow-x:auto; overscroll-behavior-x:contain;
  }
  html.km-mobile-components :is(main, #app, #other-actions, #rm-client-case, #rm-pricing-actions, #rm-structure-actions) .km-mobile-table-scroll > table { width:100%; }
  html.km-mobile-components :is(main, #app, #other-actions, #rm-client-case, #rm-pricing-actions, #rm-structure-actions) .km-mobile-table-scroll > table:has(thead tr > :nth-child(4)) {
    min-width:34rem;
    overflow-wrap:normal;
    word-break:normal;
  }
  /* D2.2: make late-mounted case panels obey the same content gutter,
     table geometry and control sizes as the canonical reader above them. */
  html.km-mobile-components body > :is(#other-actions,#rm-client-case) {
    box-sizing:border-box; width:100%; max-width:100%; min-width:0;
    padding-inline:var(--km-space-md,12px); overflow-wrap:anywhere;
  }
  html.km-mobile-components body > :is(#other-actions,#rm-client-case):empty { padding:0; }
  html.km-mobile-components :is(#other-actions,#rm-client-case) :is(.panel,section,form,label,fieldset) {
    min-width:0; max-width:100%; box-sizing:border-box;
  }
  html.km-mobile-components #rm-client-case [data-rm-case] table {
    border-collapse:collapse; font-size:var(--km-font-13,13px);
  }
  html.km-mobile-components #rm-client-case [data-rm-case] :is(th,td) {
    text-align:start; vertical-align:top; padding:var(--km-space-sm,8px);
    border-bottom:1px solid var(--km-color-line);
    overflow-wrap:anywhere;
  }
  html.km-mobile-components #rm-client-case [data-rm-case] th {
    background:var(--km-color-canvas); color:var(--km-color-muted);
  }
  html.km-mobile-components :is(#other-actions,#rm-client-case) :is(button,select,input:not([type=hidden]):not([type=checkbox]):not([type=radio]),textarea) {
    min-height:44px; min-width:0; max-width:100%; box-sizing:border-box;
  }
  /* ECO injects two authorized action readers as siblings of main. The
     overview fit can be correct while these intrinsic-width forms/tables
     enlarge the entire document. Give the same mobile geometry to both. */
  html.km-mobile-components body > :is(#rm-pricing-actions,#rm-structure-actions) {
    box-sizing:border-box; width:100%; min-width:0; max-width:100%;
    padding-inline:var(--km-space-md,12px); overflow-wrap:anywhere;
  }
  html.km-mobile-components body > :is(#rm-pricing-actions,#rm-structure-actions):empty { padding:0; }
  html.km-mobile-components :is(#rm-pricing-actions,#rm-structure-actions) :is(.panel,section,form,label,fieldset,[data-rm-out]) {
    box-sizing:border-box; min-width:0; max-width:100%;
  }
  html.km-mobile-components :is(#rm-pricing-actions,#rm-structure-actions) form:not([hidden]) {
    display:grid; grid-template-columns:minmax(0,1fr);
    gap:var(--km-space-sm,8px); align-items:start;
  }
  html.km-mobile-components :is(#rm-pricing-actions,#rm-structure-actions) form label {
    min-width:0; width:100%; max-width:100%; overflow-wrap:anywhere;
  }
  html.km-mobile-components :is(#rm-pricing-actions,#rm-structure-actions) :is(select,input:not([type=hidden]):not([type=checkbox]):not([type=radio]),textarea) {
    box-sizing:border-box; width:100%; min-width:0; max-width:100%; min-height:44px;
  }
  html.km-mobile-components :is(#rm-pricing-actions,#rm-structure-actions) button {
    box-sizing:border-box; min-width:0; max-width:100%; min-height:44px; white-space:normal;
  }
  /* ECO is a reader with its own grid and value rows. Shrink the content,
     not the amounts or their semantics; wide tables still scroll locally. */
  html.km-mobile-components main .workspace :is(.content,#root,#context,.center,.metric,.panel,.overview-kpis,.metrics,.two,.flow-steps,.rail-summary,.scenario-fields) {
    min-width:0; max-width:100%; box-sizing:border-box;
  }
  html.km-mobile-components main .workspace :is(.two,.flow-steps,.rail-summary,.scenario-fields,.op-fields,.op-preview-grid) {
    grid-template-columns:minmax(0,1fr);
  }
  html.km-mobile-components main .workspace :is(.center,.metric,.panel) {
    padding:var(--km-space-md,12px);
  }
  html.km-mobile-components main .workspace :is(.overview-kpis,.metrics) {
    grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr));
  }
  html.km-mobile-components main .workspace :is(.result-line,.sub,.row.spread) {
    flex-wrap:wrap; gap:var(--km-space-xs,4px) var(--km-space-sm,8px);
  }
  html.km-mobile-components main .workspace :is(.result-line,.sub,.row.spread) > * {
    min-width:0; max-width:100%; overflow-wrap:anywhere;
  }
  html.km-mobile-components main .workspace :is(.result-line,.sub) > b {
    margin-inline-start:auto; text-align:end; font-variant-numeric:tabular-nums;
  }
  html.km-mobile-components main :is(.scope-select,.scope-menu,.market-id) {
    min-width:0; max-width:100%; white-space:normal;
  }
  html.km-mobile-components main .scope-menu { width:min(100%,100vw); }
  html.km-mobile-components :is(main, #app) :is(img,canvas,svg) { max-width:100%; }
  html.km-mobile-components :is(main, #app) :focus-visible { outline:2px solid #16745f; outline-offset:2px; }
}
`;


  // V44-M phase 2: opt in only to the actual, authorized Orders reader.
  function mobileOrdersDocument(doc) {
    return doc?.location?.pathname === '/dashboards/v43/orders/index.html' &&
      doc.body?.dataset.destination === 'orders';
  }
  function nativeControlAvailable(button) {
    return Boolean(button?.isConnected && !button.disabled &&
      !button.matches(':disabled,[aria-disabled="true"]') &&
      !button.closest('[inert],[hidden],[aria-hidden="true"]'));
  }
  function orderFilterOptions(buttons) {
    const expected = ['Toutes','Bloquées','Paiement en attente','Historique'];
    const values = buttons.map(button => button.dataset.recordTab);
    if (values.length !== expected.length || expected.some((value,i) => values[i] !== value) ||
        buttons.some(button => button.disabled) || buttons.filter(button => button.classList.contains('on')).length !== 1) return [];
    return buttons.map(button => ({value:button.dataset.recordTab, selected:button.classList.contains('on')}));
  }
  // Project native tab controls, not a second filter authority. Keep the
  // original buttons and delegate to their existing event handlers.
  function mountOrderFilter(doc) {
    const main = doc.getElementById('main');
    const tabs = main?.querySelector(':scope > .tabs');
    const buttons = tabs && main.querySelector(':scope > [data-record-results]')
      ? [...tabs.querySelectorAll(':scope > button[data-record-tab]')] : [];
    const choices = orderFilterOptions(buttons);
    const previous = main?.querySelector('[data-v44-mobile-order-filter]');
    if (!choices.length || !buttons.every(nativeControlAvailable)) {
      previous?.remove();
      main?.querySelectorAll('[data-v44-mobile-order-tabs]').forEach(node => node.removeAttribute('data-v44-mobile-order-tabs'));
      return;
    }
    const selected = choices.find(choice => choice.selected).value;
    if (previous && previous.nextElementSibling === tabs && previous.value === selected) return;
    previous?.remove();
    const filter = doc.createElement('select');
    filter.dataset.v44MobileOrderFilter = '';
    filter.setAttribute('aria-label','Filtrer les commandes');
    for (const choice of choices) {
      const option = doc.createElement('option');
      option.value = choice.value;
      option.textContent = choice.value;
      option.selected = choice.selected;
      filter.append(option);
    }
    filter.addEventListener('change', () => {
      const target = [...tabs.querySelectorAll(':scope > button[data-record-tab]')]
        .find(button => button.dataset.recordTab === filter.value);
      if (nativeControlAvailable(target)) target.click();
      else filter.value=selected;
    });
    tabs.before(filter);
    tabs.dataset.v44MobileOrderTabs = '';
  }
  function orderIndexHeaders(headers) {
    return headers.join('|') === 'Référence|Marché|État|Unités|Action';
  }
  function markOrderIndex(doc) {
    for (const table of doc.querySelectorAll('main#main > [data-record-results] > .panel > .sheet table')) {
      if (!orderIndexHeaders([...table.querySelectorAll('thead tr > th')].map(th => th.textContent.trim()))) continue;
      table.dataset.v44MobileOrderList = '';
      // Keep native table semantics explicit when CSS changes display types.
      for (const [selector,role] of [['table','table'],['thead,tbody','rowgroup'],['tr','row'],['th','columnheader'],['td','cell']]) {
        const nodes = selector === 'table' ? [table] : [...table.querySelectorAll(selector)];
        for (const node of nodes) {
          if (node.hasAttribute('role')) continue;
          node.setAttribute('role',role);
          node.dataset.v44MobileOrderRole = '';
        }
      }
    }
  }

  // Presentation-only return context. Do not retain order/client data across
  // documents or change canonical search, pagination, or market authority.
  function recordListSignature(main) {
    return JSON.stringify([
      main.querySelector('#list-search')?.value || '',
      main.querySelector('[data-record-tab].on')?.dataset.recordTab || '',
      main.querySelector('nav[aria-label="Pagination des dossiers"]')?.textContent.trim() || '',
      main.querySelector('.heading > .pill, .km-compact-hero > .pill')?.textContent.trim() || ''
    ]);
  }
  function returnOrderAnchor(saved, signature, candidates) {
    if (!saved || saved.signature !== signature || !saved.reference) return -1;
    const matches = candidates.map((ref,i)=>ref===saved.reference?i:-1).filter(i=>i>=0);
    return matches.length===1 ? matches[0] : -1;
  }
  function bindOrderReturn(doc) {
    const win=doc.defaultView;
    let saved=null, phase='', frame=0;
    const main=()=>doc.getElementById('main');
    const cancel=()=>{
      if(frame)win.cancelAnimationFrame(frame);
      frame=0; saved=null; phase='';
    };
    const click=event=>{
      const root=main();
      if(!root || !root.contains(event.target))return;
      const button=event.target.closest('button');
      if(!button || button.disabled)return;
      const row=button.closest('[data-v44-mobile-order-list] tbody tr');
      if(row&&button.hasAttribute('data-b4-open')&&root.querySelector('[data-record-results]')){
        cancel();
        saved={signature:recordListSignature(root),reference:row.cells[0]?.textContent.trim(),offset:row.getBoundingClientRect().top};
        phase='opening';
      }else if(button.dataset.recordCommand==='back'&&phase==='detail'){
        phase='returning';
      }else if(root.querySelector('[data-record-results]')&&
        (button.hasAttribute('data-record-tab')||button.hasAttribute('data-record-command'))){
        cancel();
      }
    };
    const change=event=>{
      if(event.target.matches('#list-search,[data-v44-mobile-order-filter],select[data-compact="market"]'))cancel();
    };
    const scope=event=>{
      if(event.source===win.parent&&event.origin===doc.location.origin&&event.data?.type==='km-v43-records-market')cancel();
    };
    doc.addEventListener('click',click,true);
    doc.addEventListener('input',change,true);
    doc.addEventListener('change',change,true);
    win.addEventListener('message',scope);
    function refresh(){
      const root=main();
      if(!root)return;
      const back=root.querySelector('[data-record-command="back"]');
      const list=root.querySelector('[data-record-results]');
      if(phase==='opening'&&back&&!list){
        phase='detail';
        win.scrollTo(0,0);
      }else if(phase==='returning'&&list){
        const rows=[...list.querySelectorAll('table[data-v44-mobile-order-list] tbody tr')];
        if(!rows.length&&list.textContent.trim()==='Chargement…')return;
        const index=returnOrderAnchor(saved,recordListSignature(root),rows.map(row=>row.cells[0]?.textContent.trim()));
        const offset=saved?.offset;
        cancel();
        if(index<0)return;
        const row=rows[index];
        frame=win.requestAnimationFrame(()=>{
          frame=0;
          if(!row.isConnected)return;
          win.scrollBy(0,row.getBoundingClientRect().top-offset);
          row.querySelector('[data-b4-open]')?.focus({preventScroll:true});
        });
      }
    }
    return {refresh,dispose(){
      cancel();
      doc.removeEventListener('click',click,true);
      doc.removeEventListener('input',change,true);
      doc.removeEventListener('change',change,true);
      win.removeEventListener('message',scope);
    }};
  }

  const mobileOrdersCss = `
@media (max-width:767px) {
  html.km-mobile-components body[data-destination="orders"] { background:var(--km-color-surface,#fff); }
  html.km-mobile-components body[data-destination="orders"] main#main {
    padding:12px; margin:0; width:100%; min-width:0; max-width:100%; box-sizing:border-box;
  }
  html.km-mobile-components body[data-destination="orders"] main#main > :is(.heading,.km-compact-hero) {
    background:transparent; border:0; box-shadow:none; border-radius:0; padding:0;
    margin:0 0 8px; min-height:0; gap:4px 8px;
  }
  html.km-mobile-components body[data-destination="orders"] main#main > :is(.heading,.km-compact-hero) h1 {
    font-size:22px; line-height:1.15; margin:0;
  }
  html.km-mobile-components body[data-destination="orders"] main#main > :is(.heading,.km-compact-hero) .sub {
    font-size:12px; line-height:1.3;
  }
  html.km-mobile-components body[data-destination="orders"] main#main > :is(.heading,.km-compact-hero) > .pill {
    border:0; padding:0; background:transparent; font-size:12px;
  }
  html.km-mobile-components body[data-destination="orders"] main#main > .toolbar {
    margin:0 0 4px; gap:4px;
  }
  html.km-mobile-components body[data-destination="orders"] main#main > .toolbar #match-count {
    font-size:12px; margin-inline-start:0;
  }
  html.km-mobile-components body[data-destination="orders"] main#main > [data-v44-mobile-order-filter] {
    width:100%; margin:0 0 8px; min-height:44px;
  }
  html.km-mobile-components body[data-destination="orders"] main#main > [data-v44-mobile-order-filter] + [data-v44-mobile-order-tabs] {
    display:none;
  }
  html.km-mobile-components body[data-destination="orders"] main#main > [data-record-results] > .panel,
  html.km-mobile-components body[data-destination="orders"] main#main:has(> [data-record-command="back"]) > .panel {
    background:transparent; border:0; border-radius:0; box-shadow:none; padding:0; margin:8px 0;
  }
  html.km-mobile-components body[data-destination="orders"] main#main > [data-record-results] > details > summary {
    font-size:12px; min-height:44px; align-content:center; cursor:pointer;
  }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet,
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet > .km-mobile-table-scroll {
    border:0; border-radius:0; padding:0; margin:0; background:transparent; overflow:visible;
  }
  /* Only the known five-column order index; complex detail tables stay native. */
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] {
    display:grid; width:100%; min-width:0; max-width:100%; position:relative;
  }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] > thead {
    position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap;
  }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] > tbody {
    display:grid; min-width:0;
  }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] > tbody > tr {
    display:grid; grid-template-columns:minmax(0,1fr) auto; gap:2px 8px;
    align-items:center; padding:8px 0; border-bottom:1px solid var(--km-color-line,#dfe5ec); min-width:0;
  }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] > tbody > tr > td {
    border:0; padding:0; text-align:start; min-width:0; white-space:normal; overflow-wrap:anywhere; background:transparent;
  }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] > tbody > tr > td:nth-child(1) {
    grid-area:1 / 1; font-weight:700; font-size:15px;
  }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] > tbody > tr > td:nth-child(2) { grid-area:2 / 1; }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] > tbody > tr > td:nth-child(3) { grid-area:3 / 1; }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] > tbody > tr > td:nth-child(4) { grid-area:2 / 2; text-align:end; }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] > tbody > tr > td:nth-child(4)::before { content:"Unités : "; }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet table[data-v44-mobile-order-list] > tbody > tr > td:nth-child(5) { grid-area:1 / 2; text-align:end; }
  html.km-mobile-components body[data-destination="orders"] [data-record-results] > .panel > .sheet .open-row { min-height:44px; white-space:normal; }
}
`;


  // V44-M phase 2: flatten the presentation of independently mounted
  // authorized readers. Do not apply generic list transforms to writers.
  const flatListSignatures = new Set([
    'Compte|État|Dernière activité|Action',
    'Marché|Devise native|Exceptions critiques|Commandes bloquées|Décision',
    'Réf.|Priorité|Marché|Motif|Propriétaire|Âge|État|Poste|Action',
    'Commande|Marché|Unités|Jalon|Signal|Dossier',
    'Marché|Commande liée|Jalon observé|Preuve',
    'Passage|Source|Date / heure|État|Reçus|Retenus|Écartés|Action requise|Remis',
    'Fournisseur|Source souhaitée|État',
    'Produit|Motif|Destination',
    'Produit|Identifiant source|Situation',
    'Référence|Produit|Fournisseur|État',
    'Référence|Fournisseur|Statut',
    'Commande|Montant|État|Créée|Relais',
    'Commande|Montant|Date|Relais',
    'Commande|Montant (base KMF)|Mode|Finalisé',
    'Date|Catégorie|État|Montant natif|EUR|Pièces|Référence',
    'Date|Catégorie|Type|Référence|Montant',
    'Référence|Montant|Mode|État|Date|Relais|Agent',
    'PO|Décision attendue|Quantité|Dossier',
    'Dossier / marché|Fournisseur|Décision attendue|Montant estimé|',
    'PO|Fournisseur|Achat|Pièces|',
  ]);
  function flatListAllowed(headers, rowLengths, hasInteractiveFields) {
    return !hasInteractiveFields && flatListSignatures.has(headers.join('|')) &&
      rowLengths.length > 0 && rowLengths.every(length => length === headers.length);
  }
  function clearFlatTable(table) {
    if (!table.hasAttribute('data-v44-flat-list')) return;
    table.removeAttribute('data-v44-flat-list');
    for (const cell of table.querySelectorAll('[data-v44-flat-label]')) cell.removeAttribute('data-v44-flat-label');
    for (const node of [table,...table.querySelectorAll('[data-v44-flat-role]')]) {
      if (!node.hasAttribute('data-v44-flat-role')) continue;
      node.removeAttribute('role');
      node.removeAttribute('data-v44-flat-role');
    }
  }
  function markFlatLists(doc, scope='main table,#app table') {
    for (const table of doc.querySelectorAll(scope)) {
      if (table.matches('[data-v44-mobile-order-list]') || table.parentElement.closest('table') ||
          table.closest('form,[data-wform],[data-v44-transaction-forms]')) {
        clearFlatTable(table);
        continue;
      }
      const head = table.tHead;
      const headerRow = head?.rows.length === 1 ? head.rows[0] : null;
      const headers = headerRow ? [...headerRow.cells].map(cell => cell.textContent.trim()) : [];
      const rows = [...table.tBodies].flatMap(body => [...body.rows]);
      const unsafe = !headerRow || [...(headerRow?.cells || [])].some(cell => cell.tagName !== 'TH' || cell.colSpan !== 1 || cell.rowSpan !== 1) ||
        rows.some(row => [...row.cells].some(cell => cell.tagName !== 'TD' || cell.colSpan !== 1 || cell.rowSpan !== 1)) ||
        Boolean(table.tFoot || table.querySelector('input,select,textarea,form,table,[contenteditable],[role=grid]'));
      if (!flatListAllowed(headers, rows.map(row=>row.cells.length), unsafe)) {
        clearFlatTable(table);
        continue;
      }
      table.dataset.v44FlatList = '';
      for (const row of rows) [...row.cells].forEach((cell,i) => {
        cell.dataset.v44FlatLabel = headers[i] || 'Action';
      });
      // Browser accessibility trees retain table, row and column semantics
      // despite the mobile CSS grid presentation. Preserve authored roles.
      for (const [selector,role] of [['table','table'],['thead,tbody','rowgroup'],['tr','row'],['th','columnheader'],['td','cell']]) {
        const nodes = selector === 'table' ? [table] : [...table.querySelectorAll(selector)];
        for (const node of nodes) {
          if (node.hasAttribute('role')) continue;
          node.setAttribute('role',role);
          node.dataset.v44FlatRole = '';
        }
      }
    }
  }
  const mobileReaderCss = `
@media (max-width:767px) {
  /* Reader chrome, not semantic alerts or interactive controls. */
  html.km-mobile-reader body { background:var(--km-color-surface,#fff); }
  html.km-mobile-reader body > :is(main,#app) {
    width:100%; max-width:none; min-width:0; margin:0; padding:10px 12px 16px;
    box-sizing:border-box;
  }
  html.km-mobile-reader :is(main,#app) > :is(.heading,.km-compact-hero,.top),
  html.km-mobile-reader main > .sl-root > :is(.heading,.km-compact-hero) {
    min-height:0; padding:0; margin:0 0 8px; gap:4px 8px;
    border:0; border-radius:0; box-shadow:none; background:transparent;
  }
  html.km-mobile-reader :is(main,#app) > :is(.heading,.km-compact-hero,.top) :is(h1,.title),
  html.km-mobile-reader main > .sl-root > :is(.heading,.km-compact-hero) h1 {
    font-size:22px; line-height:1.15; margin:0;
  }
  html.km-mobile-reader :is(main,#app) :is(.heading,.km-compact-hero) > span.pill:not(:has(button,a,input,select)) {
    border:0; background:transparent; padding:0; font-size:12px;
  }
  /* Flat structural sections; keep notices, states, selection outlines,
     cards that are actual buttons, and panels enclosing a writer intact. */
  html.km-mobile-reader :is(main,#app) > section:is(.panel,.card):not(.notice,.warn,.error,.v34-error,.v34-done,[data-projection],[data-v43-gestures],[data-wform],[aria-expanded],[aria-selected]),
  html.km-mobile-reader main > .sl-root > section.panel:not(.notice,.warn,.error,[data-projection],[data-wform]) {
    background:transparent; box-shadow:none; border:0; border-radius:0;
    border-bottom:1px solid var(--km-color-line,#dfe5ec); padding:10px 0; margin:0 0 4px;
  }
  html.km-mobile-reader :is(main,#app) > section:is(.panel,.card):not([data-v43-gestures],[data-wform]) > h2 {
    margin:0 0 8px; font-size:17px;
  }
  html.km-mobile-reader :is(main,#app) :is(.toolbar,.tabs) { margin-block:6px; gap:6px; }
  html.km-mobile-reader :is(main,#app) :is(.sheet,.sl-table-wrap,.table-wrap,.km-mobile-table-scroll):has(table[data-v44-flat-list]) {
    border:0; border-radius:0; background:transparent; padding:0; margin:0;
    overflow:visible; min-width:0; max-width:100%;
  }
  html.km-mobile-components.km-mobile-reader :is(main,#app) .km-mobile-table-scroll > table[data-v44-flat-list],
  html.km-mobile-reader :is(main,#app) table[data-v44-flat-list] {
    display:grid; position:relative; width:100%; min-width:0; max-width:100%;
  }
  html.km-mobile-reader :is(main,#app) table[data-v44-flat-list] > thead {
    position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap;
  }
  html.km-mobile-reader :is(main,#app) table[data-v44-flat-list] > tbody { display:grid; min-width:0; }
  html.km-mobile-reader :is(main,#app) table[data-v44-flat-list] > tbody > tr {
    display:grid; gap:4px; padding:10px 0; min-width:0;
    border-bottom:1px solid var(--km-color-line,#dfe5ec);
  }
  html.km-mobile-reader :is(main,#app) table[data-v44-flat-list] > tbody > tr > td {
    display:block; text-align:start; border:0; background:transparent; padding:0;
    min-width:0; white-space:normal; overflow-wrap:anywhere;
  }
  html.km-mobile-reader :is(main,#app) table[data-v44-flat-list] > tbody > tr > td::before {
    content:attr(data-v44-flat-label); font-size:12px;
    font-weight:400; color:var(--km-color-muted,#647581); margin-inline-end:8px;
  }
  html.km-mobile-reader :is(main,#app) table[data-v44-flat-list] > tbody > tr > td:first-child {
    font-weight:700; font-size:15px;
  }
  html.km-mobile-reader :is(main,#app) table[data-v44-flat-list] :is(button,a[href]) { min-height:44px; white-space:normal; max-width:100%; }
  html.km-mobile-reader :is(main,#app) table[data-v44-flat-list] a[href] { display:inline-flex; align-items:center; }
  /* Relais: native order/article hierarchy, not an additional wrapper card. */
  html.km-mobile-reader #app .relay-order-card:not(.v34-error,.v34-done) {
    border-radius:0; box-shadow:none; border-inline:0; padding:10px 0;
  }
  html.km-mobile-reader #app :is(.relay-order-grid,.dispatch-grid) {
    grid-template-columns:minmax(0,1fr);
  }
  html.km-mobile-reader #app :is(.relay-order-counts,.dispatch-summary) {
    min-width:0; grid-template-columns:repeat(auto-fit,minmax(min(100%,5rem),1fr));
  }
  html.km-mobile-reader #app .relay-order-card > .row { align-items:flex-start; }
  html.km-mobile-reader #app .relay-order-card > .row > button { width:100%; min-height:44px; }
  /* A simple records detail is already a canonical page. No modal or cloned
     actions; keep its tab controls and give them a single wrapping row. */
  html.km-mobile-reader main:has([data-record-command="back"]):not(:has([data-record-results])) > .panel {
    border:0; border-radius:0; box-shadow:none; padding:0; margin:10px 0;
  }
  html.km-mobile-reader main:has([data-record-command="back"]):not(:has([data-record-results])) :is(h1,.km-compact-hero h1) {
    font-size:22px; line-height:1.15; margin:8px 0;
  }
  html.km-mobile-reader main:has([data-record-command="back"]):not(:has([data-record-results])) [data-record-command="back"] {
    min-height:44px; padding-inline:0; text-align:start;
  }
}
`;


  // Present existing relay spaces, without bypassing the native guard on an
  // active pickup/receipt. A rejected switch leaves the actual tab selected.
  function relaySpaceChoices(entries) {
    const known = new Set(['desk','tracking','cash','tri','pickup','sav','funds','history']);
    if (!entries.length || entries.some(e=>!known.has(e.key)||!e.label) ||
        new Set(entries.map(e=>e.key)).size!==entries.length ||
        entries.filter(e=>e.active).length!==1) return [];
    return entries;
  }
  function syncRelaySpaces(doc) {
    const nav=doc.querySelector('#app nav[aria-label="Espaces relais"]');
    const prior=doc.querySelector('[data-v44-relay-spaces]');
    if (!nav) { prior?.remove(); return; }
    const read=()=>relaySpaceChoices([...nav.querySelectorAll('button[data-do="v43-tab"]')].map(button=>({
      key:button.dataset.id,label:button.textContent.trim(),
      active:button.closest('.tab')?.classList.contains('active')===true,
      disabled:button.disabled
    })));
    const choices=read();
    if (!choices.length || nav.closest('[inert],[hidden],[aria-hidden="true"]')) {
      prior?.remove(); nav.removeAttribute('data-v44-relay-native-spaces'); return;
    }
    const signature=JSON.stringify(choices);
    if(prior?.dataset.v44RelaySpaces===signature && prior.nextElementSibling===nav) return;
    prior?.remove();
    const label=doc.createElement('label');
    label.dataset.v44RelaySpaces=signature;
    label.append(doc.createTextNode('Espace relais'));
    const select=doc.createElement('select');
    select.setAttribute('aria-label','Espace relais');
    for(const choice of choices){
      const option=doc.createElement('option');
      option.value=choice.key; option.textContent=choice.label;
      option.disabled=choice.disabled; option.selected=choice.active; select.append(option);
    }
    select.addEventListener('change',()=>{
      const key=select.value;
      const button=[...nav.querySelectorAll('button[data-do="v43-tab"]')].find(b=>b.dataset.id===key);
      if(nativeControlAvailable(button))button.click();
      // Native action may refuse while a physical gesture is in progress.
      const current=read().find(e=>e.active);
      if(current&&select.isConnected)select.value=current.key;
    });
    label.append(select);nav.before(label);nav.dataset.v44RelayNativeSpaces='';
  }
  function bindRelayTracking(doc) {
    const win=doc.defaultView;
    const details=()=>[...doc.querySelectorAll('#app [data-v44-relay-tracking] article[data-tracking-order] > details')];
    let last=null, offset=0, frame=0;
    function refresh(){
      for(const detail of details()){
        if(detail.querySelector(':scope > [data-v44-relay-return]'))continue;
        const summary=detail.querySelector(':scope > summary');
        if(!summary)continue;
        const back=doc.createElement('button');
        back.type='button'; back.dataset.v44RelayReturn='';
        back.textContent='Retour aux commandes';
        back.addEventListener('click',()=>{if(detail.open&&summary.isConnected)summary.click();});
        summary.after(back);
      }
    }
    function onToggle(event){
      const detail=event.target;
      const all=details();
      if(!all.includes(detail))return;
      if(detail.open){
        // Native close fires the existing identity-redaction handler.
        for(const other of all)if(other!==detail&&other.open)other.open=false;
        last=detail;
        if(frame)win.cancelAnimationFrame(frame);
        frame=win.requestAnimationFrame(()=>{frame=0;if(detail.isConnected&&detail.open)win.scrollTo(0,0);});
      }else if(last===detail){
        last=null;
        if(frame)win.cancelAnimationFrame(frame);
        frame=win.requestAnimationFrame(()=>{
          frame=0;
          if(!detail.isConnected||detail.open||details().some(d=>d.open))return;
          win.scrollBy(0,detail.getBoundingClientRect().top-offset);
          detail.querySelector(':scope > summary')?.focus({preventScroll:true});
        });
      }
    }
    function beforeClick(event){
      const summary=event.target.closest('summary');
      if(summary&&details().includes(summary.parentElement)&&!summary.parentElement.open)
        offset=summary.parentElement.getBoundingClientRect().top;
    }
    doc.addEventListener('toggle',onToggle,true);
    doc.addEventListener('click',beforeClick,true);
    return {refresh,dispose(){
      doc.removeEventListener('toggle',onToggle,true);
      doc.removeEventListener('click',beforeClick,true);
      if(frame)win.cancelAnimationFrame(frame);
      doc.querySelectorAll('[data-v44-relay-return]').forEach(node=>node.remove());
    }};
  }
  const transportKinds=new Set(['readJourney','boxScan','transition','tracking','confirmTransit']);
  function transportChoices(entries){
    return entries.length>=2&&entries.every(e=>transportKinds.has(e.key)&&e.label)&&
      new Set(entries.map(e=>e.key)).size===entries.length&&entries[0].key==='readJourney'?entries:[];
  }
  function syncTransportJump(doc){
    const root=doc.querySelector('main#main > [data-v44-shipping-mounted] > [data-v44-transaction-forms]');
    if(!root)return;
    const sections=[...root.querySelectorAll(':scope > section[data-wform]')];
    const choices=transportChoices(sections.map(section=>({key:section.dataset.wform,label:section.querySelector(':scope > h3')?.textContent.trim()})));
    const old=root.querySelector(':scope > [data-v44-transport-jump]');
    if(!choices.length){old?.remove();return;}
    const signature=JSON.stringify(choices);
    if(old?.dataset.v44TransportJump===signature)return;
    old?.remove();
    const label=doc.createElement('label');
    label.dataset.v44TransportJump=signature;
    label.append(doc.createTextNode('Accéder à un geste'));
    const select=doc.createElement('select');
    select.setAttribute('aria-label','Accéder à un geste');
    const placeholder=doc.createElement('option');
    placeholder.value='';placeholder.textContent='Choisir une opération';select.append(placeholder);
    for(const choice of choices){
      const option=doc.createElement('option');
      option.value=choice.key;option.textContent=choice.label;select.append(option);
    }
    select.addEventListener('change',()=>{
      const section=[...root.querySelectorAll(':scope > section[data-wform]')].find(el=>el.dataset.wform===select.value);
      if(section?.isConnected){
        section.scrollIntoView({block:'start'});
        const heading=section.querySelector(':scope > h3');
        if(heading){
          const authored=heading.hasAttribute('tabindex');
          if(!authored)heading.setAttribute('tabindex','-1');
          heading.focus({preventScroll:true});
          if(!authored)heading.removeAttribute('tabindex');
        }
      }
      select.value='';
    });
    label.append(select);root.prepend(label);
  }


  // Finance normal tabs remain canonical. Special action screens may have
  // no active normal tab: keep the original controls in that case.
  const financeTabs=['Synthèse','À valider','Garde cash','PSP','Rapprochements','Factures internes Hub','Clôtures & exports'];
  function financeTabChoices(entries) {
    return entries.length===financeTabs.length &&
      entries.every((entry,i)=>entry.key===financeTabs[i]&&entry.label&&!entry.disabled) &&
      entries.filter(entry=>entry.active).length===1 ? entries : [];
  }
  function syncFinanceTabs(doc) {
    const main=doc.getElementById('main');
    const tabs=main?.querySelector(':scope > .tabs');
    const old=main?.querySelector('[data-v44-finance-tabs]');
    const read=()=>financeTabChoices([...(tabs?.querySelectorAll(':scope > button[data-tab]')||[])].map(button=>({
      key:button.dataset.tab,label:button.textContent.trim(),active:button.classList.contains('on'),disabled:button.disabled
    })));
    const choices=read();
    if(!choices.length || ![...tabs.querySelectorAll(':scope > button[data-tab]')].every(nativeControlAvailable)){
      old?.remove(); tabs?.removeAttribute('data-v44-finance-native-tabs'); return;
    }
    const signature=JSON.stringify(choices);
    if(old?.dataset.v44FinanceTabs===signature&&old.nextElementSibling===tabs)return;
    old?.remove();
    const label=doc.createElement('label');
    label.dataset.v44FinanceTabs=signature;
    label.append(doc.createTextNode('Rubrique financière'));
    const select=doc.createElement('select');
    select.setAttribute('aria-label','Rubrique financière');
    for(const entry of choices){
      const option=doc.createElement('option');
      option.value=entry.key;option.textContent=entry.label;option.selected=entry.active;select.append(option);
    }
    select.addEventListener('change',()=>{
      const active=read().find(entry=>entry.active);
      const button=[...tabs.querySelectorAll(':scope > button[data-tab]')].find(el=>el.dataset.tab===select.value);
      if(nativeControlAvailable(button))button.click();
      if(select.isConnected&&active)select.value=active.key;
    });
    label.append(select);tabs.before(label);tabs.dataset.v44FinanceNativeTabs='';
  }
  const mobileSupportCss = `
@media (max-width:767px) {
  /* Pilotage: priority metrics are readable lines, not a row of tiny cards.
     Preserve the metric text, source, scope, freshness and native control. */
  html.km-mobile-reader main .v4-pilot > .grid {
    display:grid; grid-template-columns:minmax(0,1fr); gap:0;
  }
  html.km-mobile-reader main .v4-pilot > .grid > button[data-km-metric] {
    display:grid; grid-template-columns:minmax(0,1fr) auto; gap:4px 8px;
    align-items:start; text-align:start; border-radius:0; border-inline:0;
    box-shadow:none; padding:10px 0; min-height:44px;
  }
  html.km-mobile-reader main .v4-pilot > .grid > button[data-km-metric] > .label {
    grid-column:1; grid-row:1; font-weight:650;
  }
  html.km-mobile-reader main .v4-pilot > .grid > button[data-km-metric] > .value {
    grid-column:2; grid-row:1; font-size:clamp(16px,5vw,22px); max-width:9rem;
  }
  html.km-mobile-reader main .v4-pilot > .grid > button[data-km-metric] > :is(.muted,.kpi-hint) { grid-column:1/-1; }
  html.km-mobile-reader main .v4-pilot .v4-period { margin:8px 0 4px; padding:0; }
  html.km-mobile-reader main .v4-pilot .v4-period-pair { display:grid; gap:10px; grid-template-columns:minmax(0,1fr); }
  html.km-mobile-reader main .v4-pilot > section.panel {
    padding:10px 0; border:0; border-radius:0; box-shadow:none;
    border-bottom:1px solid var(--km-color-line,#dfe5ec); background:transparent;
  }
  html.km-mobile-reader main .v4-pilot .line { flex-wrap:wrap; gap:6px; min-width:0; }
  html.km-mobile-reader main [data-v44-finance-tabs] { display:grid; gap:4px; margin:4px 0 8px; }
  html.km-mobile-reader main [data-v44-finance-tabs] select { width:100%; min-height:44px; }
  html.km-mobile-reader main [data-v44-finance-tabs] + [data-v44-finance-native-tabs]:not([inert]) { display:none; }
  html.km-mobile-reader main [data-v44-finance-tabs]:has(+ [data-v44-finance-native-tabs][inert]) { display:none; }
  html.km-mobile-reader main .sl-root .sl-filters { display:grid; grid-template-columns:minmax(0,1fr); gap:6px; }
  html.km-mobile-reader main .sl-root .sl-filters :is(input,select) { width:100%; min-height:44px; }
  html.km-mobile-reader main .sl-root .sl-back button { min-height:44px; width:100%; text-align:start; }
  html.km-mobile-reader main .sl-root .sl-kv { margin:8px 0; }
  html.km-mobile-reader main .sl-root .sl-kv > div { min-width:0; overflow-wrap:anywhere; }
  html.km-mobile-components main [data-v44-sourcing] .sl-source-grid { display:grid; grid-template-columns:minmax(0,1fr); gap:0; }
  html.km-mobile-components main [data-v44-sourcing] .sl-source-grid > section.sl-source {
    padding:12px 0; margin:0; border-inline:0; border-radius:0; box-shadow:none; background:transparent;
  }
  html.km-mobile-components main [data-v44-sourcing] .sl-source-grid > section.sl-source > .sl-row { flex-wrap:wrap; }
  html.km-mobile-components main [data-v44-sourcing] .sl-source-grid > section.sl-source .sl-kv { margin:6px 0; }
  html.km-mobile-components main [data-v44-sourcing] > section.panel { border:0; border-radius:0; box-shadow:none; padding:8px 0; background:transparent; }
  html.km-mobile-components main [data-v44-sourcing] :is(.sl-table-wrap,.km-mobile-table-scroll):has(table[data-v44-flat-list]) { overflow:visible; border:0; padding:0; }
  html.km-mobile-components main [data-v44-sourcing] table[data-v44-flat-list] { display:grid; position:relative; min-width:0; width:100%; }
  html.km-mobile-components main#main [data-v44-sourcing] .km-mobile-table-scroll > table[data-v44-flat-list] { min-width:0; max-width:100%; }
  html.km-mobile-components main [data-v44-sourcing] table[data-v44-flat-list] > thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  html.km-mobile-components main [data-v44-sourcing] table[data-v44-flat-list] > tbody { display:grid; min-width:0; }
  html.km-mobile-components main [data-v44-sourcing] table[data-v44-flat-list] > tbody > tr { display:grid; gap:4px; padding:10px 0; border-bottom:1px solid var(--km-color-line,#dfe5ec); }
  html.km-mobile-components main [data-v44-sourcing] table[data-v44-flat-list] td { display:block; min-width:0; padding:0; border:0; white-space:normal; overflow-wrap:anywhere; }
  html.km-mobile-components main [data-v44-sourcing] table[data-v44-flat-list] td::before { content:attr(data-v44-flat-label); margin-inline-end:8px; font-size:12px; color:var(--km-color-muted,#647581); }
}
`;

  if (typeof module === 'object' && module.exports) {
    module.exports = { model, workspacePath, componentCss, scannerAllowed, physicalFrameAllowed, sourcingFramePath, readerHeading, repeatedReaderHeading, sameHeadingText, embeddedSourcingCss, tableScopeSelector, liveWorkspaceDocument, markDuplicateCopy, hubConsultationAllowed, mobileOrdersDocument, orderFilterOptions, orderIndexHeaders, mobileOrdersCss, flatListAllowed, mobileReaderCss, returnOrderAnchor, relaySpaceChoices, transportChoices, financeTabChoices, mobileSupportCss, nativeControlAvailable };
    return;
  }

  const css = `
/* D2: suppress only text already visible verbatim in the active reader. */
body > main#main > .heading [data-v44-duplicate-copy] { display:none; }
/* Keep the distinct market context visible until the scope contract is
 * qualified; only remove unused heading height on the compact Ops shell. */
body > main#main:has(> [data-v44-workspace="ops"]) > .heading:has([data-v44-duplicate-copy]) {
  min-height:0; padding-block:var(--km-space-xs,4px); margin-block-end:var(--km-space-sm,8px);
}
/* Only suppress a redundant, non-interactive shell heading after the live
 * iframe has rendered its own heading. Keep reader controls and scope labels. */
body > main#main:has(> [data-v44-reader-heading]) > .heading:not(:has(button,a[href],input,select,textarea,[role=button])) {
  display:none;
}
@media (max-width:767px) {
  body.km-mobile-m1 { --km-mobile-bottom:calc(68px + env(safe-area-inset-bottom, 0px)); }
  body.km-mobile-m1 > header { height:auto; min-height:52px; flex-wrap:wrap; gap:5px 8px; padding:8px 12px; overflow:visible; }
  body.km-mobile-m1 > header .brand { font-size:21px; }
  body.km-mobile-m1 > header .grow { flex:1 1 4px; }
  body.km-mobile-m1 > header select { min-height:44px; max-width:100%; min-width:0; font-size:13px; flex:0 1 auto; }
  body.km-mobile-m1 > header #role { max-width:58%; opacity:1; }
  body.km-mobile-m1 > header #market-label { white-space:normal; overflow-wrap:anywhere; }
  body.km-mobile-m1 > #nav,
  body.km-mobile-m1 > header #km-global-navigation { display:none; }
  body.km-mobile-m1 > header { padding-block:4px; min-height:48px; }
  body.km-mobile-m1 > main#main > .heading { padding-block:4px; margin-block-end:6px; min-height:0; }
  body.km-mobile-m1 > main#main > .heading h1 { font-size:22px; line-height:1.15; }
  /* Full-width embedded surface. Keep native controls and all extra
     sibling action panels; constrain height only for an exclusive reader. */
  body.km-mobile-m1 > main#main:has(> [data-v44-workspace]) { padding-inline:0; }
  body.km-mobile-m1 > main#main:has(> [data-v44-workspace]) > .heading { margin-inline:12px; }
  body.km-mobile-m1 > main#main > [data-v44-workspace] {
    width:100%; min-width:0; max-width:100%; padding:0; border:0; border-radius:0;
    background:transparent; box-shadow:none;
  }
  body.km-mobile-m1 > main#main > [data-v44-workspace] > iframe.integrated-frame {
    display:block; width:100%; min-width:0; border:0; border-radius:0;
  }
  body.km-mobile-m1 > main#main:has(> [data-v44-workspace]):not(:has(> :not(.heading,[data-v44-workspace]))) {
    display:flex; flex-direction:column; box-sizing:border-box; padding-block:0;
    height:calc(100dvh - var(--km-shell-height,48px) - var(--km-mobile-bottom));
    min-height:0; margin-bottom:var(--km-mobile-bottom);
  }
  body.km-mobile-m1 > main#main:has(> [data-v44-workspace]):not(:has(> :not(.heading,[data-v44-workspace]))) > .heading {
    flex:none;
  }
  body.km-mobile-m1 > main#main:has(> [data-v44-workspace]):not(:has(> :not(.heading,[data-v44-workspace]))) > [data-v44-workspace] {
    flex:1 1 0; display:flex; flex-direction:column; min-height:0;
  }
  body.km-mobile-m1 > main#main:has(> [data-v44-workspace]):not(:has(> :not(.heading,[data-v44-workspace]))) > [data-v44-workspace] > iframe.integrated-frame {
    flex:1 1 0; height:100%; min-height:0;
  }
  body.km-mobile-m1 > main#main > [data-v44-shipping-mounted] [data-v44-transport-jump] {
    grid-column:1/-1; display:grid; gap:4px; padding:6px 0;
  }
  body.km-mobile-m1 > main#main > [data-v44-shipping-mounted] [data-v44-transport-jump] select {
    width:100%; min-width:0; max-width:100%; min-height:44px;
  }
  body.km-mobile-m1 > main#main > [data-v44-shipping-mounted] [data-wform] {
    scroll-margin-top:calc(var(--km-shell-height,48px) + 8px);
  }
  body.km-mobile-m1 > main#main > [data-v44-shipping-mounted] [data-wform] .v4-form > button {
    justify-self:stretch; width:100%; min-height:44px;
  }
  body.km-mobile-m1 > main#main > [data-v44-shipping-mounted] [aria-label="Manifeste des KomBox"] > ul {
    list-style:none; padding:0; margin:8px 0;
  }
  body.km-mobile-m1 > main#main > [data-v44-shipping-mounted] [data-carrier-box] {
    border-bottom:1px solid var(--km-color-line,#dfe5ec); padding:12px 0;
  }
  body.km-mobile-m1 > main#main > [data-v44-shipping-mounted] [aria-label="Progression des scans"] > .panel {
    border:0; box-shadow:none; border-radius:0; padding:6px 0; background:transparent;
  }
  body.km-mobile-m1 > main#main > [data-v44-shipping-mounted] {
    padding:0; border:0; border-radius:0; box-shadow:none; background:transparent;
  }
  body.km-mobile-m1 > main#main > [data-v44-shipping-mounted] [data-v44-transaction-forms] > [data-wform] {
    padding:10px 0; border:0; border-radius:0; border-bottom:1px solid var(--km-color-line,#dfe5ec); background:transparent;
  }
  body.km-mobile-m1 > main#main { padding:12px 12px calc(var(--km-mobile-bottom) + 12px); }
  body.km-mobile-m1 > #integrated-stage:not([hidden]) {
    height:calc(100dvh - var(--km-shell-height, 52px) - var(--km-mobile-bottom));
    padding:4px 8px; min-height:0;
  }
  body.km-mobile-m1 > main#main:has(> [data-v44-workspace="orders"]) {
    padding-inline:0;
  }
  body.km-mobile-m1 > main#main:has(> [data-v44-workspace="orders"]) > .heading {
    display:none;
  }
  body.km-mobile-m1 > main#main > [data-v44-workspace="orders"] {
    padding:0;
    border:0;
    border-radius:0;
  }
  body.km-mobile-m1 > #overlay { bottom:var(--km-mobile-bottom); }
  body.km-mobile-m1 > .km-mobile-bar {
    display:flex; position:fixed; z-index:35; bottom:0; left:0; right:0;
    height:var(--km-mobile-bottom); padding:4px 4px calc(4px + env(safe-area-inset-bottom, 0px));
    background:var(--km-color-surface,#fff); border-top:1px solid var(--km-color-line,#dfe5ec);
  }
  .km-mobile-bar button { flex:1 1 0; min-width:0; min-height:44px; display:flex; flex-direction:column;
    justify-content:center; align-items:center; gap:3px; border-radius:8px; padding:4px 2px;
    background:transparent; color:var(--km-color-ink,#182d42); font:inherit; font-size:11px; }
  .km-mobile-bar button[aria-current=page] { color:var(--km-color-brand,#16745f); background:#e9f4f0; font-weight:700; }
  .km-mobile-bar button span { text-align:center; overflow-wrap:anywhere; line-height:1.15; }
  .km-mobile-bar svg { width:21px; height:21px; flex:none; }
  body.km-mobile-m1 > .km-mobile-menu[open] { display:flex; flex-direction:column; position:fixed; inset:0;
    margin:0; max-width:none; max-height:none; width:100%; height:100dvh; padding:0;
    border:0; color:var(--km-color-ink,#182d42); background:var(--km-color-surface,#fff); }
  .km-mobile-menu::backdrop { background:#182d4266; }
  .km-mobile-menu-head { display:flex; align-items:center; justify-content:space-between; padding:12px 16px;
    border-bottom:1px solid var(--km-color-line,#dfe5ec); }
  .km-mobile-menu-head h2 { font-size:20px; margin:0; }
  .km-mobile-menu-list { overflow:auto; flex:1; padding:8px 16px calc(12px + env(safe-area-inset-bottom,0px)); }
  .km-mobile-menu details { border-bottom:1px solid var(--km-color-line,#dfe5ec); }
  .km-mobile-menu summary { min-height:48px; display:flex; align-items:center; justify-content:space-between;
    cursor:pointer; font-weight:650; list-style:none; }
  .km-mobile-menu summary::after { content:'+'; font-size:20px; }
  .km-mobile-menu details[open] summary::after { content:'−'; }
  .km-mobile-menu button { min-height:44px; font:inherit; border:0; background:transparent;
    color:inherit; text-align:left; padding:8px 12px; border-radius:6px; }
  .km-mobile-menu-list button { display:block; width:100%; padding-left:20px; }
  .km-mobile-menu-list button[aria-current=page] { font-weight:700; background:#e9f4f0; color:var(--km-color-brand,#16745f); }
  .km-mobile-bar button:focus-visible,.km-mobile-menu button:focus-visible,.km-mobile-menu summary:focus-visible { outline:2px solid #16745f; outline-offset:2px; }
}
.km-mobile-bar, .km-mobile-menu { display:none; }
`;
  const physicalCss = `
@media (max-width:767px) {
  html.km-mobile-physical #app { min-width:0; max-width:100%; }
  html.km-mobile-physical #app :is(.row,.tabs,.scannerbar,.relay-tabs,.v43-order-tabs) { flex-wrap:wrap; gap:8px; min-width:0; }
  html.km-mobile-physical #app :is(.row,.tabs,.scannerbar) > * { min-width:0; max-width:100%; }
  html.km-mobile-physical #app :is(.card,.panel,.dispatch-meta) { min-width:0; overflow-wrap:anywhere; }
  html.km-mobile-physical #app :is(.dispatch-grid,.v34-dossier-flow,.board) { grid-template-columns:minmax(0,1fr); }
  /* Operational queues keep the native lane headings, counts, tickets and
     selected/error states. A lane is a section, not another scroll panel. */
  html.km-mobile-physical #app .board > .lane {
    min-height:0; min-width:0; padding:8px 0; border:0; border-radius:0;
    background:transparent; border-bottom:1px solid var(--km-color-line,#dfe5ec);
  }
  html.km-mobile-physical #app .board .ticket:not(.selected-row,[aria-selected="true"],[aria-current="page"]) {
    border-inline:0; border-radius:0; box-shadow:none; margin:0; padding:10px 0;
  }
  html.km-mobile-physical #app .board .ticket .meta { flex-wrap:wrap; gap:4px 8px; }
  html.km-mobile-physical #app :is(.scannerbar,.relay-tabs,.v43-order-tabs) { max-width:100%; overflow-wrap:anywhere; }
  html.km-mobile-physical #app .scannerbar :is(button,input,select) { min-height:44px; }
  html.km-mobile-physical #app .steps { grid-template-columns:repeat(auto-fit,minmax(min(100%,5rem),1fr)); gap:8px; }
  html.km-mobile-physical #app :is(.scannerbar input,.scannerbar select) { width:100%; min-width:0; }
  html.km-mobile-physical #app [data-v44-relay-spaces] { display:grid; gap:4px; margin:0 0 8px; }
  html.km-mobile-physical #app [data-v44-relay-spaces] select { width:100%; min-height:44px; max-width:100%; }
  html.km-mobile-physical #app [data-v44-relay-spaces] + [data-v44-relay-native-spaces] { display:none; }
  html.km-mobile-physical #app [data-v44-relay-tracking] > form { display:grid; grid-template-columns:minmax(0,1fr); gap:6px; }
  html.km-mobile-physical #app [data-v44-relay-tracking] > form :is(input,select,button) { width:100%; min-height:44px; }
  html.km-mobile-physical #app [data-v44-relay-tracking] article[data-tracking-order] { padding:8px 0; margin:0; border-inline:0; border-radius:0; box-shadow:none; }
  html.km-mobile-physical #app [data-v44-relay-tracking] .v44-tracking-heading { min-height:44px; }
  html.km-mobile-physical #app [data-v44-relay-tracking] .relay-order-unit { padding:10px 0; border-radius:0; box-shadow:none; border-inline:0; }
  html.km-mobile-physical #app [data-v44-relay-tracking]:has(article[data-tracking-order] > details[open]) > :is(h1,p,form,.row) { display:none; }
  html.km-mobile-physical #app [data-v44-relay-tracking]:has(article[data-tracking-order] > details[open]) article[data-tracking-order]:not(:has(> details[open])) { display:none; }
  html.km-mobile-physical #app [data-v44-relay-return] { width:100%; min-height:44px; text-align:start; margin:8px 0; }
  html.km-mobile-physical #app :is(#pickupActive,[data-v44-local-receipt]) :is(input:not([type="checkbox"]),button) { min-height:44px; width:100%; max-width:100%; white-space:normal; }
  html.km-mobile-physical #app :is(#pickupActive,[data-v44-local-receipt]) > label { display:grid; gap:4px; margin:8px 0; }
  html.km-mobile-physical #app :is(#pickupActive,[data-v44-local-receipt]) > label:has(input[type="checkbox"]) { display:flex; align-items:flex-start; }
  html.km-mobile-physical #app [data-km-mobile-relay-scan] {
    display:flex; align-items:center; justify-content:center;
    width:100%; min-height:64px; margin:0 0 12px; padding:12px;
    border-radius:12px; background:#16745f; color:#fff; font-weight:700;
  }
  html.km-mobile-physical [data-km-mobile-po-picker] { display:grid; gap:4px; padding:8px 0; }
  html.km-mobile-physical [data-km-mobile-po-picker] select { width:100%; min-width:0; max-width:100%; min-height:44px; }
}
`;
  function syncPoPicker(doc) {
    const nav = doc.querySelector('#app nav[aria-label="Dossiers ouverts"]');
    if (!nav) {
      doc.querySelectorAll('[data-km-mobile-po-picker]').forEach(node => node.remove());
      return;
    }
    const board = nav.querySelector('[data-do="view"][data-id="board"]');
    const buttons = [board,...doc.querySelectorAll('#app [data-do="hub-tab-focus"]')]
      .filter(b => b && !b.disabled && b.dataset.id);
    const entries = [...new Map(buttons.map(b => [b.dataset.id,b])).values()];
    if (!entries.length) return;
    const active = entries.find(b => b.getAttribute('aria-current') === 'page')?.dataset.id || '';
    const signature = JSON.stringify(entries.map(b => [b.dataset.id,b.textContent,active === b.dataset.id]));
    let picker = nav.previousElementSibling;
    if (picker?.dataset.kmMobilePoPicker === signature) return;
    doc.querySelectorAll('[data-km-mobile-po-picker]').forEach(node => node.remove());
    picker = doc.createElement('label');
    picker.dataset.kmMobilePoPicker = signature;
    picker.append(doc.createTextNode('Dossier ouvert'));
    const select = doc.createElement('select');
    if (!active) {
      const placeholder = doc.createElement('option');
      placeholder.value = ''; placeholder.textContent = 'Choisir un dossier'; placeholder.disabled = true;
      select.append(placeholder);
    }
    for (const b of entries) {
      const option = doc.createElement('option');
      option.value = b.dataset.id; option.textContent = b.textContent.trim();
      select.append(option);
    }
    select.value = active;
    select.addEventListener('change', () => {
      // Dispatch the original, still connected control; the Hub owns validation and context.
      const liveNav = doc.querySelector('#app nav[aria-label="Dossiers ouverts"]');
      const liveButtons = [liveNav?.querySelector('[data-do="view"][data-id="board"]'),
        ...doc.querySelectorAll('#app [data-do="hub-tab-focus"]')];
      const current = liveButtons.find(b => b && b.dataset.id === select.value && b.isConnected && !b.disabled);
      if (nativeControlAvailable(current)) current.click();
      else select.value = active;
    });
    picker.append(select);
    nav.before(picker);
  }

  const icons = {
    home:'M3 10 12 3l9 7v10h-6v-6H9v6H3z',
    menu:'M4 6h16M4 12h16M4 18h16',
    scanner:'M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M6 9v6M9 9v6M12 9v6M15 9v6M18 9v6',
    orders:'M4 7h16v13H4zM4 7l4-4h8l4 4M12 7v5',
    action:'M12 3 2 21h20zM12 9v5M12 17v1',
    ops:'M3 12h4l3-7 4 14 3-7h4',
    hub:'M3 10 12 3l9 7v10H3zM8 20v-8h8v8',
    relay:'M3 7h18v13H3zM2 7l3-4h14l3 4M9 20v-7h6v7',
    shipping:'M2 5h12v12H2zM14 9h4l4 4v4h-8M6 17v2M18 17v2',
    cash:'M3 6h18v14H3zM3 9h18M15 14h3',
    sourcing:'M4 4h16v16H4zM8 8h8M8 12h8M8 16h5',
    catalog:'M3 4h8v7H3zM13 4h8v7h-8zM3 13h8v7H3zM13 13h8v7h-8z',
    default:'M4 4h16v16H4zM8 8h8M8 12h8M8 16h5',
  };
  function icon(key) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('fill','none');
    svg.setAttribute('stroke','currentColor');
    svg.setAttribute('stroke-width','1.7');
    svg.setAttribute('stroke-linecap','round');
    svg.setAttribute('stroke-linejoin','round');
    svg.setAttribute('aria-hidden','true');
    const path = document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',icons[key] || icons.default);
    svg.append(path);
    return svg;
  }

  root.KomerceV44Mobile = function mount({groups, destinations, actor, home, current, label, navigate}) {
    if (document.querySelector('.km-mobile-bar')) return;
    const nav = document.getElementById('nav');
    const header = document.querySelector('body > header');
    if (!nav || !header || typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) return;
    const media = matchMedia('(max-width:767px)');
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    const bar = document.createElement('nav');
    bar.className = 'km-mobile-bar';
    bar.setAttribute('aria-label','Navigation mobile');
    const dialog = document.createElement('dialog');
    dialog.className = 'km-mobile-menu';
    dialog.id = 'km-mobile-menu';
    dialog.setAttribute('aria-labelledby','km-mobile-menu-title');
    const head = document.createElement('div');
    head.className = 'km-mobile-menu-head';
    const title = document.createElement('h2');
    title.id = 'km-mobile-menu-title';
    title.textContent = 'Menu Komerce';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Fermer';
    close.addEventListener('click', () => dialog.close());
    head.append(title, close);
    const list = document.createElement('div');
    list.className = 'km-mobile-menu-list';
    dialog.append(head, list);
    document.body.append(bar, dialog);
    let last = '', menuButton;

    function select(key) {
      if (!destinations.includes(key)) return;
      if (dialog.open) dialog.close();
      navigate(key);
    }
    function button(key, text, glyph, action, active) {
      const b = document.createElement('button');
      b.type = 'button';
      if (glyph) b.append(icon(glyph));
      const span = document.createElement('span');
      span.textContent = text;
      b.append(span);
      if (active) b.setAttribute('aria-current','page');
      b.addEventListener('click',action || (() => select(key)));
      return b;
    }
    const openScanner = () => root.open('/scan/index.html','_blank','noopener');
    function refresh() {
      if (!media.matches) return;
      const state = model(groups(), destinations, actor, home);
      if (!state.landing || !state.menu.length) {
        document.body.classList.remove('km-mobile-m1');
        return;
      }
      const selected = current();
      const signature = JSON.stringify([state, selected]);
      document.body.classList.add('km-mobile-m1');
      if (signature === last) return;
      last = signature;
      bar.replaceChildren(button(state.landing,'Accueil','home',null,selected === state.landing));
      const scan = scannerAllowed(actor, destinations);
      for (const key of state.quick.slice(0, scan ? 1 : 2)) bar.append(button(key,label(key),key,null,key === selected));
      if (scan) bar.append(button(null,'Scanner','scanner',openScanner));
      menuButton = button(null,'Menu','menu',() => {
        if (!dialog.open) dialog.showModal();
        menuButton.setAttribute('aria-expanded','true');
      });
      menuButton.setAttribute('aria-controls',dialog.id);
      menuButton.setAttribute('aria-expanded',String(dialog.open));
      bar.append(menuButton);
      list.replaceChildren();
      for (const group of state.menu) {
        const details = document.createElement('details');
        details.open = group.keys.includes(selected);
        const summary = document.createElement('summary');
        summary.textContent = group.label;
        details.append(summary);
        for (const key of group.keys) details.append(button(key,label(key),null,null,key === selected));
        list.append(details);
      }
    }
    dialog.addEventListener('close', () => {
      menuButton?.setAttribute('aria-expanded','false');
      if (media.matches) menuButton?.focus();
    });
    function height() {
      if (media.matches && document.body.classList.contains('km-mobile-m1')) {
        document.documentElement.style.setProperty('--km-shell-height',header.getBoundingClientRect().height + 'px');
      }
    }
    const frameBindings = new WeakSet();
    const documents = new Map();
    function unmountComponents(doc) {
      const binding = documents.get(doc);
      if (!binding) return;
      binding.observer.disconnect();
      binding.orderReturn?.dispose();
      binding.relayTracking?.dispose();
      doc.querySelectorAll('[data-v44-finance-tabs]').forEach(node=>node.remove());
      doc.querySelectorAll('[data-v44-finance-native-tabs]').forEach(node=>node.removeAttribute('data-v44-finance-native-tabs'));
      doc.querySelectorAll('[data-v44-relay-spaces],[data-v44-transport-jump]').forEach(node=>node.remove());
      doc.querySelectorAll('[data-v44-relay-native-spaces]').forEach(node=>node.removeAttribute('data-v44-relay-native-spaces'));
      doc.querySelectorAll('table[data-v44-flat-list]').forEach(clearFlatTable);
      doc.querySelectorAll('[data-v44-mobile-order-filter]').forEach(node => node.remove());
      doc.querySelectorAll('[data-v44-mobile-order-tabs]').forEach(node => node.removeAttribute('data-v44-mobile-order-tabs'));
      doc.querySelectorAll('[data-v44-mobile-order-list]').forEach(node => node.removeAttribute('data-v44-mobile-order-list'));
      doc.querySelectorAll('[data-v44-mobile-order-role]').forEach(node => {
        node.removeAttribute('role');
        node.removeAttribute('data-v44-mobile-order-role');
      });
      for (const wrapper of doc.querySelectorAll('[data-km-mobile-table-scroll]')) {
        wrapper.replaceWith(...wrapper.childNodes);
      }
      doc.querySelectorAll('[data-km-mobile-po-picker], [data-km-mobile-relay-scan]').forEach(node => node.remove());
      doc.documentElement.classList.remove('km-mobile-components','km-mobile-physical','km-mobile-reader');
      binding.style.remove();
      documents.delete(doc);
    }
    function mountComponents(doc, physical = '') {
      if (!doc?.head || !doc.body || documents.has(doc)) return;
      const style = doc.createElement('style');
      const reader = doc !== document;
      const orders = reader && !physical && mobileOrdersDocument(doc);
      const finance = reader && !physical && doc.location.pathname==='/dashboards/v43/finance/index.html';
      style.textContent = componentCss + mobileSupportCss + (reader ? mobileReaderCss : '') + (physical ? physicalCss : '') + (orders ? mobileOrdersCss : '');
      doc.head.append(style);
      doc.documentElement.classList.add('km-mobile-components');
      if (physical) doc.documentElement.classList.add('km-mobile-physical');
      if (reader) doc.documentElement.classList.add('km-mobile-reader');
      const orderReturn = orders ? bindOrderReturn(doc) : null;
      const relayTracking = physical === 'relay' ? bindRelayTracking(doc) : null;
      function tables() {
        for (const table of doc.querySelectorAll(tableScopeSelector)) {
          if (!table.isConnected || !table.parentElement || table.closest('[data-km-mobile-table-scroll]') || table.parentElement.closest('table')) continue;
          const wrapper = doc.createElement('div');
          wrapper.className = 'km-mobile-table-scroll';
          wrapper.dataset.kmMobileTableScroll = '';
          table.before(wrapper);
          wrapper.append(table);
        }
      }
      function refreshPhysical() {
        if (!documents.has(doc) || !doc.defaultView || !doc.body) return;
        tables();
        if (orders) { mountOrderFilter(doc); markOrderIndex(doc); orderReturn.refresh(); }
        if (reader) markFlatLists(doc);
        else if(current()==='sourcing'&&destinations.includes('sourcing'))markFlatLists(doc,'main [data-v44-sourcing] table');
        if(finance)syncFinanceTabs(doc);
        if (!reader) syncTransportJump(doc);
        if (physical === 'hub') syncPoPicker(doc);
        if (relayTracking) { syncRelaySpaces(doc); relayTracking.refresh(); }
        if (physical === 'relay' && scannerAllowed(actor, destinations)) {
          const app = doc.getElementById('app');
          if (app && !app.querySelector('[data-km-mobile-relay-scan]')) {
            const scan = doc.createElement('button');
            scan.type = 'button';
            scan.textContent = 'Scanner une étiquette';
            scan.dataset.kmMobileRelayScan = '';
            scan.addEventListener('click',openScanner);
            app.prepend(scan);
          }
        }
      }
      const observer = new MutationObserver(refreshPhysical);
      observer.observe(doc.body,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','inert','hidden','aria-disabled','aria-hidden']});
      documents.set(doc,{style,observer,orderReturn,relayTracking});
      refreshPhysical();
    }
    const presentationBindings = new Map();
    function syncPresentation() {
      const keepPresentation = new Set();
      const shellHeading = document.querySelector('#main > .heading');
      const activeReader = document.querySelector('#main > [data-v44-workspace] > iframe');
      // Reset stale duplicate marks on navigation/reload; only the current
      // authorized same-origin reader is allowed to suppress identical copy.
      if (shellHeading && !activeReader) markDuplicateCopy(shellHeading,null);
      for (const frame of document.querySelectorAll('#main > [data-v44-workspace] > iframe, #main [data-v44-sourcing] > iframe')) {
        if (!frameBindings.has(frame)) {
          frameBindings.add(frame);
          frame.addEventListener('load',syncComponents);
        }
        try {
          const doc = frame.contentDocument;
          if (!doc?.body || doc.location.origin !== location.origin) {
            if (frame === activeReader) markDuplicateCopy(shellHeading,null);
            continue;
          }
          const host = frame.parentElement;
          if (!liveWorkspaceDocument(frame,doc,host)) continue;
          const key = host.dataset.v44Workspace;
          const previousBinding = presentationBindings.get(doc);
          if (previousBinding && (previousBinding.host !== host || previousBinding.frame !== frame)) {
            previousBinding.observer.disconnect();
            presentationBindings.delete(doc);
          }
          if (frame === activeReader && !repeatedReaderHeading.has(key)) markDuplicateCopy(shellHeading,null);
          if (repeatedReaderHeading.has(key)) {
            keepPresentation.add(doc);
            const updateCopy = () => {
              if (!liveWorkspaceDocument(frame,doc,host) || host.dataset.v44Workspace !== current()) return;
              const heading = document.querySelector('#main > .heading');
              const authorized = destinations.includes(key) && doc.location.origin === location.origin &&
                workspacePath(key,doc.location.pathname);
              const reader = authorized ? doc.querySelector('main > .heading, main > .km-compact-hero') : null;
              markDuplicateCopy(heading,reader);
            };
            if (!presentationBindings.has(doc)) {
              const observer = new MutationObserver(updateCopy);
              observer.observe(doc.body,{childList:true,subtree:true,characterData:true});
              presentationBindings.set(doc,{observer,host,frame});
            }
            updateCopy();
          }
          if (readerHeading.has(key) && workspacePath(key,doc.location.pathname) && destinations.includes(key)) {
            keepPresentation.add(doc);
            const update = () => {
              if (!liveWorkspaceDocument(frame,doc,host) || host.dataset.v44Workspace !== current()) return;
              const title = doc.querySelector('main h1');
              host.toggleAttribute('data-v44-reader-heading',Boolean(title?.textContent.trim()));
            };
            if (!presentationBindings.has(doc)) {
              const observer = new MutationObserver(update);
              observer.observe(doc.body,{childList:true,subtree:true,characterData:true});
              presentationBindings.set(doc,{observer,host,frame});
            }
            update();
          }
          if (current() === 'sourcing' && destinations.includes('sourcing') &&
              host.hasAttribute('data-v44-sourcing') && sourcingFramePath(doc.location.pathname,doc.location.search)) {
            // The outer Sourcing tabs are the authority; the reader's detail/return controls remain.
            const outer = host.closest('.sl-root');
            const labels = [...(outer?.querySelectorAll('nav.tabs button, .tabs button') || [])].map(b=>b.textContent.trim());
            if (['Suivi','Sources','Passages'].every(label=>labels.includes(label)) &&
                !doc.getElementById('v44-sourcing-presentation')) {
              const style = doc.createElement('style');
              style.id = 'v44-sourcing-presentation';
              style.textContent = embeddedSourcingCss;
              doc.head.append(style);
            }
          }
        } catch { /* Do not alter foreign or inaccessible documents. */ }
      }
      for (const [doc,binding] of presentationBindings) {
        if (!keepPresentation.has(doc)) {
          binding.observer.disconnect();
          presentationBindings.delete(doc);
        }
      }
    }
    function syncComponents() {
      syncPresentation();
      const active = media.matches && document.body.classList.contains('km-mobile-m1');
      const keep = new Set();
      if (active) {
        keep.add(document);
        mountComponents(document);
        for (const frame of document.querySelectorAll('#main > [data-v44-workspace] > iframe, #main [data-v44-sourcing] > iframe, #integrated-host iframe[data-v44-mobile-post]')) {
          if (!frameBindings.has(frame)) {
            frameBindings.add(frame);
            frame.addEventListener('load',syncComponents);
          }
          try {
            const doc = frame.contentDocument;
            const mode = frame.dataset.v44MobilePost;
            if (doc && doc.URL === 'about:srcdoc' && physicalFrameAllowed(mode,current(),actor,destinations)) {
              keep.add(doc);
              mountComponents(doc,mode);
              continue;
            }
            const key = frame.parentElement.dataset.v44Workspace;
            if (doc && doc.location.origin === location.origin &&
                (workspacePath(key,doc.location.pathname) ||
                 hubConsultationAllowed(key,current(),actor,destinations,doc.location.pathname) ||
                 (current() === 'sourcing' && destinations.includes('sourcing') &&
                  frame.parentElement.hasAttribute('data-v44-sourcing') && sourcingFramePath(doc.location.pathname,doc.location.search)))) {
              keep.add(doc);
              mountComponents(doc);
            }
          } catch { /* No access to a non-same-origin document. */ }
        }
      }
      for (const doc of documents.keys()) if (!keep.has(doc)) unmountComponents(doc);
    }
    function layout() {
      if (!media.matches) {
        if (dialog.open) dialog.close();
        document.body.classList.remove('km-mobile-m1');
        document.documentElement.style.setProperty('--km-shell-height',(header.getBoundingClientRect().height + nav.getBoundingClientRect().height) + 'px');
        syncComponents();
        return;
      }
      refresh();
      height();
      syncComponents();
    }
    new MutationObserver(refresh).observe(nav,{childList:true,subtree:true});
    new MutationObserver(syncComponents).observe(document.getElementById('main'),{childList:true,subtree:true});
    new MutationObserver(syncComponents).observe(document.getElementById('integrated-host'),{childList:true,subtree:true});
    new ResizeObserver(height).observe(header);
    media.addEventListener('change',layout);
    layout();
  };
})(typeof window === 'undefined' ? globalThis : window);
