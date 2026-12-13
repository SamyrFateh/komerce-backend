/* Hub presentation only. The existing Kanban, cards and writers remain authoritative. */
(function (root) {
  'use strict';
  const labels = Object.freeze({
    'Commandes clients': 'Commandes à préparer',
    'Achats': 'Achats',
    'Réception Hub': 'Réception & contrôle',
    'Emballage': 'KomBox',
    'Expédition': 'Expéditions',
    'Réception Relais': 'Suivi aval · relais',
    'Réceptions attendues': 'Réceptions attendues',
  });
  function classify(title) {
    return { label: labels[title] || title, downstream: title === 'Réception Relais' };
  }
  function visibleLanes(rows, mode, filter) {
    const eligible = rows.filter(row => mode === 'follow' ? row.downstream : !row.downstream);
    return filter && eligible.some(row => row.title === filter) ? eligible.filter(row => row.title === filter) : eligible;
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
      const count = heading.querySelector('.count')?.textContent.trim();
      return { lane, title, count: /^\d+$/.test(count || '') ? count : null, ...model };
    }).filter(Boolean);
    const downstream = lanes.some(lane => lane.downstream);
    const mode = downstream && selected === 'follow' ? 'follow' : selected === 'operations' ? 'operations' : 'work';
    const eligible = visibleLanes(lanes, mode, null);
    const visible = visibleLanes(lanes, mode, filter);
    board.dataset.v44HubWorkbench = '';
    board.dataset.v44HubMode=mode;
    for (const row of lanes) {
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
      button.append(label);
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
      for (const [value, label] of [['work', 'Mon poste'], ['operations','Mes opérations'], ['follow', 'Suivi aval (lecture)']]) {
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
  const api = { classify, visibleLanes, horizontalTracks, mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KomerceV44HubPost = Object.freeze(api);
})(typeof window !== 'undefined' ? window : globalThis);
