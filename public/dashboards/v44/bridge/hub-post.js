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
  function mount(app, selected = 'work', onChange = () => {}) {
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
      return { lane, ...model };
    }).filter(Boolean);
    const downstream = lanes.some(lane => lane.downstream);
    const mode = downstream && selected === 'follow' ? 'follow' : 'work';
    const visible = lanes.filter(row => mode === 'follow' ? row.downstream : !row.downstream);
    for (const row of lanes) {
      row.lane.hidden = !visible.includes(row);
      row.lane.style.display = row.lane.hidden ? 'none' : '';
    }
    // Preserve a horizontal Kanban on small screens; avoid blank grid tracks.
    if (lanes.length && visible.length) board.style.gridTemplateColumns =
      'repeat(' + visible.length + ', minmax(175px, 1fr))';
    // Quick access uses the actual rendered lanes, not a second list or count.
    // Rebuild on every native render or mode change, retaining the native cards.
    toolbar.querySelector('[data-v44-hub-lane-shortcuts]')?.remove();
    const shortcuts = app.ownerDocument.createElement('div');
    shortcuts.dataset.v44HubLaneShortcuts = '';
    shortcuts.setAttribute('role','group');
    shortcuts.setAttribute('aria-label','Accès aux files du Hub');
    for (const row of visible) {
      const button = app.ownerDocument.createElement('button');
      button.type = 'button';
      button.textContent = row.label;
      button.addEventListener('click', () => {
        if (row.lane.isConnected && !row.lane.hidden) row.lane.scrollIntoView({block:'nearest',inline:'start'});
      });
      shortcuts.append(button);
    }
    if (visible.length) toolbar.append(shortcuts);
    if (!downstream) {
      toolbar.querySelector('[data-v44-hub-post-switch]')?.remove();
      return;
    }
    let controls = toolbar.querySelector('[data-v44-hub-post-switch]');
    if (!controls) {
      controls = app.ownerDocument.createElement('div');
      controls.dataset.v44HubPostSwitch = '';
      controls.setAttribute('role', 'group');
      controls.setAttribute('aria-label', 'Vue du Kanban Hub');
      controls.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap';
      for (const [value, label] of [['work', 'Mon poste'], ['follow', 'Suivi aval (lecture)']]) {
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
      const active = button.dataset.hubPostView === mode;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('primary', active);
    }
  }
  const api = { classify, mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.KomerceV44HubPost = Object.freeze(api);
})(typeof window !== 'undefined' ? window : globalThis);
