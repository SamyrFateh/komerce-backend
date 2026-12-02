/**
 * Rendu Finance & comptabilité V43 : affichage seul des valeurs projetées par le serveur (adaptateur). Aucune somme, aucun FX, aucun écart calculé ici.
 * Valeur absente ou lecture refusée = « Non projeté » (jamais zéro, jamais « conforme »). Classes de la référence V43 (v43.css).
 */
(function (root) {
  'use strict';
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = '<span class="muted" data-projection="non-projete">Non projeté</span>';
  const TABS = ['Synthèse', 'À valider', 'Garde cash', 'PSP', 'Rapprochements', 'Factures internes Hub', 'Clôtures & exports'];
  const num = (v, cur) => { if (v == null) return NP; const n = Number(v); const t = Number.isFinite(n) ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n) : esc(v); return t + (cur ? ' ' + esc(cur) : ''); };
  const mon = m => (m ? num(m.amount, m.currency) : NP);
  const day = d => (d ? esc(String(d).slice(0, 10)) : NP);
  const STATE = { DECLARED: 'Déclaré', AWAITING_PROOF: 'Preuve attendue', TO_CONTROL: 'À contrôler', ACCEPTED: 'Transfert accepté', ACCEPTED_PARTIAL: 'Transfert partiel accepté', REFUSED: 'Refusée', CLOSED: 'Réception finale contrôlée', CONTROL_REJECTED: 'Contrôle rejeté', pending: 'En attente', verified: 'Vérifié', disputed: 'Contesté', PAID: 'Payé', ISSUED: 'Émise', OUTSTANDING: 'Dû', requires_action: 'À traiter' };
  const st = s => (s == null ? NP : esc(STATE[s] || s));
  const tbl = (cols, rows) => '<div class="sheet"><table class="table"><thead><tr>' + cols.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' + (rows.length ? rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') : '<tr><td colspan="' + cols.length + '">Aucune ligne</td></tr>') + '</tbody></table></div>';
  const panel = (t, b) => '<section class="panel"><h2>' + t + '</h2>' + b + '</section>';
  const np = (msg) => '<div class="note" data-projection="non-projete">Non projeté : ' + esc(msg) + '</div>';
  const kpi = (l, v, sub) => '<div class="card"><div class="label">' + esc(l) + '</div><b>' + v + '</b>' + (sub ? '<div class="muted">' + esc(sub) + '</div>' : '') + '</div>';
  function cashKpi(s) {
    if (!s.rights.journal) return '';
    const c = s.customerCash;
    const value = c && c.native.length ? c.native.map(mon).join(' · ') : NP;
    return '<div class="grid"><button class="card v4-kpi" data-tab="Journal &amp; pièces"><div class="label">Encaissements nets attestés</div><div class="value">' + value + '</div><div class="muted">Journal daté · sous-total documenté, non exhaustif</div><div class="muted" style="font-size:10px;margin-top:6px">Flux · 30 jours</div><div class="kpi-hint">Afficher le détail ↓</div></button></div>';
  }
  const fluxRow = (title, sub, tab) => '<div class="line"><div class="grow"><b>' + esc(title) + '</b>' + (sub ? '<div class="muted">' + esc(sub) + '</div>' : '') + '</div><button data-tab="' + esc(tab) + '">Ouvrir</button></div>';
  function synthese(s) {
    const w = s.workspace; if (!w) return panel('Flux financiers', np('la lecture du workspace Finance de ce marché n’est pas fournie par le serveur.'));
    const x = w.summary;
    return panel('Flux financiers', fluxRow('Garde cash', 'Encaissements, dépôts et garde', 'Garde cash')
      + (s.rights.central ? fluxRow('Transactions PSP', 'Captures et rapprochements', 'PSP') : '')
      + fluxRow('Règlements fournisseurs et remboursements', '', 'À valider')
      + (s.rights.central ? fluxRow('Factures internes Hub', 'Base analytique ECO, distincte du journal et du règlement', 'Factures internes Hub') : ''))
      + panel('Lecture économique', '<div class="line"><div class="grow"><div class="title">Prix &amp; économie</div><div class="muted">Résultat économique uniquement dans ECO : Finance lit les coûts, elle ne les recalcule pas.</div></div><span class="pill">Lecture seule</span></div>');
  }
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
    parts.push(s.rights.central ? (s.settlements ? panel('Règlements de marché', tbl(['Montant', 'État', 'Source', 'Demandé', 'Payé', 'Référence de paiement', 'Reçu'], s.settlements.rows.map(r => [mon(r.amount), st(r.status), esc(r.source || '—'), day(r.requestedAt), day(r.paidAt), esc(r.paymentReference || '—'), day(r.receivedAt)]))) : panel('Règlements de marché', np('lecture non fournie par le serveur.'))) : panel('Règlements de marché', np('réservés à la finance centrale.')));
    parts.push(w ? panel('Transferts de garde à traiter', tbl(['Référence', 'État', 'Déclaré', 'Reçu', 'Contrôlé', 'De', 'Vers', 'Destination', 'Preuve / motif'], w.transfers.map(t => [esc(t.ref), st(t.status), mon(t.amount), mon(t.received), mon(t.controlled), esc(t.from || '—'), esc(t.to || '—'), esc(t.destination || '—'), esc(t.proof || t.refusal || '—')]))) : '');
    return parts.join('');
  }
  function garde(s) {
    const w = s.workspace; if (!w) return panel('Garde par relais et agent', np('lecture non fournie.'));
    const x = w.summary;
    return '<div class="grid">' + kpi('Attendu', mon(x.expected), 'Cash relais de la période') + kpi('Encaissé', mon(x.collected)) + kpi('En garde', mon(x.held)) + kpi('Clôturé', mon(x.closed)) + '</div>'
      + panel('Signaux de garde', '<div class="grid">' + kpi('Transferts à traiter', x.transfersToAct == null ? NP : esc(x.transfersToAct)) + kpi('Détenteurs au-dessus du plafond', x.overCeiling == null ? NP : esc(x.overCeiling)) + kpi('Détenteurs en retard', x.overdue == null ? NP : esc(x.overdue)) + kpi('Dépôts contestés', x.disputed == null ? NP : esc(x.disputed)) + '</div>')
      + panel('Garde par détenteur', tbl(['Détenteur', 'Rôle', 'Garde', 'Depuis', 'Plafond', 'Retard'], w.holders.map(h => [esc(h.name || '—'), esc(h.role || '—'), mon(h.balance), day(h.since), h.overCeiling ? 'Au-dessus' : 'Dans la limite', h.overdue ? 'En retard' : 'À jour'])))
      + panel('Mouvements de garde', w.transfers.map(t => '<div class="line"><div class="grow"><b>' + esc(t.ref || '—') + ' · ' + esc(t.from || '—') + ' → ' + esc(t.to || t.destination || '—') + '</b><p class="muted">' + st(t.status) + (t.proof ? ' · Réception : ' + esc(t.proof) : '') + (t.refusal ? ' · ' + esc(t.refusal) : '') + '</p><p>Déclaré : ' + mon(t.amount) + (t.received ? ' · Reçu : ' + mon(t.received) : '') + (t.controlled ? ' · Contrôlé : ' + mon(t.controlled) : '') + (t.discrepancy ? ' · Écart : ' + mon(t.discrepancy) : '') + '</p></div></div>').join('') || '<p class="muted">Aucune remise déclarée.</p>')
      + panel('Attribution aux encaissements', np('la ventilation par commande et détenteur n’est pas fournie par le serveur.'))
      + panel('Dépôts historiques', tbl(['Référence', 'Montant', 'Mode', 'État', 'Date', 'Relais', 'Agent'], w.deposits.map(d => [esc(d.ref), mon(d.amount), esc(d.method || '—'), st(d.status), day(d.at), esc(d.relay || '—'), esc(d.agent || '—')])))
      + panel('Encaissements', tbl(['Commande', 'Montant', 'Date', 'Relais'], w.collections.map(c => [esc(c.order), mon(c.amount), day(c.at), esc(c.relay || '—')])));
  }
  function psp(s, period) {
    if (!s.rights.central) return panel('Transactions PSP', np('réservées à la finance centrale.'));
    const monthInput = '<label class="pill">Mois <input type="month" id="psp-month" value="' + esc(period || '') + '"></label>';
    if (!s.psp) return panel('Transactions PSP', monthInput + np('lecture PSP non fournie par le serveur.'));
    const p = s.psp;
    const paging = Number.isInteger(p.page) && Number.isInteger(p.totalPages) && Number.isInteger(p.totalCount)
      ? '<div class="toolbar"><span class="muted">' + esc(p.totalCount) + ' commandes du mois · page ' + esc(p.totalPages === 0 ? 0 : p.page) + ' / ' + esc(p.totalPages) + '</span><button data-psp-page="' + esc(p.page - 1) + '"' + (p.page <= 1 ? ' disabled' : '') + '>Précédent</button><button data-psp-page="' + esc(p.page + 1) + '"' + (p.page >= p.totalPages ? ' disabled' : '') + '>Suivant</button></div>' : np('pagination serveur non fournie.');
    return panel('Transactions PSP · ' + esc(p.month) + '/' + esc(p.year), monthInput + '<p class="muted">Total mensuel : ' + num(p.totalEur, 'EUR') + ' · ' + num(p.totalKmf, 'KMF') + '</p><p class="muted">Toutes places · paiements par carte du mois. Le montant PSP est celui déclaré par le PSP ; aucun écart n’est calculé ici.</p>'
      + tbl(['Référence', 'Montant Komerce EUR', 'Montant PSP EUR', 'État PSP', 'Date'], s.psp.rows.map(r => [esc(r.reference), num(r.eur, 'EUR'), r.error ? '<span class="muted">Erreur PSP</span>' : num(r.pspEur, 'EUR'), r.status ? esc(r.status) : NP, day(r.at)])) + paging);
  }
  function rapprochements(s) {
    const w = s.workspace, parts = [];
    if (w) { const r = w.reconciliation; parts.push(panel('Rapprochement du cash', '<div class="grid">' + kpi('Attendu', mon(r.expected)) + kpi('Encaissé', mon(r.collected)) + kpi('Écart de collecte', mon(r.gap), 'Calculé par le serveur') + kpi('En attente de dépôt', mon(r.awaiting)) + '</div>')); parts.push(panel('Commandes cash non encaissées', tbl(['Commande', 'Montant', 'État', 'Créée', 'Relais'], w.uncollected.map(u => [esc(u.order), mon(u.amount), esc(u.status || '—'), day(u.at), esc(u.relay || '—')])))); }
    const rc = s.journal.reconciliation;
    parts.push(s.rights.journal ? (rc ? panel('Journal contre sources', tbl(['Contrôle', 'Journal', 'Source', 'Résultat'], rc.checks.map(c => [esc(c.name || '—'), num(c.journal), num(c.source), c.ok ? 'Concordant' : 'Écart à traiter']))) : panel('Journal contre sources', np('lecture non fournie.'))) : panel('Journal contre sources', np('non accessible à ce rôle.')));
    return parts.join('');
  }
  function factures(s) {
    if (!s.rights.central) return panel('Refacturation Hub', np('réservée à la finance centrale.'));
    const h = s.hubInvoice; if (!h) return panel('Refacturation Hub', np('lecture non fournie par le serveur.'));
    const i = h.invoice;
    return panel('Refacturation Hub · mois courant', '<p class="muted">Base analytique ECO, distincte du journal et du règlement. Aucune facture n’est émise ici.</p>'
      + (i ? tbl(['Facture', 'Montant KMF', 'Réglée', 'Référence', 'Reste dû KMF'], [[st(i.status), num(i.amountKmf, 'KMF'), day(i.paidAt), esc(i.reference || '—'), num(i.outstanding, 'KMF')]]) : tbl(['Relevé', 'Total KMF', 'Couverture', 'Émissible'], [[h.statement ? 'Relevé interne' : NP, h.statement ? num(h.statement.totalKmf, 'KMF') : NP, h.statement ? esc(h.statement.coverage || '—') : NP, h.canIssue ? 'Oui' : 'Non']])));
  }
  const VIEWS = { 'Synthèse': synthese, 'Journal & pièces': journal, 'À valider': valider, 'Garde cash': garde, 'PSP': psp, 'Rapprochements': rapprochements, 'Factures internes Hub': factures, 'Clôtures & exports': () => panel('Clôtures & exports', np('aucune lecture de clôture ni d’export n’est raccordée ; les exports restent hors de ce poste.')) };
  function render(el, s, tab, period) {
    const label = c => 'Marché ' + c;
    const head = '<div class="heading"><div class="grow"><h1>Finance &amp; comptabilité</h1><div class="sub">Cash, PSP, garde, remises, rapprochements et factures internes.</div></div>'
      + '<label class="pill">Marché <select id="market">' + s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc(label(c)) + '</option>').join('') + '</select></label></div>';
    const tabs = '<div class="tabs">' + TABS.map(t => '<button class="' + (t === tab ? 'on' : '') + '" data-tab="' + esc(t) + '">' + esc(t) + '</button>').join('') + '</div>';
    const other = '<div class="km-context-links"><details><summary>Autres actions</summary><button data-tab="Journal &amp; pièces">Journal &amp; pièces</button></details></div>';
    const kpi = ['Garde cash', 'Factures internes Hub', 'Journal & pièces'].includes(tab) ? '' : cashKpi(s);
    el.innerHTML = head + other + tabs + kpi + (VIEWS[tab] || synthese)(s, period);
  }
  const api = { render, TABS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43FinanceViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
