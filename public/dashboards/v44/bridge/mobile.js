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
    if (actor === 'admin') return destinations.some(key => ['hub','relay','shipping'].includes(key));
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

  function pricingAtelierPath(key, pathname, search, actor) {
    return key === 'eco' && ['market_operator','admin'].includes(actor) &&
      pathname === '/admin/workspaces/pricing' && new URLSearchParams(search).get('v44_embed') === '1';
  }
  const b5ReaderHeading = new Set(['users','providers','settings','docs','communications']);
  function confirmedB5Heading(shell, reader, outerMarket, innerMarket) {
    if(!shell || !reader || !outerMarket || outerMarket!==innerMarket)return false;
    const title=shell.querySelector('h1'),subtitle=shell.querySelector('.sub');
    return Boolean(title?.hasAttribute('data-v44-duplicate-copy') &&
      (!subtitle?.textContent.trim() || subtitle.hasAttribute('data-v44-duplicate-copy')));
  }

  // A heading belongs to one layer. Keep the live reader's heading (and scope)
  // for these workspaces, but never suppress a shell heading containing actions.
  const readerHeading = new Set(['clients','cash','eco','orders']);

  /* Catalog V4 — style the actual server reader, not the frozen mock. */
  const catalogUxCss = `
    #main[data-v44-catalog-layout] [data-v44-catalog-redundant] {display:none!important}
    #main[data-v44-catalog-layout] :is(.cg-root > .heading,.km-market-catalog-context > .heading) {
      min-height:0; margin:0 0 12px; padding:0; gap:8px;
    }
    #main[data-v44-catalog-layout] :is(.cg-root > .heading,.km-market-catalog-context > .heading) h1 {
      font-size:clamp(20px,2.4vw,25px); line-height:1.2; margin:0 0 4px; overflow-wrap:anywhere;
    }
    #main[data-v44-catalog-layout] :is(.cg-tools,form[data-catalog-queue-search]) {
      display:flex; flex-wrap:wrap; align-items:flex-end; gap:10px 12px;
      box-sizing:border-box; min-width:0; width:100%; max-width:100%;
      background:#f7f4ee; border:1px solid #e6ded3; border-radius:10px;
      padding:12px; margin:0 0 12px;
    }
    #main[data-v44-catalog-layout] :is(.cg-tools,form[data-catalog-queue-search]) > label {
      display:flex; flex-direction:column; gap:5px; font-size:12px; font-weight:600;
      color:#5f6b63; min-width:0; max-width:100%; flex:1 1 154px;
    }
    #main[data-v44-catalog-layout] .cg-tools > label:has(#cg-q),
    #main[data-v44-catalog-layout] form[data-catalog-queue-search] > label {flex:3 1 250px}
    #main[data-v44-catalog-layout] .cg-tools > label:has([data-catalog-status]) {flex:1.5 1 190px}
    #main[data-v44-catalog-layout] :is(.cg-tools,form[data-catalog-queue-search]) :is(input:not([type=hidden]),select) {
      display:block; box-sizing:border-box; min-height:40px; width:100%; min-width:0; max-width:100%;
      border:1px solid #cfc7bc; border-radius:7px; background:#fff; color:#1f2924;
      padding:8px 10px; font:inherit; font-size:14px; font-weight:400;
    }
    /* These two legacy filters are explicitly disabled by the real reader.
       Do not offer a control with no supported action; keep the native DOM untouched. */
    #main[data-v44-catalog-layout] .cg-tools > label:has(#cg-cat:disabled),
    #main[data-v44-catalog-layout] .cg-tools > label:has(#cg-sub:disabled) {display:none;}
    #main[data-v44-catalog-layout] .cg-tools select:disabled {
      background:#f7f4ee; color:#5f6b63; cursor:not-allowed; opacity:1;
    }
    #main[data-v44-catalog-layout] :is(.cg-tools,form[data-catalog-queue-search]) > button {
      flex:0 0 auto; min-height:40px; max-width:100%; border:1px solid #cfc7bc; border-radius:7px;
      padding:8px 14px; font:inherit; font-size:13px; font-weight:650; white-space:normal;
      box-sizing:border-box; background:#fff; color:#1f2924; cursor:pointer;
    }
    #main[data-v44-catalog-layout] :is(.cg-tools > button[data-catalog-read="search"],form[data-catalog-queue-search] > button[type="submit"]) {
      background:#1d5b2a; border-color:#1d5b2a; color:#fff;
    }
    #main[data-v44-catalog-layout] :is(.cg-tools,form[data-catalog-queue-search]) :is(input,select,button):focus-visible {
      outline:2px solid #2a7a3e; outline-offset:2px;
    }
    #main[data-v44-catalog-layout] :is(.km-market-pager,[aria-label="Pagination"]) {
      display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin:0 0 10px;
    }
    #main[data-v44-catalog-layout] :is(.km-market-pager,[aria-label="Pagination"]) button {
      min-height:36px; border:1px solid #cfc7bc; border-radius:7px; background:#fff;
      padding:6px 12px; color:#1f2924; font-weight:600;
    }
    #main[data-v44-catalog-layout] :is(.cg-root > .tabs,.km-market-catalog-context > .tabs) {
      display:flex; flex-wrap:wrap; gap:6px; min-width:0;
    }
    #main[data-v44-catalog-layout] :is(.cg-root > .tabs,.km-market-catalog-context > .tabs) > button {
      min-height:40px; white-space:normal; max-width:100%; border-radius:7px;
    }
    @media(max-width:767px){
      #main[data-v44-catalog-layout] :is(.cg-tools,form[data-catalog-queue-search]){gap:8px;padding:10px;}
      #main[data-v44-catalog-layout] :is(.cg-tools,form[data-catalog-queue-search]) > label {flex:1 1 100%;width:100%;}
      #main[data-v44-catalog-layout] :is(.cg-tools,form[data-catalog-queue-search]) > label:has(#cg-q),
      #main[data-v44-catalog-layout] .cg-tools > label:has([data-catalog-status]),
      #main[data-v44-catalog-layout] form[data-catalog-queue-search] > label {flex:1 1 100%}
      #main[data-v44-catalog-layout] :is(.cg-tools,form[data-catalog-queue-search]) :is(input:not([type=hidden]),select,button) {
        min-height:44px; font-size:16px;
      }
      #main[data-v44-catalog-layout] :is(.cg-tools,form[data-catalog-queue-search]) > button{flex:1 1 100px;}
      #main[data-v44-catalog-layout] :is(.cg-root > .tabs,.km-market-catalog-context > .tabs) > button,
      #main[data-v44-catalog-layout] :is(.km-market-pager,[aria-label="Pagination"]) button{min-height:44px;}
    }
  `;
  // The disabled mock switch has no live handler. Preserve every enabled reader action.
  function catalogFrozenSwitch(button) {
    return button?.tagName==='BUTTON' && button.textContent.trim()==='Catalogue pays';
  }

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
  // A direct reader owns its vertical scroll only when it is the last
  // workspace in the shell. A short viewport must remain scrollable.
  function readerFrameHeight(viewport,top,tail){
    if(![viewport,top,tail].every(Number.isFinite)||viewport<=0||top<0||tail<0)return null;
    const available=Math.floor(viewport-top-tail);
    return available>=260?available:null;
  }
  function needsTableWrapper(businessTable,ordersDocument,cardLayout=false){return !cardLayout&&(!businessTable||ordersDocument);}
  const tableScopeSelector = 'main table, #app table, #other-actions table, #rm-client-case table, #rm-pricing-actions table, #rm-structure-actions table';
  const componentCss = `
@media (max-width:767px) {
  html.km-mobile-components :is(main, #app) { min-width:0; max-width:100%; overflow-wrap:anywhere; }
  html.km-mobile-components :is(main, #app) :is(.heading,.toolbar,.tabs,.v4-period,.cg-row,.sl-row,.km-compact-context,.cc-filters) {
    flex-wrap:wrap; gap:8px; min-width:0;
  }
  html.km-mobile-components :is(main, #app) :is(.heading,.toolbar,.cc-filters,.sl-row,.row,.sl-filters) > * { min-width:0; max-width:100%; }
  html.km-mobile-components :is(main, #app) :is(.sl-flow:not([data-v44-sourcing-layout] .sl-flow),.overview-kpis,.op-types) {
    grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px;
  }
  /* Legacy V43 may wrap; V44 preserves its horizontal chain with local scrolling. */
  html.km-mobile-components main .ops52-flow:not([data-v44-post-load]) {
    grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr));
    gap:var(--km-space-sm,8px);
  }
  html.km-mobile-components main .ops52-col { min-width:0; max-width:100%; }
  html.km-mobile-components main .ops52-flow:not([data-v44-post-load]) .ops52-col::after { content:none; }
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
  html.km-mobile-components :is(main, #app) :is(.grid:not([data-v44-finance-indicators]),.v4-pilot .grid,.sl-metrics:not([data-v44-sourcing-layout] .sl-metrics),.cg-metrics:not([data-v44-catalog-layout] .cg-metrics),.mk43 .metrics) {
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
  html.km-mobile-components :is(main, #app) :focus-visible { outline:2px solid #2a7a3e; outline-offset:2px; }
}
`;


  // V44-M phase 2: opt in only to the actual, authorized Orders reader.
  function mobileOrdersDocument(doc) {
    return doc?.location?.pathname === '/dashboards/v43/orders/index.html' &&
      doc.body?.dataset.destination === 'orders';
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
    if (!choices.length) {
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
      const target = buttons.find(button => button.dataset.recordTab === filter.value);
      if (target?.isConnected && !target.disabled) target.click();
    });
    tabs.before(filter);
    tabs.dataset.v44MobileOrderTabs = '';
  }
  function orderIndexHeaders(headers) {
    return ['Référence|Marché|État|Unités|Client|Montant|Date','Référence|Marché|État|Unités','Référence|Marché|État|Unités|Action'].includes(headers.join('|'));
  }
  function markOrderIndex(doc) {
    for (const table of doc.querySelectorAll('main#main > [data-record-results] > .panel > .sheet table')) {
      const headers=[...table.querySelectorAll('thead tr > th')].map(th => th.textContent.trim());
      if (!orderIndexHeaders(headers)) continue;
      if ([...table.querySelectorAll('tbody > tr')].some(row=>row.cells.length!==headers.length)) continue;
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
  const mobileOrdersCss = `
@media (max-width:767px) {
  html.km-mobile-components body[data-destination="orders"] { background:#fff; }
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
  /* Canonical 4-column order index (and older 5-column reader): no forced
     horizontal scroll. Every original cell and action stays in the DOM. */
  html.km-mobile-components body[data-destination="orders"] main#main [data-record-results] > .panel > .sheet:has(table[data-v44-mobile-order-list]) {
    width:100%; min-width:0; max-width:100%; box-sizing:border-box; overflow:visible;
  }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] {
    display:block; width:100%; min-width:0; max-width:100%; position:relative;
    box-sizing:border-box; table-layout:auto;
  }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] > thead {
    position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap;
  }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] > tbody {
    display:grid; grid-template-columns:minmax(0,1fr); gap:8px; width:100%; min-width:0;
  }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] > tbody > tr {
    display:grid; grid-template-columns:minmax(0,1fr); gap:4px;
    padding:10px 12px; min-width:0; max-width:100%; box-sizing:border-box;
    border:1px solid var(--km-color-line,#e6ded3); border-radius:8px; background:#fff;
  }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] > tbody > tr > td {
    display:grid; grid-template-columns:minmax(0,5rem) minmax(0,1fr); gap:8px;
    width:100%; min-width:0; max-width:100%; box-sizing:border-box;
    border:0; padding:2px 0; text-align:start!important; white-space:normal;
    overflow-wrap:anywhere; background:transparent; align-items:start;
  }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] td[data-label]::before {
    content:attr(data-label); color:var(--km-color-muted,#5f6b63); font-size:12px; font-weight:400;
  }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] td:first-child {
    display:block; font-size:14px; font-weight:650; border-bottom:1px solid var(--km-color-line,#e6ded3);
    padding-bottom:6px; margin-bottom:2px; overflow-wrap:anywhere;
  }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] > tbody > tr > td[data-label]:not(:first-child):has(> .km-flag) { display:flex; align-items:center; }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] td[data-label]:has(> .km-flag)::before { flex:0 0 5rem; }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] td[data-label]:not(:first-child) > span { justify-self:start; }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] td:first-child::before { content:none; }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] td > :is(span,button,a) {
    min-width:0; max-width:100%; white-space:normal; overflow-wrap:anywhere;
  }
  html.km-mobile-components body[data-destination="orders"] main#main table[data-v44-mobile-order-list] .open-row {
    min-height:44px; padding:6px 0; text-align:start;
  }
}
`;

  if (typeof module === 'object' && module.exports) {
    module.exports = { catalogUxCss, catalogFrozenSwitch, model, workspacePath, pricingAtelierPath, confirmedB5Heading, componentCss, scannerAllowed, physicalFrameAllowed, sourcingFramePath, readerHeading, repeatedReaderHeading, sameHeadingText, embeddedSourcingCss, tableScopeSelector, liveWorkspaceDocument, markDuplicateCopy, hubConsultationAllowed, mobileOrdersDocument, orderFilterOptions, orderIndexHeaders, mobileOrdersCss, readerFrameHeight, needsTableWrapper };
    return;
  }

  const css = `
/* The authorized reader gets exactly the remaining viewport, not a second
 * page-height canvas beneath the shell navigation. No overflow is hidden. */
body > main#main > [data-v44-fit-reader] > iframe.integrated-frame {
  box-sizing:border-box; height:var(--v44-reader-height); min-height:0; max-height:none;
  width:100%; min-width:0; display:block;
}
/* D2: suppress only text already visible verbatim in the active reader. */
body > main#main > .heading [data-v44-duplicate-copy] { display:none; }
/* The Catalogue shell heading is a frozen demo, not the server scope. */
body > main#main:has(> [data-v44-workspace="catalog"]) > .heading[data-v44-catalog-shell-heading] {display:none;}
body:has(> main#main > [data-v44-workspace="catalog"]) > header #market:not([hidden]) {
  border:1px solid #cfc7bc; border-radius:8px; min-height:36px; color:#1f2924; background:#fff;
  padding-inline:10px; max-width:100%; text-overflow:ellipsis;
}
@media(max-width:767px){
  body:has(> main#main > [data-v44-workspace="catalog"]) > header #market:not([hidden]){min-height:44px}
}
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
  /* Un seul métier : rien à choisir, l'en-tête tient sur une ligne. */
  body.km-mobile-m1 > header #role:disabled { display:none; }
  body.km-mobile-m1.km-mobile-logout > header [data-v44-logout] { display:none; }
  body.km-mobile-m1 > header #market-label { white-space:normal; overflow-wrap:anywhere; }
  body.km-mobile-m1 > #nav { display:none; }
  /* The functional post strip is shared across viewports; only the legacy
     navigation is replaced by the mobile bottom menu. */
  body.km-mobile-m1 > #nav:has(> [data-v44-value-chain]) {
    display:block; min-width:0; width:100%; max-width:100%;
    height:auto; min-height:0; padding:0; box-sizing:border-box;
  }
  body.km-mobile-m1 > #nav:has(> [data-v44-value-chain]) > :not([data-v44-value-chain]) {
    display:none !important;
  }
  body.km-mobile-m1 > #nav > [data-v44-value-chain] { box-sizing:border-box; max-width:100%; }
  body.km-mobile-m1 > #nav > [data-v44-value-chain] ol { max-width:100%; overscroll-behavior-x:contain; }
  body.km-mobile-m1 > main#main { padding:12px 12px calc(var(--km-mobile-bottom) + 12px); }
  body.km-mobile-m1 > #integrated-stage:not([hidden]) {
    height:calc(100dvh - var(--km-shell-height, 52px) - var(--km-mobile-bottom));
    padding:4px 8px; min-height:0;
  }
  /* One outer surface for a direct workspace; preserve controls and appended actions. */
  body.km-mobile-m1 > main#main > [data-v44-workspace] {
    padding:0;
    border:0;
    border-radius:0;
    background:transparent;
    box-shadow:none;
    min-width:0;
  }
  body.km-mobile-m1 > main#main > [data-v44-workspace] > iframe.integrated-frame {
    border:0;
    border-radius:0;
    min-width:0;
    max-width:100%;
  }
  body.km-mobile-m1 > #overlay { bottom:var(--km-mobile-bottom); }
  body.km-mobile-m1 > .km-mobile-bar {
    display:flex; position:fixed; z-index:35; bottom:0; left:0; right:0;
    height:var(--km-mobile-bottom); padding:4px 4px calc(4px + env(safe-area-inset-bottom, 0px));
    background:var(--km-color-surface,#fff); border-top:1px solid var(--km-color-line,#e6ded3);
  }
  .km-mobile-bar button { flex:1 1 0; min-width:0; min-height:44px; display:flex; flex-direction:column;
    justify-content:center; align-items:center; gap:3px; border-radius:8px; padding:4px 2px;
    background:transparent; color:var(--km-color-ink,#1f2924); font:inherit; font-size:11px; }
  .km-mobile-bar button[aria-current=page] { color:var(--km-color-brand,#2a7a3e); background:#f7f4ee; font-weight:700; }
  .km-mobile-bar button span { text-align:center; overflow-wrap:anywhere; line-height:1.15; }
  .km-mobile-bar svg { width:21px; height:21px; flex:none; }
  body.km-mobile-m1 > .km-mobile-menu[open] { display:flex; flex-direction:column; position:fixed; inset:0;
    margin:0; max-width:none; max-height:none; width:100%; height:100dvh; padding:0;
    border:0; color:var(--km-color-ink,#1f2924); background:var(--km-color-surface,#fff); }
  .km-mobile-menu::backdrop { background:#182d4266; }
  .km-mobile-menu-head { display:flex; align-items:center; justify-content:space-between; padding:12px 16px;
    border-bottom:1px solid var(--km-color-line,#e6ded3); }
  .km-mobile-menu-head h2 { font-size:20px; margin:0; }
  .km-mobile-menu-list { overflow:auto; flex:1; padding:8px 16px calc(12px + env(safe-area-inset-bottom,0px)); }
  .km-mobile-menu details { border-bottom:1px solid var(--km-color-line,#e6ded3); }
  .km-mobile-menu summary { min-height:48px; display:flex; align-items:center; justify-content:space-between;
    cursor:pointer; font-weight:650; list-style:none; }
  .km-mobile-menu summary::after { content:'+'; font-size:20px; }
  .km-mobile-menu details[open] summary::after { content:'−'; }
  .km-mobile-menu button { min-height:44px; font:inherit; border:0; background:transparent;
    color:inherit; text-align:left; padding:8px 12px; border-radius:6px; }
  .km-mobile-menu-list button { display:block; width:100%; padding-left:20px; }
  [data-v44-mobile-direction-group] { border-bottom:1px solid var(--km-color-line,#e6ded3); padding:6px 0; }
  [data-v44-mobile-direction-group] > h3 { font-size:12px; color:var(--km-color-muted,#5f6b63); margin:8px 12px 4px; font-weight:650; }
  .km-mobile-menu > [data-v44-mobile-logout] { flex:none; min-height:48px; margin:8px 16px calc(12px + env(safe-area-inset-bottom,0px)); border:1px solid #d9cfc0; border-radius:8px; background:#fff; color:#1f2924; font:inherit; font-weight:600; }
  .km-mobile-menu-list button[aria-current=page] { font-weight:700; background:#f7f4ee; color:var(--km-color-brand,#2a7a3e); }
  .km-mobile-bar button:focus-visible,.km-mobile-menu button:focus-visible,.km-mobile-menu summary:focus-visible { outline:2px solid #2a7a3e; outline-offset:2px; }
}
.km-mobile-bar, .km-mobile-menu { display:none; }
`;
  const physicalCss = `
@media (max-width:767px) {
  html.km-mobile-physical #app { min-width:0; max-width:100%; }
  html.km-mobile-physical #app :is(.row,.tabs,.scannerbar,.relay-tabs,.v43-order-tabs) { flex-wrap:wrap; gap:8px; min-width:0; }
  html.km-mobile-physical #app :is(.row,.tabs,.scannerbar) > * { min-width:0; max-width:100%; }
  html.km-mobile-physical #app :is(.card,.panel,.dispatch-meta) { min-width:0; overflow-wrap:anywhere; }
  html.km-mobile-physical #app :is(.dispatch-grid,.v34-dossier-flow) { grid-template-columns:minmax(0,1fr); }
  html.km-mobile-physical #app :is(.scannerbar input,.scannerbar select) { width:100%; min-width:0; }
  html.km-mobile-physical #app [data-km-mobile-relay-scan] {
    display:flex; align-items:center; justify-content:center;
    width:100%; min-height:64px; margin:0 0 12px; padding:12px;
    border-radius:12px; background:#2a7a3e; color:#fff; font-weight:700;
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
    // The native Kanban tab already covers the sole board entry.
    // Keep the picker when another dossier exists; keep the native nav unchanged.
    if (!entries.length || (entries.length === 1 && entries[0] === board)) {
      doc.querySelectorAll('[data-km-mobile-po-picker]').forEach(node => node.remove());
      return;
    }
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
      if (current) current.click();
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

  root.KomerceV44Mobile = function mount({groups, destinations, actor, home, current, label, navigate, shippingStation, openShipping}) {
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
      const primary=[...nav.querySelectorAll('[data-v44-mock-entry]')].map(b=>({id:b.dataset.v44MockEntry,page:b.dataset.v44MockPage,label:b.textContent.trim(),disabled:b.disabled,active:b.getAttribute('aria-current')==='page'}));
      const covered=new Set(primary.map(e=>e.page).filter(Boolean));
      // Commande 360° ouvre sa propre page. Ma recette reste absente : elle se joue sur ordinateur.
      const links=[...nav.querySelectorAll('[data-v44-order360]')].map(a=>({text:a.textContent.trim(),href:a.getAttribute('href'),group:a.closest('[data-v44-direction-group]')?.dataset.v44DirectionGroup}));
      const signature = JSON.stringify([state, selected,shippingStation?.(),primary,links]);
      document.body.classList.add('km-mobile-m1');
      if (signature === last) return;
      last = signature;
      function openPrimary(id){
        const source=[...nav.querySelectorAll('[data-v44-mock-entry]')].find(b=>b.dataset.v44MockEntry===id);
        if(!source||source.disabled)return;
        if(dialog.open)dialog.close();
        source.click();
      }
      const landing=primary.find(e=>e.page===state.landing&&!e.disabled)||primary.find(e=>!e.disabled);
      bar.replaceChildren(button(state.landing,'Accueil','home',landing?()=>openPrimary(landing.id):null,landing?landing.active:selected===state.landing));
      const scan = scannerAllowed(actor, destinations);
      // Functional menus have their own distinct subviews. A technical
      // shortcut must not open the same page while losing the intended subview.
      for (const key of state.quick.filter(k=>!covered.has(k)).slice(0, scan ? 1 : 2)) bar.append(button(key,label(key),key,null,key === selected));
      if (scan) bar.append(button(null,'Scanner','scanner',openScanner));
      menuButton = button(null,'Menu','menu',() => {
        if (!dialog.open) dialog.showModal();
        menuButton.setAttribute('aria-expanded','true');
      });
      menuButton.setAttribute('aria-controls',dialog.id);
      menuButton.setAttribute('aria-expanded',String(dialog.open));
      bar.append(menuButton);
      list.replaceChildren();
      if (['admin','market_operator'].includes(actor)) {
        const primaryByPage = new Map(primary.map(entry=>[entry.page,entry]));
        for (const group of state.menu) {
          const section=document.createElement('section');
          section.dataset.v44MobileDirectionGroup=group.id;
          section.setAttribute('aria-label',group.label);
          if(group.keys.length>1 || (actor==='admin'&&group.keys.includes('shipping'))){
            const heading=document.createElement('h3');
            heading.textContent=group.label;
            section.append(heading);
          }
          for (const key of group.keys) {
            const entry=primaryByPage.get(key);
            if(entry){
              const control=button(entry.page,entry.label,null,()=>openPrimary(entry.id),entry.active);
              control.dataset.v44MobileEntry=entry.id;
              control.disabled=entry.disabled;
              section.append(control);
            } else if(actor==='admin'&&key==='shipping'&&openShipping){
              for(const station of root.KomerceV44PostNavigation?.shippingStations(actor,destinations)||[]){
                section.append(button(key,station.label,null,()=>{if(dialog.open)dialog.close();openShipping(station.id);},selected===key&&shippingStation?.()===station.id));
              }
            } else section.append(button(key,label(key),null,null,key===selected));
          }
          for(const link of links.filter(l=>l.group===group.id))section.append(button(null,link.text,null,()=>{if(dialog.open)dialog.close();root.location.assign(link.href);}));
          list.append(section);
        }
      } else {
      if(primary.length){
        const station=document.createElement('details');station.setAttribute('aria-label','Menu du poste métier');station.dataset.v44MobilePrimary='';station.open=true;
        const caption=document.createElement('summary');caption.textContent='Mon espace métier';station.append(caption);
        for(const entry of primary){
          const control=button(entry.page,entry.label,null,()=>openPrimary(entry.id),entry.active);
          control.dataset.v44MobileEntry=entry.id;control.disabled=entry.disabled;station.append(control);
        }
        list.append(station);
      }
      for (const group of state.menu) {
        const secondary=group.keys.filter(k=>!covered.has(k));
        if(!secondary.length)continue;
        const details = document.createElement('details');
        details.open = secondary.includes(selected);
        const summary = document.createElement('summary');
        summary.textContent = group.label;
        details.append(summary);
        for (const key of secondary){
          if(actor==='admin'&&key==='shipping'&&openShipping){
            for(const station of root.KomerceV44PostNavigation?.shippingStations(actor,destinations)||[]){
              details.append(button(key,station.label,null,()=>{if(dialog.open)dialog.close();openShipping(station.id);},selected===key&&shippingStation?.()===station.id));
            }
          }else details.append(button(key,label(key),null,null,key===selected));
        }
        list.append(details);
      }
      }
    }
    // La déconnexion rejoint le bas du menu : l'en-tête du téléphone garde le marché et la période.
    const leave=document.createElement('button');leave.type='button';leave.textContent='Déconnexion';leave.dataset.v44MobileLogout='';
    leave.addEventListener('click',()=>{dialog.close();header.querySelector('[data-v44-logout]')?.click();});
    dialog.append(leave);document.body.classList.add('km-mobile-logout');
    dialog.addEventListener('close', () => {
      menuButton?.setAttribute('aria-expanded','false');
      if (media.matches) menuButton?.focus();
    });
    function height() {
      if (media.matches && document.body.classList.contains('km-mobile-m1')) {
        document.documentElement.style.setProperty('--km-shell-height',(header.getBoundingClientRect().height + nav.getBoundingClientRect().height) + 'px');
      }
    }
    const main = document.getElementById('main');
    let fitScheduled=false;
    function fitReader(){
      fitScheduled=false;
      const host=main.querySelector(':scope > [data-v44-workspace]');
      if(!host)return;
      const clear=()=>{host.removeAttribute('data-v44-fit-reader');host.style.removeProperty('--v44-reader-height');};
      const frame=host.querySelector(':scope > iframe.integrated-frame');
      const key=host.dataset.v44Workspace;
      if(!frame||host!==main.lastElementChild||main.hidden||key!==current()||!destinations.includes(key)){clear();return;}
      try{
        const doc=frame.contentDocument;
        if(!liveWorkspaceDocument(frame,doc,host)||doc.location.origin!==location.origin||
           !(workspacePath(key,doc.location.pathname)||pricingAtelierPath(key,doc.location.pathname,doc.location.search,actor))||!frame.getClientRects().length){clear();return;}
        const pixels=(element,property)=>Math.max(0,parseFloat(getComputedStyle(element)[property])||0);
        const tail=pixels(main,'paddingBottom')+pixels(main,'borderBottomWidth')+pixels(main,'marginBottom')+
          pixels(host,'paddingBottom')+pixels(host,'borderBottomWidth')+pixels(host,'marginBottom')+pixels(frame,'marginBottom');
        const size=readerFrameHeight(document.documentElement.clientHeight,frame.getBoundingClientRect().top+window.scrollY,tail);
        if(size===null){clear();return;}
        const value=size+'px';
        if(host.style.getPropertyValue('--v44-reader-height')!==value)host.style.setProperty('--v44-reader-height',value);
        if(!host.hasAttribute('data-v44-fit-reader'))host.setAttribute('data-v44-fit-reader','');
      }catch{clear();}
    }
    function scheduleFit(){
      if(!fitScheduled){fitScheduled=true;window.requestAnimationFrame(fitReader);}
    }
    const frameBindings = new WeakSet();
    const documents = new Map();
    function unmountComponents(doc) {
      const binding = documents.get(doc);
      if (!binding) return;
      binding.observer.disconnect();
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
      doc.documentElement.classList.remove('km-mobile-components','km-mobile-physical');
      binding.style.remove();
      documents.delete(doc);
    }
    function mountComponents(doc, physical = '') {
      if (!doc?.head || !doc.body || documents.has(doc)) return;
      const style = doc.createElement('style');
      const orders = !physical && mobileOrdersDocument(doc);
      style.textContent = componentCss + (physical ? physicalCss : '') + (orders ? mobileOrdersCss : '');
      doc.head.append(style);
      doc.documentElement.classList.add('km-mobile-components');
      if (physical) doc.documentElement.classList.add('km-mobile-physical');
      function tables() {
        for (const table of doc.querySelectorAll(tableScopeSelector)) {
          if (!table.isConnected || !table.parentElement || table.parentElement.closest('table')) continue;
          const existing=table.closest('[data-km-mobile-table-scroll]');
          if(table.hasAttribute('data-v44-mobile-order-list')||!needsTableWrapper(table.classList.contains('km-business-table'),orders,table.matches('.v44-business-table[data-v44-list-layout="cards"]'))){
            if(existing&&existing.parentNode)existing.replaceWith(...existing.childNodes);
            continue;
          }
          if(existing)continue;
          const wrapper = doc.createElement('div');
          wrapper.className = 'km-mobile-table-scroll';
          wrapper.dataset.kmMobileTableScroll = '';
          table.before(wrapper);
          wrapper.append(table);
        }
      }
      function refreshPhysical() {
        if (!documents.has(doc) || !doc.defaultView || !doc.body) return;
        if (orders) { mountOrderFilter(doc); markOrderIndex(doc); }
        tables();
        if (physical === 'hub') syncPoPicker(doc);
        if (physical === 'relay' && scannerAllowed(actor, destinations)) {
          const app = doc.getElementById('app');
          const nativeScanner=app?.querySelector('.scannerbar'); // V44_NATIVE_SCANNER_PRIORITY
          const shortcut=app?.querySelector('[data-km-mobile-relay-scan]');
          if(nativeScanner&&shortcut)shortcut.remove();
          if (app && !nativeScanner && !app.querySelector('[data-km-mobile-relay-scan]')) {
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
      observer.observe(doc.body,{childList:true,subtree:true});
      documents.set(doc,{style,observer});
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
              if(b5ReaderHeading.has(key))host.toggleAttribute('data-v44-reader-heading',confirmedB5Heading(heading,reader,
                document.getElementById('market')?.value,doc.querySelector('main')?.dataset.compactMarket));
            };
            if (!presentationBindings.has(doc)) {
              const observer = new MutationObserver(updateCopy);
              observer.observe(doc.body,{childList:true,subtree:true,characterData:true});
              presentationBindings.set(doc,{observer,host,frame});
            }
            updateCopy();
          }
          if (key==='catalog' && workspacePath(key,doc.location.pathname) && destinations.includes(key) &&
              doc.querySelector('main[data-v44-catalog-layout]')) {
            keepPresentation.add(doc);
            if(!doc.getElementById('v44-catalog-ux-v4')){
              const style=doc.createElement('style'); style.id='v44-catalog-ux-v4'; style.textContent=catalogUxCss;
              doc.head.append(style);
            }
            const updateCatalog=()=>{
              if(!liveWorkspaceDocument(frame,doc,host)||current()!=='catalog')return;
              const heading=document.querySelector('#main > .heading');
              const controls=[...(heading?.querySelectorAll('button,a[href],input,select,textarea,[role=button],[tabindex],[contenteditable]')||[])];
              // This heading is outside the real iframe and contains only the obsolete mock switch.
              if(heading)heading.toggleAttribute('data-v44-catalog-shell-heading',controls.every(catalogFrozenSwitch));
              for(const button of doc.querySelectorAll('main[data-v44-catalog-layout] .cg-root > .heading button')){
                button.toggleAttribute('data-v44-catalog-redundant',button.disabled&&catalogFrozenSwitch(button));
              }
            };
            if(!presentationBindings.has(doc)){
              const observer=new MutationObserver(updateCatalog);
              observer.observe(doc.body,{childList:true,subtree:true,characterData:true});
              presentationBindings.set(doc,{observer,host,frame});
            }
            updateCatalog();
          }
          if (readerHeading.has(key) && workspacePath(key,doc.location.pathname) && destinations.includes(key)) {
            keepPresentation.add(doc);
            if(key==='orders' && mobileOrdersDocument(doc) && !doc.getElementById('v44-orders-form-ux')){
              const style=doc.createElement('style'); style.id='v44-orders-form-ux';
              style.textContent=`
                #recipe-independent > form {
                  display:grid; grid-template-columns:minmax(0,1fr) minmax(0,2fr) auto;
                  align-items:end; gap:8px 12px; min-width:0; max-width:100%;
                  border:1px solid #e6ded3; border-radius:8px; padding:12px; margin:8px 0; background:#fff;
                }
                #recipe-independent > form > strong {grid-column:1/-1;font-size:13px;}
                #recipe-independent > form > label {display:grid;gap:4px;min-width:0;font-size:12px;color:#5f6b63;}
                #recipe-independent > form :is(input:not([type=hidden]),select) {
                  width:100%; min-width:0; max-width:100%; min-height:40px; box-sizing:border-box;
                  border:1px solid #cfc7bc; border-radius:7px; padding:8px 10px; font:inherit; font-size:14px; background:#fff;color:#1f2924;
                }
                #recipe-independent > form > button {min-height:40px; max-width:100%; white-space:normal; border-radius:7px; padding:8px 12px; color:#fff; background:#1d5b2a;}
                #recipe-independent > form :is(input,select,button):focus-visible {outline:2px solid #2a7a3e;outline-offset:2px;}
                @media(max-width:767px){
                  #recipe-independent > form{grid-template-columns:minmax(0,1fr);}
                  #recipe-independent > form :is(input:not([type=hidden]),select,button){min-height:44px;font-size:16px;}
                }
              `;
              doc.head.append(style);
            }
            const update = () => {
              if (!liveWorkspaceDocument(frame,doc,host) || host.dataset.v44Workspace !== current()) return;
              const title = doc.querySelector('main h1');
              host.toggleAttribute('data-v44-reader-heading',Boolean(title?.textContent.trim() && (key!=='orders'||title.getClientRects().length)));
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
      scheduleFit();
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
    new MutationObserver(refresh).observe(nav,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-current','disabled']});
    new MutationObserver(syncComponents).observe(document.getElementById('main'),{childList:true,subtree:true});
    new MutationObserver(syncComponents).observe(document.getElementById('integrated-host'),{childList:true,subtree:true});
    const shellResize = new ResizeObserver(height);
    shellResize.observe(header);
    shellResize.observe(nav);
    const fitObserver=new ResizeObserver(scheduleFit);
    [header,nav,main].forEach(element=>fitObserver.observe(element));
    window.addEventListener('resize',scheduleFit);
    media.addEventListener('change',layout);
    layout();
  };
})(typeof window === 'undefined' ? globalThis : window);
