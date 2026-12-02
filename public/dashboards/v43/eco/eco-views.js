/**
 * Rendu Prix & économie V43 (ECO V13) : affichage seul des valeurs déjà projetées par le serveur (adaptateur). Aucun calcul de coût, de marge, de FX
 * ni de consolidation. Valeur absente = « Non projeté » (jamais zéro, jamais « conforme »). Classes et structure de la référence ECO V13.
 */
(function (root) {
  'use strict';
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = '<span class="muted" data-projection="non-projete">Non projeté</span>';
  const TABS = [['Vue d’ensemble', 'Situation et alertes'], ['Centres de coûts', 'Budgets, engagements, dépenses'], ['Activité', 'Expéditions et rapprochements'], ['Rentabilité', 'Résultat, FX et consolidation'], ['Refacturation marchés', 'Relations Hub / marchés']];
  const fmt = (v, cur) => { if (v == null) return NP; const n = Number(v); if (!Number.isFinite(n)) return esc(v); try { return esc(new Intl.NumberFormat('fr-FR', cur ? { style: 'currency', currency: cur, maximumFractionDigits: cur === 'EUR' ? 2 : 0 } : { maximumFractionDigits: 2 }).format(n)); } catch (e) { return esc(v) + ' ' + esc(cur); } };
  const eur = v => fmt(v, 'EUR');
  const monthLabel = p => { try { return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(p + 'T00:00:00Z')); } catch (e) { return p; } };
  const metric = (n, v, info) => '<div class="metric"><div class="muted">' + esc(n) + '</div><b>' + v + '</b>' + (info ? '<div class="muted">' + esc(info) + '</div>' : '') + '</div>';
  const table = (cols, rows) => '<table><thead><tr>' + cols.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' + (rows.length ? rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') : '<tr><td colspan="' + cols.length + '">' + NP + '</td></tr>') + '</tbody></table>';
  const STATUS = { PROVISIONAL: 'Provisoire', NOT_RECONCILED: 'Non rapproché', RECORDED_BALANCE: 'Solde enregistré', RECORDED_OVER_BUDGET: 'Budget dépassé', NO_OBSERVATIONS: 'Aucune observation', PARTIAL: 'Partiel',
    TRANSPORT_DOCUMENTED: 'Transport documenté', COMPLETE: 'Complet', DOCUMENTED_CLOSED: 'Clôturé documenté', PENDING_RECONCILIATION: 'Rapprochement en attente', FX_UNAVAILABLE: 'Taux indisponible', GOVERNED_FIXED_PARITY_PROJECTION: 'Parité fixe gouvernée',
    GOVERNED_KMF_PROJECTION: 'Taux KMF gouverné', KMF_BASE_PROJECTION: 'Base KMF', NO_RESULT: 'Pas de résultat', NO_EVIDENCE: 'Aucune preuve', AVAILABLE: 'Disponible', UNAVAILABLE: 'Indisponible', INTERNAL_STATEMENT: 'Relevé interne',
    NO_CROSS_PERIOD_ATTRIBUTIONS: 'Aucune attribution inter-périodes', CROSS_PERIOD_RECONCILIATION_REQUIRED: 'Rapprochement inter-périodes requis', POOL_RECONCILIATION_REQUIRED: 'Rapprochement du pool requis', UNKNOWN: 'Inconnu',
    SALES_INCOMPLETE: 'Ventes incomplètes', VARIABLE_COSTS_INCOMPLETE: 'Coûts variables incomplets', REFUNDS_INCOMPLETE: 'Remboursements incomplets', STRUCTURE_INCOMPLETE: 'Charges de structure incomplètes', RISK_REVIEW_INCOMPLETE: 'Revue des risques incomplète', PARTIAL_REFERENCE_EVIDENCE: 'Preuves de référence partielles' };
  const st = s => (s == null ? NP : esc(STATUS[s] || s));
  const sumLine = ($s, cur) => $s ? [fmt($s.recordedEur || $s.actualEur || $s.amountKmf, $s.amountKmf ? 'KMF' : cur || 'EUR'), $s.covered != null ? esc($s.covered + ' / ' + $s.total) : NP] : [NP, NP];
  const money = (c, cur) => (!c ? NP : c.shown != null ? fmt(c.shown, cur) : fmt(c.kmf, 'KMF') + ' <span class="muted">· taux indisponible</span>');
  function overview(s) {
    const r = s.result, cur = r && r.currency;
    if (!r) return '<section class="panel"><h2>Situation économique</h2><div class="notice" data-projection="non-projete">Non projeté : aucun résultat de période n’est fourni par le serveur pour ce périmètre.</div></section>';
    const items = [['Ventes reconnues', r.netSales, 'Rentabilité'], ['Contribution', r.contribution, 'Rentabilité'], ['Charges fixes', r.structure, 'Rentabilité'], ['Résultat économique', r.result, 'Rentabilité']];
    return '<section class="panel"><div class="row spread"><div><h2>Situation économique</h2><p class="muted">' + esc(monthLabel(s.period)) + ' · ' + esc(s.scope === 'GROUP' ? 'Groupe · EUR' : s.scope + ' · ' + (cur || '')) + '</p></div><span class="tag">' + st(r.status) + '</span></div>'
      + '<div class="overview-kpis">' + items.map(([l, v, t]) => '<button data-act="tab:' + t + '"><small>' + l + '</small><b>' + fmt(v, cur) + '</b><small>' + st(r.status) + ' ›</small></button>').join('') + '</div>'
      + (r.reasons.length ? '<div class="notice">Résultat non établi : ' + r.reasons.map(st).join(', ') + '.</div>' : '')
      + '<div class="metrics">' + metric('Couverture des charges fixes', r.coveragePercent == null ? NP : esc(r.coveragePercent) + ' %') + metric('Capacité normale', NP) + metric('Part non rapprochée', s.coverage ? st(s.coverage) : NP) + '</div></section>'
      + '<section class="panel"><h2>Activité de la période</h2>' + (s.activity ? '<div class="metrics">' + metric('Expéditions réceptionnées', s.activity.closed == null ? NP : esc(s.activity.closed)) + metric('Poids transporté', s.activity.weightKg == null ? NP : esc(s.activity.weightKg) + ' kg')
        + metric('Articles réceptionnés', s.activity.received == null ? NP : esc(s.activity.received)) + metric('Coefficient rendu relais', s.activity.coefficient && s.activity.coefficient.value ? esc(s.activity.coefficient.value) : NP) + '</div>' : '<div class="notice" data-projection="non-projete">Non projeté</div>') + '</section>';
  }
  function centers(s) {
    const cur = 'EUR';
    const head = '<section class="panel"><h2>Centres de coûts</h2><p class="muted">Six centres analytiques · montants EUR enregistrés ; un solde non rapproché n’est ni un zéro ni un solde décisionnel.</p><div class="metrics">'
      + metric('Budget enregistré', fmt(s.totals.budget && s.totals.budget.recordedEur, cur), s.totals.budget ? s.totals.budget.covered + ' / ' + s.totals.budget.total + ' postes' : '')
      + metric('Engagements ouverts', fmt(s.totals.commitments && s.totals.commitments.recordedEur, cur)) + metric('Charges enregistrées', fmt(s.totals.balance && s.totals.balance.actualEur, cur), s.totals.balance ? 'Solde ' + (s.totals.balance.status || '') : '') + '</div></section>';
    const rows = s.centers.map(c => c.provisioned ? ['<b>' + esc(c.code) + '</b> ' + esc(c.label), fmt(c.budget && c.budget.recordedEur, cur), fmt(c.commitments && c.commitments.recordedEur, cur), fmt(c.balance && c.balance.actualEur, cur),
      c.balance && c.balance.availableEur != null ? fmt(c.balance.availableEur, cur) : NP, c.responsible ? esc(c.responsible) : NP, esc(c.posts.length)] : ['<b>' + esc(c.code) + '</b> ' + esc(c.label), NP, NP, NP, NP, NP, '<span class="tag">Non initialisé</span>']);
    const detail = s.centers.filter(c => c.provisioned && c.posts.length).map(c => '<details class="rule-detail"><summary>' + esc(c.code) + ' · ' + esc(c.label) + ' · ' + c.posts.length + ' postes</summary>'
      + table(['Poste', 'Nature', 'Périmètre', 'Budget', 'Engagé', 'Charge', 'Disponible'], c.posts.map(p => [esc(p.label), esc(p.nature || '—'), esc(p.perimeter || '—'), fmt(p.budget && p.budget.eur, cur),
        p.commitments.length ? p.commitments.map(k => k.remainingEur == null ? NP : eur(k.remainingEur)).join(' + ') : NP, fmt(p.balance && p.balance.actualEur, cur), p.balance && p.balance.availableEur != null ? eur(p.balance.availableEur) : '<span class="muted" data-projection="non-projete">Non rapproché</span>'])) + '</details>').join('');
    return head + '<section class="panel">' + table(['Centre', 'Budget', 'Engagements', 'Charges enregistrées', 'Disponible', 'Responsable', 'Postes'], rows) + detail + '</section>' + (s.scope === 'GROUP' ? hub(s) : '');
  }
  function hub(s) {
    const h = s.hub; if (!h) return '';
    return '<section class="panel"><h2>Activité du Hub</h2><p class="muted">Lecture limitée aux postes Hub explicitement référencés · ' + st(h.status) + '</p><div class="metrics">' + metric('Budget Hub', fmt(h.budget && h.budget.recordedEur, 'EUR')) + metric('Engagements', fmt(h.commitments && h.commitments.recordedEur, 'EUR')) + metric('Charges enregistrées', fmt(h.balance && h.balance.actualEur, 'EUR')) + '</div>'
      + table(['Poste', 'Centre', 'Charge enregistrée', 'État'], h.posts.map(p => [esc(p.label), esc(p.center || '—'), fmt(p.balance && p.balance.actualEur, 'EUR'), st(p.balance && p.balance.status)])) + '</section>';
  }
  function activity(s) {
    const a = s.activity, cur = s.result && s.result.currency;
    if (!a) return '<section class="panel"><h2>Activité économique</h2><div class="notice" data-projection="non-projete">Non projeté</div></section>';
    return '<section class="panel"><h2>Activité économique</h2><p class="muted">Expéditions réceptionnées par les relais · couverture ' + st(a.coverage) + '</p><div class="metrics">' + metric('Expéditions', a.closed == null ? NP : esc(a.closed), 'dont clôturées financièrement : ' + (a.financialClosed == null ? 'Non projeté' : a.financialClosed))
      + metric('Transport documenté', money(a.transport || a.transportSubtotal, cur), a.transport ? '' : 'Sous-total · couverture partielle') + metric('Achats', money(a.purchase, cur)) + metric('Coefficient', a.coefficient && a.coefficient.value ? esc(a.coefficient.value) : NP, a.coefficient ? st(a.coefficient.coverage) : '') + '</div>'
      + table(['Expédition', 'Voie', 'État financier', 'Colis', 'Articles attendus / reçus', 'Poids kg', 'Transport documenté', 'Achats'], a.shipments.map(x => [esc(x.reference), esc(x.rail || '—'), st(x.status), x.boxes == null ? NP : esc(x.boxes), esc((x.expected == null ? '—' : x.expected) + ' / ' + (x.received == null ? '—' : x.received)), x.weightKg == null ? NP : esc(x.weightKg), money(x.transport, cur), money(x.purchase, cur)])) + '</section>' + (s.scope === 'GROUP' ? hub(s) : '');
  }
  function profitability(s) {
    const r = s.result;
    if (!r) return '<section class="panel"><h2>Rentabilité</h2><div class="notice" data-projection="non-projete">Non projeté</div></section>';
    const cur = r.currency;
    const lines = [['Ventes nettes', r.netSales], ['Coûts variables', r.variableCost], ['Risque constaté', r.actualRisk], ['Contribution', r.contribution], ['Charges fixes', r.structure], ['Résultat', r.result]];
    return '<section class="panel"><div class="row spread"><div><h2>Rentabilité</h2><p class="muted">' + esc(monthLabel(s.period)) + ' · résultat de période calculé par le moteur ECO V13</p></div><span class="tag">' + st(r.status) + '</span></div><div class="center">'
      + lines.map(([l, v], i) => '<div class="result-line ' + (i === 5 ? 'total' : '') + '"><span>' + l + '</span><b>' + fmt(v, cur) + '</b></div>').join('') + '</div>'
      + (r.reasons.length ? '<div class="notice">Non établi : ' + r.reasons.map(st).join(', ') + '</div>' : '') + '</section>'
      + '<section class="panel"><h2>Taux de change et consolidation</h2><div class="metrics">' + metric('Devise d’affichage', esc(cur || '—')) + metric('Statut FX', st(r.fxStatus)) + metric('Couverture des charges fixes', r.coveragePercent == null ? NP : esc(r.coveragePercent) + ' %') + '</div>'
      + (r.legs.length ? table(['Côté', 'De', 'Vers', 'Taux'], r.legs.map(l => [esc(l.side || '—'), esc(l.from || '—'), esc(l.to || '—'), esc(l.rate == null ? '—' : l.rate)])) : '<p class="muted">Aucune conversion exposée par le serveur.</p>')
      + consolidation(s) + '</section>';
  }
  function consolidation(s) {
    const c = s.consolidation; if (!c) return s.scope === 'GROUP' ? '<div class="notice" data-projection="non-projete">Consolidation Non projetée</div>' : '<p class="muted">Consolidation groupe : choisir le périmètre Groupe.</p>';
    return '<h3 class="section-title">Consolidation des références · ' + st(c.status) + '</h3>' + table(['Centre', 'Périmètres sources', 'Budget', 'Engagements', 'Charges enregistrées', 'Postes'], c.centers.map(x => [esc(x.code) + ' ' + esc(x.label), esc(x.scopes.join(', ') || '—'), fmt(x.budget && x.budget.recordedEur, 'EUR'), fmt(x.commitments && x.commitments.recordedEur, 'EUR'), fmt(x.balance && x.balance.actualEur, 'EUR'), x.posts == null ? NP : esc(x.posts)]))
      + (c.unclassified && c.unclassified.total ? '<div class="notice">Postes non classés : ' + esc(c.unclassified.total) + '</div>' : '');
  }
  function billing(s) {
    if (!s.canBilling) return '<section class="panel"><h2>Refacturation marchés</h2><div class="notice" data-projection="non-projete">Non projeté : la refacturation est réservée à la finance centrale.</div></section>';
    const codes = Object.keys(s.billing || {});
    return '<section class="panel"><h2>Refacturation marchés</h2><p class="muted">' + esc(monthLabel(s.period)) + ' · base analytique Hub en KMF, équivalents EUR et XAF fournis par le serveur · ni facture ni règlement émis ici.</p>'
      + table(['Marché', 'Base KMF', 'Équivalent EUR', 'Équivalent XAF', 'Couverture', 'Facture'], codes.map(code => { const b = s.billing[code]; return b ? ['<b>' + esc(code) + '</b>', fmt(b.totalKmf, 'KMF'), b.eur == null ? NP : eur(b.eur), b.xaf == null ? NP : fmt(b.xaf, 'XAF'), st(b.coverage), b.invoice ? st(b.invoice.status) + ' · ' + fmt(b.invoice.amountKmf, 'KMF') : '<span class="muted">Non émise</span>'] : ['<b>' + esc(code) + '</b>', NP, NP, NP, NP, NP]; }))
      + '</section>';
  }
  function rules(s) {
    const r = s.rules; if (!r) return '<section class="panel"><h2>Règles d’imputation</h2><div class="notice" data-projection="non-projete">Non projeté</div></section>';
    return '<section class="panel"><h2>Règles d’imputation</h2><p class="muted">Référentiel commun en lecture seule · ' + esc(r.version) + ' · ' + st(r.status) + '</p>' + table(['Centre', 'Famille', 'Poste', 'Mode', 'Bénéficiaire', 'Méthode', 'Source'], r.rules.map(x => [esc(x.center), esc(x.family), esc(x.post), esc(x.mode), esc(x.target), esc(x.basis), esc(x.source)])) + '</section>';
  }
  const VIEWS = { 'Vue d’ensemble': overview, 'Centres de coûts': centers, 'Activité': activity, 'Rentabilité': profitability, 'Refacturation marchés': billing, 'Règles d’imputation': rules };
  function render(el, s, tab) {
    const $ = id => el.querySelector(id);
    const label = c => (c === 'GROUP' ? 'Groupe · tous les marchés' : 'Marché ' + c);
    $('#scope').innerHTML = s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.scope ? ' selected' : '') + '>' + esc(label(c)) + '</option>').join('');
    $('#tabs').innerHTML = TABS.map(([t, sub]) => '<button data-act="tab:' + esc(t) + '" class="' + (t === tab ? 'active' : '') + '"' + (t === tab ? ' aria-current="page"' : '') + '>' + esc(t) + '<small>' + esc(sub) + '</small></button>').join('');
    $('#extra').innerHTML = '<button data-act="tab:Règles d’imputation" class="' + (tab === 'Règles d’imputation' ? 'active' : '') + '">Règles d’imputation<small>Référentiel commun · lecture seule</small></button>';
    $('#context').innerHTML = '<div class="muted">' + esc(label(s.scope)) + ' · ' + esc(monthLabel(s.period)) + '</div>';
    $('#root').innerHTML = s.unavailable ? '<section class="panel"><h2>Lecture indisponible</h2><div class="notice" data-projection="non-projete">Non projeté : le serveur ne fournit pas la lecture économique de ce périmètre.</div></section>' : (VIEWS[tab] || overview)(s);
  }
  const api = { render, TABS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43EcoViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
