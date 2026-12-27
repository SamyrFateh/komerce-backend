/**
 * @komerce-arch
 * @role          canonical-relay-live-cockpit
 * @domain        admin-dashboard
 * @layer         ui-workspace
 * @criticality   medium
 * @inputs        /api/relay/dashboard, /api/relay/orders, /api/relay/orders/:id
 * @outputs       relay_live_cockpit_read_only
 * @depends       public/dashboards/canonical/js/live-kit.js
 * @used-by       public/dashboards/canonical/js/app.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      exclusive_views, single_parent_navigation, read_only_live_cockpit, dashboard_never_recomputes_business_truth
 * @impact-areas  admin-dashboard, relais
 * @version       2026-10-relay-live-v1
 */
'use strict';

// Cockpit Live des Relais : lecture seule sur les API relay existantes (scopées rôle + marché).
// Suivi (flux + chiffres) / Colis (liste). Même moteur et même grammaire que le cockpit Hub.
(function initRelayLive(global) {
  const kit = global.KomerceLiveKit;
  if (!kit) throw new Error('live_kit_missing');
  const { order360Link, setViewer, simParams, simToggle, simBadge, esc, num, fmtDate, ageLabel, queryString, processBoard, tiles, table } = kit;

  // Montant à encaisser dans la devise du MARCHÉ (API a_encaisser) — jamais le pivot interne KMF.
  const fmtCollect = a => (a && a.available) ? `${Math.round(Number(a.amount)).toLocaleString('fr-FR')} ${a.currency}` : 'montant local indisponible';
  const fmtCollectTotals = (list, missing) => {
    const parts = (list || []).map(c => `${Math.round(Number(c.amount)).toLocaleString('fr-FR')} ${c.currency}`);
    if (missing) parts.push(`${missing} sans montant local`);
    return parts.length ? parts.join(' + ') : '0';
  };

  const BASE = '/admin/relais-live';
  let relayViewer = null;
  let relayContext = null;
  const marketReader=()=>relayViewer?.role==='market_operator';
  const canReportIncident=(market)=>Boolean(relayViewer && (['agent_relais','admin'].includes(relayViewer.role) || (marketReader() && relayContext?.access?.delegatedCapabilities?.[market]?.includes('hub.supervise'))));
  const PAGE_SIZE = 25;
  const LISTS = Object.freeze({
    in_transit:'Colis en transit',
    available:'Disponibles au retrait',
    collected:'Colis retirés',
    all:'Tous les colis',
  });
  const LIST_COPY = Object.freeze({
    in_transit:'Commandes en acheminement vers leur relais, selon leur circuit. La réception physique se constate au relais.',
    available:'Colis arrivés au relais, en attente de retrait par le client. Les plus anciens d’abord.',
    collected:'Colis retirés par leur destinataire.',
    all:'Tous les colis suivis par les relais : expédiés, disponibles et retirés.',
  });
  const STATUS = Object.freeze({
    shipped:'Expédié', in_transit:'En transit', available:'Disponible au retrait', collected:'Retiré',
  });
  const INCIDENT = Object.freeze({
    retard:'Retard', blocage:'Blocage', paiement:'Paiement', stock:'Stock', colis_endommage:'Colis endommagé',
    colis_perdu:'Colis perdu', client_absent:'Client absent', autre:'Autre',
    content_mismatch:'Contenu différent', missing_item:'Article manquant', damaged_item:'Article endommagé',
    unexpected_item:'Article non attendu', quantity_mismatch:'Écart de quantité',
    delay:'Retard', blocked:'Blocage', payment_issue:'Problème de paiement',
    reconciliation_error:'Écart de réconciliation',
  });

  const listOf = p => (LISTS[p.list] ? p.list : 'available');
  const fromOf = p => p.from==='incidents'?'incidents':(LISTS[p.from]?p.from:'');
  const offsetOf = p => Math.max(0, num(p.offset));
  const listUrl = (list, offset = 0, search = '') => `${BASE}${queryString({ view:'orders', list, market:currentRelayMarket(), offset:offset > 0 ? offset : '', search:search||'', ...simParams() })}`;
  const currentRelayMarket=()=>{try{const code=new URLSearchParams(global.location?.search||'').get('market');return /^[A-Z]{2}$/.test(code||'')?code:'';}catch(_){return '';}};
  const orderUrl = (id, from) => `${BASE}${queryString({ view:'order', order:id, from, market:currentRelayMarket(), ...simParams() })}`;
  const overviewUrl = (extra={}) => `${BASE}${queryString({ view:'overview', ...extra, ...simParams() })}`;
  const previewUrl = id => overviewUrl({sel:id});
  const paymentLabel = o => (o.cash_pending ? 'Cash à encaisser' : o.payment_status === 'paid' ? 'Payée' : 'Paiement en attente');


  const executionUrl=(market,focus='')=>{
    const code=String(market||'').trim().toUpperCase();
    return BASE+queryString({view:'execute',market:/^[A-Z]{2}$/.test(code)?code:'',focus:/^(shipments|cash|receive|collect|returns)$/.test(focus)?focus:''});
  };
  // Flux de préparation et comptoir sont indépendants. Les statuts des commandes
  // n'attestent PAS un scan physique. Le rangement ne produit pas de statut métier.
  const WORK_STAGES=Object.freeze([
    {key:'transit',label:'Annoncés'},
    {key:'receive',label:'Réception'},
    {key:'organize',label:'Organisation'},
    {key:'available',label:'Disponibles'},
  ]);
  const remisesUrl=market=>BASE+queryString({view:'remises',market:/^[A-Z]{2}$/.test(String(market||''))?market:''});
  const relaySimToggle=()=>simToggle().replace('☑ Afficher la recette','Recette incluse')
    .replace('☐ Afficher la recette','Inclure la recette');
  function relayMainNav(active) {
    const items=[
      {id:'flux',name:'Flux Relais',url:BASE},
      {id:'remises',name:'Remises',url:remisesUrl('')},
      {id:'incidents',name:'Incidents & SAV',url:BASE+queryString({view:'incidents',...simParams()})},
      {id:'history',name:'Historique',url:listUrl('collected')},
    ];
    return `<nav class="kmc-relay-main-nav" aria-label="Espaces de travail du Relais">
      ${items.filter(item=>!marketReader()||item.id!=='remises').map(item=>`<a class="kmc-relay-main-tab${active===item.id?' is-active':''}"
        href="${esc(item.url)}" ${item.id==='remises'?'':'data-cockpit-nav'}
        ${active===item.id?'aria-current="page"':''}>${esc(item.name)}</a>`).join('')}
    </nav>`;
  }
  function relayWorkboard(p,data){
    const k=data?.dash?.kpi||{};
    const orders=(Array.isArray(data?.queue?.orders)?data.queue.orders:[]).filter(o=>o.status!=='collected');
    const selected=String(p.sel||'');
    function stage(o,key){
      const ready=o.status==='available',market=o.market_code;
      const ref=`data-relay-stage="${key}"`;
      if(key==='transit'){
        return ready?`<td><div class="kmc-relay-work-stage is-complete" ${ref} data-relay-stage-signal="complete"><strong>✓ Acheminement déclaré</strong></div></td>`:
          `<td><a class="kmc-relay-work-stage is-waiting is-current" ${ref}
            data-relay-stage-signal="waiting" href="${esc(previewUrl(o.id))}" data-cockpit-nav
            aria-current="step"><strong>En route</strong><small>Voir la commande →</small></a></td>`;
      }
      if(key==='receive'){
        return ready?`<td><div class="kmc-relay-work-stage is-neutral" ${ref} data-relay-stage-signal="reference">
          <strong>À vérifier sur preuve</strong><small>Disponibilité déclarée</small></div></td>`:
          `<td><a href="${esc(executionUrl(market,'shipments'))}" class="kmc-relay-work-stage is-action"
             ${ref} data-relay-stage-action="shipments" data-relay-stage-signal="action">
             <strong>Contrôler l'arrivage</strong><small>Réception importée / locale →</small></a></td>`;
      }
      if(key==='organize')return `<td><div class="kmc-relay-work-stage is-optional"
        ${ref} data-relay-stage-signal="optional"><strong>${ready?'Rangement libre':'Après réception'}</strong>
        <small>Emplacement facultatif · non attesté</small></div></td>`;
      return ready?`<td><a href="${esc(remisesUrl(market))}" class="kmc-relay-work-stage is-ready is-current"
        ${ref} data-relay-stage-signal="${o.cash_pending?'warning':'ready'}"
        data-relay-stage-action="collect" aria-current="step"><strong>${o.cash_pending?'Paiement à vérifier':'Prêt au retrait'}</strong>
        <small>Ouvrir le comptoir Remises →</small></a></td>`:
        `<td><div class="kmc-relay-work-stage is-future" ${ref} data-relay-stage-signal="waiting">
          <strong>À venir</strong><small>Après contrôle au relais</small></div></td>`;
    }
    const rows=orders.slice(0,20).map(o=>`<tr data-relay-workboard-order="${esc(o.id)}"
      class="${String(o.id)===selected?'is-selected':''}">
      <td class="kmc-relay-work-identity"><a class="kmc-relay-work-reference"
        data-cockpit-nav href="${esc(previewUrl(o.id))}">${esc(o.reference)}</a>
        <small>${esc(o.client_nom||o.user_name||'Client')} · ${esc(o.relais_nom||'Relais')}</small>
        ${o.simulation_scope?'<span class="kmc-relay-work-simulation">RECETTE</span>':''}</td>
      ${WORK_STAGES.map(st=>stage(o,st.key)).join('')}
      <td class="kmc-relay-work-followup"><span>${num(o.incidents_ouverts)>0?'<b class="is-incident">'+num(o.incidents_ouverts)+' incident(s)</b>':'Aucun incident'}</span>
        <span>${esc(o.cash_pending?'Cash à vérifier':o.payment_status==='paid'?'Payé':'Paiement à consulter')}</span>
        <a href="${esc(previewUrl(o.id))}" data-cockpit-nav>Dossier →</a></td></tr>`).join('');
    const heads=WORK_STAGES.map(st=>`<th data-relay-lane="${st.key}" scope="col">
      <strong>${esc(st.label)}</strong><small>${esc(st.key==='transit'?num(k.en_transit)+' en route':
      st.key==='available'?num(k.disponibles)+' déclarés disponibles':
      st.key==='receive'?'Contrôle physique':'Libre au relais')}</small></th>`).join('');
    const empty=`<tr class="kmc-relay-kanban-empty-row">
      <td class="kmc-relay-kanban-empty-intro"><strong>Flux sans commande active</strong>
        <small>Les réceptions physiques se consultent indépendamment de cette file.</small></td>
      ${WORK_STAGES.map(st=>`<td><div class="kmc-relay-kanban-empty-stage" data-relay-empty-lane="${st.key}">
        ${st.key==='receive'?'<a href="'+esc(executionUrl('','shipments'))+'">Contrôler les arrivages →</a>':
          st.key==='available'?'<a href="'+esc(remisesUrl(''))+'">Ouvrir les remises →</a>':
          '<span>Aucune action dans cette file</span>'}</div></td>`).join('')}
      <td><a data-cockpit-nav href="${esc(listUrl('all'))}">Tous les dossiers →</a></td>
    </tr>`;
    return `<section class="kmc-relay-work kmc-relay-flow" aria-label="Kanban des opérations du Relais">
      <header class="kmc-relay-work-header"><div>
        <span class="kmc-relay-work-eyebrow">PRÉPARATION · SUIVI DES COMMANDES</span>
        <h2>Du colis annoncé à la disponibilité</h2>
        <p>Le comptoir Remises reste accessible indépendamment de ce flux.</p></div>
        <nav class="kmc-relay-work-filters" aria-label="Files opérationnelles">
          <a data-cockpit-nav href="${esc(listUrl('in_transit'))}">En route <b>${num(k.en_transit)}</b></a>
          <a data-cockpit-nav href="${esc(listUrl('available'))}">Disponibles <b>${num(k.disponibles)}</b></a>
          <a href="${esc(remisesUrl(''))}" data-relay-cash-pending="${num(k.cash_a_encaisser)}">Cash à encaisser <b>${num(k.cash_a_encaisser)} · ${esc(fmtCollectTotals(k.montant_cash_par_devise,k.cash_sans_montant_local))}</b></a>
          <a href="${esc(executionUrl('','shipments'))}">Atelier réception →</a>
        </nav>
      </header>
      <div class="kmc-relay-work-layout${selected?' has-inspector':''}">
        <div class="kmc-relay-work-list"><div class="kmc-relay-work-scroll">
          <table class="kmc-relay-work-table" aria-label="Kanban Relais · étapes et actions">
          <thead><tr><th scope="col">Commande · client</th>${heads}<th scope="col">Suivi</th></tr></thead>
          <tbody>${rows||empty}</tbody></table></div>
          ${orders.length>20?'<a class="kmc-relay-work-more" href="'+esc(listUrl('all'))+'" data-cockpit-nav>Voir les autres dossiers →</a>':''}
        </div>
        ${renderPreview(p.sel,data?.detail)}
      </div>
      <footer class="kmc-relay-flow-footnote">Une commande ne prouve pas la réception d'un colis.
        Le rangement est facultatif et ne bloque jamais la disponibilité.</footer>
    </section>`;
  }
  function relayTabs(){
    return [
      {key:'flux',label:'Flux Relais',href:BASE},
      // « Remises » vit hors du routeur lecture seule ; seul relayMainNav l'ouvre en navigation réelle.
      {key:'incidents',label:'Incidents & SAV',href:BASE+queryString({view:'incidents'})},
      {key:'history',label:'Historique',href:listUrl('collected')},
    ];
  }

  function orderRow(order, from, selectedId) {
    const waiting = order.status === 'available' ? ageLabel(order.heures_attente) : ageLabel(num(order.age_jours) * 24);
    const late = order.urgence === 'haute' || order.urgence === 'critique';
    return `<tr>
      <td><a href="${orderUrl(order.id, from)}" data-cockpit-nav>${esc(order.reference)}</a>${order360Link(order.reference, 'Retour au Relais live')}${simBadge(order.simulation_scope)}</td>
      <td>${esc(order.client_nom || order.user_name || '—')}</td>
      <td>${esc(order.relais_nom || '—')}${order.ile ? ` <small>${esc(order.ile)}</small>` : ''}</td>
      <td>${esc(STATUS[order.status] || order.status)}</td>
      <td>${esc(waiting)}${late ? ' <b class="lk-late">en retard</b>' : ''}</td>
      <td>${num(order.nb_items)}</td>
      <td>${esc(paymentLabel(order))}</td>
      <td>${num(order.incidents_ouverts) > 0 ? `<b class="lk-late">${num(order.incidents_ouverts)}</b>` : '—'}</td>
      ${selectedId !== undefined ? `<td><a href="${previewUrl(order.id)}" data-cockpit-nav data-relay-preview="${esc(order.id)}"${String(order.id) === String(selectedId) ? ' aria-current="true"' : ''}>Aperçu</a></td>` : ''}
    </tr>`;
  }
  const ORDER_COLUMNS = ['Commande', 'Client', 'Relais', 'Statut', 'Attente', 'Articles', 'Paiement', 'Incidents'];


  // Détail dans la même vue : lecture seule sur /api/relay/orders/:id (même endpoint, mêmes droits que la fiche).
  function renderPreview(sel, detail) {
    if (!sel) return '';
    if (!detail) {
      return `<aside class="lk-block lk-relay-detail kmc-relay-work-inspector" data-relay-detail aria-label="Dossier contextuel">
        <header class="kmc-relay-inspector-head"><strong>Dossier indisponible</strong><a href="${overviewUrl()}" data-cockpit-nav>Fermer ×</a></header>
        <p>Ce dossier est indisponible ou hors de votre périmètre.</p></aside>`;
    }
    const o = detail.order || {};
    const relais = detail.relais || {};
    const pay = detail.paiement || {};
    const incidents = Array.isArray(detail.incidents) ? detail.incidents : [];
    const wait = o.status === 'available' ? ageLabel(o.heures_attente) : ageLabel(num(o.age_jours) * 24);
    const fact = (label, value) => `<div><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
    return `<aside class="lk-block lk-relay-detail kmc-relay-work-inspector" data-relay-detail aria-label="Dossier contextuel">
      <header class="kmc-relay-inspector-head"><span class="kmc-relay-work-eyebrow">DOSSIER CONTEXTUEL</span><a href="${overviewUrl()}" data-cockpit-nav aria-label="Fermer le dossier">Fermer ×</a></header>
      <h3>${esc(o.reference || 'Colis')}</h3>
      <div class="lk-facts">
        ${fact('Statut', STATUS[o.status] || o.status || '—')}
        ${fact('Client', detail.client?.nom || '—')}
        ${fact('Relais', [relais.nom, relais.ile].filter(Boolean).join(' · ') || '—')}
        ${fact(o.status === 'available' ? 'Attente au relais' : 'Âge', wait)}
        ${fact('Paiement', `${pay.cash_pending ? 'Cash à encaisser' : pay.is_paid ? 'Payée' : 'En attente'} · ${fmtCollect(pay.a_encaisser)}`)}
        ${fact('Incidents ouverts', incidents.filter(i => i.status !== 'resolved').length)}
      </div>
      <p class="kmc-relay-inspector-truth">Le statut de la commande ne remplace pas la preuve physique. Les articles et colis réellement reçus sont contrôlés dans l’atelier.</p>
      <a class="kmc-relay-inspector-cta" href="${o.status==='available'?remisesUrl(o.market_code):executionUrl(o.market_code, o.status==='collected'?'collect':'shipments')}" data-relay-action="execute">${esc(o.status==='available'?'Préparer la remise au client':o.status==='collected'?'Consulter les opérations du relais':'Contrôler la réception')} · Atelier Relais ↗</a>
      <a class="kmc-relay-inspector-detail-link" href="${orderUrl(detail.order?.id || sel, '')}" data-cockpit-nav>Articles, incidents et chronologie →</a>
      <p>${order360Link(o.reference, 'Retour au Relais live')}</p>
    </aside>`;
  }

  // ── Suivi ───────────────────────────────────────────────────────────────────
  function renderOverview(p,data){
    const k=data?.dash?.kpi||{};
    return {
      hero:`<header class="kmc-relay-flow-heading" aria-label="Flux opérationnel du Relais">
        <div><span class="kmc-relay-work-eyebrow">KOMERCE · RELAIS</span><h1>Préparer les colis</h1>
          <p>Arrivages, contrôles et mise à disposition · dernière lecture ${esc(fmtDate(data?.fetched_at))}</p></div>
        <div class="kmc-relay-heading-controls"><span class="kmc-relay-live-state">LIVE</span>${relaySimToggle()}</div>
      </header>`,
      body:`${relayMainNav('flux')}
        <nav class="kmc-relay-quick-actions" data-relay-quick-actions aria-label="Actions rapides du Relais">
          <a class="kmc-relay-quick-action" data-relay-quick-action="receive"
            href="${esc(executionUrl('','shipments'))}">
            <strong>Réceptionner un colis</strong><small>Ouvrir l’Atelier réception →</small>
          </a>
          <a class="kmc-relay-quick-action" data-relay-quick-action="collect"
            href="${esc(remisesUrl(''))}">
            <strong>Remettre un colis</strong><small>Ouvrir le comptoir Remises →</small>
          </a>
        </nav>
        <p><a href="${BASE}" data-cockpit-nav>Retour au poste Relais →</a></p>
        ${relayWorkboard(p,data)}
        ${num(k.incidents_ouverts)>0?`<div class="kmc-relay-attention">
          <strong>${num(k.incidents_ouverts)} incident(s) ouvert(s)</strong>
          <a href="${BASE}?view=incidents" data-cockpit-nav>Consulter les anomalies →</a></div>`:''}
        `,
    };
  }

  // Incidents opérationnels existants + signalements locaux du Relais. Les retours
  // produits n'ont pas encore de writer SAV certifié : aucun bouton ne promet
  // un remboursement ou une remise en stock sans cette autorité.
  function renderIncidents(p,data){
    const items=Array.isArray(data?.incidents)?data.incidents:[];
    const rows=items.slice(0,40).map(i=>`<tr data-relay-incident="${esc(i.id)}">
      <td><a href="${esc(orderUrl(i.order_id,'incidents'))}" data-cockpit-nav>${esc(i.order_reference||'Commande')}</a></td>
      <td><strong>${esc(INCIDENT[i.incident_type]||i.title||i.incident_type||'Incident')}</strong>
        <small>${esc(i.product_name||i.title||'—')}</small></td>
      <td>${esc(i.severity==='critical'?'Critique':i.severity==='high'?'Haute':'À examiner')}</td>
      <td>${esc(i.status==='in_progress'||i.status==='investigating'?'En traitement':'Ouvert')}</td>
      <td><a href="${esc(orderUrl(i.order_id,'incidents'))}" data-cockpit-nav>Ouvrir le dossier →</a></td>
    </tr>`);
    return {
      hero:`<header class="kmc-relay-flow-heading"><div><span class="kmc-relay-work-eyebrow">RELAIS · EXCEPTIONS</span>
        <h1>Incidents & SAV</h1><p>Signaler, retrouver et suivre les anomalies sur une commande.</p></div></header>`,
      body:`${relayMainNav('incidents')}
        <section class="kmc-relay-case-file" aria-label="File des incidents ouverts">
          <header><strong>${items.length} signalement(s) en cours</strong>
            <a href="${esc(listUrl('all'))}" data-cockpit-nav>Rechercher une commande pour signaler un incident →</a></header>
          <div class="kmc-relay-work-scroll">${table(['Commande','Problème','Priorité','État','Dossier'],rows,
            {empty:'Aucun incident ouvert dans votre périmètre.'})}</div>
          <div class="kmc-relay-returns-action">
            <strong>Retour produit ou remarque qualité ?</strong>
            <p>Ouvrez une demande sur l'article réellement remis. Un dossier n’atteste pas la reprise physique ni le remboursement.</p>
            ${relayViewer && ['agent_relais','admin'].includes(relayViewer.role)
              ?`<a href="${esc(executionUrl('','returns'))}" data-relay-returns-link>Ouvrir les demandes de retour & SAV →</a>`
              :'<span>Demandes de retour réservées aux agents habilités du Relais.</span>'}
          </div>
        </section>`,
    };
  }

  // ── Liste ───────────────────────────────────────────────────────────────────
  function renderOrders(p, data) {
    const list = listOf(p);
    const rows = Array.isArray(data?.orders) ? data.orders : [];
    const offset = offsetOf(p);
    const search=String(p.search||'').slice(0,120);
    const pager = (offset > 0 || rows.length >= PAGE_SIZE) ? `<nav class="kir-passage-pagination" aria-label="Pagination">
        ${offset > 0 ? `<a href="${listUrl(list, Math.max(0, offset - PAGE_SIZE),search)}" data-cockpit-nav>← Plus récents</a>` : '<span></span>'}
        <span>${offset + 1}–${offset + rows.length}</span>
        ${rows.length >= PAGE_SIZE ? `<a href="${listUrl(list, offset + PAGE_SIZE,search)}" data-cockpit-nav>Plus anciens →</a>` : '<span></span>'}
      </nav>` : '';
    return {
      title:LISTS[list],
      copy:LIST_COPY[list],
      body:`${relayMainNav(list==='collected'?'history':'flux')}<div class="kmc-relay-list-toolbar">
          <form method="get" action="${BASE}" role="search" class="kmc-relay-list-search">
            <input type="hidden" name="view" value="orders"><input type="hidden" name="list" value="${esc(list)}">
            ${simParams().sim?'<input type="hidden" name="sim" value="1">':''}
            <label for="kmc-relay-search">Rechercher une commande ou un destinataire</label>
            <div><input id="kmc-relay-search" name="search" type="search" value="${esc(search)}" maxlength="120" placeholder="Référence, client, téléphone…">
            <button type="submit">Rechercher</button></div>
          </form>
          ${relaySimToggle()}
        </div>
        <div class="kmc-relay-list-results"><strong>${rows.length} résultat(s) affiché(s)</strong>
          <a href="${overviewUrl()}" data-cockpit-nav>← Poste de travail</a></div>
        ${table(ORDER_COLUMNS,rows.map(order=>orderRow(order,list)),{empty:search?'Aucun résultat pour cette recherche.':'Aucun dossier dans cette file.'})}${pager}`,
    };
  }

  function navOrders(p) {
    const list = listOf(p);
    if (list === 'all') return { crumbs:[{ label:'Relais', plain:true }, { label:'Toutes les commandes' }], back:null };
    if (list === 'collected') return { crumbs:[{ label:'Relais', plain:true }, { label:'Historique des remises' }], back:{href:BASE,label:'← Flux Relais'} };
    return {
      crumbs:[{ label:'Relais', plain:true }, { label:'Suivi', href:BASE }, { label:LISTS[list] }],
      back:{ href:BASE, label:'← Retour au flux' },
    };
  }

  // ── Objet ───────────────────────────────────────────────────────────────────
  function renderOrder(p, data) {
    // Une fiche en échec ne doit pas effacer le parcours Suivi/Colis.
    // Ne jamais afficher les données d'une commande précédente comme repli.
    if (data?.unavailable) {
      const from = fromOf(p);
      const backHref = from ? listUrl(from) : BASE;
      return {
        title:'Détail indisponible',
        copy:'Impossible de lire ce colis pour le moment.',
        body:`<div class="kir-error" role="alert">Le suivi Relais reste accessible. <a href="${backHref}" data-cockpit-nav>Revenir aux colis</a></div>`,
      };
    }
    const o = data?.order || {};
    const relais = data?.relais || {};
    const pay = data?.paiement || {};
    const items = Array.isArray(data?.items) ? data.items : [];
    const timeline = Array.isArray(data?.timeline) ? data.timeline : [];
    const incidents = Array.isArray(data?.incidents) ? data.incidents : [];
    const card = (label, value) => `<div><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
    const wait = o.status === 'available' ? ageLabel(o.heures_attente) : ageLabel(num(o.age_jours) * 24);
    return {
      title:o.reference || 'Colis',
      copy:`${STATUS[o.status] || o.status || ''} · ${data?.client?.nom || 'client'} · ${relais.nom || 'relais non défini'}`,
      body:`${relayMainNav(fromOf(p)==='incidents'?'incidents':fromOf(p)==='collected'?'history':'flux')}<div class="kmc-relay-order-toolbar"><div><strong>Dossier de commande · ${esc(o.reference||'—')}</strong><small>La remise se valide colis par colis avec justificatif.</small></div>${marketReader()?'':`<a href="${o.status==='available'?remisesUrl(o.market_code):executionUrl(o.market_code)}">${o.status==='available'?'Ouvrir le comptoir Remises':'Ouvrir l’atelier Relais'} ↗</a>`}</div><p class="lk-360-line">${order360Link(o.reference, 'Retour au Relais live')}</p><div class="lk-facts">
          ${card(o.status === 'available' ? 'Attente au relais' : 'Âge', wait)}
          ${card('Relais', [relais.nom, relais.ile].filter(Boolean).join(' · ') || '—')}
          ${card('Articles', items.length)}
          ${card('Paiement', `${pay.cash_pending ? 'Cash à encaisser' : pay.is_paid ? 'Payée' : 'En attente'} · ${fmtCollect(pay.a_encaisser)}`)}
        </div>
        <section class="lk-block"><span class="kir-section-kicker">ARTICLES</span>
          ${table(['Produit', 'Quantité'], items.map(item => `<tr><td>${esc(item.produit || '—')}</td><td>${num(item.quantity)}</td></tr>`), { empty:'Aucun article.' })}
        </section>
        <section class="lk-block"><span class="kir-section-kicker">INCIDENTS</span>
          ${table(['Type', 'Article', 'Priorité', 'Statut', 'Information'], incidents.map(i => `<tr><td>${esc(INCIDENT[i.type] || i.type)}</td><td>${esc(i.product_name || '—')}</td><td>${esc(i.priority)}</td><td>${esc(i.status)}</td><td>${esc(i.description || '—')}</td></tr>`), { empty:'Aucun incident.' })}
          ${canReportIncident(o.market_code)?`<details class="kmc-relay-report-disclosure"><summary>Signaler un incident sur cette commande</summary>
            <form data-relay-incident-form data-order-id="${esc(o.id)}">
              <label>Nature du problème <select name="type" required>
                <option value="">Choisir…</option>
                <option value="colis_endommage">Colis endommagé</option>
                <option value="colis_perdu">Colis perdu</option>
                <option value="stock">Écart de produit / quantité</option>
                <option value="paiement">Paiement</option>
                <option value="retard">Retard</option>
                <option value="blocage">Blocage</option>
                <option value="client_absent">Client absent</option>
                <option value="autre">Autre / retour produit à examiner</option>
              </select></label>
              <label>Description factuelle <textarea name="description" maxlength="2000" required
                placeholder="Produit, état constaté, demande client, référence du colis…"></textarea></label>
              <button type="submit">Enregistrer le signalement</button>
              <span role="status" data-relay-incident-feedback aria-live="polite"></span>
            </form>
            <p>Un signalement ne déclenche pas de remboursement, de retour en stock ou de dégel catalogue.</p>
          </details>`:''}
        </section>
        <section class="lk-block"><span class="kir-section-kicker">CHRONOLOGIE</span>
          ${table(['Statut', 'Par', 'Date'], timeline.map(t => `<tr><td>${esc(STATUS[t.status] || t.status)}</td><td>${esc(t.changed_by_name || '—')}</td><td>${esc(fmtDate(t.created_at))}</td></tr>`), { empty:'Aucun changement enregistré.' })}
        </section>`,
    };
  }

  function navOrder(p, data) {
    const from = fromOf(p);
    const ref = data?.order?.reference || 'Colis';
    const domain = { label:'Relais', plain:true };
    if (!from) return { crumbs:[domain, { label:'Flux', href:BASE }, { label:ref }], back:{ href:BASE, label:'← Retour au flux' } };
    if (from==='incidents')return {crumbs:[domain,{label:'Incidents & SAV',href:BASE+'?view=incidents'},{label:ref}],
      back:{href:BASE+'?view=incidents',label:'← Retour aux incidents'}};
    if (from==='collected')return {crumbs:[domain,{label:'Historique',href:listUrl('collected')},{label:ref}],
      back:{href:listUrl('collected'),label:'← Retour à l’historique'}};
    if (from === 'all') return { crumbs:[domain, { label:'Toutes les commandes', href:listUrl('all') }, { label:ref }], back:{ href:listUrl('all'), label:'← Retour aux commandes' } };
    return {
      crumbs:[domain, { label:'Flux', href:BASE }, { label:LISTS[from], href:listUrl(from) }, { label:ref }],
      back:{ href:listUrl(from), label:`← Retour à ${LISTS[from]}` },
    };
  }

  // Poste V4 : aucun writer supplémentaire. Un manifeste COMBOX ne prouve
  // pas une réception par carton : le reçu existant porte sur expédition/article.
  const v4Market=p=>/^[A-Z]{2}$/.test(String(p.market||''))?String(p.market):'';
  const v4Url=(market,extra={})=>BASE+queryString({market,...extra,...simParams()});
  function v4Boxes(shipments,{includeReceived=false}={}){
    return (shipments||[]).flatMap(sh=>(sh.boxes||[]).filter(box=>includeReceived||
      (box.orders||[]).some(o=>(o.items||[]).some(i=>i.received==null||i.received_gap==null||Number(i.received_gap)>0))
    ).map(box=>({shipment:sh.reference,stage:sh.stage,receivable:sh.receivable===true,rail:sh.transport_mode,box})));
  }
  let relayScannerOn=false,relayMarketNow='';
  function renderV4(p,data){
    const market=v4Market(p)||v4Market({market:data?.selectedMarket}),search=String(p.search||'').trim().toUpperCase();
    const scan=String(p.box||'').trim().toUpperCase();
    relayMarketNow=market;
    const matches=(...values)=>!search||values.some(v=>String(v||'').toUpperCase().includes(search));
    const rows=Array.isArray(data?.orders)?data.orders.filter(o=>o.market_code===market):[];
    const boxes=v4Boxes(data?.shipments?.shipments,{includeReceived:Boolean(search||scan)}).filter(({box,shipment})=>scan?String(box.reference).toUpperCase()===scan:matches(box.reference,shipment,...(box.orders||[]).map(o=>o.reference)));
    const ready=rows.filter(o=>o.status==='available'&&o.payment_status==='paid'&&Number(o.relay_ready_units)>0&&matches(o.reference));
    const done=rows.filter(o=>o.status==='collected'&&matches(o.reference));
    const blocked=rows.filter(o=>o.status==='available'&&o.payment_status!=='paid'&&matches(o.reference));
    const tag=(label,state='')=>`<span class="kmc-relay-v4-tag ${state}">${esc(label)}</span>`;
    const itemsOf=box=>(box.orders||[]).flatMap(o=>o.items||[]);
    const receiptComplete=box=>itemsOf(box).length>0&&itemsOf(box).every(i=>i.received!=null&&i.received_gap!=null&&Number(i.received_gap)===0);
    const remainingToReceive=i=>i.received==null?num(i.expected):i.received_gap==null?null:Math.max(0,num(i.received_gap));
    const railName=rail=>({sea:'Maritime',air:'Aérien',SEA_STANDARD:'Maritime',AIR_EXPRESS:'Aérien'})[rail]||'Rail non disponible';
    const boxCard=({box,shipment,receivable,rail})=>{
      const orders=box.orders||[];
      const qty=orders.reduce((n,o)=>n+(o.items||[]).reduce((m,i)=>m+num(i.expected),0),0);
      const gap=orders.some(o=>(o.items||[]).some(i=>Number(i.received_gap)>0));
      const received=receiptComplete(box);
      return `<article class="kmc-relay-v4-card" data-relay-v4-box="${esc(box.reference)}">
        <a class="kmc-relay-v4-box-open" href="${esc(v4Url(market,{box:box.reference}))}" data-cockpit-nav><strong>${esc(box.reference)}</strong></a>
        <div class="kmc-relay-v4-muted">${esc(shipment)} · ${esc(railName(rail))} · ${qty} articles annoncés · ${orders.length} commande(s)</div>
        ${tag(gap?'Écart sur expédition':received?'Réception attestée':receivable?'À contrôler':'Attendue',gap?'is-amber':received?'is-green':receivable?'is-blue':'')}
        <details class="kmc-relay-v4-content"${scan?' open':''}><summary>Commandes (${orders.length})</summary>
        ${orders.map(o=>`<details class="kmc-relay-v4-nested"><summary><b>${esc(o.reference)}</b><span>${(o.items||[]).reduce((n,i)=>n+num(i.expected),0)} articles</span></summary>
          ${(o.items||[]).map(i=>`<div class="kmc-relay-v4-item"><span>${esc(i.product||'Article · Non disponible')}<small class="kmc-relay-v4-muted">${i.received==null?'Réception non attestée':esc(String(i.received))+' reçu(s)'}${i.received_gap!=null&&Number(i.received_gap)>0?' · Écart '+esc(String(i.received_gap)):''}</small></span><b>${i.expected==null?'Non disponible':num(i.expected)} attendu(s)</b></div>`).join('')}</details>`).join('')}</details>
        ${receivable&&!received&&!marketReader()?`<a class="kmc-relay-v4-button is-primary" href="${esc(executionUrl(market,'shipments'))}">Contrôler l’expédition</a>`:''}
        ${scan?`<small class="kmc-relay-v4-muted">Expédition : ${esc(shipment)}. Ouverture du manifeste uniquement.</small>`:''}
        </article>`;
    };
    const orderCard=(o,handed=false)=>{
      const qty=handed?o.relay_handed_units:o.relay_ready_units;
      const detail=data?.detail?.order?.id===o.id?data.detail:null;
      return `<article class="kmc-relay-v4-card" data-relay-v4-order="${esc(o.id)}"><strong>${esc(o.reference)}</strong>
        <span class="kmc-relay-v4-quantity">${qty==null?'Quantité indisponible':num(qty)+' articles '+(handed?'remis':'disponibles')}</span>
        ${tag(handed?'Remise confirmée':'Prête au retrait',handed?'is-green':'is-blue')}
        ${detail?`<details class="kmc-relay-v4-content" open><summary>Articles de la commande</summary>
          ${(detail.items||[]).map(i=>`<div class="kmc-relay-v4-item"><span>${esc(i.produit||i.produit_nom||'Article')}</span><b>${num(i.quantity)} commandé(s)</b></div>`).join('')}
          </details>`:`<a class="kmc-relay-v4-button" href="${esc(v4Url(market,{tab:'handover',sel:o.id,search:p.search||''}))}" data-cockpit-nav>Consulter les articles</a>`}
        ${!handed&&!marketReader()?`<a class="kmc-relay-v4-button is-primary" href="${esc(remisesUrl(market))}">Ouvrir le comptoir</a>`:''}</article>`;
    };
    const lane=(key,label,items,empty)=>`<section class="kmc-relay-v4-lane" data-relay-v4-lane="${key}"><h3>${label} <small>${items.length}</small></h3>${items.join('')||'<p class="kmc-relay-v4-muted">'+empty+'</p>'}</section>`;
    // V42 : deux onglets (Réception & tri, Remise client), indicateurs, en-tête 6 étapes, KOMBOX confiées au relais.
    const tab=p.tab==='handover'?'handover':'receive';
    const allBoxes=v4Boxes(data?.shipments?.shipments,{includeReceived:true});
    const isReceived=({box})=>receiptComplete(box);
    const receivedBoxes=allBoxes.filter(isReceived);
    const kpis=data?.shipments?{
      'KOMBOX à réceptionner':allBoxes.filter(b=>b.receivable&&!isReceived(b)).length,
      'KOMBOX reçues':receivedBoxes.length,
      'Articles à contrôler':allBoxes.filter(b=>b.receivable&&!isReceived(b)).some(({box})=>itemsOf(box).some(i=>remainingToReceive(i)===null))?'Non disponible':allBoxes.filter(b=>b.receivable&&!isReceived(b)).reduce((n,{box})=>n+itemsOf(box).reduce((m,i)=>m+remainingToReceive(i),0),0),
      'Commandes alimentées':new Set(receivedBoxes.flatMap(({box})=>(box.orders||[]).map(o=>o.reference))).size,
    }:null;
    const journey=global.KomerceHubPhaseHeader;
    const scopedBoxes=Array.isArray(data?.shipments?.shipments)?(scan||search?boxes:allBoxes):null;
    const phase=journey?journey.markup({states:journey.projectRelayBoxes(scopedBoxes),compact:true}):'';
    const scanner=market&&global.KomerceHubPhoneScanner?global.KomerceHubPhoneScanner.html({enabled:relayScannerOn,caption:'Scanner une KOMBOX arrivée, puis ses articles pour le tri.',
      last:scan?(boxes.length?{ok:true,message:'KOMBOX '+scan+' ouverte'}:{ok:false,message:'KOMBOX '+scan+' introuvable dans les manifestes chargés.'}):null,accepted:scan&&boxes.length?1:0}):'';
    const tabs=`<nav class="kmc-relay-v42-tabs" aria-label="Postes du relais"><a class="${tab==='receive'?'is-active':''}" href="${esc(v4Url(market,{tab:'receive'}))}" data-cockpit-nav data-relay-v42-tab="receive">Réception &amp; tri</a>`
      +`<a class="${tab==='handover'?'is-active':''}" href="${esc(v4Url(market,{tab:'handover'}))}" data-cockpit-nav data-relay-v42-tab="handover">Remise client (${ready.length})</a></nav>`;
    const receiveBody=`<header class="kmc-relay-v42-head"><div><h2>Réception et tri</h2><p class="kmc-relay-v4-muted">POSTE RELAIS · ${esc(market)}</p></div>
        ${kpis?`<dl class="kmc-relay-v42-kpis">${Object.entries(kpis).map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>`
          :'<p class="kmc-relay-v4-muted" data-relay-not-projected>Non disponible</p>'}</header>${phase}
        <section class="kmc-relay-v42-card" data-relay-v4-lane="expected"><h3>KOMBOX confiées au relais</h3>
        <p class="kmc-relay-v4-muted">Scanner une KOMBOX arrivée pour ouvrir son manifeste. Les autres peuvent arriver plus tard.</p>
        ${boxes.map(boxCard).join('')||'<p>Aucun départ confié.</p>'}</section>`;
    const handoverBody=`<header class="kmc-relay-v42-head"><div><h2>Remise client</h2><p class="kmc-relay-v4-muted">POSTE RELAIS · ${esc(market)}</p></div></header>
        <div class="kmc-relay-v4-board is-two">${lane('ready','À remettre',ready.map(o=>orderCard(o)),'Aucune commande prête')}${lane('done','Remises',done.map(o=>orderCard(o,true)),'Aucune remise')}</div>`;
    return {hero:'',
      body:`<section class="kmc-relay-v4 kmc-relay-v42" data-relay-v4>${global.KomerceHubFocusToggle&&global.document?global.KomerceHubFocusToggle.html(global.document):''}${scanner}
        ${market?tabs:''}
        <div class="kmc-relay-v4-toolbar">
        <form method="get" action="${BASE}" role="search" class="kmc-relay-v4-search">
          <input type="hidden" name="market" value="${esc(market)}"><input type="hidden" name="tab" value="${tab}">
          <input aria-label="Rechercher COMBOX ou commande" type="search" name="search" maxlength="120" value="${esc(p.search||'')}" placeholder="Rechercher COMBOX ou commande…"><button class="kmc-relay-v4-button" type="submit">Rechercher</button></form>
        ${market?`<form method="get" action="${BASE}" class="kmc-relay-v4-scan"><input type="hidden" name="market" value="${esc(market)}"><input type="text" name="box" aria-label="Référence COMBOX à ouvrir" placeholder="Scanner ou saisir une COMBOX" maxlength="120" autocomplete="off" required><button class="kmc-relay-v4-button is-primary" type="submit">Ouvrir</button></form>`:''}
        ${search||scan||p.sel?`<a class="kmc-relay-v4-button" href="${esc(v4Url(market,{tab}))}" data-cockpit-nav>Effacer</a>`:''}
        </div>
        ${!market?'<p>Sélectionnez un marché autorisé dans le sélecteur du back-office.</p>':`
          ${data?.shipmentsError?'<p role="alert">Arrivages indisponibles : aucune réception déduite.</p>':''}
          ${scan&&!boxes.length?'<p role="status">COMBOX introuvable dans les manifestes chargés. Vérifiez la référence et le marché.</p>':''}
          ${tab==='receive'?receiveBody:handoverBody}
          ${blocked.length?`<p class="kmc-relay-v4-muted">${blocked.length} commande(s) hors parcours prépayé. ${marketReader()?'':`<a class="kmc-relay-v4-button" href="${esc(executionUrl(market,'cash'))}">Circuit historique</a>`}</p>`:''}
          ${data?.truncated?'<p class="kmc-relay-v4-muted">Affichage limité à 100 commandes par état ; recherchez une référence précise.</p>':''}
          <div class="kmc-relay-v4-secondary">${marketReader()?'':`<a class="kmc-relay-v4-button" href="${esc(executionUrl(market,'receive'))}">Réception locale</a>`}<a class="kmc-relay-v4-button" href="${esc(BASE+'?view=incidents&market='+market)}">Incidents et SAV</a>${marketReader()?'':`<a class="kmc-relay-v4-button" href="${BASE}?view=overview">Vue de secours</a>`}</div>`}</section>`};
  }
  async function loadV4(p,api){
    const requestedMarket=v4Market(p)||(marketReader()&&relayContext?.access?.allowedMarkets?.length===1?relayContext.access.allowedMarkets[0]:'');
    if(marketReader()&&requestedMarket&&!relayContext?.access?.allowedMarkets?.includes(requestedMarket)) return {orders:[],markets:[],selectedMarket:'',shipments:null,shipmentsError:true};
    const scopedQuery=market=>queryString({market,reference:String(p.search||'').slice(0,120),limit:100,projection:'live'});
    async function readOrders(market){
      const suffix=scopedQuery(market);
      const [available,collected,transit]=await Promise.all(['available','collected','shipped,in_transit'].map(status=>
        api('/api/relay/orders'+suffix+'&status='+encodeURIComponent(status))));
      return {all:[...(available.orders||[]),...(collected.orders||[]),...(transit.orders||[])],truncated:[available,collected,transit].some(x=>(x.orders||[]).length>=100)};
    }
    const result=await readOrders(requestedMarket);
    const markets=[...new Set(result.all.map(o=>o.market_code).filter(m=>/^[A-Z]{2}$/.test(String(m||''))))];
    const market=requestedMarket||(markets.length===1?markets[0]:'');
    let shipments=null,shipmentsError=false;
    if(market){
      try{shipments=await api('/api/admin/workspaces/operations/market/'+encodeURIComponent(market)+'/relay-shipments');}
      catch(_error){shipmentsError=true;}
    }
    const selected=result.all.find(o=>o.id===p.sel&&o.market_code===market);
    const detail=selected?await api('/api/relay/orders/'+encodeURIComponent(selected.id)+'?projection=live').catch(()=>null):null;
    return {orders:result.all,markets,selectedMarket:market,shipments,shipmentsError,detail,truncated:result.truncated};
  }

  const views = {
    v4:{tab:()=> 'flux',load:loadV4,render:renderV4,nav:()=>({crumbs:[],back:null})},
    overview:{
      tab:() => 'flux',
      async load(p, api) {
        const [dash, first, transit, detail, operational, queue] = await Promise.all([
          api('/api/relay/dashboard'),
          api('/api/relay/orders?status=available&limit=5&projection=live'),
          api('/api/relay/orders?status=in_transit&limit=5&projection=live'),
          p.sel ? api(`/api/relay/orders/${encodeURIComponent(p.sel)}?projection=live`).catch(() => null) : null,
          api('/api/relay/incidents').catch(() => ({ incidents:[] })),
          api('/api/relay/orders?status=shipped,in_transit,available&limit=12&projection=live'),
        ]);
        return { dash, first, transit, detail, operational, queue, fetched_at:dash?.generated_at || new Date().toISOString() };
      },
      render:renderOverview,
      nav:() => ({ crumbs:[], back:null }),
    },
    incidents:{
      tab:()=>'incidents',
      load:(_p,api)=>api('/api/relay/incidents'),
      render:renderIncidents,
      nav:()=>({crumbs:[],back:null}),
    },
    orders:{
      tab:p => listOf(p)==='collected'?'history':'flux',
      load:(p, api) => api(`/api/relay/orders${queryString({ status:listOf(p) === 'all' ? '' : listOf(p), market:v4Market(p), search:String(p.search||'').slice(0,120), limit:PAGE_SIZE, offset:offsetOf(p), projection:'live' })}`),
      render:renderOrders,
      nav:navOrders,
    },
    order:{
      tab:p => fromOf(p)==='collected'?'history':'flux',
      async load(p, api) {
        try {
          return await api(`/api/relay/orders/${encodeURIComponent(p.order || '')}?projection=live`);
        } catch (_error) {
          return { unavailable:true };
        }
      },
      render:renderOrder,
      nav:navOrder,
    },
  };

  const cockpit = kit.createCockpit({ basePath:BASE, domainLabel:'Relais', tabs:relayTabs(), views, defaultView:'v4', ownsNavigation:true });

  const incidentListeners=new WeakSet();
  function attachIncidentReporting(options){
    const root=options?.root;
    if(!root || incidentListeners.has(root))return;
    incidentListeners.add(root);
    root.addEventListener('submit',async event=>{
      const form=event.target?.closest?.('[data-relay-incident-form]');
      if(!form || !root.contains(form))return;
      event.preventDefault();
      const button=form.querySelector('button[type="submit"]');
      const feedback=form.querySelector('[data-relay-incident-feedback]');
      const type=form.querySelector('select[name="type"]')?.value;
      const description=form.querySelector('textarea[name="description"]')?.value?.trim();
      const orderId=form.getAttribute('data-order-id');
      if(!type || !description || !orderId){if(feedback)feedback.textContent='Compléter le type et la description.';return;}
      if(form.dataset.relayIncidentPending==='true')return;
      form.dataset.relayIncidentPending='true';
      if(button)button.disabled=true;
      if(feedback)feedback.textContent='Enregistrement…';
      try {
        const fetchFn=options.fetch || global.fetch.bind(global);
        const response=await fetchFn('/api/relay/orders/'+encodeURIComponent(orderId)+'/incident',{
          method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({type,description}),
        });
        const result=await response.json().catch(()=>({}));
        if(!response.ok)throw new Error(result.error||'Signalement refusé par les autorisations Relais.');
        form.reset();
        if(feedback)feedback.textContent='Signalement enregistré. Ouvrez Incidents & SAV pour le suivre.';
      } catch(error){
        if(feedback)feedback.textContent=error.message||'Enregistrement impossible.';
      } finally {
        delete form.dataset.relayIncidentPending;
        if(button)button.disabled=false;
      }
    });
  }

  global.KomerceCanonicalRelayLive = Object.freeze({
    mount:options => {
      relayViewer=options?.user||null;
      relayContext=options?.adminContext||null;
      setViewer(relayViewer);
      attachIncidentReporting(options);
      if(options?.root&&global.KomerceHubFocusToggle&&options.root.ownerDocument)global.KomerceHubFocusToggle.attach(options.root,options.root.ownerDocument);
      // Scanner téléphone partagé : un scan ouvre le manifeste de la KOMBOX par la navigation du cockpit (aucune mutation).
      if(options?.root&&global.KomerceHubPhoneScanner&&!options.root.__kmcRelayScanner){
        options.root.__kmcRelayScanner=true;
        global.KomerceHubPhoneScanner.attach(options.root,{onToggle:on=>{relayScannerOn=on;},onScan:raw=>{
          const code=String(raw||'').trim().toUpperCase();
          if(!code||!relayMarketNow)return null;
          const link=options.root.ownerDocument.createElement('a');link.href=v4Url(relayMarketNow,{box:code,tab:'receive'});link.setAttribute('data-cockpit-nav','');
          options.root.appendChild(link);link.click();link.remove();
          return {ok:true,message:'KOMBOX '+code+' ouverte'};
        }});
      }
      return cockpit.mount(options);
    },
    renderHtml:cockpit.renderHtml,
    listUrl,
    orderUrl,
  });
})(typeof window !== 'undefined' ? window : globalThis);
