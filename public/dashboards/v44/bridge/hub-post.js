/* Hub presentation only. The existing Kanban, cards and writers remain authoritative. */
(function (root) {
  'use strict';
  // The native headings are the business vocabulary; never invent a stage.
  function classify(title) {
    return { label: title, downstream: /^réception relais$/i.test(title) };
  }
  function visibleLanes(rows, mode, filter) {
    // Default view preserves the entire native board, including downstream visibility.
    const eligible = mode === 'follow' ? rows.filter(row => row.downstream)
      : mode === 'operations' ? rows.filter(row => !row.downstream) : rows;
    return filter && eligible.some(row => row.title === filter) ? eligible.filter(row => row.title === filter) : eligible;
  }
  function keepView(view,tabs) {
    return ['board','management','exceptions','archive'].includes(view)||tabs.includes(view);
  }
  function horizontalTracks(count) {
    return Number.isInteger(count)&&count>0?'repeat('+count+', minmax(165px, 1fr))':'';
  }
  function mount(app, selected = 'work', onChange = () => {}, filter = null, onFilter = () => {}) {
    const board = app.querySelector('.board');
    const toolbar = app.querySelector('.toolbar');
    if (!board || !toolbar) return;
    const lanes = [...board.querySelectorAll(':scope > .lane')].map(lane => {
      const heading = lane.querySelector(':scope > h3');
      // Keep count elements, cards, attributes and native event delegation untouched.
      const text = heading && [...heading.childNodes].find(node => node.nodeType === 3);
      if (!text) return null;
      const title = lane.dataset.v44OriginalLane || text.textContent.trim();
      lane.dataset.v44OriginalLane = title;
      const model = classify(title);
      if (text.textContent.trim() !== model.label) text.textContent = model.label + ' ';
      const count = heading.querySelector('.count, .v36-count')?.textContent.trim();
      return { lane, title, count: /^\d+$/.test(count || '') ? count : null, ...model };
    }).filter(Boolean);
    const downstream = lanes.some(lane => lane.downstream);
    const mode = downstream && selected === 'follow' ? 'follow' : selected === 'operations' ? 'operations' : 'work';
    const eligible = visibleLanes(lanes, mode, null);
    const visible = visibleLanes(lanes, mode, filter);
    board.dataset.v44HubWorkbench = '';
    board.dataset.v44HubMode=mode;
    app.dataset.v44HubFilter=filter&&eligible.some(row=>row.title===filter)?filter:'';
    for (const row of lanes) {
      row.lane.dataset.v44HubScope = row.downstream ? 'follow' : 'native';
      row.lane.hidden = !visible.includes(row);
      row.lane.style.display = row.lane.hidden ? 'none' : '';
    }
    // Same horizontal Kanban in both operational views. Never stack stages.
    if (lanes.length && visible.length) board.style.gridTemplateColumns =
      horizontalTracks(visible.length);
    // Recreate the mock's metric filters from the native lane counts.
    // The existing cards, search and dossier opening remain authoritative.
    toolbar.querySelector('[data-v44-hub-lane-shortcuts]')?.remove();
    const shortcuts = app.ownerDocument.createElement('div');
    shortcuts.dataset.v44HubLaneShortcuts = '';
    shortcuts.setAttribute('role','group');
    shortcuts.setAttribute('aria-label','Accès aux files du Hub');
    if (filter && eligible.some(row => row.title === filter)) {
      const reset = app.ownerDocument.createElement('button');
      reset.type = 'button';
      reset.textContent = 'Toutes les étapes de cette vue';
      reset.addEventListener('click', () => onFilter(null));
      shortcuts.append(reset);
    }
    for (const row of eligible) {
      const button = app.ownerDocument.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed',String(filter === row.title));
      if (row.count !== null) {
        const count = app.ownerDocument.createElement('strong');
        count.textContent = row.count;
        button.append(count);
      }
      const label = app.ownerDocument.createElement('span');
      label.textContent = row.label;
      if (row.downstream) {
        const scope = app.ownerDocument.createElement('small');
        scope.textContent = 'Suivi aval · consultation';
        button.append(scope);
      }
      if(row.count!==null) button.insertBefore(label,button.querySelector('small'));
      else button.prepend(label);
      button.addEventListener('click', () => {
        if (row.lane.isConnected) onFilter(filter === row.title ? null : row.title);
      });
      shortcuts.append(button);
    }
    if (eligible.length) toolbar.append(shortcuts);
    let controls = toolbar.querySelector('[data-v44-hub-post-switch]');
    if (!controls) {
      controls = app.ownerDocument.createElement('div');
      controls.dataset.v44HubPostSwitch = '';
      controls.setAttribute('role', 'group');
      controls.setAttribute('aria-label', 'Vue du Kanban Hub');
      controls.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
      for (const [value, label] of [['work', 'Vision générale'], ['operations','Étapes Hub'], ['follow', 'Suivi aval (lecture)']]) {
        const button = app.ownerDocument.createElement('button');
        button.type = 'button';
        button.dataset.hubPostView = value;
        button.textContent = label;
        button.addEventListener('click', () => onChange(value));
        controls.append(button);
      }
      toolbar.append(controls);
    }
    for (const button of controls.querySelectorAll('button')) {
      button.hidden=button.dataset.hubPostView==='follow'&&!downstream;
      const active = button.dataset.hubPostView === mode;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('primary', active);
    }
  }
  // A task is a native panel, not a second dossier or a new writer. Keep
  // its DOM, IDs and listeners intact when switching between related tasks.
  function chooseTask(keys, preferred, saved) {
    return keys.includes(saved) ? saved : keys.includes(preferred) ? preferred : keys[0] || null;
  }
  const dossierBindings = new WeakMap();
  function mountDossier(app, {key, kind, preferred, saved, revision, remember = () => {}, busy = () => false}) {
    const nav=app.querySelector('.v22nav');
    const boardButton=nav?.querySelector('[data-do="view"][data-id="board"]');
    if(boardButton && boardButton.textContent.trim()==='Tableau') boardButton.textContent='Kanban';
    app.dataset.v44HubDossier=kind;
    if(!nav || kind==='board'){
      app.querySelector('[data-v44-hub-dossier-tasks]')?.remove();
      return;
    }
    const find=selector=>app.querySelector(selector);
    const purchase=find('[data-r1="purchase"]');
    const purchasePanel=purchase?.closest('.v21facet,.v12work') || purchase;
    const receipt=find('.receipt-work');
    const labels=find('[data-r1="labels"]');
    const tasks=kind==='po' ? [
      ['purchase','Achat fournisseur',purchasePanel],
      ['receipt','Réception & contrôle',receipt],
      ['labels','Étiquetage & vérification',labels],
    ].filter(row=>row[2]) : [];
    // The physical workbenches already coordinate several native controls
    // and scanners. Keep them intact, with a single active work object.
    const active=kind==='packing'?find('.box-current'):kind==='shipping'?find('.dispatch-panel'):null;
    if(active)active.dataset.v44HubPrimary='';
    const existing=find('[data-v44-hub-dossier-tasks]');
    const previous=existing&&dossierBindings.get(existing);
    // A native refresh may replace a task panel without replacing its tab bar.
    // Rebind only if the task DOM or the preferred task actually changed.
    if(existing?.dataset.dossierKey===key&&previous&&previous.preferred===preferred&&previous.revision===revision&&
      previous.tasks.length===tasks.length&&previous.tasks.every(([name,,panel],i)=>name===tasks[i][0]&&panel===tasks[i][2]))return;
    if(previous)for(const [,,panel] of previous.tasks){
      panel.removeAttribute('data-v44-hub-task-hidden');panel.removeAttribute('data-v44-hub-primary');
    }
    existing?.remove();
    if(!tasks.length)return;
    const selected=chooseTask(tasks.map(row=>row[0]),preferred,saved);
    const bar=app.ownerDocument.createElement('section');
    bar.dataset.v44HubDossierTasks='';bar.dataset.dossierKey=key;
    bar.setAttribute('aria-label','Tâche du dossier actif');
    const caption=app.ownerDocument.createElement('strong');
    caption.textContent='Action du dossier';
    bar.append(caption);
    const buttons=app.ownerDocument.createElement('div');
    buttons.className='v44-hub-task-buttons';bar.append(buttons);
    const apply=id=>{
      if(!tasks.some(row=>row[0]===id))return;
      for(const [name,,panel] of tasks){
        panel.toggleAttribute('data-v44-hub-task-hidden',name!==id);
        panel.toggleAttribute('data-v44-hub-primary',name===id);
      }
      for(const button of buttons.children){
        const current=button.dataset.hubTask===id;
        button.setAttribute('aria-pressed',String(current));
        button.classList.toggle('primary',current);
      }
      remember(id);
    };
    for(const [id,title] of tasks){
      const button=app.ownerDocument.createElement('button');
      button.type='button';button.textContent=title;button.dataset.hubTask=id;
      button.addEventListener('click',()=>{if(!busy())apply(id);});
      buttons.append(button);
    }
    dossierBindings.set(bar,{tasks,preferred,revision});
    nav.after(bar);
    apply(selected);
  }
  // Hub Scan First : trois écrans séparés (poste à la douchette, mural passif, supervision). Des liens, jamais un geste dans le Kanban.
  function mountScanSurfaces(app, header, direction) {
    if (!header || header.querySelector('[data-v44-hub-scan-surfaces]')) return;
    const nav = app.ownerDocument.createElement('span');
    nav.dataset.v44HubScanSurfaces = '';
    nav.setAttribute('role', 'group'); nav.setAttribute('aria-label', 'Écrans du Hub');
    for (const [path, label] of [['/admin/hub-poste', 'Poste de scan'], ['/admin/hub-mural', 'Kanban géant'], ...(direction ? [['/admin/hub-responsable', 'Supervision du tri']] : [])]) {
      const link = app.ownerDocument.createElement('a');
      link.href = path; link.target = '_blank'; link.rel = 'noopener'; link.className = 'pill'; link.textContent = label;
      nav.append(link);
    }
    header.append(nav);
  }
  const api = { mountScanSurfaces, classify, visibleLanes, horizontalTracks, keepView, mount, chooseTask, mountDossier };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KomerceV44HubPost = Object.freeze(api);
})(typeof window !== 'undefined' ? window : globalThis);
