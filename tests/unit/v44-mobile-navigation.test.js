/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Mobile navigation must project, never extend, the authorized V44 destinations.
 */
'use strict';
const { model, workspacePath, componentCss, scannerAllowed, physicalFrameAllowed, sourcingFramePath, readerHeading, repeatedReaderHeading, sameHeadingText, embeddedSourcingCss, tableScopeSelector, liveWorkspaceDocument, markDuplicateCopy, hubConsultationAllowed, mobileOrdersDocument, orderFilterOptions, orderIndexHeaders, mobileOrdersCss, flatListAllowed, mobileReaderCss, returnOrderAnchor, relaySpaceChoices, transportChoices, financeTabChoices, mobileSupportCss, nativeControlAvailable } = require('../../public/dashboards/v44/bridge/mobile');
const groups = [
  { id: 'decision', label: 'Pilotage', keys: ['pilot'] },
  { id: 'operations', label: 'Opérations', keys: ['action','hub','shipping','relay'] },
  { id: 'records', label: 'Dossiers', keys: ['orders','clients','relay'] },
];
test('does not expose unauthorized or duplicate destinations', () => {
  const result = model(groups,['relay','action'],'agent_relais','relay');
  expect(result.landing).toBe('relay');
  expect(result.quick).toEqual(['action']);
  expect(result.menu.flatMap(group => group.keys)).toEqual(['action','relay']);
});
test('uses at most two permitted non-home shortcuts', () => {
  const result = model(groups,['pilot','orders','clients','hub'],'admin','pilot');
  expect(result.quick).toEqual(['orders','hub']);
  expect(result.landing).toBe('pilot');
  expect(result.menu.flatMap(group => group.keys)).toEqual(['pilot','hub','orders','clients']);
});
test('fails closed without allowed destinations', () => {
  expect(model(groups,[],'admin','pilot')).toEqual({ menu:[], landing:undefined, quick:[] });
});
test('fallback landing is an authorized visible destination', () => {
  expect(model(groups,['orders'],'unknown','pilot').landing).toBe('orders');
});

test('mobile components attach only to canonical consultation workspace paths', () => {
  expect(workspacePath('orders','/dashboards/v43/orders/index.html')).toBe(true);
  expect(workspacePath('cash','/dashboards/v43/finance/index.html')).toBe(true);
  expect(workspacePath('orders','/dashboards/v43/clients/index.html')).toBe(false);
  expect(workspacePath('relay','/dashboards/v43/relay/index.html')).toBe(true);
  expect(workspacePath('relay','/dashboards/v43/hub/index.html')).toBe(false);
  expect(workspacePath('hub','/dashboards/v43/hub/index.html')).toBe(false);
  expect(workspacePath('shipping','/dashboards/v43/shipping/index.html')).toBe(false);
});
test('component rules are both mobile and opt-in scoped', () => {
  expect(componentCss).toContain('@media (max-width:767px)');
  expect(componentCss).toContain('html.km-mobile-components');
  expect(componentCss).toContain('overflow-x:auto');
  expect(componentCss).not.toContain('display:none');
});

test('scanner shortcut mirrors eligible terminal actor roles without granting credentials', () => {
  expect(scannerAllowed('agent_hub',['hub'])).toBe(true);
  expect(scannerAllowed('agent_relais',['relay'])).toBe(true);
  expect(scannerAllowed('agent_transitaire',['shipping'])).toBe(true);
  expect(scannerAllowed('admin',['hub','relay','shipping'])).toBe(false);
  expect(scannerAllowed('agent_hub',['docs'])).toBe(false);
});
test('physical srcdoc projection requires active page and authorized actor', () => {
  expect(physicalFrameAllowed('hub','hub','agent_hub',['hub'])).toBe(true);
  expect(physicalFrameAllowed('relay','relay','agent_relais',['relay'])).toBe(true);
  expect(physicalFrameAllowed('hub','relay','agent_hub',['hub','relay'])).toBe(false);
  expect(physicalFrameAllowed('hub','hub','agent_relais',['hub'])).toBe(false);
  expect(physicalFrameAllowed('hub','hub','admin',[])).toBe(false);
});


