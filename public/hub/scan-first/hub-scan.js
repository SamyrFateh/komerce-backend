/**
 * @komerce-arch-lite
 * @role          hub-scan-first-surfaces
 * @domain        logistics
 * @layer         ui
 * @owner         backend-core
 * @purpose       Trois surfaces raccordées au réel : poste de scan à la douchette, écran mural passif, entrepôt où les agents gèrent tout de la réception au départ. Aucun état métier ici : l'écran affiche ce que le serveur renvoie.
 * @impact-areas  hub, dashboard
 * @version       2026-12
 */
'use strict';
(function hubScanFirst() {
  const API = '/api/hub-station';
  const $ = (id) => document.getElementById(id);
  const VIEW = { '/admin/hub-mural': 'wall', '/admin/hub-entrepot': 'boss' }[location.pathname] || 'agent';
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* mode privé */ } } };

  async function call(path, options = {}) {
    const isForm = options.body instanceof FormData;
    const res = await fetch(API + path, { credentials: 'same-origin', cache: 'no-store', ...options,
      headers: { ...(options.body && !isForm ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
      body: options.body && !isForm ? JSON.stringify(options.body) : options.body });
    if (res.status === 401) { location.replace('/login.html?next=' + encodeURIComponent(location.pathname)); throw new Error('Session expirée'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Demande refusée'), { answered: true, status: res.status });
    return data;
  }

  // Le bureau et les écrans du back-office ne s'ouvrent que pour le responsable : un agent serait ramené au poste de scan.
  let responsible = false;
  const responsibleTabs = (yes) => { responsible = yes === true; document.querySelectorAll('[data-tab=office],[data-v44-sidebar-role=agent_hub] :is([data-v44-mock-entry],[data-km-click])').forEach((n) => { n.hidden = !responsible; }); };
  /** Même menu que le back-office, selon les droits lus au serveur. Sans lui, les liens de secours restent. */
  async function menu() {
    const N = window.KomerceV44PostNavigation; if (!N) return;
    const res = await fetch('/api/market-delegation/session/capabilities', { credentials: 'same-origin', cache: 'no-store' }); if (!res.ok) return;
    const caps = await res.json(); const seen = caps.destinations.filter((key) => key !== 'eco' || ['admin', 'market_operator'].includes(caps.role));
    const model = N.compose(caps.role, seen); if (!model) return;
    const open = (page) => location.assign(page === 'hub' ? '/admin#dossiers-hub' : `/admin#page=${page}`);
    N.mountShell($('nav'), model, caps.role, seen, '', (key) => model.labels?.[key] || N.screenNames[key] || key, open,
      { caps, open: (entry) => open(entry.page), openShipping: () => open('shipping'), hubScreen: { wall: 'mural', boss: 'supervision', agent: 'poste' }[VIEW] });
    if (caps.role === 'agent_hub') responsibleTabs(responsible);
  }
  document.body.dataset.view = VIEW;
  $(VIEW).hidden = false;
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('selected', a.dataset.tab === VIEW));

  // ── Poste agent ──────────────────────────────────────────────────────────────────────────────────────────
  // Trois signaux : aigu court = accepté, médium = à contrôler ou déjà compté, grave long = refusé (fréquences de la V6).
  let audio; let current = null; let stationId = null; let stream = null;
  function beep(kind) {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume();
      const o = audio.createOscillator(); const g = audio.createGain(); o.connect(g); g.connect(audio.destination);
      o.frequency.value = kind === 'good' ? 880 : kind === 'warn' ? 440 : 180; g.gain.value = .08; o.start(); o.stop(audio.currentTime + (kind === 'good' ? .12 : .3));
    } catch { /* son indisponible : le signal visuel reste */ }
  }
  function feedback(text, kind, sound = true) { $('feedback').textContent = text; $('feedback').className = kind; if (sound) beep(kind); }

  // Les photos de contrôle défilent seules dans le même cadre. Une photo illisible est sautée, sans jamais vider le cadre.
  const PHOTO_MS = 3000; let photoTimer = null;
  function showPhotos(urls) {
    clearInterval(photoTimer); photoTimer = null;
    const frame = document.querySelector('#product img'); const ready = [];
    if (!frame || urls.length < 2) return;
    urls.forEach((url, rank) => { const image = new Image(); image.onload = () => { ready[rank] = url; }; image.src = url; });
    let at = 0;
    photoTimer = setInterval(() => {
      for (let step = 1; step <= urls.length; step += 1) {
        const next = (at + step) % urls.length;
        if (ready[next]) { if (next !== at) { at = next; frame.src = ready[next]; } return; }
      }
    }, PHOTO_MS);
  }

  function renderStation(view) {
    current = view;
    const p = view.product;
    $('context').textContent = view.context; $('instruction').textContent = view.instruction; $('detail').textContent = view.detail;
    const b = view.box;
    $('product').innerHTML = b ? `<div><strong>${esc(b.code)}</strong><br>${esc(b.place)}<br><small>${esc(b.relay)} · ${esc(b.pieces)} pièce(s)${b.extra ? ` · ${esc(b.extra)}` : ''}</small></div>` : p ? `${p.image_url ? `<img src="${esc(p.image_url)}" alt="${p.image_general ? 'Photo générale du produit' : 'Produit attendu'}">` : '<div class="nophoto">Photo indisponible</div>'}<div><strong>${esc(p.name)}</strong><br>${esc(p.variant)}<br><small>${p.image_general ? 'Photo générale, vérifier la variante<br>' : ''}${p.identity ? `${esc(p.identity)} · ` : ''}${esc(p.market)} ${esc(p.relay)} · ${esc(p.destination)}</small></div>` : '';
    // Photo illisible : le cadre le dit, il ne montre jamais une image cassée.
    $('product').querySelector('img')?.addEventListener('error', (e) => { const none = document.createElement('div'); none.className = 'nophoto'; none.textContent = 'Photo indisponible'; e.target.replaceWith(none); }, { once: true });
    showPhotos(b ? [] : p?.image_urls || []);
    $('open-box').hidden = !view.open_box; if (view.open_box) $('open-box').textContent = `Aucun carton étiqueté ? Imprimer une étiquette · ${view.open_box.place}`;
    document.querySelector('.scanmark').hidden = !['article', 'parcel', 'transfer', 'box', 'shipment', 'load', 'badge'].includes(view.phase);
    $('statok').textContent = view.stats ? view.stats.ok : '–'; $('statex').textContent = view.stats ? view.stats.exceptions : '–'; $('statleft').textContent = view.stats ? view.stats.left : '–';
    const names = view.labels || ['Conformes', 'Exceptions', 'Restants attendus']; $('labok').textContent = names[0]; $('labex').textContent = names[1]; $('lableft').textContent = names[2];
    $('weigh').hidden = !view.weigh; if (!view.weigh) pad(false);
    $('progress').textContent = view.stats && view.stats.expected != null ? `${view.stats.treated} / ${view.stats.expected} attendus traités` : '';
    $('stationname').textContent = `${view.station.code} · ${ACTIVITY[view.station.activity] || 'Tri'} · DOUCHETTE HID`;
    camera(view.awaiting_photo);
  }
  // Secours seulement : la balance envoie le poids comme une douchette. Une saisie part avec sa marque et reste tracée.
  const ACTIVITY = { SORT: 'Tri', PACK: 'Fermeture', SHIP: 'Départ' };
  let typed = '';
  function pad(open) { typed = ''; $('pad').hidden = !open; $('weigh-open').hidden = open; $('pad-value').textContent = '0'; }
  function startPad() {
    $('pad-keys').innerHTML = [...'123456789,0', '⌫', 'Valider'].map((k) => `<button type="button" data-key="${k}">${k}</button>`).join('');
    $('weigh-open').addEventListener('click', () => pad(true));
    $('pad-keys').addEventListener('click', (e) => {
      const k = e.target.dataset.key; if (!k) return;
      if (k === 'Valider') { if (typed) onScan(`SAISIE ${typed}`); return pad(false); }
      typed = k === '⌫' ? typed.slice(0, -1) : (typed + k).slice(0, 7); $('pad-value').textContent = `${typed || 0} kg`;
    });
  }
  // La KomBox qui manque s'ouvre ici : la destination vient de la pièce en main, l'étiquette sort aussitôt.
  async function openMissingBox() {
    const wanted = current?.open_box; if (!wanted || $('open-box').disabled) return;
    $('open-box').disabled = true;
    try {
      const box = await call('/boxes', { method: 'POST', body: { relais_id: wanted.relais_id, rail: wanted.rail }, headers: { 'Idempotency-Key': crypto.randomUUID() } });
      renderStation(await call(`/stations/${stationId}`)); feedback(`${box.code} ouverte · coller son étiquette, puis scanner la destination`, 'good');
      await printTicket(await call(`/boxes/${box.id}/label`)).catch(() => feedback('Impression impossible · utiliser la planche des KomBox', 'bad'));
    } catch (error) { feedback(error.message, 'bad'); } finally { $('open-box').disabled = false; }
  }
  let ticketFor = null;
  async function boxTicket(view) {
    if (!view.print?.box_id) { ticketFor = null; return; }
    if (ticketFor === view.print.box_id) return; ticketFor = view.print.box_id;
    await printTicket(await call(`/boxes/${view.print.box_id}/label`));
  }
  async function printTicket(l) {
    $('ticket').innerHTML = `<div>KOMERCE</div><div>${esc(l.market)} · ${esc(l.relay)}</div><div>${esc(l.rail)}</div><img src="${l.qr}" alt=""><code>${esc(l.alias)}</code><div>${esc(l.pieces)} pièce(s)</div>`;
    await $('ticket').querySelector('img').decode().catch(() => {}); window.print();
  }
  async function camera(wanted) {
    const video = $('camera');
    if (!wanted) { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; video.hidden = true; return; }
    if (stream) return;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      video.srcObject = stream; video.hidden = false; await video.play();
      $('detail').textContent = 'Placer le défaut face à la caméra, scanner PHOTO, puis BAC ROUGE';
    } catch { $('detail').textContent = 'Caméra absente · scanner BAC ROUGE, puis ajouter la photo dans Entrepôt'; }
  }
  async function capture() {
    const video = $('camera');
    if (!stream || !video.videoWidth) return feedback('Caméra absente · photo à ajouter dans Entrepôt', 'warn');
    const canvas = document.createElement('canvas'); canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', .85));
    const body = new FormData(); body.append('photo', blob, 'defaut.jpg');
    const out = await call(`/stations/${stationId}/photo`, { method: 'POST', body });
    renderStation(out.view); feedback('Photo associée · scanner BAC ROUGE', 'good');
  }
  async function printLabel(id) {
    const label = await call(`/labels/${id}`);
    $('ticket').innerHTML = `<div>KOMERCE</div><div>${esc(label.market)} · ${esc(label.relay)}</div><img src="${label.qr}" alt=""><code>${esc(label.alias)}</code>`;
    await $('ticket').querySelector('img').decode().catch(() => {});
    window.print();
  }

  // Un scan à la fois. Réseau coupé : la même clé est renvoyée jusqu'à la réponse, donc jamais deux effets.
  const queue = []; let busy = false; let offline = false;
  async function pump() {
    if (busy) return; busy = true;
    while (queue.length) {
      const item = queue[0];
      try {
        const out = await call(`/stations/${stationId}/scan`, { method: 'POST', body: { code: item.code }, headers: { 'Idempotency-Key': item.key } });
        offline = false; queue.shift(); renderStation(out.view); feedback(out.message, out.signal);
        boxTicket(out.view).catch(() => feedback('Impression impossible · utiliser la planche', 'bad'));
        if (out.capture) await capture().catch((e) => feedback(`Photo non enregistrée · ${e.message}`, 'bad'));
        if (item.code.trim().toUpperCase() === 'IMPRIMER' && out.view.print) await printLabel(out.view.print.label_id).catch(() => feedback('Impression impossible · utiliser la planche', 'bad'));
      } catch (error) {
        if (error.answered && error.status < 500) { queue.shift(); feedback(error.message, 'bad'); continue; }
        feedback('Réseau coupé · scan non confirmé, garder la pièce en main', 'bad', !offline); offline = true;
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    busy = false;
  }
  function onScan(raw) {
    const code = raw.trim();
    if (!code) return;
    if (!stationId) return void chooseStation(code);
    if (offline) return beep('bad');
    queue.push({ code, key: crypto.randomUUID() }); pump();
  }
  let known = [];
  async function chooseStation(code) {
    const found = known.find((s) => s.code === String(code).trim().toUpperCase());
    if (!found) return feedback('Scanner ou toucher le poste', 'bad');
    stationId = found.id; store.set('komerce.hub.poste', found.code); $('station-choice').hidden = true; $('feedback').textContent = '';
    renderStation(await call(`/stations/${stationId}`)); $('scan').focus();
  }
  async function startAgent() {
    const focus = () => $('scan').focus({ preventScroll: true });
    $('open-box').addEventListener('click', openMissingBox);
    $('form').addEventListener('submit', (e) => { e.preventDefault(); const v = $('scan').value; $('scan').value = ''; onScan(v); });
    document.addEventListener('keydown', (e) => { if (document.activeElement !== $('scan') && !e.ctrlKey && !e.metaKey && e.key.length === 1) focus(); });
    document.addEventListener('click', () => setTimeout(focus, 0)); window.addEventListener('focus', focus);
    const list = await call('/stations'); known = list.stations; responsibleTabs(list.responsible); startPad();
    if (list.agent) { $('who').hidden = false; $('agentname').textContent = `Agent : ${list.agent}`; }
    // Prise de poste individuelle : quitter ferme la session ; le travail en cours reste au poste pour le suivant.
    $('leave').addEventListener('click', async () => { await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {}); location.replace('/login.html?next=' + encodeURIComponent(location.pathname + location.search)); });
    const wanted = new URLSearchParams(location.search).get('poste') || store.get('komerce.hub.poste');
    const auto = known.find((s) => s.code === wanted) || (known.length === 1 ? known[0] : null);
    if (auto) await chooseStation(auto.code);
    else {
      $('instruction').textContent = known.length ? 'Choisir le poste' : 'Aucun poste'; $('detail').textContent = known.length ? 'Scanner ou toucher le poste' : 'Ouvrir un poste dans Entrepôt';
      $('station-choice').hidden = false; $('station-choice').innerHTML = known.map((s) => `<button type="button" data-station="${esc(s.code)}">${esc(s.code)} · ${esc(ACTIVITY[s.activity] || 'Tri')}</button>`).join('');
      $('station-choice').addEventListener('click', (e) => { const b = e.target.closest('[data-station]'); if (b) chooseStation(b.dataset.station); });
    }
    focus();
    // Un contenant ouvert ailleurs débloque l'attente ; l'instruction n'est jamais une réservation.
    setInterval(async () => { if (stationId && !busy && current) try { const v = await call(`/stations/${stationId}`); if (!busy && JSON.stringify(v) !== JSON.stringify(current)) renderStation(v); } catch { /* le prochain scan le dira */ } }, 4000);
  }

  // ── Écran mural ─────────────────────────────────────────────────────────────────────────────────────────
  const tile = (k, v, sub = '') => `<div class="tile">${esc(k)}<b>${esc(v)}</b>${sub}</div>`;
  // Personne ne fait défiler un mural : si les contenants débordent, l'ensemble rétrécit jusqu'à tenir dans l'écran.
  function fitWall() {
    const wall = $('wall'); wall.style.zoom = 1; if (innerWidth < 900) return;
    document.querySelector('main').style.maxWidth = '';
    for (const scale of [1, .9, .8, .7, .6, .5, .42, .35]) {
      wall.style.zoom = scale;
      if (scale < 1) document.querySelector('main').style.maxWidth = 'none'; // toute la largeur de l'écran sert avant de réduire encore
      if (document.documentElement.scrollHeight <= innerHeight + 2) break;
    }
  }
  function startWall() {
    let last = 0;
    const refresh = async () => {
      try {
        const w = await call('/wall'); last = Date.now(); $('stale').hidden = true;
        const m = w.metrics;
        $('metrics').innerHTML = tile('Attendus', m.expected) + tile('Reçus attendus', m.received) + tile('Reste attendu', m.remaining) + tile('Photos à compléter', m.photos) + tile('Inconnus / excédents', m.unknown) + (w.dispatch ? tile('KomBox à fermer', w.dispatch.to_close) + tile('KomBox à quai', w.dispatch.dock) + tile('KomBox chargées', w.dispatch.loading) : '');
        $('tiles').innerHTML = w.containers.map((c) => tile(c.code, c.pieces, c.place ? `<small>${esc(c.place)}${c.full ? ' · <span class="full">PLEIN</span>' : ''}</small>` : '')).join('');
        $('alerts').innerHTML = w.alerts.map((a) => `<p${a.late ? ' class="late"' : ''}>${esc(a.text)}</p>`).join('') || '<p>Aucun blocage signalé</p>';
        fitWall();
      } catch { if (Date.now() - last > 10000) { $('stale').hidden = false; $('stale').textContent = last ? `Écran figé depuis ${new Date(last).toLocaleTimeString('fr-FR')} · données non à jour` : 'Hub injoignable'; } }
    };
    refresh(); setInterval(refresh, 3000);
    navigator.wakeLock?.request('screen').catch(() => {});
    call('/stations').then((l) => responsibleTabs(l.responsible)).catch(() => {});
  }

  // ── Entrepôt ─────────────────────────────────────────────────────────────────────────────────────────────
  const KIND = { DEFECT: 'Défaut', DISPUTE: 'Litige', DUPLICATE: 'Déjà compté', UNKNOWN: 'Inconnu', EXCESS: 'Excédent' };
  const DECISION = { REPLACEMENT_EXPECTED: 'Remplacement attendu', SUPPLIER_RETURN: 'Retour fournisseur', KEPT_ASIDE: 'Garder de côté', BACK_TO_SORT: 'Remettre au tri', RELABELLED: 'Nouvelle étiquette' };
  const CHOICES = { DEFECT: ['REPLACEMENT_EXPECTED', 'SUPPLIER_RETURN', 'KEPT_ASIDE'], DISPUTE: ['BACK_TO_SORT', 'RELABELLED', 'SUPPLIER_RETURN', 'KEPT_ASIDE'], DUPLICATE: ['BACK_TO_SORT', 'SUPPLIER_RETURN', 'KEPT_ASIDE'], UNKNOWN: ['BACK_TO_SORT', 'SUPPLIER_RETURN', 'KEPT_ASIDE'], EXCESS: ['BACK_TO_SORT', 'SUPPLIER_RETURN', 'KEPT_ASIDE'] };
  const when = (d) => (d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const reason = (id) => `<input type="text" data-reason="${esc(id)}" maxlength="500" placeholder="Motif de la décision" aria-label="Motif de la décision">`;
  let boss = null;
  function say(text, ok) { $('bossmsg').textContent = text; $('bossmsg').className = ok ? 'good' : 'bad'; }
  const link = (path, text) => `<a class="lien" href="${API}${path}" target="_blank" rel="noopener">${text}</a>`;
  const etat = (text, tone = '') => `<span class="etat ${tone}">${esc(text)}</span>`;
  const table = (heads, rows, empty) => (rows.length ? `<table><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>` : `<p class="vide">${empty}</p>`);
  function renderBoss(d) {
    boss = d;
    const settle = d.responsible === true; const working = d.stations.some((s) => s.parcel);
    $('direct').checked = d.settings.direct_box_allowed; $('ways').checked = d.settings.lanes_allowed; $('printer').checked = d.settings.printer_available;
    $('direct').disabled = $('ways').disabled = working || !settle; $('printer').disabled = !settle; $('settings-lecture').hidden = settle;
    const count = (id, n) => { $(`n-${id}`).textContent = n || ''; };
    count('reception', d.load.length); count('isolees', d.exceptions.length); count('kombox', d.boxes.length); count('departs', d.shipments.length); count('postes', d.stations.length);

    $('load').innerHTML = table(['Achat', 'Pièces traitées', 'Colis', 'État'], d.load.map((o) => `<tr><td><strong>${esc(o.ref)}</strong></td><td>${o.treated} sur ${o.expected}</td><td>${o.open ? 'Ouvert à un poste' : 'Aucun'}</td><td>${o.treated >= o.expected ? etat('Complet', 'ok') : o.open ? etat('En cours') : etat('Attend un colis', 'attente')}</td></tr>`), 'Aucun arrivage en cours. Scanner un colis au poste de tri.');
    // Un achat à la fois : la liste entière noyait les arrivages.
    const chosen = d.purchase_orders.some((p) => p.id === $('po-choisi')?.value) ? $('po-choisi').value : d.purchase_orders[0]?.id || '';
    $('sheets').innerHTML = chosen ? `<div class="ligne"><select id="po-choisi" aria-label="Achat">${d.purchase_orders.map((p) => `<option value="${esc(p.id)}" ${p.id === chosen ? 'selected' : ''}>${esc(p.ref)} · ${esc(p.market)}</option>`).join('')}</select>${link(`/purchase-orders/${esc(chosen)}/sheet`, 'Imprimer les étiquettes')}</div>
      <p class="aide">Numéro de pièce du fournisseur à rattacher à une étiquette Komerce :</p><div class="ligne"><input type="text" data-alias-supplier="${esc(chosen)}" maxlength="80" placeholder="Numéro de pièce" aria-label="Numéro de pièce du fournisseur"><input type="text" data-alias-label="${esc(chosen)}" maxlength="80" placeholder="Identité Komerce" aria-label="Identité Komerce"><button type="button" data-alias="${esc(chosen)}">Rattacher</button></div>` : '<p class="vide">Aucun achat à étiqueter.</p>';
    const free = d.stations.filter((s) => !s.parcel && s.activity === 'SORT');
    $('closed').innerHTML = table(['Colis', 'Terminé', 'Rouvrir'], d.parcels.filter((p) => p.status === 'CLOSED').slice(0, 6).map((p) => `<tr><td><strong>${esc(p.reference.slice(0, 14))}</strong><small>${esc(p.market)} · ${esc(p.po)}</small></td><td>${when(p.closed_at)}</td><td><div class="ligne">${reason(`p-${p.unit_id}`)}<select data-reopen-station="${esc(p.unit_id)}" aria-label="Poste">${free.map((s) => `<option value="${esc(s.id)}">${esc(s.code)}</option>`).join('')}</select><button type="button" data-reopen="${esc(p.unit_id)}" ${free.length ? '' : 'disabled title="Aucun poste de tri libre"'}>Rouvrir</button></div></td></tr>`), 'Aucun colis terminé.');

    $('exceptions').innerHTML = d.exceptions.map((e) => {
      const late = Date.now() - new Date(e.accepted_at) > 48 * 3600e3; const needPhoto = e.kind === 'DEFECT' && !e.photo_url; const blocked = e.kind === 'DEFECT' && (needPhoto || !e.closed);
      return `<div class="row">${e.photo_url ? `<a href="${esc(e.photo_url)}" target="_blank" rel="noopener"><img src="${esc(e.photo_url)}" alt="Photo du défaut"></a>` : ''}<div class="what"><strong>${esc([e.product, e.variant].filter(Boolean).join(' · ') || 'Produit non identifié')}</strong> ${etat(KIND[e.kind], 'attente')} ${late ? etat('Plus de 48 h', 'alerte') : ''}<small>${esc(e.piece_ref)} · ${esc(e.bin)} · ${esc(e.market)} ${esc(e.po)} · ${esc(e.station)} · depuis le ${when(e.accepted_at)}${e.defect_reason ? ` · ${esc(e.defect_reason)}` : ''}</small>${blocked ? `<small class="late">${needPhoto ? 'Photo obligatoire avant de décider.' : 'Terminer le colis avant de décider.'}</small>` : ''}</div>
        <div class="ligne">${needPhoto ? `<label class="file">Prendre la photo<input type="file" accept="image/*" capture="environment" data-photo="${esc(e.id)}"></label>` : ''}${reason(e.id)}${CHOICES[e.kind].map((c) => `<button type="button" data-resolve="${esc(e.id)}" data-choice="${c}" ${blocked ? 'disabled' : ''}>${e.kind === 'DUPLICATE' && c === 'BACK_TO_SORT' ? 'Remettre à sa place' : DECISION[c]}</button>`).join('')}</div></div>`;
    }).join('') || '<p class="vide">Aucune pièce isolée.</p>';
    $('reassign').innerHTML = d.reassignments.map((r) => `<div class="row"><div class="what"><strong>${esc(r.to.order)}</strong> (payée le ${when(r.to.paid_at)}) recevrait la pièce ${esc(r.piece)} prévue pour <strong>${esc(r.from.order)}</strong> (payée le ${when(r.from.paid_at)})<br><small>${esc(r.po)} · coût d’achat ${esc(r.consequences.purchase_cost)} · ${esc(r.consequences.destination)} · ${esc(r.consequences.transport)} · ${esc(r.consequences.documents)} · ${esc(r.consequences.customer_waiting)} attendra la pièce suivante</small></div>${reason(`r-${r.defect_id}`)}<button type="button" data-reassign="${esc(r.defect_id)}" data-result="${esc(r.result_id)}">Réaffecter la pièce</button></div>`).join('') || '<p>Aucune réaffectation à décider.</p>';

    // Une voie n'a d'intérêt que si le réglage l'autorise : sinon, elle n'encombre pas l'écran.
    $('lanes').innerHTML = `<div class="ligne"><select id="lane-relay" aria-label="Relais">${d.relays.map((r) => `<option value="${esc(r.id)}">${esc(r.market)} · ${esc(r.short_code)} · ${esc(r.name)}</option>`).join('')}</select><select id="lane-rail" aria-label="Transport"><option value="AIR_EXPRESS">Aérien</option><option value="SEA_STANDARD">Maritime</option></select><button type="button" class="principal" data-do="box">Ouvrir une KomBox</button>${d.settings.lanes_allowed ? '<button type="button" data-do="lane">Ajouter une voie</button>' : ''}</div>
      <p class="aide">Au poste de tri, scanner un carton vide étiqueté ouvre sa KomBox : rien à faire ici.</p><p>${link('/boxes/blank-sheet', 'Imprimer 24 étiquettes vierges')}</p>
      ${d.settings.lanes_allowed && d.lanes.length ? table(['Voie', 'Destination', 'Pièces', 'Action'], d.lanes.map((l) => `<tr><td><strong>${esc(l.code)}</strong></td><td>${esc([l.market, l.relay, l.rail].filter(Boolean).join(' · '))}</td><td>${l.pieces}</td><td><div class="ligne">${l.active ? `<button type="button" data-full="lane/${esc(l.id)}" data-value="${!l.full}">${l.full ? 'Rouvrir au dépôt' : 'Marquer pleine'}</button>` : ''}<button type="button" data-lane="${esc(l.id)}" data-active="${!l.active}">${l.active ? 'Fermer la voie' : 'Rouvrir la voie'}</button></div></td></tr>`), '') : ''}`;
    $('containers').innerHTML = table(['KomBox', 'Destination', 'Pièces', 'État', 'Action'], d.boxes.map((c) => `<tr><td><strong>${esc(c.code)}</strong></td><td>${esc([c.relay, c.rail].filter(Boolean).join(' · ') || 'À destiner')}</td><td>${c.pieces}</td><td>${c.full ? etat('Pleine, à fermer', 'attente') : etat('Ouverte')}</td><td><button type="button" data-full="box/${esc(c.id)}" data-value="${!c.full}">${c.full ? 'Rouvrir au dépôt' : 'Marquer pleine'}</button></td></tr>`), 'Aucune KomBox ouverte.') + (d.boxes.length ? `<p>${link('/boxes/sheet', 'Imprimer les codes des KomBox ouvertes')}</p>` : '');
    $('early').innerHTML = table(['KomBox', 'Pièces', 'Autoriser'], d.boxes.filter((b) => b.pieces && !b.full).map((b) => `<tr><td><strong>${esc(b.code)}</strong><small>${esc([b.relay, b.rail].filter(Boolean).join(' · '))}</small></td><td>${b.pieces}</td><td><div class="ligne">${reason(`b-${b.id}`)}<button type="button" data-approve="${esc(b.id)}">Autoriser la fermeture</button></div></td></tr>`), 'Aucune KomBox entamée.');

    const markets = [...new Set(d.relays.map((r) => r.market))];
    $('shipments').innerHTML = `<div class="ligne"><select id="ship-market" aria-label="Marché de l’expédition">${markets.map((m) => `<option>${esc(m)}</option>`).join('')}</select><button type="button" class="principal" data-do="shipment">Ouvrir une expédition</button></div>${table(['Expédition', 'Marché', 'KomBox chargées', 'Ouverte le'], d.shipments.map((s) => `<tr><td><strong>${esc(s.reference)}</strong></td><td>${esc(s.market)}</td><td>${s.boxes}</td><td>${when(s.created_at)}</td></tr>`), 'Aucune expédition ouverte.')}
      <p class="aide">Au poste « Départ », la première KomBox scannée ouvre l’expédition de son pays. Rien n’est obligatoire ici.</p><p>${link('/shipments/sheet', 'Imprimer les feuilles d’expédition')} ${link('/forwarders/sheet', 'Imprimer les badges des transitaires')}</p>`;

    const jobs = (s) => `<select data-activity="${esc(s.id)}" aria-label="Activité du ${esc(s.code)}" ${s.parcel || s.pending ? 'disabled' : ''}>${Object.entries(ACTIVITY).map(([k, v]) => `<option value="${k}" ${k === s.activity ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
    $('parcels').innerHTML = `<div class="ligne"><button type="button" class="principal" data-do="station">Ouvrir un nouveau poste</button>${link('/commands/sheet', 'Imprimer les codes de commande et des bacs')}</div>${table(['Poste', 'Activité', 'En ce moment', 'Libérer'], d.stations.map((s) => `<tr class="row"><td><strong>${esc(s.code)}</strong><small>${s.pieces_last_hour} pièce(s) sur la dernière heure</small></td><td>${jobs(s)}</td><td>${s.parcel ? etat(`Colis ${s.parcel.slice(0, 14)}`) : s.shipment ? etat(`Charge ${s.shipment}`) : s.pending ? etat('Travail en cours') : etat('Libre', 'ok')}${s.pending && s.activity === 'SORT' ? '<small>Pièce en main</small>' : ''}</td><td>${s.parcel || s.pending || s.shipment ? `<div class="ligne">${reason(`s-${s.id}`)}<button type="button" data-release="${esc(s.id)}">Libérer le poste</button></div>` : ''}</td></tr>`), 'Aucun poste ouvert.')}`;
  }
  async function reload() { renderBoss(await call('/supervision')); }
  async function act(path, method, body, done) {
    try { const out = await call(path, { method, body }); await reload(); say(typeof done === 'function' ? done(out) : done, true); return out; } catch (e) { say(e.message, false); return null; } // un refus ne touche pas à la saisie en cours
  }
  const field = (selector) => document.querySelector(selector)?.value || '';
  const ONGLETS = ['reception', 'isolees', 'kombox', 'departs', 'postes'];
  function montrer(key) {
    const wanted = ONGLETS.includes(key) ? key : ONGLETS[0];
    document.querySelectorAll('[data-panneau]').forEach((n) => { n.hidden = n.dataset.panneau !== wanted; });
    document.querySelectorAll('[data-onglet]').forEach((n) => n.setAttribute('aria-pressed', String(n.dataset.onglet === wanted)));
    if (location.hash.slice(1) !== wanted) history.replaceState(null, '', `#${wanted}`);
  }
  function startBoss() {
    montrer(location.hash.slice(1)); window.addEventListener('hashchange', () => montrer(location.hash.slice(1)));
    call('/stations').then((l) => responsibleTabs(l.responsible)).catch(() => {});
    reload().catch((e) => { say(e.message, false); document.querySelectorAll('#boss section, .onglets').forEach((n) => { n.hidden = true; }); });
    for (const [id, key] of [['direct', 'direct_box_allowed'], ['ways', 'lanes_allowed'], ['printer', 'printer_available']]) $(id).addEventListener('change', async (e) => { const wanted = e.target.checked; if (!await act('/settings', 'PUT', { [key]: wanted }, 'Réglage enregistré')) e.target.checked = !wanted; }); // refusé : la case revient à l'état réel
    $('boss').addEventListener('change', async (e) => {
      if (e.target.id === 'po-choisi') return renderBoss(boss);
      const job = e.target.dataset?.activity; if (job) { await act(`/stations/${job}`, 'PATCH', { activity: e.target.value }, 'Activité du poste modifiée'); return; }
      const id = e.target.dataset?.photo; if (!id || !e.target.files[0]) return;
      const body = new FormData(); body.append('photo', e.target.files[0]); await act(`/pieces/${id}/photo`, 'POST', body, 'Photo enregistrée');
    });
    $('boss').addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b || b.disabled) return; const d = b.dataset; if (d.onglet) return montrer(d.onglet); const why = (k) => field(`[data-reason="${k}"]`);
      if (d.full) return act(`/containers/${d.full}`, 'PATCH', { full: d.value === 'true' }, d.value === 'true' ? 'Contenant plein' : 'Contenant rouvert');
      if (d.lane) return act(`/containers/lane/${d.lane}`, 'PATCH', { active: d.active === 'true' }, 'Voie mise à jour');
      if (d.do === 'lane') return act('/lanes', 'POST', { relais_id: $('lane-relay').value, rail: $('lane-rail').value }, (o) => `${o.code} ouverte`);
      if (d.do === 'box') return act('/boxes', 'POST', { relais_id: $('lane-relay').value, rail: $('lane-rail').value }, (o) => `${o.code} ouverte · imprimer son code`);
      if (d.do === 'shipment') return act('/shipments', 'POST', { market: $('ship-market').value }, (o) => `${o.reference} ouverte · imprimer sa feuille`);
      if (d.approve) return act(`/boxes/${d.approve}/approve-close`, 'POST', { reason: why(`b-${d.approve}`) }, (o) => `Fermeture autorisée · ${o.code}`);
      if (d.do === 'station') return act('/stations', 'POST', {}, (o) => `${o.code} ouvert`);
      if (d.resolve) return act(`/pieces/${d.resolve}/resolve`, 'POST', { resolution: d.choice, reason: why(d.resolve) }, (o) => `${DECISION[d.choice]} enregistré${o.replacement_alias ? ` · nouvelle identité ${o.replacement_alias}` : ''}`);
      if (d.reassign) return act(`/pieces/${d.reassign}/reassign`, 'POST', { result_id: d.result, reason: why(`r-${d.reassign}`) }, (o) => `Pièce réaffectée · poser l’étiquette ${o.new_label_alias} et la déplacer en ${o.lane} · ${o.waiting_order} attend la suivante`);
      if (d.release) return act(`/stations/${d.release}/release`, 'POST', { reason: why(`s-${d.release}`) }, 'Poste libéré');
      if (d.reopen) return act(`/parcels/${d.reopen}/reopen`, 'POST', { station_id: field(`[data-reopen-station="${d.reopen}"]`), reason: why(`p-${d.reopen}`) }, 'Colis réouvert');
      if (d.alias) return act(`/purchase-orders/${d.alias}/unit-aliases`, 'POST', { supplier_code: field(`[data-alias-supplier="${d.alias}"]`), label_code: field(`[data-alias-label="${d.alias}"]`) }, 'Numéro de pièce rattaché');
      return null;
    });
    // Rafraîchi sauf pendant une saisie.
    setInterval(() => { if (boss && !['INPUT', 'SELECT'].includes(document.activeElement?.tagName) && ![...document.querySelectorAll('#boss input[type=text]')].some((i) => i.value)) reload().catch(() => {}); }, 6000);
  }

  menu().catch(() => {});
  if (VIEW === 'wall') startWall(); else if (VIEW === 'boss') startBoss(); else startAgent().catch((e) => { $('instruction').textContent = 'Poste indisponible'; $('detail').textContent = e.message; });
}());
