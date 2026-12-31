/**
 * @komerce-arch
 * @role          client-notification-banner
 * @domain        notification
 * @layer         ui-component
 * @criticality   high
 * @inputs        authenticated notification feed
 * @outputs       compact actionable banner, explicit acknowledgement
 * @depends       b-bus.js, b-utils.js
 * @used-by       main.js
 * @doctrine      DOCTRINE_NOTIFICATIONS_CLIENT_KOMERCE.md
 * @impact-areas  notifications, orders, boutique-shell
 * @version       2026-08
 */

'use strict';

import { bus } from './b-bus.js';
import { apiGet, apiPost } from './b-utils.js';

let installed = false;
let openNotifications = [];
let lastRefreshAt = 0;
let identityReady = false;
let identityEpoch = 0;
let refreshSequence = 0;
const acknowledgedIds = new Set();
const REFRESH_INTERVAL_MS = 60000;

function ensureBanner() {
  let banner = document.getElementById('k-client-notification');
  if (banner) return banner;
  banner = document.createElement('aside');
  banner.id = 'k-client-notification';
  banner.className = 'k-client-notification';
  banner.setAttribute('aria-live', 'polite');
  banner.setAttribute('aria-atomic', 'true');
  // Ligne dans la page, juste sous le hero : elle ne recouvre jamais rien.
  // Sur mobile, le pager mesure ce conteneur et décale la grille d'autant.
  const hero = document.getElementById('k-hero');
  if (hero) hero.after(banner); else document.body.prepend(banner);
  return banner;
}

function hideBanner() {
  const banner = document.getElementById('k-client-notification');
  if (!banner) return;
  // Un bandeau vide ne doit jamais réserver d'espace ni se confondre avec
  // le header. Il sera recréé uniquement lorsqu'un message réel existe.
  banner.remove();
}

// Compact client copy also applies to historical, already persisted notifications.
const COMPACT_ORDER_COPY = Object.freeze({
  'order.cash_pending': ['Paiement au relais en attente', 'Réglez votre commande au relais.'],
  'order.received': ['Commande enregistrée', 'Consultez son suivi.'],
  'order.payment_confirmed': ['Paiement confirmé', 'Votre commande est prise en charge.'],
  'order.preparation': ['Commande en préparation', 'Nous préparons votre colis.'],
  'order.shipped': ['Commande expédiée', 'Votre colis a été expédié.'],
  'order.in_transit': ['Commande en transit', 'Votre colis est en route vers le relais.'],
  'order.pickup_ready': ['Colis disponible au relais', 'Pensez à venir le retirer.'],
  'order.collected': ['Commande retirée', 'Votre retrait est enregistré.'],
  'order.cancelled': ['Commande annulée', 'Consultez le détail de votre paiement.'],
  'order.refunded': ['Commande remboursée', 'Consultez le détail du remboursement.'],
});
/** Seul ce qui attend un geste ou une lecture du client prend une ligne ; le reste devient une pastille. */
const needsLine = row => row.severity === 'urgent' || row.action_target === 'client_requests'
  || row.event_key === 'order.cancelled' || String(row.event_key || '').startsWith('order.exception.');

function renderNews() {
  const news = openNotifications.some(row => !needsLine(row));
  document.querySelectorAll('.k-bnav-item[data-tab="track"], .k-header .k-header-nav-btn[data-tab="track"]').forEach(tab => {
    tab.classList.toggle('has-news', news);
    if (news) tab.setAttribute('aria-description', 'Du nouveau'); else tab.removeAttribute('aria-description');
  });
}

/** Ouvrir « Commandes » vaut lecture des simples nouvelles, jamais des messages qui attendent un geste. */
function readNews(event) {
  if (!identityReady || !event.target.closest?.('[data-tab="track"]')) return;
  const read = openNotifications.filter(row => !needsLine(row));
  if (!read.length) return;
  const epoch = identityEpoch;
  openNotifications = openNotifications.filter(needsLine);
  renderNews();
  read.forEach(row => {
    acknowledgedIds.add(row.id);
    apiPost(`/api/auth/me/notifications/${encodeURIComponent(row.id)}/ack`, null, { retries: 0 })
      .catch(() => { if (epoch === identityEpoch) acknowledgedIds.delete(row.id); }); // relue au prochain passage
  });
}

