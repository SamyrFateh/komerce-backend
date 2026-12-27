/**
 * @komerce-arch-lite
 * @role          boutique-help
 * @domain        account
 * @layer         ui-component
 * @owner         public/boutique/js/boutique.js
 * @purpose       « Aide et informations » : comment ça marche, points de retrait du pays et questions fréquentes, sans quitter la boutique
 * @impact-areas  account, customer-support, relay
 * @version       2026-12
 */
'use strict';
import { state } from './b-store.js';

const STEPS = [
  ['Choisissez', 'Ajoutez vos articles au panier. La fiche indique s’ils sont disponibles sur place ou importés.'],
  ['Commandez', 'Vérifiez votre numéro WhatsApp, choisissez votre point de retrait, puis l’un des moyens de paiement proposés dans votre pays.'],
  ['Suivez', 'L’avancement de votre commande est visible dans « Commandes ».'],
  ['Retirez', 'Présentez au relais le code de retrait reçu sur WhatsApp.'],
];

const QUESTIONS = [
  ['Où en est ma commande ?', 'Ouvrez « Commandes », puis identifiez-vous avec le numéro WhatsApp utilisé à l’achat.'],
  ['Quand puis-je retirer ma commande ?', 'Attendez le message qui annonce sa mise à disposition, avant de vous déplacer.'],
  ['Une autre personne peut-elle retirer ma commande ?', 'Oui. Autorisez-la dans « Mon Komerce », rubrique « Retrait et sécurité ».'],
  ['Quels moyens de paiement puis-je utiliser ?', 'Ils dépendent du pays et du point de retrait. Seuls ceux que vous pouvez utiliser sont actifs au moment de payer.'],
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function section(topic, title, ...children) {
  const node = el('section', 'k-help-section');
  node.dataset.helpTopic = topic;
  const heading = el('h3', '', title);
  heading.tabIndex = -1;
  node.append(heading, ...children);
  return node;
}

function relayList() {
  const relays = Array.isArray(state.relais) ? state.relais : [];
  if (!relays.length) return el('p', '', 'La liste des points de retrait n’est pas disponible pour le moment. Elle s’affiche aussi au moment de commander.');
  const list = el('ul', 'k-help-relays');
  relays.forEach((relay) => {
    const item = el('li');
    item.append(el('strong', '', relay.name || relay.nom || 'Point de retrait'));
    const place = [...new Set([relay.address, relay.zone].filter(Boolean))].join(' · ');
    if (place) item.append(el('span', '', place));
    if (relay.phone) {
      const call = el('a', '', `Appeler le ${relay.phone}`);
      call.href = `tel:${String(relay.phone).replace(/[^+\d]/g, '')}`;
      item.append(call);
    }
    list.append(item);
  });
  return list;
}

function buildDialog() {
  const dialog = el('dialog', 'k-help');
  dialog.id = 'k-help';
  dialog.setAttribute('aria-labelledby', 'k-help-title');

  const head = el('header', 'k-help-head');
  const title = el('h2', '', 'Aide et informations');
  title.id = 'k-help-title';
  const close = el('button', 'k-help-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Fermer l’aide');
  close.addEventListener('click', () => dialog.close());
  head.append(title, close);

  const steps = el('ol', 'k-help-steps');
  STEPS.forEach(([name, text]) => {
    const item = el('li');
    item.append(el('strong', '', name), el('span', '', text));
    steps.append(item);
  });

  const questions = QUESTIONS.map(([question, answer]) => {
    const item = el('details');
    item.append(el('summary', '', question), el('p', '', answer));
    return item;
  });

  const talk = el('button', 'k-help-talk', 'Écrire à un conseiller');
  talk.type = 'button';
  talk.dataset.onDemand = '';
  talk.addEventListener('click', () => dialog.close());

  const body = el('div', 'k-help-body');
  body.append(
    section('how', 'Comment ça marche', steps),
    section('relays', 'Points de retrait', relayList()),
    section('faq', 'Questions fréquentes', ...questions),
    section('contact', 'Une autre question ?', talk),
  );
  dialog.append(head, body);
  // Un appui à côté de la fenêtre la ferme.
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove());
  return dialog;
}

/** @param {'how'|'relays'|'faq'|'contact'} [topic] rubrique à montrer d'abord */
export function openHelp(topic = 'how') {
  document.getElementById('k-help')?.remove();
  const dialog = buildDialog();
  document.body.append(dialog);
  dialog.showModal();
  const heading = dialog.querySelector(`[data-help-topic="${topic}"] h3`);
  heading?.scrollIntoView?.({ block: 'start' });
  heading?.focus({ preventScroll: true });
}

/** Tout bouton `data-help="<rubrique>"` ouvre l'aide, y compris ceux affichés plus tard. */
export function setupHelp() {
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest?.('[data-help]');
    if (trigger) openHelp(trigger.dataset.help || 'how');
  });
}