test('design sweep keeps live reader headings and scopes on selected embedded workspaces only', () => {
  expect([...readerHeading]).toEqual(['clients','cash','eco']);
  expect(readerHeading.has('hub')).toBe(false);
  expect(readerHeading.has('relay')).toBe(false);
  expect(sourcingFramePath('/dashboards/v43/sourcing/index.html','?v44_tab=overview')).toBe(true);
  expect(sourcingFramePath('/dashboards/v43/sourcing/index.html','?v44_tab=passages')).toBe(true);
  expect(sourcingFramePath('/dashboards/v43/sourcing/index.html','')).toBe(false);
  expect(sourcingFramePath('/dashboards/v43/sourcing/index.html','?v44_tab=sources')).toBe(false);
  expect(sourcingFramePath('/dashboards/v43/clients/index.html','?v44_tab=overview')).toBe(false);
  expect(embeddedSourcingCss).toContain('nav.tabs[aria-label="Rubriques Sourcing"]');
  expect(embeddedSourcingCss).not.toContain('sl-back');
});
test('design sweep adapts Sourcing and ECO grids and relay forms without hiding controls', () => {
  expect(componentCss).toContain('.sl-flow');
  expect(componentCss).toContain('.workspace aside');
  expect(componentCss).toContain('.tablewrap');
  expect(componentCss).toContain('#other-actions, dialog');
  expect(componentCss).toContain('min-height:44px');
  expect(componentCss).not.toContain('display:none');
});


test('D2 duplicate copy is limited to observed readers and exact nonempty text', () => {
  expect([...repeatedReaderHeading]).toEqual(['pilot','action','ops','stock','users','providers','settings','docs','communications']);
  expect(repeatedReaderHeading.has('hub')).toBe(false);
  expect(repeatedReaderHeading.has('relay')).toBe(false);
  expect(repeatedReaderHeading.has('shipping')).toBe(false);
  expect(sameHeadingText(' Alertes  & exceptions ', 'Alertes & exceptions')).toBe(true);
  expect(sameHeadingText('Opérations', 'Ope\u0301rations')).toBe(true);
  expect(sameHeadingText('Marché KM', 'Marché CM')).toBe(false);
  expect(sameHeadingText('Clients', 'Détail client')).toBe(false);
  expect(sameHeadingText('', '  ')).toBe(false);
});
test('D2 operations cards wrap without removing state and drill-down controls', () => {
  expect(componentCss).toContain('main .ops52-flow');
  expect(componentCss).toContain('repeat(auto-fit,minmax(min(100%,9rem),1fr))');
  expect(componentCss).toContain('.ops52-col::after { content:none; }');
  expect(componentCss).not.toContain('display:none');
});


test('D2.2 includes late-mounted canonical action tables without wrapping navigation', () => {
  expect(tableScopeSelector.split(', ')).toEqual(['main table','#app table','#other-actions table','#rm-client-case table','#rm-pricing-actions table','#rm-structure-actions table']);
  expect(componentCss).toContain('#rm-client-case, #rm-pricing-actions, #rm-structure-actions) .km-mobile-table-scroll');
  expect(componentCss).toContain('#rm-client-case [data-rm-case] :is(th,td)');
  expect(componentCss).toContain('overflow-x:auto');
  expect(componentCss).not.toContain('overflow-x:hidden');
});
test('D2.2 economic cards and amount rows shrink without suppressing values or actions', () => {
  expect(componentCss).toContain('.result-line,.sub,.row.spread');
  expect(componentCss).toContain('font-variant-numeric:tabular-nums');
  expect(componentCss).toContain('.overview-kpis,.metrics');
  expect(componentCss).not.toContain('display:none');
});


test('D2.3 sourcing duplicate navigation remains scoped after compact relocates tabs', () => {
  expect(embeddedSourcingCss).toContain('#main > .sl-root > nav.tabs[aria-label="Rubriques Sourcing"]');
  expect(embeddedSourcingCss).toContain('#main > .sl-root > .heading > nav.tabs[aria-label="Rubriques Sourcing"]');
  expect(embeddedSourcingCss).toContain('> div:has(> h1) > :is(h1,.sub)');
  expect(embeddedSourcingCss).not.toContain('sl-back');
});
test('D2.3 ECO late-mounted actions and simulation tables fit without hiding inputs', () => {
  expect(tableScopeSelector).toContain('#rm-pricing-actions table');
  expect(tableScopeSelector).toContain('#rm-structure-actions table');
  expect(componentCss).toContain('body > :is(#rm-pricing-actions,#rm-structure-actions)');
  expect(componentCss).toContain(':is(#rm-pricing-actions,#rm-structure-actions) form:not([hidden])');
  expect(componentCss).toContain('grid-template-columns:minmax(0,1fr)');
  expect(componentCss).not.toContain('overflow-x:hidden');
  expect(componentCss).not.toContain('display:none');
});

