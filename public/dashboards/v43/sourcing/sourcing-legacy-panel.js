/* V43 Sourcing: legacy controllers load only on explicit panel opening. */
(function (root) {
  'use strict';
  const TOOLS = '/dashboards/v43/sourcing/tools.html';
  const LEGACY = '/dashboards/v43/sourcing/tools-legacy.html';
  const CSS = ['tokens', 'base', 'operations-workspace', 'import-runtime', 'sourcing-finish-v5'];
  const JS = ['primitives', 'import-runtime', 'sourcing-workspace'];
  function panelURL(href, origin) {
    const url = new URL(href, origin);
    if (url.origin !== origin || url.pathname !== TOOLS) return null;
    return LEGACY + url.search + url.hash;
  }
  function isPanelFrame(win) {
    try {
      return win.parent !== win && win.parent.location.origin === win.location.origin &&
        win.frameElement?.getAttribute('data-v43-legacy-panel') === 'sourcing' &&
        win.frameElement.closest('details[data-v43-sourcing-panel]') !== null;
    } catch { return false; }
  }
  function installParent(win, doc) {
    const panel = doc.querySelector('details[data-v43-sourcing-panel]');
    if (!panel) return;
    const origin = win.location.origin;
    let target = panelURL(win.location.href, origin) || LEGACY;
    let frame;
    function openFrame(navigate = false) {
      if (!panel.open) return;
      if (!frame) {
        frame = doc.createElement('iframe');
        frame.title = 'Actions Sourcing';
        frame.setAttribute('data-v43-legacy-panel', 'sourcing');
        frame.className = 'v43-legacy-panel-frame';
        frame.src = target;
        panel.appendChild(frame);
      } else if (navigate) {
        let current = frame.getAttribute('src');
        try {
          const actual = frame.contentWindow?.location;
          if (actual?.origin === origin) current = actual.pathname + actual.search + actual.hash;
        } catch { /* use the last assigned same-origin route */ }
        if (current !== target) frame.src = target;
      }
    }
    panel.addEventListener('toggle', () => openFrame());
    doc.addEventListener('click', event => {
      const a = event.target.closest?.('a[href]');
      if (!a || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || a.target || a.hasAttribute('download')) return;
      const next = panelURL(a.href, origin);
      if (!next) return;
      event.preventDefault();
      target = next;
      panel.open = true;
      openFrame(true);
    });
    // Preserve in-flight reconciliation when the panel is closed.
  }
  async function installChild(win, doc) {
    if (!isPanelFrame(win)) {
      const host = doc.getElementById?.('sourcing-tools');
      if (host) { host.setAttribute('role', 'alert'); host.textContent = 'Ouvrez les actions depuis Sourcing Live.'; }
      return false;
    }
    const frame = win.frameElement;
    const resize = () => {
      const height = Math.ceil(doc.body.getBoundingClientRect().height);
      if (height > 0) frame.style.height = height + 'px';
    };
    const observer = new win.ResizeObserver(resize);
    observer.observe(doc.body);
    win.addEventListener('pagehide', () => observer.disconnect(), { once: true });
    resize();
    doc.querySelector?.('[data-v43-sourcing-close]')?.addEventListener('click', () => {
      const panel = win.frameElement.closest('details[data-v43-sourcing-panel]');
      if (panel) { panel.open = false; panel.querySelector('summary')?.focus(); }
    });
    await Promise.all(CSS.map(name => new Promise((resolve, reject) => {
      const link = doc.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/dashboards/canonical/css/' + name + '.css';
      link.onload = resolve;
      link.onerror = reject;
      doc.head.appendChild(link);
    })));
    for (const src of [...JS.map(name => '/dashboards/canonical/js/' + name + '.js'), '/dashboards/v43/sourcing/sourcing-tools.js']) {
      await new Promise((resolve, reject) => {
        const script = doc.createElement('script');
        script.src = src;
        script.onload = resolve;
        script.onerror = reject;
        doc.head.appendChild(script);
      });
    }
    return true;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { panelURL, isPanelFrame, installParent, installChild };
  } else if (root.location.pathname === LEGACY) {
    void installChild(root, root.document).catch(() => {
      const host = root.document.getElementById('sourcing-tools');
      if (host) { host.setAttribute('role','alert'); host.textContent = 'Actions Sourcing indisponibles.'; }
    });
  } else installParent(root, root.document);
})(typeof window !== 'undefined' ? window : globalThis);
