/**
 * @komerce-arch
 * @role          relay-spaces-ui
 * @domain        logistics
 * @layer         ui-workspace
 * @criticality   medium
 * @inputs        relay_shipments_projection, kombox_scan_reading, relay_scoped_search_text
 * @outputs       relay_box_expectation_reading, relay_pending_remnant_read_only, relay_history_read_only
 * @depends       routes/admin-operations-workspace.js
 * @used-by       public/dashboards/canonical/js/operations-workspace.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      V35 R2 le scan d'une KOMBOX est une lecture : contenu attendu et repère avant tout scan article; En attente et Historique sont en lecture seule; la recherche ne porte que sur les données déjà limitées au relais de l'agent
 * @impact-areas  logistics, relais
 * @version       2026-11
 */
'use strict';

(function initRelaySpaces(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomerceRelaySpaces = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createRelaySpaces() {
  const SPACES = Object.freeze([
    { key: 'shipments', label: 'Réception & tri' },
    { key: 'receive', label: 'Réception locale' },
    { key: 'cash', label: 'Encaisser' },
    { key: 'collect', label: 'À remettre' },
    { key: 'pending', label: 'En attente' },
    { key: 'history', label: 'Historique' },
  ]);
  const SEARCHABLE = '[data-relay-shipment],[data-relay-pending-row],[data-relay-history-row],#relay-execution-collect tbody tr,#relay-execution-cash tbody tr';
  const BOX_ERRORS = Object.freeze({
    RELAY_BOX_NOT_FOUND: 'KOMBOX introuvable pour ce relais.',
    RELAY_BOX_NOT_IN_SHIPMENT: 'Cette KOMBOX n’est dans aucune expédition.',
    HUB_LABEL_RELAY_SCOPE_REQUIRED: 'Votre compte n’est rattaché à aucun relais.',
  });

  function el(doc, tag, className, content) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (content != null) node.textContent = content;
    return node;
  }

  // Reliquat = articles expédiés ou attendus dont une part reste à livrer au relais (lecture seule, aucune action).
  function pendingRows(shipmentsData) {
    const rows = [];
    for (const shipment of (shipmentsData && shipmentsData.shipments) || []) {
      for (const box of shipment.boxes || []) {
        for (const order of box.orders || []) {
          for (const item of order.items || []) {
            const remaining = Number(item.missing);
            if (Number.isFinite(remaining) && remaining > 0) {
              rows.push({ shipment: shipment.reference, box: box.reference, order: order.reference, product: item.product, remaining });
            }
          }
        }
      }
    }
    return rows;
  }

  function renderPending(slot, doc, shipmentsData, error) {
    slot.setAttribute('data-relay-pending', '');
    if (!shipmentsData) { slot.appendChild(el(doc, 'p', 'kmc-workspace-empty', error || 'Reliquats indisponibles.')); return 0; }
    const rows = pendingRows(shipmentsData);
    slot.appendChild(el(doc, 'p', 'kmc-workspace-muted', 'Lecture seule : articles encore attendus au relais. Aucune action n’est possible ici.'));
    if (!rows.length) { slot.appendChild(el(doc, 'p', 'kmc-workspace-empty', 'Aucun reliquat en attente.')); return 0; }
    const table = el(doc, 'table', 'kmc-workspace-table');
    const head = doc.createElement('thead');
    const headRow = doc.createElement('tr');
    ['Expédition', 'COMBOX', 'Commande', 'Article', 'Reste à livrer'].forEach(h => headRow.appendChild(el(doc, 'th', '', h)));
    head.appendChild(headRow);
    const body = doc.createElement('tbody');
    rows.forEach(r => {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-relay-pending-row', r.order);
      [r.shipment, r.box, r.order, r.product, String(r.remaining)].forEach(v => tr.appendChild(el(doc, 'td', '', v)));
      body.appendChild(tr);
    });
    table.append(head, body);
    const wrap = el(doc, 'div', 'kmc-workspace-table-wrap');
    wrap.appendChild(table);
    slot.appendChild(wrap);
    return rows.length;
  }

  // Historique : expéditions déjà réceptionnées ou sans réception à faire (lecture seule) + accès aux remises passées.
  function renderHistory(slot, doc, shipmentsData, marketCode) {
    slot.setAttribute('data-relay-history', '');
    const done = ((shipmentsData && shipmentsData.shipments) || []).filter(s => s.stage === 'relay_received' || s.receivable === false);
    const link = el(doc, 'a', 'kmc-relay-v4-button', 'Voir les remises passées');
    link.href = '/admin/relais-live?view=orders&list=collected&market=' + encodeURIComponent(marketCode || '');
    link.setAttribute('data-relay-history-collected', '');
    slot.appendChild(link);
    if (!done.length) { slot.appendChild(el(doc, 'p', 'kmc-workspace-empty', 'Aucune expédition réceptionnée.')); return; }
    done.forEach(s => {
      const row = el(doc, 'div', 'kmc-relay-history-row');
      row.setAttribute('data-relay-history-row', s.reference);
      row.append(el(doc, 'strong', '', s.reference), el(doc, 'span', 'kmc-relay-history-status', s.stage === 'relay_received' ? 'Réception attestée' : 'Aucune réception en attente'),
        el(doc, 'span', 'kmc-workspace-muted', (s.boxes || []).length + ' COMBOX'));
      slot.appendChild(row);
    });
  }

  function knownQuantity(value) {
    return value!=null&&value!==''&&Number.isSafeInteger(Number(value))&&Number(value)>=0?Number(value):null;
  }
  function boxExpectationSummary(items) {
    const expected=items.map(i=>knownQuantity(i.expected_in_box));
    const received=items.map(i=>i.attested===true?knownQuantity(i.received):null);
    const sumKnown=values=>values.some(v=>v===null)?null:values.reduce((sum,v)=>sum+v,0);
    const pending=expected.filter((_,index)=>items[index].attested===false);
    const missing=expected.map((n,index)=>items[index].attested===true?
      (n===null||received[index]===null?null:Math.max(0,n-received[index])):0);
    return {expected:sumKnown(expected),received:sumKnown(received),
      pending:items.some(i=>typeof i.attested!=='boolean')?null:sumKnown(pending),
      missing:sumKnown(missing),attestedLines:items.filter(i=>i.attested===true).length};
  }

  // Réception & tri : scan d'une KOMBOX = LECTURE. Contenu attendu et repère s'affichent AVANT tout scan article.
  function mountBoxReader(host, ctx) {
    const doc = ctx.document || host.ownerDocument;
    const section = el(doc, 'section', 'kmc-relay-box-reader');
    section.setAttribute('data-relay-box-reader', '');
    const input = doc.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 128;
    input.placeholder = 'Scanner la KOMBOX';
    input.setAttribute('aria-label', 'Scanner la KOMBOX à réceptionner');
    input.setAttribute('data-relay-box-scan', '');
    const result = el(doc, 'div', 'kmc-relay-box-result');
    result.setAttribute('data-relay-box-result', '');
    result.setAttribute('role', 'status');
    section.append(el(doc, 'h3', 'kmc-relay-box-reader-title', 'Scanner la KOMBOX'),
      el(doc,'p','kmc-workspace-muted','Ouvrir le manifeste attendu avant tout contrôle des articles.'), input, result);
    host.appendChild(section);

    let readVersion=0;
    async function read() {
      const code = String(input.value || '').trim();
      if (!code) return;
      if(ctx.beforeRead?.()===false){input.value='';return;}
      const version=++readVersion;
      input.value = '';
      result.replaceChildren();
      result.removeAttribute('data-tone');
      result.setAttribute('aria-busy','true');
      try {
        const out = await ctx.jsonRequest(ctx.fetch, ctx.endpoint('relay/boxes/scan?code=' + encodeURIComponent(code)));
        if(version!==readVersion)return;
        const head = el(doc, 'strong', 'kmc-relay-box-head', 'KOMBOX ' + (out.box_reference || '—') + ' · expédition ' + (out.shipment_reference || '—'));
        result.appendChild(head);
        const items = out.items || [];
        if (!items.length) { result.appendChild(el(doc, 'p', 'kmc-workspace-empty', 'Aucun contenu attendu pour votre relais dans cette KOMBOX.')); return; }
        const metrics=boxExpectationSummary(items);
        const summary=el(doc,'div','kmc-hub-workshop-metrics');
        summary.setAttribute('data-relay-box-summary','');
        for(const [label,value] of [['Articles attendus',metrics.expected],['À contrôler',metrics.pending],['Réception attestée',metrics.received],['Manquants attestés',metrics.missing]]){
          const metric=el(doc,'div');
          metric.append(el(doc,'strong','',value===null?'Non disponible':String(value)),el(doc,'span','',label));
          summary.appendChild(metric);
        }
        result.appendChild(summary);
        const title=el(doc,'h4','','Tri physique · '+(out.box_reference||'KOMBOX'));
        result.appendChild(title);
        const list = el(doc, 'ul', 'kmc-relay-box-items');
        items.forEach(i => {
          const li = el(doc, 'li', 'kmc-relay-box-item');
          li.setAttribute('data-relay-box-item', String(i.order_item_id));
          const repere = el(doc, 'span', 'kmc-relay-repere', i.repere || '—');
          repere.setAttribute('data-relay-repere', '');
          const expected=knownQuantity(i.expected_in_box),received=knownQuantity(i.received);
          const state=i.attested===true?(received===null?'Réception attestée · quantité non disponible':
            expected!==null&&received<expected?'Réception attestée avec écart · '+received+' / '+expected:
            'Réception attestée · '+received+' reçu(s)'):i.attested===false?'À contrôler':'État non disponible';
          li.append(repere, el(doc, 'span', 'kmc-relay-box-product', String(i.product || 'Article')),
            el(doc, 'b', 'kmc-relay-box-qty', expected===null?'Quantité non disponible':'× '+expected),
            el(doc, 'span', 'kmc-relay-box-state', state));
          if (i.order_short_reference) {
            const orderRef = el(doc, 'span', 'kmc-relay-box-state', 'Commande ' + i.order_short_reference);
            orderRef.setAttribute('title', i.order_reference || '');
            li.appendChild(orderRef);
            for (const article of (i.article_references || [])) {
              const unitRef = el(doc, 'span', 'kmc-relay-box-state', article.article_short_reference);
              unitRef.setAttribute('title', article.article_reference || '');
              unitRef.setAttribute('data-relay-article-reference', article.article_reference || '');
              li.appendChild(unitRef);
            }
            if (i.article_references_complete !== true) li.appendChild(el(doc,'span','kmc-relay-box-state','Références physiques non intégralement projetées'));
          }
          list.appendChild(li);
        });
        result.appendChild(list);
        ctx.onRead?.(out);
      } catch (error) {
        if(version!==readVersion)return;
        result.appendChild(el(doc, 'p', 'kmc-relay-box-error', BOX_ERRORS[error.code] || error.message || 'KOMBOX refusée.'));
        result.setAttribute('data-tone', 'critical');
      } finally {
        if(version===readVersion)result.removeAttribute('aria-busy');
      }
    }
    input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); read(); } });
    return { section, read };
  }

  // Recherche limitée au relais : filtre uniquement les lignes déjà chargées (projection serveur déjà limitée au relais de l'agent).
  function bindSearch(rootNode, input) {
    const apply = () => {
      const q = String(input.value || '').trim().toUpperCase();
      rootNode.querySelectorAll(SEARCHABLE).forEach(node => {
        node.hidden = Boolean(q) && !String(node.textContent || '').toUpperCase().includes(q);
      });
    };
    input.addEventListener('input', apply);
    return apply;
  }

  return { SPACES, SEARCHABLE, pendingRows, renderPending, renderHistory, boxExpectationSummary, mountBoxReader, bindSearch };
});