test('R-C: detached/replaced iframe documents cannot feed queued presentation callbacks', () => {
  const host = {}, doc = { body: {}, defaultView: {} };
  const frame = { isConnected: true, parentElement: host, contentDocument: doc };
  expect(liveWorkspaceDocument(frame,doc,host)).toBe(true);
  frame.contentDocument = { body: {}, defaultView: {} };
  expect(liveWorkspaceDocument(frame,doc,host)).toBe(false);
  frame.contentDocument = doc;
  expect(liveWorkspaceDocument(frame,doc,{})).toBe(false);
  frame.isConnected = false;
  expect(liveWorkspaceDocument(frame,doc,host)).toBe(false);
  frame.isConnected = true;
  doc.defaultView = null;
  expect(liveWorkspaceDocument(frame,doc,host)).toBe(false);
});
test('R-C: detached reader heading cannot suppress the shell or throw TypeError', () => {
  const outer = { matches:()=>false, querySelector:()=>null, textContent:'Pilotage', toggleAttribute:jest.fn() };
  const shell = { querySelector:selector=>selector==='h1'?outer:null };
  const inner = { isConnected:true, getClientRects:()=>[{}], ownerDocument:{defaultView:null}, textContent:'Pilotage' };
  const reader = {querySelector:selector=>selector==='h1'?inner:null};
  expect(()=>markDuplicateCopy(shell,reader)).not.toThrow();
  expect(outer.toggleAttribute).toHaveBeenLastCalledWith('data-v44-duplicate-copy',false);
  inner.ownerDocument.defaultView={getComputedStyle:()=>({visibility:'visible'})};
  markDuplicateCopy(shell,reader);
  expect(outer.toggleAttribute).toHaveBeenLastCalledWith('data-v44-duplicate-copy',true);
  inner.isConnected=false;
  markDuplicateCopy(shell,reader);
  expect(outer.toggleAttribute).toHaveBeenLastCalledWith('data-v44-duplicate-copy',false);
});


test('R-C3: Hub consultation reader uses mobile presentation only for its exact authorized context', () => {
  const path = '/dashboards/v43/hub/index.html';
  for (const actor of ['agent_relais','finance','sourcing','support']) {
    expect(hubConsultationAllowed('hub','hub',actor,['hub'],path)).toBe(true);
    expect(physicalFrameAllowed('hub','hub',actor,['hub'])).toBe(false);
  }
  for (const actor of ['admin','agent_hub','market_operator','agent_transitaire','unknown']) {
    expect(hubConsultationAllowed('hub','hub',actor,['hub'],path)).toBe(false);
  }
  expect(hubConsultationAllowed('hub','hub','finance',[],path)).toBe(false);
  expect(hubConsultationAllowed('hub','cash','finance',['hub','cash'],path)).toBe(false);
  expect(hubConsultationAllowed('relay','hub','finance',['hub'],path)).toBe(false);
  expect(hubConsultationAllowed('hub','hub','finance',['hub'],'/dashboards/v43/relay/index.html')).toBe(false);
  expect(componentCss).toContain('#hub-consultation-market');
  expect(componentCss).toContain('#hub-consultation-reference');
  expect(componentCss).toContain('[data-hub-consult-refresh]');
  expect(componentCss).toContain('overflow-x:auto');
  expect(componentCss).not.toContain('overflow-x:hidden');
});

