/**
 * @komerce-arch
 * @role          simple-product-facts-renderer
 * @domain        catalog
 * @layer         ui-renderer
 * @criticality   medium
 * @inputs        product_detail_v1 (content.highlights portant un dessin)
 * @outputs       bloc de trois dessins et bouton d'écoute
 * @depends       (none)
 * @used-by       b-modal-mobile-product.js, b-modal-desktop-product.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_PRODUCT_DETAIL_CONTRACT.md
 * @impact-areas  product-modal, mobile
 * @version       2026-12-v1
 */
'use strict';

const NS = 'http://www.w3.org/2000/svg';
const LISTEN = 'M4 9h4l5-4v14l-5-4H4V9M16.500 9a4.500 4.500 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11';

function drawing(path) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(NS, 'path');
  line.setAttribute('d', path);
  svg.appendChild(line);
  return svg;
}

export const drawnFacts = (detail) =>
  (detail?.content?.highlights || []).filter((item) => item?.icon && item.label).slice(0, 3);

/** Le téléphone lit la fiche à voix haute ; rien n'est envoyé à un service extérieur par la boutique. */
function listenButton(detail) {
  const synth = window.speechSynthesis;
  if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') return null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'k-simple-listen';
  button.setAttribute('aria-label', 'Écouter la fiche');
  button.appendChild(drawing(LISTEN));
  button.addEventListener('click', () => {
    const wasSpeaking = synth.speaking;
    synth.cancel();
    if (wasSpeaking) return;
    const speech = new window.SpeechSynthesisUtterance(
      [detail.product?.name, ...drawnFacts(detail).map((item) => item.label)].filter(Boolean).join('. ')
    );
    speech.lang = 'fr-FR';
    speech.rate = 0.9;
    synth.speak(speech);
  });
  return button;
}

/** Null quand la fiche n'a pas de dessins : l'affichage habituel reste inchangé. */
export function renderSimpleFacts(detail) {
  const facts = drawnFacts(detail);
  if (!facts.length) return null;
  const section = document.createElement('section');
  section.className = 'k-simple-facts';
  section.setAttribute('aria-label', 'En images');
  facts.forEach((fact) => {
    const card = document.createElement('div');
    card.className = 'k-simple-fact';
    card.appendChild(drawing(fact.icon));
    const label = document.createElement('span');
    label.textContent = fact.label;
    card.appendChild(label);
    section.appendChild(card);
  });
  const listen = listenButton(detail);
  if (listen) section.appendChild(listen);
  return section;
}

export function stopListening() {
  window.speechSynthesis?.cancel?.();
}
