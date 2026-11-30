/**
 * @komerce-arch-lite
 * @role boutique-withdrawals
 * @domain orders
 * @layer frontend
 * @owner backend-core
 * @purpose V35 « Mes retraits » : par relais où des articles attestés attendent, le client affiche son QR et son code de retrait (un justificatif par relais) et peut le renouveler. Aucun montant, aucune identité d'autrui.
 * @inputs client_session, GET /api/pickup/client-session/relays, POST /api/pickup/client-session/credential
 * @outputs withdrawal_credential_display
 * @impact-areas boutique, pickup, relais
 */
'use strict';

import { apiGet, apiPost } from './b-utils.js';

const formatCode = (code) => String(code || '').replace(/(.{4})(?=.)/g, '$1 ');

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderRelayCard(relay) {
  const card = el('article', 'k-withdrawal');
  card.setAttribute('data-withdrawal-relay', String(relay.relais_id));
  const count = Number(relay.available) || 0;
  card.append(
    el('h3', 'k-withdrawal-title', relay.relais_name || 'Relais'),
    el('p', 'k-withdrawal-count', count + ' article' + (count > 1 ? 's' : '') + ' à retirer'),
  );
  const out = el('div', 'k-withdrawal-credential');
  out.setAttribute('role', 'status');
  out.setAttribute('aria-live', 'polite');
  const button = el('button', 'k-withdrawal-action', 'Afficher mon QR et mon code');
  button.type = 'button';
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      const credential = await apiPost('/api/pickup/client-session/credential', { relais_id: relay.relais_id }, { retries: 0 });
      out.textContent = '';
      const qr = el('img', 'k-withdrawal-qr');
      qr.alt = 'QR de retrait à montrer au relais';
      qr.width = 200;
      qr.height = 200;
      qr.src = credential.qr_data_url;
      const code = el('strong', 'k-withdrawal-code', formatCode(credential.code));
      code.setAttribute('data-withdrawal-code', String(credential.code));
      const hint = el('p', 'k-withdrawal-hint', 'Montrez ce QR ou dictez ce code à l’agent du relais. Un nouveau justificatif annule l’ancien.');
      out.append(qr, code, hint);
      button.textContent = 'Renouveler';
    } catch (err) {
      out.textContent = err && err.status === 409
        ? 'Aucun article disponible à retirer pour le moment.'
        : 'Impossible d’afficher votre justificatif pour le moment.';
    } finally {
      button.disabled = false;
    }
  });
  card.append(button, out);
  return card;
}

/** Insère la section « Mes retraits » en tête du panneau Commandes ; silencieuse s'il n'y a rien à retirer. */
export async function renderWithdrawals(container) {
  if (!container) return null;
  container.querySelector('.k-withdrawals')?.remove();
  let relays = [];
  try {
    const result = await apiGet('/api/pickup/client-session/relays');
    relays = Array.isArray(result && result.relays) ? result.relays : [];
  } catch (_) {
    return null; // la liste des commandes reste utilisable sans cette section
  }
  if (!relays.length) return null;
  const section = el('section', 'k-withdrawals');
  section.setAttribute('aria-label', 'Mes retraits');
  section.append(el('h2', 'k-withdrawals-title', 'Mes retraits'));
  relays.forEach((relay) => section.append(renderRelayCard(relay)));
  container.prepend(section);
  return section;
}