test('V44-M phase 2 is scoped to the real orders reader, not clients or physical posts', () => {
  const doc = (pathname,destination) => ({location:{pathname},body:{dataset:{destination}}});
  expect(mobileOrdersDocument(doc('/dashboards/v43/orders/index.html','orders'))).toBe(true);
  expect(mobileOrdersDocument(doc('/dashboards/v43/orders/index.html','clients'))).toBe(false);
  expect(mobileOrdersDocument(doc('/dashboards/v43/clients/index.html','orders'))).toBe(false);
  expect(mobileOrdersDocument(null)).toBe(false);
});
test('V44-M compact filter projects only the four canonical order queues and selected state', () => {
  const names = ['Toutes','Bloquées','Paiement en attente','Historique'];
  const buttons = names.map((value,i) => ({dataset:{recordTab:value},disabled:false,classList:{contains:key=>key==='on'&&i===2}}));
  expect(orderFilterOptions(buttons)).toEqual(names.map((value,i)=>({value,selected:i===2})));
  expect(orderFilterOptions(buttons.slice(0,3))).toEqual([]);
  expect(orderFilterOptions([...buttons].reverse())).toEqual([]);
  expect(orderFilterOptions(buttons.map(b=>({...b,disabled:true})))).toEqual([]);
  expect(orderFilterOptions(buttons.map(b=>({...b,classList:{contains:()=>true}})))).toEqual([]);
});
test('V44-M flat list preserves all five columns and does not target arbitrary detail tables', () => {
  expect(orderIndexHeaders(['Référence','Marché','État','Unités','Action'])).toBe(true);
  expect(orderIndexHeaders(['Article','Quantité'])).toBe(false);
  expect(orderIndexHeaders(['Référence','Marché','État','Unités','Autre'])).toBe(false);
  expect(mobileOrdersCss).toContain('@media (max-width:767px)');
  expect(mobileOrdersCss).toContain('html.km-mobile-components body[data-destination="orders"]');
  expect(mobileOrdersCss).toContain('table[data-v44-mobile-order-list]');
  expect(mobileOrdersCss).toContain('grid-template-columns:minmax(0,1fr) auto');
  for(let n=1;n<=5;n++) expect(mobileOrdersCss).toContain('td:nth-child('+n+')');
  expect(mobileOrdersCss).toContain('[data-v44-mobile-order-filter] + [data-v44-mobile-order-tabs]');
  expect(mobileOrdersCss).toContain('min-height:44px');
  expect(mobileOrdersCss).not.toContain('overflow-x:hidden');
});

test('V44-M common flat lists are exact known readers, not arbitrary business tables', () => {
  const cases = [
    ['Compte','État','Dernière activité','Action'],
    ['Marché','Devise native','Exceptions critiques','Commandes bloquées','Décision'],
    ['Réf.','Priorité','Marché','Motif','Propriétaire','Âge','État','Poste','Action'],
    ['Commande','Marché','Unités','Jalon','Signal','Dossier'],
    ['Passage','Source','Date / heure','État','Reçus','Retenus','Écartés','Action requise','Remis'],
    ['Commande','Montant','Date','Relais'],
    ['PO','Décision attendue','Quantité','Dossier'],
  ];
  for (const headers of cases) {
    expect(flatListAllowed(headers,[headers.length,headers.length],false)).toBe(true);
    expect(flatListAllowed(headers,[headers.length-1],false)).toBe(false);
    expect(flatListAllowed(headers,[headers.length],true)).toBe(false);
    expect(flatListAllowed(headers,[],false)).toBe(false);
  }
  expect(flatListAllowed(['Article','Encore attendu','Conformes','Défauts','Nature du défaut'],[5],false)).toBe(false);
  expect(flatListAllowed(['Référence','Marché','État','Unités','Action'],[5],false)).toBe(false);
});
test('V44-M common reader styles remain mobile opt-in, preserve states and native actions', () => {
  expect(mobileReaderCss).toContain('@media (max-width:767px)');
  expect(mobileReaderCss).toContain('html.km-mobile-reader');
  expect(mobileReaderCss).toContain('table[data-v44-flat-list]');
  expect(mobileReaderCss).toContain('content:attr(data-v44-flat-label)');
  expect(mobileReaderCss).toContain('.relay-order-card:not(.v34-error,.v34-done)');
  expect(mobileReaderCss).toContain('[data-record-command="back"]');
  expect(mobileReaderCss).not.toContain('display:none');
  expect(mobileReaderCss).not.toContain('overflow-x:hidden');
});

