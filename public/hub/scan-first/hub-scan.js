/**
 * @komerce-arch-lite
 * @role          hub-scan-first-surfaces
 * @domain        logistics
 * @layer         ui
 * @owner         backend-core
 * @purpose       Trois surfaces de la maquette V6 raccordées au réel : poste agent à la douchette, Kanban géant passif, supervision du responsable Hub. Aucun état métier ici : l'écran affiche ce que le serveur renvoie.
 * @impact-areas  hub, dashboard
 * @version       2026-12
 */
'use strict';
(function hubScanFirst() {
  const API = '/api/hub-station';
  const $ = (id) => document.getElementById(id);
  const VIEW = { '/admin/hub-mural': 'wall', '/admin/hub-responsable': 'boss' }[location.pathname] || 'agent';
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

  const responsibleTabs = (yes) => ['boss', 'office'].forEach((t) => { document.querySelector(`[data-tab=${t}]`).hidden = !yes; });
  document.body.dataset.view = VIEW;
  $(VIEW).hidden = false;
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('selected', a.dataset.tab === VIEW));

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
    showPhotos(b ? [] : p?.image_urls || []);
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
  let ticketFor = null;
  async function boxTicket(view) {
    if (!view.print?.box_id) { ticketFor = null; return; }
    if (ticketFor === view.print.box_id) return; ticketFor = view.print.box_id;
    const l = await call(`/boxes/${view.print.box_id}/label`);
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
    } catch { $('detail').textContent = 'Caméra absente · scanner BAC ROUGE, le responsable complétera la photo'; }
  }
  async function capture() {
    const video = $('camera');
    if (!stream || !video.videoWidth) return feedback('Caméra absente · photo à compléter par le responsable', 'warn');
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
        boxTicket(out.view).catch(() => feedback('Impression impossible · appeler le responsable', 'bad'));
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
      $('instruction').textContent = known.length ? 'Choisir le poste' : 'Aucun poste'; $('detail').textContent = known.length ? 'Scanner ou toucher le poste' : 'Le responsable doit ouvrir un poste';
      $('station-choice').hidden = false; $('station-choice').innerHTML = known.map((s) => `<button type="button" data-station="${esc(s.code)}">${esc(s.code)} · ${esc(ACTIVITY[s.activity] || 'Tri')}</button>`).join('');
      $('station-choice').addEventListener('click', (e) => { const b = e.target.closest('[data-station]'); if (b) chooseStation(b.dataset.station); });
    }
    focus();
    // Un contenant ouvert ailleurs débloque l'attente ; l'instruction n'est jamais une réservation.
    setInterval(async () => { if (stationId && !busy && current) try { const v = await call(`/stations/${stationId}`); if (!busy && JSON.stringify(v) !== JSON.stringify(current)) renderStation(v); } catch { /* le prochain scan le dira */ } }, 4000);
  }

  // ── Kanban géant ─────────────────────────────────────────────────────────────────────────────────────────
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
        $('alerts').textContent = w.alerts.map((a) => (a.late ? '⚠ ' : '') + a.text).join(' | ') || 'Aucun blocage signalé';
        fitWall();
      } catch { if (Date.now() - last > 10000) { $('stale').hidden = false; $('stale').textContent = last ? `Écran figé depuis ${new Date(last).toLocaleTimeString('fr-FR')} · données non à jour` : 'Hub injoignable'; } }
    };
    refresh(); setInterval(refresh, 3000);
    navigator.wakeLock?.request('screen').catch(() => {});
    call('/stations').then((l) => responsibleTabs(l.responsible)).catch(() => {});
  }

  // ── Responsable Hub ──────────────────────────────────────────────────────────────────────────────────────
  const KIND = { DEFECT: 'Défaut', DISPUTE: 'Litige', DUPLICATE: 'Déjà compté', UNKNOWN: 'Inconnu', EXCESS: 'Excédent' };
  const DECISION = { REPLACEMENT_EXPECTED: 'Remplacement attendu', SUPPLIER_RETURN: 'Retour fournisseur', KEPT_ASIDE: 'Garder de côté', BACK_TO_SORT: 'Remettre au tri', RELABELLED: 'Nouvelle étiquette' };
  const CHOICES = { DEFECT: ['REPLACEMENT_EXPECTED', 'SUPPLIER_RETURN', 'KEPT_ASIDE'], DISPUTE: ['BACK_TO_SORT', 'RELABELLED', 'SUPPLIER_RETURN', 'KEPT_ASIDE'], DUPLICATE: ['BACK_TO_SORT', 'SUPPLIER_RETURN', 'KEPT_ASIDE'], UNKNOWN: ['BACK_TO_SORT', 'SUPPLIER_RETURN', 'KEPT_ASIDE'], EXCESS: ['BACK_TO_SORT', 'SUPPLIER_RETURN', 'KEPT_ASIDE'] };
  const when = (d) => (d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const reason = (id) => `<input type="text" data-reason="${esc(id)}" maxlength="500" placeholder="Motif de la décision" aria-label="Motif de la décision">`;
  let boss = null;
  function say(text, ok) { $('bossmsg').textContent = text; $('bossmsg').className = ok ? 'good' : 'bad'; }
  function renderBoss(d) {
    boss = d;
    $('direct').checked = d.settings.direct_box_allowed; $('ways').checked = d.settings.lanes_allowed; $('printer').checked = d.settings.printer_available;
    const working = d.stations.some((s) => s.parcel); $('direct').disabled = $('ways').disabled = working;
    const button = (c) => `<button type="button" class="${c.full ? 'on' : ''}" data-full="${c.kind.toLowerCase()}/${esc(c.id)}" data-value="${!c.full}">${esc(c.code)} · ${esc([c.relay, c.rail].filter(Boolean).join(' · ') || 'à destiner')} · ${c.pieces} pièce(s) · ${c.full ? 'PLEIN' : 'OUVERT'}</button>`;
    $('containers').innerHTML = '<h3>Contenants (toucher pour ouvrir ou marquer plein)</h3>' + ([...d.boxes, ...d.lanes.filter((l) => l.active)].map(button).join('') || '<p>Aucun contenant. Ouvrir une KomBox ci-dessous.</p>');
    $('lanes').innerHTML = `<h3>Voies</h3>${d.lanes.map((l) => `<button type="button" data-lane="${esc(l.id)}" data-active="${!l.active}">${l.active ? 'Fermer' : 'Rouvrir'} ${esc(l.code)} · ${esc(l.market)} ${esc(l.relay)}</button>`).join('')}
      <div class="row"><select id="lane-relay" aria-label="Relais de la voie">${d.relays.map((r) => `<option value="${esc(r.id)}">${esc(r.market)} · ${esc(r.short_code)} · ${esc(r.name)}</option>`).join('')}</select>
      <select id="lane-rail" aria-label="Rail de transport"><option value="AIR_EXPRESS">Aérien</option><option value="SEA_STANDARD">Maritime</option></select><button type="button" data-do="lane">Ajouter une voie</button><button type="button" data-do="box">Ouvrir une KomBox</button> <a href="${API}/boxes/sheet" target="_blank" rel="noopener">Codes des KomBox ouvertes</a></div>`;
    $('exceptions').innerHTML = d.exceptions.map((e) => {
      const late = Date.now() - new Date(e.accepted_at) > 48 * 3600e3; const needPhoto = e.kind === 'DEFECT' && !e.photo_url; const blocked = e.kind === 'DEFECT' && (needPhoto || !e.closed);
      return `<div class="row">${e.photo_url ? `<a href="${esc(e.photo_url)}" target="_blank" rel="noopener"><img src="${esc(e.photo_url)}" alt="Photo du défaut"></a>` : ''}<div class="what"><strong>${esc(e.piece_ref)} · ${KIND[e.kind]}</strong> · ${esc(e.bin)}<br>${esc([e.product, e.variant].filter(Boolean).join(' · ') || 'Produit non identifié')}<br><small class="${late ? 'late' : ''}">${esc(e.market)} ${esc(e.po)} · ${esc(e.station)} · ${when(e.accepted_at)}${e.defect_reason ? ` · ${esc(e.defect_reason)}` : ''}${needPhoto ? ' · PHOTO À COMPLÉTER' : ''}${e.kind === 'DEFECT' && !e.closed ? ' · colis encore ouvert' : ''}</small></div>
        ${needPhoto ? `<label class="file">Prendre la photo<input type="file" accept="image/*" capture="environment" data-photo="${esc(e.id)}"></label>` : ''}${reason(e.id)}${CHOICES[e.kind].map((c) => `<button type="button" data-resolve="${esc(e.id)}" data-choice="${c}" ${blocked ? 'disabled' : ''}>${e.kind === 'DUPLICATE' && c === 'BACK_TO_SORT' ? 'Remettre à sa place' : DECISION[c]}</button>`).join('')}</div>`;
    }).join('') || '<p>Aucune exception ouverte.</p>';
    $('reassign').innerHTML = d.reassignments.map((r) => `<div class="row"><div class="what"><strong>${esc(r.to.order)}</strong> (payée le ${when(r.to.paid_at)}) recevrait la pièce ${esc(r.piece)} prévue pour <strong>${esc(r.from.order)}</strong> (payée le ${when(r.from.paid_at)})<br><small>${esc(r.po)} · coût d’achat ${esc(r.consequences.purchase_cost)} · ${esc(r.consequences.destination)} · ${esc(r.consequences.transport)} · ${esc(r.consequences.documents)} · ${esc(r.consequences.customer_waiting)} attendra la pièce suivante</small></div>${reason(`r-${r.defect_id}`)}<button type="button" data-reassign="${esc(r.defect_id)}" data-result="${esc(r.result_id)}">Réaffecter la pièce</button></div>`).join('') || '<p>Aucune réaffectation à décider.</p>';
    const free = d.stations.filter((s) => !s.parcel && s.activity === 'SORT');
    const jobs = (s) => `<select data-activity="${esc(s.id)}" aria-label="Activité du ${esc(s.code)}" ${s.parcel || s.pending ? 'disabled' : ''}>${Object.entries(ACTIVITY).map(([k, v]) => `<option value="${k}" ${k === s.activity ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
    const markets = [...new Set(d.relays.map((r) => r.market))];
    $('shipments').innerHTML = `${d.shipments.map((s) => `<div class="row"><div class="what"><strong>${esc(s.reference)}</strong> · ${esc(s.market)} · ${s.boxes} KomBox chargée(s)</div></div>`).join('') || '<p>Aucune expédition ouverte.</p>'}
      <div class="row"><select id="ship-market" aria-label="Marché de l’expédition">${markets.map((m) => `<option>${esc(m)}</option>`).join('')}</select><button type="button" data-do="shipment">Ouvrir une expédition</button></div>
      <p><a href="${API}/shipments/sheet" target="_blank" rel="noopener">Feuilles d’expédition</a> · <a href="${API}/forwarders/sheet" target="_blank" rel="noopener">Badges des transitaires</a></p>
      <h3>Fermer une KomBox avant qu’elle soit complète</h3>${d.boxes.filter((b) => b.pieces && !b.full).map((b) => `<div class="row"><div class="what">${esc(b.code)} · ${esc([b.relay, b.rail].filter(Boolean).join(' · '))} · ${b.pieces} pièce(s)</div>${reason(`b-${b.id}`)}<button type="button" data-approve="${esc(b.id)}">Autoriser la fermeture</button></div>`).join('') || '<p>Aucune KomBox entamée.</p>'}`;
    $('parcels').innerHTML = `${d.stations.map((s) => `<div class="row"><div class="what"><strong>${esc(s.code)}</strong> · ${s.activity !== 'SORT' ? (s.shipment ? `charge ${esc(s.shipment)}` : 'libre') : s.parcel ? `colis ${esc(s.parcel.slice(0, 14))}` : 'libre'}${s.pending ? (s.activity === 'SORT' ? ' · pièce en main' : ' · travail en cours') : ''}<br><small>${s.pieces_last_hour} pièce(s) sur la dernière heure · dernier scan ${when(s.last_scan_at) || 'aucun'}</small></div>${jobs(s)}${s.parcel || s.pending || s.shipment ? `${reason(`s-${s.id}`)}<button type="button" data-release="${esc(s.id)}">Libérer le poste</button>` : ''}</div>`).join('')}
      <div class="row"><button type="button" data-do="station">Ouvrir un nouveau poste</button></div>
      ${d.parcels.filter((p) => p.status === 'CLOSED').slice(0, 10).map((p) => `<div class="row"><div class="what">Colis ${esc(p.reference.slice(0, 14))} · ${esc(p.market)} ${esc(p.po)} · terminé ${when(p.closed_at)}</div>${reason(`p-${p.unit_id}`)}<select data-reopen-station="${esc(p.unit_id)}" aria-label="Poste">${free.map((s) => `<option value="${esc(s.id)}">${esc(s.code)}</option>`).join('')}</select><button type="button" data-reopen="${esc(p.unit_id)}" ${free.length ? '' : 'disabled'}>Réouvrir colis terminé</button></div>`).join('')}`;
    $('load').innerHTML = d.load.map((o) => `<div class="row"><div class="what"><strong>${esc(o.ref)}</strong> · ${o.treated} / ${o.expected} attendus traités</div><small>${o.open ? 'colis ouvert' : 'en attente de colis'}</small></div>`).join('') || '<p>Aucune PO en cours de réception.</p>';
    $('sheets').innerHTML = `<p><a href="${API}/commands/sheet" target="_blank" rel="noopener">Codes de commande, bacs et voies</a></p>${d.purchase_orders.map((p) => `<div class="row"><div class="what"><strong>${esc(p.market)}-${esc(p.ref)}</strong> · <a href="${API}/purchase-orders/${esc(p.id)}/sheet" target="_blank" rel="noopener">Planche d’étiquettes et lignes du bon</a></div><input type="text" data-alias-supplier="${esc(p.id)}" placeholder="Scanner le n° de pièce fournisseur" aria-label="Numéro de pièce fournisseur"><input type="text" data-alias-label="${esc(p.id)}" placeholder="Scanner l’étiquette KOMERCE" aria-label="Étiquette KOMERCE"><button type="button" data-alias="${esc(p.id)}">Rattacher la pièce</button></div>`).join('')}`;
  }
  async function reload() { renderBoss(await call('/supervision')); }
  async function act(path, method, body, done) {
    try { const out = await call(path, { method, body }); await reload(); say(typeof done === 'function' ? done(out) : done, true); return out; } catch (e) { say(e.message, false); return null; } // un refus ne touche pas à la saisie en cours
  }
  const field = (selector) => document.querySelector(selector)?.value || '';
  function startBoss() {
    responsibleTabs(true);
    reload().catch((e) => { say(e.message, false); document.querySelectorAll('#boss section').forEach((s) => { s.hidden = true; }); });
    for (const [id, key] of [['direct', 'direct_box_allowed'], ['ways', 'lanes_allowed'], ['printer', 'printer_available']]) $(id).addEventListener('change', async (e) => { const wanted = e.target.checked; if (!await act('/settings', 'PUT', { [key]: wanted }, 'Réglage enregistré')) e.target.checked = !wanted; }); // refusé : la case revient à l'état réel
    $('boss').addEventListener('change', async (e) => {
      const job = e.target.dataset?.activity; if (job) { await act(`/stations/${job}`, 'PATCH', { activity: e.target.value }, 'Activité du poste modifiée'); return; }
      const id = e.target.dataset?.photo; if (!id || !e.target.files[0]) return;
      const body = new FormData(); body.append('photo', e.target.files[0]); await act(`/pieces/${id}/photo`, 'POST', body, 'Photo enregistrée');
    });
    $('boss').addEventListener('click', async (e) => {
      const b = e.target.closest('button'); if (!b || b.disabled) return; const d = b.dataset; const why = (k) => field(`[data-reason="${k}"]`);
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

  if (VIEW === 'wall') startWall(); else if (VIEW === 'boss') startBoss(); else startAgent().catch((e) => { $('instruction').textContent = 'Poste indisponible'; $('detail').textContent = e.message; });
}());
