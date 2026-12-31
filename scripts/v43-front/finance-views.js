/**
 * Rendu Finance & comptabilité V43 : affichage seul des valeurs projetées par le serveur (adaptateur). Aucune somme, aucun FX, aucun écart calculé ici.
 * Valeur absente ou lecture refusée = « Non disponible » (jamais zéro, jamais « conforme »). Classes de la référence V43 (v43.css).
 */
(function (root) {
  'use strict';
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = '<span class="muted" data-projection="non-projete">Non disponible</span>';
  const components = typeof module !== 'undefined' && module.exports ? require('../../public/dashboards/v43/v43-components') : root.V43Components;
  const TABS = components.FINANCE_TABS;
  const num = (v, cur) => { if (v == null) return NP; const n = Number(v); const t = Number.isFinite(n) ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n) : esc(v); return t + (cur ? ' ' + esc(cur) : ''); };
  const mon = m => (m ? num(m.amount, m.currency) : NP);
  const day = d => (d ? esc(String(d).slice(0, 10)) : NP);
  const STATE = { DECLARED: 'Déclaré', AWAITING_PROOF: 'Preuve attendue', TO_CONTROL: 'À contrôler', ACCEPTED: 'Transfert accepté', ACCEPTED_PARTIAL: 'Transfert partiel accepté', REFUSED: 'Refusée', CLOSED: 'Réception finale contrôlée', CONTROL_REJECTED: 'Contrôle rejeté', pending: 'En attente', verified: 'Vérifié', disputed: 'Contesté', PAID: 'Payé', ISSUED: 'Émise', OUTSTANDING: 'Dû', requires_action: 'À traiter' };
  const st = s => (s == null ? NP : esc(STATE[s] || s));
  const tbl = (cols, rows) => {
    const shell=isV44Shell();
    const numeric=label=>/^(Montant(?: |$)|EUR(?: |$)|KMF(?: |$)|Mouvements$|Déclaré$|Reçu$|Contrôlé$|Écart$|Garde$|Reste dû)/.test(label);
    const cell=(tag,value,i)=>'<'+tag+(shell?(tag==='th'?' scope="col"':' data-label="'+esc(cols[i])+'"')+(numeric(cols[i])?' class="km-number"':''):'')+'>'+value+'</'+tag+'>';
    return '<div class="sheet'+(shell?' km-business-register':'')+'"><table class="table'+(shell?' km-business-table':'')+'"><thead><tr>'+cols.map((c,i)=>cell('th',esc(c),i)).join('')+'</tr></thead><tbody>'+
      (rows.length?rows.map(r=>'<tr>'+r.map((c,i)=>cell('td',c,i)).join('')+'</tr>').join(''):'<tr><td colspan="'+cols.length+'">Aucune ligne</td></tr>')+'</tbody></table></div>';
  };
  const panel = components.panel;
  const isV44Shell=()=>root.parent!==root&&root.location&&new URLSearchParams(root.location.search||'').get('v44_shell')==='1';
  function canOpenOrder(s,reference){
    if(typeof reference!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(reference)||!/^[A-Z]{2}$/.test(s.market||'')||!s.caps?.destinations?.includes('orders'))return false;
    const authorized=s.caps.role==='admin'&&s.caps.central===true||s.caps.role==='market_operator'&&s.caps.markets?.some(m=>m.market_code===s.market&&['finance.read','dashboard.market.read','operations.read'].every(k=>m.capabilities?.includes(k)));
    if(!authorized)return false;
    const w=s.workspace?.market===s.market?s.workspace:null;
    return [w?.uncollected,w?.collections,s.refunds?.rows].some(rows=>Array.isArray(rows)&&rows.some(row=>row.order===reference));
  }
  const orderLink=(s,ref)=>isV44Shell()&&canOpenOrder(s,ref)
    ? '<button type="button" class="link km-record-identity" data-finance-order-ref="'+esc(ref)+'" data-order-market="'+esc(s.market)+'">'+esc(ref)+'</button>' : esc(ref);
  const np = (msg) => '<div class="note" data-projection="non-projete">Non disponible : ' + esc(msg) + '</div>';
  const kpi = (l, v, sub) => '<div class="card"><div class="label">' + esc(l) + '</div><b>' + v + '</b>' + (sub ? '<div class="muted">' + esc(sub) + '</div>' : '') + '</div>';
  function journal(s) {
    if (!s.rights.journal) return panel('Journal & pièces', np('le journal financier n’est pas accessible à ce rôle.'));
    const j = s.journal; if (!j.summary && !j.movements && !j.documents) return panel('Journal & pièces', np('lecture du journal non fournie pour ce marché.'));
    const sm = j.summary;
    return (sm ? panel('Flux par catégorie et état', (sm.complete ? '' : '<div class="note">Montants EUR incomplets : ' + esc(sm.unavailable) + ' mouvement(s) sans conversion (comptés à part, jamais à zéro).</div>')
      + tbl(['Sens', 'Catégorie', 'État', 'Mouvements', 'EUR connus', 'Devises natives'], sm.lines.map(l => [esc(l.direction), esc(l.label), esc(l.state), esc(l.movements), num(l.eur, 'EUR'), l.native.map(n => num(n.total, n.currency)).join(' · ')]))
      + '<h3>Niveaux de coût (ECO reste l’autorité)</h3>' + tbl(['Niveau', 'Libellé', 'Source'], sm.levels.map(c => [esc(c.level), esc(c.label), c.sourceMissing ? NP : 'Source disponible']))) : panel('Flux par catégorie', np('synthèse du journal non fournie.')))
      + (j.movements ? panel('Mouvements', tbl(['Date', 'Catégorie', 'État', 'Montant natif', 'EUR', 'Pièces', 'Référence'], j.movements.rows.map(m => [day(m.at), esc(m.label), esc(m.state), mon(m.native), m.eur == null ? NP : num(m.eur, 'EUR'), esc(m.documents == null ? '—' : m.documents), esc(m.reference || '—')])) + '<p class="muted">' + esc(j.movements.rows.length) + ' sur ' + esc(j.movements.total) + ' mouvements.</p>') : '')
      + (j.documents ? panel('Pièces', tbl(['Date', 'Catégorie', 'Type', 'Référence', 'Montant'], j.documents.documents.map(d => [day(d.at), esc(d.label), esc(d.kind), esc(d.ref), mon(d.native)]))
        + '<h3>Décaissements réglés sans pièce</h3>' + tbl(['Date', 'Catégorie', 'Référence', 'Montant'], j.documents.missing.map(d => [day(d.at), esc(d.label), esc(d.reference || '—'), mon(d.native)]))) : '');
  }
  function valider(s) {
    const w = s.workspace, parts = [];
    if (s.role === 'finance' && s.caps?.financePosting === true) parts.push('<details class="panel" data-v43-finance-legacy="supplier"'+(s.v44Post?' open':'')+'><summary>' + (s.v44Post ? 'Paiements fournisseurs à traiter' : 'Autres actions — règlements fournisseurs') + '</summary><section id="v43-supplier-payments" aria-label="Règlements fournisseurs"><p class="muted">Ouvrez ce panneau pour lire la file Finance.</p></section></details>');
    if (s.market === 'ALL') return parts.join('');
    // In the V44 posting workspace, these are secondary read-only queues;
    // the selected supplier settlement is the principal action.
    const primaryCount=parts.length;
    parts.push(s.rights.central ? (s.settlements ? panel('Règlements de marché', tbl(['Montant', 'État', 'Source', 'Demandé', 'Payé', 'Référence de paiement', 'Reçu'], s.settlements.rows.map(r => [mon(r.amount), st(r.status), esc(r.source || '—'), day(r.requestedAt), day(r.paidAt), esc(r.paymentReference || '—'), day(r.receivedAt)]))) : panel('Règlements de marché', np('lecture non fournie par le serveur.'))) : panel('Règlements de marché', np('réservés à la finance centrale.')));
    parts.push(w ? panel('Transferts de garde à traiter', tbl(['Référence', 'État', 'Déclaré', 'Reçu', 'Contrôlé', 'De', 'Vers', 'Destination', 'Preuve / motif'], w.transfers.map(t => [esc(t.ref), st(t.status), mon(t.amount), mon(t.received), mon(t.controlled), esc(t.from || '—'), esc(t.to || '—'), esc(t.destination || '—'), esc(t.proof || t.refusal || '—')]))) : '');
    if(s.v44Post&&s.role==='finance'&&primaryCount&&parts.length>primaryCount)return parts.slice(0,primaryCount).join('')+'<details class="panel"><summary>Suivi des règlements marché et des transferts de garde</summary>'+parts.slice(primaryCount).join('')+'</details>';
    return parts.join('');
  }
  function rapprochements(s) {
    const w = s.workspace, parts = [];
    if (w) { const r = w.reconciliation; parts.push(panel('Rapprochement du cash', '<div class="grid">' + kpi('Attendu', mon(r.expected)) + kpi('Encaissé', mon(r.collected)) + kpi('Écart de collecte', mon(r.gap), 'Calculé par le serveur') + kpi('En attente de dépôt', mon(r.awaiting)) + '</div>')); parts.push(panel('Commandes cash non encaissées', tbl(['Commande', 'Montant', 'État', 'Créée', 'Relais'], w.uncollected.map(u => [orderLink(s,u.order), mon(u.amount), esc(u.status || '—'), day(u.at), esc(u.relay || '—')])))); }
    const rc = s.journal.reconciliation;
    parts.push(s.rights.journal ? (rc ? panel('Journal contre sources', tbl(['Contrôle', 'Journal', 'Source', 'Résultat'], rc.checks.map(c => [esc(c.name || '—'), num(c.journal), num(c.source), c.ok ? 'Concordant' : 'Écart à traiter']))) : panel('Journal contre sources', np('lecture non fournie.'))) : panel('Journal contre sources', np('non accessible à ce rôle.')));
    return parts.join('');
  }
  function factures(s) {
    if (!s.rights.central) return panel('Détail · refacturation Hub', np('réservée à la finance centrale.'));
    const h = s.hubInvoice; if (!h) return panel('Détail · refacturation Hub', np('lecture non fournie par le serveur.'));
    const i = h.invoice;
    return panel('Détail · refacturation Hub · mois courant', '<p class="muted">Base analytique ECO, distincte du journal et du règlement. Aucune facture n’est émise ici.</p>'
      + (i ? tbl(['Facture', 'Montant KMF', 'Réglée', 'Référence', 'Reste dû KMF'], [[st(i.status), num(i.amountKmf, 'KMF'), day(i.paidAt), esc(i.reference || '—'), num(i.outstanding, 'KMF')]]) : tbl(['Relevé', 'Total KMF', 'Couverture', 'Émissible'], [[h.statement ? 'Relevé interne' : NP, h.statement ? num(h.statement.totalKmf, 'KMF') : NP, h.statement ? esc(h.statement.coverage || '—') : NP, h.canIssue ? 'Oui' : 'Non']])));
  }
  const simpleTableLocal = (cols, rows) => tbl(cols, rows.map(r => r.map(esc)));
  const MON_ZERO = { amount: '0', currency: 'KMF' };
  const plain = v => String(v == null ? '' : v);
  const npText = 'Non disponible';
  const moneyText = m => (m ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(Number(m.amount)) + (m.currency ? ' ' + m.currency : '') : null);
  /** Une seule valeur par rôle de détenteur (aucune somme côté front) : liste vide = 0 (liste complète du serveur), un détenteur = son solde, plusieurs = non disponible. */
  function holderBalance(w, pred) {
    const hs = w.holders.filter(pred);
    if (hs.length === 0) return { ...MON_ZERO, currency: w.summary.held?.currency || MON_ZERO.currency };
    return hs.length === 1 && hs[0].balance ? hs[0].balance : null;
  }
  function cashSnapshot(s) {
    const w = s.workspace; if (!w) return null;
    const isRelay = h => h.role === 'agent_relais';
    return {
      // transferRows is capped: even an empty list cannot attest a market total.
      balances: { relay: w.relayScoped?w.summary.held:holderBalance(w, isRelay),
        collector: w.relayScoped?null:holderBalance(w, h => !isRelay(h)),
        final: null, controlled: w.relayScoped?null:w.summary.closed },
      rows: w.transfers.map(t => ({ id: plain(t.ref || '—'), from: plain(t.from || '—'), to: plain(t.to || t.destination || '—'), state: t.status || '', proof: plain(t.proof), reason: t.refusal ? plain(t.refusal) : '',
        receiptProof: '', controlProof: '', amount: t.amount, accepted: t.received || null })),
      cash: [], hold: {}, legacy: false };
  }
  // Relay session balances and remittances, not central accounting.
  function relayCustody(s) {
    const w=s.workspace;
    if(s.role!=='agent_relais'||!w?.relayScoped||w.market!==s.market)return panel('Garde cash',np('lecture du relais non fournie.'));
    const movements=w.transfers.map(t=>{
      const proof=[t.proof?'<p>Justificatif : '+esc(t.proof)+'</p>':'',t.refusal?'<p>Motif : '+esc(t.refusal)+'</p>':'',
        '<p>Remettant : '+esc(t.from||'—')+'</p><p>Destinataire : '+esc(t.to||t.destination||'—')+'</p>'].join('');
      return [esc(t.ref||'—'),day(t.at),st(t.status),mon(t.amount),mon(t.received),
        '<details class="v44-cash-proof"><summary>Justificatif</summary>'+proof+'</details>'];
    });
    return panel('Espèces sous ma garde','<div class="grid v44-relay-balance">'+kpi('Solde de ma session',mon(w.summary.held),'Lecture serveur')+'</div>')+
      panel('Mes remises et mouvements',tbl(['Référence','Date','État','Déclaré','Reçu','Détail'],movements))+
      '<details class="v44-cash-proof"><summary>Périmètre et limites de lecture</summary><p>Les soldes des autres détenteurs, le contrôle final agrégé et l’attribution par commande ne sont pas projetés pour cette session.</p><p>Une remise déclarée ne vaut pas contrôle final. Les lignes présentées ne constituent pas une attestation exhaustive.</p></details>';
  }
  const ROLES = { agent_relais:'Agent relais', agent_hub:'Agent Hub', agent_transitaire:'Transitaire', market_operator:'Responsable de marché', finance:'Finance', admin:'Direction' };
  function holdersTable(w) {
    return tbl(['Détenteur', 'Rôle', 'Garde', 'Depuis', 'Plafond', 'Retard'], w.holders.map(h => [esc(h.name || '—'), esc(ROLES[h.role] || h.role || '—'), mon(h.balance), day(h.since), h.overCeiling ? 'Au-dessus' : 'Dans la limite', h.overdue ? 'En retard' : 'À jour']));
  }
  function custodyExtras(s) {
    const w = s.workspace, x = w.summary;
    return panel('Signaux de garde', '<div class="grid">' + kpi('Transferts à traiter', x.transfersToAct == null ? NP : esc(x.transfersToAct)) + kpi('Détenteurs au-dessus du plafond', x.overCeiling == null ? NP : esc(x.overCeiling)) + kpi('Détenteurs en retard', x.overdue == null ? NP : esc(x.overdue)) + kpi('Dépôts historiques à régulariser', x.legacy == null ? NP : esc(x.legacy)) + '</div>')
      + panel('Contrôle des réceptions', tbl(['Référence', 'État', 'Reçu', 'Contrôlé', 'Écart', 'Motif'], w.transfers.map(t => [esc(t.ref || '—'), st(t.status), mon(t.received), mon(t.controlled), mon(t.discrepancy), esc(t.refusal || '—')])))
      + panel('Garde par détenteur', holdersTable(w))
      + panel('Dépôts historiques', tbl(['Référence', 'Montant', 'Mode', 'État', 'Date', 'Relais', 'Agent'], w.deposits.map(d => [esc(d.ref), mon(d.amount), esc(d.method || '—'), st(d.status), day(d.at), esc(d.relay || '—'), esc(d.agent || '—')])))
      + panel('Encaissements', tbl(['Commande', 'Montant', 'Date', 'Relais'], w.collections.map(c => [orderLink(s,c.order), mon(c.amount), day(c.at), esc(c.relay || '—')])));
  }
  function pspBody(s, period, simpleTable, cols) {
    if (!s.rights.central) return np('les transactions PSP sont réservées à la finance centrale.');
    const monthInput = '<label class="pill">Mois <input type="month" id="psp-month" value="' + esc(period || '') + '"></label>';
    if (!s.psp) return np('lecture PSP non fournie par le serveur.') + '<div class="toolbar">' + monthInput + '</div>';
    const p = s.psp;
    const paging = Number.isInteger(p.page) && Number.isInteger(p.totalPages) && Number.isInteger(p.totalCount)
      ? '<div class="toolbar"><span class="muted">' + esc(p.totalCount) + ' commandes du mois · page ' + esc(p.totalPages === 0 ? 0 : p.page) + ' / ' + esc(p.totalPages) + '</span><button data-psp-page="' + esc(p.page - 1) + '"' + (p.page <= 1 ? ' disabled' : '') + '>Précédent</button><button data-psp-page="' + esc(p.page + 1) + '"' + (p.page >= p.totalPages ? ' disabled' : '') + '>Suivant</button></div>' : '';
    const fmt = (v, c) => (v == null ? npText : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(Number(v)) + ' ' + c);
    const rows = p.rows.map(r => [r.reference, 'EUR', r.error ? 'Erreur PSP' : (r.status || npText)]);
    const wide = p.rows.map(r => [r.reference, 'EUR', r.error ? 'Erreur PSP' : (r.status || npText), fmt(r.eur, 'EUR'), r.error ? 'Erreur PSP' : fmt(r.pspEur, 'EUR'), r.at ? String(r.at).slice(0, 10) : npText]);
    const scopeNote = '<p class="muted">Marché '+esc(s.market)+' · commandes Stripe actuellement payées, créées durant le mois UTC (hors simulation). Montants Komerce d’origine en EUR, non recalculés. La base comptable historique KMF n’est pas le montant natif du marché. Ce n’est pas le relevé bancaire du mois.</p>';
    if (cols.length > 3) return scopeNote + simpleTable(cols, wide) + '<div class="toolbar">'+monthInput+'</div>' + paging;
    // Table de la référence d'abord (même position) ; contrôles propres au serveur (mois, totaux, pagination) sous la table.
    return scopeNote + simpleTable(cols, rows) + '<div class="toolbar">' + monthInput + '<span class="muted">Total commandes du mois : ' + num(p.totalEur, 'EUR') + ' · Base comptable historique : ' + num(p.totalKmf, 'KMF') + ' · ' + esc(p.month) + '/' + esc(p.year) + ' · le montant PSP est lu auprès du PSP, jamais recalculé ici.</span></div>' + paging;
  }
  function refundHistory(s) {
    if (!s.rights.journal || s.market === 'ALL') return '';
    const r = s.refunds;
    return panel('Remboursements finalisés · 30 jours', r
      ? '<p class="muted">Événements de remboursement finalisés · ' + day(r.from) + ' au ' + day(r.to)
        + (r.timezone ? ' · ' + esc(r.timezone) : '') + '. Montants de diagnostic KMF du serveur, pas des montants natifs du payeur.</p>'
        + '<div class="grid">' + kpi('Nombre finalisé', esc(r.count)) + kpi('Total finalisé (base KMF)', mon(r.total)) + '</div>'
        + tbl(['Commande', 'Montant (base KMF)', 'Mode', 'Finalisé'], r.rows.map(x => [orderLink(s,x.order), mon(x.amount), esc(x.method), day(x.at)]))
        + '<p class="muted">' + esc(r.rows.length) + ' sur ' + esc(r.count) + ' remboursements finalisés · 20 derniers maximum.</p>'
      : np('lecture des remboursements finalisés indisponible pour ce marché.'));
  }
  function refundEligible(s) {
    return s.caps?.role===s.role&&s.caps?.destinations?.includes('cash')&&
      (s.role==='admin'||s.role==='agent_relais'&&s.workspace?.relayScoped===true);
  }
  function refundActions(s) {
    return refundEligible(s)?panel('Opérations de remboursement','<p class="muted">'+(s.role==='admin'?'Parcours administrateur global, tous marchés.':'Remises d’espèces affectées à votre identité au relais.')+' Les actes restent soumis aux habilitations et activations serveur.</p><button class="primary" data-tab="Gérer les remboursements">Ouvrir les opérations de remboursement</button>'):'';
  }
  function refundWorkspace(s){
    if(!refundEligible(s))return panel('Remboursements',np('accès au parcours de remboursement non autorisé.'));
    return '<section class="panel" id="v43-refund-actions"><h2>Opérations de remboursement · '+(s.role==='admin'?'groupe':'mon relais')+'</h2><p class="muted">Les réservations, décisions et règlements sont distincts. Aucune relance aveugle après une réponse incertaine. Le virement Mobile Money se réalise dans le portail officiel.</p><p id="g8-env" class="muted">Vérification…</p><p id="g8-status" role="status">Chargement de la session…</p>'+
      (s.role==='admin'?'<a data-g6-sav-compensation-entry hidden href="/g6-sav-compensation.html" target="_top">Décisions SAV après reprise</a>':'')+
      '<div class="toolbar"><h3 id="g8-title">Obligations en attente</h3><button id="g8-refresh" type="button">Actualiser</button></div><div id="g8-list" aria-label="Remboursements disponibles"></div></section>';
  }
  function closing(s, now = new Date()) {
    if (!s.rights.journal || s.market === 'ALL') return panel('Clôtures & exports', np('journal non accessible pour ce périmètre.'));
    const rc = s.journal?.reconciliation;
    const eco = s.economicClosing;
    const labels = { CLOSED: 'Clôturé (ECO)', PROVISIONAL: 'Provisoire (ECO)', REOPENED: 'Réouvert (ECO)', NOT_RECONCILED: 'Non rapproché', MARKET_RESULT_NOT_RECONCILED: 'Non rapproché', UNAVAILABLE: 'Non disponible' };
    const close = panel('Clôtures', '<p class="muted">Aucune clôture comptable autonome attestée par ce poste. Le résultat et la décision économique restent dans ECO.</p>'
      + (eco ? '<p>État économique · période ' + esc(eco.periodStart) + ' : ' + esc(labels[eco.status] || eco.status) + '</p>' : np('état économique non fourni.'))
      + (s.caps?.destinations?.includes('eco') ? '<button data-km-nav="eco">Consulter Prix & économie</button>' : ''));
    const control = panel('Journal contre sources · historique du marché', rc && rc.checks.length
      ? '<p class="muted">Contrôle des sources, toutes périodes. Un rapprochement concordant ne vaut pas clôture.</p>'
        + tbl(['Contrôle','Journal','Source','Résultat'], rc.checks.map(c => [esc(c.name || '—'),num(c.journal),num(c.source),c.ok?'Concordant':'Écart à traiter']))
      : np('rapprochement non disponible.'));
    const admin = s.role === 'admin' && s.caps?.role === 'admin' && s.caps?.destinations?.includes('cash') && /^[A-Z]{2}$/.test(s.market);
    const y=now.getUTCFullYear(),m=now.getUTCMonth(),from=new Date(Date.UTC(y,m,1)).toISOString().slice(0,10),to=new Date(Date.UTC(y,m+1,1)).toISOString().slice(0,10);
    const exp = panel('Export du journal', admin
      ? '<p class="muted">CSV des mouvements de '+esc(s.market)+' uniquement, toutes natures et états. Montants natifs et EUR attestés, sans calcul. Période UTC, fin exclue, 366 jours / 10 000 mouvements maximum. Ce fichier n’est pas un bilan ni une clôture.</p>'
        + '<form class="v4-form" method="get" target="_blank" action="/api/admin/workspaces/accounting/market/'+esc(s.market)+'/journal/movements"><input type="hidden" name="format" value="csv"><label>Du (inclus) <input name="from" type="date" required value="'+from+'"></label><label>Au (exclu) <input name="to" type="date" required value="'+to+'"></label><button class="primary" type="submit">Exporter le journal CSV</button></form>'
      : '<p class="muted">Export réservé à l’administrateur. Les lectures du journal restent accessibles suivant les droits du marché.</p>');
    const commercial = admin?panel('Exports commerciaux historiques · groupe',
      '<p class="muted">Tous marchés, indépendamment du marché affiché. Commandes créées durant le mois UTC, hors simulation. Le CSV contient les données de commande et les coordonnées client autorisées aux administrateurs. Le PDF est une synthèse commerciale, pas un résultat ECO ni une clôture.</p>'+
      '<form class="v4-form" method="get" target="_blank" action="/api/admin/finance/export"><input type="hidden" name="scope" value="global"><label>Mois (1–12) <input name="month" type="number" min="1" max="12" required value="'+(m+1)+'"></label><label>Année <input name="year" type="number" min="2024" max="2099" required value="'+y+'"></label><button class="primary" type="submit">Exporter les commandes CSV · groupe</button><button type="submit" formaction="/api/admin/finance/report">Synthèse commerciale PDF · groupe</button></form>'):'';
    return close+control+exp+commercial;
  }
  function tabExtras(s, tab) {
    return tab === 'À valider' ? refundHistory(s) + refundActions(s) : '';
  }
  function reconciliationState(s, tab) {
    if (tab === 'Clôtures & exports') return npText;
    const rc = s.journal && s.journal.reconciliation;
    return rc ? (rc.ok ? 'Concordant' : 'Écart à traiter') : npText;
  }
  function env(s, tab, period) {
    const w = s.workspace, cur = s.customerCash && s.customerCash.native[0] && s.customerCash.native[0].currency;
    const name = s.market === 'ALL' ? (s.role === 'admin' ? 'Tous les marchés' : 'Finance centrale') : w && w.market ? plain(w.marketName || w.market) : s.market;
    const value = () => { const c = s.customerCash; return c && c.native.length ? c.native.map(mon).join(' · ') : c && c.empty ? 'Aucun' : NP; };
    return {
      role: s.role, market: s.market, tab, kpiVisible: s.rights.journal, period: '30 jours', rights: { [s.role]: s.caps ? (s.caps.destinations || []).concat(s.caps.contextual || []) : [] }, markets: { [s.market]: [name, cur || ''] }, visible: s.market === 'ALL' ? [] : [s.market],
      scopeLabel: () => esc(name) + (cur ? ' · ' + esc(cur) : ''),
      metric: ['Encaissements nets attestés', value, s.customerCash?.empty ? 'Le journal financier ne contient aucun encaissement sur la période' : 'Inscrits au journal financier, liste non exhaustive'], kpiFreshness: () => '',
      notProjected: np, refunds: null, supplierPayments: () => valider(s), pspBody: (simpleTable, cols) => pspBody(s, period, simpleTable, cols),
      reconciliationState: t => reconciliationState(s, t), tabExtras: t => tabExtras(s, t),
      billing: () => '', closing: () => closing(s), cashSnapshot: () => cashSnapshot(s), custodyExtras: () => '',
      money: m => (m == null ? NP : (typeof m === 'object' ? mon(m) : esc(m))), identity: new Proxy({}, { get: (_, k) => String(k) }),
      stateLabels: new Proxy({}, { get: (_, k) => STATE[k] || String(k) }), attribution: null,
    };
  }
  const DETAILS = {
    'Politique de caisse': () => '<div id="rm-cash-policy"><p class="muted">Lecture de la politique…</p></div>',
    'Journal & pièces': journal,
    'Détail PSP': (s, period) => (s.rights.central ? panel('Détail · transactions PSP', pspBody(s, period, components.simpleTable || simpleTableLocal, ['Capture', 'Devise', 'État', 'Montant Komerce EUR', 'Montant PSP EUR', 'Date'])) : panel('Détail · transactions PSP', np('réservées à la finance centrale.'))),
    'Détail de la garde': s => (s.workspace ? custodyExtras(s) : panel('Garde cash', np('lecture non fournie.'))),
    'Gérer les remises': s => s.workspace && s.market !== 'ALL' ? '<details class="panel" data-v43-finance-legacy="custody"'+(s.v44Post&&['finance','agent_relais'].includes(s.role)?' open':'')+'><summary>'+(s.v44Post&&['finance','agent_relais'].includes(s.role)?'Remises de garde':'Autres actions — remises')+'</summary><div id="v43-custody-actions"><p class="muted">Ouvrez ce panneau pour lire les habilitations de garde.</p></div></details>' : panel('Garde cash', np('marché et lecture de garde requis.')),
    'Détail des rapprochements': rapprochements,
    'Gérer les remboursements': refundWorkspace,
    'Détail de la refacturation': factures,
    'Contre-écritures de garde': s => root.V43CustodyReversalActions?.eligible(s) ? '<section class="panel" id="v43-custody-reversal-actions"><p class="muted">Lecture des preuves de garde…</p></section>' : panel('Contre-écritures de garde', np('décision centrale requise.')),
    'Gérer les règlements marché': s => root.V43MarketSettlementActions?.eligible(s) ? '<section class="panel" id="v43-market-settlement-actions"><p class="muted">Lecture des règlements…</p></section>' : panel('Règlements marché', np('marché et habilitation requis.')),
    'Gérer les factures Hub': s => s.market !== 'ALL' && (s.role === 'admin' || (s.role === 'finance' && s.caps?.financePosting === true)) ? '<section class="panel" id="v43-hub-invoice-actions"><p class="muted">Lecture du relevé…</p></section>' : panel('Factures Hub', np('actes réservés au poste central.')),
  };
  function postContext(s, tab) {
    if (!s.caps?.destinations?.includes('cash') || !['finance','agent_relais'].includes(s.role)) return null;
    const descriptions = {
      'Synthèse':'Consulter les flux attestés, sans confondre encaissement et garde.',
      'À valider':'Identifier les opérations à traiter selon les habilitations de votre session.',
      'Garde cash':'Suivre la garde et les remises. Une remise déclarée ne vaut pas contrôle final.',
      'PSP':'Consulter les transactions attestées par les lecteurs autorisés.',
      'Rapprochements':'Contrôler les écarts entre les sources disponibles.',
      'Factures internes Hub':'Distinguer refacturation, journal et règlement.',
      'Clôtures & exports':'Consulter les contrôles et les preuves de clôture.',
      'Journal & pièces':'Consulter les mouvements et leurs justificatifs.',
      'Gérer les remises':'Ouvrir les gestes de garde autorisés sur le marché.',
      'Gérer les remboursements':'Suivre les opérations de remboursement autorisées.',
    };
    return { title: s.role === 'agent_relais' ? 'Caisse relais' : 'Poste finance', description: descriptions[tab] || 'Consulter le dossier et les opérations disponibles dans ce périmètre.' };
  }
  // V44 Finance: one functional menu in the shell, contextual navigation only
  // inside the current section. Reuse the native tabs, readers and writer mounts.
  function financePostGroups(s) {
    const posting = s.caps?.financePosting === true;
    const scoped = s.market !== 'ALL';
    const marketAccess = !!s.caps?.financeMarkets?.length;
    const groups = [
      {id:'post', title:'Mon poste', tabs: posting ? ['À valider'] : ['Synthèse']},
      {id:'operations', title:'Mes opérations', tabs: marketAccess ? ['Garde cash', ...(posting?['Synthèse']:['À valider']), ...(s.rights.central?['PSP','Factures internes Hub']:[]), 'Détail de la garde'] : []},
      {id:'exceptions', title:'Mes exceptions', tabs: marketAccess ? ['Rapprochements'] : []},
      {id:'history', title:'Mon historique', tabs: marketAccess && s.rights.journal ? ['Journal & pièces','Clôtures & exports'] : []},
    ];
    const work=groups[0].tabs;
    if (scoped && s.workspace) work.push('Gérer les remises');
    if (root.V43CustodyReversalActions?.eligible(s)) work.push('Contre-écritures de garde');
    if (root.V43MarketSettlementActions?.eligible(s)) work.push('Gérer les règlements marché');
    if (scoped && posting) work.push('Gérer les factures Hub');
    if (refundEligible(s)) work.push('Gérer les remboursements');
    return groups;
  }
  function contentOf(s,tab,period,ref) {
    if(tab==='À valider') return valider(s);
    if(tab==='Synthèse') return ref.kpi();
    if(tab==='Rapprochements'||tab==='Détail des rapprochements') return rapprochements(s);
    if(tab==='PSP'||tab==='Détail PSP') return DETAILS['Détail PSP'](s,period);
    if(tab==='Factures internes Hub'||tab==='Détail de la refacturation') return factures(s);
    if(tab==='Journal & pièces') return journal(s)+refundHistory(s);
    if(tab==='Clôtures & exports') return closing(s);
    return DETAILS[tab] ? DETAILS[tab](s,period) : ref.body();
  }
  // Supervision (Direction, responsable de marché) : trois onglets canoniques, chaque geste existant dans une rubrique.
  // Les libellés techniques (data-tab) restent ceux du chargeur ; l'empreinte (data-geste) est stable et testée.
  const RUBRICS = {
    'Synthèse': ['finance.situation','Situation'],
    'Garde cash': ['finance.garde','Garde des espèces'],
    'À valider': ['finance.valider','À valider'],
    'Gérer les remises': ['finance.remises','Remises et dépôts'],
    'Gérer les règlements marché': ['finance.reglements','Règlements marché'],
    'Gérer les remboursements': ['finance.remboursements','Remboursements'],
    'PSP': ['finance.psp','Paiements en ligne'],
    'Factures internes Hub': ['finance.factures','Relevé Hub'],
    'Gérer les factures Hub': ['finance.factures-gerer','Factures Hub'],
    'Contre-écritures de garde': ['finance.contre-ecritures','Contre-écritures'],
    'Politique de caisse': ['finance.politique','Politique de caisse'],
    'Rapprochements': ['finance.rapprochements','Rapprochements'],
    'Journal & pièces': ['finance.journal','Journal & pièces'],
    'Clôtures & exports': ['finance.clotures','Clôtures & exports'],
  };
  function supervisionSections(s) {
    const treasury=['Garde cash','À valider'];
    if(s.workspace) treasury.push('Gérer les remises');
    if(root.V43MarketSettlementActions?.eligible(s)) treasury.push('Gérer les règlements marché');
    if(refundEligible(s)) treasury.push('Gérer les remboursements');
    if(s.rights.central) treasury.push('PSP');
    // Le relevé Hub du mois est lu et géré au même endroit ; sans droit de gestion, il reste en lecture.
    if(s.role==='admin') treasury.push('Gérer les factures Hub'); else if(s.rights.central) treasury.push('Factures internes Hub');
    if(root.V43CustodyReversalActions?.eligible(s)) treasury.push('Contre-écritures de garde');
    if(root.V44CashPolicyActions?.eligible(s.caps,s.market)) treasury.push('Politique de caisse');
    return [
      {id:'situation',title:'Situation',tabs:['Synthèse']},
      {id:'tresorerie',title:'Trésorerie',tabs:treasury},
      {id:'journal',title:'Journal & rapprochement',tabs:['Rapprochements',...(s.rights.journal?['Journal & pièces']:[]),'Clôtures & exports']},
    ];
  }
  // Compteurs et montants fournis par le serveur, jamais déduits ici ; une lecture absente reste « Non disponible ».
  function situation(s) {
    const w=s.workspace, x=w?.summary, c=s.customerCash;
    const cash=c?.native.length?c.native.map(mon).join(' · '):c?.empty?'Aucun':NP;
    const access=(label,value,tab,hint)=>'<button type="button" class="km-access" data-tab="'+esc(tab)+'"><span>'+esc(label)+'<small>'+esc(hint)+' →</small></span><strong>'+value+'</strong></button>';
    const count=v=>v==null?NP:esc(v);
    const accesses='<div class="km-accesses">'+access('Transferts à traiter',count(x?.transfersToAct),'À valider','Voir les dossiers')
      +access('Détenteurs en retard',count(x?.overdue),'Garde cash','Voir les détenteurs')
      +access('Espèces gardées',x?.held?mon(x.held):NP,'Garde cash','Voir qui les détient')
      +(s.rights.journal?access('Encaissements nets · 30 jours',cash,'Journal & pièces','Ouvrir le journal'):'')+'</div>';
    const rows=(w?.transfers||[]).map(t=>[esc(t.ref||'—')+'<div class="sub">'+esc([t.from,t.to||t.destination].filter(Boolean).join(' → ')||'—')+'</div>',mon(t.amount),st(t.status),day(t.at),
      '<button type="button" class="link" data-tab="Gérer les remises">Ouvrir</button>']);
    return accesses+panel('Dossiers à suivre',!w?np('lecture non fournie.'):rows.length?tbl(['Remise / référence','Montant','État','Date','Action'],rows):'<p class="muted">Aucune remise dans ce périmètre.</p>')
      +(w?.holders?.length?panel('Qui détient l’argent',holdersTable(w)):'');
  }
  const GUIDE = {
    'Synthèse':['Où en est l’argent ?','Cette page dit ce qui attend un geste et qui détient les espèces.'],
    'Garde cash':['Suivre la garde','Chaque montant a un détenteur. Une remise déclarée ne vaut pas contrôle.',['Repérez un retard ou un plafond dépassé.','Demandez la remise au détenteur.','Contrôlez-la dans « Remises et dépôts ».']],
    'À valider':['Valider','Vérifiez le montant et la preuve avant tout geste.',['Comparez déclaré et reçu.','Ouvrez « Remises et dépôts » pour agir.']],
    'Gérer les remises':['Remises et dépôts','Le geste se fait ici, avec sa preuve.',['Choisissez la remise.','Indiquez le montant réellement reçu.','Joignez la référence de preuve.']],
    'Gérer les règlements marché':['Règlements marché','La consignation constate un paiement déjà fait. Elle ne paie rien.'],
    'Gérer les remboursements':['Remboursements','Décision et règlement sont deux étapes distinctes.'],
    'PSP':['Paiements en ligne','Comparez le montant de la commande à celui du prestataire, mois par mois.'],
    'Factures internes Hub':['Relevé Hub','Lecture du mois en cours.'],
    'Gérer les factures Hub':['Factures Hub','L’émission fige le relevé du mois. Vérifiez sa couverture avant.'],
    'Contre-écritures de garde':['Contre-écritures','Le fait d’origine n’est jamais effacé : il est corrigé et motivé.'],
    'Politique de caisse':['Politique de caisse','Elle s’applique à tout votre marché dès l’enregistrement.'],
    'Rapprochements':['Rapprocher','Un écart se corrige dans sa source, jamais ici.',['Repérez les lignes « Écart à traiter ».','Ouvrez la commande ou la remise concernée.']],
    'Journal & pièces':['Journal','Lecture seule. Cherchez surtout les décaissements sans pièce.'],
    'Clôtures & exports':['Clôtures et exports','La clôture économique se fait dans l’Atelier économique.'],
  };
  /** Prochain geste d'après les compteurs du serveur ; sans signal, aucune urgence n'est inventée. */
  function guideFor(s,tab) {
    const [titre,texte,etapes]=GUIDE[tab]||[]; if(!titre)return null;
    const x=s.workspace?.summary;
    const suite=Number(x?.transfersToAct)>0?{libelle:'Traiter les transferts ('+x.transfersToAct+')',geste:'finance.valider'}
      :Number(x?.overdue)>0?{libelle:'Voir les détenteurs en retard ('+x.overdue+')',geste:'finance.garde'}:null;
    return {titre,texte:texte+(tab==='Synthèse'&&x&&!suite?' Rien n’attend de geste pour l’instant.':''),etapes,suite:suite&&suite.geste!==RUBRICS[tab]?.[0]?suite:null};
  }
  function renderSupervision(el,s,tab,period,ref,heading) {
    const sections=supervisionSections(s), current=sections.find(g=>g.tabs.includes(tab))||sections[0];
    const mark=t=>' data-tab="'+esc(t)+'" data-geste="'+RUBRICS[t][0]+'"';
    const nav='<nav class="tabs" aria-label="Finance">'+sections.map(g=>'<button type="button" data-tab="'+esc(g.tabs[0])+'" data-geste="finance.onglet.'+g.id+'"'+(g===current?' class="on" aria-current="page"':'')+'>'+esc(g.title)+'</button>').join('')+'</nav>';
    const rubrics=current.tabs.length>1?'<nav class="km-rubrics" aria-label="Rubriques · '+esc(current.title)+'">'+current.tabs.map(t=>'<button type="button"'+mark(t)+(t===tab?' aria-current="page"':'')+'>'+esc(RUBRICS[t][1])+'</button>').join('')+'</nav>':'';
    // Le shell ouvre une rubrique par son libellé natif, y compris hors de la section affichée.
    const routing='<div hidden aria-hidden="true" data-v44-finance-routing>'+sections.filter(g=>g!==current).flatMap(g=>g.tabs).map(t=>'<button type="button"'+mark(t)+'></button>').join('')+'</div>';
    const body=tab==='Synthèse'?situation(s):tab==='Garde cash'?DETAILS['Détail de la garde'](s):contentOf(s,tab,period,ref);
    el.innerHTML=heading+nav+rubrics+routing+'<div class="km-work"><div data-v44-finance-content>'+body+'</div><section class="panel km-assistant" role="complementary" hidden></section></div>';
    const slot=el.ownerDocument?.createElement('span');
    if(slot){el.querySelector('.heading')?.append(slot);root.KomerceAssistant?.mount({scope:el,slot,panel:el.querySelector('.km-assistant'),guide:guideFor(s,tab)});}
    el.dataset.v44Finance='';
    el.dataset.v44MockView=tab;
    const panelHost=el.querySelector('details[data-v43-finance-legacy="custody"]');
    if(panelHost){panelHost.open=true;const title=panelHost.querySelector('summary');if(title)title.hidden=true;}
    el.ownerDocument?.getElementById('other-actions')?.replaceChildren();
  }
  function renderFinancePost(el,s,tab,period,ref) {
    const groups=financePostGroups(s);
    const group=groups.find(g=>g.tabs.includes(tab));
    const label=group?.title || 'Finance';
    const names={'À valider':'Paiements fournisseurs','Synthèse':'Synthèse financière','Gérer les remises':'Remises & garde','Gérer les règlements marché':'Règlements marché','Gérer les factures Hub':'Factures Hub à traiter','Rapprochements':'Rapprochements & écarts','Journal & pièces':'Journal & pièces'};
    const scopes=s.scopes.length>1?'<label>Marché <select id="market">'+s.scopes.map(c=>'<option value="'+esc(c)+'"'+(c===s.market?' selected':'')+'>'+esc(c==='ALL'?'Tous marchés':c)+'</option>').join('')+'</select></label>':'<span class="pill">'+esc(s.market==='ALL'?'Finance centrale':s.market)+'</span>';
    const controls=(tabs)=>tabs.map(t=>'<button type="button" data-tab="'+esc(t)+'"'+(t===tab?' class="on" aria-current="page"':'')+'>'+esc(names[t]||t)+'</button>').join('');
    const contextual=group&&group.tabs.length>1?'<div class="tabs" aria-label="Rubriques de '+esc(label)+'">'+controls(group.tabs)+'</div>':'';
    // The parent shell resolves native controls and waits for readback. Hidden
    // controls are routing targets only; they are not another visible menu.
    const routing=groups.flatMap(g=>g.tabs).filter(t=>!group||groupless(t,group,contextual));
    function groupless(t,g,visible) {return !visible||!g.tabs.includes(t);}
    const body=contentOf(s,tab,period,ref);
    el.innerHTML='<div class="heading" data-v44-finance-post><div class="grow"><h1>'+esc(label)+'</h1></div>'+scopes+'</div>'+contextual+'<div hidden aria-hidden="true" data-v44-finance-routing>'+controls(routing)+'</div><div data-v44-finance-content>'+body+'</div>';
    // The frozen reference is still used for custody; its own navigation is
    // not displayed inside the functional post.
    el.querySelector('[data-v44-finance-content] .tabs')?.remove();
    el.dataset.v44Finance='';
    el.dataset.v44FinanceGroup=group?.id||'';
    el.dataset.v44MockView=tab;
    const slot=el.ownerDocument?.getElementById('other-actions');
    if(slot)slot.replaceChildren();
  }
  function render(el, s, tab, period) {
    const shell = !!root.location && new URLSearchParams(root.location.search).get('v44_shell') === '1';
    const post = shell ? postContext(s, tab) : null;
    if (post) s = { ...s, v44Post:true };
    const ref = root.V43FinanceReference(env(s, tab, period));
    if (post && s.role === 'finance') return renderFinancePost(el,s,tab,period,ref);
    // Fonctions hors maquette (données serveur sans équivalent dans la référence) : accessibles ici, jamais ajoutées au corps des onglets de la référence.
    const other = '<div class="km-context-links"><details><summary>Autres actions</summary>' + Object.keys(DETAILS).filter(k => !shell || k !== 'Journal & pièces').filter(k => !(shell && s.role === 'agent_relais' && s.workspace?.relayScoped === true && s.market !== 'ALL' && k === 'Gérer les remises')).filter(k => k !== 'Contre-écritures de garde' || root.V43CustodyReversalActions?.eligible(s)).filter(k => k !== 'Gérer les règlements marché' || root.V43MarketSettlementActions?.eligible(s)).filter(k => k !== 'Gérer les factures Hub' || (s.market !== 'ALL' && (s.role === 'admin' || (s.role === 'finance' && s.caps?.financePosting === true)))).filter(k => k !== 'Gérer les remboursements' || refundEligible(s)).filter(k => k !== 'Politique de caisse' || root.V44CashPolicyActions?.eligible(s.caps, s.market)).map(k => '<button data-tab="' + esc(k) + '">' + esc(k) + '</button>').join('') + '</details></div>';
    let heading = ref.heading();
    if (s.scopes.length > 1) heading = heading.replace(/<span class="pill">[^<]*<\/span>/, '<label class="pill">Marché <select id="market">' + s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc(c === 'ALL' ? 'Tous les marchés' : 'Marché ' + c) + '</option>').join('') + '</select></label>');
    if (s.market === 'ALL' && s.role === 'admin') {
      const eur = s.customerCash?.eur, cash = c => (c?.native.length ? c.native.map(mon).join(' · ') : c?.empty ? 'Aucun' : NP);
      const table = components.simpleTable || simpleTableLocal;
      el.innerHTML = heading + ref.context() + ref.kpi()
        + (eur == null ? '' : '<p class="muted">Équivalent groupe : ' + esc(mon({ amount: String(eur), currency: 'EUR' })) + (s.customerCash.partial ? ', partiel : certains taux manquent' : '') + '.</p>')
        + panel('Par pays · 30 jours', table(['Pays', 'Encaissements nets', 'Remboursements terminés'], (s.byMarket || []).map(m => [m.code, cash(m.cash), m.refunds ? String(m.refunds.count) : NP])))
        + '<p class="note">Garde des espèces, rapprochements, factures et clôtures se traitent pays par pays : choisissez un pays en haut de l’écran.</p>';
      el.ownerDocument?.getElementById('other-actions')?.replaceChildren();
      return;
    }
    if (shell && ['admin','market_operator'].includes(s.role)) return renderSupervision(el, s, tab, period, ref, heading.replace('<span class="pill">30 jours</span>', '').replace(/<\/div>\s*$/, ref.context() + '</div>'));
    const relayScopedCash=shell&&s.role==='agent_relais'&&s.workspace?.relayScoped===true&&s.market!=='ALL';
    const body = relayScopedCash&&tab==='Garde cash' ? components.tabs(TABS,tab)+relayCustody(s) : DETAILS[tab] ? components.tabs(TABS, tab) + DETAILS[tab](s, period) : ref.body();
    const scopeNote=s.workspace?.relayScoped?'<p class="muted">Commandes et encaissements : votre relais. Garde des espèces et remises : votre session. Agrégats des autres détenteurs et clôture marché : non disponible.</p>':'';
    const context = post ? '<section class="panel" data-v44-finance-post><strong>' + esc(post.title) + ' · ' + esc(tab) + '</strong><p class="muted">' + esc(post.description) + '</p></section>' : '';
    const relayCashPost = shell && s.role === 'agent_relais';
    const relayActions = relayCashPost && s.workspace?.relayScoped === true && s.market !== 'ALL'
      ? '<nav class="tabs" aria-label="Actions de caisse relais"><button type="button" data-tab="Garde cash"'+(tab==='Garde cash'?' aria-current="page" class="on"':'')+'>Garde & mouvements</button><button type="button" data-tab="Gérer les remises"'+(tab==='Gérer les remises'?' aria-current="page" class="on"':'')+'>Gérer les remises</button></nav>' : '';
    el.innerHTML = heading + ref.context() + scopeNote + (relayScopedCash?'':context) + relayActions + body;
    if(relayCashPost){
      const title=el.querySelector('h1');
      if(title){title.textContent='Caisse & dépôts';const subtitle=title.parentElement?.querySelector('.sub');if(subtitle)subtitle.textContent='Espèces et remises de ma session';}
      // Keep other existing authorized readers available but secondary to
      // the actual relay tasks, not another competing main navigation.
      const nativeTabs=relayActions?[...el.querySelectorAll(':scope > .tabs')].filter(n=>n.getAttribute('aria-label')!=='Actions de caisse relais'):[];
      for(const row of nativeTabs){
        const details=el.ownerDocument.createElement('details');
        details.className='km-context-links v44-relay-finance-extra';
        const summary=el.ownerDocument.createElement('summary');summary.textContent='Autres lectures financières';
        row.before(details);details.append(summary,row);
      }
    }
    if (shell) {
      el.dataset.v44Finance = '';
      el.dataset.v44MockView = tab;
      for (const control of el.querySelectorAll('.tabs [data-tab]')) {
        const active = control.getAttribute('data-tab') === tab;
        if (active) control.setAttribute('aria-current','page');
        else control.removeAttribute('aria-current');
        control.classList.toggle('on',active);
      }
      // Mark only native indicator rows; do not turn tables or forms into
      // another dashboard. Retain the native labels and server values.
      for (const grid of el.querySelectorAll('.grid')) {
        const cards = [...grid.children];
        if (cards.length > 1 && cards.every(card => card.matches('.card,.mini'))) {
          grid.dataset.v44FinanceIndicators = '';
        }
      }
    }
    const slot = el.ownerDocument && el.ownerDocument.getElementById('other-actions'); // hors #main : le corps de la page reste celui de la référence
    if (slot) slot.innerHTML = other; else el.innerHTML += other;
  }
  const api = { render, canOpenOrder, orderLink, relayCustody, TABS, env, refundHistory, refundActions, refundEligible, refundWorkspace, closing, postContext, financePostGroups, supervisionSections, guideFor, RUBRICS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43FinanceViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