test('V44-M order return anchor fails closed on changed scope or ambiguous order',()=>{
  const saved={signature:'scope-search-page',reference:'K000001',offset:80};
  expect(returnOrderAnchor(saved,'scope-search-page',['K000002','K000001'])).toBe(1);
  expect(returnOrderAnchor(saved,'new-scope',['K000001'])).toBe(-1);
  expect(returnOrderAnchor(saved,'scope-search-page',['K000001','K000001'])).toBe(-1);
  expect(returnOrderAnchor(saved,'scope-search-page',['K000002'])).toBe(-1);
  expect(returnOrderAnchor(null,'scope-search-page',['K000001'])).toBe(-1);
});

test('V44-M relay compact spaces preserve only canonical visible keys and disabled states',()=>{
  const choices=[{key:'tracking',label:'Suivi',active:true,disabled:false},{key:'tri',label:'Réception',active:false,disabled:true}];
  expect(relaySpaceChoices(choices)).toEqual(choices);
  expect(relaySpaceChoices([...choices,{key:'admin',label:'Admin'}])).toEqual([]);
  expect(relaySpaceChoices([...choices,choices[0]])).toEqual([]);
  expect(relaySpaceChoices(choices.map(e=>({...e,active:false})))).toEqual([]);
  expect(relaySpaceChoices(choices.map(e=>({...e,active:true})))).toEqual([]);
});
test('V44-M transport jump inventory excludes customs, arbitrary and incomplete action lists',()=>{
  const choices=[{key:'readJourney',label:'Dossier international'},{key:'boxScan',label:'Scanner une KomBox'},{key:'transition',label:'Valider une étape'}];
  expect(transportChoices(choices)).toEqual(choices);
  expect(transportChoices(choices.slice(0,1))).toEqual([]);
  expect(transportChoices(choices.slice(1))).toEqual([]);
  expect(transportChoices([...choices,{key:'createCustoms',label:'Douane'}])).toEqual([]);
  expect(transportChoices([...choices,choices[1]])).toEqual([]);
});

test('V44-M Finance normal tabs are compacted only when the canonical active tab is unique',()=>{
  const keys=['Synthèse','À valider','Garde cash','PSP','Rapprochements','Factures internes Hub','Clôtures & exports'];
  const choices=keys.map((key,i)=>({key,label:key,active:i===2,disabled:false}));
  expect(financeTabChoices(choices)).toEqual(choices);
  expect(financeTabChoices(choices.map(e=>({...e,active:false})))).toEqual([]);
  expect(financeTabChoices(choices.slice(1))).toEqual([]);
  expect(financeTabChoices([...choices].reverse())).toEqual([]);
  expect(financeTabChoices(choices.map(e=>({...e,disabled:true})))).toEqual([]);
});
test('V44-M support surfaces preserve canonical metric and source lists, without changing business tables',()=>{
  expect(mobileSupportCss).toContain('@media (max-width:767px)');
  expect(mobileSupportCss).toContain('.v4-pilot > .grid > button[data-km-metric]');
  expect(mobileSupportCss).toContain('[data-v44-sourcing] .sl-source-grid');
  expect(flatListAllowed(['Référence','Produit','Fournisseur','État'],[4],false)).toBe(true);
  expect(flatListAllowed(['Référence','Produit','Fournisseur','État'],[4],true)).toBe(false);
  expect(flatListAllowed(['Référence','Fournisseur','Statut'],[3],false)).toBe(true);
  expect(flatListAllowed(['Produit','Identifiant source','Situation'],[3],false)).toBe(true);
});

test('mobile native delegation refuses detached, disabled, hidden or inert controls',()=>{
  const ready={isConnected:true,disabled:false,matches:()=>false,closest:()=>null};
  expect(nativeControlAvailable(ready)).toBe(true);
  expect(nativeControlAvailable(null)).toBe(false);
  expect(nativeControlAvailable({...ready,isConnected:false})).toBe(false);
  expect(nativeControlAvailable({...ready,disabled:true})).toBe(false);
  expect(nativeControlAvailable({...ready,matches:()=>true})).toBe(false);
  expect(nativeControlAvailable({...ready,closest:()=>({})})).toBe(false);
});
