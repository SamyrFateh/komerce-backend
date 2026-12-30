/* Assistant Komerce : un seul composant pour tous les cockpits.
 * Il montre le prochain geste et y conduit. Il n'écrit rien, ne décide rien et n'appelle aucun service. */
(function (root) {
  'use strict';
  let open = false;
  const node = (doc, tag, text, className) => {
    const element = doc.createElement(tag);
    if (text != null) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  /** Amène au geste demandé : une rubrique fermée s'ouvre par son propre bouton, puis reçoit le focus. */
  function goTo(scope, geste) {
    const find = () => [...scope.querySelectorAll('[data-geste="' + geste + '"]')];
    const target = find().find(item => item.getClientRects().length) || find()[0];
    if (!target) return false;
    target.click();
    let tries = 0;
    const settle = () => {
      const shown = find().find(item => item.getClientRects().length);
      if (shown) { shown.scrollIntoView({ block: 'nearest' }); shown.focus(); return; }
      if (++tries < 40) root.setTimeout(settle, 100);
    };
    settle();
    return true;
  }
  /** @param {{scope:Element, slot:Element, panel:Element, guide:{titre:string,texte:string,etapes?:string[],suite?:{libelle:string,geste:string}}|null}} options */
  function mount({ scope, slot, panel, guide }) {
    if (!slot || !panel) return;
    slot.replaceChildren();
    panel.replaceChildren();
    panel.hidden = true;
    if (!guide) return; // rien d'utile à dire : pas de bouton
    const doc = slot.ownerDocument;
    const toggle = node(doc, 'button', '✦ Assistant', 'km-assistant-toggle');
    toggle.type = 'button';
    toggle.dataset.geste = 'commun.assistant';
    const show = () => { panel.hidden = !open; toggle.setAttribute('aria-expanded', String(open)); };
    toggle.addEventListener('click', () => { open = !open; show(); });
    slot.append(toggle);
    panel.setAttribute('aria-label', 'Assistant Komerce');
    panel.append(node(doc, 'h2', guide.titre), node(doc, 'p', guide.texte));
    if (guide.etapes?.length) {
      const list = node(doc, 'ol');
      for (const step of guide.etapes) list.append(node(doc, 'li', step));
      panel.append(list);
    }
    if (guide.suite) {
      const next = node(doc, 'button', guide.suite.libelle, 'primary');
      next.type = 'button';
      next.dataset.geste = 'commun.assistant.suite';
      next.addEventListener('click', () => goTo(scope, guide.suite.geste));
      panel.append(next);
    }
    panel.append(node(doc, 'small', 'L’assistant n’enregistre et ne décide rien.'));
    show();
  }
  const api = { mount, goTo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.KomerceAssistant = api;
})(typeof window !== 'undefined' ? window : globalThis);
