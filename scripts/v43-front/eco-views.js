/**
 * Rendu Prix & économie V43 (ECO V13) : affichage seul des valeurs déjà projetées par le serveur (adaptateur). Aucun calcul de coût, de marge, de FX
 * ni de consolidation. Valeur absente = « Non projeté » (jamais zéro, jamais « conforme »). Classes et structure de la référence ECO V13.
 */
(function (root) {
  'use strict';
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = '<span class="muted" data-projection="non-projete">Non projeté</span>';
  const TABS = [['Vue d’ensemble', 'Vue d’ensemble', 'Situation et alertes'], ['Centres de coûts', 'Centres de coûts', 'Budgets, engagements, dépenses'], ['Activité', 'Activité économique', 'Expéditions et rapprochements'], ['Rentabilité', 'Rentabilité', 'Contribution et résultat'], ['Refacturation marchés', 'Refacturation interne', 'Relations Hub / marchés']];
  const identity = scope => scope === 'GROUP' ? '<span class="market-id"><span class="market-group-icon" aria-hidden="true">&#9678;</span><span class="market-name">Tous les marchés</span></span>' : '<span class="market-id"><span class="market-name">' + esc('Marché ' + scope) + ' <span class="market-code">' + esc(scope) + '</span></span></span>';
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d }).format(n) : null; };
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
    const neg = v => (v == null ? null : -Number(v));
    const items = [['Ventes reconnues', r.netSales, 'Quantités remises'], ['Contribution', r.contribution, 'Ventes moins coûts variables'], ['Charges fixes', r.structure, 'Charges de période'], ['Résultat économique', r.result, st(r.status) + ' · après charges fixes']];
    const lines = [['Ventes reconnues', r.netSales], ['Coûts variables', neg(r.variableCost)], ['Contribution', r.contribution], ['Charges fixes', neg(r.structure)], ['Résultat', r.result]];
    const cover = r.coveragePercent == null ? null : num(r.coveragePercent, 0), width = r.coveragePercent == null ? 0 : Number(r.coveragePercent), a = s.activity;
    const cls = v => (v != null && Number(v) < 0 ? 'red' : 'green');
    const kg = a && num(a.weightKg, 3), coef = a && a.coefficient && a.coefficient.value != null ? num(a.coefficient.value, 3) : null;
    return '<section class="panel"><div class="row spread"><div><h2>Situation économique</h2><p class="muted">' + esc(monthLabel(s.period)) + ' · ' + identity(s.scope) + ' · ' + (s.scope === 'GROUP' ? 'Consolidation EUR' : 'Consolidation locale') + '</p></div><span class="tag">Calcul automatique</span></div>'
      + '<div class="overview-kpis">' + items.map(([l, v, h], i) => '<button data-act="tab:Rentabilité"><small>' + l + '</small><b class="' + (i === 3 ? cls(v) : '') + '">' + fmt(v, cur) + '</b><small>' + h + ' ›</small></button>').join('') + '</div>'
      + (r.reasons.length ? '<div class="notice">Résultat non établi : ' + r.reasons.map(st).join(', ') + '.</div>' : '')
      + '<div class="two"><div class="center"><h3>Comment se forme le résultat ?</h3>' + lines.map(([l, v], i) => '<div class="result-line ' + (i === 4 ? 'total' : '') + '"><span>' + l + '</span><b class="' + (i === 4 && v != null && Number(v) < 0 ? 'red' : '') + '">' + fmt(v, cur) + '</b></div>').join('') + '<button class="ghost" data-act="tab:Rentabilité">Comprendre le résultat ›</button></div>'
      + '<div class="center"><h3>Couverture des charges fixes</h3><div class="real">' + (cover == null ? NP : cover + ' %') + '</div><div class="progress-track"><i style="width:' + Math.max(0, Math.min(100, width)) + '%"></i></div><p class="muted">Contribution rapportée aux charges fixes de période.</p>'
      + '<div class="result-line"><span>Charges restant à rapprocher</span><b>' + NP + '</b></div><div class="result-line"><span>Capacité normale</span><b>Non établie</b></div><button class="ghost" data-act="tab:Activité">Consulter les rapprochements ›</button></div></div>'
      + '<h3 class="section-title">Activité de la période</h3>' + (a ? '<div class="metrics">' + metric('Expéditions réceptionnées', a.closed == null ? NP : esc(a.closed)) + metric('Poids transporté', kg == null ? NP : esc(kg) + ' kg') + metric('Articles réceptionnés', a.received == null ? NP : esc(a.received)) + metric('Coefficient rendu relais', coef == null ? NP : esc(coef) + '×') + '</div>' : '<div class="notice" data-projection="non-projete">Non projeté</div>')
      + '<h3 class="section-title">Accéder au détail</h3><div class="flow-steps"><button data-act="tab:Centres de coûts">Gérer les dépenses<small>Disponible hors marchandises : ' + NP + '</small></button><button data-act="tab:Activité">Comprendre les coûts<small>Expéditions, rails et imputations documentées</small></button><button data-act="tab:Refacturation marchés">Consulter la refacturation<small>Bases analytiques, distinctes des factures</small></button></div>'
      + '<p class="notice">' + (s.scope === 'GROUP' ? 'Charges externes comptées une seule fois.' : 'Consolidation du marché : coûts locaux et quotes-parts documentées uniquement. Les charges centrales non ventilées restent au groupe.') + ' Résultat provisoire : régularisations tardives non incluses.</p></section>';
  }
  function centers(s, ui) {
    const cur = 'EUR', over = ui && ui.over, sel = ui && ui.center && s.centers.find(c => c.code === ui.center && c.provisioned);
    if (sel) return '<section class="panel"><div class="breadcrumbs">Centres de coûts / ' + esc(sel.label) + '</div><div class="row spread"><h2>' + esc(sel.label) + '</h2><button data-act="backcenter">← Tous les centres</button></div>'
      + table(['Poste', 'Nature', 'Périmètre', 'Budget', 'Engagé', 'Charge', 'Disponible'], sel.posts.map(p => [esc(p.label), esc(p.nature || '—'), esc(p.perimeter || '—'), fmt(p.budget && p.budget.eur, cur),
        p.commitments.length ? p.commitments.map(k => k.remainingEur == null ? NP : eur(k.remainingEur)).join(' + ') : NP, fmt(p.balance && p.balance.actualEur, cur), p.balance && p.balance.availableEur != null ? eur(p.balance.availableEur) : '<span class="muted" data-projection="non-projete">Non rapproché</span>'])) + '</section>';
    const pct = (a, b) => (b ? Math.max(0, Math.min(100, Number(a) / Number(b) * 100)) : 0);
    const cards = s.centers.map(c => {
      const b = c.budget, k = c.commitments, bal = c.balance, ok = c.provisioned && bal && bal.availableEur != null, neg = ok && Number(bal.availableEur) < 0;
      if (over && !neg) return '';
      const w1 = c.provisioned && b && bal ? pct(bal.actualEur, b.recordedEur) : 0, w2 = c.provisioned && b && k && bal ? Math.min(100 - w1, pct(k.recordedEur, b.recordedEur)) : 0;
      return '<article class="center"><div class="row spread"><h3>' + esc(c.label) + '</h3>' + (ok ? '<span class="tag ' + (neg ? 'bad">En écart' : 'good">Dans le budget') + '</span>' : '<span class="tag">' + NP + '</span>') + '</div><div class="muted">' + esc(c.code) + ' · ' + (c.code === 'PUR' ? 'Achats et charges constatés' : 'Charges constatées') + '</div>'
        + '<div class="real">' + fmt(bal && bal.actualEur, cur) + '</div><div class="sub"><span>Budget <b>' + fmt(b && b.recordedEur, cur) + '</b></span><span>Engagé <b>' + fmt(k && k.recordedEur, cur) + '</b></span></div><div class="bar"><i style="width:' + w1 + '%"></i><i style="width:' + w2 + '%"></i></div>'
        + '<div class="row spread"><span class="muted">Disponible <b class="' + (neg ? 'red' : 'green') + '">' + (ok ? fmt(bal.availableEur, cur) : NP) + '</b></span><button class="ghost" data-act="center:' + esc(c.code) + '">Consulter ›</button></div></article>';
    }).join('');
    return '<section class="panel"><div class="row spread"><h2>Centres de coûts</h2><button data-act="over">' + (over ? 'Tous les centres' : 'Centres en écart') + '</button></div>'
      + '<div class="metrics">' + metric('Budget', NP) + metric('Engagements ouverts', NP) + metric('Charges constatées hors marchandises', NP) + metric('Disponible', NP) + '</div>'
      + '<div class="notice">KPI hors achats de marchandises : agrégat non fourni par le serveur. PUR demeure visible et ses achats sont rapprochés dans Activité et Rentabilité. <span class="green">Réalisé</span> · <span class="amber">Engagé</span> · disponible. ' + (s.scope === 'GROUP' ? 'Consolidation : charges externes comptées une seule fois.' : 'Budgets et charges sources du marché uniquement. Solde central conservé au groupe.') + '</div>'
      + '<div class="centers">' + cards + '</div><div class="notice">Soldes enregistrés par le serveur ; un solde non rapproché n’est ni un zéro ni un solde décisionnel.</div></section>';
  }
  function hub(s) {
    const h = s.hub; if (!h) return '';
    return '<section class="panel"><h2>Activité du Hub</h2><p class="muted">Lecture limitée aux postes Hub explicitement référencés · ' + st(h.status) + '</p><div class="metrics">' + metric('Budget Hub', fmt(h.budget && h.budget.recordedEur, 'EUR')) + metric('Engagements', fmt(h.commitments && h.commitments.recordedEur, 'EUR')) + metric('Charges enregistrées', fmt(h.balance && h.balance.actualEur, 'EUR')) + '</div>'
      + table(['Poste', 'Centre', 'Charge enregistrée', 'État'], h.posts.map(p => [esc(p.label), esc(p.center || '—'), fmt(p.balance && p.balance.actualEur, 'EUR'), st(p.balance && p.balance.status)])) + '</section>';
  }
  const RAIL = { SEA_STANDARD: 'Maritime', AIR_STANDARD: 'Aérien' };
  const FIN = { DOCUMENTED_CLOSED: 'coût complet à rapprocher' };
  function activity(s, ui) {
    const a = s.activity, cur = s.result && s.result.currency;
    if (!a) return '<section class="panel"><h2>Activité économique</h2><div class="notice" data-projection="non-projete">Non projeté</div></section>';
    const kg = v => (v == null ? NP : esc(num(v, 3)) + ' kg'), rails = [...new Set(a.shipments.map(x => x.rail).filter(Boolean))];
    return '<section class="panel"><h2>Activité · expéditions réceptionnées</h2><div class="metrics">' + metric('Expéditions clôturées physiquement', a.closed == null ? NP : esc(a.closed))
      + metric('Poids / volume', kg(a.weightKg), 'Volume : Non projeté') + metric('Articles / KOMBOX', (a.received == null ? NP : esc(a.received)) + ' / ' + (a.boxes == null ? NP : esc(a.boxes))) + metric('Fret + douane constatés', money(a.transport || a.transportSubtotal, cur)) + '</div>'
      + '<h3>Observations par rail</h3><div class="rail-summary">' + ['Tous'].concat(rails).map(r => '<button class="rail-card" data-act="rail:' + esc(r) + '">' + (r === 'Tous' ? 'Tous les rails · descriptif' : esc(RAIL[r] || r)) + '<strong>' + NP + '</strong><small>Coût/kg et coefficient par rail : Non projeté</small></button>').join('') + '</div>'
      + '<div class="tablewrap">' + table(['Expédition / rail', 'Poids', 'Achats', 'Fret + douane', 'Coût/kg', 'Volume', 'Articles'], a.shipments.filter(x => !ui || ui.rail === 'Tous' || x.rail === ui.rail).map(x => ['<button class="ship-link" data-act="ship:' + esc(x.reference) + '">' + esc(x.reference) + ' ›</button><div class="muted"><span class="market-id"><span class="market-name">Marché : ' + NP + '</span></span>· ' + esc(RAIL[x.rail] || x.rail || '—') + ' · ' + esc(FIN[x.status] || x.status || '—') + '</div>',
        kg(x.weightKg), money(x.purchase, cur), money(x.transport, cur), NP, NP, x.received == null ? NP : esc(x.received)])) + '</div>'
      + '<div class="two" style="margin-top:14px"><div class="center"><h3>Rapprochement de période · tous rails</h3><div class="sub"><span>Achats de la cohorte</span><b>' + money(a.purchase, cur) + '</b></div><div class="sub"><span>Fret + douane</span><b>' + money(a.transport || a.transportSubtotal, cur) + '</b></div><div class="sub"><span>Autres charges constatées de période</span><b>' + NP + '</b></div><div class="sub"><span>Effort économique documenté</span><b>' + NP + '</b></div><div class="notice">Autres charges : imputation partielle, détail ci-dessous. Le total de période ne change pas avec le filtre rail.</div></div>'
      + '<div class="center"><h3>Variabilité logistique · ' + esc((ui && ui.rail) || 'Tous') + '</h3><div class="sub"><span>Minimum / maximum par kg</span><b>' + NP + '</b></div><div class="sub"><span>Ratio pondéré</span><b>' + NP + '</b></div><p class="muted">Ratio tous rails descriptif, non utilisable comme tarif unique. Les observations par rail ne changent pas le périmètre des charges partagées.</p></div></div>'
      + '<div class="center" style="margin-top:14px"><div class="rule-head"><h3>Imputations analytiques · tous rails</h3><button class="ghost" data-act="tab:Règles d’imputation">Voir les règles centrales</button></div><div class="rule-metrics">' + metric('Imputé aux expéditions', NP) + metric(s.scope === 'GROUP' ? 'Restant à rapprocher' : 'À rapprocher · coûts locaux', NP) + metric(s.scope === 'GROUP' ? 'Conservé en période' : 'Période · coûts locaux', NP) + '</div>'
      + '<p class="muted">' + (s.scope === 'GROUP' ? 'Les trois montants ventilent les autres charges source, sans créer de nouvelle dépense.' : 'Les montants centraux non ventilés restent au groupe. Le budget local ne reçoit aucune quote-part artificielle.') + ' Les montants imputés ne sont jamais ajoutés une seconde fois au résultat.</p>'
      + (s.scope === 'GROUP' ? '<details class="rule-detail"><summary>Contrôle de conservation et détail des sources</summary><div class="notice" data-projection="non-projete">Grand livre d’imputation : Non projeté (aucune lecture serveur).</div></details>' : '') + '</div></section>';
  }
  function profitability(s, ui) {
    const r = s.result;
    if (!r) return '<section class="panel"><h2>Rentabilité</h2><div class="notice" data-projection="non-projete">Non projeté</div></section>';
    const cur = r.currency, a = s.activity, neg = v => (v == null ? null : -Number(v)), range = (ui && ui.range) || 'mois';
    const coef = a && a.coefficient && a.coefficient.value != null ? num(a.coefficient.value, 3) + '×' : null;
    const red = v => (v != null && Number(v) < 0 ? 'red' : 'green');
    const lines = [['Ventes nettes reconnues', r.netSales], ['− Achats des quantités remises', undefined], ['− Fret / douane des quantités remises', undefined], ['− Autres charges variables', undefined], ['Contribution variable', r.contribution], ['− Charges fixes de période', neg(r.structure)], ['Résultat économique', r.result]];
    return '<section class="panel"><div class="row spread"><h2>Rentabilité</h2><div class="tabs">' + ['mois', 'trimestre', 'année'].map(x => '<button data-act="range:' + x + '" class="' + (range === x ? 'active' : '') + '">' + x + '</button>').join('') + '</div></div>'
      + (range !== 'mois' ? '<div class="notice" data-projection="non-projete">Non projeté : le serveur ne fournit que la période mensuelle.</div>' : '')
      + '<div class="metrics">' + metric('Ventes nettes remises', fmt(r.netSales, cur)) + metric('Contribution variable', fmt(r.contribution, cur)) + metric('Résultat économique provisoire', '<span class="' + red(r.result) + '">' + fmt(r.result, cur) + '</span>') + metric('Coefficient rendu relais', coef == null ? NP : esc(coef), 'Achats + fret + douane / achats') + '</div>'
      + '<div class="two"><div class="center"><h3>Formation du résultat</h3>' + lines.map(([l, v]) => '<div class="sub"><span>' + l + '</span><b class="' + (l === 'Résultat économique' ? red(v) : '') + '">' + (v === undefined ? NP : fmt(v, cur)) + '</b></div>').join('')
      + '<div class="notice">Coûts des articles non remis, suivis séparément : ' + NP + '. Sous-activité incluse / non isolée.</div></div>'
      + '<div class="center"><h3>Coefficients observés</h3><svg viewBox="0 0 670 195" class="chart" role="img" aria-label="Coefficients de coût rendu relais : Non projeté"></svg><div class="row muted"><span style="color:#16817b">● Mensuel</span><span style="color:#2761a2">● Cumul pondéré</span><span style="color:#bd8738">● Glissant 3 mois</span></div>'
      + '<p class="muted">Coefficient logistique indicatif, ratio des sommes. Ne fixe aucun prix. Couverture : ' + (a ? esc(a.shipments.length) : NP) + ' expéditions.</p><div class="sub"><span>Structure couverte</span><b>' + (r.coveragePercent == null ? NP : esc(num(r.coveragePercent, 0)) + ' %') + '</b></div></div></div>'
      + (r.reasons.length ? '<div class="notice">Non établi : ' + r.reasons.map(st).join(', ') + '</div>' : '')
      + '<div class="notice">Remises dans le mois de réception, sans remboursements ni régularisations tardives. Quotes-parts centrales documentées seulement ; le solde reste au groupe.</div></section>'
      + '<details class="panel rule-detail"><summary><b>Taux de change et consolidation</b></summary><div class="metrics">' + metric('Devise d’affichage', esc(cur || '—')) + metric('Statut FX', st(r.fxStatus)) + metric('Couverture des charges fixes', r.coveragePercent == null ? NP : esc(r.coveragePercent) + ' %') + '</div>'
      + (r.legs.length ? table(['Côté', 'De', 'Vers', 'Taux'], r.legs.map(l => [esc(l.side || '—'), esc(l.from || '—'), esc(l.to || '—'), esc(l.rate == null ? '—' : l.rate)])) : '<p class="muted">Aucune conversion exposée par le serveur.</p>')
      + consolidation(s) + '</details>';
  }
  function consolidation(s) {
    const c = s.consolidation; if (!c) return s.scope === 'GROUP' ? '<div class="notice" data-projection="non-projete">Consolidation Non projetée</div>' : '<p class="muted">Consolidation groupe : choisir le périmètre Groupe.</p>';
    return '<h3 class="section-title">Consolidation des références · ' + st(c.status) + '</h3>' + table(['Centre', 'Périmètres sources', 'Budget', 'Engagements', 'Charges enregistrées', 'Postes'], c.centers.map(x => [esc(x.code) + ' ' + esc(x.label), esc(x.scopes.join(', ') || '—'), fmt(x.budget && x.budget.recordedEur, 'EUR'), fmt(x.commitments && x.commitments.recordedEur, 'EUR'), fmt(x.balance && x.balance.actualEur, 'EUR'), x.posts == null ? NP : esc(x.posts)]))
      + (c.unclassified && c.unclassified.total ? '<div class="notice">Postes non classés : ' + esc(c.unclassified.total) + '</div>' : '');
  }
  function billing(s) {
    if (!s.canBilling) return '<section class="panel"><h2>Refacturation marchés</h2><div class="notice" data-projection="non-projete">Non projeté : la refacturation est réservée à la finance centrale.</div></section>';
    const codes = Object.keys(s.billing || {}), issued = codes.filter(c => s.billing[c] && s.billing[c].invoice).length;
    return '<section class="panel"><h2>Refacturation marchés</h2><div class="metrics">' + metric('Charges source Hub', s.hub && s.hub.balance && s.hub.balance.actualEur != null ? eur(s.hub.balance.actualEur) : NP) + metric('Base analytique documentée', NP) + metric('Solde non ventilé', NP) + metric('Factures émises', esc(issued)) + '</div>'
      + '<div class="notice">Base de rapprochement, non facture ni autorisation de refacturer. Seuls les coûts Hub documentés sont présentés. Aucun montant des services centraux ou solde sans clé n’est forcé dans un marché. Élimination des écritures internes à la consolidation.</div>'
      + table(['Marché', 'Base EUR', 'Équivalent XAF'], codes.map(code => { const b = s.billing[code]; return [identity(code), b && b.eur != null ? eur(b.eur) : NP, b && b.xaf != null ? fmt(b.xaf, 'XAF') : NP]; }))
      + '</section>';
  }
  const RULE_LABELS = { HYBRID: 'Selon contrat / preuve', DIRECT: 'Affectation directe', CONSUMPTION: 'Consommation mesurée', CAPACITY: 'Capacité normale', PERIOD: 'Charge de période' };
  const FALLBACK = m => (m === 'HYBRID' ? 'Conserver en période ; part directement attribuable à rapprocher' : m === 'PERIOD' ? 'Conserver dans la période et le périmètre source' : m === 'CAPACITY' ? 'Charge intégrale de période ; sous-activité non isolée tant que la capacité est inconnue' : 'Conserver le montant source ; part non justifiée à rapprocher');
  const NATURE = { fixed: 'fixe', variable: 'variable', mixed: 'mixte' };
  function rules(s, ui) {
    const r = s.rules; if (!r) return '<section class="panel"><h2>Règles d’imputation</h2><div class="notice" data-projection="non-projete">Non projeté</div></section>';
    const cur = (ui && ui.ruleCenter) || 'LOG', def = s.centers.find(c => c.code === cur) || s.centers[1] || s.centers[0];
    const natureOf = post => { for (const c of s.centers) for (const p of c.posts || []) if (p.label === post) return p.nature; return null; };
    return '<section class="panel"><div class="rule-head"><div><div class="muted">Paramétrage central · lecture seule</div><h2>Règles d’imputation</h2><p class="muted">' + esc(r.version) + ' · ' + r.rules.length + ' postes · ' + s.centers.length + ' centres · mêmes règles pour tous les marchés</p></div><button data-act="tab:Centres de coûts">← Centres de coûts</button></div>'
      + '<div class="rule-hint"><b>Affecter directement → répartir si la mesure le justifie → conserver en période sinon.</b> Aucune clé locale arbitraire. Une modification de politique réelle devra être versionnée et autorisée.</div>'
      + '<div class="rule-nav">' + s.centers.map(c => '<button data-act="rulecenter:' + esc(c.code) + '" class="' + (c.code === def.code ? 'active' : '') + '">' + esc(c.code) + ' · ' + esc(c.label) + '</button>').join('') + '</div><h3>' + esc(def.label) + '</h3>'
      + '<div class="tablewrap"><table class="rule-table"><thead><tr><th>Famille / poste</th><th>Nature</th><th>Objet / règle</th><th>Mesure attendue</th><th>Si mesure indisponible</th></tr></thead><tbody>'
      + r.rules.filter(x => x.center === def.code).map(x => { const n = natureOf(x.post); return '<tr><td><b>' + esc(x.post) + '</b><div class="muted">' + esc(x.family) + '</div></td><td>' + (n ? esc(NATURE[n] || n) : NP) + (n === 'mixed' ? '<div class="muted">Selon contrat : fixe / variable / mixte</div>' : '') + '</td><td><span class="rule-pill">' + esc(RULE_LABELS[x.mode] || x.mode) + '</span><div>' + esc(x.target) + '</div><div class="muted">' + esc(x.basis) + '</div></td><td>' + esc(x.source) + '</td><td>' + esc(FALLBACK(x.mode)) + '</td></tr>'; }).join('')
      + '</tbody></table></div><div class="notice">Le caractère fixe, variable ou mixte est qualifié selon le contrat et l’horizon. Les contrats mixtes doivent séparer leurs composantes. Les frais PSP, retours et autres faits opérationnels devront être raccordés à leur writer réel, sans ressaisie. Ce catalogue est consultable, non modifiable ici.</div></section>';
  }
  const VIEWS = { 'Activité du Hub': s => hub(s) || '<section class="panel"><h2>Activité du Hub</h2><div class="notice" data-projection="non-projete">Non projeté</div></section>', 'Vue d’ensemble': overview, 'Centres de coûts': centers, 'Activité': activity, 'Rentabilité': profitability, 'Refacturation marchés': billing, 'Règles d’imputation': rules };
  function render(el, s, tab, ui) {
    const $ = id => el.querySelector(id);
    const label = c => (c === 'GROUP' ? 'Groupe · tous les marchés' : 'Marché ' + c);
    $('#scope').innerHTML = s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.scope ? ' selected' : '') + '>' + esc(label(c)) + '</option>').join('');
    $('#tabs').innerHTML = TABS.map(([t, lab, sub]) => '<button data-act="tab:' + esc(t) + '" class="' + (t === tab || (t === 'Activité' && tab === 'Activité du Hub') ? 'active' : '') + '"' + (t === tab ? ' aria-current="page"' : '') + '>' + esc(lab) + '<small>' + esc(sub) + '</small></button>').join('');
    $('#extra').innerHTML = '<button data-act="tab:Règles d’imputation" class="' + (tab === 'Règles d’imputation' ? 'active' : '') + '">Règles d’imputation<small>Paramétrage central · lecture seule</small></button>';
    $('#context').innerHTML = '<div class="muted">' + identity(s.scope) + ' · ' + esc(monthLabel(s.period)) + '</div>' + (s.scope === 'GROUP' && (tab === 'Activité' || tab === 'Activité du Hub') ? '<div class="contextlinks"><button data-act="tab:Activité" class="' + (tab === 'Activité' ? 'active' : '') + '">Expéditions</button><button data-act="tab:Activité du Hub" class="' + (tab === 'Activité du Hub' ? 'active' : '') + '">Activité du Hub</button></div>' : '');
    $('#root').innerHTML = s.unavailable ? '<section class="panel"><h2>Lecture indisponible</h2><div class="notice" data-projection="non-projete">Non projeté : le serveur ne fournit pas la lecture économique de ce périmètre.</div></section>' : (VIEWS[tab] || overview)(s, ui);
  }
  const api = { render, TABS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43EcoViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