function renderCurrent() {
  renderNews();
  const notification = openNotifications.find(needsLine);
  if (!notification) {
    hideBanner();
    return;
  }

  const banner = ensureBanner();
  banner.replaceChildren();
  banner.className = `k-client-notification k-client-notification--${notification.severity || 'important'}`;

  const icon = document.createElement('span');
  icon.className = 'k-client-notification__icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = notification.event_key?.startsWith('order.exception.')
    ? '⚠️'
    : notification.event_key === 'order.preparation'
      ? '⚙️'
      : notification.event_key === 'order.shipped' ? '🚚' : '📦';

  const copy = document.createElement('div');
  copy.className = 'k-client-notification__copy';
  const title = document.createElement('strong');
  const compact = notification.action_target === 'orders' ? COMPACT_ORDER_COPY[notification.event_key] : null;
  title.textContent = compact?.[0] || notification.title;
  const message = document.createElement('span');
  message.textContent = compact?.[1] || notification.message;
  copy.append(title, message);

  const actions = document.createElement('div');
  actions.className = 'k-client-notification__actions';
  const view = document.createElement('button');
  view.type = 'button';
  view.className = 'k-client-notification__view';
  view.textContent = 'Voir';
  view.setAttribute('aria-label', notification.action_target === 'client_requests' ? 'Voir ma demande' : 'Voir ma commande');
  view.addEventListener('click', () => {
    if (notification.action_target === 'client_requests') bus.emit('on-demand:open', { reference: notification.order_reference });
    else bus.emit('nav:goto-track', { orderReference: notification.order_reference });
  });

  const ack = document.createElement('button');
  ack.type = 'button';
  ack.className = 'k-client-notification__ack';
  ack.textContent = '✕';
  ack.setAttribute('aria-label', `Masquer : ${notification.title}`);
  ack.addEventListener('click', async () => {
    ack.disabled = true;
    const epoch = identityEpoch;
    try {
      await apiPost(`/api/auth/me/notifications/${encodeURIComponent(notification.id)}/ack`, null, { retries: 0 });
      if (epoch !== identityEpoch || !identityReady) return;
      acknowledgedIds.add(notification.id);
      openNotifications = openNotifications.filter(row => row.id !== notification.id);
      renderCurrent();
    } catch (_) {
      ack.disabled = false;
    }
  });
  actions.append(view, ack);
  banner.append(icon, copy, actions);
}

async function refreshClientNotifications({ force = false } = {}) {
  if (!identityReady) {
    hideBanner();
    return;
  }
  const now = Date.now();
  if (!force && now - lastRefreshAt < 30000) return;
  lastRefreshAt = now;
  const epoch = identityEpoch;
  const sequence = ++refreshSequence;
  try {
    const payload = await apiGet('/api/auth/me/notifications', { retries: 0 });
    if (epoch !== identityEpoch || sequence !== refreshSequence || !identityReady) return;
    openNotifications = (Array.isArray(payload?.notifications) ? payload.notifications : []).filter(row => !acknowledgedIds.has(row.id));
    renderCurrent();
  } catch (err) {
    // Une session absente/expirée n'ouvre jamais l'OTP : le bandeau reste
    // simplement masqué. Une panne réseau ne doit pas gêner la boutique.
    if (epoch !== identityEpoch || sequence !== refreshSequence) return;
    if (err?.status === 401 || err?.status === 403) {
      identityReady = false;
      openNotifications = [];
      renderCurrent();
    }
  }
}

function refreshWhenVisible() {
  if (document.visibilityState === 'visible') refreshClientNotifications();
}

export function setupClientNotifications() {
  if (installed) return;
  installed = true;

  // Le feed est authentifié : un visiteur anonyme ne doit jamais produire
  // de 401 de polling. Le premier GET est déclenché uniquement par le signal
  // canonique émis après restauration de session ou validation OTP.
  window.addEventListener('komerce:identity-authenticated', () => {
    if (!identityReady) { identityEpoch++; acknowledgedIds.clear(); }
    identityReady = true;
    refreshClientNotifications({ force: true });
  });
  window.addEventListener('komerce:identity-cleared', () => {
    identityEpoch++;
    acknowledgedIds.clear();
    identityReady = false;
    openNotifications = [];
    renderCurrent();
  });
  document.addEventListener('click', readNews);
  window.addEventListener('focus', () => refreshClientNotifications());
  document.addEventListener('visibilitychange', refreshWhenVisible);
  // Polling léger uniquement quand l'application est visible ET identifiée.
  window.setInterval(refreshWhenVisible, REFRESH_INTERVAL_MS);
}
