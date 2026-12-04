/* Canonical assets are loaded only in the document created by an explicit action. */
window.V43B5LegacyFrame = async function (root, title, styles, scripts) {
  const frame = document.createElement('iframe');
  frame.title = title;
  frame.style.cssText = 'display:block;width:100%;height:520px;border:0';
  root.before(frame);
  try {
    const doc = frame.contentDocument;
    doc.documentElement.lang = 'fr';
    const load = (tag, url) => new Promise((resolve, reject) => {
      const element = doc.createElement(tag);
      element.onload = resolve;
      element.onerror = () => reject(Error('Action historique indisponible.'));
      if (tag === 'link') {
        element.rel = 'stylesheet';
        element.href = url;
      } else {
        element.src = url;
      }
      doc.head.append(element);
    });
    await Promise.all([
      '/dashboards/v43/v43-tokens.css',
      '/dashboards/v43/v43.css',
      ...styles.map(name => '/dashboards/canonical/css/' + name + '.css'),
    ].map(url => load('link', url)));
    for (const name of scripts) {
      if (!frame.isConnected) throw Error('Action fermée.');
      await load('script', '/dashboards/canonical/js/' + name + '.js');
    }
    if (!frame.isConnected) throw Error('Action fermée.');
    doc.body.append(root);
    return frame.contentWindow;
  } catch (error) {
    frame.remove();
    throw error;
  }
};
