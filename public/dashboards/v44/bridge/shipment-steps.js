/**
 * @komerce-arch-lite
 * @role          v44-shipment-steps
 * @domain        logistics
 * @layer         front
 * @owner         backend-core
 * @purpose       Transitaire et douane : un geste à la fois. Le scan vaut constat, le dossier avance seul quand la dernière KomBox est scannée, la réservation est automatique.
 * @depends       scripts/v43-front/shipping-writer.js, /api/admin/workspaces/shipping-customs
 * @used-by       scripts/v43-front/shipping-boot.js
 * @db-read none
 * @db-write none
 * @impact-areas  logistics, customs
 */
(function (root) {
  'use strict';
  const proved = (box, event) => (box.proofs || []).some(p => p.event_type === event);
  /** La seule chose à faire maintenant, d'après ce que le serveur a enregistré. */
  function nextStep(detail, post) {
    const ship = detail?.shipment, list = detail?.box_journey?.boxes; if (!ship) return null;
    if (post === 'transport') {
      if (['handed_over', 'forwarder_received'].includes(ship.stage) && (!Array.isArray(list) || list.some(b => !Array.isArray(b.proofs)))) return { key: 'unreadable' };
      if (ship.stage === 'handed_over') return { key: 'receive', boxes: list, done: list.filter(b => proved(b, 'CARRIER_ACCEPTED')).length };
      if (ship.stage === 'forwarder_received') {
        const loaded = list.filter(b => proved(b, 'CARRIER_LOADED')).length, left = list.filter(b => proved(b, 'CARRIER_DEPARTED')).length;
        if (loaded < list.length) return { key: 'load', boxes: list, done: loaded };
        // Départs déjà constatés KomBox par KomBox : le serveur les veut alors toutes.
        return { key: 'depart', boxes: list, done: left, each: left > 0 && left < list.length, sea: ship.transport_mode === 'sea' };
      }
      return ship.stage === 'in_transit' ? { key: 'arrive' } : null;
    }
    if (ship.stage === 'arrived') return { key: 'clear', linked: Boolean(ship.customs_reference), paid: ship.customs_paid_kmf != null };
    return ship.stage === 'customs_released' ? { key: 'forward' } : null;
  }
  const count = (n, one, many) => n + ' ' + (n > 1 ? many : one);

  function mount(slot, { state, post, writer = root.V43ShippingWriter, fetch: fetchImpl = root.fetch.bind(root), uuid = () => root.crypto.randomUUID(), onBusy = () => {}, onDone }) {
    const doc = slot.ownerDocument, market = state.market, detail = state.journey, ship = detail?.shipment, step = nextStep(detail, post); if (!step || !ship) return;
    const el = (tag, text, parent, cls) => { const n = doc.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; if (parent) parent.append(n); return n; };
    const token = uuid(), currency = state.scope?.currency || 'KMF'; let busy = false, opened = null;
    slot.replaceChildren(); const card = el('section', null, slot, 'v44-step'), title = el('h3', '', card), body = el('div', null, card, 'v44-step-body'), note = el('p', '', card, 'v44-step-note'); note.setAttribute('role', 'status'); note.dataset.wOut = '';
    const say = (text, bad = false) => { note.textContent = text; note.classList.toggle('is-bad', bad); };
    const field = (label, name, more = {}) => { const l = el('label', label, body), i = el('input', null, l); i.name = name; i.autocomplete = 'off'; i.maxLength = more.max || 160; if (more.hint) i.placeholder = more.hint; if (more.value) i.value = more.value; if (more.number) i.inputMode = 'decimal'; return i; };
    const sure = (label, name) => { const l = el('label', null, body, 'v44-step-check'), i = el('input', null, l); i.type = 'checkbox'; i.name = name; el('span', label, l); return i; };
    const stop = (input, text) => { input?.focus?.(); throw Object.assign(Error(text), { stay: true }); };
    const need = (input, text) => input.value.trim() || stop(input, text);
    const amount = (input, text) => { const raw = input.value.replace(/[\s\u202f\u00a0]/g, '').replace(',', '.'); if (!/^\d{1,12}(\.\d{1,2})?$/.test(raw)) stop(input, text); return raw; };
    const main = (text, run) => { const b = el('button', text, card, 'primary'); b.type = 'button'; b.addEventListener('click', () => void act(run)); return b; };
    const lease = operation => fetchImpl('/api/admin/workspaces/shipping-customs/market/' + encodeURIComponent(market) + '/international/' + encodeURIComponent(ship.reference) + '/task-lease', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Hub-Task-Session': token }, body: JSON.stringify({ operation }) });
    /** Écritures du geste, l'une après l'autre ; la première refusée arrête tout et le dossier est relu tel quel. */
    const send = async request => {
      const out = await writer.run((url, init) => fetchImpl(url, { ...init, headers: { ...init.headers, 'X-Hub-Task-Session': token } }), request);
      if (!out.ok) throw Object.assign(Error(out.message), { code: out.code, lost: out.status === 0 || out.status >= 500 }); wrote = true; return out.data?.result || null;
    };
    let wrote = false;
    async function act(run) {
      if (busy) return; busy = true; wrote = false; onBusy(true); for (const b of card.querySelectorAll('button,input')) b.disabled = true; say('Enregistrement…'); let held = false;
      try {
        const claim = await lease('claim'); if (!claim.ok) { const why = await claim.json().catch(() => null); throw Error(why?.error || 'Quelqu’un traite déjà cette expédition.'); } held = true;
        const message = await run(); await lease('release').catch(() => {}); held = false; busy = false; onBusy(false); await onDone(message || 'C’est enregistré.'); return;
      } catch (e) {
        if (held) await lease('release').catch(() => {}); busy = false; onBusy(false); const text = e.lost ? 'Réponse perdue. Le dossier est relu : vérifiez avant de recommencer.' : e.message;
        if (wrote || e.lost) { await onDone(text, true); return; } for (const b of card.querySelectorAll('button,input')) b.disabled = false; say(text, true);
      }
    }
    const W = writer, ref = ship.reference, n = step.boxes?.length || 0, scanned = () => 'SCAN DES KOMBOX ' + n + ' SUR ' + n;
    const progress = (verb) => { const p = el('p', null, body, 'v44-step-count'); el('strong', step.done + ' sur ' + n, p); el('span', ' ' + verb, p); };
    /** Au téléphone, sans douchette : la caméra lit le QR et vaut scan. Absente, la saisie du code reste. */
    const camera = (input, work) => {
      if (!root.BarcodeDetector || !root.navigator?.mediaDevices?.getUserMedia) return;
      const open = el('button', 'Scanner avec la caméra', card), video = el('video', null, card); open.type = 'button'; video.hidden = true; video.playsInline = true; video.muted = true; let stream = null;
      const halt = () => { for (const track of stream?.getTracks() || []) track.stop(); stream = null; video.hidden = true; open.textContent = 'Scanner avec la caméra'; };
      open.addEventListener('click', async () => {
        if (stream) { halt(); return; }
        try { stream = await root.navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); } catch { say('Caméra refusée ou absente. Tapez le code sous le QR.', true); return; }
        video.srcObject = stream; video.hidden = false; open.textContent = 'Fermer la caméra'; const reader = new root.BarcodeDetector({ formats: ['qr_code'] }); video.play().catch(() => {});
        while (stream) {
          if (!card.isConnected) { halt(); return; }
          const code = String((await reader.detect(video).catch(() => []))[0]?.rawValue || '').trim();
          if (code && stream) { halt(); input.value = code; void act(() => work(code)); return; }
          await new Promise(next => setTimeout(next, 150));
        }
      });
    };
    const scanner = (label, work) => { const input = field(label, 'qr_code', { hint: 'Douchette ou code sous le QR' }); input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); void act(() => work(need(input, 'Scannez la KomBox.'))); } }); main('Valider le scan', () => work(need(input, 'Scannez la KomBox.'))); if (root.matchMedia?.('(pointer:fine)').matches) input.focus?.({ preventScroll: true }); else camera(input, work); return input; };

    if (step.key === 'unreadable') { title.textContent = 'KomBox illisibles'; el('p', 'La liste des KomBox n’est pas disponible. Actualisez la page.', body); return; }
    if (step.key === 'receive') {
      title.textContent = 'Recevoir l’expédition'; const finish = () => send(W.transition(market, ref, { to_stage: 'forwarder_received', proof_ref: n ? scanned() : 'RECEPTION CONSTATEE PAR LE TRANSITAIRE' }));
      if (!n || step.done === n) { el('p', n ? 'Toutes les KomBox sont scannées.' : 'Cette expédition n’a pas de KomBox à scanner.', body); main('J’ai reçu l’expédition', async () => { await finish(); return 'Expédition reçue.'; }); return; }
      progress('KomBox reçues'); scanner('Scannez chaque KomBox', async code => { await send(W.boxScan(market, ref, { event_type: 'CARRIER_ACCEPTED', qr_code: code, confirmed: true, proof_ref: 'SCAN A LA RECEPTION' })); if (step.done + 1 < n) return 'KomBox reçue. Encore ' + count(n - step.done - 1, 'KomBox', 'KomBox') + '.'; await finish(); return 'Toutes les KomBox sont reçues. L’expédition est prise en charge.'; });
    } else if (step.key === 'load') {
      title.textContent = 'Charger l’expédition'; progress('KomBox chargées');
      scanner('Scannez chaque KomBox en la chargeant', async code => { await send(W.boxScan(market, ref, { event_type: 'CARRIER_LOADED', qr_code: code, confirmed: true, proof_ref: 'SCAN AU CHARGEMENT' })); return step.done + 1 < n ? 'KomBox chargée. Encore ' + count(n - step.done - 1, 'KomBox', 'KomBox') + '.' : 'Tout est chargé. Il reste à noter le départ.'; });
    } else if (step.key === 'depart') {
      title.textContent = 'Noter le départ'; if (n) el('p', 'Toutes les KomBox sont chargées.', body, 'v44-step-known');
      const track = field(step.sea ? 'N° du connaissement ou de suivi' : 'N° de suivi ou de lettre de transport (LTA)', 'tracking_reference', { value: ship.tracking_reference || ship.bill_of_lading_ref || '' }), box = step.sea ? field('N° du conteneur', 'container_reference', { value: ship.container_reference || '' }) : null, sealed = step.sea ? sure('Le conteneur est fermé', 'container_sealed') : null;
      const prepare = async () => {
        const number = need(track, 'Indiquez le numéro de suivi.'), container = box ? need(box, 'Indiquez le numéro du conteneur.') : ''; if (sealed && !sealed.checked) stop(sealed, 'Confirmez que le conteneur est fermé.');
        if (number !== (ship.tracking_reference || ship.bill_of_lading_ref) || container && container !== ship.container_reference) await send(W.tracking(market, ref, { tracking_reference: number, ...(container ? { container_reference: container } : {}), proof_ref: 'DOCUMENT DE TRANSPORT ' + number }));
      };
      const leave = () => send(W.transition(market, ref, { to_stage: 'in_transit', container_sealed: step.sea, proof_ref: n ? scanned() : 'DEPART CONSTATE PAR LE TRANSITAIRE' }));
      if (!step.each) { main('L’expédition est partie', async () => { await prepare(); await leave(); return 'Départ enregistré.'; }); return; }
      progress('KomBox parties'); scanner('Scannez les KomBox restantes', async code => { await prepare(); await send(W.boxScan(market, ref, { event_type: 'CARRIER_DEPARTED', qr_code: code, confirmed: true, container_sealed: step.sea, proof_ref: 'SCAN AU DEPART' })); if (step.done + 1 < n) return 'KomBox partie.'; await leave(); return 'Départ enregistré.'; });
    } else if (step.key === 'arrive') {
      title.textContent = 'Annoncer l’arrivée'; const paper = field('N° de l’avis d’arrivée (facultatif)', 'proof_ref');
      main('L’expédition est arrivée', async () => { const v = paper.value.trim(); await send(W.transition(market, ref, { to_stage: 'arrived', proof_ref: v ? 'AVIS D ARRIVEE ' + v : 'ARRIVEE CONSTATEE PAR LE TRANSITAIRE' })); return 'Arrivée enregistrée. La douane peut être traitée.'; });
    } else if (step.key === 'clear') {
      const rows = state.customs?.shipments, linked = rows?.find?.(r => r.ref === ship.customs_reference); title.textContent = 'Dédouaner l’expédition';
      if (!Array.isArray(rows)) { el('p', 'Les dossiers de douane ne sont pas lisibles. Actualisez avant de continuer.', body); return; }
      if (step.linked && (!linked || !linked.active)) { el('p', 'Le dossier de douane est fermé. Vérifiez-le avant de continuer.', body); return; }
      if (linked?.held) { el('p', 'La douane retient cette expédition' + (linked.holdReason ? ' : ' + linked.holdReason : '') + '. Levez la retenue avant de continuer.', body); return; }
      const free = rows.filter(r => r.active && r.ref && !r.held && !r.journey); let existing = null, value = null, due = null, receipt = null;
      if (!step.linked) {
        if (free.length) { const l = el('label', 'Dossier de douane', body); existing = el('select', null, l); existing.name = 'customs_reference'; for (const [v, t] of [['', 'Nouveau dossier'], ...free.map(r => [r.ref, r.ref + ' (déjà ouvert)'])]) el('option', t, existing).value = v; }
        value = field('Valeur déclarée (' + currency + ')', 'declared_value', { number: true }); existing?.addEventListener('change', () => { value.parentNode.hidden = Boolean(existing.value); });
      }
      if (!step.paid) { due = field('Droits et taxes payés (' + currency + ')', 'duties', { number: true, hint: '0 si rien à payer' }); receipt = field('N° de la quittance', 'receipt'); } else el('p', 'Droits et taxes déjà enregistrés.', body, 'v44-step-known');
      const pass = field('N° du bon à enlever', 'release_note'), money = raw => ({ amount: raw, currency });
      const pay = async () => {
        const duty = due ? amount(due, 'Indiquez les droits et taxes payés.') : null, paper = receipt ? need(receipt, 'Indiquez le numéro de la quittance.') : null;
        if (!step.linked) { const chosen = existing?.value || opened, declared = chosen ? null : amount(value, 'Indiquez la valeur déclarée.'); if (!chosen) { const made = await send(W.createCustoms(market, { shipment_date: new Date().toISOString().slice(0, 10), cif: money(declared) })); opened = made?.shipment?.reference; if (!opened) throw Object.assign(Error(''), { lost: true }); } await send(W.linkCustoms(market, ref, { customs_reference: chosen || opened, proof_ref: 'DOSSIER DE DOUANE ' + (chosen || opened) })); }
        if (due) await send(W.customsAmount(market, ref, { duties: money(duty), proof_ref: 'QUITTANCE ' + paper }));
      };
      main('C’est dédouané', async () => { const exit = need(pass, 'Indiquez le numéro du bon à enlever.'); await pay(); await send(W.transition(market, ref, { to_stage: 'customs_released', proof_ref: 'BON A ENLEVER ' + exit })); return 'Expédition dédouanée. Elle peut partir au relais.'; });
      if (!step.paid) { const later = el('button', 'Enregistrer les droits, bon à enlever plus tard', card); later.type = 'button'; later.addEventListener('click', () => void act(async () => { await pay(); return 'Droits et taxes enregistrés. Il reste le bon à enlever.'; })); }
    } else if (step.key === 'forward') {
      title.textContent = 'Envoyer au relais'; if (state.customs?.shipments?.find?.(r => r.ref === ship.customs_reference)?.held) { el('p', 'La douane retient cette expédition. Levez la retenue avant de l’envoyer.', body); return; } const paper = field('N° du bordereau de livraison (facultatif)', 'proof_ref');
      main('C’est parti au relais', async () => { const v = paper.value.trim(); await send(W.transition(market, ref, { to_stage: 'local_delivery', proof_ref: v ? 'BORDEREAU ' + v : 'DEPART VERS LE RELAIS CONSTATE' })); return 'En route vers le relais, qui scannera les KomBox.'; });
    }
  }
  const api = { nextStep, mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.KomerceV44ShipmentSteps = api;
}(typeof window !== 'undefined' ? window : globalThis));
