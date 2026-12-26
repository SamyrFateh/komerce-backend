/**
 * Rendu Prix & économie V43 (ECO V13) : colle d'affichage. Le CORPS de chaque onglet vient du module extrait de la référence (eco-reference.js, généré
 * par scripts/v43-front-build.js, provenance hachée) ; les valeurs viennent de l'adaptateur V13 par les lecteurs purs de eco-reader.js. Ici : refus,
 * « Non disponible » global et blocs hors maquette (taux de change et consolidation serveur). Aucun calcul de coût, de marge, de FX ni de consolidation.
 */
(function (root) {
  'use strict';
  const R = () => root.V43EcoReader || require('./eco-reader.js');
  const REF = () => root.V43EcoReference;
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = '<span class="muted" data-projection="non-projete">Non disponible</span>';
  const STATUS = { PROVISIONAL: 'Provisoire', NOT_RECONCILED: 'Non rapproché', RECORDED_BALANCE: 'Solde enregistré', RECORDED_OVER_BUDGET: 'Budget dépassé', NO_OBSERVATIONS: 'Aucune observation', PARTIAL: 'Partiel',
    FX_UNAVAILABLE: 'Taux indisponible', GOVERNED_FIXED_PARITY_PROJECTION: 'Parité fixe gouvernée', GOVERNED_KMF_PROJECTION: 'Taux KMF gouverné', KMF_BASE_PROJECTION: 'Base KMF', NO_RESULT: 'Pas de résultat', NO_EVIDENCE: 'Aucune preuve',
    AVAILABLE: 'Disponible', UNAVAILABLE: 'Indisponible', INTERNAL_STATEMENT: 'Relevé interne', NO_CROSS_PERIOD_ATTRIBUTIONS: 'Aucune attribution inter-périodes', CROSS_PERIOD_RECONCILIATION_REQUIRED: 'Rapprochement inter-périodes requis',
    POOL_RECONCILIATION_REQUIRED: 'Rapprochement du pool requis', UNKNOWN: 'Inconnu', SALES_INCOMPLETE: 'Ventes incomplètes', VARIABLE_COSTS_INCOMPLETE: 'Coûts variables incomplets', REFUNDS_INCOMPLETE: 'Remboursements incomplets',
    STRUCTURE_INCOMPLETE: 'Charges de structure incomplètes', RISK_REVIEW_INCOMPLETE: 'Revue des risques incomplète', PARTIAL_REFERENCE_EVIDENCE: 'Preuves de référence partielles', COMPLETE: 'Complet' };
  const st = s => (s == null ? NP : esc(STATUS[s] || s));
  const fmt = (v, cur) => { if (v == null) return NP; const n = Number(v); if (!Number.isFinite(n)) return esc(v); try { return esc(new Intl.NumberFormat('fr-FR', { style: 'currency', currency: cur, maximumFractionDigits: cur === 'EUR' ? 2 : 0 }).format(n)); } catch (e) { return esc(v); } };
  const metric = (n, v) => '<div class="metric"><div class="muted">' + esc(n) + '</div><b>' + v + '</b></div>';
  const table = (cols, rows) => '<table><thead><tr>' + cols.map(c => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' + (rows.length ? rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') : '<tr><td colspan="' + cols.length + '">' + NP + '</td></tr>') + '</tbody></table>';
  const consolidation = s => {
    const c = s.consolidation; if (!c) return s.scope === 'GROUP' ? '<div class="notice" data-projection="non-projete">Consolidation Non disponible</div>' : '<p class="muted">Consolidation groupe : choisir le périmètre Groupe.</p>';
    return '<h3 class="section-title">Consolidation des références · ' + st(c.status) + '</h3>' + table(['Centre', 'Périmètres sources', 'Budget', 'Engagements', 'Charges enregistrées', 'Postes'], c.centers.map(x => [esc(x.code) + ' ' + esc(x.label), esc(x.scopes.join(', ') || '—'), fmt(x.budget && x.budget.recordedEur, 'EUR'), fmt(x.commitments && x.commitments.recordedEur, 'EUR'), fmt(x.balance && x.balance.actualEur, 'EUR'), x.posts == null ? NP : esc(x.posts)]))
      + (c.unclassified && c.unclassified.total ? '<div class="notice">Postes non classés : ' + esc(c.unclassified.total) + '</div>' : '');
  };
  /** Hors maquette : taux de change et consolidation lus du serveur (même contenu qu'avant l'extraction). */
  const fxBlock = s => {
    const r = s.result; if (!r) return '';
    return '<details class="panel rule-detail"><summary><b>Taux de change et consolidation</b></summary><div class="metrics">' + metric('Devise d’affichage', esc(r.currency || '—')) + metric('Statut FX', st(r.fxStatus)) + metric('Couverture des charges fixes', r.coveragePercent == null ? NP : esc(r.coveragePercent) + ' %') + '</div>'
      + (r.legs.length ? table(['Côté', 'De', 'Vers', 'Taux'], r.legs.map(l => [esc(l.side || '—'), esc(l.from || '—'), esc(l.to || '—'), esc(l.rate == null ? '—' : l.rate)])) : '<p class="muted">Aucune conversion exposée par le serveur.</p>') + consolidation(s) + '</details>';
  };
  const notice = t => '<section class="panel"><h2>' + esc(t) + '</h2><div class="notice" data-projection="non-projete">Non disponible : le serveur ne fournit pas cette lecture pour ce périmètre.</div></section>';
  function render(el, s, tab, ui) {
    const $ = id => el.querySelector(id);
    const ref = REF()(R().make(s, tab, ui));
    $('#scope').innerHTML = ref.scope(); $('#scope').value = s.scope;
    $('#tabs').innerHTML = ref.tabs(); $('#extra').innerHTML = ref.extra(); $('#context').innerHTML = ref.context();
    const t = ui.tab, body = ref.root();
    let html;
    if (s.unavailable) html = '<section class="panel"><h2>Lecture indisponible</h2><div class="notice" data-projection="non-projete">Non disponible : le serveur ne fournit pas la lecture économique de ce périmètre.</div></section>';
    else if (t === 'Règles d’imputation' && !s.rules) html = notice('Règles d’imputation');
    else if (t === 'Refacturation marchés' && !s.canBilling) html = '<section class="panel"><h2>Refacturation marchés</h2><div class="notice" data-projection="non-projete">Non disponible : la refacturation est réservée à la finance centrale.</div></section>';
    else if ((t === 'Vue d’ensemble' || t === 'Rentabilité') && !s.result) html = notice(t === 'Rentabilité' ? 'Rentabilité' : 'Situation économique');
    else if (t === 'Activité' && !s.activity) html = notice('Activité économique');
    else html = body + (t === 'Rentabilité' && ui.range !== 'mois' ? '<div class="notice" data-projection="non-projete">Non disponible : le serveur ne fournit que la période mensuelle.</div>' : '');
    $('#root').innerHTML = html;
    // Hors maquette (autres actions) : taux de change et consolidation lus du serveur, sous l'espace de travail.
    if ($('#other-actions')) $('#other-actions').innerHTML = !s.unavailable && t === 'Rentabilité' ? fxBlock(s) : '';
  }
  const api = { render };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43EcoViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
