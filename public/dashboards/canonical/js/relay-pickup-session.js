/**
 * @komerce-arch
 * @role          relay-pickup-session-ui
 * @domain        logistics
 * @layer         ui-workspace
 * @criticality   high
 * @inputs        agent_relais_session, client_credential_qr_or_code, scanned_article_codes
 * @outputs       pickup_session_open_scan_confirm_cancel_requests
 * @depends       routes/pickup-secret.js
 * @used-by       public/dashboards/canonical/js/operations-workspace.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      V35 R3 un QR client ou un code ouvre une session par client et relais; scan article par article; confirmation globale unique; aucun montant, aucune identité client; un scan refusé ne ferme jamais la session
 * @impact-areas  logistics, relais
 * @version       2026-11
 */
'use strict';

(function initRelayPickupSession(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomerceRelayPickupSession = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createRelayPickupSession() {
  const API = '/api/pickup/client-session';
  const GREEN_MS = 3500; // retour vert : environ 3,5 s
  const RED_MS = 6000;   // retour rouge : environ 6 s
  const MESSAGES = Object.freeze({
    PICKUP_SESSION_UNKNOWN: 'Justificatif inconnu pour ce relais.',
    PICKUP_SESSION_CREDENTIAL_INVALID: 'Justificatif illisible : scannez le QR ou saisissez le code complet.',
    PICKUP_SESSION_ALREADY_USED: 'Justificatif déjà utilisé : le client doit en obtenir un nouveau.',
    PICKUP_SESSION_NOT_ACTIVE: 'Justificatif non actif : le client doit en obtenir un nouveau.',
    PICKUP_SESSION_EXPIRED: 'Justificatif expiré : le client doit en obtenir un nouveau.',
    PICKUP_SESSION_NO_ELIGIBLE_ORDER: 'Aucun article à remettre à ce client dans ce relais.',
    PICKUP_SESSION_AGENT_LOCKED: 'Ouvertures bloquées temporairement pour cet agent.',
    PICKUP_SESSION_ITEM_INVALID: 'Code article illisible.',
    PICKUP_SESSION_ITEM_OUT_OF_SCOPE: 'Cet article n’est pas à remettre à ce client dans ce relais.',
    PICKUP_SESSION_ITEM_DUPLICATE: 'Article déjà scanné dans cette session.',
    PICKUP_SESSION_NOT_OPEN: 'La session n’est plus ouverte.',
    PICKUP_SESSION_EMPTY: 'Scannez au moins un article avant de confirmer.',
    PICKUP_V2_RECEIPT_COVERAGE_INVALID: 'Réception unitaire incohérente : contrôler le dossier.',
    PICKUP_V2_EXACT_UNIT_REQUIRED: 'Identifier chaque unité dans la session client.',
    PICKUP_V2_COLLECTION_PROOF_REQUIRED: 'Preuve unitaire de remise incomplète.',
  });
  const messageFor = (error) => MESSAGES[error && error.code] || (error && error.message) || 'Action refusée.';

  function el(doc, tag, className, content) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (content != null) node.textContent = content;
    return node;
  }

  // ctx : { document, jsonRequest(fetch,url,opts), fetch, setTimeout?, onDone?() }
  function mount(host, ctx) {
    const doc = ctx.document || host.ownerDocument;
    const timers = ctx.timers || { set: (fn, ms) => setTimeout(fn, ms), clear: id => clearTimeout(id) };
    const request = (suffix, body) => ctx.jsonRequest(ctx.fetch, API + suffix, { method: 'POST', body: body || {} });
    let session = null; // { id, orders, scanned }
    let feedbackTimer = null;
    let opening=false, finishing=false, pendingScans=0;
    let scanChain=Promise.resolve();

    const section = el(doc, 'section', 'kmc-relay-pickup-session');
    section.setAttribute('data-relay-pickup-session', '');
    section.setAttribute('aria-label', 'Session de retrait client');
    const title = el(doc, 'h3', 'kmc-relay-pickup-title', 'Session de retrait client');
    const feedback = el(doc, 'div', 'kmc-relay-pickup-feedback');
    feedback.setAttribute('data-pickup-feedback', '');
    feedback.setAttribute('role', 'status');
    feedback.setAttribute('aria-live', 'polite');
    section.append(title, feedback);

    function say(message, tone) {
      if (feedbackTimer != null) timers.clear(feedbackTimer);
      feedback.textContent = message || '';
      feedback.setAttribute('data-tone', message ? tone : 'idle');
      feedback.className = 'kmc-relay-pickup-feedback' + (message ? ' is-' + tone : '');
      feedbackTimer = null;
      if (!message) return;
      feedbackTimer = timers.set(() => { feedback.textContent = ''; feedback.setAttribute('data-tone', 'idle'); feedback.className = 'kmc-relay-pickup-feedback'; }, tone === 'critical' ? RED_MS : GREEN_MS);
    }

    // ── Étape 1 : justificatif client (QR lu par le lecteur ou code saisi) ──
    const openZone = el(doc, 'div', 'kmc-relay-pickup-open');
    openZone.setAttribute('data-pickup-open-zone', '');
    const credential = doc.createElement('input');
    credential.type = 'password';
    credential.autocomplete = 'off';
    credential.spellcheck = false;
    credential.maxLength = 64;
    credential.placeholder = 'QR client ou code de retrait';
    credential.setAttribute('aria-label', 'QR ou code de retrait du client');
    credential.setAttribute('data-pickup-credential', '');
    const openButton = el(doc, 'button', 'kmc-workspace-action', 'Ouvrir la session');
    openButton.type = 'button';
    openButton.setAttribute('data-workspace-action', 'open-pickup-session');
    openZone.append(credential, openButton);

    // ── Étape 2 : session ouverte (compteurs par commande, scan article, confirmation, annulation) ──
    const sessionZone = el(doc, 'div', 'kmc-relay-pickup-active');
    sessionZone.setAttribute('data-pickup-active-zone', '');
    sessionZone.hidden = true;
    const authorization=el(doc,'strong','kmc-relay-pickup-authorization','Retrait autorisé');
    authorization.setAttribute('data-pickup-authorized','');
    const counter = el(doc, 'strong', 'kmc-relay-pickup-counter', '0 article scanné');
    counter.setAttribute('data-pickup-counter', '');
    const orderList = el(doc, 'ul', 'kmc-relay-pickup-orders');
    orderList.setAttribute('data-pickup-orders', '');
    const scanInput = doc.createElement('input');
    scanInput.type = 'text';
    scanInput.autocomplete = 'off';
    scanInput.spellcheck = false;
    scanInput.maxLength = 128;
    scanInput.placeholder = 'Scanner un article';
    scanInput.setAttribute('aria-label', 'Scanner un article du client');
    scanInput.setAttribute('data-pickup-scan', '');
    const refocus = el(doc, 'button', 'kmc-relay-pickup-refocus', 'Reprendre le lecteur');
    refocus.type = 'button';
    refocus.hidden = true;
    refocus.setAttribute('data-pickup-refocus', '');
    const confirmButton = el(doc, 'button', 'kmc-workspace-action', 'Confirmer la remise');
    confirmButton.type = 'button';
    confirmButton.setAttribute('data-workspace-action', 'confirm-pickup-session');
    const cancelButton = el(doc, 'button', 'kmc-relay-pickup-cancel', 'Annuler la session');
    cancelButton.type = 'button';
    cancelButton.setAttribute('data-workspace-action', 'cancel-pickup-session');
    const scanRow = el(doc, 'div', 'kmc-relay-pickup-scanrow');
    scanRow.append(scanInput, refocus);
    const actions = el(doc, 'div', 'kmc-relay-pickup-actions');
    actions.append(confirmButton, cancelButton);
    const remaining=el(doc,'p','kmc-workspace-muted','');
    remaining.setAttribute('data-pickup-remaining','');
    sessionZone.append(authorization,counter,remaining,orderList,scanRow,actions);
    section.append(openZone, sessionZone);
    host.appendChild(section);

    // Le lecteur tape dans le champ actif : le focus doit rester récupérable (clic dans la zone, bouton dédié).
    function focusReader() { if (session) scanInput.focus(); }
    scanInput.addEventListener('blur', () => { if (session) refocus.hidden = false; });
    scanInput.addEventListener('focus', () => { refocus.hidden = true; });
    refocus.addEventListener('click', focusReader);
    sessionZone.addEventListener('click', event => {
      const tag = event.target && event.target.tagName;
      if (tag !== 'BUTTON' && tag !== 'INPUT') focusReader();
    });

    function render() {
      const open = Boolean(session);
      openZone.hidden = open;
      sessionZone.hidden = !open;
      openButton.disabled=opening;
      credential.disabled=opening;
      scanInput.disabled=finishing;
      cancelButton.disabled=finishing||pendingScans>0;
      if (!open) return;
      const scanned = session.orders.reduce((n, o) => n + Number(o.scanned || 0), 0);
      const total = session.orders.reduce((n, o) => n + Number(o.available || 0), 0);
      counter.textContent = scanned + ' / ' + total + ' article(s) scanné(s)';
      orderList.replaceChildren(...session.orders.map(o => {
        const li = el(doc, 'li', 'kmc-relay-pickup-order', String(o.reference) + ' · ' + Number(o.scanned || 0) + ' / ' + Number(o.available || 0));
        li.setAttribute('data-pickup-order', String(o.reference));
        if(o.reference_version===2 && Array.isArray(o.article_references)) {
          const detail=el(doc,'ul','kmc-relay-pickup-orders');
          for(const unit of o.article_references) {
            const row=el(doc,'li','',unit.article_reference+(unit.selected?' · attesté':''));
            if(unit.local_unit&&!unit.selected) {
              const attest=el(doc,'button','kmc-workspace-action is-secondary','Attester la remise de cette unité locale');
              attest.type='button';attest.disabled=finishing||pendingScans>0;
              attest.addEventListener('click',()=>queueScan('ARTICLE:'+unit.article_reference));row.appendChild(attest);
            }
            detail.appendChild(row);
          }
          li.appendChild(detail);
        }
        return li;
      }));
      remaining.textContent=pendingScans?'Contrôle des scans en cours…':scanned<total?
        (total-scanned)+' article(s) disponible(s) non scanné(s) · seule la remise scannée sera confirmée.':
        'Tous les articles disponibles sont scannés.';
      confirmButton.disabled=scanned<1||pendingScans>0||finishing;
      sessionZone.setAttribute('aria-busy',String(pendingScans>0||finishing));
    }

    function close(message, tone) {
      session = null;
      credential.value = '';
      scanInput.value = '';
      render();
      say(message, tone);
      if (ctx.onDone) ctx.onDone();
    }

    async function open() {
      if(opening||session||finishing)return;
      const value = String(credential.value || '').trim();
      if (!value) { say('Scannez le QR du client ou saisissez son code.', 'critical'); return; }
      opening=true;render();
      try {
        const out = await request('/open', { credential: value });
        session = { id: out.sessionId, orders: out.orders || [] };
        credential.value = '';
        render();
        say('Session ouverte : scannez chaque article remis.', 'success');
        focusReader();
      } catch (error) {
        credential.value = '';
        say(messageFor(error), 'critical');
      } finally { opening=false;render();if(!session)credential.focus(); }
    }

    function scan() {
      const code=String(scanInput.value||'').trim();
      scanInput.value='';
      return queueScan(code);
    }

    function queueScan(code) {
      if(!session||!code||finishing){focusReader();return;}
      const current=session;
      pendingScans++;render();
      scanChain=scanChain.then(async()=>{
        if(session!==current)return;
        try{
          const out=await request('/'+encodeURIComponent(current.id)+'/scan',{code});
          if(session!==current)return;
          current.orders=out.orders||current.orders;
          say('Article accepté.','success');
        }catch(error){
          if(session===current)say(messageFor(error),'critical');
        }
      }).finally(()=>{
        pendingScans--;render();focusReader();
      });
      return scanChain;
    }

    async function confirm() {
      if(!session||finishing||pendingScans||confirmButton.disabled)return;
      finishing=true;render();
      try {
        const out = await request('/' + encodeURIComponent(session.id) + '/confirm');
        const count = (out.orders || []).reduce((n, o) => n + Number(o.units || 0), 0);
        close('Remise confirmée · ' + count + ' article' + (count > 1 ? 's' : '') + (out.needs_new_credential ? ' · le client obtiendra un nouveau justificatif pour le reste' : ''), 'success');
      } catch (error) {
        say(messageFor(error), 'critical');
      } finally { finishing=false;render();if(session)focusReader();else credential.focus(); }
    }

    async function cancel() {
      if(!session||finishing||pendingScans)return;
      finishing=true;render();
      try {
        await request('/' + encodeURIComponent(session.id) + '/cancel');
        close('Session annulée : aucune remise enregistrée.', 'success');
      } catch (error) {
        say(messageFor(error), 'critical');
      } finally { finishing=false;render();if(session)focusReader();else credential.focus(); }
    }

    openButton.addEventListener('click', () => { open(); });
    credential.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); open(); } });
    scanInput.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); scan(); } });
    confirmButton.addEventListener('click', () => { confirm(); });
    cancelButton.addEventListener('click', () => { cancel(); });
    render();
    return { section, say, isOpen: () => Boolean(session), GREEN_MS, RED_MS };
  }

  return { mount, GREEN_MS, RED_MS, messageFor };
});
