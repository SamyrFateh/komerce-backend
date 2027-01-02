/**
 * @komerce-arch-lite
 * @role          refund-desk-screen
 * @domain        refunds
 * @layer         front
 * @owner         backend-core
 * @purpose       Rembourser un client sans identifiant ni code : une référence, un article, puis l'argent rendu par le moyen d'origine. Une seule liste pour suivre.
 * @depends       /api/refund-desk, /api/orders/:id/cancel, /api/auth/me
 * @used-by       public/g8-remboursements.html, scripts/v43-front/finance-boot.js
 * @db-read none
 * @db-write none
 * @impact-areas  refunds, cash
 */
(function (global) {
  'use strict';
  const API = '/api/refund-desk';
  const MODE = { cash_relais: 'Espèces', mobile_money: 'Mobile Money', stripe_eur: 'Carte', paypal_eur: 'PayPal' };
  const STATE = { cash_choose: ['À confier', 'todo', 'Continuer'], cash_give: ['À rendre', 'todo', 'Rendre l’argent'], mobile_send: ['À envoyer', 'todo', 'Continuer'], mobile_start: ['À envoyer', 'todo', 'Continuer'], mobile_confirm: ['Envoi à confirmer', 'todo', 'Confirmer l’envoi'],
    wait: ['En attente', 'wait', 'Voir'], checking: ['En vérification', 'wait', ''], card_reserved: ['Pas encore parti', 'wait', ''], failed: ['Refusé par la banque', 'bad', ''], done: ['Remboursé', 'ok', ''] };
  const PIECES = [['id_card', 'Carte d’identité'], ['passport', 'Passeport'], ['other', 'Autre']];
  const money = (amount, currency) => amount == null ? '' : Number(amount).toLocaleString('fr-FR', { maximumFractionDigits: 2 }) + ' ' + currency;
  const day = value => value ? new Date(value).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : '';
  const plural = (n, one, many) => n + ' ' + (n > 1 ? many : one);

  async function mount({ root, document: doc = global.document, fetch: fetchImpl = global.fetch.bind(global), confirm = text => global.confirm(text), uuid = () => global.crypto.randomUUID(), expectedRole = null, onBusyChange = () => {} } = {}) {
    const $ = id => root.querySelector(id), list = $('#g8-list'), status = $('#g8-status'), title = $('#g8-title'), env = $('#g8-env'), refresh = $('#g8-refresh');
    const el = (tag, text, parent, cls) => { const n = doc.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; if (parent) parent.append(n); return n; };
    const button = (text, parent, run, cls = '') => { const b = el('button', text, parent, cls); b.type = 'button'; b.addEventListener('click', run); return b; };
    let busy = false, role = null, data = { refunds: [], rails: {} }, box = null, note = null;
    const say = (text, bad = false) => { const at = note || status; if (!at) return; at.textContent = text; at.classList.toggle('is-bad', bad); };
    const call = async (url, body) => {
      const res = await fetchImpl(url, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) } });
      const out = await res.json().catch(() => null); if (!res.ok) throw Object.assign(Error(out?.error || 'Demande refusée (' + res.status + ').'), { status: res.status }); return out;
    };
    /** Un seul envoi à la fois. Réponse perdue : on relit avant de proposer quoi que ce soit. */
    const act = async (b, work) => {
      if (busy) return; busy = true; onBusyChange(true); b.disabled = true; say('Enregistrement…');
      try { await work(); } catch (e) { say(e.status ? e.message : 'Réponse perdue. Fermez, puis rouvrez ce remboursement avant de recommencer.', true); b.disabled = !e.status; } finally { busy = false; onBusyChange(false); }
    };
    const close = () => { if (!busy) { box?.close?.(); box?.remove(); box = note = null; } };
    function sheet(heading, sub) {
      box?.remove(); box = el('dialog', null, root, 'rd-dialog'); const head = el('header', null, box), t = el('div', null, head); el('h2', heading, t); if (sub) el('p', sub, t); button('×', head, close, 'rd-close').setAttribute('aria-label', 'Fermer');
      const body = el('div', null, box, 'rd-body'), foot = el('footer', null, box); note = el('p', '', foot, 'rd-note'); note.setAttribute('role', 'status'); const actions = el('div', null, foot, 'rd-actions');
      box.addEventListener('cancel', e => { if (busy) e.preventDefault(); }); body.addEventListener('input', () => { if (!busy) say(''); }); box.showModal?.(); return { body, actions };
    }
    const field = (parent, label, name, more = {}) => { const l = el('label', label, parent, 'rd-field'), i = el('input', null, l); i.name = name; i.autocomplete = 'off'; i.maxLength = more.max || 80; if (more.hint) i.placeholder = more.hint; if (more.value) i.value = more.value; if (more.mode) i.inputMode = more.mode; return i; };
    const choice = (parent, legend, name, options) => { const f = el('fieldset', null, parent, 'rd-choice'); el('legend', legend, f); for (const [value, text, sub, off, on] of options) { const l = el('label', null, f), i = el('input', null, l); i.type = 'radio'; i.name = name; i.value = value; i.disabled = off === true; i.checked = on === true; const s = el('span', text, l); if (sub) el('small', sub, s); } return () => { const on = [...f.querySelectorAll('input')].find(i => i.checked); return on ? on.value : ''; }; };
    const need = (value, text) => { if (!value) throw Object.assign(Error(text), { status: 400 }); return value; };
    const sum = (body, label, amount, sub) => { const s = el('div', null, body, 'rd-sum'); el('small', label, s); el('strong', amount, s); if (sub) el('small', sub, s); };

    /** Étape 1 : la commande, puis ce qui est remboursable. */
    function begin(value = '') {
      const { body, actions } = sheet('Rembourser un client', 'L’argent repart par le moyen utilisé pour payer.'), form = el('form', null, body, 'rd-search'), ref = field(form, 'Référence de la commande', 'order_reference', { value, hint: 'CM-CM01-…' }), go = el('button', 'Rechercher', form), slot = el('div', null, body, 'rd-slot'); go.type = 'submit';
      form.addEventListener('submit', e => { e.preventDefault(); void act(go, async () => { slot.replaceChildren(); actions.replaceChildren(); const view = await call(API + '/order/' + encodeURIComponent(need(ref.value.trim(), 'Indiquez la référence de la commande.'))); say(''); show(view); go.disabled = false; }); });
      function show(view) {
        const o = view.order, card = el('section', null, slot, 'rd-order'); el('strong', o.client_name || o.reference, card); el('b', o.total ? money(o.total.amount, o.total.currency) : '', card);
        el('small', [o.paid ? (MODE[o.payment_mode] ? 'Payé · ' + MODE[o.payment_mode] : 'Payé') : 'Non payée', o.relay_name].filter(Boolean).join(' · '), card); el('small', day(o.paid_at), card);
        if (view.message) el('p', view.message, slot, 'rd-help');
        const eligible = view.items.filter(i => i.max > 0 && i.amounts[0]); let picked = eligible.length === 1 ? eligible[0] : null, quantity = 1;
        const main = button('', actions, () => void act(main, async () => {
          const due = picked.amounts[quantity - 1], key = (picked.keys ||= {})[quantity] ||= uuid();
          if (!confirm('Rembourser ' + money(due.amount, due.currency) + ' pour « ' + picked.name + ' » ?')) { say(''); main.disabled = false; return; }
          const out = await call(API, { order_id: o.id, order_item_id: picked.id, incident_id: picked.incident_id, quantity, operation_key: key }); await load();
          if (out.state === 'due') return step(out.id); busy = false; close(); say(out.state === 'done' ? 'Remboursement envoyé sur le moyen de paiement du client.' : out.state === 'failed' ? 'La banque a refusé ce remboursement. Rien n’est parti.' : 'La banque n’a pas encore confirmé. Ne recommencez pas : Komerce vérifie.', out.state === 'failed');
        }), 'is-primary');
        const label = () => { main.hidden = !picked; if (picked) { const due = picked.amounts[quantity - 1]; main.textContent = 'Rembourser ' + money(due.amount, due.currency); } };
        if (view.items.length) {
          const group = el('fieldset', null, slot, 'rd-items'); el('legend', 'Que remboursez-vous ?', group);
          for (const item of view.items) {
            const off = !eligible.includes(item), l = el('label', null, group, off ? 'is-off' : ''), i = el('input', null, l); i.type = 'radio'; i.name = 'item'; i.disabled = off; i.checked = item === picked;
            const t = el('span', null, l); el('strong', item.name + (item.quantity > 1 ? ' × ' + item.quantity : ''), t); el('small', item.why, t); el('b', item.price ? money(item.price.amount, item.price.currency) : '', l);
            i.addEventListener('change', () => { picked = item; quantity = 1; count(); label(); });
          }
          const many = el('div', null, slot); function count() { many.replaceChildren(); if (!picked || picked.max < 2) return; const s = el('select', null, el('label', 'Combien de pièces ?', many, 'rd-field')); s.name = 'quantity'; for (let n = 1; n <= picked.max; n++) el('option', String(n), s).value = String(n); s.addEventListener('change', () => { quantity = Number(s.value); label(); }); } count();
          if (!eligible.length && !view.message) el('p', 'Un article se rembourse quand le relais ou le Hub l’a déclaré manquant.', slot, 'rd-help');
        }
        if (view.can_cancel_order) { const b = button('Annuler toute la commande', slot, () => whole(o), 'rd-link'); b.dataset.g8Action = 'cancel-order'; }
        label();
      }
      if (value) form.requestSubmit?.(); else ref.focus?.();
    }
    function whole(o) {
      const { body, actions } = sheet('Annuler toute la commande', o.reference + (o.client_name ? ' · ' + o.client_name : ''));
      el('p', 'Possible tant que rien n’est emballé. Le client est remboursé en une fois : sur sa carte s’il a payé par carte, sinon en avoir sur son compte. Un article déjà acheté repart chez le fournisseur.', body, 'rd-help');
      const reason = field(body, 'Motif', 'reason', { max: 500, hint: 'Ex. le client change d’avis, retour fournisseur accepté' });
      const b = button('Annuler et rembourser', actions, () => void act(b, async () => {
        if (need(reason.value.trim(), 'Indiquez le motif.').length < 8) throw Object.assign(Error('Précisez le motif en quelques mots.'), { status: 400 });
        if (!confirm('Annuler la commande ' + o.reference + ' et rembourser le client ?')) { say(''); b.disabled = false; return; }
        const out = await call('/api/orders/' + encodeURIComponent(o.id) + '/cancel', { reason: reason.value.trim() }); busy = false; close(); say(o.reference + ' · ' + String(out.message || 'Commande annulée').replace(/[.\s]+$/, '') + '. Prévenez le Hub si l’article est déjà acheté.'); await load(true);
      }), 'is-primary is-danger'); b.dataset.g8Action = 'exceptional-cancel';
      button('Retour', actions, () => begin(o.reference));
    }

    /** Étape 2 : un seul geste, celui qui revient à la personne connectée. */
    async function step(id) {
      let r; try { r = await call(API + '/' + encodeURIComponent(id)); } catch (e) { say(e.message, true); return; }
      const sub = [r.reference, r.relay_name].filter(Boolean).join(' · '), due = money(r.amount, r.currency), who = r.client_name ? 'À rendre à ' + r.client_name : 'À rendre au client';
      const next = async (b, path, body, message) => act(b, async () => { const out = await call(API + '/' + id + path, body); await load(); if (out.state === 'done') { busy = false; close(); say(message + (out.receipt_issued ? ' Le reçu est prêt.' : '')); } else if (out.state === 'wait') { busy = false; close(); say('C’est noté. La suite revient à ' + out.who + '.'); } else { await step(id); } });
      const guard = fn => () => { try { fn(); } catch (e) { say(e.message, true); } };
      if (r.state === 'cash_choose') {
        const { body, actions } = sheet('Qui rend l’argent ?', sub); sum(body, who, due);
        if (!r.holders.length) el('p', 'Aucun agent relais dans ce pays.', body, 'rd-help');
        const first = r.holders.find(h => h.enough), pick = choice(body, 'Seule une personne qui a la somme en caisse peut la rendre.', 'holder', r.holders.map(h => [h.id, h.me ? 'Moi' : h.name, [h.relay_name, 'en caisse ' + money(h.cash, r.currency)].filter(Boolean).join(' · '), !h.enough, h === first]));
        const b = button('Continuer', actions, guard(() => { const holder = need(pick(), 'Choisissez une personne.'); void next(b, '/assign', { holder_id: holder }, ''); }), 'is-primary'); b.disabled = !first;
      } else if (r.state === 'cash_give') {
        const { body, actions } = sheet('Espèces à rendre', sub); sum(body, who, due, 'Votre caisse : ' + money(r.cash_in_hand, r.currency));
        const piece = choice(body, 'Pièce d’identité vérifiée', 'piece', PIECES), receipt = field(body, 'N° du reçu signé par le client', 'receipt', { hint: 'Ex. 118' });
        const b = button('J’ai rendu ' + due, actions, guard(() => { const kind = need(piece(), 'Choisissez la pièce d’identité vérifiée.'), paper = need(receipt.value.trim(), 'Indiquez le numéro du reçu signé.'); void next(b, '/give', { piece: kind, receipt: paper }, due + ' rendus au client.'); }), 'is-primary');
      } else if (r.state === 'mobile_send' || r.state === 'mobile_start') {
        const first = r.state === 'mobile_send', { body, actions } = sheet('Mobile Money à envoyer', sub); sum(body, who, due);
        const number = first ? field(body, 'Numéro qui a payé', 'number', { mode: 'tel', hint: 'Relevé dans l’historique de l’opérateur' }) : null; const pick = r.senders ? choice(body, 'Qui envoie l’argent ?', 'sender', r.senders.map(s => [s.id, s.name])) : null;
        el('p', r.senders ? 'Cette personne enverra l’argent ; une autre confirmera.' : 'Validez d’abord ici : l’envoi est réservé et ne pourra pas partir deux fois. Envoyez ensuite depuis votre téléphone.', body, 'rd-help');
        const b = button(r.senders ? 'Confier l’envoi' : 'Je vais envoyer ' + due, actions, guard(() => { const body = { ...(number ? { number: need(number.value.trim(), 'Indiquez le numéro qui a payé.') } : {}), ...(pick ? { sender_id: need(pick(), 'Choisissez qui envoie l’argent.') } : {}) }; void next(b, '/prepare-send', body, ''); }), 'is-primary');
      } else if (r.state === 'mobile_confirm') {
        const { body, actions } = sheet('L’argent est parti ?', sub); sum(body, r.client_name ? 'Envoyé à ' + r.client_name : 'Envoyé au client', due);
        const number = field(body, 'Numéro qui a reçu', 'number', { mode: 'tel', hint: 'Le même que celui qui a payé' }), transfer = field(body, 'N° de transaction', 'transfer', { hint: 'Donné par l’opérateur après l’envoi' });
        el('p', 'Si l’envoi a échoué ou si vous avez un doute, fermez sans confirmer et vérifiez l’historique de l’opérateur.', body, 'rd-help');
        const b = button('C’est envoyé', actions, guard(() => { const to = need(number.value.trim(), 'Indiquez le numéro qui a reçu.'), ref = need(transfer.value.trim(), 'Indiquez le numéro de transaction.'); void next(b, '/confirm-send', { number: to, transfer: ref }, due + ' envoyés au client.'); }), 'is-primary');
      } else { const { body } = sheet(STATE[r.state]?.[0] || 'Remboursement', sub); sum(body, who, due); el('p', r.state === 'wait' ? 'La suite revient à ' + r.who + '.' : 'Rien à faire.', body, 'rd-help'); }
    }

    function draw() {
      const open = data.refunds.filter(r => !['done', 'failed'].includes(r.state)).length; title.textContent = open ? plural(open, 'remboursement à suivre', 'remboursements à suivre') : 'Remboursements'; list.replaceChildren();
      if (!data.refunds.length) { el('p', role === 'admin' ? 'Aucun remboursement. Commencez par la référence de la commande.' : 'Aucun remboursement ne vous est confié.', list, 'rd-empty'); return; }
      for (const r of data.refunds) {
        const [text, tone, next] = STATE[r.state] || ['En cours', 'wait', ''], row = el('article', null, list, 'rd-row'), t = el('div', null, row); row.dataset.g8Case = r.id;
        el('strong', r.client_name || r.reference, t); el('small', [r.client_name ? r.reference : null, r.product_name + (r.quantity > 1 ? ' × ' + r.quantity : ''), MODE[r.payment_mode], day(r.done_at || r.created_at), r.alone ? 'fait seul' : null].filter(Boolean).join(' · '), t);
        el('b', money(r.amount, r.currency), row); const chip = el('span', text, row, 'rd-chip'); chip.dataset.tone = tone; if (next) button(next, row, () => void step(r.id));
      }
    }
    async function load(quiet = false) {
      if (refresh) refresh.disabled = true;
      try { data = await call(API); draw(); if (env) env.textContent = ''; if (!quiet && !note) say(''); }
      catch (e) { list.replaceChildren(); el('p', 'La liste est indisponible.', list, 'rd-empty'); if (!note) say(e.message, true); } finally { if (refresh) refresh.disabled = false; }
    }
    try {
      const me = await call('/api/auth/me'), actor = me.user || me; role = actor.role;
      if (!['admin', 'agent_relais'].includes(role) || expectedRole && expectedRole !== role) throw Error('Remboursements réservés à la direction et au relais.');
    } catch (e) { if (env) env.textContent = 'Accès refusé'; if (refresh) refresh.disabled = true; say(e.message, true); return; }
    refresh?.addEventListener('click', () => void load());
    if (role === 'admin') { const start = button('Rembourser un client', null, () => begin(), 'rd-start is-primary'); start.dataset.g8Action = 'start'; refresh?.parentNode?.insertBefore(start, refresh); const sav = $('[data-g6-sav-compensation-entry]'); if (sav) sav.hidden = false; }
    else if (!expectedRole) for (const a of [$('#g8-back'), $('.brand')]) if (a) a.href = '/relais/';
    await load();
  }
  const api = { mount, STATE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { global.KomerceRefundDesk = api; const page = global.document?.querySelector('[data-refund-page]'); if (page) void mount({ root: page }); }
}(typeof window !== 'undefined' ? window : globalThis));
